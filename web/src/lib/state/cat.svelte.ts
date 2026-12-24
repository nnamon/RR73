/**
 * Rig control in the app (docs/design/cat.md): one radio over one serial port in desktop Chromium,
 * the IC-705, the FT-991A or the FT-891 over its USB cable or the KX2 through a Digirig, as chosen
 * in Settings › Rig control.
 * Connect radio opens the browser's port chooser from a tap; a port the operator allowed opens
 * again by itself when the app opens, and Disconnect radio forgets it. The radio's state goes to
 * lib/state/radio.svelte.ts for the rest of the app.
 *
 * Connecting lowers the port's DTR and RTS lines (lib/cat/serial.ts), waits OPEN_SETTLE_MS and
 * drops what arrived meanwhile, then reads the radio. On a Yaesu's port RTS goes high, as the radio
 * answers only then, and nothing but the question who it is goes out before the answer. The port
 * closes again without one, and when the other model gives it. Connecting sends no PTT and changes
 * no setting, with one exception: a radio that reports transmitting gets PTT off when RR73 may have
 * left it keyed (this page lost the port, or the stored leftKeyed flag says an earlier page went
 * while keyed) or Key the radio with CAT is on. A KX2's port opens by itself only after MIC BTN
 * last read OFF, and no port opens by itself after an attempt on the radio that never connected:
 * the browser may have closed in it (lib/cat/connect-log.ts). RR73 opens only the port the operator
 * chose: Connect radio takes back the browser's permission for the other ports (portsToForget), and
 * on opening the app RR73 opens the allowed port only when exactly one of the chosen kind is there.
 *
 * Safety: Halt (and with it the page hiding or closing, audio stopping and the output changing,
 * lib/state/station.svelte.ts) sends PTT off while Key the radio with CAT is on or RR73 holds PTT.
 * A lost port, and a radio that stops answering or says receive while keyed, turn Tx off as when
 * audio stops. A shifted transmission's receive dial goes back after PTT off, and on the next
 * connection when the port went first; a radio that does not take it back turns Tx off.
 */

import { CatRadio, LOST_LIMIT, type CatTimers, type DialShift, type RadioState } from '../cat/radio';
import { LINES_RTS_HIGH, SerialLink, choosePort, civPort, grantedPorts, kx2Port, serialApi, yaesuPort, type SerialApiLike, type SerialOptionsLike, type SerialPortLike } from '../cat/serial';
import { isDesktop } from '../app/desktop';
import { desktopSerialApi } from './desktop-serial.svelte';
import { beginAttempt, lastAttempt, lastAttemptStopped, logFailure, logStep, resetConnectLog, restoreAttempt, stoppedText, type ConnectVia } from '../cat/connect-log';
import { kx2Codec, loadCatWasm, wasmCodec, yaesuCodec, type CatCodec, type CatWasm } from '../cat/protocol';
import { RADIOS, yaesuId, yaesuOfId, type CatRadioId } from '../cat/radios';
import { DATA_BFO_FIX } from '../cat/yaesu';
import { utcTime } from '../clock/format';
import type { Mode } from '../clock/slots';
import { bandOfHz } from '../log/bandplan';
import { STATUS } from '../qso/status';
import { dialHz, isBand, type BandId } from '../radio/bands';
import { PTT_TIMEOUT_MS, pause } from '../tx/keyer';
import { practice } from './practice.svelte';
import { settings, updateSettings, type CatSettings } from './settings.svelte';
import { halt, onHalt } from './station.svelte';
import { dataBfoLower, plannedDialHz, provideKeyer, radioName, radioNotice, radioTraits, resetRig, rig, rigConnected, rigInDataMode, rigModeText, usbSendOn } from './radio.svelte';
import { utcNow } from '../clock/utc';

/** Test keying holds PTT on this long, ms. */
export const TEST_KEY_MS = 1000;
/** After the port opens, RR73 waits this long and drops what arrived before it sends anything, ms. */
export const OPEN_SETTLE_MS = 100;
/** The band sheet's dial waits this long at most for the radio to stop transmitting, ms: an FT8 transmission and its tail. */
export const TUNE_WAIT_MS = 15_000;
/** After a port appears RR73 waits this long before it counts the ports, ms: a cable's 2 ports appear one after the other. */
export const PLUG_SETTLE_MS = 500;

interface Link {
  port: SerialPortLike;
  link: SerialLink;
  radio: CatRadio;
}

interface Deps {
  api(): SerialApiLike | null;
  wasm(): Promise<CatWasm | null>;
  timers?: CatTimers;
}

