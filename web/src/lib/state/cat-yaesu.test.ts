// @vitest-environment jsdom
// Rig control in the app (lib/state/cat.svelte.ts) with a Yaesu chosen, against a fake Web Serial
// whose port answers as the simulated FT-991A or FT-891 of the rr73-cat crate
// (CatYaesuSimForTests). The simulated radio sends nothing while RTS is low, as CAT RTS at ENABLE
// asks (991A OM p. 131, 891 AM p. 79). The radio's other port, the Standard COM port, takes bytes
// and answers none.
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { loadWasm, type Wasm } from '../../../e2e/wasm';
import { lastAttempt } from '../cat/connect-log';
import type { CatWasm } from '../cat/protocol';
import { DRAIN_MS, LOST_LIMIT, REPLY_MS } from '../cat/radio';
import type { YaesuId } from '../cat/radios';
import type { SerialApiLike, SerialOptionsLike, SerialPortLike, SerialSignalsLike } from '../cat/serial';
import { STATUS } from '../qso/status';
import { TxScheduler, type TxAudio, type TxReport } from '../tx/scheduler';
import { chooseRadio, connectRadio, disconnectRadio, initCat, radioBaud, reconnectRadio, resetCat, setBaud, setCatDeps, setRadioDial, setRigEnabled, testKeying, watchSettings, OPEN_SETTLE_MS, TEST_KEY_MS } from './cat.svelte';
import { configNow } from './qso.svelte';
import { onRadioNotice, rig, rigBadge, rigGate, rigInDataMode, rigModeText, txKeyer, txShiftHz } from './radio.svelte';
import { CAT_DEFAULTS, settings, updateSettings } from './settings.svelte';
import { halt } from './station.svelte';

interface YaesuSim {
  receive(bytes: Uint8Array): Uint8Array;
  turn_dial(hz: number): Uint8Array;
  press_mode(mode: string): Uint8Array;
  press_ptt(on: boolean): Uint8Array;
  set_lines(dtr: boolean, rts: boolean): void;
  set_id(id: number): void;
  set_width(code: number, on: boolean): void;
  set_menu(number: string, value: string): void;
  readonly transmit: boolean;
  readonly frequency: number;
  readonly mode: string;
  readonly sets_while_transmitting: number;
}

type TestWasm = Wasm & CatWasm & { CatYaesuSimForTests: new (model: YaesuId) => YaesuSim };
let wasm: TestWasm;

beforeAll(async () => {
  const w = await loadWasm();
  expect(w, 'the wasm package in src/wasm/pkg').not.toBeNull();
  wasm = w as TestWasm;
});

const text = (b: Uint8Array) => new TextDecoder().decode(b);
const bytes = (s: string) => new TextEncoder().encode(s);
/** How long RR73 asks an unanswered port who it is. */
const ASK_MS = LOST_LIMIT * (REPLY_MS + DRAIN_MS);

