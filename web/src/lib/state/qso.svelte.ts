/**
 * The QSO runtime: feeds the sequencer (lib/qso) with decodes, audio and band state, touches
 * and a 1 s tick, and carries out its effects through the transmit scheduler (lib/tx).
 * Completed QSOs go to the log (lib/log logQso), which stores them, shows the Logged notice
 * and sends them on; the log's QSOs are also the worked-before list for dupes and Hunt. Only
 * this phone's log feeds that list (docs/design/sequencer.md, Dupes).
 */

import { untrack } from 'svelte';
import { HOUND_MIN_HZ, houndCallHz, initialState, messages, notReady, reduce, ourSlot, type Caller, type NoticeKind, type SeqConfig, type SeqEvent, type SeqState, type Worked } from '../qso/sequencer';
import { bare, parseExchange, type TxNum } from '../qso/messages';
import { answersDirected } from '../qso/directed';
import { reference } from '../reference';
import { STATUS } from '../qso/status';
import type { LostMark } from '../decode/lost';
import { SLOT_MS, isFt, parity as parityOf, type FtMode, type Parity } from '../clock/slots';
import { clockText } from '../clock/calibration';
import { operatingDialHz } from '../radio/hound-dial';
import type { Decode } from '../decode/types';
import type { BandId } from '../radio/bands';
import { PRESET } from '../decode/worker-client';
import { TxScheduler, type TxReport } from '../tx/scheduler';
import { wake } from '../clock/wake';
import { webAudioOut } from '../tx/web-audio';
import { playClip, silentClipUri } from '../audio/unlock';
import { clampHz } from '../waterfall/pick';
import { log, logQso } from '../log/log.svelte';
import { features } from './features.svelte';
import { withChaseRefs } from './spots.svelte';
import type { Qso } from '../log/types';
import { normaliseCallsign, settings, updateSettings } from './settings.svelte';
import { looksLikeCall } from '../decode/marking';
import { txLevel } from './practice.svelte';
import { askStation } from './setup.svelte';
import { dialNow, onRadioNotice, rigGate, txKeyer, txShiftHz } from './radio.svelte';
import { audio, audioOut, clearDecodes, codec, cutTx, markTransmitted, onAudioStatus, onClockWarning, onHalt, onSlotDecoded, provideQsoContext, showTx, txClockFixS } from './station.svelte';
import type { QsoContext } from '../decode/types';
import { monitorNode } from '../tx/monitor';
import { utcNow } from '../clock/utc';

export interface SentRow {
  slotStartMs: number;
  text: string;
  freqHz: number;
}

export interface Selected {
  decode: Decode;
  slotStartMs: number;
  /** List item id, for the highlight. */
  id: string;
}

export interface Notice {
  kind: NoticeKind | 'refused' | 'encode' | 'info';
  text: string;
  atMs: number;
}

class QsoRuntime {
  st = $state.raw<SeqState>(initialState(configNow()));
  sent = $state<SentRow[]>([]);
  selected = $state<Selected | null>(null);
  notice = $state<Notice | null>(null);
  /** On air now: start and end, UTC ms. */
  onAir = $state<{ text: string; tx: TxNum; startMs: number; endMs: number } | null>(null);
  /** Stations we called that answered another station: their rows read Lost (lib/decode/lost.ts). */
  lostTo = $state.raw<LostMark[]>([]);
}

export const qso = new QsoRuntime();

/** When this session started, UTC ms: the Run rate counts QSOs from here. */
const sessionStart = utcNow();

/** The sequencer's mode: FT8, FT4 or LQ8. In WSPR the sequencer stays idle (qsoForMode) and keeps FT8. */
function ftMode(): FtMode {
  return isFt(settings.mode) ? settings.mode : 'FT8';
}

/**
 * The sequencer's configuration from Settings and the running activation. With Activations off
 * the running activation is hidden, as when the log attaches it to new QSOs: the call and grid on
 * air come from Settings, and dupes count outside activations. Exported for tests.
 */
