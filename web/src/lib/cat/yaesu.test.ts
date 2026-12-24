// What Rig control shows for a Yaesu (lib/cat/yaesu.ts). Widths follow the CAT books' table under SH
// (991A CAT p. 16, 891 CAT p. 17); menu values the manuals' (991A OM pp. 125 to 135, 891 AM pp. 70
// to 99).
import { describe, expect, it } from 'vitest';
import type { CatMode } from './protocol';
import { CAT_RATE, PORT_NOT_OPEN, filterHz, noAnswerText, otherPortKeysText, readFilterHz, settingAdvice, settingRows, type YaesuRead } from './yaesu';

/** The books' table: SSB narrow and wide, CW narrow and wide, RTTY and DATA narrow and wide, Hz. */
const TABLE: (number | null)[][] = [
  [1500, 2400, 500, 2400, 300, 500],
  [200, null, 50, null, 50, null],
  [400, null, 100, null, 100, null],
  [600, null, 150, null, 150, null],
  [850, null, 200, null, 200, null],
  [1100, null, 250, null, 250, null],
  [1350, null, 300, null, 300, null],
  [1500, null, 350, null, 350, null],
  [1650, null, 400, null, 400, null],
  [1800, 1800, 450, null, 450, null],
  [null, 1950, 500, 500, 500, 500],
  [null, 2100, null, 800, null, 800],
  [null, 2200, null, 1200, null, 1200],
  [null, 2300, null, 1400, null, 1400],
  [null, 2400, null, 1700, null, 1700],
  [null, 2500, null, 2000, null, 2000],
  [null, 2600, null, 2400, null, 2400],
  [null, 2700, null, 3000, null, 3000],
  [null, 2800, null, null, null, null],
  [null, 2900, null, null, null, null],
  [null, 3000, null, null, null, null],
  [null, 3200, null, null, null, null],
];

const COLUMNS: { modes: CatMode[]; at: number }[] = [
  { modes: ['lsb', 'usb'], at: 0 },
  { modes: ['cw-u', 'cw-l'], at: 2 },
  { modes: ['rtty-lsb', 'rtty-usb', 'data-lsb', 'data-usb'], at: 4 },
];

describe('filterHz', () => {
  it('gives every width of the books’ table, and null where the table has none', () => {
    for (const { modes, at } of COLUMNS)
      for (const mode of modes)
        TABLE.forEach((row, code) => {
          expect([mode, 'narrow', code, filterHz(mode, true, code)]).toEqual([mode, 'narrow', code, row[at]]);
          expect([mode, 'wide', code, filterHz(mode, false, code)]).toEqual([mode, 'wide', code, row[at + 1]]);
        });
  });

  it('gives none in AM, FM and C4FM, which have one width each, nor before the mode is read', () => {
    for (const mode of ['am', 'am-n', 'fm', 'fm-n', 'data-fm', 'c4fm'] as CatMode[]) for (const code of [0, 10, 17]) expect(filterHz(mode, false, code)).toBeNull();
    expect(filterHz(null, false, 17)).toBeNull();
  });

  it('needs both the width and NARROW read', () => {
    expect(readFilterHz({ mode: 'data-usb', menu: { width: 17 } })).toBeNull();
    expect(readFilterHz({ mode: 'data-usb', menu: { narrow: 0 } })).toBeNull();
    expect(readFilterHz({ mode: 'data-usb', menu: { width: 17, narrow: 0 } })).toBe(3000);
    expect(readFilterHz({ mode: 'data-usb', menu: { width: 0, narrow: 0 } })).toBe(500);
    expect(readFilterHz({ mode: 'data-usb', menu: { width: 0, narrow: 1 } })).toBe(300);
  });
});

