/**
 * What Rig control shows for a Yaesu (docs/design/cat.md, Yaesu FT-991A and FT-891): the settings
 * read from the radio with whether each suits RR73, what to change and where, and what to do when
 * its port does not open or the radio does not answer. Menu names and numbers are the radios' own
 * (FT-991A Operating Manual pp. 125 to 127, FT-891 Advance Manual pp. 70 to 72).
 */

import type { CatMode, SettingId } from './protocol';
import { NOT_READ, RADIOS, YAESU_ID, type YaesuId } from './radios';

/** One radio setting in Rig control. `bad`: Tx is wrong or cannot work until it changes. */
export interface SettingRow {
  title: string;
  value: string;
  /** Whether the value suits RR73; null while unknown. */
  ok: boolean | null;
  bad?: boolean;
}

/** What to change on the radio; `bad` as for a row. */
export interface Advice {
  text: string;
  bad: boolean;
}

/** The radio as last read, and how RR73 keys it. */
export interface YaesuRead {
  menu: Partial<Record<SettingId, number>>;
  mode: CatMode | null;
  /** Key the radio with CAT is on. */
  keyPtt: boolean;
}

/** RR73's FT8 and FT4 audio runs from 200 to 2800 Hz. Of DATA's widths only 3000 Hz takes most of it. */
export const FILTER_MIN_HZ = 2700;

/**
 * OTHER SHIFT, "the carrier point in DATA mode", at the middle of that audio, Hz: the filter is
 * centred on it with DATA MODE at OTHERS. OTHER DISP, "the displayed frequency offset", has to equal
 * it, or the radio is off its dial by the difference. Unverified on a device.
 */
const SHIFT_HZ = 1500;
/** How far from SHIFT_HZ a 3000 Hz filter's centre still leaves most of the audio, Hz. */
const SHIFT_SLACK_HZ = 200;

/** Widths by SH's code (991A CAT p. 16, 891 CAT p. 17), Hz. Codes 10 to 17 are the same in CW, RTTY and DATA. */
const WIDE_10_TO_17 = [500, 800, 1200, 1400, 1700, 2000, 2400, 3000];
const SSB_WIDE_9_TO_21 = [1800, 1950, 2100, 2200, 2300, 2400, 2500, 2600, 2700, 2800, 2900, 3000, 3200];
const SSB_NARROW = [200, 400, 600, 850, 1100, 1350, 1500, 1650, 1800];

/** The receive filter's width, Hz: by the mode, narrow, and SH's code, whose 0 is the mode's default. Null in AM and FM, and for a code the mode does not have. */
export function filterHz(mode: CatMode | null, narrow: boolean, code: number): number | null {
  switch (mode) {
    case 'lsb':
    case 'usb':
      if (code === 0) return narrow ? 1500 : 2400;
      return (narrow ? SSB_NARROW[code - 1] : SSB_WIDE_9_TO_21[code - 9]) ?? null;
    case 'cw-u':
    case 'cw-l':
    case 'rtty-lsb':
    case 'rtty-usb':
    case 'data-lsb':
    case 'data-usb': {
      const cw = mode.startsWith('cw');
      if (!narrow) return code === 0 ? (cw ? 2400 : 500) : (WIDE_10_TO_17[code - 10] ?? null);
      if (code === 0) return cw ? 500 : 300;
      return code <= 10 ? code * 50 : null;
    }
    default:
      return null;
  }
}

/** The receive filter as last read, Hz; null before it is read, in AM and FM. */
export function readFilterHz(r: Pick<YaesuRead, 'menu' | 'mode'>): number | null {
  const { narrow, width } = r.menu;
  return narrow === undefined || width === undefined ? null : filterHz(r.mode, narrow === 1, width);
}

/** Menu items by their number and name on each radio's screen. RR73 reads all but the 2 for PTT. */
const ITEMS: Record<YaesuId, Partial<Record<SettingId | 'data_ptt' | 'ssb_ptt', string>>> = {
  ft991a: {
    data_scheme: '062 DATA MODE',
    other_disp: '064 OTHER DISP',
    other_shift: '065 OTHER SHIFT',
    data_in: '070 DATA IN SELECT',
    data_ptt: '071 DATA PTT SELECT',
    data_port: '072 DATA PORT SELECT',
    ssb_ptt: '108 SSB PTT SELECT',
    time_out_timer: '036 TX TOT',
    vox_select: '142 VOX SELECT',
  },
  ft891: {
    data_scheme: '08-01 DATA MODE',
    other_disp: '08-03 OTHER DISP',
    other_shift: '08-04 OTHER SHIFT',
    data_in: '08-09 DATA IN SELECT',
    data_ptt: '08-10 DATA PTT SELECT',
    data_bfo: '08-12 DATA BFO',
    ssb_ptt: '11-08 SSB PTT SELECT',
    time_out_timer: '05-14 TX TOT',
    vox_select: '16-16 VOX SELECT',
  },
};

