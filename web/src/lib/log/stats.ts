/**
 * The log in numbers, for Log › Statistics: totals, then QSOs by band, mode, country, day and
 * hour, the grids worked and the farthest QSO. Pure functions of the QSOs shown.
 */

import { baseCall } from '../decode/marking';
import { bandEdges } from './bandplan';
import { displayMode } from './qso';
import type { Qso } from './types';
import { displayName, type DxccIndex } from '../reference';
import { gridPath } from '../reference/grid';

export interface Count {
  /** What a search takes for it: "20m", "FT8". */
  word: string;
  label: string;
  qsos: number;
}

export interface CountryCount extends Count {
  /** Bands worked, lowest frequency first. */
  bands: string[];
}

export interface TimeBar {
  /** "2026", "2026-10" or "2026-10-13", as a search takes it. */
  key: string;
  label: string;
  qsos: number;
}

export interface LogStats {
  qsos: number;
  /** Base callsigns. */
  calls: number;
  /** DXCC entities. */
  countries: number;
  /** 4-character grids. */
  grids: string[];
  /** CQ zones, of 40. */
  zones: number;
  continents: number;
  bands: (Count & { countries: number })[];
  modes: Count[];
  byCountry: CountryCount[];
  /** QSOs that started in each UTC hour. */
  hours: number[];
  /** QSOs in each day, month or year from the first to the last, empty ones included. */
  time: { unit: 'day' | 'month' | 'year'; bars: TimeBar[] };
  farthest: { qso: Qso; km: number } | null;
}

interface Place {
  key: string;
  name: string;
  cqZone: number;
  continent: string;
}

const places = new WeakMap<DxccIndex, Map<string, Place | null>>();

/** Where a callsign is, looked up once for each country file. */
export function placeOf(countries: DxccIndex | null, call: string): Place | null {
  if (!countries) return null;
  let known = places.get(countries);
  if (!known) places.set(countries, (known = new Map()));
  let p = known.get(call);
  if (p === undefined) {
    const r = countries.lookup(call);
    known.set(call, (p = r.found ? { key: String(r.dxcc ?? r.dxccEntity), name: displayName(r.dxccEntity), cqZone: r.cqZone, continent: r.continent } : null));
  }
  return p;
}

const DAY_MS = 86_400_000;
const monthName = (ms: number) => new Date(ms).toLocaleDateString('en-GB', { month: 'short', year: 'numeric', timeZone: 'UTC' });
const dayName = (ms: number) => new Date(ms).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });

/** Days up to a month, months up to 3 years, else years. */
function timeline(qsos: readonly Qso[]): LogStats['time'] {
  if (!qsos.length) return { unit: 'day', bars: [] };
  let first = Infinity;
  let last = -Infinity;
  for (const q of qsos) {
    if (q.start < first) first = q.start;
    if (q.start > last) last = q.start;
  }
  const [a, b] = [new Date(first), new Date(last)];
  const months = (b.getUTCFullYear() - a.getUTCFullYear()) * 12 + b.getUTCMonth() - a.getUTCMonth() + 1;
  const days = Math.floor(last / DAY_MS) - Math.floor(first / DAY_MS) + 1;
  const unit = days <= 31 ? 'day' : months <= 36 ? 'month' : 'year';
  const width = { day: 10, month: 7, year: 4 }[unit];
  const count = new Map<string, number>();
  for (const q of qsos) {
    const key = new Date(q.start).toISOString().slice(0, width);
    count.set(key, (count.get(key) ?? 0) + 1);
  }
  const bars: TimeBar[] = [];
  const add = (ms: number, label: string) => {
    const key = new Date(ms).toISOString().slice(0, width);
    bars.push({ key, label, qsos: count.get(key) ?? 0 });
  };
  if (unit === 'day') for (let i = 0; i < days; i++) add((Math.floor(first / DAY_MS) + i) * DAY_MS, dayName((Math.floor(first / DAY_MS) + i) * DAY_MS));
  if (unit === 'month')
    for (let i = 0; i < months; i++) {
      const ms = Date.UTC(a.getUTCFullYear(), a.getUTCMonth() + i, 1);
      add(ms, monthName(ms));
    }
  if (unit === 'year') for (let y = a.getUTCFullYear(); y <= b.getUTCFullYear(); y++) add(Date.UTC(y, 0, 1), String(y));
  return { unit, bars };
}

const lowEdge = (band: string) => bandEdges(band)?.[0] ?? Number.MAX_SAFE_INTEGER;
const byBand = (a: string, b: string) => lowEdge(a) - lowEdge(b) || a.localeCompare(b);

/** `myGrid` places the operator for QSOs that carry no grid of their own. */
export function logStats(qsos: readonly Qso[], countries: DxccIndex | null, myGrid: string): LogStats {
  const calls = new Set<string>();
  const grids = new Set<string>();
  const zones = new Set<number>();
  const continents = new Set<string>();
  const hours = Array.from({ length: 24 }, () => 0);
  const bands = new Map<string, { qsos: number; countries: Set<string> }>();
  const modes = new Map<string, number>();
  const where = new Map<string, { name: string; qsos: number; bands: Set<string> }>();
  const far = new Map<string, number>();
  let farthest: LogStats['farthest'] = null;

  for (const q of qsos) {
    calls.add(baseCall(q.call));
    hours[Math.floor((((q.start % DAY_MS) + DAY_MS) % DAY_MS) / 3_600_000)]++;
    const band = q.band.toLowerCase();
    let b = bands.get(band);
    if (!b) bands.set(band, (b = { qsos: 0, countries: new Set() }));
    b.qsos++;
    const mode = displayMode(q).toUpperCase();
    modes.set(mode, (modes.get(mode) ?? 0) + 1);
    const p = placeOf(countries, q.call);
    if (p) {
      b.countries.add(p.key);
      zones.add(p.cqZone);
      continents.add(p.continent);
      let w = where.get(p.key);
      if (!w) where.set(p.key, (w = { name: p.name, qsos: 0, bands: new Set() }));
      w.qsos++;
      w.bands.add(band);
    }
    const grid = q.gridsquare.trim();
    if (/^[A-R]{2}\d{2}/i.test(grid)) {
      grids.add(grid.slice(0, 4).toUpperCase());
      const pair = `${q.myGridsquare || myGrid} ${grid}`;
      let km = far.get(pair);
      if (km === undefined) far.set(pair, (km = gridPath(q.myGridsquare || myGrid, grid)?.km ?? -1));
      if (km > (farthest?.km ?? 0)) farthest = { qso: q, km };
    }
  }

  const names = [...where.values()].map((w) => w.name);
  /** A country as a search word: in quotes when the bare name would match more than it. */
  const word = (name: string) => (name.includes(' ') || names.some((n) => n !== name && n.toUpperCase().includes(name.toUpperCase())) ? `"${name}"` : name);
  return {
    qsos: qsos.length,
    calls: calls.size,
    countries: where.size,
    grids: [...grids].sort(),
    zones: zones.size,
    continents: continents.size,
    bands: [...bands].sort(([a], [b]) => byBand(a, b)).map(([label, b]) => ({ word: label, label, qsos: b.qsos, countries: b.countries.size })),
    modes: [...modes].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).map(([label, n]) => ({ word: label, label, qsos: n })),
    byCountry: [...where.values()].sort((a, b) => b.qsos - a.qsos || a.name.localeCompare(b.name)).map((w) => ({ word: word(w.name), label: w.name, qsos: w.qsos, bands: [...w.bands].sort(byBand) })),
    hours,
    time: timeline(qsos),
    farthest,
  };
}