/** Every setting as RR73 wants it, on each radio. */
const GOOD: Record<'ft991a' | 'ft891', YaesuRead> = {
  ft991a: { mode: 'data-usb', keyPtt: true, menu: { product: 670, data_port: 1, data_in: 1, data_scheme: 1, other_disp: 1500, other_shift: 1500, time_out_timer: 5, vox_select: 0, vox: 0, width: 17, narrow: 0, split: 0, rit: 0, xit: 0, offset_hz: 0, memory: 0 } },
  ft891: { mode: 'data-usb', keyPtt: true, menu: { product: 650, cat_tot: 0, data_bfo: 0, data_in: 1, data_scheme: 1, other_disp: 1500, other_shift: 1500, time_out_timer: 5, vox_select: 0, clar_select: 0, vox: 0, width: 17, narrow: 0, split: 0, rit: 0, xit: 0, offset_hz: 0, memory: 0 } },
};

const withMenu = (id: 'ft991a' | 'ft891', menu: YaesuRead['menu'], rest: Partial<YaesuRead> = {}): YaesuRead => ({ ...GOOD[id], ...rest, menu: { ...GOOD[id].menu, ...menu } });
const row = (id: 'ft991a' | 'ft891', r: YaesuRead, title: string) => settingRows(id, r).find((x) => x.title === title);
const texts = (id: 'ft991a' | 'ft891', r: YaesuRead) => settingAdvice(id, r).map((a) => a.text);