// The desktop app's native ports (lib/cat/native.ts) in place of Web Serial, behind the same interface.
let deps: Deps = { api: () => (isDesktop() ? desktopSerialApi() : serialApi()), wasm: loadCatWasm };
let current: Link | null = null;
/** The port Connect radio chose in this page: it opens again even where the browser allows others of its kind. */
let picked: SerialPortLike | null = null;
/** Bumped by every port that appears, so one settle counts them all. */
let plugGen = 0;
/** A lost link, or an attempt ended while its port opened, still letting the port go: it opens again only after. */
let releasing: Promise<unknown> | null = null;
/** Bumped by every attempt, and by closeCurrent, which so ends an attempt that has no link yet. */
let openGen = 0;
/** The attempt in progress, until it has connected or ended. */
let opening: Promise<boolean> | null = null;
/** This page lost the port while RR73 may have held PTT on. */
let recover = false;
/** This page lost the port while a shifted transmission had the radio on its Tx dial. */
let recoverShift: DialShift | null = null;
let testGen = 0;
/** The RR73 band of the last dial read on this link; undefined before the first. */
let lastBand: BandId | null | undefined;
let started = false;
let offHalt: (() => void) | null = null;
/** Bumped by every dial RR73 sets, so an older one waiting for receive gives way. */
let tuneGen = 0;
/** The link's mayBeKeyed as last mirrored: its changes are what the stored leftKeyed follows. */
let lastMayBeKeyed = false;
/** The menu settings last copied to `rig`: $state proxies cannot be compared with the radio's object. */
let menuSeen: RadioState['settings'] | null = null;
/** Rig control is open (watchSettings). */
let watching = false;

/** True where the browser has Web Serial, and in the desktop app: the rig control settings show only there. */
export function catSupported(): boolean {
  return deps.api() !== null;
}

/** The mode on band `b`: the same where it has a dial there, else FT8, else WSPR. */
function modeOn(b: BandId, m: Mode): Mode {
  if (dialHz(b, m) !== null) return m;
  return dialHz(b, 'FT8') !== null ? 'FT8' : 'WSPR';
}

/** A dial read on another band than the last read moves RR73 to that band. */
function follow(hz: number | null) {
  if (hz === null) return;
  const b = bandOfHz(hz);
  const band = isBand(b) ? b : null;
  if (band === lastBand) return;
  lastBand = band;
  if (band === null || band === settings.band) return;
  void updateSettings({ band, mode: modeOn(band, settings.mode) });
}

function mirror(s: RadioState) {
  if (s.status !== 'lost' && s.status !== 'closed') rig.status = s.status === 'starting' ? 'connecting' : s.status;
  if (s.status === 'connected') {
    rig.error = null;
    recover = false;
    recoverShift = null;
  } else if (s.status === 'silent') rig.error = 'no-reply';
  rig.noiseOnly = s.noiseOnly;
  rig.hz = s.hz;
  rig.mode = s.mode;
  rig.filter = s.filter;
  rig.data = s.data;
  rig.sub = s.sub;
  if (menuSeen !== s.settings) {
    menuSeen = s.settings;
    rig.menu = { ...s.settings };
  }
  rig.keyed = s.keyed;
  rig.transmitting = s.transmitting;
  rig.mayBeKeyed = s.mayBeKeyed;
  // Kept across reloads, set at PTT on and cleared when a read confirms receive: the next
  // connection sends PTT off if the radio still transmits.
  if (s.mayBeKeyed !== lastMayBeKeyed) {
    lastMayBeKeyed = s.mayBeKeyed;
    setLeftKeyed(s.mayBeKeyed);
  } else if (!s.mayBeKeyed && s.transmitting === false) setLeftKeyed(false);
  // The KX2's MIC BTN as last read decides whether RR73 may open its port by itself.
  const micBtn = s.settings.mic_btn;
  if (settings.cat.radio === 'kx2' && micBtn !== undefined && micBtn >= 0 && settings.cat.kx2MicBtn !== micBtn) void updateSettings({ cat: { ...settings.cat, kx2MicBtn: micBtn } });
  // PTT off unconfirmed: every mode's status line says so and Tx goes off, as the operator has to
  // unkey the radio; Rig control gives the detail.
  if (s.unkeyFailed && !rig.unkeyFailed) radioNotice(STATUS.pttUnconfirmed, true, true);
  rig.unkeyFailed = s.unkeyFailed;
  follow(s.hz);
}

function setLeftKeyed(v: boolean) {
  if (settings.cat.leftKeyed !== v) void updateSettings({ cat: { ...settings.cat, leftKeyed: v } });
}

function fail(error: 'busy' | 'signals' | 'failed' | 'no-wasm' | 'gone' | 'choose' | 'no-reply' | 'other-radio' | 'other-model') {
  rig.status = 'failed';
  rig.error = error;
  logFailure(error);
}

