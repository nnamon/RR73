import { describe, expect, it } from 'vitest';
import type { DxccIndex } from '../reference';
import { createQso } from './qso';
import { logSearch, wordFor } from './search';
import { logStats, placeOf } from './stats';
import type { Qso } from './types';

const PLACES: [RegExp, number, string, number, string][] = [
  [/^VK/, 150, 'Australia', 30, 'OC'],
  [/^JA/, 339, 'Japan', 25, 'AS'],
  [/^DL/, 230, 'Fed. Rep. of Germany', 14, 'EU'],
  [/^3X/, 107, 'Guinea', 35, 'AF'],
  [/^J5/, 109, 'Guinea-Bissau', 35, 'AF'],
];
let lookups = 0;
const countries = {
  lookup(call: string) {
    lookups++;
    const p = PLACES.find(([re]) => re.test(call));
    return p ? { found: true, dxcc: p[1], dxccEntity: p[2], cqZone: p[3], continent: p[4] } : { found: false };
  },
} as unknown as DxccIndex;

let n = 0;
const q = (call: string, at: string, extra: Partial<Qso> = {}): Qso => ({
  ...createQso({ call, grid: '', mode: 'FT8', band: '20m', dialHz: 14_074_000, audioHz: 1500, startUtcMs: Date.parse(at), endUtcMs: Date.parse(at) + 60_000, reportSent: -12, reportRcvd: -10 }, { id: `t${++n}`, now: 0, activation: null, callsign: '9V1NE' }),
  myGridsquare: '',
  ...extra,
});
const LOG = [
  q('VK2LAW', '2026-10-13T23:59:00Z', { gridsquare: 'QF56' }),
  q('VK2LAW/P', '2026-10-13T01:00:00Z', { gridsquare: 'QF56ab', band: '40m' }),
  q('JA1KXM', '2026-10-11T01:30:00Z', { gridsquare: 'PM95', band: '10m' }),
  q('DL1ABC', '2026-10-11T00:00:00Z', { gridsquare: 'JO62', mode: 'MFSK', submode: 'FT4' }),
  q('ZZ9ZZZ', '2026-10-11T12:00:00Z'),
];

describe('the log in numbers', () => {
  const s = logStats(LOG, countries, 'OJ11');

  it('counts QSOs, callsigns by their base, countries, grids, zones and continents', () => {
    expect(s).toMatchObject({ qsos: 5, calls: 4, countries: 3, zones: 3, continents: 3 });
    expect(s.grids).toEqual(['JO62', 'PM95', 'QF56']);
  });

  it('gives bands from the lowest frequency, with their countries, and modes by QSOs', () => {
    expect(s.bands.map((b) => [b.label, b.qsos, b.countries])).toEqual([
      ['40m', 1, 1],
      ['20m', 3, 2],
      ['10m', 1, 1],
    ]);
    expect(s.modes.map((m) => [m.label, m.qsos])).toEqual([
      ['FT8', 4],
      ['FT4', 1],
    ]);
  });

  it('gives countries by QSOs, with the bands worked', () => {
    expect(s.byCountry.map((c) => [c.label, c.qsos, c.bands.join(' ')])).toEqual([
      ['Australia', 2, '40m 20m'],
      ['Germany', 1, '20m'],
      ['Japan', 1, '10m'],
    ]);
  });

  it('counts the UTC hour each QSO started in', () => {
    expect(s.hours).toHaveLength(24);
    expect([0, 1, 12, 23].map((h) => s.hours[h])).toEqual([1, 2, 1, 1]);
    expect(s.hours.reduce((a, b) => a + b)).toBe(5);
  });

  it('finds the farthest QSO from the grid of the QSO, or the operator’s', () => {
    expect(s.farthest?.qso.call).toBe('DL1ABC');
    expect(s.farthest?.km).toBeGreaterThan(9_800);
    expect(s.farthest?.km).toBeLessThan(10_000);
    const portable = logStats([q('JA1KXM', '2026-10-11T01:30:00Z', { gridsquare: 'PM95', myGridsquare: 'PM95' })], countries, 'OJ11');
    expect(portable.farthest).toBeNull();
    expect(logStats(LOG, countries, '').farthest).toBeNull();
  });

  it('draws days up to a month, months up to 3 years, then years, with the empty ones between', () => {
    expect(s.time).toEqual({
      unit: 'day',
      bars: [
        { key: '2026-10-11', label: '11 Oct 2026', qsos: 3 },
        { key: '2026-10-12', label: '12 Oct 2026', qsos: 0 },
        { key: '2026-10-13', label: '13 Oct 2026', qsos: 2 },
      ],
    });
    const months = logStats([q('JA1KXM', '2025-11-30T23:00:00Z'), q('JA1KXM', '2026-02-01T00:00:00Z')], null, '').time;
    expect(months.unit).toBe('month');
    expect(months.bars.map((b) => [b.key, b.label, b.qsos])).toEqual([
      ['2025-11', 'Nov 2025', 1],
      ['2025-12', 'Dec 2025', 0],
      ['2026-01', 'Jan 2026', 0],
      ['2026-02', 'Feb 2026', 1],
    ]);
    const years = logStats([q('JA1KXM', '2020-06-01T00:00:00Z'), q('JA1KXM', '2026-02-01T00:00:00Z')], null, '').time;
    expect(years.bars.map((b) => b.key)).toEqual(['2020', '2021', '2022', '2023', '2024', '2025', '2026']);
  });

  it('counts for each row the QSOs its search finds, whatever the log holds', () => {
    const at = '2026-10-12T00:00:00Z';
    const log = [
      ...LOG,
      q('3XY1T', at),
      q('J5UAP', at, { comment: 'FT4 first, then FT8' }),
      q('2M0ABC', at),
      q('JA1KXM', at, { band: '2m' }),
      q('JA1KXM', at, { mode: 'OLIVIA', submode: 'OLIVIA 8/250' }),
      q('JA1KXM', at, { mode: 'SSB', submode: 'USB' }),
      q('JA1KXM', at, { mode: 'SSB' }),
      q('JA1KXM', at, { mode: 'CW', band: 'submm' }),
      // Imported with neither.
      q('JA1KXM', at, { mode: '', band: '' }),
    ];
    const r = logStats(log, countries, 'OJ11');
    const countryOf = (call: string) => placeOf(countries, call)?.name ?? null;
    const finds = (query: string) => log.filter(logSearch(query, countryOf)).length;
    for (const c of [...r.byCountry, ...r.bands, ...r.modes]) expect(finds(wordFor(c.label, c.qsos, log, countryOf)), c.label).toBe(c.qsos);
    for (const b of r.time.bars) expect(finds(b.key), b.key).toBe(b.qsos);
    expect(r.bands.map((b) => b.label)).toEqual(['40m', '20m', '10m', '2m', 'submm']);
    expect(r.modes.map((m) => m.label).sort()).toEqual(['CW', 'FT4', 'FT8', 'OLIVIA 8/250', 'SSB', 'USB']);
    expect(r.qsos).toBe(log.length);
  });

  it('is empty for an empty log, and looks a callsign up once', () => {
    expect(logStats([], countries, 'OJ11')).toMatchObject({ qsos: 0, countries: 0, bands: [], time: { bars: [] }, farthest: null });
    lookups = 0;
    logStats(LOG, countries, 'OJ11');
    expect(lookups).toBe(0);
  });
});