export function configNow() {
  const a = features.activations ? log.current : null;
  return {
    myCall: a?.callsign || settings.callsign,
    myGrid: a?.grid || settings.grid,
    activationId: a?.id ?? null,
    mode: ftMode(),
    band: settings.band,
    // The radio's dial while rig control reads it: QSOs log it.
    dialHz: dialNow(operatingDialHz(settings.band, ftMode(), houndOn(), settings.houndDialHz, settings.ftDialHz)) ?? 0,
    txHz: settings.txHz,
    ack: settings.ack,
    maxRetries: 3,
    order: settings.queueOrder,
    workDupes: settings.workDupes,
    run: settings.run,
    tailEnd: settings.tailEnd,
    huntOrder: settings.huntOrder,
    watchdogMs: settings.watchdog ? Math.round(settings.watchdogMin * 60_000) : 0,
    watchdogRefresh: settings.watchdogRefresh,
    huntCalls: settings.huntCalls,
    cqParity: settings.cqParity,
    cqModifier: null,
    preset: PRESET,
    hound: houndOn(),
    exchange: settings.exchange,
    serial: settings.exchangeSerial,
  };
}

/** Hound mode is on for this band: FT8 only, as WSJT-X's FT8 DXpedition mode. */
export function houndOn(): boolean {
  return settings.mode === 'FT8' && settings.houndBands.includes(settings.band);
}

/**
 * Turns Hound mode on or off for the band in use. A Tx frequency below 1000 Hz moves to
 * 1000 Hz, where a Fox answers calls.
 */
export function setHound(on: boolean) {
  const bands = on ? [...new Set([...settings.houndBands, settings.band])] : settings.houndBands.filter((b) => b !== settings.band);
  void updateSettings({ houndBands: bands, ...(on && settings.txHz < HOUND_MIN_HZ ? { txHz: houndCallHz(settings.txHz) } : {}) });
}

/** Stores the DXpedition's dial frequency for Hound mode on `band`, Hz. */
export function setHoundDial(band: BandId, hz: number) {
  void updateSettings({ houndDialHz: { ...settings.houndDialHz, [band]: hz } });
}

const scheduler = new TxScheduler({
  audio: () => {
    const out = audioOut();
    return out ? webAudioOut(out.ctx, out.mapper, () => monitorNode(out.ctx, settings.monitorDeviceId, settings.monitorLevel), txClockFixS) : null;
  },
  encoder: { synthesize: (text, mode, f0, rate) => codec().synthesize(text, mode, f0, rate) },
  gate: () => (audio.status !== 'running' ? STATUS.audioOff : (rigGate() ?? notReady(qso.st))),
  report: onTxReport,
  keyer: txKeyer,
  shift: txShiftHz,
  // The wait for the pre-roll keeps time while the page is hidden (lib/clock/wake.ts).
  timer: (fn, ms) => wake.set(fn, ms),
  clear: (h) => wake.clear(h),
});

