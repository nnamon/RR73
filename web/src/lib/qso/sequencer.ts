/**
 * The QSO sequencer (docs/design/sequencer.md): a pure state machine. Events go in; the new
 * state and effects come out. Nothing here reads a clock or touches audio: every event carries
 * the time, and the audio layer executes the effects and reports back with txStarted and
 * txEnded.
 *
 * Transmissions use one slot parity: the opposite of the station answered, or the operator's
 * choice for CQ. The sequencer decides on the final decoding pass of each slot of the other
 * parity and plans the next transmission for the slot that follows. Later passes of the same
 * slot (deeper decoder stages) bring only new decodes, and act on what they hold as the final
 * pass would have: in the slot that follows when still in time, else a cycle later.
 *
 * LQ8 runs its 4-message QSO in the same machine (docs/design/lq8.md): its call carries a grid
 * and a report and reads as a report, REPORT+73 reads as an R-report that also ends the QSO,
 * and its 73 is the last message. Answering, we send the call (Tx1), log on their REPORT+73 and
 * send 73 (Tx5). Calling CQ, we answer a call with REPORT+73 (Tx3) and log on their 73. Hound
 * and the exchange formats are FT8 and FT4 only.
 */

import { SLOT_MS, parity as parityOf, slotStart, type FtMode as Mode, type Parity } from '../clock/slots';
import { PAUSED, STATUS } from './status';
import { baseCall } from '../decode/marking';
import type { Decode } from '../decode/types';
import { gridPath } from '../reference/grid';
import { LQ8_REPORT, buildMessages, foxCall, formatReport, fromFox, isGrid, parseExchange, parseParts, sameCall, bare, type Exchange, type ExchangeKind, type TxNum } from './messages';
import type { LogQsoRecord } from '../log/types';
import { cqFormat, exchangeOn, readExchange, sentExchange, type Format, type ReceivedExchange, type SentExchange } from './exchange';

/** Order Repeat CQ answers callers in: first heard, strongest, weakest, farthest, or never worked first. Ties go to the first heard. */
export type QueueOrder = 'first' | 'strongest' | 'weakest' | 'farthest' | 'new';
export const QUEUE_ORDERS: readonly QueueOrder[] = ['first', 'strongest', 'weakest', 'farthest', 'new'];
/**
 * Order Hunt picks CQs in: not worked on this band and mode, strongest, newest (the CQ that
 * started most recently), farthest, or new call (never worked). Ties go to the strongest.
 */
export type HuntOrder = 'unworked' | 'strongest' | 'newest' | 'farthest' | 'new';
export const HUNT_ORDERS: readonly HuntOrder[] = ['unworked', 'strongest', 'newest', 'farthest', 'new'];
/** Answering: we call them (by hand or from Hunt). CQ: they call us. */
export type Phase = 'idle' | 'answering' | 'cq';

/**
 * How late a transmission may start after slot + 0.5 s, s. Past the shift limit it leaves out its
 * first part and ends on time. At the limit WSJT-X's jt9 decodes every one at -16 dB (FT8) and
 * -12 dB (FT4), and loses 2.6 dB (FT8) and 2 dB (FT4) at the weak end (docs/design/sequencer.md).
 */
export const LATE_S: Record<Mode, number> = { FT8: 4.0, FT4: 1.25, LQ8: 4.0 };
/**
 * Up to this late, s, a transmission goes out whole (tx/scheduler.ts), and a newer message may
 * replace ours on air in its slot. jt9 finds none sent whole from 2.5 s late in FT8 and 1.0 s in
 * FT4; the limits keep 1 s and 0.5 s clear of that. A replacement sent whole after part of our CQ
 * decodes as well as one sent alone; cut after it, it fails from 3 s (FT8) and 1 s (FT4) whatever
 * the level (docs/design/sequencer.md).
 */
export const SHIFT_LIMIT_S: Record<Mode, number> = { FT8: 1.5, FT4: 0.5, LQ8: 1.5 };
/** Time the audio layer needs to synthesise and start a transmission after a decision, s. */
export const LEAD_S = 0.2;
/** Hunt forgets a CQ heard more than this many slots ago. */
const STALE_SLOTS = 4;
/** Hunt does not call a station that ignored it again for this long, ms. */
export const IGNORE_MS = 10 * 60_000;
/** Slots to wait for a lost station to end its QSO before giving up. */
export const TAIL_WATCH_SLOTS = 8;
/** Hound: the lowest Tx1 frequency; a Fox does not answer calls below it, Hz. */
export const HOUND_MIN_HZ = 1000;
/** Hound: a repeated R-report moves this far from where the Fox called us, Hz. */
export const HOUND_SHIFT_HZ = 300;
/** Hound: the top of the Fox's range, which repeated R-reports stay within, Hz. */
const FOX_TOP_HZ = 900;

/** Hound: where Tx1 goes out for the operator's Tx frequency `hz`: 1000 Hz or above. */
export function houndCallHz(hz: number): number {
  return Math.max(hz, HOUND_MIN_HZ);
}

/** Hound: where a repeated R-report goes, 300 Hz above `foxHz` within the Fox's range, else below. */
export function houndRepeatHz(foxHz: number): number {
  return foxHz + HOUND_SHIFT_HZ <= FOX_TOP_HZ ? foxHz + HOUND_SHIFT_HZ : foxHz - HOUND_SHIFT_HZ;
}

export interface SeqConfig {
  myCall: string;
  myGrid: string;
  mode: Mode;
  band: string;
  dialHz: number;
  /** Our transmit audio frequency, Hz (held). */
  txHz: number;
  ack: 'RR73' | 'RRR';
  /** Repeats of an unanswered message before giving up. */
  maxRetries: number;
  /** Hunt: calls to a station that has not answered before Hunt moves on. Defaults to 1 + maxRetries. */
  huntCalls?: number;
  order: QueueOrder;
  /** Repeat CQ and Hunt answer dupes too, after every other caller or CQ. */
  workDupes: boolean;
  /**
   * The running activation's id: the activation the log attaches to the next QSO, null outside
   * one or while Activations is off. Dupes count within one activation (dupeOf).
   */
  activationId: string | null;
  /** Run: after a QSO from CQ, answer the next caller or call CQ again. Off: Tx goes off after the QSO. */
  run: boolean;
  /** Call a lost station once more after it ends its QSO with the other station. */
  tailEnd: boolean;
  huntOrder: HuntOrder;
  /** Watchdog limit, ms; 0 turns the watchdog off. */
  watchdogMs: number;
  /**
   * The watchdog's count restarts each time the QSO moves on (a new message goes out), as well as
   * on the operator's actions. Off (the default), only the operator's actions restart it.
   */
  watchdogRefresh?: boolean;
  /** Parity for calling CQ. */
  cqParity: Parity;
  cqModifier: string | null;
  /** Decoder preset, recorded with each QSO. */
  preset: string;
  /**
   * FT8 DXpedition mode as a Hound (docs/design/hound.md): Tx1 at 1000 Hz or above, the
   * R-report at the frequency the Fox sent our report on, logged on the Fox's RR73.
   */
  hound: boolean;
  /**
   * Contest exchange, as the operator says it on the air ("6A WI", "WI", "#"). Empty or absent:
   * standard messages only, whatever other stations send.
   */
  exchange?: string;
  /** The serial number the next exchange sends; it counts up with each QSO logged with one. Defaults to 1. */
  serial?: number;
}

export interface Worked {
  call: string;
  band: string;
  mode: Mode;
  /** UTC day, YYYYMMDD. */
  day: string;
  grid: string | null;
  /** The activation the QSO belongs to in the log, or null for none. */
  activationId: string | null;
}

export interface Caller {
  call: string;
  grid: string | null;
  kind: ExchangeKind;
  report: number | null;
  snrDb: number;
  dtS: number;
  freqHz: number;
  /** Start of the slot it was last heard in, UTC ms. */
  heardMs: number;
  /** Decode order, for First. */
  seq: number;
  dupe: boolean;
  /** Not worked before on any band. */
  isNew: boolean;
  distanceKm: number | null;
  /** The format of their message, and the exchange it carried in an exchange format. */
  format?: Format;
  rcvd?: ReceivedExchange;
}

/** A plain CQ heard, for Hunt. */
export interface HeardCq {
  call: string;
  grid: string | null;
  snrDb: number;
  dtS: number;
  freqHz: number;
  /** Slot of the latest CQ heard, UTC ms. */
  heardMs: number;
  /** First slot of this run of CQs, UTC ms. */
  sinceMs: number;
  /** Decode order. */
  seq: number;
}

/** The station we call answered another station. */
export interface Lost {
  other: string;
  /** Waiting for the end of their QSO, or our one more call is planned or sent. */
  state: 'watching' | 'called';
  /** Slot their message to the other station was heard in, UTC ms. */
  sinceMs: number;
}

