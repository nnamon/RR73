/**
 * The station map's projection: azimuthal equidistant around the operator. Distances and bearings
 * from the centre are true, so a great circle from the station is a straight line and the range
 * rings are circles.
 *
 * Map coordinates are radians of great-circle distance from the centre, x to the east and y to
 * the south, as a canvas draws them. The whole Earth is a disc of radius π whose edge is the
 * antipode.
 */

import { EARTH_RADIUS_KM, type LatLon } from '../reference/grid';

const RAD = Math.PI / 180;

/** What an outline is drawn into: a Path2D, or a recorder in the tests. */
export interface PathSink {
  moveTo(x: number, y: number): void;
  lineTo(x: number, y: number): void;
  closePath(): void;
}

/** Lines of points as unit vectors, x y z one after another; line i runs from starts[i] to starts[i + 1], in points. */
export interface Lines {
  xyz: Float64Array;
  starts: Uint32Array;
}

/** The unit vector of a position. */
export function unitVector(lat: number, lon: number): [number, number, number] {
  const φ = lat * RAD;
  const λ = lon * RAD;
  return [Math.cos(φ) * Math.cos(λ), Math.cos(φ) * Math.sin(λ), Math.sin(φ)];
}

/** Lines from positions. */
export function toLines(lines: readonly (readonly LatLon[])[]): Lines {
  const starts = new Uint32Array(lines.length + 1);
  lines.forEach((l, i) => (starts[i + 1] = starts[i] + l.length));
  const xyz = new Float64Array(starts[lines.length] * 3);
  let at = 0;
  for (const l of lines)
    for (const p of l) {
      xyz.set(unitVector(p.lat, p.lon), at);
      at += 3;
    }
  return { xyz, starts };
}

/** Longest step drawn as one straight line, radians on the map: longer ones follow the great circle between their ends. */
const MAX_STEP = 0.12;
/**
 * Halvings of a step that is too long. What is still too long after them passes the antipode, which
 * is the disc's whole edge, within a few hundred metres: it runs along the edge.
 */
const MAX_DEPTH = 7;
/**
 * A ring that holds the antipode runs the other way round here and encloses everything but its
 * region: an area of at least this many square map units (the disc has 31). An islet that rounding
 * has turned inside out runs the wrong way too, at a thousandth of that, and changes nothing.
 */
const INSIDE_OUT = 1;

export class Projection {
  private readonly up: [number, number, number];
  private readonly east: [number, number, number];
  private readonly north: [number, number, number];

  constructor(readonly centre: LatLon) {
    const φ = centre.lat * RAD;
    const λ = centre.lon * RAD;
    this.up = unitVector(centre.lat, centre.lon);
    this.east = [-Math.sin(λ), Math.cos(λ), 0];
    this.north = [-Math.sin(φ) * Math.cos(λ), -Math.sin(φ) * Math.sin(λ), Math.cos(φ)];
  }

  /** Where a unit vector falls on the map. */
  private place(x: number, y: number, z: number): [number, number] {
    const e = x * this.east[0] + y * this.east[1] + z * this.east[2];
    const n = x * this.north[0] + y * this.north[1] + z * this.north[2];
    const u = x * this.up[0] + y * this.up[1] + z * this.up[2];
    const h = Math.hypot(e, n);
    // The antipode is the whole edge: any point of it will do.
    if (h < 1e-12) return u > 0 ? [0, 0] : [Math.PI, 0];
    const f = Math.atan2(h, u) / h;
    return [e * f, -n * f];
  }

  /** Where a position falls on the map. */
  forward(p: LatLon): [number, number] {
    return this.place(...unitVector(p.lat, p.lon));
  }

  /** The position at a point of the map; null off its edge. */
  inverse(x: number, y: number): LatLon | null {
    const r = Math.hypot(x, y);
    if (r > Math.PI) return null;
    if (r < 1e-12) return { ...this.centre };
    const s = Math.sin(r) / r;
    const c = Math.cos(r);
    const v = [0, 1, 2].map((i) => c * this.up[i] + s * (x * this.east[i] - y * this.north[i]));
    return { lat: Math.asin(Math.min(1, Math.max(-1, v[2]))) / RAD, lon: Math.atan2(v[1], v[0]) / RAD };
  }