/** CAT RATE's number and name, which Baud rate must match. */
export const CAT_RATE: Record<YaesuId, string> = { ft991a: '031 CAT RATE', ft891: '05-06 CAT RATE' };

/** The model's number as the radio answers it: "0570". */
const modelNumber = (id: number) => String(id).padStart(4, '0');

/**
 * What the clarifier moves: the receiver, the transmitter or both. The FT-991A's IF says so (CAT
 * p. 10). The FT-891's says on or off, and CLAR SELECT which: RX, its default, TX or TRX (891 AM
 * p. 80).
 */
function clarifier(id: YaesuId, m: YaesuRead['menu']): { rx: boolean; tx: boolean } {
  if (id === 'ft991a') return { rx: m.rit === 1, tx: m.xit === 1 };
  const on = m.rit === 1;
  const select = m.clar_select ?? 0;
  return { rx: on && select !== 1, tx: on && select > 0 };
}

/** What OTHER DISP and OTHER SHIFT do to the dial and the filter; null until both are read, and with DATA MODE at PSK, which leaves them out. */
function otherOffsets(m: YaesuRead['menu']): { dispHz: number; shiftHz: number; offDial: boolean; offCentre: boolean } | null {
  const { data_scheme: scheme, other_disp: dispHz, other_shift: shiftHz } = m;
  if (scheme !== 1 || dispHz === undefined || dispHz === NOT_READ || shiftHz === undefined || shiftHz === NOT_READ) return null;
  return { dispHz, shiftHz, offDial: dispHz !== shiftHz, offCentre: Math.abs(shiftHz - SHIFT_HZ) > SHIFT_SLACK_HZ };
}

const plainHz = (hz: number) => `${hz < 0 ? '−' : ''}${Math.abs(hz)} Hz`;
const signedHz = (hz: number) => `${hz > 0 ? '+' : ''}${plainHz(hz)}`;
const offsetText = (hz: number) => `${Math.abs(hz)} Hz ${hz > 0 ? 'above' : 'below'}`;