export interface Partner {
  call: string;
  grid: string | null;
  freqHz: number;
  snrDb: number;
  dtS: number;
  /** Report we send, dB; fixed once first sent. */
  reportSent: number | null;
  reportRcvd: number | null;
  sentRpt: boolean;
  sentRRpt: boolean;
  sentAck: boolean;
  rcvdRpt: boolean;
  rcvdRRpt: boolean;
  rcvdAck: boolean;
  /** Start of our first transmission to them, UTC ms. */
  startMs: number | null;
  logged: boolean;
  /** Hound: the frequency the Fox sent our report on, where our R-report goes, Hz. */
  foxHz: number | null;
  /** The format the QSO runs in: what the station sent last, or what its CQ named. */
  format?: Format;
  /** Our exchange in that format, fixed once it first goes into a message. */
  exch?: SentExchange | null;
  /** Their exchange in that format. */
  rcvd?: ReceivedExchange | null;
}

/** True once a QSO under way can be logged by hand: their report received, ours sent, not logged yet. */
export function loggable(p: Partner | null): boolean {
  return !!p && !p.logged && (p.rcvdRpt || p.rcvdRRpt) && (p.sentRpt || p.sentRRpt);
}

export interface Planned {
  tx: TxNum;
  text: string;
  /** Slot start, UTC ms. */
  slotStartMs: number;
  /** Start of the transmission after the slot start, s: 0.5, or more for a late start. */
  offsetS: number;
  /** A slot of our parity that came too late for this decision, UTC ms. */
  tooLateFor: number | null;
  scheduled: boolean;
  /** Tx audio frequency the sequencer sets (Hound), Hz; null for the operator's Tx frequency. */
  freqHz: number | null;
}

export interface Sent {
  tx: TxNum;
  /** Tx audio frequency the sequencer set (Hound), Hz; null for the operator's. */
  freqHz: number | null;
  text: string;
  slotStartMs: number;
}

export type NoticeKind = 'watchdog' | 'audio' | 'no-reply' | 'dropped' | 'incomplete' | 'not-ready' | 'cannot-call' | 'lost';

export interface SeqState {
  config: SeqConfig;
  phase: Phase;
  /** Hunt: answers CQs one after another until the operator stops it. */
  hunt: boolean;
  /** QSOs logged since Hunt started. */
  huntQsos: number;
  /** The station answered was called from CQ: the CQ loop carries on after this QSO when Run is on. */
  resumeCq: boolean;
  txEnabled: boolean;
  stopAfter: boolean;
  /** The watchdog ran out during a QSO: it finishes, then Tx goes off. */
  watchdogEnding: boolean;
  /** Answering gave up; Tx stays enabled on the last message. */
  paused: boolean;
  /** Why answering gave up, for the status line. */
  pausedWhy: string | null;
  partner: Partner | null;
  lost: Lost | null;
  /** Operator edits to Tx1 to Tx6, kept until the partner changes (Tx6 is kept). */
  edits: Partial<Record<TxNum, string>>;
  current: TxNum | null;
  next: Planned | null;
  onAir: Sent | null;
  lastSent: Sent | null;
  retries: number;
  parity: Parity | null;
  queue: Caller[];
  seq: number;
  /** Plain CQs of the last few slots, for Hunt. */
  cqs: HeardCq[];
  /** Stations that did not answer Hunt, with when they were given up, UTC ms. */
  ignored: { call: string; atMs: number }[];
  /** Stations that answered another station while Hunt called them, with when, UTC ms. */
  lostTo: { call: string; atMs: number }[];
  watchdogFromMs: number;
  lastTxText: string | null;
  audioOk: boolean;
  /** QSOs in the log and in this session. Never changed in place: reduce shares it between states. */
  worked: readonly Worked[];
  /** QSOs completed with this state, newest last; the app keeps the records. */
  completed: number;
  /** Hound: the Fox last logged, for the status line until the next call. */
  houndLogged: string | null;
  /** The last slot decided on its final pass, with the decode texts acted on since, so a later pass acts only on new ones. */
  decided: { slotStartMs: number; texts: string[] } | null;
}

export type SeqEvent =
  /**
   * Decodes of a slot. `early` comes before the slot ends, `final` when it ends; `late` holds
   * only the decodes that later decoder stages added after `final`.
   */
  | {
      type: 'slotDecoded';
      slotStartMs: number;
      pass: 'early' | 'final' | 'late';
      decodes: Decode[];
      nowMs: number;
      /** Senders of directed CQs in `decodes` that the operator may answer (lib/qso/directed.ts). Hunt skips the other directed CQs. */
      directed?: readonly string[];
    }
  | { type: 'callStation'; decode: Decode; slotStartMs: number; nowMs: number }
  | { type: 'callCq'; nowMs: number }
  | { type: 'enableTx'; on: boolean; nowMs: number }
  | { type: 'hunt'; on: boolean; nowMs: number }
  | { type: 'stopAfterQso'; on: boolean; nowMs: number }
  | { type: 'halt'; nowMs: number }
  | { type: 'endQso'; nowMs: number }
  /** Logs the QSO under way as it stands, once reports have gone both ways (loggable): from Operate's audio banner. */
  | { type: 'logNow'; nowMs: number }
  | { type: 'txStarted'; slotStartMs: number; text: string; nowMs: number }
  | { type: 'txEnded'; slotStartMs: number; text: string; complete: boolean; nowMs: number }
  | { type: 'txMissed'; slotStartMs: number; nowMs: number }
  /** The output refused the transmission (audio not running, not set up): tick plans again once its slot has passed. */
  | { type: 'txRefused'; slotStartMs: number; nowMs: number }
  | { type: 'audioStopped'; nowMs: number }
  | { type: 'audioResumed'; nowMs: number }
  | { type: 'touch'; nowMs: number }
  | { type: 'tick'; nowMs: number }
  | { type: 'editMessage'; tx: TxNum; text: string; nowMs: number }
  | { type: 'chooseNext'; tx: TxNum; nowMs: number }
  | { type: 'configure'; patch: Partial<SeqConfig>; nowMs: number }
  | { type: 'setWorked'; worked: readonly Worked[]; nowMs: number };

export type SeqEffect =
  | { type: 'scheduleTx'; tx: TxNum; text: string; slotStartMs: number; startOffsetS: number; freqHz: number | null }
  | { type: 'cancelTx'; stopPlaying: boolean }
  | { type: 'logQso'; record: LogQsoRecord }
  | { type: 'notice'; kind: NoticeKind; text: string }
  | { type: 'queueChanged'; callers: Caller[] }
  /** The station we call answered another station, first seen in the slot at slotStartMs: its rows there read Lost. */
  | { type: 'lostTo'; call: string; other: string; slotStartMs: number }
  /** A QSO logged with a serial number sent: the next exchange sends `next`, stored by the app. */
  | { type: 'serialUsed'; next: number };

export interface SeqResult {
  state: SeqState;
  effects: SeqEffect[];
}

/** The queue in answering order: dupes last, then by the chosen order. */
export function orderQueue(queue: Caller[], order: QueueOrder): Caller[] {
  const by: Record<QueueOrder, (a: Caller, b: Caller) => number> = {
    first: (a, b) => a.seq - b.seq,
    strongest: (a, b) => b.snrDb - a.snrDb || a.seq - b.seq,
    weakest: (a, b) => a.snrDb - b.snrDb || a.seq - b.seq,
    farthest: (a, b) => (b.distanceKm ?? -1) - (a.distanceKm ?? -1) || a.seq - b.seq,
    new: (a, b) => Number(b.isNew) - Number(a.isNew) || a.seq - b.seq,
  };
  return [...queue].sort((a, b) => Number(a.dupe) - Number(b.dupe) || by[order](a, b));
}

export function initialState(config: SeqConfig): SeqState {
  return {
    config,
    phase: 'idle',
    hunt: false,
    huntQsos: 0,
    resumeCq: false,
    txEnabled: false,
    stopAfter: false,
    watchdogEnding: false,
    paused: false,
    pausedWhy: null,
    partner: null,
    lost: null,
    edits: {},
    current: null,
    next: null,
    onAir: null,
    lastSent: null,
    retries: 0,
    parity: null,
    queue: [],
    seq: 0,
    cqs: [],
    ignored: [],
    lostTo: [],
    watchdogFromMs: 0,
    lastTxText: null,
    audioOk: true,
    worked: [],
    completed: 0,
    houndLogged: null,
    decided: null,
  };
}

const opposite = (p: Parity): Parity => (p === 'even' ? 'odd' : 'even');

const dayOf = (ms: number) => new Date(ms).toISOString().slice(0, 10).replace(/-/g, '');

/** Why transmitting is not possible now, or null. */
export function notReady(st: SeqState): string | null {
  const c = st.config;
  if (!c.myCall.trim() || !isGrid(c.myGrid)) return STATUS.setUp;
  if (!st.audioOk) return STATUS.audioOff;
  // Tx2 and Tx3 in an exchange format stay empty while Contest exchange lacks a part.
  const x = ourExchange(st);
  if (x && 'missing' in x && (st.current === 2 || st.current === 3)) return x.missing;
  return null;
}

