import { describe, expect, it } from 'vitest';
import { HALF_WAY_KM, kmToMap } from './project';
import { clampView, fitPath, fitView, ringSteps, zoomAt, type Frame, type View } from './view';

const F: Frame = { width: 393, height: 480 };
const rangeKm = (v: View, f = F) => Math.min(f.width, f.height) / 2 / v.k / kmToMap(1);
const p = (eastKm: number, southKm: number): [number, number] => [kmToMap(eastKm), kmToMap(southKm)];

describe('the map view', () => {
  it('takes the smallest range that shows every station', () => {
    expect(rangeKm(fitView([p(300, 0), p(0, -700)], F))).toBeCloseTo(1000, 6);
    // The frame is taller than wide: 2200 km north fits at 2000 km to the nearer edge, and 2200 km east does not.
    expect(rangeKm(fitView([p(0, -2200)], F))).toBeCloseTo(2000, 6);
    expect(rangeKm(fitView([p(2200, 0)], F))).toBeCloseTo(3000, 6);
    // The whole Earth, with 4 px around it.
    const all = fitView([p(300, 0), p(-15_800, 0)], F);
    expect(all.k * Math.PI).toBeCloseTo(393 / 2 - 4, 6);
    expect(clampView({ ...all, k: all.k / 2 }, F).k).toBeCloseTo(all.k, 9);
    for (const v of [fitView([p(300, 0)], F), fitView([p(-19_000, 0)], F)]) expect([v.x, v.y]).toEqual([196.5, 240]);
  });

  it('starts at 5000 km with no stations, and never divides by an empty frame', () => {
    expect(rangeKm(fitView([], F))).toBeCloseTo(5000, 6);
    expect(Number.isFinite(fitView([p(900, 0)], { width: 0, height: 0 }).k)).toBe(true);
  });

  it('shows a path as large as both ends fit, with its middle in the middle', () => {
    const f: Frame = { width: 360, height: 160 };
    for (const [e, s] of [[5000, -1500], [-200, 9000], [0, 18_000], [12_000, 100], [-30, 4], [0, 0]]) {
      const at = p(e, s);
      const v = fitPath(at, f);
      const [ax, ay] = [v.x + at[0] * v.k, v.y + at[1] * v.k];
      expect((ax + v.x) / 2).toBeCloseTo(180, 6);
      expect((ay + v.y) / 2).toBeCloseTo(80, 6);
      for (const [x, y] of [[ax, ay], [v.x, v.y]]) expect(x >= 28 - 1e-6 && x <= 332 + 1e-6 && y >= 28 - 1e-6 && y <= 132 + 1e-6, `${e} ${s}`).toBe(true);
      // Either the path fills the frame one way, or the view is at its closest.
      const full = Math.abs(ax - v.x) > 303.9 || Math.abs(ay - v.y) > 103.9;
      expect(full || Math.abs(rangeKm(v, f) - 1000) < 1e-6, `${e} ${s}`).toBe(true);
    }
  });

  it('zooms around a point, which keeps its place', () => {
    const v = fitView([p(9000, 0)], F);
    const z = zoomAt(v, 2, 300, 100, F);
    expect(z.k).toBeCloseTo(v.k * 2, 9);
    expect((300 - z.x) / z.k).toBeCloseTo((300 - v.x) / v.k, 9);
    expect((100 - z.y) / z.k).toBeCloseTo((100 - v.y) / v.k, 9);
  });

  it('stops at the whole Earth and at 400 km, and keeps some of the Earth in the middle', () => {
    const v = fitView([p(9000, 0)], F);
    expect(zoomAt(v, 0.001, 0, 0, F).k * Math.PI).toBeCloseTo(393 / 2 - 4, 6);
    expect(rangeKm(zoomAt(v, 1000, 200, 200, F))).toBeCloseTo(400, 6);
    const far = clampView({ ...v, x: 10_000, y: 240 }, F);
    expect(far.x - F.width / 2).toBeCloseTo(Math.PI * v.k, 6);
    expect(clampView(v, F)).toEqual(v);
  });

  it('draws two to five rings on round distances', () => {
    for (const km of [400, 1000, 2000, 3000, 5000, 8000, 10_000, 15_000, HALF_WAY_KM]) {
      const v = clampView({ k: Math.min(F.width, F.height) / 2 / kmToMap(km), x: 196.5, y: 240 }, F);
      const near = ringSteps(v, F).filter((r) => r <= km * 1.001);
      expect(near.length, `${km} km`).toBeGreaterThanOrEqual(1);
      expect(near.length, `${km} km`).toBeLessThanOrEqual(4);
    }
    expect(ringSteps(fitView([p(9000, 0)], F), F).slice(0, 2)).toEqual([5000, 10_000]);
  });
});
