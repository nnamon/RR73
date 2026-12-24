// The CI-V exports of rr73-wasm (crates/rr73-wasm/src/cat.rs), the KX2's
// (crates/rr73-wasm/src/cat_kx2.rs) and the Yaesus' (crates/rr73-wasm/src/cat_yaesu.rs) as the app
// calls them: JSON requests to bytes, bytes from the port to JSON events. Frames follow Icom's IC-705 CI-V Reference Guide, A7560-8EX-6 (p. 2 layout,
// p. 3 split, p. 14 transmit, p. 15 RIT and ΔTX, p. 17 frequency, p. 27 the RIT frequency); the KX2's commands Elecraft's K3S/K3/KX3/KX2 Programmer's
// Reference, Rev. G5 (p. 3 format and ?;, p. 11 FA, p. 27 TQ, p. 28 TX); the Yaesus' the CAT books of
// the FT-991A (1711-D) and the FT-891 (1909-C).
import { describe, expect, it } from 'vitest';
import { loadWasm } from '../../../e2e/wasm';

const hex = (b: Uint8Array) => [...b].map((x) => x.toString(16).padStart(2, '0').toUpperCase()).join(' ');

describe('CI-V through the WebAssembly exports', () => {
  it('turns requests into the bytes for the radio', async () => {
    const wasm = await loadWasm();
    expect(wasm, 'the wasm package in src/wasm/pkg').not.toBeNull();
    if (!wasm) return;
    const bytes = wasm.cat_encode(JSON.stringify({ type: 'set_frequency', hz: 14_074_000 }), 0xa4);
    expect(bytes).toBeInstanceOf(Uint8Array);
    expect(hex(bytes)).toBe('FE FE A4 E0 05 00 40 07 14 00 FD');
    expect(hex(wasm.cat_encode('{"type":"set_transmit","on":true}', 0xa4))).toBe('FE FE A4 E0 1C 00 01 FD');
    expect(hex(wasm.cat_encode('{"type":"set_data_mode","on":true,"filter":1}', 0xa4))).toBe('FE FE A4 E0 1A 06 01 01 FD');
    // Errors throw.
    expect(() => wasm.cat_encode('{"type":"set_frequency","hz":500000000}', 0xa4)).toThrow(/499\.999999 MHz/);
    expect(() => wasm.cat_encode('{"type":"set_data_mode","on":true}', 0xa4)).toThrow(/filter/);
  });

  it('reads the radio’s bytes in any chunks and says which request they answer', async () => {
    const wasm = await loadWasm();
    if (!wasm) return;
    const parser = new wasm.CatParser(0xa4);
    expect(parser.radio_address).toBe(0xa4);
    const reply = Uint8Array.from([0xfe, 0xfe, 0xe0, 0xa4, 0x03, 0x00, 0x40, 0x07, 0x14, 0x00, 0xfd]);
    expect(JSON.parse(parser.push(reply.subarray(0, 5)))).toEqual([]);
    const events = JSON.parse(parser.push(reply.subarray(5))) as { type: string }[];
    expect(events).toEqual([{ type: 'frequency', hz: 14_074_000, transceive: false }]);
    expect(wasm.cat_answers('{"type":"read_frequency"}', JSON.stringify(events[0]))).toBe(true);
    expect(wasm.cat_answers('{"type":"read_transmit"}', JSON.stringify(events[0]))).toBe(false);
    // An echo of our own frame, then OK.
    const echoThenOk = Uint8Array.from([0xfe, 0xfe, 0xa4, 0xe0, 0x1c, 0x00, 0x01, 0xfd, 0xfe, 0xfe, 0xe0, 0xa4, 0xfb, 0xfd]);
    const two = JSON.parse(parser.push(echoThenOk)) as unknown[];
    expect(two).toEqual([{ type: 'echo', command: 0x1c }, { type: 'ok' }]);
    expect(wasm.cat_answers('{"type":"set_transmit","on":true}', JSON.stringify(two[0]))).toBe(false);
    expect(wasm.cat_answers('{"type":"set_transmit","on":true}', JSON.stringify(two[1]))).toBe(true);
    expect(JSON.parse(parser.push(Uint8Array.from([0x41, 0x42])))).toEqual([{ type: 'noise', bytes: 2 }]);
    parser.free();
  });

  it('reads split, duplex, RIT and ΔTX (pp. 3, 15 and 27)', async () => {
    const wasm = await loadWasm();
    if (!wasm) return;
    expect(hex(wasm.cat_encode('{"type":"read_split"}', 0xa4))).toBe('FE FE A4 E0 0F FD');
    expect(hex(wasm.cat_encode('{"type":"read_rit_offset"}', 0xa4))).toBe('FE FE A4 E0 21 00 FD');
    expect(hex(wasm.cat_encode('{"type":"read_rit"}', 0xa4))).toBe('FE FE A4 E0 21 01 FD');
    expect(hex(wasm.cat_encode('{"type":"read_xit"}', 0xa4))).toBe('FE FE A4 E0 21 02 FD');
    const parser = new wasm.CatParser(0xa4);
    const frame = (...data: number[]) => Uint8Array.from([0xfe, 0xfe, 0xe0, 0xa4, ...data, 0xfd]);
    expect(JSON.parse(parser.push(frame(0x0f, 0x12)))).toEqual([{ type: 'split', split: 'dup_plus' }]);
    expect(JSON.parse(parser.push(frame(0x21, 0x00, 0x20, 0x01, 0x01)))).toEqual([{ type: 'rit_offset', hz: -120 }]);
    expect(JSON.parse(parser.push(frame(0x21, 0x02, 0x01)))).toEqual([{ type: 'xit', on: true }]);
    expect(wasm.cat_answers('{"type":"read_xit"}', '{"type":"xit","on":true}')).toBe(true);
    expect(wasm.cat_answers('{"type":"read_rit"}', '{"type":"xit","on":true}')).toBe(false);
    parser.free();
  });
});