/** The exchange format the QSO with the partner runs in, or null for standard messages. */
export function partnerFormat(st: SeqState): Exclude<Format, 'standard'> | null {
  const f = st.partner?.format;
  return f && f !== 'standard' && formatsOn(st.config) ? f : null;
}

/** True when Contest exchange is set and the mode has the exchange formats (FT8 and FT4). */
export function formatsOn(c: SeqConfig): boolean {
  return c.mode !== 'LQ8' && exchangeOn(c.exchange);
}

/** The report we send, whole dB, in the range the mode carries: −50 to +49, or −26 to +5 in LQ8. */
export function reportOf(snrDb: number, mode: Mode): number {
  const [lo, hi] = mode === 'LQ8' ? [LQ8_REPORT.min, LQ8_REPORT.max] : [-50, 49];
  return Math.max(lo, Math.min(hi, Math.round(snrDb)));
}

/**
 * Our exchange for the partner in the QSO's exchange format: as first sent, else from Custom
 * exchange, or what it lacks. Null for standard messages.
 */
export function ourExchange(st: SeqState): { ok: SentExchange } | { missing: string } | null {
  const f = partnerFormat(st);
  const p = st.partner;
  if (!f || !p) return null;
  if (p.exch) return { ok: p.exch };
  return sentExchange(f, readExchange(st.config.exchange ?? ''), { serial: st.config.serial ?? 1, snrDb: p.snrDb, grid: st.config.myGrid });
}

export function messages(st: SeqState): Record<TxNum, string> {
  const p = st.partner;
  const generated = buildMessages({
    // A Hound calls a Fox with a compound callsign by its base callsign (K1JT's guide).
    dx: p ? (st.config.hound ? foxCall(p.call) : p.call) : null,
    me: st.config.myCall,
    grid: st.config.myGrid,
    report: p ? (p.reportSent ?? p.snrDb) : null,
    ack: st.config.ack,
    cqModifier: st.config.cqModifier,
    exchange: exchangeFor(st),
    lq8: st.config.mode === 'LQ8',
  });
  for (const k of Object.keys(st.edits) as unknown as TxNum[]) {
    const e = st.edits[k];
    if (e) generated[k] = e;
  }
  return generated;
}

function exchangeFor(st: SeqState): { format: Exclude<Format, 'standard'>; text: string } | null {
  const format = partnerFormat(st);
  const x = ourExchange(st);
  if (!format || !x) return null;
  return { format, text: 'ok' in x ? x.ok.text : '' };
}

/** The slot of our parity for a transmission decided at `nowMs`, with the start offset. */
export function ourSlot(st: SeqState, nowMs: number): { slotStartMs: number; offsetS: number; tooLateFor: number | null } {
  const mode = st.config.mode;
  const len = SLOT_MS[mode];
  const cur = slotStart(nowMs, mode);
  const p = st.parity ?? st.config.cqParity;
  if (parityOf(cur, mode) !== p) return { slotStartMs: cur + len, offsetS: 0.5, tooLateFor: null };
  const offset = Math.max(0.5, (nowMs - cur) / 1000 + LEAD_S);
  if (offset <= 0.5 + LATE_S[mode] + 1e-9) return { slotStartMs: cur, offsetS: Math.round(offset * 1000) / 1000, tooLateFor: null };
  return { slotStartMs: cur + 2 * len, offsetS: 0.5, tooLateFor: cur };
}

/** The worked list by base callsign, indexed once for each list: a list never changes in place. */
const workedIndex = new WeakMap<readonly Worked[], Map<string, Worked[]>>();

/** The QSOs with a station, by its base callsign as in sameCall: a lookup, however long the log is. */
function workedWith(worked: readonly Worked[], call: string): readonly Worked[] {
  let index = workedIndex.get(worked);
  if (!index) {
    workedIndex.set(worked, (index = new Map()));
    for (const w of worked) {
      const key = baseCall(bare(w.call));
      const had = index.get(key);
      if (had) had.push(w);
      else index.set(key, [w]);
    }
  }
  const key = baseCall(bare(call));
  return (key && index.get(key)) || [];
}

/** Worked on this band and mode, on any day. */
function workedHere(worked: readonly Worked[], call: string, c: SeqConfig): boolean {
  return workedWith(worked, call).some((w) => w.band === c.band && w.mode === c.mode);
}

/**
 * A dupe: worked on this band and mode, on this UTC day, in the running activation, or outside
 * any activation when none runs. A new activation the same day, at a second park for example,
 * starts with no dupes.
 */
export function dupeOf(worked: readonly Worked[], call: string, c: Pick<SeqConfig, 'band' | 'mode' | 'activationId'>, nowMs: number): boolean {
  const day = dayOf(nowMs);
  return workedWith(worked, call).some((w) => w.band === c.band && w.mode === c.mode && w.day === day && w.activationId === c.activationId);
}

/** Plain CQs in Hunt's order. */
export function orderHunt(cqs: HeardCq[], order: HuntOrder, worked: readonly Worked[], config: SeqConfig): HeardCq[] {
  const strongest = (a: HeardCq, b: HeardCq) => b.snrDb - a.snrDb || a.seq - b.seq;
  const km = (q: HeardCq) => (q.grid ? (gridPath(config.myGrid, q.grid)?.km ?? -1) : -1);
  const fresh = (q: HeardCq) => Number(!workedHere(worked, q.call, config));
  const newCall = (q: HeardCq) => Number(!workedWith(worked, q.call).length);
  const by: Record<HuntOrder, (a: HeardCq, b: HeardCq) => number> = {
    unworked: (a, b) => fresh(b) - fresh(a) || strongest(a, b),
    strongest,
    newest: (a, b) => b.sinceMs - a.sinceMs || strongest(a, b),
    farthest: (a, b) => km(b) - km(a) || strongest(a, b),
    new: (a, b) => newCall(b) - newCall(a) || strongest(a, b),
  };
  return [...cqs].sort(by[order]);
}

/**
 * The CQs Hunt may answer after the slot starting at `slotStartMs`: plain CQs heard in it, less
 * stations that ignored Hunt in the last 10 min, in Hunt's order. Dupes are left out unless the
 * operator works dupes; then they come after the other CQs, as in Repeat CQ's queue.
 */
export function huntCandidates(st: SeqState, slotStartMs: number, nowMs: number): HeardCq[] {
  const c = st.config;
  const ignored = st.ignored.filter((i) => nowMs - i.atMs < IGNORE_MS);
  const dupe = (q: HeardCq) => dupeOf(st.worked, q.call, c, nowMs);
  const open = st.cqs.filter((q) => q.heardMs === slotStartMs && (c.workDupes || !dupe(q)) && !ignored.some((i) => sameCall(i.call, q.call)));
  return orderHunt(open, c.huntOrder, st.worked, c).sort((a, b) => Number(dupe(a)) - Number(dupe(b)));
}

const ENDS: ExchangeKind[] = ['rr73', 'rrr', '73'];
const TO_OTHER: ExchangeKind[] = ['report', 'rreport', ...ENDS];
/** LQ8's last message of each side: REPORT+73 from the station that called CQ, 73 from the caller. */
const LQ8_ENDS: ExchangeKind[] = ['rreport', '73'];


class Machine {
  st: SeqState;
  fx: SeqEffect[] = [];

  constructor(st: SeqState) {
    this.st = st;
  }

  get cfg() {
    return this.st.config;
  }

  get len() {
    return SLOT_MS[this.cfg.mode];
  }

  /** Reads a decoded message: with Contest exchange set, the exchange formats too. */
  read(text: string): Exchange {
    return parseExchange(text, formatsOn(this.cfg));
  }

  get lq8(): boolean {
    return this.cfg.mode === 'LQ8';
  }

  /**
   * The parts of a decoded message the QSO reads: in LQ8 each target of a multi-station
   * message, so REPORT+73 or 73 to us inside one counts; in FT8 and FT4 the message as `read`.
   */
  parts(text: string): Exchange[] {
    return this.lq8 ? parseParts(text) : [this.read(text)];
  }

  /** The kinds that end a QSO from the other side: RR73, RRR, 73, or LQ8's REPORT+73 and 73. */
  get ends(): ExchangeKind[] {
    return this.lq8 ? LQ8_ENDS : ENDS;
  }

  /** The QSO runs in `format` from now on; our exchange is fixed again in it. */
  setFormat(format: Format) {
    const p = this.st.partner;
    if (!p || (p.format ?? 'standard') === format) return;
    p.format = format;
    p.exch = null;
  }

  notice(kind: NoticeKind, text: string) {
    this.fx.push({ type: 'notice', kind, text });
  }

  canTransmit(): boolean {
    return this.st.txEnabled && !this.st.paused && notReady(this.st) === null;
  }