/** The settings read from the radio, each with whether it suits RR73. */
export function settingRows(id: YaesuId, r: YaesuRead): SettingRow[] {
  const m = r.menu;
  const model = m.product;
  const sameModel = model === YAESU_ID[id];
  /** A menu item by its values; read only on the model chosen. */
  const item = (key: SettingId, title: string, values: (v: number) => string, ok: (v: number) => boolean, bad = false): SettingRow => {
    const v = m[key];
    if (v === undefined) return { title, value: model === undefined || sameModel ? 'Reading' : 'Not read', ok: null };
    if (v === NOT_READ) return { title, value: 'Not read', ok: null };
    return { title, value: values(v), ok: ok(v), bad: bad && !ok(v) };
  };
  const hz = readFilterHz(r);
  // AM and FM have one width each, whatever SH says.
  const fixed = r.mode !== null && filterHz(r.mode, false, 0) === null;
  const unread = r.mode === null || m.narrow === undefined || m.width === undefined;
  const clar = clarifier(id, m);
  const clarOn = clar.rx || clar.tx;
  const clarHz = m.offset_hz ?? 0;
  const clarText = clar.rx && clar.tx ? 'RX and TX' : clar.tx ? 'TX' : 'RX';
  // What keys the radio: CAT, or VOX with VOX SELECT at DATA. Null while that is unread.
  const select = m.vox_select ?? NOT_READ;
  const keyed = r.keyPtt || (m.vox === 1 && (select === NOT_READ ? null : select !== 0));
  const own: SettingRow[] =
    id === 'ft991a'
      ? // DATA is the RTTY/DATA jack, which suits an operator with an interface there: never an error.
        // The radio counts 0 DATA and 1 USB, the CAT book 1 and 2 (p. 8): 2 is taken for USB too.
        [item('data_port', 'DATA PORT SELECT', (v) => (v === 0 ? 'DATA' : 'USB'), (v) => v !== 0)]
      : [item('data_bfo', 'DATA BFO', (v) => (v === 0 ? 'USB' : 'LSB'), (v) => v === 0, true)];
  const other = otherOffsets(m);
  /** Of 2 offsets that differ, the one away from SHIFT_HZ is the one to change. */
  const offset = (key: 'other_disp' | 'other_shift', title: string) => {
    const wrong = (v: number) => other !== null && other.offDial && v !== SHIFT_HZ;
    return item(key, title, plainHz, (v) => !wrong(v) && Math.abs(v - SHIFT_HZ) <= SHIFT_SLACK_HZ, wrong(m[key] ?? SHIFT_HZ));
  };
  return [
    { title: 'Model', value: model === undefined ? 'Reading' : sameModel ? RADIOS[id].name : `ID ${modelNumber(model)}`, ok: model === undefined ? null : sameModel },
    ...own,
    item('data_in', 'DATA IN SELECT', (v) => (v === 1 ? 'REAR' : 'MIC'), (v) => v === 1, true),
    item('data_scheme', 'DATA MODE', (v) => (v === 1 ? 'OTHERS' : 'PSK'), (v) => v === 1),
    ...(m.data_scheme === 1 ? [offset('other_disp', 'OTHER DISP'), offset('other_shift', 'OTHER SHIFT')] : []),
    item('time_out_timer', 'TX TOT', (v) => (v === 0 ? 'OFF' : `${v} min`), (v) => v !== 0),
    { title: 'Filter', value: fixed ? 'Fixed' : unread ? 'Reading' : hz === null ? 'Not read' : `${hz} Hz`, ok: hz === null ? null : hz >= FILTER_MIN_HZ },
    { title: 'Split', value: m.split === undefined ? 'Reading' : m.split ? 'On' : 'Off', ok: m.split === undefined ? null : m.split === 0, bad: m.split === 1 },
    { title: 'Clarifier', value: m.rit === undefined ? 'Reading' : clarOn ? `${clarText}, ${signedHz(clarHz)}` : 'Off', ok: m.rit === undefined ? null : !clarOn, bad: clarOn && clarHz !== 0 },
    { title: 'VOX', value: m.vox === undefined ? 'Reading' : m.vox ? 'On' : 'Off', ok: m.vox === undefined ? null : keyed, bad: m.vox !== undefined && keyed === false },
  ];
}

/** What puts an FT-891's DATA mode on the upper sideband, which no band change does. */
export const DATA_BFO_FIX = `Set its menu ${ITEMS.ft891.data_bfo} to USB.`;