/** Applies one event to the sequencer and carries out its effects. */
export function dispatch(e: SeqEvent) {
  const before = qso.st.partner?.call ?? null;
  const r = reduce(qso.st, e);
  qso.st = r.state;
  // A station called by hand, or a new partner answered in Run: Rx moves to their frequency,
  // and Tx too when Hold Tx is off. Done before the effects so the first transmission uses it.
  const p = r.state.partner;
  if (p && (p.call !== before || e.type === 'callStation')) {
    const hz = clampHz(p.freqHz, r.state.config.mode);
    // A Hound calls above 1000 Hz, away from the Fox: only Rx moves to it.
    void updateSettings(settings.holdTx || r.state.config.hound ? { rxHz: hz } : { rxHz: hz, txHz: hz });
  }
  // Lost marks belong to the station being called: once Tx calls CQ or another station, rows
  // from the stations called before read as usual again.
  if ((p?.call ?? null) !== before && qso.lostTo.length) qso.lostTo = [];
  for (const f of r.effects) {
    switch (f.type) {
      case 'scheduleTx':
        void scheduler.schedule({
          text: f.text,
          mode: r.state.config.mode,
          slotStartMs: f.slotStartMs,
          startOffsetS: f.startOffsetS,
          f0Hz: f.freqHz ?? settings.txHz,
          level: txLevel(settings.outputLevel),
        });
        break;
      case 'cancelTx':
        if (f.stopPlaying) scheduler.halt();
        else scheduler.cancel();
        break;
      case 'logQso':
        void logQso(withChaseRefs(f.record));
        break;
      case 'notice':
        qso.notice = { kind: f.kind, text: f.text, atMs: e.nowMs };
        // Tx, CQ, Hunt or a call tapped before the station is set up: Tx waits for the sheet.
        if (f.kind === 'not-ready' && f.text === STATUS.setUp) askStation({ drop: haltTx });
        break;
      case 'queueChanged':
        break;
      case 'serialUsed':
        void updateSettings({ exchangeSerial: f.next });
        break;
      case 'lostTo':
        qso.lostTo = [...qso.lostTo, { call: f.call, other: f.other, slotStartMs: f.slotStartMs }].slice(-20);
        break;
    }
  }
}

function onTxReport(r: TxReport) {
  const now = utcNow();
  if (r.type === 'started') {
    // Hound sets its own frequency for some transmissions; the plan still holds it here.
    const n = qso.st.next;
    const hz = (n && n.slotStartMs === r.slotStartMs && n.text === r.text ? n.freqHz : null) ?? settings.txHz;
    const txn = (Object.entries(messages(qso.st)).find(([, t]) => t === r.text)?.[0] ?? '6') as unknown as TxNum;
    dispatch({ type: 'txStarted', slotStartMs: r.slotStartMs, text: r.text, nowMs: now });
    // A transmission that started part way through ends on time.
    const dur = (qso.st.config.mode === 'FT4' ? 5_040 : 12_640) - r.skippedS * 1000;
    qso.onAir = { text: r.text, tx: Number(txn) as TxNum, startMs: r.startUtcMs, endMs: r.startUtcMs + dur };
    // The slot it was scheduled in: a transmission, late start included, ends inside its slot.
    markTransmitted(r.slotStartMs, r.slotStartMs + 1, qso.st.config.mode, { text: r.text, f0Hz: hz });
    qso.sent = [{ slotStartMs: r.slotStartMs, text: r.text, freqHz: hz }, ...qso.sent.filter((s) => s.slotStartMs !== r.slotStartMs)].slice(0, 20);
    void showTx(r.startUtcMs, r.text, qso.st.config.mode, hz, r.skippedS);
  } else if (r.type === 'ended') {
    qso.onAir = null;
    if (!r.complete) cutTx(now);
    dispatch({ type: 'txEnded', slotStartMs: r.slotStartMs, text: r.text, complete: r.complete, nowMs: now });
  } else if (r.type === 'missed') {
    if (r.reason === 'encode') qso.notice = { kind: 'encode', text: STATUS.encode, atMs: now };
    dispatch({ type: 'txMissed', slotStartMs: r.slotStartMs, nowMs: now });
  } else {
    qso.notice = { kind: 'refused', text: r.reason, atMs: now };
    dispatch({ type: 'txRefused', slotStartMs: r.slotStartMs, nowMs: now });
  }
}

/** Halt from the dock: stops Tune and any transmission at once, and Tx and Run. */
export function haltTx() {
  scheduler.halt();
  dispatch({ type: 'halt', nowMs: utcNow() });
}

/**
 * Sets the receive and transmit audio frequencies from the waterfall, Hz. A transmission waiting
 * for its slot is made again at the new Tx frequency when more than 1.5 s remain; one on air
 * finishes where it is.
 */
