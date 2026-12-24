#!/usr/bin/env node
// Writes web/src/lib/map/land-data.ts, the coastlines and borders of the station map, from
// Natural Earth's 1:50m land and land boundary lines (public domain, naturalearthdata.com).
//
//   docker compose run --rm node node tools/refdata/land.mjs <directory>
//
// <directory> holds ne_50m_land.geojson and ne_50m_admin_0_boundary_lines_land.geojson from
// https://github.com/nvkelso/natural-earth-vector (geojson/). The outlines change rarely, so the
// written file is committed and no build downloads them.
//
// Each line is simplified to within TOLERANCE degrees of the original, rounded to 1/UNITS
// degree and stored as differences from point to point. Every ring runs with its own region to its
// left, holes included, which the projection relies on (web/src/lib/map/project.ts). An islet too
// small for the steps becomes a square one step wide, so it still shows.

import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

export const LAND_FILE = new URL('../../web/src/lib/map/land-data.ts', import.meta.url);
/** Steps per degree in the file: 1/20 degree is 5.6 km. */
export const UNITS = 20;
const TOLERANCE = 0.06;
const MIN_AREA = 0.02;

const cos = (lat) => Math.max(0.15, Math.cos((lat * Math.PI) / 180));

/** Distance from p to the segment a to b, degrees of latitude, with longitudes scaled at p. */
function distance(p, a, b) {
  const k = cos(p[1]);
  const [ax, ay] = [(a[0] - p[0]) * k, a[1] - p[1]];
  const [bx, by] = [(b[0] - p[0]) * k, b[1] - p[1]];
  const [dx, dy] = [bx - ax, by - ay];
  const l2 = dx * dx + dy * dy;
  const t = l2 ? Math.min(1, Math.max(0, -(ax * dx + ay * dy) / l2)) : 0;
  return Math.hypot(ax + t * dx, ay + t * dy);
}

/** Douglas-Peucker, keeping the ends. */
export function simplify(points, tolerance = TOLERANCE) {
  const keep = new Uint8Array(points.length);
  keep[0] = keep[points.length - 1] = 1;
  const stack = [[0, points.length - 1]];
  while (stack.length) {
    const [i, j] = stack.pop();
    let far = -1;
    let at = tolerance;
    for (let k = i + 1; k < j; k++) {
      const d = distance(points[k], points[i], points[j]);
      if (d > at) [far, at] = [k, d];
    }
    if (far < 0) continue;
    keep[far] = 1;
    stack.push([i, far], [far, j]);
  }
  return points.filter((_, i) => keep[i]);
}

const area = (r) => r.reduce((s, p, i) => s + p[0] * r[(i + 1) % r.length][1] - r[(i + 1) % r.length][0] * p[1], 0) / 2;

/** A ring without its closing point, its seam at the South Pole removed, its region to its left. */
export function ring(coords) {
  let r = coords.slice(0, -1);
  // Antarctica's outline runs down the 180th meridian to the pole and back: without those points
  // it closes across the meridian, around the pole.
  const polar = r.some((p) => p[1] <= -89.99);
  if (polar) {
    const at = r.findIndex((p) => p[1] <= -89.99);
    r = [...r.slice(at), ...r.slice(0, at)].filter((p) => p[1] > -89.99);
    // Westwards, the pole is on the left.
    if (r[0][0] < r[r.length - 1][0]) r.reverse();
    return { points: r, polar };
  }
  if (area(r) < 0) r.reverse();
  return { points: r, polar };
}

const quantise = (p) => [Math.round(p[0] * UNITS), Math.round(p[1] * UNITS)];

function dedupe(points, closed) {
  const out = points.filter((p, i) => !i || p[0] !== points[i - 1][0] || p[1] !== points[i - 1][1]);
  while (closed && out.length > 1 && out[0][0] === out[out.length - 1][0] && out[0][1] === out[out.length - 1][1]) out.pop();
  return out;
}

/** Differences as zigzag varints: a count, then the first point and each step. */
export function encode(lines) {
  const bytes = [];
  const varint = (n) => {
    let v = n < 0 ? -2 * n - 1 : 2 * n;
    while (v > 127) {
      bytes.push((v & 127) | 128);
      v = Math.floor(v / 128);
    }
    bytes.push(v);
  };
  for (const line of lines) {
    varint(line.length);
    let [x, y] = [0, 0];
    for (const [px, py] of line) {
      varint(px - x);
      varint(py - y);
      [x, y] = [px, py];
    }
  }
  return Buffer.from(bytes).toString('base64');
}

export function convert(land, borders) {
  const polygons = [];
  for (const f of land.features) polygons.push(...(f.geometry.type === 'Polygon' ? [f.geometry.coordinates] : f.geometry.coordinates));
  const rings = [];
  let dropped = 0;
  for (const poly of polygons)
    poly.forEach((coords, i) => {
      const { points, polar } = ring(coords);
      const small = !polar && Math.abs(area(points)) < MIN_AREA;
      if (small && i > 0) return void dropped++;
      const closed = polar ? points : [...points, points[0]];
      let q = dedupe(simplify(closed, small ? TOLERANCE / 3 : TOLERANCE).map(quantise), !polar);
      if (q.length < 3 || !area(q)) {
        if (i > 0) return void dropped++;
        // An islet: one step square around its middle.
        const [x, y] = quantise([(Math.min(...points.map((p) => p[0])) + Math.max(...points.map((p) => p[0]))) / 2, (Math.min(...points.map((p) => p[1])) + Math.max(...points.map((p) => p[1]))) / 2]);
        q = [[x, y], [x + 1, y], [x + 1, y + 1], [x, y + 1]];
      }
      // Rounding can turn a thin islet inside out.
      if (!polar && area(q) < 0) q.reverse();
      rings.push(q);
    });
  const lines = [];
  for (const f of borders.features) {
    for (const l of f.geometry.type === 'LineString' ? [f.geometry.coordinates] : f.geometry.coordinates) {
      const q = dedupe(simplify(l).map(quantise), false);
      if (q.length > 1) lines.push(q);
    }
  }
  return { rings, lines, dropped };
}

function main() {
  const dir = process.argv[2];
  if (!dir) throw new Error('usage: land.mjs <directory with the Natural Earth files>');
  const read = (n) => JSON.parse(readFileSync(join(dir, `${n}.geojson`), 'utf8'));
  const { rings, lines, dropped } = convert(read('ne_50m_land'), read('ne_50m_admin_0_boundary_lines_land'));
  const points = (l) => l.reduce((n, r) => n + r.length, 0);
  const text = `// Written by tools/refdata/land.mjs from Natural Earth 1:50m (public domain). Do not edit.
/** Steps per degree. */
export const UNITS = ${UNITS};
/** Coastlines: closed rings with their region to their left, as zigzag varints in base64. */
export const LAND = '${encode(rings)}';
/** Land borders between countries: open lines, stored the same way. */
export const BORDERS = '${encode(lines)}';
`;
  writeFileSync(LAND_FILE, text);
  console.log(`${rings.length} rings, ${points(rings)} points; ${lines.length} borders, ${points(lines)} points; ${dropped} small holes dropped; ${text.length} bytes in ${fileURLToPath(LAND_FILE)}`);
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) main();