/** A Web Serial port of the radio's USB cable, with the simulated Yaesu behind it, answering each write 10 ms later. */
class YaesuSerialPort extends EventTarget implements SerialPortLike {
  readonly sim: YaesuSim;
  /** In order: open and its baud rate, the lines set, each write, close. */
  log: string[] = [];
  forgotten = false;
  /** Takes bytes and answers none: the Standard COM port, or a radio that is off. */
  silent = false;
  /** Each answer to these commands is replaced. */
  replace = new Map<string, string>();
  /** How long the port takes to open and to close, ms. */
  openMs = 0;
  closeMs = 0;
  opened: SerialOptionsLike | null = null;
  private controller: ReadableStreamDefaultController<Uint8Array> | null = null;
  private readableValue: ReadableStream<Uint8Array> | null = null;
  private writableValue: WritableStream<Uint8Array> | null = null;
  constructor(
    model: YaesuId,
    private readonly info = { usbVendorId: 0x10c4, usbProductId: 0xea70 },
  ) {
    super();
    this.sim = new wasm.CatYaesuSimForTests(model);
  }
  get readable() {
    return this.readableValue;
  }
  get writable() {
    return this.writableValue;
  }
  async open(o: SerialOptionsLike) {
    this.opened = o;
    this.log.push(`open ${o.baudRate}`);
    if (this.openMs) await new Promise((resolve) => setTimeout(resolve, this.openMs));
    // Chromium on Windows asserts DTR and RTS before open() resolves.
    this.sim.set_lines(true, true);
    this.readableValue = new ReadableStream<Uint8Array>({ start: (c) => void (this.controller = c) });
    this.writableValue = new WritableStream<Uint8Array>({
      write: (chunk) => {
        const t = text(chunk);
        this.log.push(t);
        if (this.silent) return;
        const r = this.replace.get(t);
        const reply = r === undefined ? this.sim.receive(chunk) : bytes(r);
        setTimeout(() => this.send(reply), 10);
      },
    });
  }
  async setSignals(s: SerialSignalsLike) {
    this.log.push(`lines ${s.dataTerminalReady ? 'DTR' : 'dtr'} ${s.requestToSend ? 'RTS' : 'rts'}`);
    this.sim.set_lines(!!s.dataTerminalReady, !!s.requestToSend);
  }
  async close() {
    this.log.push('close');
    if (this.closeMs) await new Promise((resolve) => setTimeout(resolve, this.closeMs));
    this.controller = null;
    this.readableValue = null;
    this.writableValue = null;
  }
  async forget() {
    this.forgotten = true;
  }
  getInfo() {
    return this.info;
  }
  send(b: Uint8Array) {
    if (b.length) this.controller?.enqueue(b);
  }
  unplug() {
    const c = this.controller;
    this.readableValue = null;
    c?.error(new DOMException('The device has been lost.', 'NetworkError'));
    this.dispatchEvent(new Event('disconnect'));
  }
  /** PTT on and off in the order written: "TX1", "TX0". */
  get ptt() {
    return this.log.filter((l) => l === 'TX1;' || l === 'TX0;').map((l) => l.slice(0, 3));
  }
  /** Writes that set VFO-A, the mode or the filter. */
  get sets() {
    return this.log.filter((l) => /^(FA\d|MD0.;|NA0\d|SH0\d)/.test(l));
  }
  /** Commands written, without the lines, opens and closes. */
  get commands() {
    return this.log.filter((l) => l.endsWith(';'));
  }
}

let chosen: YaesuSerialPort;
let granted: YaesuSerialPort[];
let api: SerialApiLike;

async function use(radio: YaesuId) {
  chosen = new YaesuSerialPort(radio);
  await updateSettings({ band: '20m', mode: 'FT8', cat: { ...CAT_DEFAULTS, enabled: true, radio } });
}

beforeEach(async () => {
  localStorage.clear();
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'Date'] });
  resetCat();
  granted = [];
  api = {
    requestPort: async () => {
      if (!granted.includes(chosen)) granted.push(chosen);
      return chosen;
    },
    getPorts: async () => granted.filter((p) => !p.forgotten),
  };
  setCatDeps({ api: () => api, wasm: async () => wasm, timers: { now: () => Date.now(), set: (fn, ms) => setTimeout(fn, ms), clear: (h) => clearTimeout(h as ReturnType<typeof setTimeout>) } });
  await use('ft991a');
});

afterEach(() => {
  resetCat();
  vi.useRealTimers();
});

const run = (ms: number) => vi.advanceTimersByTimeAsync(ms);

async function connect(ms = 500) {
  await initCat();
  const done = connectRadio();
  await run(OPEN_SETTLE_MS + ms);
  await done;
}

