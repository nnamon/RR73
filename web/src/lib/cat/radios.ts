/**
 * What differs between the radios rig control knows (docs/design/cat.md), for the one link that
 * drives them all (lib/cat/radio.ts): the requests that set the data mode, the reads of the mode,
 * the settings read on connecting, the answers that take longer, and how PTT on is confirmed. The
 * protocol itself is the codec's (lib/cat/protocol.ts).
 */

import type { CatEvent, CatRequest, MenuItemId, SettingId } from './protocol';
import type { RadioState } from './radio';
import { IC705_BAUDS, KX2_BAUDS, YAESU_BAUDS } from './serial';

export type CatRadioId = 'ic705' | 'kx2' | YaesuId;

/** The Yaesus, by the name their codec takes (crates/rr73-wasm/src/cat_yaesu.rs). */
export type YaesuId = 'ft991a' | 'ft891';

/** One setting read on connecting, and again every 5 s until the radio answers or refuses it. */
export interface SettingRead {
  id: SettingId;
  request: CatRequest;
  /** The setting's value in the answer, or null for an answer without one. */
  value(e: CatEvent): number | null;
  /** Read only once this holds: the KX2's menu numbers hold only on a KX2. */
  when?(s: RadioState): boolean;
  /** Read first, and the setting only when it says yes: the KX2's menu must not be in use. Not a refusal when it says no. */
  guard?: { request: CatRequest; ok(e: CatEvent): boolean };
  /** The value the setting takes when the radio refuses the read (NOT_READ), so the screen can say so; without it a refused setting stays unread. */
  refused?: number;
  /** Read again every 5 s with the mode, whose meaning depends on it: an FT-891's DATA BFO. */
  again?: boolean;
  /** After the read, whatever its answer: `check` must say `ok`, or `fix` goes out. The KX2's menu read must leave the menu. */
  after?: { check: CatRequest; ok(e: CatEvent): boolean; fix: CatRequest };
}

/** The value of a setting whose read the radio refused. No setting read has it: the offsets that go below 0 are in steps of 10 Hz. */
export const NOT_READ = -1;

export interface RadioTraits {
  id: CatRadioId;
  /** The radio's name on screen: "IC-705", "KX2", "FT-991A". */
  name: string;
  /** The data mode RR73 sets, as the radio's screen names it: "USB-D", "DATA A", "DATA-USB". */
  dataModeName: string;
  /** The audio device to choose as the Tx output, as Rig control and Radio and audio name it. */
  audioDevice: string;
  /** The baud rates Rig control offers. */
  bauds: readonly number[];
  /**
   * Asked before anything else, and nothing else goes out until the radio answers it: a Yaesu's
   * `ID;`. Its `TX;` reads transmit or receive, and keys other makers' radios.
   */
  identify?: CatRequest;
  /** After the frequency, the requests that set the data mode: USB-D, DATA A, or DATA-USB. */
  dataMode: readonly CatRequest[];
  /** The data mode may move the dial, so the frequency is set again after it. */
  dialAgain?: boolean;
  /**
   * After the data mode, the requests that open the receive filter to 3 kHz, where the mode does not
   * bring a filter with it. The dial and mode stand when the radio refuses one.
   */
  filter?: readonly CatRequest[];
  /** The reads of the mode, on connecting and every 5 s after the frequency. */
  modeReads: readonly CatRequest[];
  /** Read after the mode, and only when it reads DATA or DATA-REV: the KX2's data sub-mode (Programmer's Reference p. 11). */
  subRead?: CatRequest;
  settings: readonly SettingRead[];
  /** Requests whose answer takes longer than the link's REPLY_MS, ms. */
  slow: Partial<Record<CatRequest['type'], number>>;
  /**
   * How long after a set of this many bytes the read that checks it goes out, ms. A `?;` that comes
   * meanwhile refuses the set. Without it the two go out in one write, and the read decides.
   */
  checkAfterMs?(bytes: number): number;
  /** A dial, mode or filter set refused or unanswered goes out once more, this long after, ms. */
  retryMs?: number;
  /** How long the radio takes no commands after `?;`, ms, when that may exceed the link's DRAIN_MS. */
  deafMs?(s: RadioState): number;
  /** Requests after whose answer the link drains: answers the radio sends by itself may follow. */
  drainAfter?: readonly CatRequest['type'][];
  /**
   * From PTT on until a read confirms PTT off, only reads of transmit or receive go out, besides
   * PTT itself: Elecraft's Programmer's Reference advises against polling during transmit (p. 3),
   * and Yaesu's books do not say what a radio answers then.
   */
  quietWhileKeyed?: boolean;
  /** How long the radio has to confirm PTT on, ms; PTT_TIMEOUT_MS without. */
  pttTimeoutMs?: number;
  /**
   * PTT on is confirmed by the read that follows it, and a read that says receive is read again
   * until PTT_TIMEOUT_MS: the KX2's TX has no answer of its own (Programmer's Reference p. 28), nor
   * has a Yaesu's (CAT books p. 2).
   */
  readsPtt: boolean;
}

