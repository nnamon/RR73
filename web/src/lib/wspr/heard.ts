/**
 * The stations of WSPR's map: one for each callsign in the slots Operate keeps, from its latest
 * spot, at the grid it sent or in its country.
 */

import { baseCall } from '../decode/marking';
import { inCountry, inGrid } from '../map/stations';
import type { DxccIndex } from '../reference/dxcc';
import type { LatLon } from '../reference/grid';
import type { Spot } from './spots';

export interface HeardStation {
  /** Base callsign. */
  key: string;
  /** Its latest spot. */
  spot: Spot;
  at: LatLon;
  /** Ids of all its spots, so a selected row finds its dot. */
  ids: ReadonlySet<string>;
}

/** Stations from slots newest first, less the operator's own and those with no known place. */
export function heardStations(slots: readonly { spots: readonly Spot[] }[], countries: DxccIndex | null): HeardStation[] {
  const seen = new Map<string, { spot: Spot; ids: Set<string> }>();
  for (const slot of slots)
    for (const s of slot.spots) {
      if (!s.call || s.mine) continue;
      const key = baseCall(s.call);
      const had = seen.get(key);
      if (had) had.ids.add(s.id);
      else seen.set(key, { spot: s, ids: new Set([s.id]) });
    }
  const out: HeardStation[] = [];
  for (const [key, { spot, ids }] of seen) {
    const at = (spot.grid ? inGrid(spot.grid, key) : null) ?? inCountry(countries, spot.call!);
    if (at) out.push({ key, spot, at, ids });
  }
  return out;
}