/** The port went away before the radio connected. */
function lostOpening() {
  rig.status = 'lost';
  rig.error = 'lost';
  logFailure('lost');
}

/** The chosen radio's port settings, at its baud rate. */
function portOptions(c: CatSettings): SerialOptionsLike {
  switch (c.radio) {
    case 'ic705':
      return civPort(c.ic705Baud);
    case 'kx2':
      return kx2Port(c.kx2Baud);
    default:
      return yaesuPort(c[BAUD_KEYS[c.radio]]);
  }
}

/** The chosen radio's protocol. */
function codecFor(radio: CatRadioId, wasm: CatWasm): CatCodec {
  switch (radio) {
    case 'ic705':
      return wasmCodec(wasm);
    case 'kx2':
      return kx2Codec(wasm);
    default:
      return yaesuCodec(wasm, radio);
  }
}

/** Opens the port and connects to the radio on it. False when that fails, or when closeCurrent ends it first. */
function open(port: SerialPortLike): Promise<boolean> {
  const p = attempt(port, ++openGen).finally(() => {
    if (opening === p) opening = null;
  });
  opening = p;
  return p;
}

/**
 * True once closeCurrent has ended the attempt `gen`, as when the operator disconnects while the port
 * opens. The port then closes, and Disconnect radio forgets it.
 */
async function ended(gen: number, port: SerialPortLike, link: SerialLink | null): Promise<boolean> {
  if (gen === openGen) return false;
  await link?.close();
  if (!settings.cat.connect) await forget(port);
  return true;
}

async function attempt(port: SerialPortLike, gen: number): Promise<boolean> {
  rig.status = 'connecting';
  rig.error = null;
  rig.noiseOnly = false;
  rig.linesHigh = false;
  const before = releasing;
  releasing = null;
  if (before) await before;
  const wasm = await deps.wasm();
  if (await ended(gen, port, null)) return false;
  if (!wasm) {
    fail('no-wasm');
    return false;
  }
  const id = settings.cat.radio;
  const yaesu = yaesuId(id) !== null;
  const options = portOptions(settings.cat);
  // The IC-705's port stays open when the driver refuses to lower the lines, until USB SEND is read
  // below. A KX2's closes through a Digirig, which keys it by RTS; a KX2 cable has no PTT line. A
  // Yaesu's stays open: opening it raised RTS, and the radio has to answer below.
  const digirig = id === 'kx2' && settings.cat.kx2Link === 'digirig';
  const link = new SerialLink(port, options, { keepOpenWithoutLines: !digirig, ...(yaesu ? { lines: LINES_RTS_HIGH } : {}), steps: { signals: () => logStep({ step: 'signals' }) } });
  logStep({ step: 'open', options });
  const err = await link.open();
  if (await ended(gen, port, link)) return false;
  if (err) {
    fail(err);
    return false;
  }
  // Bytes the radio sent before RR73 listened, such as transceive frames, are dropped: nothing
  // listens to the link during the wait.
  await pause(OPEN_SETTLE_MS);
  if (await ended(gen, port, link)) return false;
  if (link.state !== 'open') {
    lostOpening();
    return false;
  }
  const radio = new CatRadio({ codec: codecFor(id, wasm), traits: RADIOS[id], transport: link, timers: deps.timers });
  radio.watchSettings(watching);
  const me: Link = { port, link, radio };
  current = me;
  lastBand = undefined;
  menuSeen = null;
  lastMayBeKeyed = false;
  // DTR and RTS stay as Chromium left them, which may be asserted. USB SEND OFF leaves them out of
  // keying (Advanced Manual p. 9-2); on a line, or unread, the port closes. Nothing else goes out
  // first, and the radio's state reaches the app only after, so the attempt connects only then.
  if (!link.linesSet && id === 'ic705') {
    logStep({ step: 'usb-send' });
    const off = await usbSendReadsOff(radio);
    if (current !== me) return false;
    if (!off) {
      current = null;
      radio.close();
      await link.close();
      if (await ended(gen, port, link)) return false;
      fail('signals');
      return false;
    }
    rig.linesHigh = true;
  }
  // Nothing answers on a Yaesu's other port, where RTS may key the radio: the port closes after the
  // last unanswered try. It closes too when the other of the 2 models answers, whose split, filter
  // and menu commands differ.
  if (yaesu) {
    logStep({ step: 'reply' });
    const who = await radio.identify();
    if (current !== me) return false;
    const model = yaesuOfId(radio.state.settings.product);
    const otherModel = model !== null && model !== id;
    if (who !== 'yes' || otherModel) {
      current = null;
      rig.noiseOnly = radio.state.noiseOnly;
      const gone = link.state !== 'open';
      radio.close();
      await link.close();
      if (await ended(gen, port, link)) return false;
      if (gone) lostOpening();
      else fail(otherModel ? 'other-model' : who === 'other' ? 'other-radio' : 'no-reply');
      return false;
    }
  }
  // The link's first answer completes the attempt in the connection log.
  let answered = false;
  radio.onChange((s) => {
    if (current !== me) return;
    if (s.status === 'connected' && !answered) {
      answered = true;
      logStep({ step: 'connected' });
    }
    mirror(s);
  });
  radio.onEnd((end) => {
    if (current === me && end === 'lost') lost(me);
  });
  // A CAT error while keyed: PTT off has gone; the transmission stops and Tx goes off.
  radio.onFault((f) => {
    if (current !== me) return;
    if (rig.test?.state === 'running') {
      testGen++;
      rig.test = { state: 'done', ok: false, text: f === 'silent' ? `No reply from the ${radioName()} during the test. RR73 sent PTT off.` : stayedInReceive(), atMs: utcNow() };
    }
    radioNotice(f === 'silent' ? STATUS.radioSilent : STATUS.radioReceive, true);
    halt();
  });
  // The receive dial did not go back after a shifted transmission: RR73 now shows the dial the radio
  // reads, and Tx goes off so nothing goes out on an RF the operator did not choose.
  radio.onRestore((restored) => {
    if (current === me && !restored) radioNotice(STATUS.rxDialFailed, true, true);
  });
  // Keyed outside the data mode, a KX2 or a Yaesu transmits in the mode it is in: the status line
  // says so.
  provideKeyer(
    id === 'ic705'
      ? radio
      : {
          key: (maxMs, shiftHz) => {
            if (rigInDataMode() === false) radioNotice(STATUS.radioMode(rigModeText(), radioTraits().dataModeName));
            return radio.key(maxMs, shiftHz);
          },
        },
  );
  // PTT off at once if the radio transmits and RR73 may have left it keyed (this page lost the port,
  // or an earlier page went while keyed), or keys it by CAT.
  if (!yaesu) logStep({ step: 'reply' });
  radio.start({ recover: recover || settings.cat.leftKeyed || settings.cat.keyPtt, shifted: recoverShift });
  return true;
}