describe('connecting a Yaesu', () => {
  it('raises RTS and lowers DTR, asks ID; before anything else, then reads the radio; no PTT and no set goes out', async () => {
    for (const [radio, first] of [
      ['ft991a', ['TX;', 'FA;', 'MD0;', 'IF;', 'FT;', 'NA0;', 'SH0;', 'VX;', 'EX032;']],
      ['ft891', ['TX;', 'FA;', 'MD0;', 'IF;', 'ST;', 'NA0;', 'SH0;', 'VX;', 'EX0507;']],
    ] as const) {
      resetCat();
      await use(radio);
      await connect();
      expect(chosen.log.slice(0, 3)).toEqual(['open 4800', 'lines dtr RTS', 'ID;']);
      expect(chosen.commands.slice(1, 10)).toEqual(first);
      expect(chosen.opened).toEqual({ baudRate: 4800, dataBits: 8, stopBits: 2, parity: 'none', flowControl: 'none' });
      expect(rig.status).toBe('connected');
      expect(rig.hz).toBe(14_074_000);
      expect(rigModeText()).toBe('USB');
      expect(rigInDataMode()).toBe(false);
      expect(rig.menu.product).toBe(radio === 'ft991a' ? 670 : 650);
      expect(chosen.ptt).toEqual([]);
      expect(chosen.sets).toEqual([]);
      expect(settings.cat).toMatchObject({ radio, connect: true, keyPtt: false, usbVendorId: 0x10c4, usbProductId: 0xea70 });
    }
  });

  it('closes a port that does not answer after 3 tries, with only ID; sent, and says No reply', async () => {
    chosen.silent = true;
    await connect(ASK_MS);
    // RTS goes low before the port closes: on the cable's other port it may key the radio.
    expect(chosen.log).toEqual(['open 4800', 'lines dtr RTS', 'ID;', 'ID;', 'ID;', 'lines dtr rts', 'close']);
    expect([rig.status, rig.error, rig.noiseOnly]).toEqual(['failed', 'no-reply', false]);
    expect(rigGate()).toBeNull();
    // Not opened again by itself, as RTS may key the radio on its other port.
    resetCat();
    chosen.log = [];
    await initCat();
    await run(OPEN_SETTLE_MS + ASK_MS);
    expect(chosen.log).toEqual([]);
    expect(rig.lastStop).toBe('The last connection failed while waiting for the FT-991A’s first reply: no answer came.');
    // The radio is on now: Reconnect radio opens the same port, and the next start does by itself.
    chosen.silent = false;
    const again = reconnectRadio();
    await run(OPEN_SETTLE_MS + 500);
    await again;
    expect(rig.status).toBe('connected');
    resetCat();
    chosen.log = [];
    const opening = initCat();
    await run(OPEN_SETTLE_MS + 500);
    await opening;
    expect(chosen.log.slice(0, 3)).toEqual(['open 4800', 'lines dtr RTS', 'ID;']);
    expect(rig.status).toBe('connected');
  });

  it('says when data arrives that is no answer, as at another baud rate', async () => {
    chosen.replace.set('ID;', '\u0001\u0002');
    await connect(ASK_MS);
    expect([rig.status, rig.error, rig.noiseOnly]).toEqual(['failed', 'no-reply', true]);
    // The new rate is kept, and Reconnect radio opens at it.
    await setBaud(38400);
    chosen.replace.clear();
    const again = reconnectRadio();
    await run(OPEN_SETTLE_MS + 500);
    await again;
    expect(chosen.opened?.baudRate).toBe(38400);
    expect(rig.status).toBe('connected');
  });

  it('closes the port of a radio that answers ID as another make, with nothing but ID; sent', async () => {
    chosen.replace.set('ID;', 'ID017;');
    await connect(ASK_MS);
    expect(new Set(chosen.commands)).toEqual(new Set(['ID;']));
    expect(chosen.log.at(-1)).toBe('close');
    expect([rig.status, rig.error]).toEqual(['failed', 'other-radio']);
    expect(lastAttempt()).toMatchObject({ radio: 'ft991a', failed: 'other-radio' });
  });

  it('closes the port when the other of the 2 models answers, with nothing but ID; sent, and connects once that one is chosen', async () => {
    for (const [radio, other] of [
      ['ft991a', 'ft891'],
      ['ft891', 'ft991a'],
    ] as const) {
      resetCat();
      await use(other);
      await updateSettings({ cat: { ...settings.cat, radio } });
      await connect();
      expect(chosen.commands).toEqual(['ID;']);
      expect(chosen.log.at(-1)).toBe('close');
      expect([rig.status, rig.error]).toEqual(['failed', 'other-model']);
      expect(lastAttempt()).toMatchObject({ radio, failed: 'other-model' });
      await chooseRadio(other);
      expect([rig.status, rig.error]).toEqual(['off', null]);
      const again = connectRadio();
      await run(OPEN_SETTLE_MS + 500);
      await again;
      expect(rig.status).toBe('connected');
    }
  });

  it('says the port closed when the cable goes while it asks', async () => {
    chosen.silent = true;
    await initCat();
    const done = connectRadio();
    await run(OPEN_SETTLE_MS + 100);
    chosen.unplug();
    await run(ASK_MS);
    await done;
    expect([rig.status, rig.error]).toEqual(['lost', 'lost']);
  });

  it('Disconnect radio, the switch and a new baud rate while it asks close the port, and the next start reports nothing', async () => {
    for (const end of [disconnectRadio, () => setRigEnabled(false), () => setBaud(38400)]) {
      resetCat();
      await use('ft991a');
      chosen.silent = true;
      await initCat();
      const opening = connectRadio();
      await run(OPEN_SETTLE_MS + 100);
      expect(rig.status).toBe('connecting');
      const closing = end();
      await run(ASK_MS);
      await Promise.all([opening, closing]);
      expect([rig.status, rig.error]).toEqual(['off', null]);
      expect(chosen.log.at(-1)).toBe('close');
      expect(chosen.commands.every((c) => c === 'ID;')).toBe(true);
      expect(lastAttempt()).toMatchObject({ radio: 'ft991a', failed: 'disconnected' });
      resetCat();
      await initCat();
      expect(rig.lastStop).toBeNull();
    }
  });

  it('Disconnect radio, the switch and another radio while the port opens close it once it is open, with nothing sent', async () => {
    for (const [name, end, forgotten] of [
      ['Disconnect radio', disconnectRadio, true],
      ['the switch', () => setRigEnabled(false), false],
      ['another radio', () => chooseRadio('ic705'), true],
    ] as const) {
      // While the port opens, and in the wait after it.
      for (const ms of [500, 1000 + OPEN_SETTLE_MS / 2]) {
        resetCat();
        await use('ft991a');
        chosen.openMs = 1000;
        await initCat();
        const opening = connectRadio();
        await run(ms);
        expect(rig.status).toBe('connecting');
        await end();
        expect([name, ms, rig.status, rig.error]).toEqual([name, ms, 'off', null]);
        await run(ASK_MS);
        await opening;
        expect([name, ms, rig.status, rig.error]).toEqual([name, ms, 'off', null]);
        expect(chosen.commands).toEqual([]);
        expect(chosen.log.at(-1)).toBe('close');
        expect([name, ms, chosen.forgotten]).toEqual([name, ms, forgotten]);
      }
    }
  });

  it('Disconnect radio while a port that did not answer closes leaves rig control off', async () => {
    chosen.silent = true;
    chosen.closeMs = 500;
    await initCat();
    const opening = connectRadio();
    await run(OPEN_SETTLE_MS + ASK_MS + 100);
    expect([rig.status, chosen.log.at(-1)]).toEqual(['connecting', 'close']);
    await disconnectRadio();
    await run(1000);
    await opening;
    expect([rig.status, rig.error, chosen.forgotten]).toEqual(['off', null, true]);
  });

  it('Connect radio after that waits until the port has closed, then opens it', async () => {
    chosen.openMs = 1000;
    await initCat();
    const first = connectRadio();
    await run(500);
    await disconnectRadio();
    chosen.openMs = 0;
    const second = connectRadio();
    await run(500 + OPEN_SETTLE_MS + 500);
    await Promise.all([first, second]);
    expect(chosen.log.filter((l) => !l.endsWith(';'))).toEqual(['open 4800', 'lines dtr RTS', 'lines dtr rts', 'close', 'open 4800', 'lines dtr RTS']);
    expect(rig.status).toBe('connected');
    expect(chosen.forgotten).toBe(false);
  });

  it('stays connected when the driver refuses the lines, as opening raised RTS', async () => {
    chosen.setSignals = async () => Promise.reject(new DOMException('Failed to set control signals.', 'NetworkError'));
    await connect();
    expect(rig.status).toBe('connected');
    expect(chosen.log).not.toContain('close');
  });

  it('opens at the baud rate chosen for each radio, and a new rate closes the port and opens it again', async () => {
    await connect();
    expect(radioBaud()).toBe(4800);
    const changed = setBaud(38400);
    await run(OPEN_SETTLE_MS + 500);
    await changed;
    expect(settings.cat).toMatchObject({ ft991aBaud: 38400, ft891Baud: 4800 });
    const reopen = chosen.log.lastIndexOf('open 38400');
    expect(chosen.log.slice(reopen - 1, reopen + 3)).toEqual(['close', 'open 38400', 'lines dtr RTS', 'ID;']);
    expect(rig.status).toBe('connected');
    await chooseRadio('ft891');
    expect(radioBaud()).toBe(4800);
    expect(chosen.forgotten).toBe(true);
    expect(settings.cat).toMatchObject({ radio: 'ft891', connect: false });
    expect(rig.status).toBe('off');
  });

  it('with Key the radio with CAT on, sends TX0 at connecting when the radio transmits by CAT, after ID;', async () => {
    chosen.sim.set_lines(false, true);
    chosen.sim.receive(bytes('TX1;'));
    void updateSettings({ cat: { ...settings.cat, keyPtt: true } });
    await connect();
    expect(chosen.commands.slice(0, 2)).toEqual(['ID;', 'TX;']);
    expect(chosen.ptt).toEqual(['TX0']);
    expect(chosen.sim.transmit).toBe(false);
    expect(rig.unkeyFailed).toBe(false);
  });

  it('shows Transmitting when the radio transmits on its own PTT, and leaves it alone with CAT keying off', async () => {
    chosen.sim.press_ptt(true);
    await connect();
    expect(rig.transmitting).toBe(true);
    expect(rigBadge()).toEqual({ text: 'Transmitting', tone: 'warn', label: 'FT-991A connected, transmitting with no PTT from RR73. Open Rig control' });
    expect(chosen.ptt).toEqual([]);
  });
});