describe('The KX2’s commands through the WebAssembly exports', () => {
  const ascii = (b: Uint8Array) => new TextDecoder().decode(b);

  it('turns requests into text, each set followed by the read that checks it', async () => {
    const wasm = await loadWasm();
    expect(wasm, 'the wasm package in src/wasm/pkg').not.toBeNull();
    if (!wasm) return;
    expect(ascii(wasm.cat_kx2_encode('{"type":"set_frequency","hz":14074000}'))).toBe('FA00014074000;FA;');
    expect(ascii(wasm.cat_kx2_encode('{"type":"set_transmit","on":true}'))).toBe('TX;TQ;');
    expect(ascii(wasm.cat_kx2_encode('{"type":"set_transmit","on":false}'))).toBe('RX;TQ;');
    expect(ascii(wasm.cat_kx2_encode('{"type":"set_mode","mode":"data"}'))).toBe('MD6;MD;');
    expect(ascii(wasm.cat_kx2_encode('{"type":"set_data_sub_mode","sub":"data_a"}'))).toBe('DT0;DT;');
    expect(ascii(wasm.cat_kx2_encode('{"type":"read_setting","item":"mic_btn"}'))).toBe('MN082;MP;MN255;');
    expect(() => wasm.cat_kx2_encode('{"type":"set_frequency","hz":100000000000}')).toThrow(/11 digits/);
  });

  it('reads answers in any chunks, and a read-back accepts only the set it matches', async () => {
    const wasm = await loadWasm();
    if (!wasm) return;
    const parser = new wasm.CatKx2Parser();
    const enc = new TextEncoder();
    expect(JSON.parse(parser.push(enc.encode('FA000140')))).toEqual([]);
    const events = JSON.parse(parser.push(enc.encode('74000;?;TQ1;'))) as unknown[];
    expect(events).toEqual([{ type: 'frequency', hz: 14_074_000, transceive: false }, { type: 'busy' }, { type: 'transmit', on: true }]);
    const set = '{"type":"set_frequency","hz":14074000}';
    expect(wasm.cat_kx2_accepts(set, JSON.stringify(events[0]))).toBe(true);
    expect(wasm.cat_kx2_accepts('{"type":"set_frequency","hz":7074000}', JSON.stringify(events[0]))).toBe(false);
    expect(wasm.cat_kx2_answers(set, JSON.stringify(events[1]))).toBe(true);
    expect(wasm.cat_kx2_accepts(set, JSON.stringify(events[1]))).toBe(false);
    expect(wasm.cat_kx2_accepts('{"type":"set_transmit","on":true}', JSON.stringify(events[2]))).toBe(true);
    expect(wasm.cat_kx2_accepts('{"type":"set_transmit","on":false}', JSON.stringify(events[2]))).toBe(false);
    expect(JSON.parse(parser.push(Uint8Array.from([0x80, 0x81, 0x3b])))).toEqual([{ type: 'noise', bytes: 3 }]);
    parser.free();
  });
});