/** Reads USB SEND, again while it goes unanswered, LOST_LIMIT times at most: true once it reads OFF. */
async function usbSendReadsOff(radio: CatRadio): Promise<boolean> {
  for (let i = 0; i < LOST_LIMIT; i++) {
    const r = await radio.request({ type: 'read_setting', item: 'usb_send' });
    if (r.ok) return r.event.type === 'setting' && r.event.value === 0;
    if (r.why !== 'timeout') return false;
  }
  return false;
}

/**
 * True when RR73 may open the port by itself: never after an attempt on this radio that did not
 * reach connected, as the browser may have closed in it (on Windows, Chrome has closed while
 * opening the IC-705's port) and every start would close it again. For the KX2 only after it read
 * MIC BTN OFF, as every open asserts RTS, which the Digirig's KX cable takes to the MIC jack's PTT.
 */
function mayOpenByItself(): boolean {
  if (!settings.cat.enabled) return false;
  if (lastAttemptStopped(settings.cat.radio)) return false;
  return settings.cat.radio !== 'kx2' || settings.cat.kx2Link !== 'digirig' || settings.cat.kx2MicBtn === 0;
}

/** Starts the connection log of an attempt on `port`, found or chosen. */
function beginOn(port: SerialPortLike, via: ConnectVia) {
  const i = port.getInfo();
  rig.lastStop = null;
  beginAttempt(settings.cat.radio, via, { step: 'port', usbVendorId: i.usbVendorId ?? null, usbProductId: i.usbProductId ?? null });
}

/**
 * Rig control opened: until the function returned runs, the radio's settings are read again every
 * 5 s, so a change the operator makes at the radio shows. The KX2's MIC BTN is read again once, as
 * reading it opens the radio's menu.
 */
export function watchSettings(): () => void {
  watching = true;
  current?.radio.watchSettings(true);
  if (settings.cat.radio === 'kx2' && rigConnected()) current?.radio.rereadSetting('mic_btn');
  return () => {
    watching = false;
    current?.radio.watchSettings(false);
  };
}