export function setFrequencies(f: { rxHz?: number; txHz?: number }) {
  const mode = settings.mode;
  const patch: { rxHz?: number; txHz?: number; freqPicked: true } = { freqPicked: true };
  if (f.rxHz !== undefined) patch.rxHz = clampHz(f.rxHz, mode);
  // A Hound's calls stay at 1000 Hz or above.
  if (f.txHz !== undefined) patch.txHz = clampHz(houndOn() ? houndCallHz(f.txHz) : f.txHz, mode);
  const moved = patch.txHz !== undefined && patch.txHz !== settings.txHz;
  void updateSettings(patch);
  if (moved) retune();
}

const RETUNE_MARGIN_MS = 1500;

function retune() {
  const p = qso.st.next;
  if (!p?.scheduled || qso.onAir) return;
  if (p.slotStartMs + p.offsetS * 1000 - utcNow() < RETUNE_MARGIN_MS) return;
  void scheduler.schedule({
    text: p.text,
    mode: qso.st.config.mode,
    slotStartMs: p.slotStartMs,
    startOffsetS: p.offsetS,
    f0Hz: p.freqHz ?? settings.txHz,
    level: txLevel(settings.outputLevel),
  });
}

export function select(s: Selected | null) {
  qso.selected = s;
}

/** A tap on a decode row: selects it, or clears the selection when the row is already selected. */
export function tapRow(s: Selected) {
  qso.selected = qso.selected?.id === s.id ? null : s;
}

/**
 * iOS keeps Web Audio silent on the ring switch's silent setting until a media clip plays inside
 * a tap. Every tap that can lead to a transmission plays the silent clip first, before any await.
 */
function unmute() {
  playClip(silentClipUri());
}

/** Calls a station. Call from the tap (or double-tap). */
export function callStation(decode: Decode, slotStartMs: number) {
  unmute();
  dispatch({ type: 'callStation', decode, slotStartMs, nowMs: utcNow() });
  qso.selected = null;
}

/**
 * Calls a station by its callsign, typed in Call a station: Tx1 goes out on the Tx frequency in
 * the slot Transmit in sets, as an answer to a CQ heard in the other slot. False when `call` is
 * not a callsign. Call from the tap.
 */
export function callByCallsign(call: string): boolean {
  const c = normaliseCallsign(call);
  if (!looksLikeCall(c) || !isFt(settings.mode)) return false;
  const mode = settings.mode as FtMode;
  const now = utcNow();
  const len = SLOT_MS[mode];
  // A slot of the other parity, so ours is the one Transmit in names.
  let slot = Math.floor(now / len) * len;
  if (parityOf(slot, mode) === settings.cqParity) slot -= len;
  callStation({ text: `CQ ${c}`, freq_hz: settings.txHz, snr_db: 0, dt_s: 0 }, slot);
  return true;
}

/** Calls CQ. Call from the tap. */
export function callCq() {
  unmute();
  dispatch({ type: 'callCq', nowMs: utcNow() });
}

/** Turns Tx on or off. Call from the tap. */
export function setTxEnabled(on: boolean) {
  if (on) unmute();
  dispatch({ type: 'enableTx', on, nowMs: utcNow() });
}

/** Run on or off: what the CQ loop does after a QSO. It starts nothing by itself. */
export function setRun(on: boolean) {
  void updateSettings({ run: on });
}

/** Turns Hunt on or off. Call from the tap. */
export function setHunt(on: boolean) {
  if (on) unmute();
  dispatch({ type: 'hunt', on, nowMs: utcNow() });
}

export function setStopAfter(on: boolean) {
  dispatch({ type: 'stopAfterQso', on, nowMs: utcNow() });
}

export function chooseNext(tx: TxNum) {
  dispatch({ type: 'chooseNext', tx, nowMs: utcNow() });
}

export function editMessage(tx: TxNum, text: string) {
  dispatch({ type: 'editMessage', tx, text, nowMs: utcNow() });
}

/** Log QSO from the audio banner: logs the QSO under way as it stands, once reports have gone both ways. */
export function logNow() {
  dispatch({ type: 'logNow', nowMs: utcNow() });
}

