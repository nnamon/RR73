import { describe, expect, it } from 'vitest';
import { defaultHighlights, highlightDecode } from '../decode/highlight';
import { rowFacts, showsRow, type Filter, type SlotDecodes } from '../decode/list';
import type { Decode } from '../decode/types';
import { EMPTY_LOG_INDEX } from '../log/worked';
import { distanceKm, gridBounds, gridCentre } from '../reference/grid';
import { DxccIndex } from '../reference/dxcc';
import { GridMemory, inCountry, inGrid, learnGrids, mapStations, spread, type StationSources } from './stations';

const COUNTRIES = DxccIndex.fromJson({
  format: 1,
  version: '2026-09-15',
  source: 'test',
  notice: 'MIT',
  entities: [
    { name: 'Japan', prefix: 'JA', wae: false, dxcc: 339, cq: 25, itu: 45, cont: 'AS', lat: 36.4, lon: 138.38, utc: 9, aliases: 'JA JE JH JR 7J' },
    { name: 'Fiji', prefix: '3D2', wae: false, dxcc: 176, cq: 32, itu: 56, cont: 'OC', lat: -17.78, lon: 177.92, utc: 12, aliases: '3D2' },
  ],
});

const T = Date.UTC(2026, 9, 14, 13, 0, 0);
const d = (text: string, freq_hz = 1200, snr_db = -10): Decode => ({ text, freq_hz, snr_db, dt_s: 0.1 });
/** Slots newest first, as the list keeps them. */
const slots = (...texts: (string | Decode)[][]): SlotDecodes[] => texts.map((t, i) => ({ startUtcMs: T - i * 15_000, mode: 'FT8', ms: 40, decodes: t.map((x) => (typeof x === 'string' ? d(x) : x)) }));

const entries = defaultHighlights().map((e) => ({ ...e, on: true }));
const where = { band: '20m', mode: 'FT8' as const };
const classify = (x: Decode, sent: boolean) => highlightDecode({ text: x.text, sent }, '9V1NE', EMPTY_LOG_INDEX, where, entries);

function stations(s: SlotDecodes[], over: Partial<StationSources> & { filter?: Filter } = {}) {
  const { filter = 'all', ...rest } = over;
  return mapStations(s, {
    facts: rowFacts('9V1NE', classify),
    shows: (f) => showsRow(f, filter, 1500, false),
    keep: null,
    entries,
    memory: new GridMemory(),
    logged: () => null,
    countries: COUNTRIES,
    myCall: '9V1NE',
    ...rest,
  });
}

describe('stations on the map', () => {
  it('are the senders, one dot each, from their latest decode', () => {
    const list = stations(slots(['K1ABC JA1KXM -12', 'CQ JR3QOP PM74'], ['CQ JA1KXM PM95', '9V1NE 3D2AG RH91']));
    expect(list.map((s) => [s.call, s.grid, s.decode.text])).toEqual([
      ['JA1KXM', 'PM95', 'K1ABC JA1KXM -12'],
      ['JR3QOP', 'PM74', 'CQ JR3QOP PM74'],
      ['3D2AG', 'RH91', '9V1NE 3D2AG RH91'],
    ]);
    // K1ABC was only called: it was not heard.
    expect(list.some((s) => s.call === 'K1ABC')).toBe(false);
    // Every row of the station finds its dot.
    expect([...list[0].ids]).toEqual([`${T}-0`, `${T - 15_000}-0`]);
    expect(list.map((s) => s.toYou)).toEqual([false, false, true]);
  });

  it('leave out the operator, messages with no sender and stations with no known place', () => {
    expect(stations(slots(['CQ 9V1NE OJ11', 'TNX 73 GL', 'CQ K1ABC', '<...> JA1KXM RR73'])).map((s) => s.call)).toEqual(['JA1KXM']);
  });

  it('follow the filter, but the station being worked stays', () => {
    const s = slots(['CQ JR3QOP PM74', 'K1ABC JA1KXM R-12']);
    expect(stations(s, { filter: 'cq' }).map((x) => x.call)).toEqual(['JR3QOP']);
    expect(stations(s, { filter: 'cq', keep: 'JA1KXM' }).map((x) => x.call)).toEqual(['JR3QOP', 'JA1KXM']);
    expect(stations(slots([d('CQ JR3QOP PM74', 1505), d('CQ JA1KXM PM95', 900)]), { filter: 'rx' }).map((x) => x.call)).toEqual(['JR3QOP']);
  });

  it('stand at the grid they sent, one sent earlier, one in the log, or in their country', () => {
    const memory = new GridMemory();
    learnGrids(slots(['CQ JA1KXM PM95']), memory);
    const now = slots(['K1ABC JA1KXM R-12', 'K1ABC JR3QOP R-10', 'K1ABC JH1RRT 73', 'K1ABC W9XYZ 73']);
    const list = stations(now, { memory, logged: (k) => (k === 'JR3QOP' ? 'PM74xx' : null) });
    // W9XYZ is in no country of this file and sent no grid: it has no place.
    expect(list.map((s) => [s.call, s.grid])).toEqual([
      ['JA1KXM', 'PM95'],
      ['JR3QOP', 'PM74xx'],
      ['JH1RRT', null],
    ]);
    const near = list[2].at;
    expect(Math.abs(near.lat - 36.4)).toBeLessThanOrEqual(2);
    expect(distanceKm(near, { lat: 36.4, lon: 138.38 })).toBeLessThan(400);
  });

  it('take the colour that ranks highest among their decodes', () => {
    const [s] = stations(slots(['K1ABC JA1KXM 73'], ['9V1NE JA1KXM PM95'], ['CQ JA1KXM PM95']));
    const mine = entries.find((e) => e.id === 'myCall')!;
    expect(s.colour).toBe(mine.colour);
    expect(s.rank).toBe(entries.indexOf(mine));
    expect(s.toYou).toBe(true);
    const plain = stations(slots(['K1ABC JA1KXM 73']), { facts: rowFacts('9V1NE'), entries: [] })[0];
    expect(plain.colour).toBeNull();
    expect(plain.rank).toBe(Infinity);
  });
});