  /** Plans `tx` for the next slot of our parity and schedules it when transmitting is possible. */
  plan(tx: TxNum, nowMs: number) {
    const st = this.st;
    if (st.next?.scheduled) this.fx.push({ type: 'cancelTx', stopPlaying: false });
    st.current = tx;
    const text = messages(st)[tx];
    if (!text) {
      st.next = null;
      return;
    }
    let slot = ourSlot(st, nowMs);
    const air = st.onAir;
    if (air?.slotStartMs === slot.slotStartMs) {
      // A newer message replaces ours on air in the slot early in it: a call to a CQ heard while
      // our CQ plays goes out now. Later, or when ours ends a QSO (RR73, RRR, 73) or is the same
      // message, ours plays out and the new one goes a cycle later.
      const early = slot.offsetS - 0.5 <= SHIFT_LIMIT_S[this.cfg.mode] + 1e-9;
      if (early && air.text !== text && air.tx !== 4 && air.tx !== 5) {
        this.fx.push({ type: 'cancelTx', stopPlaying: true });
        st.onAir = null;
      } else slot = { slotStartMs: slot.slotStartMs + 2 * this.len, offsetS: 0.5, tooLateFor: slot.slotStartMs };
    }
    st.next = { tx, text, ...slot, scheduled: false, freqHz: this.txFreq(tx) };
    this.flush();
  }

  /**
   * Hound: the R-report goes where the Fox sent our report, and a repeat 300 Hz away; anything
   * else at the operator's Tx frequency, raised to 1000 Hz. Null outside Hound mode.
   */
  txFreq(tx: TxNum): number | null {
    if (!this.cfg.hound) return null;
    const p = this.st.partner;
    if (tx === 3 && p?.foxHz != null) return this.st.retries > 0 ? houndRepeatHz(p.foxHz) : p.foxHz;
    return this.cfg.txHz < HOUND_MIN_HZ ? houndCallHz(this.cfg.txHz) : null;
  }

  /** Withdraws the planned transmission. */
  unplan() {
    const st = this.st;
    if (st.next?.scheduled) this.fx.push({ type: 'cancelTx', stopPlaying: false });
    st.next = null;
  }

  /** Schedules the planned transmission if it can go out, or withdraws it if it no longer can. */
  flush() {
    const n = this.st.next;
    if (!n) return;
    if (!n.scheduled && this.canTransmit()) {
      this.fx.push({ type: 'scheduleTx', tx: n.tx, text: n.text, slotStartMs: n.slotStartMs, startOffsetS: n.offsetS, freqHz: n.freqHz });
      n.scheduled = true;
    } else if (n.scheduled && !this.canTransmit()) {
      this.fx.push({ type: 'cancelTx', stopPlaying: false });
      n.scheduled = false;
    }
  }

  /** Stops everything at once: Halt, End QSO, audio stops, a mode change, the watchdog. */
  stopAll() {
    const st = this.st;
    st.txEnabled = false;
    st.hunt = false;
    st.stopAfter = false;
    st.watchdogEnding = false;
    st.paused = false;
    st.pausedWhy = null;
    if (st.next) st.next.scheduled = false;
    this.fx.push({ type: 'cancelTx', stopPlaying: true });
  }

  clearQueue() {
    if (!this.st.queue.length) return;
    this.st.queue = [];
    this.fx.push({ type: 'queueChanged', callers: [] });
  }

  /** Back to idle: no partner, no plan, an empty queue. Operator edits other than Tx6 go. */
  reset() {
    const st = this.st;
    this.clearPartner();
    st.phase = 'idle';
    st.resumeCq = false;
    st.current = null;
    st.next = null;
    this.clearQueue();
  }

  resetWatchdog(nowMs: number) {
    const st = this.st;
    st.watchdogFromMs = nowMs;
    // The operator is here: after a QSO the watchdog was letting finish, Hunt and CQ carry on.
    st.watchdogEnding = false;
  }

  /** No partner: operator edits other than Tx6 go, and nothing is paused or lost. */
  clearPartner() {
    const st = this.st;
    st.partner = null;
    st.retries = 0;
    st.lost = null;
    st.paused = false;
    st.pausedWhy = null;
    const tx6 = st.edits[6];
    st.edits = tx6 ? { 6: tx6 } : {};
  }

  newPartner(call: string, d: { grid: string | null; freqHz: number; snrDb: number; dtS: number }) {
    this.clearPartner();
    this.st.partner = {
      call,
      grid: d.grid,
      freqHz: d.freqHz,
      snrDb: d.snrDb,
      dtS: d.dtS,
      reportSent: null,
      reportRcvd: null,
      sentRpt: false,
      sentRRpt: false,
      sentAck: false,
      rcvdRpt: false,
      rcvdRRpt: false,
      rcvdAck: false,
      startMs: null,
      logged: false,
      foxHz: null,
    };
    this.st.houndLogged = null;
  }

  /** The watchdog limit, min, to 0.1. */
  watchdogMin(): number {
    return Math.round((this.cfg.watchdogMs / 60000) * 10) / 10;
  }

  /**
   * A QSO is under way once the station has sent us a message, or called us after our CQ. Calls
   * nobody has answered yet are not: the watchdog ends those at once.
   */
  underway(): boolean {
    const st = this.st;
    const p = st.partner;
    if (!p || st.paused) return false;
    return st.phase === 'cq' || p.rcvdRpt || p.rcvdRRpt || p.rcvdAck || p.logged;
  }

  /**
   * The QSO with the partner is over, logged (`done`) or not. Hunt picks the next station at its
   * next decision. The CQ loop carries on with the next caller or CQ when Run is on, and after a
   * caller who did not finish; a station called from CQ returns to it only when logged with Run
   * on. Otherwise Tx goes off, as WSJT-X does with "Disable Tx after sending 73". Stop after QSO and
   * a watchdog that ran out during the QSO turn Tx off.
   */
  afterQso(nowMs: number, done: boolean) {
    const st = this.st;
    const fromCq = st.phase === 'cq';
    const loop = fromCq || (st.resumeCq && done);
    const stop = st.stopAfter || st.watchdogEnding;
    this.clearPartner();
    st.resumeCq = false;
    if (st.hunt && !stop) {
      st.phase = 'idle';
      st.current = null;
      this.unplan();
      return;
    }
    if (!st.hunt && loop && !stop && (this.cfg.run || (fromCq && !done))) {
      st.phase = 'cq';
      this.nextCaller(nowMs);
      return;
    }
    st.phase = 'idle';
    st.txEnabled = false;
    st.hunt = false;
    st.stopAfter = false;
    st.current = null;
    this.unplan();
    if (st.watchdogEnding) {
      st.watchdogEnding = false;
      this.notice('watchdog', STATUS.watchdog(this.watchdogMin()));
    }
  }

  complete(nowMs: number) {
    const st = this.st;
    const p = st.partner;
    if (!p || p.logged) return;
    p.logged = true;
    const c = this.cfg;
    // The log attaches the running activation and builds the ADIF fields (MFSK for FT4, DATA for LQ8).
    const record: LogQsoRecord = {
      call: bare(p.call),
      grid: p.grid,
      mode: c.mode,
      band: c.band,
      dialHz: c.dialHz,
      audioHz: c.txHz,
      startUtcMs: p.startMs ?? nowMs,
      endUtcMs: nowMs,
      reportSent: formatReport(p.reportSent ?? p.snrDb, this.lq8),
      reportRcvd: p.reportRcvd === null ? '' : formatReport(p.reportRcvd),
      source: 'sequencer',
      decode: { preset: c.preset, snrDb: p.snrDb, dtS: p.dtS, audioHz: p.freqHz },
      stationCallsign: c.myCall,
      myGridsquare: c.myGrid,
    };
    if (partnerFormat(st)) {
      // The report and exchange as on air: STX and SRX hold the exchange without the report.
      Object.assign(record, { reportSent: p.exch?.rst ?? '', reportRcvd: p.rcvd?.rst ?? '', stx: p.exch?.stx ?? '', srx: p.rcvd?.srx ?? '' });
      if (p.exch?.serial != null) {
        c.serial = p.exch.serial + 1;
        this.fx.push({ type: 'serialUsed', next: c.serial });
      }
    }
    st.worked = [...st.worked, { call: record.call, band: c.band, mode: c.mode, day: dayOf(nowMs), grid: p.grid, activationId: c.activationId }];
    st.completed++;
    if (st.hunt) st.huntQsos++;
    this.fx.push({ type: 'logQso', record });
    this.markQueue(nowMs);
  }

