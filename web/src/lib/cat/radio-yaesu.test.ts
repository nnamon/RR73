// CatRadio with the FT-991A's and the FT-891's traits against a fake serial port whose answers come
// from the simulated Yaesu of the rr73-cat crate (CatYaesuSimForTests in
// crates/rr73-wasm/src/cat_yaesu.rs), on a fake clock. Commands follow Yaesu's CAT books (FT-991A
// 1711-D, FT-891 1909-C): p. 2 format, p. 9 FA, p. 10 ID and IF, p. 12 MD and NA, p. 16 SH, p. 18 TX
// and VX.
import { beforeAll, describe, expect, it } from 'vitest';
import { loadWasm, type Wasm } from '../../../e2e/wasm';
import { yaesuCodec, type CatWasm } from './protocol';
import { PTT_TIMEOUT_MS } from '../tx/keyer';
import { CatRadio, DRAIN_MS, LOST_LIMIT, OFF_CONFIRM_MS, POLL_MS, PTT_READ_MS, REPLY_MS, UNKEY_ACK_MS, UNKEY_TRIES, type CatTimers, type CatTransport } from './radio';
import { CAT_TOT_MS, FT891, FT991A, YAESU_BAND_CHANGE_MS, YAESU_CHECK_GAP_MS, YAESU_RETRY_MS, type YaesuId } from './radios';
import type { LinkEnd } from './serial';

const TRAITS = { ft991a: FT991A, ft891: FT891 };
/** Writes that set the dial, the mode or the filter. */
const SET = /^(FA\d|MD0.;|SH0\d|NA0\d)/;