describe('a Yaesu’s dial', () => {
  it('sets VFO-A, DATA-USB and the 3000 Hz filter from the band sheet, and QSOs log the dial', async () => {
    for (const [radio, width] of [
      ['ft991a', 'SH017;'],
      ['ft891', 'SH0117;'],
    ] as const) {
      resetCat();
      await use(radio);
      // The FT-891's DATA mode follows DATA BFO, LSB as delivered.
      if (radio === 'ft891') chosen.sim.set_menu('0812', '0');
      await connect();
      const set = setRadioDial(7_074_000);
      await run(600);
      await set;
      expect(rig.tuning).toEqual({ hz: 7_074_000, state: 'set' });
      expect(chosen.sets).toEqual(['FA007074000;', 'MD0C;', 'FA007074000;', 'NA00;', width]);
      expect([chosen.sim.frequency, chosen.sim.mode]).toEqual([7_074_000, '"data-usb"']);
      expect(rigModeText()).toBe('DATA-USB');
      expect(rigInDataMode()).toBe(true);
      expect(settings.band).toBe('40m');
      expect(configNow().dialHz).toBe(7_074_000);
    }
  });

  it('follows the radio onto another band by polling', async () => {
    await connect();
    chosen.sim.turn_dial(21_076_000);
    await run(1050);
    expect(rig.hz).toBe(21_076_000);
    expect(settings.band).toBe('15m');
  });

  it('waits while RR73 keys the radio, and sets nothing then', async () => {
    void updateSettings({ cat: { ...settings.cat, keyPtt: true } });
    await connect();
    const k = txKeyer()!.key(15_000);
    await run(50);
    const set = setRadioDial(7_074_000);
    await run(100);
    expect(rig.tuning).toEqual({ hz: 7_074_000, state: 'waiting' });
    expect(chosen.sets).toEqual([]);
    k.release();
    await run(1500);
    await set;
    expect(rig.tuning).toEqual({ hz: 7_074_000, state: 'set' });
    expect(chosen.sim.sets_while_transmitting).toBe(0);
  });
});