  /** The message that answers the partner's last message, or null when there is none. */
  reply(ex: Exchange, nowMs: number): TxNum | 'complete' | 'incomplete' | 'done' | null {
    if (this.lq8) return this.replyLq8(ex, nowMs);
    const p = this.st.partner!;
    // Replies go in the format the station sends.
    const took = () => {
      this.setFormat(ex.format ?? 'standard');
      if (ex.rcvd) p.rcvd = ex.rcvd;
      else p.reportRcvd = ex.report;
      if (ex.grid) p.grid = ex.grid;
      p.rcvdRpt = true;
    };
    switch (ex.kind) {
      case 'grid':
        this.setFormat('standard');
        if (ex.grid) p.grid = ex.grid;
        return 2;
      case 'call':
        return 2;
      case 'report':
        took();
        return 3;
      case 'rreport':
        took();
        p.rcvdRRpt = true;
        return 4;
      case 'rr73':
      case 'rrr':
        p.rcvdAck = true;
        if (p.logged) return 'done';
        if (p.sentRRpt) return 'complete';
        return 'incomplete';
      case '73':
        p.rcvdAck = true;
        if (p.logged) return 'done';
        if (p.sentRRpt) {
          this.complete(nowMs);
          return 'done';
        }
        return 'incomplete';
      default:
        return null;
    }
  }

  /**
   * LQ8's replies. Their call (grid and report) gets REPORT+73; their REPORT+73 after our call
   * logs the QSO and gets 73 ('complete'), or REPORT+73 when ours has not gone; their 73 after
   * our REPORT+73 logs it. A 73 before we sent REPORT+73 ends the QSO unlogged.
   */
  replyLq8(ex: Exchange, nowMs: number): TxNum | 'complete' | 'incomplete' | 'done' | null {
    const p = this.st.partner!;
    switch (ex.kind) {
      case 'report':
        p.reportRcvd = ex.report;
        if (ex.grid) p.grid = ex.grid;
        p.rcvdRpt = true;
        return 3;
      case 'rreport':
        p.reportRcvd = ex.report;
        p.rcvdRpt = true;
        p.rcvdRRpt = true;
        if (p.logged) return 'done';
        if (p.sentRpt) {
          p.rcvdAck = true;
          return 'complete';
        }
        return 3;
      case '73':
        p.rcvdAck = true;
        if (p.logged) return 'done';
        if (p.sentRRpt) {
          this.complete(nowMs);
          return 'done';
        }
        return 'incomplete';
      default:
        return null;
    }
  }

  /** Fixes the report we send the first time a report goes into a message (in LQ8 also Tx1, the call). */
  fixReport(tx: TxNum) {
    const p = this.st.partner;
    const carries = tx === 2 || tx === 3 || (this.lq8 && tx === 1);
    if (p && carries && p.reportSent === null) p.reportSent = reportOf(p.snrDb, this.cfg.mode);
    if (p && (tx === 2 || tx === 3) && !p.exch) {
      const x = ourExchange(this.st);
      if (x && 'ok' in x) p.exch = x.ok;
    }
  }

  goTo(tx: TxNum, nowMs: number) {
    const st = this.st;
    const same = st.lastSent?.tx === tx && st.current === tx;
    st.retries = same ? st.retries + 1 : 0;
    // Hunt's own limit covers the calls before an answer; a QSO under way keeps the usual one.
    const limit = st.hunt && tx === 1 ? (this.cfg.huntCalls ?? this.cfg.maxRetries + 1) - 1 : this.cfg.maxRetries;
    if (same && st.retries > limit) {
      this.giveUp(nowMs);
      return;
    }
    this.fixReport(tx);
    this.plan(tx, nowMs);
  }

  /** Answering stops calling and keeps Tx enabled on the last message, as WSJT-X does. */
  pause(why: string) {
    const st = this.st;
    st.paused = true;
    st.pausedWhy = why;
    if (st.next?.scheduled) this.fx.push({ type: 'cancelTx', stopPlaying: false });
    if (st.next) st.next.scheduled = false;
  }

  /** Hunt leaves a station that did not answer alone for 10 min. */
  ignore(call: string, nowMs: number) {
    const st = this.st;
    st.ignored = [...st.ignored.filter((i) => !sameCall(i.call, call) && nowMs - i.atMs < IGNORE_MS), { call: bare(call), atMs: nowMs }];
  }

  giveUp(nowMs: number) {
    const st = this.st;
    const call = bare(st.partner?.call ?? '');
    if (this.cfg.hound && st.partner?.rcvdRpt) {
      this.notice('no-reply', STATUS.noReplyNotLogged(call));
      this.afterQso(nowMs, false);
      return;
    }
    if (st.phase === 'answering') {
      if (st.hunt) {
        this.ignore(call, nowMs);
        this.notice('no-reply', STATUS.noReply(call));
        this.afterQso(nowMs, false);
        return;
      }
      this.pause(PAUSED.noReply);
      this.notice('no-reply', STATUS.noReply(call));
      return;
    }
    // Repeats of RR73 to a caller who keeps sending the R-report end a QSO that is logged already.
    if (st.partner?.logged) {
      this.afterQso(nowMs, true);
      return;
    }
    this.notice('dropped', STATUS.noReplyNotLogged(call));
    this.afterQso(nowMs, false);
  }

  /** CQ and Run: answers the next caller in the queue, or calls CQ again. */
  nextCaller(nowMs: number) {
    const st = this.st;
    const pick = this.ordered().find((c) => this.cfg.workDupes || !c.dupe);
    if (!pick) {
      this.clearPartner();
      st.parity = this.cfg.cqParity;
      this.plan(6, nowMs);
      return;
    }
    st.queue = st.queue.filter((c) => c !== pick);
    this.fx.push({ type: 'queueChanged', callers: this.ordered() });
    this.newPartner(pick.call, pick);
    st.parity = opposite(parityOf(pick.heardMs, this.cfg.mode));
    const tx = this.reply({ to: this.cfg.myCall, from: pick.call, kind: pick.kind, grid: pick.grid, report: pick.report, modifier: null, format: pick.format, rcvd: pick.rcvd }, nowMs);
    const t: TxNum = typeof tx === 'number' ? tx : this.lq8 ? 3 : 2;
    this.fixReport(t);
    st.retries = 0;
    this.plan(t, nowMs);
  }

  ordered(): Caller[] {
    return orderQueue(this.st.queue, this.cfg.order);
  }

  isDupe(call: string, nowMs: number): boolean {
    return dupeOf(this.st.worked, call, this.cfg, nowMs);
  }

  markQueue(nowMs: number) {
    for (const c of this.st.queue) {
      c.dupe = this.isDupe(c.call, nowMs);
      c.isNew = !workedWith(this.st.worked, c.call).length;
    }
  }

  /**
   * Puts the stations calling us in the slot just decoded in the queue (CQ and Repeat CQ). Only
   * that slot's callers are candidates, with Repeat CQ on or off: a station heard earlier and not
   * since has most likely moved on, and a report to it would repeat into silence for up to 4
   * transmissions. Returns true when the queue changed. A later pass (`more`) only adds: the
   * final pass of its slot already renewed the queue. A slot of our own parity renews nothing.
   */
  addCallers(slotStartMs: number, decodes: Decode[], nowMs: number, more = false): boolean {
    const st = this.st;
    const me = this.cfg.myCall;
    let changed = false;
    const ours = st.parity !== null && parityOf(slotStartMs, this.cfg.mode) === st.parity;
    if (!more && !ours) {
      if (st.queue.length) changed = true;
      st.queue = [];
    }
    for (const d of decodes) {
      const ex = this.read(d.text);
      if (!sameCall(ex.to, me) || !ex.from || sameCall(ex.from, me)) continue;
      if (!['grid', 'call', 'report', 'rreport'].includes(ex.kind)) continue;
      if (st.partner && sameCall(st.partner.call, ex.from)) continue;
      const found = st.queue.find((c) => sameCall(c.call, ex.from));
      const grid = ex.grid ?? found?.grid ?? null;
      const entry: Caller = {
        call: ex.from,
        grid,
        kind: ex.kind,
        report: ex.report,
        snrDb: d.snr_db,
        dtS: d.dt_s,
        freqHz: d.freq_hz,
        heardMs: slotStartMs,
        seq: found?.seq ?? st.seq++,
        dupe: this.isDupe(ex.from, nowMs),
        isNew: !workedWith(st.worked, ex.from).length,
        distanceKm: grid ? (gridPath(this.cfg.myGrid, grid)?.km ?? null) : null,
        format: ex.format,
        rcvd: ex.rcvd,
      };
      if (found) Object.assign(found, entry);
      else st.queue.push(entry);
      changed = true;
    }
    if (changed) this.fx.push({ type: 'queueChanged', callers: this.ordered() });
    return changed;
  }