describe('settingRows', () => {
  it('lists each radio’s settings, all suiting RR73, with nothing to advise', () => {
    expect(settingRows('ft991a', GOOD.ft991a).map((r) => [r.title, r.value, r.ok])).toEqual([
      ['Model', 'FT-991A', true],
      ['DATA PORT SELECT', 'USB', true],
      ['DATA IN SELECT', 'REAR', true],
      ['DATA MODE', 'OTHERS', true],
      ['OTHER DISP', '1500 Hz', true],
      ['OTHER SHIFT', '1500 Hz', true],
      ['TX TOT', '5 min', true],
      ['Filter', '3000 Hz', true],
      ['Split', 'Off', true],
      ['Clarifier', 'Off', true],
      ['VOX', 'Off', true],
    ]);
    expect(settingRows('ft891', GOOD.ft891).map((r) => [r.title, r.value, r.ok])).toEqual([
      ['Model', 'FT-891', true],
      ['DATA BFO', 'USB', true],
      ['DATA IN SELECT', 'REAR', true],
      ['DATA MODE', 'OTHERS', true],
      ['OTHER DISP', '1500 Hz', true],
      ['OTHER SHIFT', '1500 Hz', true],
      ['TX TOT', '5 min', true],
      ['Filter', '3000 Hz', true],
      ['Split', 'Off', true],
      ['Clarifier', 'Off', true],
      ['VOX', 'Off', true],
    ]);
    expect(settingAdvice('ft991a', GOOD.ft991a)).toEqual([]);
    expect(settingAdvice('ft891', GOOD.ft891)).toEqual([]);
  });

  it('says Reading before anything is read, and advises nothing', () => {
    for (const id of ['ft991a', 'ft891'] as const) {
      const r: YaesuRead = { menu: {}, mode: null, keyPtt: false };
      for (const x of settingRows(id, r)) expect([x.title, x.value, x.ok]).toEqual([x.title, 'Reading', null]);
      expect(settingAdvice(id, r)).toEqual([]);
    }
  });

  it('marks the settings the radio is delivered with', () => {
    // 062 PSK, 072 DATA, 036 OFF; 08-12 LSB, 05-14 OFF; DATA at its 500 Hz default.
    const a = withMenu('ft991a', { data_port: 0, data_scheme: 0, other_disp: 0, other_shift: 0, time_out_timer: 0, width: 0 });
    expect(row('ft991a', a, 'DATA PORT SELECT')).toEqual({ title: 'DATA PORT SELECT', value: 'DATA', ok: false, bad: false });
    expect(row('ft991a', a, 'DATA MODE')).toEqual({ title: 'DATA MODE', value: 'PSK', ok: false, bad: false });
    // With PSK the radio leaves OTHER DISP and OTHER SHIFT out.
    expect(settingRows('ft991a', a).map((r) => r.title)).not.toContain('OTHER DISP');
    expect(row('ft991a', a, 'TX TOT')).toEqual({ title: 'TX TOT', value: 'OFF', ok: false, bad: false });
    expect(row('ft991a', a, 'Filter')).toEqual({ title: 'Filter', value: '500 Hz', ok: false });
    const b = withMenu('ft891', { data_bfo: 1 });
    expect(row('ft891', b, 'DATA BFO')).toEqual({ title: 'DATA BFO', value: 'LSB', ok: false, bad: true });
  });

  it('marks a setting red exactly where its advice is an error', () => {
    const vox = { keyPtt: false };
    const cases: ['ft991a' | 'ft891', YaesuRead['menu'], Partial<YaesuRead>, string][] = [
      ['ft991a', { product: 570 }, {}, 'Model amber'],
      ['ft991a', { data_port: 0 }, {}, 'DATA PORT SELECT amber'],
      ['ft891', { data_bfo: 1 }, {}, 'DATA BFO red'],
      ['ft991a', { data_in: 0 }, {}, 'DATA IN SELECT red'],
      ['ft991a', { data_scheme: 0 }, {}, 'DATA MODE amber'],
      ['ft991a', { other_shift: 0 }, {}, 'OTHER SHIFT red'],
      ['ft991a', { other_disp: 0 }, {}, 'OTHER DISP red'],
      ['ft991a', { time_out_timer: 0 }, {}, 'TX TOT amber'],
      ['ft991a', { width: 0 }, {}, 'Filter amber'],
      ['ft991a', { split: 1 }, {}, 'Split red'],
      ['ft991a', { rit: 1 }, {}, 'Clarifier amber'],
      ['ft991a', { rit: 1, offset_hz: 100 }, {}, 'Clarifier red'],
      ['ft991a', { xit: 1, offset_hz: -100 }, {}, 'Clarifier red'],
      ['ft891', { rit: 1, clar_select: 1, offset_hz: 100 }, {}, 'Clarifier red'],
      ['ft991a', { vox: 0 }, vox, 'VOX red'],
      ['ft891', { vox: 1, vox_select: 0 }, vox, 'VOX red'],
    ];
    for (const [id, menu, rest, mark] of cases) {
      const r = withMenu(id, menu, rest);
      const said = settingAdvice(id, r);
      expect([mark, said.length]).toEqual([mark, 1]);
      expect(settingRows(id, r).filter((x) => x.ok === false).map((x) => `${x.title} ${x.bad ? 'red' : 'amber'}`)).toEqual([mark]);
      expect([mark, said[0].bad]).toEqual([mark, mark.endsWith(' red')]);
    }
  });

  it('takes the value 2 the CAT book prints for USB as USB too', () => {
    expect(row('ft991a', withMenu('ft991a', { data_port: 2 }), 'DATA PORT SELECT')).toMatchObject({ value: 'USB', ok: true });
  });

  it('marks the offset to change with DATA MODE at OTHERS: red where the two differ, amber where the filter is off centre', () => {
    const marks = (disp: number, shift: number) => {
      const rows = settingRows('ft891', withMenu('ft891', { other_disp: disp, other_shift: shift }));
      return ['OTHER DISP', 'OTHER SHIFT'].map((t) => {
        const r = rows.find((x) => x.title === t);
        return `${r?.value} ${r?.ok ? 'ok' : r?.bad ? 'red' : 'amber'}`;
      });
    };
    expect(marks(1500, 1500)).toEqual(['1500 Hz ok', '1500 Hz ok']);
    expect(marks(1600, 1600)).toEqual(['1600 Hz ok', '1600 Hz ok']);
    expect(marks(0, 0)).toEqual(['0 Hz amber', '0 Hz amber']);
    expect(marks(0, 1500)).toEqual(['0 Hz red', '1500 Hz ok']);
    expect(marks(1500, 0)).toEqual(['1500 Hz ok', '0 Hz red']);
    expect(marks(1500, -1500)).toEqual(['1500 Hz ok', '−1500 Hz red']);
    expect(marks(1400, 1600)).toEqual(['1400 Hz red', '1600 Hz red']);
  });

  it('shows menu items as not read when the radio refused them or is another model', () => {
    expect(row('ft991a', withMenu('ft991a', { data_port: -1 }), 'DATA PORT SELECT')).toMatchObject({ value: 'Not read', ok: null });
    // The original FT-991 answers 0570.
    const other: YaesuRead = { mode: 'usb', keyPtt: false, menu: { product: 570, width: 14, narrow: 0 } };
    expect(settingRows('ft991a', other).slice(0, 6).map((r) => [r.title, r.value, r.ok])).toEqual([
      ['Model', 'ID 0570', false],
      ['DATA PORT SELECT', 'Not read', null],
      ['DATA IN SELECT', 'Not read', null],
      ['DATA MODE', 'Not read', null],
      ['TX TOT', 'Not read', null],
      ['Filter', '2400 Hz', false],
    ]);
  });

  it('says the width is fixed in AM and FM, and Not read for a code the mode does not have', () => {
    expect(row('ft991a', withMenu('ft991a', {}, { mode: 'fm' }), 'Filter')).toEqual({ title: 'Filter', value: 'Fixed', ok: null });
    expect(row('ft991a', withMenu('ft991a', { width: 21 }), 'Filter')).toEqual({ title: 'Filter', value: 'Not read', ok: null });
  });

  it('shows which side the clarifier moves: the FT-991A’s IF says so, and the FT-891’s CLAR SELECT', () => {
    const clar = (id: 'ft991a' | 'ft891', menu: YaesuRead['menu']) => row(id, withMenu(id, menu), 'Clarifier')?.value;
    expect(clar('ft991a', { rit: 1, offset_hz: 120 })).toBe('RX, +120 Hz');
    expect(clar('ft991a', { xit: 1, offset_hz: -50 })).toBe('TX, −50 Hz');
    expect(clar('ft991a', { rit: 1, xit: 1, offset_hz: 0 })).toBe('RX and TX, 0 Hz');
    expect(clar('ft891', { rit: 1, clar_select: 0, offset_hz: 120 })).toBe('RX, +120 Hz');
    expect(clar('ft891', { rit: 1, clar_select: 1, offset_hz: 120 })).toBe('TX, +120 Hz');
    expect(clar('ft891', { rit: 1, clar_select: 2, offset_hz: 120 })).toBe('RX and TX, +120 Hz');
    expect(clar('ft891', { rit: 0, clar_select: 2, offset_hz: 120 })).toBe('Off');
    // CLAR SELECT refused: its default, RX.
    expect(clar('ft891', { rit: 1, clar_select: -1, offset_hz: 120 })).toBe('RX, +120 Hz');
  });

  it('takes VOX off as fine with CAT keying, and VOX on only from the data input without it', () => {
    const vox = (menu: YaesuRead['menu'], keyPtt: boolean) => row('ft991a', withMenu('ft991a', menu, { keyPtt }), 'VOX')?.ok;
    expect(vox({ vox: 0 }, true)).toBe(true);
    expect(vox({ vox: 0 }, false)).toBe(false);
    expect(vox({ vox: 1, vox_select: 0 }, false)).toBe(false);
    expect(vox({ vox: 1, vox_select: 1 }, false)).toBe(true);
    // VOX SELECT not read yet, or refused.
    expect(vox({ vox: 1, vox_select: undefined }, false)).toBeNull();
    expect(vox({ vox: 1, vox_select: -1 }, false)).toBeNull();
    expect(vox({ vox: 1, vox_select: undefined }, true)).toBe(true);
  });
});

