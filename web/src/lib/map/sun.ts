/**
 * Where the sun stands, for the map's night: the low-precision formulas of the Astronomical
 * Almanac (page C5), good to about 0.01° between 1950 and 2050.
 */

import type { LatLon } from '../reference/grid';

const RAD = Math.PI / 180;
const J2000 = Date.UTC(2000, 0, 1, 12);

const wrap = (deg: number) => ((((deg + 180) % 360) + 360) % 360) - 180;

/** The point with the sun overhead at `ms`, UTC. */
export function subsolarPoint(ms: number): LatLon {
  const n = (ms - J2000) / 86_400_000;
  const meanLon = 280.46 + 0.9856474 * n;
  const g = (357.528 + 0.9856003 * n) * RAD;
  const λ = (meanLon + 1.915 * Math.sin(g) + 0.02 * Math.sin(2 * g)) * RAD;
  const ε = (23.439 - 0.0000004 * n) * RAD;
  const ra = Math.atan2(Math.cos(ε) * Math.sin(λ), Math.cos(λ)) / RAD;
  const gmst = 15 * (18.697374558 + 24.06570982441908 * n);
  return { lat: Math.asin(Math.sin(ε) * Math.sin(λ)) / RAD, lon: wrap(ra - gmst) };
}

/** The point with the sun straight below: the middle of the night. */
export function midnightPoint(ms: number): LatLon {
  const s = subsolarPoint(ms);
  return { lat: -s.lat, lon: wrap(s.lon + 180) };
}