  /**
   * Keeps the CQs of the last few slots for Hunt. A station heard sending anything else is in a
   * QSO and leaves the list. A directed CQ (CQ DX, CQ NA, CQ POTA) stays only when its sender is
   * in `directed`: the country file says the operator is a station it asks for.
   */
  noteCqs(slotStartMs: number, decodes: Decode[], nowMs: number, directed: readonly string[] = []) {
    const st = this.st;
    const me = this.cfg.myCall;
    const busy: string[] = [];
    const cqs = st.cqs.filter((q) => slotStartMs - q.heardMs <= STALE_SLOTS * this.len);
    for (const d of decodes) {
      const ex = this.read(d.text);
      if (!ex.from || sameCall(ex.from, me)) continue;
      if (ex.kind !== 'cq') {
        busy.push(ex.from);
        continue;
      }
      if (ex.modifier && !directed.some((c) => sameCall(c, ex.from!))) continue;
      const found = cqs.find((q) => sameCall(q.call, ex.from));
      const entry: HeardCq = {
        call: ex.from,
        grid: ex.grid ?? found?.grid ?? null,
        snrDb: d.snr_db,
        dtS: d.dt_s,
        freqHz: d.freq_hz,
        heardMs: slotStartMs,
        sinceMs: found && slotStartMs - found.heardMs <= 2 * this.len ? found.sinceMs : slotStartMs,
        seq: found?.heardMs === slotStartMs ? found.seq : st.seq++,
      };
      if (found) Object.assign(found, entry);
      else cqs.push(entry);
    }
    st.cqs = cqs.filter((q) => !busy.some((b) => sameCall(b, q.call)));
    if (st.ignored.length) st.ignored = st.ignored.filter((i) => nowMs - i.atMs < IGNORE_MS);
    if (st.lostTo.length) st.lostTo = st.lostTo.filter((l) => nowMs - l.atMs < IGNORE_MS);
  }

  /** Hunt with nobody in a QSO: calls the first CQ heard in the slot just decoded. */
  huntPick(slotStartMs: number, nowMs: number) {
    const st = this.st;
    if (!st.hunt || !st.txEnabled || st.partner) return;
    const pick = huntCandidates(st, slotStartMs, nowMs)[0];
    if (!pick) return;
    this.newPartner(pick.call, pick);
    st.phase = 'answering';
    st.parity = opposite(parityOf(pick.heardMs, this.cfg.mode));
    st.lastSent = null;
    this.plan(1, nowMs);
  }

  /**
   * The station we call, before it has answered us, sends a report, an R-report, RR73 or 73 to
   * another station: calling stops. Hunt moves on to the next CQ at once. Called by hand with
   * tail-ending on, one more call goes out in the next slot of our parity once they send RR73 or
   * 73 to that station (or call CQ). Returns true when this decides the slot.
   */
  lostStation(e: Extract<SeqEvent, { type: 'slotDecoded' }>, sentLastSlot: boolean): boolean {
    const st = this.st;
    const p = st.partner!;
    if (p.rcvdRpt || p.rcvdAck || p.logged) return false;
    const me = this.cfg.myCall;
    const theirs = e.decodes.flatMap((d) => this.parts(d.text)).filter((x) => sameCall(x.from, p.call));
    const toOther = theirs.filter((x) => x.to && !sameCall(x.to, me) && TO_OTHER.includes(x.kind)).at(-1);
    const call = bare(p.call);
    const lost = st.lost;
    if (!lost) {
      if (!toOther) return false;
      const other = bare(toOther.to!);
      st.lost = { other, state: 'watching', sinceMs: e.slotStartMs };
      this.fx.push({ type: 'lostTo', call, other, slotStartMs: e.slotStartMs });
      this.unplan();
      // Hunt never waits for a lost station: another CQ is worth more than a tail-end call.
      if (!this.cfg.tailEnd || st.hunt) {
        this.notice('lost', STATUS.answered(call, other));
        // Hunt: a station that answers another station twice in 10 min does not hear us well,
        // so it is left alone for 10 min, as one that does not reply.
        const twice = st.hunt && st.lostTo.some((l) => sameCall(l.call, call) && e.nowMs - l.atMs < IGNORE_MS);
        if (st.hunt) st.lostTo = [...st.lostTo.filter((l) => !sameCall(l.call, call) && e.nowMs - l.atMs < IGNORE_MS), { call, atMs: e.nowMs }];
        this.drop(PAUSED.answered(other), e.nowMs, twice);
        return true;
      }
      this.notice('lost', STATUS.answered(call, other));
      if (this.ends.includes(toOther.kind)) this.tailCall(e);
      return true;
    }
    if (lost.state === 'watching') {
      const ended = theirs.some((x) => x.kind === 'cq' || (this.ends.includes(x.kind) && x.to && !sameCall(x.to, me)));
      if (ended) {
        this.tailCall(e);
        return true;
      }
      if (e.slotStartMs - lost.sinceMs > TAIL_WATCH_SLOTS * this.len) {
        this.notice('lost', STATUS.stillWorking(call, lost.other));
        this.drop(PAUSED.working(lost.other), e.nowMs, false);
      }
      return true;
    }
    // One more call went out: an answer goes on as usual, anything else ends it.
    if (sentLastSlot || toOther) {
      this.notice('no-reply', STATUS.noReply(call));
      this.drop(PAUSED.noReply, e.nowMs, true);
      return true;
    }
    return false;
  }

  /** Calls the lost station once more, in the next slot of our parity. */
  tailCall(e: Extract<SeqEvent, { type: 'slotDecoded' }>) {
    const st = this.st;
    st.lost = { ...st.lost!, state: 'called' };
    st.parity = opposite(parityOf(e.slotStartMs, this.cfg.mode));
    st.retries = 0;
    st.lastSent = null;
    this.plan(st.current ?? 1, e.nowMs);
  }

  /** Answering gives up on a station: Hunt moves on, by hand the call pauses on its last message. */
  drop(why: string, nowMs: number, ignored: boolean) {
    const st = this.st;
    if (st.hunt) {
      if (ignored && st.partner) this.ignore(st.partner.call, nowMs);
      this.afterQso(nowMs, false);
      return;
    }
    st.lost = null;
    this.pause(why);
  }

  slotDecoded(e: Extract<SeqEvent, { type: 'slotDecoded' }>) {
    const st = this.st;
    if (e.pass === 'late') {
      // Only the decodes no pass of this slot has brought yet, and only for the slot decided last.
      const seen = st.decided;
      if (seen?.slotStartMs !== e.slotStartMs) return;
      const fresh = e.decodes.filter((d) => !seen.texts.includes(d.text));
      if (!fresh.length) return;
      seen.texts.push(...fresh.map((d) => d.text));
      e = { ...e, decodes: fresh };
    } else if (e.pass === 'final') st.decided = { slotStartMs: e.slotStartMs, texts: e.decodes.map((d) => d.text) };
    // Keep the partner's latest signal for the report and the log.
    if (st.partner) {
      const heard = e.decodes.filter((d) => parseParts(d.text, formatsOn(this.cfg)).some((x) => sameCall(x.from, st.partner!.call)));
      const last = heard[heard.length - 1];
      if (last) Object.assign(st.partner, { snrDb: last.snr_db, dtS: last.dt_s, freqHz: last.freq_hz });
    }
    if (st.phase === 'cq' && e.pass === 'early') {
      if (this.cfg.run) this.addCallers(e.slotStartMs, e.decodes, e.nowMs);
      return;
    }
    if (e.pass === 'early') return;
    this.noteCqs(e.slotStartMs, e.decodes, e.nowMs, e.directed);
    this.decide(e);
    if (st.hunt && st.phase === 'idle') this.huntPick(e.slotStartMs, e.nowMs);
  }