/** The port went away: Tx goes off as when audio stops, and the status line says so. */
function lost(me: Link) {
  recover = me.radio.endedKeyed;
  recoverShift = me.radio.endedShift;
  current = null;
  // The link reports the loss before it lets the port go: a moment later, its close waits for that.
  releasing = Promise.resolve().then(() => me.link.close());
  provideKeyer(null);
  rig.status = 'lost';
  rig.error = 'lost';
  rig.keyed = false;
  if (rig.test?.state === 'running') {
    testGen++;
    rig.test = { state: 'done', ok: false, text: 'The port closed during the test.', atMs: utcNow() };
  }
  radioNotice(STATUS.radioLost, true);
  halt();
}

/**
 * Closes the link without forgetting the port. When RR73 may hold PTT, Halt goes first (the
 * transmission stops, Tx goes off and PTT off goes out), and the port closes once a read confirms
 * receive or the confirmation fails, and after a shifted transmission once the receive dial is
 * back or setting it failed. An attempt whose port is still opening closes it once it is open, and
 * the next attempt waits for that. Resolves false when PTT off went unconfirmed.
 */
async function closeCurrent(): Promise<boolean> {
  const c = current;
  current = null;
  openGen++;
  if (!c && opening) releasing = opening;
  provideKeyer(null);
  if (!c) return true;
  let confirmed = true;
  if (c.radio.holdsPtt) {
    // Halt's own PTT off finds no link now: this one is sent and confirmed here.
    halt();
    c.radio.unkeyAll();
    confirmed = await c.radio.unkeyed();
  }
  if (c.radio.shifted) {
    halt();
    await c.radio.dialRestored();
  }
  // The link no longer mirrors: its confirmation, or the lack of one, is kept here. A link on which
  // no read said receive leaves the mark of the link before it for the next.
  if (!confirmed || c.radio.state.transmitting === false) setLeftKeyed(!confirmed);
  c.radio.close();
  await c.link.close();
  return confirmed;
}

/**
 * Opens the port the operator chose before: the one chosen in this page, or the only one of its kind
 * the browser allows. With none, or several that cannot be told apart, nothing opens: RR73 never
 * tries a port to see.
 */
async function reconnect(api: SerialApiLike, via: ConnectVia) {
  const c = settings.cat;
  const ports = (await grantedPorts(api)).filter((p) => {
    const i = p.getInfo();
    return c.usbVendorId === null || (i.usbVendorId === c.usbVendorId && i.usbProductId === c.usbProductId);
  });
  const port = ports.length === 1 ? ports[0] : ports.find((p) => p === picked);
  if (port) {
    beginOn(port, via);
    await open(port);
  } else fail(ports.length ? 'choose' : 'gone');
}

/**
 * Takes back the browser's permission for a port. Where the browser cannot, the port stays allowed:
 * Connect radio still asks, and with several of a kind allowed RR73 opens none by itself.
 */
async function forget(port: SerialPortLike) {
  try {
    await port.forget?.();
  } catch {
    // It stays allowed.
  }
}

/** True for ports with the same USB IDs. */
function sameKind(a: SerialPortLike, b: SerialPortLike): boolean {
  const [i, j] = [a.getInfo(), b.getInfo()];
  return i.usbVendorId === j.usbVendorId && i.usbProductId === j.usbProductId;
}

/**
 * The ports to forget once the operator has chosen `port`, so that only it opens by itself: those of
 * another kind, and on Windows the cable's other port when it was the one allowed before. On macOS
 * and Linux Chromium allows and forgets all ports of one USB device together
 * (chrome/browser/serial/serial_chooser_context.cc), so forgetting the other port would take the
 * chosen one's permission away, and it could not open. There the 2 ports are allowed at the same
 * moment: neither was before, or both were.
 */
function portsToForget(port: SerialPortLike, before: SerialPortLike[], now: SerialPortLike[]): SerialPortLike[] {
  const wasAllowed = before.includes(port);
  return now.filter((p) => p !== port && (!sameKind(p, port) || (!wasAllowed && before.includes(p))));
}

/**
 * Connect radio: the browser's port chooser, then the port. Call from the tap, before any await:
 * Chromium shows the chooser only during one.
 */