  /**
   * Draws `lines` into `sink`. A closed line is a ring with its region to its left. A region that
   * holds the antipode covers the outside of its outline here, so with an even-odd fill the
   * caller adds the disc's edge when the answer is true: an odd number of rings are inside out.
   */
  trace(lines: Lines, closed: boolean, sink: PathSink): boolean {
    const { xyz, starts } = lines;
    let flipped = false;
    for (let i = 0; i + 1 < starts.length; i++) {
      const from = starts[i] * 3;
      const to = starts[i + 1] * 3;
      if (to - from < 6) continue;
      let [ax, ay, az] = [xyz[from], xyz[from + 1], xyz[from + 2]];
      let a = this.place(ax, ay, az);
      const first = { x: ax, y: ay, z: az, at: a };
      let area = 0;
      sink.moveTo(a[0], a[1]);
      const line = (b: [number, number]) => {
        sink.lineTo(b[0], b[1]);
        area += a[0] * b[1] - b[0] * a[1];
        a = b;
      };
      for (let j = from + 3; j < to; j += 3) {
        const [bx, by, bz] = [xyz[j], xyz[j + 1], xyz[j + 2]];
        this.step(ax, ay, az, a, bx, by, bz, this.place(bx, by, bz), MAX_DEPTH, line);
        [ax, ay, az] = [bx, by, bz];
      }
      if (!closed) continue;
      this.step(ax, ay, az, a, first.x, first.y, first.z, first.at, MAX_DEPTH, line);
      sink.closePath();
      if (area / 2 > INSIDE_OUT) flipped = !flipped;
    }
    return flipped;
  }

  private step(ax: number, ay: number, az: number, a: [number, number], bx: number, by: number, bz: number, b: [number, number], depth: number, line: (b: [number, number]) => void) {
    if (Math.hypot(b[0] - a[0], b[1] - a[1]) > MAX_STEP) {
      if (depth === 0) return this.alongEdge(a, b, line);
      const [mx, my, mz] = [ax + bx, ay + by, az + bz];
      const l = Math.hypot(mx, my, mz);
      if (l > 1e-9) {
        const m = this.place(mx / l, my / l, mz / l);
        this.step(ax, ay, az, a, mx / l, my / l, mz / l, m, depth - 1, line);
        this.step(mx / l, my / l, mz / l, m, bx, by, bz, b, depth - 1, line);
        return;
      }
    }
    line(b);
  }

  /** From `a` to `b`, both at the edge: a great circle turns by less than half a turn around the centre, so the shorter way round is its own. */
  private alongEdge(a: [number, number], b: [number, number], line: (b: [number, number]) => void) {
    const turn = Math.atan2(a[0] * b[1] - a[1] * b[0], a[0] * b[0] + a[1] * b[1]);
    const n = Math.ceil((Math.abs(turn) * Math.PI) / MAX_STEP);
    const from = Math.atan2(a[1], a[0]);
    const [ra, rb] = [Math.hypot(...a), Math.hypot(...b)];
    for (let i = 1; i < n; i++) {
      const r = ra + ((rb - ra) * i) / n;
      const angle = from + (turn * i) / n;
      line([r * Math.cos(angle), r * Math.sin(angle)]);
    }
    line(b);
  }
}

/** The circle `radiusDeg` around a position, as a ring with the inside to its left. */
export function capRing(centre: LatLon, radiusDeg: number, points = 120): Lines {
  const p = new Projection(centre);
  const r = radiusDeg * RAD;
  const ring: LatLon[] = [];
  // Counter-clockwise as seen from above, x east and y south.
  for (let i = 0; i < points; i++) {
    const a = (2 * Math.PI * i) / points;
    ring.push(p.inverse(r * Math.cos(a), -r * Math.sin(a))!);
  }
  return toLines([ring]);
}

/** Kilometres to map units. */
export const kmToMap = (km: number): number => km / EARTH_RADIUS_KM;
/** Half the Earth's circumference, km: the distance to the antipode. */
export const HALF_WAY_KM = Math.PI * EARTH_RADIUS_KM;