  /**
   * Acts on a slot's decodes. A later pass (`late`) acts only on what its decodes hold: a reply,
   * the partner answering another station, a caller. What they lack was the final pass's to act
   * on, so nothing repeats or moves on for want of an answer.
   */
  decide(e: Extract<SeqEvent, { type: 'slotDecoded' }>) {
    const st = this.st;
    const me = this.cfg.myCall;
    const more = e.pass === 'late';
    if (st.phase === 'idle') return;
    // Replies come in the other parity; the slot we transmitted in tells us nothing.
    if (st.parity && parityOf(e.slotStartMs, this.cfg.mode) === st.parity) return;
    const sentLastSlot = !more && st.lastSent?.slotStartMs === e.slotStartMs - this.len;

    if (this.cfg.hound && st.phase === 'answering' && st.partner && !st.partner.logged) {
      this.houndDecide(e, sentLastSlot, more);
      return;
    }
    const added = st.phase === 'cq' && this.addCallers(e.slotStartMs, e.decodes, e.nowMs, more);

    if (st.partner) {
      const p = st.partner;
      const replies = e.decodes.flatMap((d) => this.parts(d.text)).filter((x) => sameCall(x.to, me) && sameCall(x.from, p.call));
      const ex = replies[replies.length - 1];
      if (p.logged) {
        // After RR73: the QSO is in the log. A station that missed our RR73 and repeats its
        // R-report gets it again, in every mode, up to maxRetries; otherwise the QSO is over.
        if (ex?.kind === 'rreport') {
          this.goTo(this.lq8 ? 5 : 4, e.nowMs);
          return;
        }
        if (!more) this.afterQso(e.nowMs, true);
        return;
      }
      if (ex) st.lost = null;
      else if (st.phase === 'answering' && !st.paused && this.lostStation(e, sentLastSlot)) return;
      // Hunt: while the station called has not answered, a station calling us comes first. Working
      // someone who wants a QSO beats calling one who does not hear us.
      if (st.hunt && !ex && !more && !p.rcvdRpt && !p.rcvdRRpt && !p.rcvdAck) {
        this.addCallers(e.slotStartMs, e.decodes, e.nowMs, more);
        if (this.ordered().some((c) => (this.cfg.workDupes || !c.dupe) && !sameCall(c.call, p.call))) {
          st.queue = st.queue.filter((c) => !sameCall(c.call, p.call));
          this.nextCaller(e.nowMs);
          return;
        }
      }
      const r = ex ? this.reply(ex, e.nowMs) : null;
      if (r === 'complete') {
        this.complete(e.nowMs);
        this.goTo(5, e.nowMs);
        return;
      }
      if (r === 'incomplete') {
        this.notice('incomplete', STATUS.endedEarly(bare(p.call)));
        this.afterQso(e.nowMs, false);
        return;
      }
      if (r === 'done') {
        this.afterQso(e.nowMs, true);
        return;
      }
      if (typeof r === 'number') {
        this.goTo(r, e.nowMs);
        return;
      }
      if (more) return;
      if (sentLastSlot && st.current) {
        if (st.paused) return;
        this.goTo(st.current, e.nowMs);
        return;
      }
      if (st.next && !st.next.scheduled && st.current) this.plan(st.current, e.nowMs);
      return;
    }

    // Calling CQ with nobody in the QSO.
    if (st.phase === 'cq') {
      const callers = this.ordered().filter((c) => this.cfg.workDupes || !c.dupe);
      if (callers.length && (!more || added)) {
        this.nextCaller(e.nowMs);
        return;
      }
      if (!more && (sentLastSlot || !st.next)) this.plan(6, e.nowMs);
    }
  }

  /**
   * Hound (FT8 DXpedition mode): the Fox works several Hounds in each slot, in standard messages
   * and multi-call messages, so only the parts addressed to us count and the Fox working others
   * never reads as a lost station. A report gets the R-report at the frequency it came on; RR73
   * after our report logs the QSO and Tx goes off. Tx1 repeats until the Fox answers or the
   * watchdog stops it; the R-report repeats up to the retry limit, 300 Hz away.
   */
  houndDecide(e: Extract<SeqEvent, { type: 'slotDecoded' }>, sentLastSlot: boolean, more = false) {
    const st = this.st;
    const p = st.partner!;
    const me = this.cfg.myCall;
    const toUs = e.decodes.flatMap((d) => parseParts(d.text).flatMap((x) => (sameCall(x.to, me) && fromFox(x, p.call) ? [{ x, d }] : [])));
    // The Fox sends RR73 only after hearing our R-report, so an RR73 without a report to us is
    // another Hound's.
    if (p.rcvdRpt && toUs.some(({ x }) => ENDS.includes(x.kind))) {
      p.rcvdAck = true;
      this.complete(e.nowMs);
      st.houndLogged = bare(p.call);
      this.afterQso(e.nowMs, true);
      return;
    }
    const rpt = toUs.filter(({ x }) => x.kind === 'report' || x.kind === 'rreport').at(-1);
    if (rpt) {
      p.reportRcvd = rpt.x.report;
      p.rcvdRpt = true;
      p.foxHz = Math.round(rpt.d.freq_hz);
      Object.assign(p, { snrDb: rpt.d.snr_db, dtS: rpt.d.dt_s });
      st.paused = false;
      st.pausedWhy = null;
      this.goTo(3, e.nowMs);
      return;
    }
    if (more) return;
    if (sentLastSlot && st.current && !st.paused) {
      // Tx1 repeats with no limit, as WSJT-X's Hound does; the watchdog ends it.
      if (st.current === 1) this.plan(1, e.nowMs);
      else this.goTo(st.current, e.nowMs);
      return;
    }
    if (st.next && !st.next.scheduled && st.current) this.plan(st.current, e.nowMs);
  }

  callStation(e: Extract<SeqEvent, { type: 'callStation' }>) {
    const st = this.st;
    const me = this.cfg.myCall;
    const parts = parseParts(e.decode.text, formatsOn(this.cfg));
    const ex = parts.find((x) => sameCall(x.to, me)) ?? parts[0];
    let dx: string | null;
    if (ex.kind === 'cq') dx = ex.from;
    else if (sameCall(ex.to, me)) dx = ex.from;
    else if (sameCall(ex.from, me)) dx = ex.to;
    else dx = ex.from ?? ex.to;
    if (ex.multi && dx === '<...>') {
      this.notice('cannot-call', this.lq8 ? STATUS.senderUnknown : STATUS.foxUnknown);
      return;
    }
    if (ex.multi && dx) dx = bare(dx);
    if (!dx || sameCall(dx, me)) {
      this.notice('cannot-call', STATUS.noCall);
      return;
    }
    this.resetWatchdog(e.nowMs);
    if (!st.partner || !sameCall(st.partner.call, dx)) {
      this.newPartner(dx, { grid: ex.grid, freqHz: e.decode.freq_hz, snrDb: e.decode.snr_db, dtS: e.decode.dt_s });
    } else {
      Object.assign(st.partner, { freqHz: e.decode.freq_hz, snrDb: e.decode.snr_db, dtS: e.decode.dt_s });
      st.paused = false;
      st.pausedWhy = null;
      st.lost = null;
      st.retries = 0;
    }
    // A station called by hand follows the answering path: CQ stops until this QSO is done.
    const fromCq = st.phase === 'cq' && !st.hunt;
    st.resumeCq = fromCq || (st.phase === 'answering' && st.resumeCq);
    if (fromCq) this.clearQueue();
    st.queue = st.queue.filter((c) => !sameCall(c.call, dx));
    st.parity = opposite(parityOf(e.slotStartMs, this.cfg.mode));
    st.phase = 'answering';
    st.txEnabled = true;
    st.lastSent = null;
    // With Contest exchange set, a CQ that names a format (CQ FD, CQ RU) or a station sending one
    // gets our exchange at once.
    if (formatsOn(this.cfg)) this.setFormat(ex.kind === 'cq' ? cqFormat(ex.modifier) : (ex.format ?? st.partner!.format ?? 'standard'));
    const addressed = sameCall(ex.to, me) ? this.reply(ex, e.nowMs) : null;
    if (this.cfg.hound && st.partner && (addressed === 3 || addressed === 4)) st.partner.foxHz = Math.round(e.decode.freq_hz);
    if (addressed === 'complete') {
      this.complete(e.nowMs);
      this.goTo(5, e.nowMs);
      return;
    }
    const tx: TxNum = typeof addressed === 'number' ? addressed : partnerFormat(st) ? 2 : 1;
    this.fixReport(tx);
    this.plan(tx, e.nowMs);
    const why = notReady(st);
    if (why) this.notice('not-ready', why);
  }

  callCq(nowMs: number) {
    const st = this.st;
    this.resetWatchdog(nowMs);
    this.clearPartner();
    st.phase = 'cq';
    st.hunt = false;
    st.resumeCq = false;
    st.lastSent = null;
    st.parity = this.cfg.cqParity;
    st.txEnabled = true;
    this.plan(6, nowMs);
    const why = notReady(st);
    if (why) this.notice('not-ready', why);
  }

  /**
   * Hunt on: CQ stops. A QSO under way carries on and Hunt picks after it; a CQ with nobody in a
   * QSO, or a call that gave up, ends at once. Picks at once when a CQ from the slot just ended
   * can still be answered in the slot under way. Hunt off: a QSO under way finishes, then Tx goes
   * off.
   */
  hunt(on: boolean, nowMs: number) {
    const st = this.st;
    this.resetWatchdog(nowMs);
    st.stopAfter = false;
    if (!on) {
      st.hunt = false;
      if (!st.partner || st.paused) {
        this.clearPartner();
        st.phase = 'idle';
        st.txEnabled = false;
        st.current = null;
        this.unplan();
      }
      return;
    }
    st.hunt = true;
    st.huntQsos = 0;
    st.resumeCq = false;
    if (!st.partner || st.paused || st.lost?.state === 'watching') {
      this.clearPartner();
      st.phase = 'idle';
      st.current = null;
      this.unplan();
      this.clearQueue();
    }
    st.txEnabled = true;
    const why = notReady(st);
    if (why) this.notice('not-ready', why);
    const cur = slotStart(nowMs, this.cfg.mode);
    if (!st.partner && (nowMs - cur) / 1000 + LEAD_S <= 0.5 + LATE_S[this.cfg.mode]) this.huntPick(cur - this.len, nowMs);
    this.flush();
  }