/** End QSO from the ••• menu: stops Tx and Run and goes back to idle. Nothing is logged. */
export function endQso() {
  dispatch({ type: 'endQso', nowMs: utcNow() });
}

/**
 * Clear decodes from the ••• menu: empties the decode list and its selection, and drops the Sent
 * rows of slots that have ended. The sequencer is untouched: a QSO under way, its Next row, a
 * transmission on air and Hunt's candidates stay.
 */
export function clearDecodeList(nowMs = utcNow()) {
  clearDecodes();
  const slotMs = SLOT_MS[qso.st.config.mode];
  qso.sent = qso.sent.filter((s) => s.slotStartMs + slotMs > nowMs);
  qso.selected = null;
  qso.notice = { kind: 'info', text: STATUS.decodesCleared, atMs: nowMs };
}

/** A notice in the status line, such as the result of Find clear Tx. */
export function showNotice(text: string) {
  qso.notice = { kind: 'info', text, atMs: utcNow() };
}

/** When a call to a decode heard in `slotStartMs` would start, and in which parity. */
export function callStart(slotStartMs: number, nowMs = utcNow()): { startMs: number; parity: Parity; tooLateFor: number | null } {
  const st = qso.st;
  const parity: Parity = parityOf(slotStartMs, st.config.mode) === 'even' ? 'odd' : 'even';
  const s = ourSlot({ ...st, parity }, nowMs);
  return { startMs: s.slotStartMs + s.offsetS * 1000, parity, tooLateFor: s.tooLateFor };
}

/**
 * FT8, FT4 and LQ8 QSOs in the log, as the sequencer's worked-before list, each with the activation
 * it belongs to: the one running when it was logged, or the one Edit QSO moved it into.
 */
export function workedFrom(qsos: readonly Qso[]): Worked[] {
  const out: Worked[] = [];
  for (const q of qsos) {
    if (q.deletedAt !== null) continue;
    const mode = q.mode === 'FT8' ? 'FT8' : q.mode === 'MFSK' && q.submode === 'FT4' ? 'FT4' : q.mode === 'DATA' && q.submode === 'LQ8' ? 'LQ8' : null;
    if (!mode) continue;
    out.push({ call: q.call, band: q.band, mode, day: new Date(q.start).toISOString().slice(0, 10).replace(/-/g, ''), grid: q.gridsquare || null, activationId: q.activationId });
  }
  return out;
}

/**
 * The sequencer's worked-before list now: this phone's log, and nothing else. Dupes, Hunt's and
 * Repeat CQ's orders come from it. What Wavelog's log holds stays out by the owner's rule: it is
 * for decode colours, the New chip and Hide worked only (docs/design/wavelog-worked.md).
 */
export function sequencerWorked(): Worked[] {
  return workedFrom(log.qsos);
}

/** QSOs logged by the sequencer in this session, and in the last hour, for the Run line. */
export function runRate(nowMs: number): { total: number; hour: number } {
  const mine = log.live.filter((q) => q.source === 'sequencer' && q.createdAt >= sessionStart);
  return { total: mine.length, hour: mine.filter((q) => nowMs - q.createdAt < 3_600_000).length };
}

/** The caller queue in answering order. */
export function queue(): Caller[] {
  return qso.st.queue;
}

/** What Settings and the running activation change in the sequencer's configuration, sent with `configure`. Exported for tests. */
export function configPatch(): Partial<SeqConfig> {
  const c = configNow();
  return {
    myCall: c.myCall,
    myGrid: c.myGrid,
    band: c.band,
    mode: c.mode,
    dialHz: c.dialHz,
    txHz: c.txHz,
    ack: c.ack,
    order: c.order,
    workDupes: c.workDupes,
    activationId: c.activationId,
    cqParity: c.cqParity,
    run: c.run,
    tailEnd: c.tailEnd,
    huntOrder: c.huntOrder,
    watchdogMs: c.watchdogMs,
    watchdogRefresh: c.watchdogRefresh,
    huntCalls: c.huntCalls,
    hound: c.hound,
    exchange: c.exchange,
    serial: c.serial,
  };
}