export async function connectRadio(): Promise<void> {
  const api = deps.api();
  if (!api || !settings.cat.enabled) return;
  const before = { status: rig.status, error: rig.error };
  rig.status = 'choosing';
  // Asked before the chooser adds a port, and awaited after it.
  const allowedBefore = grantedPorts(api);
  // Logged before the chooser shows: Chrome on Windows has closed while a port was chosen in it.
  const logged = beginAttempt(settings.cat.radio, 'connect', { step: 'chooser' });
  const chosen = await choosePort(api);
  if ('error' in chosen) {
    // Nothing opened: the attempt before stays the last one.
    restoreAttempt(logged);
    rig.status = before.status === 'choosing' ? 'off' : before.status;
    rig.error = chosen.error === 'refused' ? 'refused' : before.error;
    return;
  }
  rig.lastStop = null;
  const info = chosen.port.getInfo();
  logStep({ step: 'port', usbVendorId: info.usbVendorId ?? null, usbProductId: info.usbProductId ?? null });
  await closeCurrent();
  picked = chosen.port;
  const others = portsToForget(chosen.port, await allowedBefore, await grantedPorts(api));
  if (others.length) logStep({ step: 'forget', ports: others.length });
  for (const p of others) await forget(p);
  void updateSettings({ cat: { ...settings.cat, connect: true, usbVendorId: info.usbVendorId ?? null, usbProductId: info.usbProductId ?? null } });
  await open(chosen.port);
}

/**
 * Reconnect radio: opens the port the browser already allows (`getPorts`), without the chooser, as
 * when the port closed with the cable still in and no `connect` event came. It opens the port chosen
 * in this page, or the only one of its kind allowed, as on opening the app; otherwise Rig control
 * says why, and Connect radio chooses. Connecting is the same as ever: the lines lowered first, no
 * PTT, and PTT off to a radio still transmitting when RR73 may have left it keyed.
 */
export async function reconnectRadio(): Promise<void> {
  const api = deps.api();
  if (!api || !settings.cat.enabled || current || rig.status === 'choosing' || rig.status === 'connecting') return;
  await reconnect(api, 'reconnect');
}

/** Disconnect radio: PTT off if RR73 may hold it, closes the port and forgets it. Transmissions key by VOX again. */
export async function disconnectRadio(): Promise<void> {
  testGen++;
  const port = current?.port ?? null;
  picked = null;
  void updateSettings({ cat: { ...settings.cat, connect: false } });
  logFailure('disconnected');
  const confirmed = await closeCurrent();
  if (port) await forget(port);
  resetRig();
  // The radio may still transmit: Rig control keeps saying so, and the next connection reads it and
  // sends PTT off if it does.
  recover = !confirmed;
  if (!confirmed) rig.unkeyFailed = true;
}

/**
 * Settings › Rig control's switch. Off closes the link, PTT off confirmed first, and RR73 then opens
 * no port until it is on again. The port stays allowed and the choice of Connect radio stays, so On
 * opens that port again by itself, as on opening the app.
 */
export async function setRigEnabled(on: boolean): Promise<void> {
  if (settings.cat.enabled === on) return;
  await updateSettings({ cat: { ...settings.cat, enabled: on } });
  if (!on) {
    testGen++;
    logFailure('disconnected');
    const confirmed = await closeCurrent();
    resetRig();
    recover = !confirmed;
    if (!confirmed) rig.unkeyFailed = true;
    return;
  }
  const api = deps.api();
  if (api && !current && settings.cat.connect && mayOpenByItself()) await reconnect(api, 'auto');
}

/**
 * Sets the radio's dial to `hz` in USB-D; the band sheet shows how it went. The dial and mode never
 * change while the radio transmits: it waits for receive, TUNE_WAIT_MS at most.
 */
export async function setRadioDial(hz: number | null): Promise<void> {
  const c = current;
  if (!c || hz === null || !rigConnected()) return;
  const gen = ++tuneGen;
  rig.tuning = { hz, state: 'setting' };
  const until = utcNow() + TUNE_WAIT_MS;
  for (;;) {
    const r = await c.radio.tune(hz);
    // A later dial, or another link, replaced this one.
    if (current !== c || gen !== tuneGen) return;
    if (!r.ok && r.why === 'busy' && utcNow() < until) {
      rig.tuning = { hz, state: 'waiting' };
      await pause(PTT_TIMEOUT_MS);
      continue;
    }
    rig.tuning = { hz, state: r.ok ? 'set' : r.why === 'busy' ? 'busy' : r.why === 'timeout' || r.why === 'closed' ? 'no-reply' : 'refused' };
    return;
  }
}

/** Sets the radio to the dial of RR73's band and mode now, when a radio is connected. */
export function tuneRadioToBand(): Promise<void> {
  return setRadioDial(plannedDialHz(settings.band, settings.mode));
}