describe('settingAdvice', () => {
  it('names the menu item and value for each setting that stops transmit audio', () => {
    expect(settingAdvice('ft991a', withMenu('ft991a', { data_port: 0 }))).toEqual([{ text: 'The FT-991A takes transmit audio from its RTTY/DATA jack. For audio over the USB cable, set menu 072 DATA PORT SELECT to USB.', bad: false }]);
    expect(settingAdvice('ft991a', withMenu('ft991a', { data_in: 0 }))).toEqual([{ text: 'In DATA mode the FT-991A transmits the microphone’s audio. Set menu 070 DATA IN SELECT to REAR.', bad: true }]);
    expect(settingAdvice('ft891', withMenu('ft891', { data_in: 0 }))).toEqual([{ text: 'In DATA mode the FT-891 transmits the microphone’s audio. Set menu 08-09 DATA IN SELECT to REAR.', bad: true }]);
    expect(settingAdvice('ft891', withMenu('ft891', { data_bfo: 1 }))).toEqual([{ text: 'DATA mode is on the lower sideband, and FT8 uses the upper one. Set menu 08-12 DATA BFO to USB.', bad: true }]);
  });

  it('says what to set in DATA MODE so that the filter covers the audio and the dial is right', () => {
    const at = (id: 'ft991a' | 'ft891', menu: YaesuRead['menu']) => settingAdvice(id, withMenu(id, menu));
    expect(at('ft991a', { data_scheme: 0, other_disp: 0, other_shift: 0 })).toEqual([
      { text: 'Set menu 062 DATA MODE to OTHERS, and 064 OTHER DISP and 065 OTHER SHIFT to 1500 Hz, so that the receive filter covers the 200 to 2800 Hz FT8 and FT4 use.', bad: false },
    ]);
    expect(at('ft891', { data_scheme: 0 })).toEqual([
      { text: 'Set menu 08-01 DATA MODE to OTHERS, and 08-03 OTHER DISP and 08-04 OTHER SHIFT to 1500 Hz, so that the receive filter covers the 200 to 2800 Hz FT8 and FT4 use.', bad: false },
    ]);
    expect(at('ft991a', { other_disp: 0 })).toEqual([
      { text: 'OTHER DISP is 0 Hz and OTHER SHIFT 1500 Hz, so the FT-991A is 1500 Hz off the dial it shows, away from the frequency RR73 logs. Set menus 064 OTHER DISP and 065 OTHER SHIFT to 1500 Hz.', bad: true },
    ]);
    expect(at('ft891', { other_disp: 0, other_shift: 0 })).toEqual([
      { text: 'The receive filter is centred on OTHER SHIFT, 0 Hz, and cuts part of the 200 to 2800 Hz FT8 and FT4 use. Set menus 08-03 OTHER DISP and 08-04 OTHER SHIFT to 1500 Hz.', bad: false },
    ]);
    // Refused or not yet read: nothing to say.
    expect(at('ft891', { data_scheme: -1 })).toEqual([]);
    expect(at('ft891', { other_disp: -1 })).toEqual([]);
    expect(at('ft891', { other_shift: undefined })).toEqual([]);
  });

  it('advises the time-out timer and the filter', () => {
    expect(texts('ft991a', withMenu('ft991a', { time_out_timer: 0 }))).toEqual(['With TX TOT off, the radio puts no limit on a transmission. Set menu 036 TX TOT to 5 min.']);
    expect(texts('ft891', withMenu('ft891', { time_out_timer: 0 }))).toEqual(['With TX TOT off, the radio puts no limit on a transmission. Set menu 05-14 TX TOT to 5 min.']);
    expect(texts('ft891', withMenu('ft891', { width: 0 }))).toEqual(['The receive filter is 500 Hz wide, and FT8 and FT4 use 200 to 2800 Hz. Choose a band to set it to 3000 Hz.']);
  });

  it('says how split, the clarifier and a memory channel move the frequency, and how to turn each off', () => {
    expect(settingAdvice('ft991a', withMenu('ft991a', { split: 1 }))).toEqual([{ text: 'Split is on: the FT-991A transmits on VFO-B, away from the frequency RR73 logs. Press SPLIT to turn it off.', bad: true }]);
    expect(texts('ft891', withMenu('ft891', { split: 1 }))).toEqual(['Split is on: the FT-891 transmits on VFO-B, away from the frequency RR73 logs. Press F for FUNCTION-1, then choose SPL to turn it off.']);
    expect(texts('ft991a', withMenu('ft991a', { rit: 1, offset_hz: -150 }))).toEqual(['The clarifier is on: the FT-991A receives 150 Hz below the dial it transmits on, so replies land 150 Hz from the station they answer. Press CLAR to turn it off.']);
    expect(texts('ft991a', withMenu('ft991a', { xit: 1, offset_hz: 150 }))).toEqual(['The clarifier is on: the FT-991A transmits 150 Hz above the dial, away from the frequency RR73 logs. Press CLAR to turn it off.']);
    expect(texts('ft891', withMenu('ft891', { rit: 1, clar_select: 2, offset_hz: 150 }))).toEqual(['The clarifier is on: the FT-891 receives and transmits 150 Hz above the dial, away from the frequency RR73 logs. Press CLAR to turn it off.']);
    expect(settingAdvice('ft891', withMenu('ft891', { rit: 1 }))).toEqual([{ text: 'The clarifier is on with a 0 Hz offset. Press CLAR to turn it off before the offset moves the frequency.', bad: false }]);
    expect(texts('ft891', withMenu('ft891', { memory: 1 }))).toEqual(['The FT-891 is on a memory channel. Press V/M to go back to the VFO, whose dial RR73 reads and sets.']);
  });

  it('says what keys the radio with CAT keying off', () => {
    const off = (id: 'ft991a' | 'ft891', menu: YaesuRead['menu']) => texts(id, withMenu(id, menu, { keyPtt: false }));
    expect(off('ft991a', { vox: 0 })).toEqual(['With VOX off, nothing keys the radio for a transmission. Turn on Key the radio with CAT, or turn on VOX and set menu 142 VOX SELECT to DATA.']);
    expect(off('ft891', { vox: 1, vox_select: 0 })).toEqual(['VOX listens to the microphone, so RR73’s audio does not key the radio. Turn on Key the radio with CAT, or set menu 16-16 VOX SELECT to DATA.']);
    expect(off('ft891', { vox: 1, vox_select: 1 })).toEqual([]);
  });

  it('says what to check at a radio that is neither model', () => {
    expect(settingAdvice('ft991a', withMenu('ft991a', { product: 570 }))[0]).toEqual({
      text: 'This radio answers with ID 0570, and RR73 reads the menu of the FT-991A and the FT-891 only. Check at the radio that DATA mode takes its audio from the computer, and that TX TOT is on.',
      bad: false,
    });
  });
});