interface YaesuSim {
  receive(bytes: Uint8Array): Uint8Array;
  turn_dial(hz: number): Uint8Array;
  press_mode(mode: string): Uint8Array;
  press_ptt(on: boolean): Uint8Array;
  set_lines(dtr: boolean, rts: boolean): void;
  set_id(id: number): void;
  set_band_mode(mode: string): void;
  set_menu(number: string, value: string): void;
  set_split(on: boolean): void;
  set_clarifier(rx: boolean, tx: boolean, offsetHz: number): void;
  set_memory(on: boolean): void;
  set_width(code: number, on: boolean): void;
  set_narrow(on: boolean): void;
  set_vox(on: boolean): void;
  set_auto_info(on: boolean): void;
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

const flush = () => new Promise((r) => setTimeout(r, 0));

/** Timers that run only when the test moves the clock. */
class FakeTimers implements CatTimers {
  t = 0;
  private timers: { at: number; fn: () => void }[] = [];
  now() {
    return this.t;
  }
  set(fn: () => void, ms: number) {
    const h = { at: this.t + ms, fn };
    this.timers.push(h);
    return h;
  }
  clear(h: unknown) {
    const i = this.timers.indexOf(h as never);
    if (i >= 0) this.timers.splice(i, 1);
  }
  async advance(ms: number) {
    const end = this.t + ms;
    await flush();
    for (;;) {
      const due = this.timers.filter((x) => x.at <= end).sort((a, b) => a.at - b.at)[0];
      if (!due) break;
      this.timers.splice(this.timers.indexOf(due), 1);
      this.t = due.at;
      due.fn();
      await flush();
    }
    this.t = end;
    await flush();
  }
}

const text = (b: Uint8Array) => new TextDecoder().decode(b);
const bytes = (s: string) => new TextEncoder().encode(s);

/** A serial port with the simulated Yaesu behind it, which answers each write `delayMs` later, in order. */
class YaesuPort implements CatTransport {
  written: { at: number; text: string }[] = [];
  delayMs = 15;
  silent = false;
  /** The next this many reads after TX1 say receive, as a radio still switching over. */
  slowKey = 0;
  /** The radio ignores TX0 and keeps transmitting. */
  ignoreOff = false;
  /** The radio ignores TX1 and stays in receive, as outside the amateur bands. */
  ignoreOn = false;
  /** Answers by command, in place of the simulated radio's, which does not get the command. */
  replace = new Map<string, string>();
  /** The next answers to a command, before those of `replace` and the simulated radio. */
  next = new Map<string, string[]>();
  /** The next this many dial, mode and filter sets are refused with `?;`. */
  refuseSets = 0;
  /** After `?;` the radio drops what arrives for this long, ms, as it may with CAT TOT. */
  deafMs = 0;
  private deafUntil = -Infinity;
  private slowLeft = 0;
  private lastAt = 0;
  private data = new Set<(b: Uint8Array) => void>();
  private ends = new Set<(e: LinkEnd) => void>();
  constructor(
    readonly sim: YaesuSim,
    private readonly timers: FakeTimers,
  ) {}
  async write(b: Uint8Array) {
    const t = text(b);
    this.written.push({ at: this.timers.t, text: t });
    if (this.silent || this.timers.t < this.deafUntil) return;
    if ((t === 'TX1;' && this.ignoreOn) || (t === 'TX0;' && this.ignoreOff)) return;
    let reply: string;
    if (SET.test(t) && this.refuseSets > 0) {
      this.refuseSets--;
      reply = '?;';
    } else reply = this.next.get(t)?.shift() ?? this.replace.get(t) ?? text(this.sim.receive(b));
    if (t === 'TX1;' && this.slowKey > 0) {
      this.slowLeft = this.slowKey;
      this.slowKey = 0;
    }
    if (t === 'TX;' && this.slowLeft > 0 && reply === 'TX1;') {
      this.slowLeft--;
      reply = 'TX0;';
    }
    if (reply === '?;') this.deafUntil = this.timers.t + this.deafMs;
    const at = Math.max(this.lastAt, this.timers.t + this.delayMs);
    this.lastAt = at;
    this.timers.set(() => this.send(bytes(reply)), at - this.timers.t);
  }
  send(b: Uint8Array) {
    if (b.length) for (const l of this.data) l(b);
  }
  onData(fn: (b: Uint8Array) => void) {
    this.data.add(fn);
    return () => this.data.delete(fn);
  }
  onEnd(fn: (e: LinkEnd) => void) {
    this.ends.add(fn);
    return () => this.ends.delete(fn);
  }
  end(e: LinkEnd) {
    for (const l of this.ends) l(e);
  }
  get texts() {
    return this.written.map((w) => w.text);
  }
  /** Requests written that start with this text. */
  sent(prefix: string) {
    return this.written.filter((w) => w.text.startsWith(prefix));
  }
  /** PTT on and off in the order written: "TX1", "TX0". */
  get ptt() {
    return this.texts.filter((t) => t === 'TX1;' || t === 'TX0;').map((t) => t.slice(0, 3));
  }
  /** Dial, mode and filter sets in the order written. */
  get sets() {
    return this.texts.filter((t) => SET.test(t));
  }
}

function setup(model: YaesuId = 'ft991a') {
  const timers = new FakeTimers();
  const sim = new wasm.CatYaesuSimForTests(model);
  // The app raises RTS on opening the port (serial.ts, LINES_RTS_HIGH).
  sim.set_lines(false, true);
  const port = new YaesuPort(sim, timers);
  const radio = new CatRadio({ codec: yaesuCodec(wasm, model), traits: TRAITS[model], transport: port, timers });
  return { timers, sim, port, radio };
}

/** CAT TOT's number on each radio. */
const CAT_TOT: Record<YaesuId, string> = { ft991a: '032', ft891: '0507' };
const MODELS: YaesuId[] = ['ft991a', 'ft891'];

/** Identifies the radio, starts and lets the reads on connecting finish. `catTot` is its CAT TOT, by the code. */
async function started(model: YaesuId = 'ft991a', catTot = 0) {
  const s = setup(model);
  s.sim.set_menu(CAT_TOT[model], String(catTot));
  const who = s.radio.identify();
  await s.timers.advance(50);
  expect(await who).toBe('yes');
  s.radio.start();
  await s.timers.advance(600);
  return s;
}

describe('identifying a Yaesu', () => {
  it('asks ID; first, and only then reads the radio; no PTT and no set goes out', async () => {
    const a = await started('ft991a');
    expect(a.port.texts).toEqual(['ID;', 'TX;', 'FA;', 'MD0;', 'IF;', 'FT;', 'NA0;', 'SH0;', 'VX;', 'EX032;', 'EX072;', 'EX070;', 'EX062;', 'EX064;', 'EX065;', 'EX036;', 'EX142;']);
    expect(a.radio.state).toMatchObject({ status: 'connected', hz: 14_074_000, mode: 'usb', transmitting: false, keyed: false });
    // As delivered: CAT TOT 10 ms, DATA PORT DATA, DATA IN REAR, DATA MODE PSK, OTHER DISP and OTHER
    // SHIFT 0 Hz, TX TOT OFF, VOX SELECT MIC (991A OM pp. 125 to 127).
    const shown = { split: 0, rit: 0, xit: 0, offset_hz: 0, memory: 0, narrow: 0, width: 0, vox: 0 };
    expect(a.radio.state.settings).toEqual({ product: 670, cat_tot: 0, data_port: 0, data_in: 1, data_scheme: 0, other_disp: 0, other_shift: 0, time_out_timer: 0, vox_select: 0, ...shown });
    const b = await started('ft891');
    expect(b.port.texts).toEqual(['ID;', 'TX;', 'FA;', 'MD0;', 'IF;', 'ST;', 'NA0;', 'SH0;', 'VX;', 'EX0507;', 'EX0812;', 'EX0809;', 'EX0801;', 'EX0803;', 'EX0804;', 'EX0514;', 'EX1616;', 'EX0518;']);
    expect(b.radio.state.settings).toEqual({ product: 650, cat_tot: 0, data_bfo: 1, data_in: 1, data_scheme: 0, other_disp: 0, other_shift: 0, time_out_timer: 0, vox_select: 0, clar_select: 0, ...shown });
  });

  it('sends nothing but ID; before the radio answers it, PTT off included', async () => {
    const { timers, port, radio } = setup();
    port.silent = true;
    const who = radio.identify();
    await timers.advance(10);
    const others = [radio.request({ type: 'read_transmit' }), radio.request({ type: 'read_frequency' }), radio.request({ type: 'set_transmit', on: false })];
    const k = radio.key(15_000);
    expect(await k.result).toBe('closed');
    expect([k.held, radio.holdsPtt]).toEqual([false, false]);
    // Halt while the radio is asked.
    radio.unkeyAll();
    await timers.advance(LOST_LIMIT * (REPLY_MS + DRAIN_MS));
    expect(await who).toBe('silent');
    await timers.advance(2000);
    for (const r of others) expect(await r).toEqual({ ok: false, why: 'closed' });
    expect(radio.state.unkeyFailed).toBe(false);
    expect(new Set(port.texts)).toEqual(new Set(['ID;']));
    expect(port.sent('ID;')).toHaveLength(LOST_LIMIT);
    expect(radio.state.status).not.toBe('connected');
  });

  it('sends no PTT off after a Halt that came before the answer', async () => {
    const { timers, port, radio } = setup();
    const who = radio.identify();
    await timers.advance(5);
    radio.unkeyAll();
    await timers.advance(45);
    expect(await who).toBe('yes');
    radio.start();
    await timers.advance(2 * POLL_MS);
    expect(radio.state.status).toBe('connected');
    expect(port.ptt).toEqual([]);
  });

  it('takes an answer on the second try, as from a radio that missed the first', async () => {
    const { timers, port, radio } = setup();
    port.silent = true;
    const who = radio.identify();
    await timers.advance(REPLY_MS + 10);
    port.silent = false;
    await timers.advance(DRAIN_MS + 50);
    expect(await who).toBe('yes');
    expect(port.sent('ID;')).toHaveLength(2);
  });

  it('says other for a radio that answers ID with another maker’s number, or refuses it', async () => {
    for (const reply of ['ID017;', '?;']) {
      const { timers, port, radio } = setup();
      port.replace.set('ID;', reply);
      const who = radio.identify();
      await timers.advance(LOST_LIMIT * (REPLY_MS + DRAIN_MS));
      expect(await who).toBe('other');
      expect(new Set(port.texts)).toEqual(new Set(['ID;']));
      expect(radio.state.status).not.toBe('connected');
    }
  });

  it('stays silent with RTS low, which CAT RTS at ENABLE holds the radio to', async () => {
    const { timers, sim, port, radio } = setup();
    sim.set_lines(false, false);
    const who = radio.identify();
    await timers.advance(LOST_LIMIT * (REPLY_MS + DRAIN_MS));
    expect(await who).toBe('silent');
    expect(port.sent('ID;')).toHaveLength(LOST_LIMIT);
  });

  it('drives another Yaesu without reading its menu, whose numbers are its own', async () => {
    const { timers, sim, port, radio } = setup();
    sim.set_id(570);
    const who = radio.identify();
    await timers.advance(50);
    expect(await who).toBe('yes');
    radio.start();
    await timers.advance(600 + 10 * POLL_MS);
    expect(radio.state).toMatchObject({ status: 'connected', hz: 14_074_000 });
    expect(radio.state.settings.product).toBe(570);
    expect(port.sent('EX')).toEqual([]);
  });

  it('says when the port sends bytes that are no answer: another baud rate', async () => {
    const { timers, port, radio } = setup();
    port.silent = true;
    const who = radio.identify();
    await timers.advance(20);
    port.send(Uint8Array.from([0x80, 0xf3, 0x00, 0x99, 0xfe]));
    await timers.advance(LOST_LIMIT * (REPLY_MS + DRAIN_MS));
    expect(await who).toBe('silent');
    expect(radio.state.noiseOnly).toBe(true);
  });
});

describe('reading a Yaesu', () => {
  it('reads FA every 1 s, and the mode, IF, split, the filter, VOX and an FT-891’s DATA BFO every 5 s', async () => {
    for (const [model, split, menu] of [
      ['ft991a', 'FT;', []],
      ['ft891', 'ST;', ['EX0812;', 'EX0812;']],
    ] as const) {
      const { timers, port } = await started(model);
      const from = port.written.length;
      await timers.advance(10 * POLL_MS);
      const after = port.texts.slice(from);
      const count = (t: string) => after.filter((x) => x === t).length;
      expect(count('FA;')).toBe(10);
      for (const t of ['MD0;', 'IF;', split, 'NA0;', 'SH0;', 'VX;']) expect([model, t, count(t)]).toEqual([model, t, 2]);
      expect(after.filter((t) => t.startsWith('EX'))).toEqual(menu);
      expect(after.every((t) => !SET.test(t) && !/^TX\d/.test(t))).toBe(true);
    }
  });

  it('reads the menu again every 5 s while Rig control is open, and keeps a value the radio then refuses', async () => {
    const { timers, sim, port, radio } = await started('ft991a');
    // As delivered. The operator sets it to USB, with Rig control closed and then open.
    expect(radio.state.settings.data_port).toBe(0);
    sim.set_menu('072', '1');
    await timers.advance(5 * POLL_MS + 200);
    expect(radio.state.settings.data_port).toBe(0);
    radio.watchSettings(true);
    await timers.advance(300);
    expect(radio.state.settings.data_port).toBe(1);
    sim.set_menu('036', '05');
    await timers.advance(5 * POLL_MS + 300);
    expect(radio.state.settings.time_out_timer).toBe(5);
    port.replace.set('EX036;', '?;');
    await timers.advance(5 * POLL_MS + 300);
    expect(radio.state.settings.time_out_timer).toBe(5);
    port.replace.delete('EX036;');
    sim.set_menu('036', '10');
    await timers.advance(5 * POLL_MS + 300);
    expect(radio.state.settings.time_out_timer).toBe(10);
    radio.watchSettings(false);
    const from = port.sent('EX').length;
    await timers.advance(10 * POLL_MS);
    expect(port.sent('EX')).toHaveLength(from);
  });

  it('notes changes at the radio: split, both clarifiers, a memory channel, the filter and VOX', async () => {
    const { timers, sim, radio } = await started('ft991a');
    sim.set_split(true);
    sim.set_clarifier(false, true, -150);
    sim.set_memory(true);
    sim.set_narrow(true);
    sim.set_width(10, true);
    sim.set_vox(true);
    sim.press_mode('"data-usb"');
    await timers.advance(5 * POLL_MS + 200);
    expect(radio.state.mode).toBe('data-usb');
    expect(radio.state.settings).toMatchObject({ split: 1, rit: 0, xit: 1, offset_hz: -150, memory: 1, narrow: 1, width: 10, vox: 1 });
  });

  it('keeps the VFO’s dial on a memory channel, whose own frequency IF gives', async () => {
    for (const model of ['ft991a', 'ft891'] as const) {
      const { timers, port, radio } = await started(model);
      const dials = new Set<number | null>();
      radio.onChange((s) => dials.add(s.hz));
      port.replace.set('IF;', 'IF001007100000+000000C10000;');
      await timers.advance(10 * POLL_MS);
      expect(port.sent('IF;').length).toBeGreaterThan(1);
      expect(radio.state.settings.memory).toBe(1);
      expect([...dials]).toEqual([14_074_000]);
    }
  });

  it('takes the FT-891’s width as the default, code 0, while its WIDTH is off', async () => {
    const { timers, sim, radio } = await started('ft891');
    sim.set_width(17, false);
    await timers.advance(5 * POLL_MS + 200);
    expect(radio.state.settings.width).toBe(0);
    sim.set_width(17, true);
    await timers.advance(5 * POLL_MS);
    expect(radio.state.settings.width).toBe(17);
  });

  it('marks a menu item the radio refuses as not read, and does not ask again', async () => {
    const { timers, port, radio } = setup('ft991a');
    port.replace.set('EX072;', '?;');
    void radio.identify();
    await timers.advance(50);
    radio.start();
    await timers.advance(1500);
    expect(radio.state.settings.data_port).toBe(-1);
    expect(radio.state.settings.data_in).toBe(1);
    await timers.advance(10 * POLL_MS);
    expect(port.sent('EX072;')).toHaveLength(1);
  });

  it('takes the dial and mode the radio reports by itself with auto information on', async () => {
    const { timers, sim, port, radio } = await started();
    sim.set_auto_info(true);
    port.send(sim.turn_dial(7_074_000));
    expect(radio.state.hz).toBe(7_074_000);
    expect(radio.state.heardAtMs).toBe(timers.t);
    port.send(sim.press_mode('"data-usb"'));
    expect(radio.state.mode).toBe('data-usb');
  });

  it('goes silent after 3 unanswered reads and connects again when the radio answers', async () => {
    const { timers, port, radio } = await started();
    port.silent = true;
    await timers.advance(6 * POLL_MS);
    expect(radio.state.status).toBe('silent');
    port.silent = false;
    await timers.advance(2 * POLL_MS);
    expect(radio.state.status).toBe('connected');
  });
});

describe('setting a Yaesu’s dial', () => {
  it('sets FA, DATA-USB and FA again, each read back, then NARROW off and the 3000 Hz width', async () => {
    for (const [model, width] of [
      ['ft991a', 'SH017;'],
      ['ft891', 'SH0117;'],
    ] as const) {
      const { timers, sim, port, radio } = await started(model);
      const from = port.written.length;
      const done = radio.tune(7_074_000);
      await timers.advance(600);
      expect(await done).toMatchObject({ ok: true });
      const dial = ['FA007074000;', 'FA;'];
      expect(port.texts.slice(from, from + 12)).toEqual(['TX;', ...dial, 'MD0C;', 'MD0;', ...dial, 'TX;', 'NA00;', 'NA0;', width, 'SH0;']);
      expect(port.sets).toHaveLength(5);
      expect([sim.frequency, sim.mode]).toEqual([7_074_000, '"data-usb"']);
      expect(radio.state).toMatchObject({ hz: 7_074_000, mode: 'data-usb' });
      expect(radio.state.settings).toMatchObject({ width: 17, narrow: 0 });
    }
  });

  it('gives the radio time before each read: 20 ms after the set’s last character at 4800 baud', async () => {
    const { timers, port, radio } = await started('ft891');
    const done = radio.tune(7_074_000);
    await timers.advance(600);
    await done;
    const gaps = port.sets.map((set) => {
      const i = port.texts.indexOf(set);
      return port.written[i + 1].at - port.written[i].at;
    });
    // 11 bits a character: 12 characters take 27.5 ms, 5 take 11.5 ms and 7 take 16 ms.
    expect(gaps).toEqual([48, 32, 48, 32, 37]);
    expect(YAESU_CHECK_GAP_MS).toBe(20);
  });

  it('ends on the dial asked for from CW too, which the radio shows with the pitch added', async () => {
    for (const mode of ['"cw-u"', '"cw-l"']) {
      const { timers, sim, radio } = await started();
      sim.press_mode(mode);
      const done = radio.tune(7_074_000);
      await timers.advance(600);
      expect(await done).toMatchObject({ ok: true });
      expect([mode, sim.frequency, sim.mode]).toEqual([mode, 7_074_000, '"data-usb"']);
      expect(radio.state.hz).toBe(7_074_000);
    }
  });

  it('sets DATA-USB again after a band change that brought another mode', async () => {
    const { timers, sim, radio } = await started();
    sim.press_mode('"data-usb"');
    sim.set_band_mode('"lsb"');
    const done = radio.tune(7_074_000);
    await timers.advance(600);
    expect(await done).toMatchObject({ ok: true });
    expect(sim.mode).toBe('"data-usb"');
  });

  it('keeps the dial and mode set when the radio refuses the filter', async () => {
    const { timers, sim, port, radio } = await started();
    port.replace.set('SH017;', '?;');
    const done = radio.tune(7_074_000);
    await timers.advance(2000);
    expect(await done).toMatchObject({ ok: true });
    expect(port.sent('SH017;')).toHaveLength(2);
    expect([sim.frequency, sim.mode]).toEqual([7_074_000, '"data-usb"']);
    // The width stays as read: 500 Hz, which Rig control shows.
    expect(radio.state.settings.width).toBe(0);
  });

  it('sets a dial the radio does not take once more, then reports it refused and sets no mode or filter', async () => {
    const { timers, port, radio } = await started('ft991a');
    // The radio passes the set over: the read-back says the dial before.
    port.replace.set('FA007074000;', '');
    const done = radio.tune(7_074_000);
    await timers.advance(600);
    expect(await done).toMatchObject({ ok: false, why: 'ng', event: { type: 'frequency', hz: 14_074_000 } });
    expect(port.sets).toEqual(['FA007074000;', 'FA007074000;']);
  });

  it('takes a first read-back that still says the dial before, as from a radio not done changing band', async () => {
    const { timers, sim, port, radio } = await started();
    port.next.set('FA;', ['FA014074000;']);
    const done = radio.tune(7_074_000);
    await timers.advance(800);
    expect(await done).toMatchObject({ ok: true });
    expect(sim.frequency).toBe(7_074_000);
    const [first, second] = port.sent('FA007074000;');
    expect(second.at - first.at).toBeGreaterThanOrEqual(YAESU_RETRY_MS);
  });

  it('sets again when the radio answers ?; or nothing, as while it changes band', async () => {
    for (const model of ['ft991a', 'ft891'] as const) {
      const { timers, sim, port, radio } = await started(model);
      port.refuseSets = 1;
      const done = radio.tune(7_074_000);
      await timers.advance(1500);
      expect(await done).toMatchObject({ ok: true });
      expect([sim.frequency, sim.mode]).toEqual([7_074_000, '"data-usb"']);
      expect(radio.state.settings).toMatchObject({ width: 17, narrow: 0 });
      // The set refused before its read had gone out: that read stays unsent.
      const i = port.texts.indexOf('FA007074000;');
      expect(port.texts[i + 1]).toBe('FA007074000;');
    }
    const { timers, sim, port, radio } = await started();
    // No answer to the read, and one to the next.
    port.next.set('FA;', ['']);
    const done = radio.tune(7_074_000);
    await timers.advance(YAESU_BAND_CHANGE_MS + 1500);
    expect(await done).toMatchObject({ ok: true });
    expect(sim.frequency).toBe(7_074_000);
  });

  it('leaves the radio alone after ?; for its CAT TOT, in which it may drop commands, then sets again', async () => {
    for (const model of MODELS) {
      const { timers, sim, port, radio } = await started(model, 2);
      expect(radio.state.settings.cat_tot).toBe(2);
      port.deafMs = 1000;
      port.refuseSets = 1;
      const done = radio.tune(7_074_000);
      await timers.advance(2500);
      expect([model, await done]).toMatchObject([model, { ok: true }]);
      expect([sim.frequency, sim.mode]).toEqual([7_074_000, '"data-usb"']);
      const at = port.sent('FA007074000;')[0].at;
      expect(port.written.filter((w) => w.at > at && w.at < at + 1000)).toEqual([]);
      expect(port.sent('FA007074000;')).toHaveLength(3);
    }
  });

  it('drops the sets of a dial that a later one replaced', async () => {
    const { timers, sim, port, radio } = await started();
    // The first dial's set is refused, and its retry comes due while the second is being set.
    port.refuseSets = 1;
    const first = radio.tune(7_074_000);
    await timers.advance(60);
    const second = radio.tune(21_074_000);
    await timers.advance(1500);
    expect(await first).toEqual({ ok: false, why: 'busy' });
    expect(await second).toMatchObject({ ok: true });
    expect(port.sent('FA007074000;')).toHaveLength(1);
    expect(sim.frequency).toBe(21_074_000);
  });

  it('drops a retry still waiting in the queue when a later dial replaces it', async () => {
    const { timers, sim, port, radio } = await started();
    // Refused after 15 ms: the retry comes due 100 ms later, and waits for the drain's end.
    port.refuseSets = 1;
    const first = radio.tune(7_074_000);
    await timers.advance(200);
    const second = radio.tune(21_074_000);
    await timers.advance(1500);
    expect(await first).toEqual({ ok: false, why: 'busy' });
    expect(await second).toMatchObject({ ok: true });
    expect(port.sent('FA007074000;')).toHaveLength(1);
    expect(sim.frequency).toBe(21_074_000);
  });

  it('waits for its own read after a set, whatever the radio reports by itself before it', async () => {
    const { timers, sim, port, radio } = await started();
    sim.set_auto_info(true);
    const from = port.written.length;
    const done = radio.request({ type: 'set_frequency', hz: 7_074_000 });
    await timers.advance(5);
    // The operator turned the dial a moment before the set.
    port.send(bytes('FA014075000;'));
    await timers.advance(200);
    expect(await done).toEqual({ ok: true, event: { type: 'frequency', hz: 7_074_000, transceive: false } });
    expect(port.texts.slice(from, from + 2)).toEqual(['FA007074000;', 'FA;']);
  });

  it('asks for transmit or receive again before the filter, and leaves it alone unless the radio receives', async () => {
    for (const answer of ['TX2;', '']) {
      const { timers, sim, port, radio } = await started();
      const done = radio.tune(7_074_000);
      // The dial's last set has gone out, with its read to come.
      while (port.sets.length < 3) await timers.advance(1);
      if (answer) sim.press_ptt(true);
      else port.next.set('TX;', ['']);
      await timers.advance(200);
      expect(await done).toMatchObject({ ok: true });
      await timers.advance(2 * REPLY_MS);
      expect([answer, port.sets]).toEqual([answer, ['FA007074000;', 'MD0C;', 'FA007074000;']]);
      expect(sim.sets_while_transmitting).toBe(0);
    }
  });

  it('sets a later dial at once, with no reads for the one it replaced', async () => {
    const { timers, port, radio } = await started();
    const first = radio.tune(7_074_000);
    await timers.advance(20);
    expect(port.sets).toEqual(['FA007074000;']);
    const from = port.written.length;
    const second = radio.tune(21_074_000);
    await timers.advance(1500);
    expect(await first).toEqual({ ok: false, why: 'busy' });
    expect(await second).toMatchObject({ ok: true });
    const next = port.texts.slice(from);
    expect(next.slice(0, next.indexOf('FA021074000;'))).toEqual(['FA;', 'TX;']);
  });

  it('stops setting the dial once the radio reports that it transmits', async () => {
    const { timers, sim, port, radio } = await started();
    sim.set_auto_info(true);
    const done = radio.tune(7_074_000);
    await timers.advance(20);
    expect(port.sets).toEqual(['FA007074000;']);
    // The operator presses the microphone's PTT.
    port.send(sim.press_ptt(true));
    await timers.advance(1500);
    expect(await done).toEqual({ ok: false, why: 'busy' });
    expect(port.sets).toEqual(['FA007074000;']);
    expect(sim.sets_while_transmitting).toBe(0);
  });

  it('sends nothing for a band the FT-891 does not have: 2m', async () => {
    const { timers, port, radio } = await started('ft891');
    const done = radio.tune(144_174_000);
    await timers.advance(400);
    expect(await done).toEqual({ ok: false, why: 'invalid' });
    expect(port.sets).toEqual([]);
  });

  it('waits up to 1 s for a band change to answer', async () => {
    const { timers, port, radio } = await started();
    port.delayMs = YAESU_BAND_CHANGE_MS - 100;
    const done = radio.request({ type: 'set_frequency', hz: 7_074_000 });
    await timers.advance(YAESU_BAND_CHANGE_MS);
    expect(await done).toMatchObject({ ok: true });
  });

  it('refuses the dial, mode and filter while RR73 keys the radio or it transmits by itself', async () => {
    const { timers, sim, port, radio } = await started();
    const k = radio.key(15_000);
    await timers.advance(100);
    for (const r of [
      { type: 'set_frequency', hz: 7_074_000 },
      { type: 'set_mode', mode: 'data-usb' },
      { type: 'set_width', code: 17 },
      { type: 'set_narrow', on: false },
    ] as const)
      expect(await radio.request(r)).toEqual({ ok: false, why: 'busy' });
    k.release();
    await timers.advance(200);
    sim.press_ptt(true);
    const tuned = radio.tune(7_074_000);
    await timers.advance(100);
    expect(await tuned).toEqual({ ok: false, why: 'busy' });
    expect(port.sent('FA0')).toEqual([]);
    expect(sim.sets_while_transmitting).toBe(0);
  });
});

describe('keying a Yaesu', () => {
  it('keys with TX1, confirmed by TX, beside a request in flight, reads only TX while keyed, and ends with TX0', async () => {
    for (const model of ['ft991a', 'ft891'] as const) {
      const { timers, sim, port, radio } = await started(model);
      port.delayMs = 40;
      const read = radio.request({ type: 'read_frequency' });
      await timers.advance(5);
      const k = radio.key(15_000);
      await timers.advance(1);
      expect(port.texts.at(-1)).toBe('TX1;');
      await timers.advance(100);
      expect(port.texts.at(-1)).toBe('TX;');
      expect(await k.result).toBe('ok');
      expect(await read).toMatchObject({ ok: true });
      expect(sim.transmit).toBe(true);
      const from = port.written.length;
      await timers.advance(5 * POLL_MS);
      expect(port.texts.slice(from)).toEqual(['TX;', 'TX;', 'TX;', 'TX;', 'TX;']);
      k.release();
      await timers.advance(200);
      expect(port.ptt).toEqual(['TX1', 'TX0']);
      expect(sim.transmit).toBe(false);
      expect(await radio.unkeyed()).toBe(true);
    }
  });

  it('sends PTT at once beside a dial set in flight, whose waiting read goes ahead of it', async () => {
    const { timers, sim, port, radio } = await started();
    const dial = radio.request({ type: 'set_frequency', hz: 7_074_000 });
    await timers.advance(10);
    const from = port.written.length;
    const k = radio.key(15_000);
    await timers.advance(0);
    expect(port.texts.slice(from)).toEqual(['FA;', 'TX1;']);
    k.release();
    await timers.advance(0);
    expect(port.texts.slice(from)).toEqual(['FA;', 'TX1;', 'TX;', 'TX0;']);
    await timers.advance(200);
    expect(await dial).toMatchObject({ ok: true });
    expect(await radio.unkeyed()).toBe(true);
    expect(sim.transmit).toBe(false);
    // Each read once: none goes out again when its own time comes.
    expect(port.texts.slice(from, from + 5)).toEqual(['FA;', 'TX1;', 'TX;', 'TX0;', 'TX;']);
  });

  it('reads TX again, 50 ms apart, while the radio still says receive after TX1', async () => {
    const { timers, port, radio } = await started();
    port.slowKey = 2;
    const t0 = timers.t;
    const k = radio.key(15_000);
    await timers.advance(PTT_TIMEOUT_MS - 100);
    expect(await k.result).toBe('ok');
    const reads = port.written.filter((w) => w.text === 'TX;' && w.at >= t0);
    expect(reads).toHaveLength(3);
    for (const i of [1, 2]) expect(reads[i].at - reads[i - 1].at).toBeGreaterThanOrEqual(PTT_READ_MS);
    expect(port.ptt).toEqual(['TX1']);
    k.release();
  });

  it('a radio that stays in receive refuses PTT on within 400 ms, however long its answers take, and TX0 goes out at once and is confirmed', async () => {
    for (const delayMs of [5, 10, 15, 20, 25, 30]) {
      const { timers, port, radio } = await started();
      port.delayMs = delayMs;
      port.ignoreOn = true;
      const t0 = timers.t;
      const k = radio.key(15_000);
      await timers.advance(PTT_TIMEOUT_MS + 1000);
      expect([delayMs, await k.result]).toEqual([delayMs, 'ng']);
      expect(k.held).toBe(false);
      expect(port.ptt[0]).toBe('TX1');
      expect(port.ptt.slice(1).every((p) => p === 'TX0')).toBe(true);
      expect(port.sent('TX0;')[0].at - t0).toBeLessThanOrEqual(PTT_TIMEOUT_MS);
      expect(await radio.unkeyed()).toBe(true);
    }
  });

  it('sends TX0 again 100 ms apart, 4 times, while the radio keeps transmitting, says so, and every 1 s until TX reads 0', async () => {
    const { timers, sim, port, radio } = await started();
    const k = radio.key(15_000);
    await timers.advance(100);
    port.ignoreOff = true;
    const unkeyed = radio.unkeyed();
    k.release();
    await timers.advance(UNKEY_TRIES * UNKEY_ACK_MS + REPLY_MS + OFF_CONFIRM_MS);
    expect(port.sent('TX0;').length).toBeGreaterThanOrEqual(UNKEY_TRIES);
    expect(await unkeyed).toBe(false);
    expect(radio.state.unkeyFailed).toBe(true);
    expect(await radio.tune(7_074_000)).toEqual({ ok: false, why: 'busy' });
    port.ignoreOff = false;
    await timers.advance(3 * POLL_MS);
    expect(sim.transmit).toBe(false);
    expect(radio.state.unkeyFailed).toBe(false);
    expect(sim.sets_while_transmitting).toBe(0);
  });

  it('takes no answer to a read sent before TX0 as confirming it', async () => {
    const { timers, sim, port, radio } = await started();
    port.slowKey = 1;
    radio.key(15_000);
    // TX1's own read has gone out, and says receive: the radio is still switching over. Halt, and
    // the radio misses TX0.
    await timers.advance(35);
    expect(port.texts.at(-1)).toBe('TX;');
    port.ignoreOff = true;
    radio.unkeyAll();
    let confirmed: boolean | null = null;
    void radio.unkeyed().then((v) => (confirmed = v));
    await timers.advance(20);
    expect(sim.transmit).toBe(true);
    expect([radio.holdsPtt, confirmed]).toEqual([true, null]);
    port.ignoreOff = false;
    await timers.advance(3 * POLL_MS);
    expect(sim.transmit).toBe(false);
    expect(radio.holdsPtt).toBe(false);
  });

  it('nor to TX1’s own read, which a Halt just after PTT on sends ahead of TX0', async () => {
    const { timers, sim, port, radio } = await started();
    port.slowKey = 1;
    port.ignoreOff = true;
    radio.key(15_000);
    await timers.advance(10);
    expect(port.texts.at(-1)).toBe('TX1;');
    const from = port.written.length;
    radio.unkeyAll();
    await timers.advance(20);
    expect(port.texts.slice(from)).toEqual(['TX;', 'TX0;']);
    expect([sim.transmit, radio.holdsPtt]).toEqual([true, true]);
    await timers.advance(UNKEY_TRIES * UNKEY_ACK_MS + REPLY_MS + OFF_CONFIRM_MS);
    expect([sim.transmit, radio.holdsPtt, radio.state.unkeyFailed]).toEqual([true, true, true]);
  });

  it('refuses PTT on within 400 ms of a ?;, whatever the radio’s CAT TOT, and sends TX0 then', async () => {
    for (const model of MODELS) {
      for (const [code, deafMs] of CAT_TOT_MS.entries()) {
        const { timers, port, radio } = await started(model, code);
        port.deafMs = deafMs;
        port.next.set('TX1;', ['?;']);
        const t0 = timers.t;
        const k = radio.key(15_000);
        let answer: string | null = null;
        void k.result.then((r) => (answer = r));
        await timers.advance(PTT_TIMEOUT_MS);
        expect([model, deafMs, answer, k.held]).toEqual([model, deafMs, 'ng', false]);
        expect([model, deafMs, port.sent('TX0;')[0]?.at - t0 <= PTT_TIMEOUT_MS]).toEqual([model, deafMs, true]);
      }
    }
  });

  it('gives up a PTT on that CAT TOT holds back for 400 ms, and never sends it late', async () => {
    for (const [model, code] of MODELS.flatMap((m) => [[m, 2] as const, [m, 3] as const])) {
      const { timers, port, radio } = await started(model, code);
      port.deafMs = CAT_TOT_MS[code];
      port.refuseSets = 1;
      void radio.request({ type: 'set_narrow', on: false });
      await timers.advance(20);
      const k = radio.key(15_000);
      let answer: string | null = null;
      void k.result.then((r) => (answer = r));
      await timers.advance(PTT_TIMEOUT_MS);
      expect([model, code, answer, k.held]).toEqual([model, code, 'timeout', false]);
      await timers.advance(CAT_TOT_MS[code] + 2000);
      expect(port.sent('TX1;')).toEqual([]);
      expect(radio.holdsPtt).toBe(false);
    }
  });

  it('sends TX0 again as soon as the radio listens after its CAT TOT, with no alarm', async () => {
    for (const model of MODELS) {
      const { timers, sim, port, radio } = await started(model, 2);
      const k = radio.key(15_000);
      await timers.advance(200);
      expect(await k.result).toBe('ok');
      port.deafMs = 1000;
      // Interference garbles a read while the radio transmits, and the transmission ends just after.
      port.next.set('TX;', ['?;']);
      const reads = port.sent('TX;').length;
      while (port.sent('TX;').length === reads) await timers.advance(10);
      const refused = port.sent('TX;').at(-1)!.at;
      await timers.advance(50);
      expect(sim.transmit).toBe(true);
      const alarms: boolean[] = [];
      radio.onChange((s) => alarms.push(s.unkeyFailed));
      k.release();
      await timers.advance(refused + 1000 + UNKEY_ACK_MS - timers.t);
      expect(sim.transmit).toBe(false);
      await timers.advance(1000);
      expect(radio.holdsPtt).toBe(false);
      expect(alarms).not.toContain(true);
    }
  });

  it('while keyed, a radio that says receive is a fault with TX0', async () => {
    const { timers, port, radio } = await started();
    const faults: string[] = [];
    radio.onFault((f) => faults.push(f));
    radio.key(15_000);
    await timers.advance(200);
    // TX TOT or a protection circuit ended the transmission.
    port.replace.set('TX;', 'TX0;');
    await timers.advance(POLL_MS + 100);
    expect(faults).toEqual(['receive']);
    expect(port.ptt).toEqual(['TX1', 'TX0']);
  });

  it('releases PTT by itself after maxMs', async () => {
    const { timers, sim, port, radio } = await started();
    const k = radio.key(2000);
    await timers.advance(2100);
    expect(k.held).toBe(false);
    expect(port.ptt).toEqual(['TX1', 'TX0']);
    expect(sim.transmit).toBe(false);
  });

  it('sees VOX or the radio’s own PTT as transmitting, reads only TX then, and sends no PTT', async () => {
    const { timers, sim, port, radio } = await started();
    sim.press_ptt(true);
    // IF carries no transmit flag: TX is read every 5 s.
    await timers.advance(5 * POLL_MS);
    expect(radio.state.transmitting).toBe(true);
    const from = port.written.length;
    await timers.advance(3 * POLL_MS);
    expect(new Set(port.texts.slice(from))).toEqual(new Set(['TX;']));
    sim.press_ptt(false);
    await timers.advance(2 * POLL_MS);
    expect(radio.state.transmitting).toBe(false);
    expect(port.ptt).toEqual([]);
  });

  it('ends with lost when the port goes while keyed; the next connection asks ID;, then sends TX0 as the radio still transmits', async () => {
    const { timers, sim, port, radio } = await started();
    const k = radio.key(15_000);
    await timers.advance(100);
    port.end('lost');
    expect(radio.state.status).toBe('lost');
    expect(radio.endedKeyed).toBe(true);
    expect(k.held).toBe(false);
    expect(sim.transmit).toBe(true);
    const port2 = new YaesuPort(sim, timers);
    const radio2 = new CatRadio({ codec: yaesuCodec(wasm, 'ft991a'), traits: FT991A, transport: port2, timers });
    const who = radio2.identify();
    await timers.advance(50);
    expect(await who).toBe('yes');
    radio2.start({ recover: true });
    await timers.advance(600);
    expect(port2.texts.slice(0, 2)).toEqual(['ID;', 'TX;']);
    expect(port2.ptt).toEqual(['TX0']);
    expect(sim.transmit).toBe(false);
  });
});