/** Test keying's answer when PTT on failed and PTT off was confirmed. */
function testFailed(why: 'ng' | 'timeout' | 'closed' | 'dial'): string {
  const name = radioName();
  switch (why) {
    case 'ng':
      // The KX2's TX has no answer: TQ stayed at receive, or the radio answered ?;. TX does nothing
      // in FSK D and PSK D (Programmer's Reference p. 28).
      if (settings.cat.radio === 'kx2') return 'The KX2 did not key on TX because it ignores TX in FSK D and PSK D. RR73 sent PTT off and the radio confirmed it. Choose a band to set DATA A.';
      // A Yaesu transmits on the amateur bands only (891 OM p. 27).
      if (yaesuId(settings.cat.radio)) return `The ${name} stayed in receive. It transmits only on the amateur bands, so check its dial. RR73 sent PTT off and the radio confirmed it.`;
      return `The ${name} refused PTT. RR73 sent PTT off and the radio confirmed it.`;
    case 'timeout':
      return `No reply to PTT from the ${name}. RR73 sent PTT off and the radio confirmed it.`;
    case 'closed':
      return 'The port closed during the test.';
    case 'dial':
      // The radio was still on a shifted transmission's Tx dial, and setting the receive dial back failed.
      return `Not tested: the ${name} did not set the receive dial back. Check its dial.`;
  }
}

/**
 * The radio keyed and then read receive. On the IC-705, PTT Lock "inhibits all transmissions"
 * (Basic Manual p. 8-4). The KX2 drops out of transmit on its own at a high temperature or a load
 * it cannot drive (Owner's Manual p. 56). The Yaesus show HI-SWR (991A OM p. 24).
 */
function stayedInReceive(): string {
  switch (settings.cat.radio) {
    case 'ic705':
      return 'The IC-705 answered OK but stayed in receive. Check that SET › Function › PTT Lock is off.';
    case 'kx2':
      return 'The KX2 keyed, then returned to receive. Check its screen for a warning, such as high SWR or temperature.';
    default:
      return `The ${radioName()} keyed, then returned to receive. Check its screen for a warning, such as HI-SWR.`;
  }
}

/** PTT off went unconfirmed: the operator has to check the radio. Rig control shows it under Connection. */
export function unkeyFailedText(): string {
  return `The ${radioName()} did not confirm PTT off. If it still transmits, unkey it at the radio or turn it off.`;
}
/** Test keying's result then; the instruction is unkeyFailedText's, shown with it. */
const UNKEY_TEST = 'The radio keyed, but PTT off was not confirmed.';

/**
 * Test keying: stops any transmission, keys the radio for TEST_KEY_MS with no audio, sends PTT off,
 * and says what happened once a read confirms receive, or that it did not. It reads transmit or
 * receive while keyed. Halt, a lost port, a fault and the page going stop it with PTT off. Works
 * with Key the radio with CAT on or off. With the practice band on it keys only with Play Tx audio
 * on, the switch that lets practice key a connected radio. Refused while USB SEND keys on a line or
 * an earlier PTT off is unconfirmed.
 */
export async function testKeying(): Promise<void> {
  const c = current;
  if (!c || !rigConnected() || rig.test?.state === 'running') return;
  if (practice.on && !practice.playTx) {
    rig.test = { state: 'done', ok: false, text: 'Not tested: with the practice band on, the radio keys only with Play Tx audio on. Turn it on in Settings › Practice band.', atMs: utcNow() };
    return;
  }
  if (usbSendOn()) {
    rig.test = { state: 'done', ok: false, text: 'Not tested: USB SEND keys the radio on a line of the port. Set it to OFF first.', atMs: utcNow() };
    return;
  }
  if (rig.unkeyFailed) {
    rig.test = { state: 'done', ok: false, text: `Not tested: the last PTT off is not confirmed. Check that the ${radioName()} receives.`, atMs: utcNow() };
    return;
  }
  halt();
  const gen = ++testGen;
  rig.test = { state: 'running' };
  const done = (ok: boolean, text: string) => {
    if (gen === testGen) rig.test = { state: 'done', ok, text, atMs: utcNow() };
  };
  const k = c.radio.key(TEST_KEY_MS + 2000);
  const answer = await k.result;
  if (gen !== testGen) {
    k.release();
    return;
  }
  if (answer !== 'ok') {
    // PTT off went out with the failure; the result waits for its confirmation.
    k.release();
    const confirmed = await c.radio.unkeyed();
    if (gen !== testGen) return;
    done(false, confirmed ? testFailed(answer) : answer === 'timeout' ? `No reply from the ${radioName()} to PTT on or off.` : UNKEY_TEST);
    return;
  }
  const keyedAt = utcNow();
  await pause(TEST_KEY_MS / 2);
  if (gen !== testGen) return;
  const during = await c.radio.request({ type: 'read_transmit' });
  if (gen !== testGen) return;
  await pause(Math.max(0, keyedAt + TEST_KEY_MS - utcNow()));
  if (gen !== testGen) return;
  k.release();
  // PTT off, retried until the radio answers OK, and a read that must say receive.
  const confirmed = await c.radio.unkeyed();
  if (gen !== testGen) return;
  const keyed = during.ok && during.event.type === 'transmit' ? during.event.on : null;
  if (!confirmed) done(false, UNKEY_TEST);
  else if (keyed === false) done(false, stayedInReceive());
  // TX keys the KX2 and the Yaesus in any mode: on the KX2 in CW, TQ1 may mean armed only
  // (Programmer's Reference p. 27).
  else if (settings.cat.radio !== 'ic705' && rigInDataMode() === false)
    done(false, `Keyed and released at ${utcTime(utcNow())} UTC, in ${rigModeText()}. ${dataBfoLower() ? DATA_BFO_FIX : `The ${radioName()} was not in ${radioTraits().dataModeName}: choose a band to set it.`}`);
  else done(true, `Keyed and released at ${utcTime(utcNow())} UTC.`);
}

