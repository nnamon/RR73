/**
 * The stations on Operate's map: the senders of the decodes the list keeps, one dot each, from
 * their latest decode.
 *
 * A station stands at the grid in its messages, or the last grid it sent earlier or gave in a
 * QSO. Without one it stands in its country, by the country file, and its dot is drawn hollow. A
 * 4-character grid is 2° by 1° and a country far larger, so stations sharing one spread out by
 * their callsign, within the grid or a few degrees around the country's position.
 */

import type { DxccIndex } from '../reference/dxcc';
import { gridBounds, type LatLon } from '../reference/grid';
import type { HighlightEntry } from '../decode/highlight';
import { rowId, type Facts, type RowFacts, type SlotDecodes } from '../decode/list';
import { baseCall, looksLikeCall } from '../decode/marking';
import type { Decode } from '../decode/types';
import { bare, parseExchange, parseParts } from '../qso/messages';

export interface MapStation {
  /** Base callsign: one dot for each. */
  key: string;
  /** The callsign as last sent. */
  call: string;
  /** The latest decode, its slot and its id in the list. */
  decode: Decode;
  slotStartMs: number;
  id: string;
  /** Every id the list has for the station's decodes, so a selected row finds its dot. */
  ids: ReadonlySet<string>;
  at: LatLon;
  /** The grid it stands at, or null when only its country is known. */
  grid: string | null;
  /** The decode colour that ranks highest among its decodes, #RRGGBB, or null. */
  colour: string | null;
  /** The colour's place in the operator's order, for labels; Infinity without one. */
  rank: number;
  /** It called you in the slots kept. */
  toYou: boolean;
}

/** Remembers the last grid each station sent, by base callsign, so a dot stays put once its CQ has scrolled away. */
export class GridMemory {
  private readonly grids = new Map<string, string>();

  constructor(private readonly limit = 5000) {}

  learn(call: string, grid: string) {
    const key = baseCall(bare(call));
    // The latest goes last, so the oldest leaves first.
    this.grids.delete(key);
    this.grids.set(key, grid);
    if (this.grids.size > this.limit) this.grids.delete(this.grids.keys().next().value!);
  }

  get(call: string): string | null {
    return this.grids.get(baseCall(bare(call))) ?? null;
  }
}

/** Two numbers from −1 to 1 that a callsign always gives. */
export function spread(call: string): [number, number] {
  let h = 2166136261;
  for (let i = 0; i < call.length; i++) h = Math.imul(h ^ call.charCodeAt(i), 16777619);
  const a = ((h >>> 0) % 1000) / 999;
  const b = ((Math.imul(h, 48271) >>> 0) % 1000) / 999;
  return [2 * a - 1, 2 * b - 1];
}

/** A place inside a grid for `call`: its middle, spread over most of a 4-character grid. */
export function inGrid(grid: string, call: string): LatLon | null {
  const b = gridBounds(grid);
  if (!b) return null;
  const [u, v] = spread(call);
  const w = grid.trim().length > 4 ? 0 : 0.35;
  return { lat: (b.south + b.north) / 2 + v * w * (b.north - b.south), lon: (b.west + b.east) / 2 + u * w * (b.east - b.west) };
}

/** A place near a country's position for `call`, up to 2° away. */
export function inCountry(countries: DxccIndex | null, call: string): LatLon | null {
  const r = countries?.lookup(call);
  if (!r?.found) return null;
  const [u, v] = spread(call);
  const lat = Math.min(89, Math.max(-89, r.lat + 2 * v));
  return { lat, lon: ((r.lon + (2 * u) / Math.max(0.3, Math.cos((lat * Math.PI) / 180)) + 540) % 360) - 180 };
}

/** Who sent a decode, with the grid it gave; read once for each decode while it lives. */
const read = new WeakMap<Decode, { call: string; key: string; grid: string | null } | null>();
function sender(d: Decode) {
  let r = read.get(d);
  if (r === undefined) {
    const ex = parseExchange(d.text);
    const from = ex.from ?? parseParts(d.text)[0].from;
    const call = from ? bare(from) : '';
    r = looksLikeCall(call) ? { call, key: baseCall(call), grid: ex.grid } : null;
    read.set(d, r);
  }
  return r;
}

export interface StationSources {
  facts: Facts;
  /** The rows the list shows: its filter and Hide worked. */
  shows: (f: RowFacts) => boolean;
  /** The base callsign of the station being worked: on the map whatever the filter. */
  keep: string | null;
  entries: readonly HighlightEntry[];
  /** Grids sent earlier. */
  memory: GridMemory;
  /** The grid of a station in the log, by base callsign. */
  logged: (key: string) => string | null;
  countries: DxccIndex | null;
  /** The operator's callsign: its own decodes make no dot. */
  myCall: string;
}

/** The stations in `slots` (newest first) that the list shows and that have a place, newest first. */
export function mapStations(slots: readonly SlotDecodes[], s: StationSources): MapStation[] {
  const me = baseCall(s.myCall.trim().toUpperCase());
  const order = new Map(s.entries.map((e, i) => [e.id, i]));
  const found = new Map<string, Omit<MapStation, 'at' | 'grid' | 'ids'> & { ids: Set<string>; heard: string | null }>();
  for (const slot of slots) {
    slot.decodes.forEach((d, i) => {
      const from = sender(d);
      if (!from || from.key === me) return;
      const had = found.get(from.key);
      if (had && !had.heard && from.grid) had.heard = from.grid;
      const facts = s.facts(d);
      if (!s.shows(facts) && from.key !== s.keep) return;
      const id = rowId(slot.startUtcMs, i);
      const rank = facts.row.hl ? (order.get(facts.row.hl) ?? Infinity) : Infinity;
      if (!had) {
        found.set(from.key, {
          key: from.key,
          call: from.call,
          decode: d,
          slotStartMs: slot.startUtcMs,
          id,
          ids: new Set([id]),
          heard: from.grid,
          colour: Number.isFinite(rank) ? s.entries[rank].colour : null,
          rank,
          toYou: facts.toYou,
        });
        return;
      }
      had.ids.add(id);
      had.toYou ||= facts.toYou;
      if (rank < had.rank) {
        had.rank = rank;
        had.colour = s.entries[rank].colour;
      }
    });
  }
  const out: MapStation[] = [];
  for (const { heard, ...m } of found.values()) {
    const grid = heard ?? s.memory.get(m.key) ?? s.logged(m.key);
    const at = (grid ? inGrid(grid, m.key) : null) ?? inCountry(s.countries, m.call);
    if (at) out.push({ ...m, grid: grid && gridBounds(grid) ? grid : null, at });
  }
  return out;
}

const learned = new WeakMap<GridMemory, WeakSet<SlotDecodes>>();

/** Adds the grids sent in `slots` (newest first) to `memory`, each slot once, oldest first so the latest stays. */
export function learnGrids(slots: readonly SlotDecodes[], memory: GridMemory) {
  let done = learned.get(memory);
  if (!done) learned.set(memory, (done = new WeakSet()));
  for (let i = slots.length - 1; i >= 0; i--) {
    if (done.has(slots[i])) continue;
    done.add(slots[i]);
    for (const d of slots[i].decodes) {
      const from = sender(d);
      if (from?.grid) memory.learn(from.key, from.grid);
    }
  }
}