const setting = (e: CatEvent) => (e.type === 'setting' ? e.value : null);

/** The IC-705 over CI-V (docs/design/cat.md, Commands). */
export const IC705: RadioTraits = {
  id: 'ic705',
  name: 'IC-705',
  dataModeName: 'USB-D',
  audioDevice: 'the IC-705’s USB audio',
  bauds: IC705_BAUDS,
  dataMode: [
    { type: 'set_mode', mode: 'usb', filter: 1 },
    { type: 'set_data_mode', on: true, filter: 1 },
  ],
  // Split and duplex (`0F`, p. 3), RIT, ΔTX and their offset (`21`, p. 15): each moves the RF away
  // from the dial RR73 logs, or the receive frequency away from the dial it transmits on.
  modeReads: [{ type: 'read_mode' }, { type: 'read_data_mode' }, { type: 'read_split' }, { type: 'read_rit' }, { type: 'read_xit' }, { type: 'read_rit_offset' }],
  settings: (['usb_send', 'data_mod', 'time_out_timer'] as const).map((item) => ({ id: item, request: { type: 'read_setting', item }, value: setting })),
  slow: {},
  readsPtt: false,
};

/** The KX2's answer to OM that names it (Programmer's Reference p. 21). */
export const KX2_PRODUCT = 1;
/** The KX3's (p. 21). MP gives MIC BTN's bits on the KX3 and the KX2 (p. 20). */
export const KX3_PRODUCT = 2;

/**
 * A band change takes about 0.5 s, and the KX2 handles no command until it is done (Programmer's
 * Reference p. 11, p. 3); at 4800 baud the answers it sends by itself after it (p. 11, note 7) take
 * about 0.2 s more. The read-back of a frequency set waits this long, ms. Unverified on a device.
 */
export const KX2_BAND_CHANGE_MS = 2000;

/** The Elecraft KX2 over its ACC jack, through a Digirig (docs/design/cat.md, Elecraft KX2). */
export const KX2: RadioTraits = {
  id: 'kx2',
  name: 'KX2',
  dataModeName: 'DATA A',
  audioDevice: 'the Digirig’s sound card',
  bauds: KX2_BAUDS,
  // The frequency first, then the mode, so the mode applies on the new band (p. 5, note 2).
  // MD6 again after DT0: DATA's normal or reverse sideband is held per pair of sub-modes (p. 16,
  // note 2), so DT0 may bring DATA A on the reverse sideband, and MD6 then sets DATA A's pair to
  // normal (Owner's Manual p. 43).
  dataMode: [
    { type: 'set_mode', mode: 'data' },
    { type: 'set_data_sub_mode', sub: 'data_a' },
    { type: 'set_mode', mode: 'data' },
  ],
  // VX is VOX in the present mode; IF carries split and XIT (p. 14); BW the receive filter (p. 8).
  modeReads: [{ type: 'read_mode' }, { type: 'read_vox' }, { type: 'read_info' }, { type: 'read_bandwidth' }],
  // DT is valid only in DATA (p. 11).
  subRead: { type: 'read_data_sub_mode' },
  settings: [
    { id: 'product', request: { type: 'read_options' }, value: (e) => (e.type === 'options' ? (e.product ?? 0) : null) },
    // K21 and K23, left by another program, make MD report DATA as LSB or USB (p. 4; p. 16, note 2).
    { id: 'k2', request: { type: 'read_k2_mode' }, value: (e) => (e.type === 'k2_mode' ? e.mode : null) },
    { id: 'auto_info', request: { type: 'read_auto_info' }, value: (e) => (e.type === 'auto_info' ? e.mode : null) },
    {
      id: 'mic_btn',
      request: { type: 'read_setting', item: 'mic_btn' },
      value: (e) => (e.type === 'menu_value' ? e.value : null),
      // MP gives MIC BTN's bits on the KX3 and the KX2 (p. 20); the K3 cannot read it with MP.
      when: (s) => s.settings.product === KX2_PRODUCT || s.settings.product === KX3_PRODUCT,
      // Reading a menu setting opens its entry on the radio and leaves the menu after (p. 17). Not
      // while the operator has a menu entry open, and the menu must be left after.
      guard: { request: { type: 'read_menu_entry' }, ok: (e) => e.type === 'menu_entry' && e.entry === 255 },
      refused: NOT_READ,
      after: { check: { type: 'read_menu_entry' }, ok: (e) => e.type === 'menu_entry' && e.entry === 255, fix: { type: 'leave_menu' } },
    },
  ],
  slow: { set_frequency: KX2_BAND_CHANGE_MS },
  drainAfter: ['set_frequency'],
  quietWhileKeyed: true,
  // TQ is read again until 300 ms after TX: Unverified on a device.
  pttTimeoutMs: 300,
  readsPtt: true,
};