/**
 * Settings › Rig control › Radio. Choosing another radio disconnects the one connected and forgets
 * its port first: the port of one radio never opens with the other's protocol.
 */
export async function chooseRadio(id: CatRadioId): Promise<void> {
  if (settings.cat.radio === id) return;
  if (current || settings.cat.connect || rig.status !== 'off') await disconnectRadio();
  void updateSettings({ cat: { ...settings.cat, radio: id } });
}

/** Where each radio's baud rate is kept. */
const BAUD_KEYS = { ic705: 'ic705Baud', kx2: 'kx2Baud', ft991a: 'ft991aBaud', ft891: 'ft891Baud' } as const;

/** The chosen radio's baud rate. */
export function radioBaud(): number {
  return settings.cat[BAUD_KEYS[settings.cat.radio]];
}

/**
 * Sets the chosen radio's baud rate, one of its traits' `bauds`. A connected radio's port closes
 * (PTT off confirmed first, as for Disconnect radio) and opens again at the new rate, its lines set
 * at once as on every open.
 */
export async function setBaud(baud: number): Promise<void> {
  if (radioBaud() === baud) return;
  void updateSettings({ cat: { ...settings.cat, [BAUD_KEYS[settings.cat.radio]]: baud } });
  await reopenAtNewRate();
}

/** Closes the connected radio's port and opens it again at the rate now set. */
async function reopenAtNewRate() {
  const c = current;
  if (!c) return;
  // The radio may not have answered at the old rate yet.
  logFailure('disconnected');
  recover = !(await closeCurrent());
  if (mayOpenByItself()) {
    beginOn(c.port, 'auto');
    await open(c.port);
  }
  else {
    // Closed at the old rate; Connect radio opens it at the new one.
    rig.status = 'off';
    rig.error = null;
  }
}

/**
 * Starts rig control once the settings have loaded: sends PTT off on Halt, opens the port allowed
 * before, and opens it again when it is plugged back in.
 */
export async function initCat(): Promise<void> {
  const api = deps.api();
  if (!api || started) return;
  started = true;
  offHalt?.();
  offHalt = onHalt(() => {
    if (rig.test?.state === 'running') {
      testGen++;
      rig.test = { state: 'done', ok: false, text: 'Halt stopped the test, and RR73 sent PTT off.', atMs: utcNow() };
    }
    const c = current;
    // PTT off unless nothing can be keyed: RR73 holds no PTT and the radio last read receive. The
    // KX2 may answer RX in receive with ?;, and every Halt would wait out a drain.
    if (c && (c.radio.holdsPtt || (settings.cat.keyPtt && c.radio.state.transmitting !== false))) c.radio.unkeyAll();
  });
  api.addEventListener?.('connect', () => {
    const gen = ++plugGen;
    void pause(PLUG_SETTLE_MS).then(() => {
      if (gen === plugGen && settings.cat.connect && mayOpenByItself() && !current && rig.status !== 'choosing' && rig.status !== 'connecting') void reconnect(api, 'auto');
    });
  });
  void deps.wasm();
  rig.lastStop = stoppedText(lastAttempt(), settings.cat.radio);
  if (settings.cat.connect && mayOpenByItself()) await reconnect(api, 'auto');
}

/** Replaces the browser's Web Serial and the WebAssembly loader; tests only. */
export function setCatDeps(d: Deps) {
  deps = d;
}

/** Forgets the link and the state without touching the port; tests only. */
export function resetCat() {
  current?.radio.close();
  current = null;
  picked = null;
  plugGen++;
  resetConnectLog();
  releasing = null;
  openGen++;
  opening = null;
  recover = false;
  recoverShift = null;
  testGen++;
  lastBand = undefined;
  started = false;
  menuSeen = null;
  watching = false;
  lastMayBeKeyed = false;
  tuneGen++;
  resetRig();
}