describe('an FT-891’s sideband', () => {
  beforeEach(async () => {
    await use('ft891');
  });

  it('comes from DATA BFO, whichever of the 2 codes for DATA the radio answers with', async () => {
    // As delivered, LSB. The operator then sets it to USB at the radio.
    chosen.sim.press_mode('"data-usb"');
    chosen.sim.set_width(17, true);
    await connect();
    expect([rig.mode, rigModeText(), rigInDataMode()]).toEqual(['data-usb', 'DATA-LSB', false]);
    expect(rigBadge()).toEqual({ text: 'DATA-LSB', tone: 'warn', label: 'FT-891 connected, in DATA-LSB. Open Rig control' });
    chosen.sim.set_menu('0812', '0');
    await run(5200);
    expect([rigModeText(), rigInDataMode()]).toEqual(['DATA-USB', true]);
    expect(rigBadge()).toEqual({ text: 'Connected', tone: 'ok', label: 'FT-891 connected. Open Rig control' });
    chosen.sim.press_mode('"data-lsb"');
    await run(5200);
    expect([rig.mode, rigModeText(), rigInDataMode()]).toEqual(['data-lsb', 'DATA-USB', true]);
    // No item sets it in USB.
    chosen.sim.press_mode('"usb"');
    chosen.sim.set_menu('0812', '1');
    await run(5200);
    expect([rigModeText(), rigInDataMode()]).toEqual(['USB', false]);
  });

  it('is unknown until DATA BFO is read, and the badge says Connecting', async () => {
    chosen.sim.press_mode('"data-usb"');
    chosen.replace.set('EX0812;', '');
    await connect();
    expect([rigModeText(), rigInDataMode()]).toEqual(['DATA', null]);
    expect(rigBadge()?.text).toBe('Connecting');
    // Refused: the code the radio answers with stands.
    chosen.replace.set('EX0812;', '?;');
    await run(6000);
    expect([rig.menu.data_bfo, rigModeText()]).toEqual([-1, 'DATA-USB']);
  });

  it('on the lower one, a transmission says so in the status line, and Test keying says what to set', async () => {
    chosen.sim.press_mode('"data-usb"');
    await connect();
    const notices: string[] = [];
    const off = onRadioNotice((t) => notices.push(t));
    void updateSettings({ cat: { ...settings.cat, keyPtt: true } });
    const k = txKeyer()!.key(1000);
    await run(50);
    k.release();
    await run(1000);
    off();
    expect(notices).toEqual([STATUS.radioMode('DATA-LSB', 'DATA-USB')]);
    const t = testKeying();
    await run(TEST_KEY_MS + 300);
    await t;
    expect(rig.test?.state === 'done' && rig.test.text).toMatch(/^Keyed and released at \d\d:\d\d:\d\d UTC, in DATA-LSB\. Set its menu 08-12 DATA BFO to USB\.$/);
  });
});