describe('noAnswerText, PORT_NOT_OPEN and otherPortKeysText', () => {
  it('name CAT RATE by the radio’s own menu number, and the port to try next', () => {
    expect(CAT_RATE).toEqual({ ft991a: '031 CAT RATE', ft891: '05-06 CAT RATE' });
    expect(noAnswerText('ft991a', 'no-reply', false)).toBe(
      'No reply from the FT-991A. Check that it is on and that Baud rate matches its menu 031 CAT RATE, then tap Reconnect radio. If there is still no reply, tap Connect radio and choose the cable’s other port. On Windows the right one is Enhanced COM port.',
    );
    expect(PORT_NOT_OPEN).toBe('The port did not open. Close any other program that uses it, then tap Reconnect radio. If that does not help, tap Connect radio and choose the cable’s other port. On Windows the right one is Enhanced COM port.');
    expect(noAnswerText('ft891', 'no-reply', true)).toBe('Data arrives with no answer from the FT-891. Set Baud rate to match its menu 05-06 CAT RATE, then tap Reconnect radio.');
    expect(noAnswerText('ft891', 'other-radio', false)).toBe('The radio on this port does not answer as a Yaesu. Choose your radio above, or tap Connect radio and choose another port.');
  });

  it('name the model that answered when it is the one not chosen', () => {
    expect(noAnswerText('ft991a', 'other-model', false)).toBe('This radio is an FT-891. Choose it above, then tap Connect radio.');
    expect(noAnswerText('ft891', 'other-model', false)).toBe('This radio is an FT-991A. Choose it above, then tap Connect radio.');
  });

  it('name the menu items that let the cable’s other port key the radio', () => {
    expect(otherPortKeysText('ft991a')).toBe('With menu 071 DATA PTT SELECT or 108 SSB PTT SELECT at RTS, the FT-991A transmits for about 2 s if you choose the cable’s other port. Set both to DAKY before you connect.');
    expect(otherPortKeysText('ft891')).toBe('With menu 08-10 DATA PTT SELECT or 11-08 SSB PTT SELECT at RTS, the FT-891 transmits for about 2 s if you choose the cable’s other port. Set both to DAKY before you connect.');
  });
});