  txStarted(e: Extract<SeqEvent, { type: 'txStarted' }>) {
    const st = this.st;
    const n = st.next;
    // A transmission other than the planned one (replaced after it reached the audio graph)
    // is on air: note it, and keep the plan, which the audio layer reports as missed.
    if (!n || n.slotStartMs !== e.slotStartMs || n.text !== e.text) {
      const tx = (Object.entries(messages(st)).find(([, t]) => t === e.text)?.[0] ?? '6') as unknown as TxNum;
      st.onAir = { tx: Number(tx) as TxNum, text: e.text, slotStartMs: e.slotStartMs, freqHz: null };
      if (this.cfg.watchdogRefresh && e.text !== st.lastTxText) this.resetWatchdog(e.nowMs);
      st.lastTxText = e.text;
      return;
    }
    st.onAir = { tx: n.tx, text: n.text, slotStartMs: n.slotStartMs, freqHz: n.freqHz };
    if (this.cfg.watchdogRefresh && n.text !== st.lastTxText) this.resetWatchdog(e.nowMs);
    st.lastTxText = n.text;
    if (st.partner && st.partner.startMs === null && n.tx !== 6) st.partner.startMs = e.slotStartMs + n.offsetS * 1000;
    st.next = null;
  }

  txEnded(e: Extract<SeqEvent, { type: 'txEnded' }>) {
    const st = this.st;
    const sent = st.onAir;
    if (!sent || sent.slotStartMs !== e.slotStartMs || sent.text !== e.text) return;
    st.onAir = null;
    if (!e.complete) return;
    st.lastSent = sent;
    const p = st.partner;
    if (!p) return;
    if (sent.tx === 2 || (this.lq8 && sent.tx === 1)) p.sentRpt = true;
    if (sent.tx === 3) {
      p.sentRpt = true;
      p.sentRRpt = true;
    }
    if (sent.tx === 4) {
      p.sentAck = true;
      if (p.rcvdRRpt) {
        this.complete(e.nowMs);
        // The next decode decides, whether we called CQ or the station: a repeated R-report gets
        // RR73 again, anything else ends the QSO. Stop after QSO and the watchdog end it now.
        if (st.stopAfter || st.watchdogEnding) this.afterQso(e.nowMs, true);
      }
    }
    if (sent.tx === 5) this.afterQso(e.nowMs, true);
  }

  tick(nowMs: number) {
    const st = this.st;
    const limit = this.cfg.watchdogMs;
    // A QSO the watchdog let finish that paused or ended some other way: Tx goes off now.
    if (st.watchdogEnding && st.txEnabled && (st.paused || !st.partner)) {
      this.stopAll();
      this.notice('watchdog', STATUS.watchdog(this.watchdogMin()));
      return;
    }
    if (st.txEnabled && limit > 0 && nowMs - st.watchdogFromMs >= limit && !st.watchdogEnding) {
      // A QSO under way finishes first, and Hunt and Repeat CQ start nothing after it.
      if (this.underway()) {
        st.watchdogEnding = true;
        this.notice('watchdog', STATUS.watchdogLast);
        return;
      }
      this.stopAll();
      this.notice('watchdog', STATUS.watchdog(this.watchdogMin()));
      return;
    }
    const n = st.next;
    if (n && !n.scheduled && st.current && nowMs > n.slotStartMs + (0.5 + LATE_S[this.cfg.mode]) * 1000) this.plan(st.current, nowMs);
  }
}

/** Applies one event. The input state is not changed. */
export function reduce(state: SeqState, e: SeqEvent): SeqResult {
  // The worked list has an entry for each QSO in the log and never changes in place: every state
  // shares it, so an event costs the same however long the log is.
  const { worked, ...rest } = state;
  const st: SeqState = { ...structuredClone(rest), worked };
  const m = new Machine(st);
  switch (e.type) {
    case 'slotDecoded':
      m.slotDecoded(e);
      break;
    case 'callStation':
      m.callStation(e);
      break;
    case 'callCq':
      m.callCq(e.nowMs);
      break;
    case 'hunt':
      m.hunt(e.on, e.nowMs);
      break;
    case 'enableTx':
      st.txEnabled = e.on;
      if (e.on) {
        m.resetWatchdog(e.nowMs);
        st.paused = false;
        st.pausedWhy = null;
        // Never while a lost station is still in its QSO.
        const watching = st.lost?.state === 'watching';
        if (st.current && !watching && (!st.next || st.next.slotStartMs + (0.5 + LATE_S[st.config.mode]) * 1000 < e.nowMs)) m.plan(st.current, e.nowMs);
        const why = notReady(st);
        if (why) m.notice('not-ready', why);
      } else if (st.next) st.next.scheduled = false;
      if (!e.on) m.fx.push({ type: 'cancelTx', stopPlaying: false });
      m.flush();
      break;
    case 'stopAfterQso':
      st.stopAfter = e.on;
      m.resetWatchdog(e.nowMs);
      break;
    case 'halt':
      m.stopAll();
      // Calling CQ with nobody in a QSO has no state worth keeping: back to idle.
      if (st.phase === 'cq' && !st.partner) {
        st.phase = 'idle';
        st.current = null;
        st.next = null;
        st.queue = [];
      }
      break;
    case 'logNow':
      if (loggable(st.partner)) m.complete(e.nowMs);
      break;
    case 'endQso':
      // The operator ends the QSO: Tx, Run and Hunt stop and the sequencer goes back to idle.
      // Nothing is logged; a QSO already logged stays in the log.
      m.stopAll();
      m.reset();
      break;
    case 'txStarted':
      m.txStarted(e);
      break;
    case 'txEnded':
      m.txEnded(e);
      break;
    case 'txMissed':
      if (st.next?.slotStartMs === e.slotStartMs && st.current) {
        st.next.scheduled = false;
        // Not the same slot again: it went by, or another transmission holds the output.
        const len = SLOT_MS[st.config.mode];
        m.plan(st.current, Math.max(e.nowMs, e.slotStartMs + len + 1));
      }
      break;
    case 'txRefused':
      // Planning again at once would be refused again in the same call stack, slot after slot.
      if (st.next?.slotStartMs === e.slotStartMs) st.next.scheduled = false;
      break;
    case 'audioStopped':
      if (st.txEnabled || st.hunt) m.notice('audio', STATUS.audioStopped);
      m.stopAll();
      st.audioOk = false;
      break;
    case 'audioResumed':
      st.audioOk = true;
      break;
    case 'touch':
      m.resetWatchdog(e.nowMs);
      break;
    case 'tick':
      m.tick(e.nowMs);
      break;
    case 'editMessage': {
      const text = e.text.trim().toUpperCase().replace(/\s+/g, ' ');
      if (text) st.edits[e.tx] = text;
      else delete st.edits[e.tx];
      m.resetWatchdog(e.nowMs);
      if (st.next && st.next.tx === e.tx && !st.onAir) m.plan(e.tx, e.nowMs);
      break;
    }
    case 'chooseNext':
      m.resetWatchdog(e.nowMs);
      if (e.tx === 6 && st.phase !== 'cq') {
        m.callCq(e.nowMs);
        break;
      }
      st.lost = null;
      m.fixReport(e.tx);
      st.retries = 0;
      m.plan(e.tx, e.nowMs);
      break;
    case 'configure': {
      const was = { ...st.config };
      Object.assign(st.config, e.patch);
      const changed = (k: keyof SeqConfig) => e.patch[k] !== undefined && e.patch[k] !== was[k];
      // Choosing a band applies it and Tx keeps its state. A new mode changes the slot length,
      // and Hound changes the frequencies and the exchange, so a QSO in progress cannot carry
      // on: everything stops.
      if (changed('mode') || changed('hound')) {
        st.houndLogged = null;
        m.stopAll();
        m.reset();
        break;
      }
      // Run off: the queue goes; the QSO in progress carries on.
      if (changed('run') && !st.config.run) m.clearQueue();
      // A new activation starts with no dupes: callers waiting are marked again at once.
      if (changed('activationId')) m.markQueue(e.nowMs);
      if (changed('order') || changed('workDupes') || changed('activationId')) m.fx.push({ type: 'queueChanged', callers: m.ordered() });
      // Only a change to the message text plans the transmission again; Settings sends every
      // value whenever one changes, and a new plan would replace a transmission about to start.
      if (st.next && !st.onAir && st.current && (changed('myCall') || changed('myGrid') || changed('ack') || changed('cqModifier') || changed('exchange'))) m.plan(st.current, e.nowMs);
      // A message left empty for want of a Contest exchange part goes out once the part is there.
      else if (!st.next && !st.onAir && st.current && st.txEnabled && !st.paused && st.partner && (changed('exchange') || changed('myGrid') || changed('serial'))) m.plan(st.current, e.nowMs);
      m.flush();
      break;
    }
    case 'setWorked':
      st.worked = e.worked;
      m.markQueue(e.nowMs);
      break;
  }
  return { state: st, effects: m.fx };
}