/**
 * The Yaesus' read of a set goes out this long after the set's last character, ms, so the radio has
 * taken the set. Yaesu's books give no times. Unverified on a device.
 */
export const YAESU_CHECK_GAP_MS = 20;
/** One character at 4800 baud, the slowest CAT RATE, ms: 1 start, 8 data and 2 stop bits. */
const YAESU_CHAR_MS = 11_000 / 4800;

/** Before a set the radio refused or did not answer goes out once more, ms: it may have been changing band. */
export const YAESU_RETRY_MS = 100;

/**
 * CAT TOT's values, ms (991A OM p. 131, 891 AM p. 78). After `?;` the radio may take no command for
 * that long. Unverified on a device.
 */
export const CAT_TOT_MS = [10, 100, 1000, 3000];

/** The numbers `ID;` answers (CAT books p. 10). */
export const YAESU_ID: Record<YaesuId, number> = { ft991a: 670, ft891: 650 };

/** The Yaesu RR73 offers that answers `ID;` with this number; null for any other. */
export function yaesuOfId(id: number | undefined): YaesuId | null {
  return (['ft991a', 'ft891'] as const).find((k) => YAESU_ID[k] === id) ?? null;
}

/** SH's code for 3000 Hz in RTTY and DATA, the widest (991A CAT p. 16, 891 CAT p. 17). */
export const YAESU_WIDE = 17;

/**
 * How long the read-back of a frequency set may take, ms: a set may change band, and Yaesu's books
 * give no times. Unverified on a device.
 */
export const YAESU_BAND_CHANGE_MS = 1000;

/** What DATA mode does with the dial and the filter: DATA MODE, then OTHERS' offsets. */
const DATA_ITEMS = ['data_in', 'data_scheme', 'other_disp', 'other_shift'] as const;

/**
 * A Yaesu over its Enhanced COM port (docs/design/cat.md, Yaesu FT-991A and FT-891). The two differ
 * in their menu items, in the split command and in the filter width's format, which the codec holds.
 */
function yaesu(id: YaesuId, name: string, audioDevice: string, items: readonly MenuItemId[]): RadioTraits {
  return {
    id,
    name,
    dataModeName: 'DATA-USB',
    audioDevice,
    bauds: YAESU_BAUDS,
    identify: { type: 'read_id' },
    dataMode: [{ type: 'set_mode', mode: 'data-usb' }],
    // Out of CW the dial moves by the pitch: CW FREQ DISPLAY as delivered (991A OM p. 133, 891 AM p. 84).
    dialAgain: true,
    // DATA starts at 500 Hz (991A OM p. 52, 891 AM p. 30). NARROW off first: its table ends at 500 Hz.
    filter: [
      { type: 'set_narrow', on: false },
      { type: 'set_width', code: YAESU_WIDE },
    ],
    // IF carries the clarifier and whether the radio is on a memory channel (p. 10).
    modeReads: [{ type: 'read_mode' }, { type: 'read_info' }, { type: 'read_split' }, { type: 'read_narrow' }, { type: 'read_width' }, { type: 'read_vox' }],
    // The answer to `identify` gives the model. Another one numbers its menu items its own way.
    settings: items.map((item) => ({
      id: item,
      request: { type: 'read_setting', item },
      value: setting,
      when: (s) => s.settings.product === YAESU_ID[id],
      refused: NOT_READ,
      again: item === 'data_bfo',
    })),
    slow: { set_frequency: YAESU_BAND_CHANGE_MS },
    checkAfterMs: (bytes) => Math.ceil(YAESU_CHECK_GAP_MS + bytes * YAESU_CHAR_MS),
    retryMs: YAESU_RETRY_MS,
    deafMs: (s) => CAT_TOT_MS[s.settings.cat_tot ?? 0] ?? 0,
    quietWhileKeyed: true,
    readsPtt: true,
  };
}

/** The FT-991A, whose USB cable carries CAT and audio. */
export const FT991A = yaesu('ft991a', 'FT-991A', 'the FT-991A’s USB audio', ['cat_tot', 'data_port', ...DATA_ITEMS, 'time_out_timer', 'vox_select']);

/**
 * The FT-891, whose USB cable carries CAT only (USB driver manual p. 1): audio goes through an
 * interface on its RTTY/DATA jack. Its IF says the clarifier is on, and CLAR SELECT what it moves.
 */
export const FT891 = yaesu('ft891', 'FT-891', 'the audio interface on the FT-891’s RTTY/DATA jack', ['cat_tot', 'data_bfo', ...DATA_ITEMS, 'time_out_timer', 'vox_select', 'clar_select']);

export const RADIOS: Record<CatRadioId, RadioTraits> = { ic705: IC705, kx2: KX2, ft991a: FT991A, ft891: FT891 };

/** The radio when it is a Yaesu, else null. */
export function yaesuId(id: CatRadioId): YaesuId | null {
  return id === 'ft991a' || id === 'ft891' ? id : null;
}