describe('The Yaesus’ commands through the WebAssembly exports', () => {
  const ascii = (b: Uint8Array) => new TextDecoder().decode(b);

  it('turns requests into each model’s text, each set followed by the read that checks it', async () => {
    const wasm = await loadWasm();
    expect(wasm, 'the wasm package in src/wasm/pkg').not.toBeNull();
    if (!wasm) return;
    const both = (r: string) => [ascii(wasm.cat_yaesu_encode(r, 'ft991a')), ascii(wasm.cat_yaesu_encode(r, 'ft891'))];
    expect(both('{"type":"read_id"}')).toEqual(['ID;', 'ID;']);
    expect(both('{"type":"set_frequency","hz":14074000}')).toEqual(['FA014074000;FA;', 'FA014074000;FA;']);
    expect(both('{"type":"set_mode","mode":"data-usb"}')).toEqual(['MD0C;MD0;', 'MD0C;MD0;']);
    expect(both('{"type":"set_transmit","on":true}')).toEqual(['TX1;TX;', 'TX1;TX;']);
    expect(both('{"type":"set_transmit","on":false}')).toEqual(['TX0;TX;', 'TX0;TX;']);
    expect(both('{"type":"read_split"}')).toEqual(['FT;', 'ST;']);
    expect(both('{"type":"set_width","code":17}')).toEqual(['SH017;SH0;', 'SH0117;SH0;']);
    const items = (item: string) => both(JSON.stringify({ type: 'read_setting', item }));
    expect(items('data_in')).toEqual(['EX070;', 'EX0809;']);
    expect(items('data_scheme')).toEqual(['EX062;', 'EX0801;']);
    expect(items('other_disp')).toEqual(['EX064;', 'EX0803;']);
    expect(items('other_shift')).toEqual(['EX065;', 'EX0804;']);
    expect(items('cat_tot')).toEqual(['EX032;', 'EX0507;']);
    expect(ascii(wasm.cat_yaesu_encode('{"type":"set_frequency","hz":144174000}', 'ft991a'))).toBe('FA144174000;FA;');
    expect(() => wasm.cat_yaesu_encode('{"type":"set_frequency","hz":144174000}', 'ft891')).toThrow();
    expect(() => wasm.cat_yaesu_encode('{"type":"read_setting","item":"data_port"}', 'ft891')).toThrow();
    expect(() => wasm.cat_yaesu_encode('{"type":"read_id"}', 'ft817')).toThrow();
  });

  it('reads answers in any chunks as the app’s events, and a read-back accepts only the set it matches', async () => {
    const wasm = await loadWasm();
    if (!wasm) return;
    const parser = new wasm.CatYaesuParser('ft891');
    const enc = new TextEncoder();
    expect(JSON.parse(parser.push(enc.encode('ID0650;FA0140')))).toEqual([{ type: 'id', id: 650 }]);
    const events = JSON.parse(parser.push(enc.encode('74000;?;TX1;MD0C;SH0117;NA00;ST0;VX0;EX08120;IF001014074000+000000C00000;'))) as unknown[];
    expect(events).toEqual([
      { type: 'frequency', hz: 14_074_000, transceive: false },
      { type: 'busy' },
      { type: 'transmit', on: true },
      { type: 'mode', mode: 'data-usb', transceive: false },
      { type: 'width', code: 17, on: true },
      { type: 'narrow', on: false },
      { type: 'split', split: 'off' },
      { type: 'vox', on: false },
      { type: 'setting', item: 'data_bfo', value: 0 },
      { type: 'info', hz: 14_074_000, mode: 'data-usb', rit: false, xit: false, offset_hz: 0, memory: false },
    ]);
    const set = '{"type":"set_frequency","hz":14074000}';
    expect(wasm.cat_yaesu_accepts(set, JSON.stringify(events[0]))).toBe(true);
    expect(wasm.cat_yaesu_accepts('{"type":"set_frequency","hz":7074000}', JSON.stringify(events[0]))).toBe(false);
    expect(wasm.cat_yaesu_answers(set, JSON.stringify(events[1]))).toBe(true);
    expect(wasm.cat_yaesu_accepts(set, JSON.stringify(events[1]))).toBe(false);
    expect(wasm.cat_yaesu_accepts('{"type":"set_transmit","on":true}', JSON.stringify(events[2]))).toBe(true);
    expect(wasm.cat_yaesu_accepts('{"type":"set_transmit","on":false}', JSON.stringify(events[2]))).toBe(false);
    expect(JSON.parse(parser.push(enc.encode('EX08011;EX0803-1500;EX0804+0000;EX05072;')))).toEqual([
      { type: 'setting', item: 'data_scheme', value: 1 },
      { type: 'setting', item: 'other_disp', value: -1500 },
      { type: 'setting', item: 'other_shift', value: 0 },
      { type: 'setting', item: 'cat_tot', value: 2 },
    ]);
    parser.free();
  });
});
