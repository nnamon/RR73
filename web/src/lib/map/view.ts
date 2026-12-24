/**
 * What part of the map shows: the scale, and where the operator sits in the frame. By itself the
 * map keeps the operator in the middle and takes the smallest range that fits every station;
 * dragging and zooming take over until it is put back.
 */

import { HALF_WAY_KM, kmToMap } from './project';

export interface View {
  /** Pixels per map unit (a radian of distance). */
  k: number;
  /** Where the operator sits, px from the top left. */
  x: number;
  y: number;
}

export interface Frame {
  width: number;
  height: number;
}

/** The ranges the map takes by itself, km to the nearer edge. */
export const RANGES_KM: readonly number[] = [1000, 1500, 2000, 3000, 4000, 5000, 6000, 8000, 10_000, 12_500, 15_000, HALF_WAY_KM];
/** Closest zoom, km to the nearer edge. */
const MIN_RANGE_KM = 400;
/** Room kept for a dot and its label at the edges, px. */
const MARGIN = 18;
/** The same around a path from the operator to one station, px: the callsign stands beside its dot. */
const PATH_MARGIN = 28;
/** Room left around the whole Earth, px, so that its rim stays off the edges. */
const RIM = 4;

const half = (f: Frame) => Math.max(1, Math.min(f.width, f.height) / 2);
const scaleFor = (f: Frame, km: number) => (km === HALF_WAY_KM ? Math.max(1, half(f) - RIM) : half(f)) / kmToMap(km);

/** The view centred on the operator that shows every point (map units), at the smallest of RANGES_KM; `least` km with none. */
export function fitView(points: readonly (readonly [number, number])[], f: Frame, least = 5000): View {
  const [w, h] = [Math.max(1, f.width / 2 - MARGIN), Math.max(1, f.height / 2 - MARGIN)];
  const fits = (k: number) => points.every(([x, y]) => Math.abs(x) * k <= w && Math.abs(y) * k <= h);
  const from = points.length ? 0 : RANGES_KM.findIndex((r) => r >= least);
  const range = RANGES_KM.slice(from).find((r) => fits(scaleFor(f, r))) ?? HALF_WAY_KM;
  return { k: scaleFor(f, range), x: f.width / 2, y: f.height / 2 };
}

/** The view that shows the operator and one point (map units) as close as both fit, the middle of the path in the middle of the frame. */
export function fitPath([x, y]: readonly [number, number], f: Frame): View {
  const room = (px: number, d: number) => (d ? Math.max(1, px - 2 * PATH_MARGIN) / Math.abs(d) : Infinity);
  const k = Math.min(room(f.width, x), room(f.height, y), scaleFor(f, RANGES_KM[0]));
  return { k, x: f.width / 2 - (x * k) / 2, y: f.height / 2 - (y * k) / 2 };
}

/** The view kept in bounds: no further out than the whole Earth, and some of the Earth always in the middle. */
export function clampView(v: View, f: Frame): View {
  const k = Math.min(Math.max(v.k, scaleFor(f, HALF_WAY_KM)), scaleFor(f, MIN_RANGE_KM));
  const reach = Math.PI * k;
  const dx = v.x - f.width / 2;
  const dy = v.y - f.height / 2;
  const d = Math.hypot(dx, dy);
  if (d <= reach) return { ...v, k };
  return { k, x: f.width / 2 + (dx * reach) / d, y: f.height / 2 + (dy * reach) / d };
}

/** Zoomed by `factor` around a point of the screen, which keeps its place. */
export function zoomAt(v: View, factor: number, px: number, py: number, f: Frame): View {
  const k = clampView({ ...v, k: v.k * factor }, f).k;
  const by = k / v.k;
  return clampView({ k, x: px + (v.x - px) * by, y: py + (v.y - py) * by }, f);
}

/** The rings to draw, km: round steps, two to five of them in view. */
export function ringSteps(v: View, f: Frame): number[] {
  const edge = Math.hypot(Math.max(v.x, f.width - v.x), Math.max(v.y, f.height - v.y)) / v.k / kmToMap(1);
  const near = half(f) / v.k / kmToMap(1);
  const step = [250, 500, 1000, 2500, 5000].find((s) => near / s <= 3) ?? 5000;
  const out: number[] = [];
  for (let km = step; km < Math.min(edge, HALF_WAY_KM - 100); km += step) out.push(km);
  return out;
}