describe('with Rig control open', () => {
  it('a menu item changed at the radio shows within 5 s, on this link and the next, until the screen closes', async () => {
    await connect();
    expect(rig.menu.data_port).toBe(0);
    const close = watchSettings();
    chosen.sim.set_menu('072', '1');
    await run(5500);
    expect(rig.menu.data_port).toBe(1);
    // A new baud rate opens the port again.
    const changed = setBaud(38400);
    await run(OPEN_SETTLE_MS + 500);
    await changed;
    chosen.sim.set_menu('036', '05');
    await run(5500);
    expect(rig.menu.time_out_timer).toBe(5);
    close();
    const n = chosen.commands.filter((c) => c.startsWith('EX')).length;
    await run(11_000);
    expect(chosen.commands.filter((c) => c.startsWith('EX'))).toHaveLength(n);
  });
});

describe('Operate’s radio badge with a Yaesu', () => {
  it('is amber with the mode outside DATA-USB, amber with the width of a narrow filter, and green once both suit', async () => {
    await connect();
    expect(rigBadge()).toEqual({ text: 'USB', tone: 'warn', label: 'FT-991A connected, in USB. Open Rig control' });
    chosen.sim.press_mode('"data-usb"');
    await run(5200);
    // DATA as delivered: the 500 Hz default.
    expect(rigBadge()).toEqual({ text: '500 Hz', tone: 'warn', label: 'FT-991A connected, on a 500 Hz filter. Open Rig control' });
    chosen.sim.set_width(17, true);
    await run(5200);
    expect(rigBadge()).toEqual({ text: 'Connected', tone: 'ok', label: 'FT-991A connected. Open Rig control' });
  });

  it('is amber while the dial goes unread, as from another model whose FA and IF are a digit shorter', async () => {
    chosen.sim.set_id(241);
    chosen.sim.press_mode('"data-usb"');
    chosen.sim.set_width(17, true);
    chosen.replace.set('FA;', 'FA14074000;');
    chosen.replace.set('IF;', 'IF00114074000+000000C00000;');
    await connect(5200);
    expect([rig.status, rig.hz, rigInDataMode()]).toEqual(['connected', null, true]);
    expect(rigBadge()).toEqual({ text: 'Connecting', tone: 'warn', label: 'FT-991A connected, reading its dial and mode. Open Rig control' });
  });
});