/** What to change on the radio, with its menu item. */
export function settingAdvice(id: YaesuId, r: YaesuRead): Advice[] {
  const m = r.menu;
  const name = RADIOS[id].name;
  const out: Advice[] = [];
  const say = (text: string, bad = false) => out.push({ text, bad });
  const model = m.product;
  if (model !== undefined && model !== YAESU_ID[id])
    say(`This radio answers with ID ${modelNumber(model)}, and RR73 reads the menu of the FT-991A and the FT-891 only. Check at the radio that DATA mode takes its audio from the computer, and that TX TOT is on.`);
  if (m.data_port === 0) say(`The ${name} takes transmit audio from its RTTY/DATA jack. For audio over the USB cable, set menu ${ITEMS[id].data_port} to USB.`);
  if (m.data_bfo === 1) say(`DATA mode is on the lower sideband, and FT8 uses the upper one. Set menu ${ITEMS[id].data_bfo} to USB.`, true);
  if (m.data_in === 0) say(`In DATA mode the ${name} transmits the microphone’s audio. Set menu ${ITEMS[id].data_in} to REAR.`, true);
  const offsets = `${ITEMS[id].other_disp} and ${ITEMS[id].other_shift}`;
  if (m.data_scheme === 0) say(`Set menu ${ITEMS[id].data_scheme} to OTHERS, and ${offsets} to ${SHIFT_HZ} Hz, so that the receive filter covers the 200 to 2800 Hz FT8 and FT4 use.`);
  const other = otherOffsets(m);
  if (other?.offDial) {
    const byHz = Math.abs(other.shiftHz - other.dispHz);
    say(`OTHER DISP is ${plainHz(other.dispHz)} and OTHER SHIFT ${plainHz(other.shiftHz)}, so the ${name} is ${byHz} Hz off the dial it shows, away from the frequency RR73 logs. Set menus ${offsets} to ${SHIFT_HZ} Hz.`, true);
  } else if (other?.offCentre) say(`The receive filter is centred on OTHER SHIFT, ${plainHz(other.shiftHz)}, and cuts part of the 200 to 2800 Hz FT8 and FT4 use. Set menus ${offsets} to ${SHIFT_HZ} Hz.`);
  if (m.time_out_timer === 0) say(`With TX TOT off, the radio puts no limit on a transmission. Set menu ${ITEMS[id].time_out_timer} to 5 min.`);
  const hz = readFilterHz(r);
  if (hz !== null && hz < FILTER_MIN_HZ) say(`The receive filter is ${hz} Hz wide, and FT8 and FT4 use 200 to 2800 Hz. Choose a band to set it to 3000 Hz.`);
  if (m.split === 1) {
    const turnOff = id === 'ft991a' ? 'Press SPLIT to turn it off.' : 'Press F for FUNCTION-1, then choose SPL to turn it off.';
    say(`Split is on: the ${name} transmits on VFO-B, away from the frequency RR73 logs. ${turnOff}`, true);
  }
  const clar = clarifier(id, m);
  const off = m.offset_hz ?? 0;
  if ((clar.rx || clar.tx) && !off) say('The clarifier is on with a 0 Hz offset. Press CLAR to turn it off before the offset moves the frequency.');
  else if (clar.rx && clar.tx) say(`The clarifier is on: the ${name} receives and transmits ${offsetText(off)} the dial, away from the frequency RR73 logs. Press CLAR to turn it off.`, true);
  else if (clar.tx) say(`The clarifier is on: the ${name} transmits ${offsetText(off)} the dial, away from the frequency RR73 logs. Press CLAR to turn it off.`, true);
  else if (clar.rx) say(`The clarifier is on: the ${name} receives ${offsetText(off)} the dial it transmits on, so replies land ${Math.abs(off)} Hz from the station they answer. Press CLAR to turn it off.`, true);
  if (m.memory === 1) say(`The ${name} is on a memory channel. Press V/M to go back to the VFO, whose dial RR73 reads and sets.`, true);
  if (!r.keyPtt) {
    if (m.vox === 0) say(`With VOX off, nothing keys the radio for a transmission. Turn on Key the radio with CAT, or turn on VOX and set menu ${ITEMS[id].vox_select} to DATA.`, true);
    else if (m.vox === 1 && m.vox_select === 0) say(`VOX listens to the microphone, so RR73’s audio does not key the radio. Turn on Key the radio with CAT, or set menu ${ITEMS[id].vox_select} to DATA.`, true);
  }
  return out;
}

/** What to do when the wrong one of the cable's 2 ports may have been chosen. macOS and Linux give both one name. */
const OTHER_PORT = 'tap Connect radio and choose the cable’s other port. On Windows the right one is Enhanced COM port.';

/** The port did not open: another program has it, or it is the one for keying lines, whose driver may refuse the 2 stop bits. */
export const PORT_NOT_OPEN = `The port did not open. Close any other program that uses it, then tap Reconnect radio. If that does not help, ${OTHER_PORT}`;

/**
 * Before the port opens. RTS stays high while RR73 waits for an answer, and on the cable's other port
 * it keys a radio whose PTT items are at RTS. Yaesu's own set-ups for data ask for that (991A OM
 * pp. 122, 123, 891 AM pp. 65, 67).
 */
export function otherPortKeysText(id: YaesuId): string {
  return `With menu ${ITEMS[id].data_ptt} or ${ITEMS[id].ssb_ptt} at RTS, the ${RADIOS[id].name} transmits for about 2 s if you choose the cable’s other port. Set both to DAKY before you connect.`;
}

/** Why the radio did not connect: nothing answered, or something other than the radio chosen did. */
export function noAnswerText(id: YaesuId, why: 'no-reply' | 'other-radio' | 'other-model', noiseOnly: boolean): string {
  const name = RADIOS[id].name;
  if (why === 'other-model') return `This radio is an ${RADIOS[id === 'ft991a' ? 'ft891' : 'ft991a'].name}. Choose it above, then tap Connect radio.`;
  if (why === 'other-radio') return 'The radio on this port does not answer as a Yaesu. Choose your radio above, or tap Connect radio and choose another port.';
  if (noiseOnly) return `Data arrives with no answer from the ${name}. Set Baud rate to match its menu ${CAT_RATE[id]}, then tap Reconnect radio.`;
  return `No reply from the ${name}. Check that it is on and that Baud rate matches its menu ${CAT_RATE[id]}, then tap Reconnect radio. If there is still no reply, ${OTHER_PORT}`;
}