describe('places', () => {
  it('stay inside the 4-character grid, spread by callsign, and at the middle of a finer one', () => {
    const calls = Array.from({ length: 300 }, (_, i) => `JA${i % 10}${String.fromCharCode(65 + (i % 26))}${String.fromCharCode(65 + ((i * 7) % 26))}${String.fromCharCode(65 + ((i * 11) % 26))}`);
    const b = gridBounds('PM95')!;
    const places = calls.map((c) => inGrid('PM95', c)!);
    for (const p of places) expect(p.lat > b.south && p.lat < b.north && p.lon > b.west && p.lon < b.east).toBe(true);
    expect(new Set(places.map((p) => `${p.lat} ${p.lon}`)).size).toBe(new Set(calls).size);
    expect(inGrid('PM95', 'JA1KXM')).toEqual(inGrid('PM95', 'JA1KXM'));
    expect(inGrid('PM95tq', 'JA1KXM')).toEqual(gridCentre('PM95tq'));
    expect(inGrid('no grid', 'JA1KXM')).toBeNull();
  });

  it('stay within 2° of the country, on either side of the 180° meridian', () => {
    for (let i = 0; i < 200; i++) {
      const p = inCountry(COUNTRIES, `3D2${String.fromCharCode(65 + (i % 26))}${String.fromCharCode(65 + ((i * 5) % 26))}`)!;
      expect(Math.abs(p.lat + 17.78)).toBeLessThanOrEqual(2);
      expect(p.lon >= -180 && p.lon < 180).toBe(true);
      expect(distanceKm(p, { lat: -17.78, lon: 177.92 })).toBeLessThan(330);
    }
    expect(inCountry(COUNTRIES, 'QQ1QQQ')).toBeNull();
    expect(inCountry(null, 'JA1KXM')).toBeNull();
  });

  it('spread evenly from −1 to 1', () => {
    const all = Array.from({ length: 2000 }, (_, i) => spread(`K${i}AB`));
    for (const k of [0, 1] as const) {
      const v = all.map((s) => s[k]);
      expect(Math.min(...v)).toBeGreaterThanOrEqual(-1);
      expect(Math.max(...v)).toBeLessThanOrEqual(1);
      expect(Math.abs(v.reduce((a, x) => a + x, 0) / v.length)).toBeLessThan(0.1);
    }
  });
});

describe('grids heard', () => {
  it('keep the latest for each station, whatever its suffix, and forget the oldest past the limit', () => {
    const m = new GridMemory(3);
    learnGrids(slots(['CQ JA1KXM PM95'], ['CQ JA1KXM PM74']), m);
    expect(m.get('JA1KXM/P')).toBe('PM95');
    m.learn('K1ABC', 'FN42');
    m.learn('W9XYZ', 'EN61');
    m.learn('JA1KXM', 'PM96');
    m.learn('AB4SS', 'EM73');
    expect(['JA1KXM', 'K1ABC', 'W9XYZ', 'AB4SS'].map((c) => m.get(c))).toEqual(['PM96', null, 'EN61', 'EM73']);
  });

  it('learn each slot once', () => {
    const m = new GridMemory();
    const s = slots(['CQ JA1KXM PM95']);
    learnGrids(s, m);
    m.learn('JA1KXM', 'QM05');
    learnGrids(s, m);
    expect(m.get('JA1KXM')).toBe('QM05');
  });
});