/** A fake audio clock for the scheduler: context time 0 is UTC `base`. */
function fakeAudio(base: number, lengthMs: number) {
  const played: { when: number; stopped: boolean }[] = [];
  const audio: TxAudio = {
    sampleRate: 12000,
    get currentTime() {
      return (Date.now() - base) / 1000;
    },
    toContextTime: (utc) => (utc - base) / 1000,
    toUtcMs: (t) => t * 1000 + base,
    play(_s, when) {
      const p = { when, stopped: false };
      played.push(p);
      const handle = {
        onended: null as (() => void) | null,
        stop: () => void (p.stopped = true),
      };
      setTimeout(() => !p.stopped && handle.onended?.(), (when - audio.currentTime) * 1000 + lengthMs);
      return handle;
    },
  };
  return { audio, played };
}

describe('keying a Yaesu', () => {
  // DATA-USB, as the band sheet sets it.
  beforeEach(() => {
    chosen.sim.press_mode('"data-usb"');
  });

  /** An FT8 transmission whose slot starts 2 s from now, `lengthMs` long. */
  async function transmit(lengthMs = 2000) {
    const base = Date.now();
    const { audio, played } = fakeAudio(base, lengthMs);
    const reports: TxReport[] = [];
    const sched = new TxScheduler({ audio: () => audio, encoder: { synthesize: async () => new Float32Array(24000) }, gate: () => rigGate(), report: (r) => reports.push(r), keyer: txKeyer });
    const done = sched.schedule({ text: 'CQ 9V1NE OJ11', mode: 'FT8', slotStartMs: base + 2000, startOffsetS: 0.5, f0Hz: 1500, level: 0.5 });
    return { done, reports, played, sched };
  }

  it('sends no PTT with Key the radio with CAT off', async () => {
    await connect();
    const { done, played } = await transmit();
    await run(6000);
    await done;
    expect(played).toHaveLength(1);
    expect(chosen.ptt).toEqual([]);
  });

  it('with it on, TX1 goes out at the pre-roll, the audio waits for TX to say so, and TX0 goes out after the end and is confirmed', async () => {
    void updateSettings({ cat: { ...settings.cat, keyPtt: true } });
    await connect();
    const { done, played, reports } = await transmit();
    await run(2200);
    await done;
    expect(chosen.ptt).toEqual(['TX1']);
    expect(chosen.sim.transmit).toBe(true);
    expect(played).toHaveLength(1);
    await run(4000);
    expect(reports.map((r) => r.type)).toEqual(['started', 'ended']);
    expect(chosen.ptt).toEqual(['TX1', 'TX0']);
    expect(chosen.log.slice(chosen.log.lastIndexOf('TX0;'))).toContain('TX;');
    expect(chosen.sim.transmit).toBe(false);
    expect(settings.cat.leftKeyed).toBe(false);
  });

  it('never shifts the dial, with Keep Tx audio centred on', async () => {
    void updateSettings({ cat: { ...settings.cat, keyPtt: true, shiftDial: true } });
    await connect();
    expect(txShiftHz('FT8', 2800)).toBe(0);
  });

  it.each([
    ['Halt', halt],
    ['the page going', () => window.dispatchEvent(new Event('pagehide'))],
  ])('%s sends TX0 at once', async (_, stop) => {
    void updateSettings({ cat: { ...settings.cat, keyPtt: true } });
    await connect();
    const { done } = await transmit();
    await run(2200);
    await done;
    expect(chosen.sim.transmit).toBe(true);
    stop();
    await vi.advanceTimersByTimeAsync(0);
    expect(chosen.ptt.at(-1)).toBe('TX0');
    await run(100);
    expect(chosen.sim.transmit).toBe(false);
  });

  it('a lost port turns Tx off and says so; the next connection asks ID;, then sends TX0 as the radio still transmits', async () => {
    void updateSettings({ cat: { ...settings.cat, keyPtt: true } });
    await connect();
    const notices: [string, boolean][] = [];
    const off = onRadioNotice((t, txOff) => notices.push([t, txOff]));
    const { done } = await transmit();
    await run(2200);
    await done;
    chosen.unplug();
    await run(10);
    expect(rig.status).toBe('lost');
    expect(notices).toEqual([['Radio disconnected · Tx off', true]]);
    expect(rigGate()).toBe('Radio not connected');
    off();
    expect(chosen.sim.transmit).toBe(true);
    chosen.log = [];
    const again = connectRadio();
    await run(OPEN_SETTLE_MS + 500);
    await again;
    expect(chosen.log.slice(0, 4)).toEqual(['open 4800', 'lines dtr RTS', 'ID;', 'TX;']);
    expect(chosen.ptt).toEqual(['TX0']);
    expect(chosen.sim.transmit).toBe(false);
  });

  it('a transmission keyed outside DATA-USB says the mode in the status line, and still goes', async () => {
    chosen.sim.press_mode('"usb"');
    void updateSettings({ cat: { ...settings.cat, keyPtt: true } });
    await connect();
    const notices: string[] = [];
    const off = onRadioNotice((t) => notices.push(t));
    const { done, played } = await transmit();
    await run(2200);
    await done;
    expect(notices).toEqual([STATUS.radioMode('USB', 'DATA-USB')]);
    expect(played).toHaveLength(1);
    expect(chosen.ptt).toEqual(['TX1']);
    off();
    await run(4000);
  });

  it('Test keying keys for 1 s with TX1, reads TX while keyed, and releases with TX0, with the switch off', async () => {
    await connect();
    const t = testKeying();
    await run(50);
    expect(chosen.sim.transmit).toBe(true);
    await run(TEST_KEY_MS + 300);
    await t;
    expect(chosen.ptt).toEqual(['TX1', 'TX0']);
    expect(chosen.sim.transmit).toBe(false);
    expect(rig.test?.state === 'done' && rig.test.text).toMatch(/^Keyed and released at \d\d:\d\d:\d\d UTC\.$/);
  });

  it('Test keying outside DATA-USB says the mode the radio was in', async () => {
    chosen.sim.press_mode('"lsb"');
    await connect();
    const t = testKeying();
    await run(TEST_KEY_MS + 300);
    await t;
    expect(rig.test?.state === 'done' && rig.test.text).toMatch(/^Keyed and released at \d\d:\d\d:\d\d UTC, in LSB\. The FT-991A was not in DATA-USB: choose a band to set it\.$/);
  });

  it('Test keying says to check the dial when the radio stays in receive, as outside the amateur bands', async () => {
    await connect();
    chosen.replace.set('TX1;', '');
    const t = testKeying();
    await run(2000);
    await t;
    expect(rig.test).toMatchObject({ state: 'done', ok: false, text: 'The FT-991A stayed in receive. It transmits only on the amateur bands, so check its dial. RR73 sent PTT off and the radio confirmed it.' });
    expect(chosen.ptt).toEqual(['TX1', 'TX0']);
  });

  it('Test keying says when the radio returns to receive by itself while keyed', async () => {
    await connect();
    const t = testKeying();
    await run(100);
    chosen.sim.receive(bytes('TX0;'));
    await run(TEST_KEY_MS + 1000);
    await t;
    expect(rig.test).toMatchObject({ state: 'done', ok: false, text: 'The FT-991A keyed, then returned to receive. Check its screen for a warning, such as HI-SWR.' });
  });
});