let started = false;

/** Senders of the directed CQs in `decodes` the operator may answer, by the country file; none until it has loaded. */
export function directedFor(decodes: readonly Decode[]): string[] {
  const countries = reference.loadedCountries();
  if (!countries) return [];
  const me = configNow().myCall;
  const out: string[] = [];
  for (const d of decodes) {
    const ex = parseExchange(d.text);
    if (ex.kind === 'cq' && ex.modifier && ex.from && answersDirected(ex.modifier, ex.from, me, countries)) out.push(ex.from);
  }
  return out;
}

/**
 * The QSO under way, for a priori decoding: the operator's callsign, and during a QSO the
 * station being worked at the frequency it was last heard on. Null without a callsign.
 */
export function qsoContextNow(): QsoContext | null {
  const myCall = configNow().myCall;
  if (!myCall) return null;
  const p = qso.st.partner;
  return { myCall, dxCall: p ? bare(p.call) : '', dxHz: p ? p.freqHz : 0 };
}

/** Wires the runtime to the station. Called once by the app. */
export function startQso() {
  if (started || typeof window === 'undefined') return;
  started = true;
  provideQsoContext(qsoContextNow);
  onClockWarning((offS) => showNotice(STATUS.clock(clockText(offS))));
  onSlotDecoded((slotStartMs, decodes, pass) => dispatch({ type: 'slotDecoded', slotStartMs, pass, decodes, directed: directedFor(decodes), nowMs: utcNow() }));
  onAudioStatus((s) => {
    if (s === 'running') dispatch({ type: 'audioResumed', nowMs: utcNow() });
    else if (s === 'stopped' || s === 'failed') dispatch({ type: 'audioStopped', nowMs: utcNow() });
  });
  onHalt(() => {
    scheduler.halt();
    dispatch({ type: 'halt', nowMs: utcNow() });
  });
  // The radio's port lost, a fault and PTT off unconfirmed turn Tx off, as audio stopping does;
  // Tune refused says why.
  onRadioNotice((text, txOff, always) => {
    if (!isFt(settings.mode)) return;
    const on = qso.st.txEnabled || qso.st.hunt || qso.onAir !== null;
    if (txOff) {
      scheduler.halt();
      dispatch({ type: 'halt', nowMs: utcNow() });
    }
    if (on || !txOff || always) qso.notice = { kind: 'refused', text, atMs: utcNow() };
  });
  wake.every(() => dispatch({ type: 'tick', nowMs: utcNow() }), 1000);
  // The operator is here: a tap, a click or a keystroke restarts the watchdog, at most once a second.
  let lastTouch = 0;
  const touched = () => {
    const now = utcNow();
    if (now - lastTouch < 1000) return;
    lastTouch = now;
    dispatch({ type: 'touch', nowMs: now });
  };
  window.addEventListener('pointerdown', touched, { capture: true, passive: true });
  window.addEventListener('keydown', touched, { capture: true, passive: true });
  // Settings and the running activation feed the sequencer's configuration; the log's QSOs are
  // its worked-before list, so dupes survive a reload. In WSPR and RTTY the sequencer stops: Tx,
  // Hunt and a transmission on air.
  $effect.root(() => {
    $effect(() => {
      if (!isFt(settings.mode)) untrack(() => haltTx());
    });
    $effect(() => {
      const worked = sequencerWorked();
      untrack(() => dispatch({ type: 'setWorked', worked, nowMs: utcNow() }));
    });
    $effect(() => {
      const patch = configPatch();
      // The dispatch reads and writes the sequencer state; only Settings and the running
      // activation should re-run this.
      untrack(() => dispatch({ type: 'configure', patch, nowMs: utcNow() }));
    });
  });
}
