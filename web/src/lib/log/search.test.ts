import { describe, expect, it } from 'vitest';
import { createQso } from './qso';
import { addWord, logSearch } from './search';
import type { Qso } from './types';

const COUNTRY: Record<string, string> = { VK2LAW: 'Australia', JA1KXM: 'Japan', ZL1TQK: 'New Zealand', TA1C: 'Türkiye', '3XY1T': 'Guinea', J5UAP: 'Guinea-Bissau' };
const countryOf = (call: string) => COUNTRY[call] ?? null;

let n = 0;
const q = (call: string, day: string, extra: Partial<Qso> = {}): Qso => ({
  ...createQso({ call, grid: 'QF56', mode: 'FT8', band: '20m', dialHz: 14_074_000, audioHz: 1500, startUtcMs: Date.parse(`${day}T10:00:00Z`), endUtcMs: Date.parse(`${day}T10:01:00Z`), reportSent: -12, reportRcvd: -10 }, { id: `s${++n}`, now: 0, activation: null, callsign: '9V1NE' }),
  ...extra,
});
const LOG = [
  q('VK2LAW', '2026-10-13', { sig: 'POTA', sigInfo: 'US-1234', potaRef: 'US-1234', comment: 'nice' }),
  q('JA1KXM', '2026-10-02', { band: '40m', gridsquare: 'PM95' }),
  q('JA1KXM', '2025-10-02', { mode: 'MFSK', submode: 'FT4' }),
  q('ZL1TQK', '2026-09-30', { band: '12m', gridsquare: 'RF73' }),
  q('TA1C', '2024-01-01', { band: '2m', gridsquare: 'KN41' }),
  q('3XY1T', '2024-01-02', { gridsquare: 'IJ39' }),
  q('J5UAP', '2024-01-03', { gridsquare: 'IK21' }),
];
const found = (query: string) => LOG.filter(logSearch(query, countryOf)).map((x) => x.call);

describe('the log search', () => {
  it('finds part of a callsign, grid, reference or comment in any case, and everything for nothing', () => {
    expect(found('')).toHaveLength(LOG.length);
    expect(found('  ')).toHaveLength(LOG.length);
    expect(found('vk2')).toEqual(['VK2LAW']);
    expect(found('pm95')).toEqual(['JA1KXM']);
    expect(found('us-1234')).toEqual(['VK2LAW']);
    expect(found('NICE')).toEqual(['VK2LAW']);
    expect(found('PY')).toEqual([]);
  });

  it('finds a country, with or without its accents', () => {
    expect(found('japan')).toEqual(['JA1KXM', 'JA1KXM']);
    expect(found('new zealand')).toEqual(['ZL1TQK']);
    expect(found('turkiye')).toEqual(['TA1C']);
    expect(found('Türkiye')).toEqual(['TA1C']);
  });

  it('takes a band and a mode whole: 2m does not find 12m', () => {
    expect(found('20m')).toEqual(['VK2LAW', 'JA1KXM', '3XY1T', 'J5UAP']);
    expect(found('2m')).toEqual(['TA1C']);
    expect(found('12M')).toEqual(['ZL1TQK']);
    expect(found('ft4')).toEqual(['JA1KXM']);
    expect(found('ft8')).toHaveLength(6);
  });

  it('takes a UTC year, month or day', () => {
    expect(found('2026')).toEqual(['VK2LAW', 'JA1KXM', 'ZL1TQK']);
    expect(found('2026-10')).toEqual(['VK2LAW', 'JA1KXM']);
    expect(found('2026-10-02')).toEqual(['JA1KXM']);
  });

  it('needs every word to match', () => {
    expect(found('japan 40m')).toEqual(['JA1KXM']);
    expect(found('japan 40m 2025')).toEqual([]);
    expect(found('2024 20m guinea')).toEqual(['3XY1T', 'J5UAP']);
  });

  it('takes a name in quotes as one country, with a phone keyboard’s quotes too', () => {
    expect(found('guinea')).toEqual(['3XY1T', 'J5UAP']);
    expect(found('"Guinea"')).toEqual(['3XY1T']);
    expect(found('“Guinea” 20m')).toEqual(['3XY1T']);
    // While the closing quote is still to come.
    expect(found('"new zealand')).toEqual(['ZL1TQK']);
    expect(found('"')).toHaveLength(LOG.length);
  });

  it('follows a changed QSO and a country file that has loaded', () => {
    const before = LOG[1];
    const after = { ...before, comment: 'antenna test' };
    expect([before, after].filter(logSearch('antenna', countryOf))).toEqual([after]);
    expect([before].filter(logSearch('japan', () => null))).toEqual([]);
    expect([before].filter(logSearch('japan', countryOf))).toEqual([before]);
  });

  it('adds a word once', () => {
    expect(addWord('', '20m')).toBe('20m');
    expect(addWord('japan ', '20m')).toBe('japan 20m');
    expect(addWord('japan 20M', '20m')).toBe('japan 20M');
    expect(addWord('20m', '"New Zealand"')).toBe('20m "New Zealand"');
    expect(addWord('20m "New Zealand"', '"New Zealand"')).toBe('20m "New Zealand"');
  });
});
