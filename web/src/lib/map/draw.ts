/**
 * Draws the station map on a canvas: sea, land and borders, the night, range rings, the line to
 * the station being worked or selected, the stations and their callsigns.
 *
 * The outlines are Path2Ds in map units (project.ts), so moving and zooming only change the
 * canvas's transform. Everything else is placed in pixels.
 */

import { capRing, HALF_WAY_KM, kmToMap, Projection, type Lines } from './project';
import { placeLabels, type Box, type LabelDot } from './labels';
import { midnightPoint } from './sun';
import { ringSteps, type Frame, type View } from './view';
import { kmText } from '../clock/format';
import type { LatLon } from '../reference/grid';

/** Colours as the canvas takes them, read from tokens.css. */
export interface MapColours {
  /** Around the Earth's edge. */
  space: string;
  sea: string;
  land: string;
  border: string;
  /** One of four layers over the night side. */
  night: string;
  ring: string;
  /** Around a dot, and behind text. */
  halo: string;
  /** A station with no decode colour. */
  dot: string;
  text: string;
  text2: string;
  accent: string;
  tx: string;
}

export interface MapDot {
  id: string;
  label: string;
  at: LatLon;
  /** Its country's position: drawn hollow. */
  approx?: boolean;
  /** Signal strength, 0 to 1: the dot's size. */
  strength: number;
  /** Fill, 'accent' for the accent colour, or null for the plain dot. */
  colour: string | null;
  /** 0 for the newest slot to 1 for the oldest: older dots fade. */
  age: number;
  /** Heard in the newest slot: a ring around it. */
  fresh?: boolean;
  /** Which labels win where they would overlap: lower first. */
  rank: number;
  /** Calling you: labelled first, in bold. */
  strong?: boolean;
}

export interface Scene {
  dots: readonly MapDot[];
  /** Places of the dots, map units, in the same order. */
  places: readonly (readonly [number, number])[];
  selected: string | null;
  /** The station being called or worked, and whether RR73 is on air. */
  partner: string | null;
  onAir: boolean;
  /** Under the pointer. */
  hover: string | null;
  /** The parts of the map that something stands on, px: no label goes there. */
  covered: readonly Box[];
}

export interface Paths {
  land: Path2D;
  borders: Path2D;
}

function outline(p: Projection, lines: Lines, closed: boolean): Path2D {
  const path = new Path2D();
  if (p.trace(lines, closed, path)) edge(path);
  return path;
}

/** Adds the Earth's edge, which turns a path inside out under an even-odd fill. */
function edge(path: Path2D) {
  path.moveTo(Math.PI, 0);
  path.arc(0, 0, Math.PI, 0, 2 * Math.PI);
}

export function outlinePaths(p: Projection, land: Lines, borders: Lines): Paths {
  return { land: outline(p, land, true), borders: outline(p, borders, false) };
}

/** The night at `ms`, UTC: past sunset, then civil, nautical and astronomical dusk, one path each. */
export function nightPaths(p: Projection, ms: number): Path2D[] {
  const middle = midnightPoint(ms);
  return [90, 84, 78, 72].map((r) => outline(p, capRing(middle, r), true));
}

/** Radius of a dot, px. */
export const dotRadius = (strength: number): number => 2.5 + 3.5 * Math.min(1, Math.max(0, strength));

const LABEL_PX = 11;
const RING_PX = 10;
/** Bearings a ring's distance may stand at, best first. */
const RING_LABELS = [180, 0, 135, 225, 90, 270, 45, 315];
const RAD = Math.PI / 180;

export function drawMap(ctx: CanvasRenderingContext2D, frame: Frame, dpr: number, view: View, paths: Paths | null, night: readonly Path2D[], scene: Scene, c: MapColours, font: string) {
  const { width: w, height: h } = frame;
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.fillStyle = c.space;
  ctx.fillRect(0, 0, w, h);

  // Map units.
  ctx.save();
  ctx.transform(view.k, 0, 0, view.k, view.x, view.y);
  const earth = new Path2D();
  edge(earth);
  ctx.fillStyle = c.sea;
  ctx.fill(earth);
  if (paths) {
    ctx.fillStyle = c.land;
    ctx.fill(paths.land, 'evenodd');
    ctx.strokeStyle = c.border;
    ctx.lineWidth = 0.75 / view.k;
    ctx.lineJoin = 'round';
    ctx.stroke(paths.borders);
  }
  ctx.fillStyle = c.night;
  for (const n of night) ctx.fill(n, 'evenodd');
  ctx.restore();

  // Range rings.
  ctx.strokeStyle = c.ring;
  ctx.lineWidth = 1;
  const rings = ringSteps(view, frame);
  for (const km of [...rings, HALF_WAY_KM]) {
    ctx.beginPath();
    ctx.arc(view.x, view.y, kmToMap(km) * view.k, 0, 2 * Math.PI);
    ctx.stroke();
  }
  ctx.textBaseline = 'middle';
  ctx.lineJoin = 'round';
  const text = (s: string, x: number, y: number, fill: string, halo = 3) => {
    ctx.lineWidth = halo;
    ctx.strokeStyle = c.halo;
    ctx.strokeText(s, x, y);
    ctx.fillStyle = fill;
    ctx.fillText(s, x, y);
  };
  const px = scene.places.map(([x, y]): [number, number] => [view.x + x * view.k, view.y + y * view.k]);
  const index = new Map(scene.dots.map((d, i) => [d.id, i]));
  const beam = (id: string | null, colour: string, width: number) => {
    const i = id === null ? undefined : index.get(id);
    if (i === undefined) return;
    ctx.beginPath();
    ctx.moveTo(view.x, view.y);
    ctx.lineTo(...px[i]);
    ctx.lineWidth = width;
    ctx.strokeStyle = colour;
    ctx.lineCap = 'round';
    ctx.stroke();
  };
  if (scene.selected !== scene.partner) beam(scene.selected, c.accent, 1.5);
  beam(scene.partner, scene.onAir ? c.tx : c.accent, 2.5);

  // Oldest and plainest first, so the newest and coloured dots lie on top.
  const order = scene.dots.map((_, i) => i).sort((a, b) => scene.dots[b].rank - scene.dots[a].rank || scene.dots[b].age - scene.dots[a].age);
  for (const i of order) {
    const d = scene.dots[i];
    const [x, y] = px[i];
    if (x < -10 || y < -10 || x > w + 10 || y > h + 10) continue;
    const r = dotRadius(d.strength);
    const fill = d.colour ?? c.dot;
    const on = d.id === scene.selected || d.id === scene.partner;
    ctx.globalAlpha = on ? 1 : 1 - 0.6 * d.age;
    if (d.fresh) {
      ctx.beginPath();
      ctx.arc(x, y, r + 3.5, 0, 2 * Math.PI);
      ctx.globalAlpha = 0.28;
      ctx.fillStyle = fill;
      ctx.fill();
      ctx.globalAlpha = 1;
    }
    ctx.beginPath();
    ctx.arc(x, y, d.approx ? r - 0.5 : r, 0, 2 * Math.PI);
    if (d.approx) {
      ctx.fillStyle = c.halo;
      ctx.fill();
      ctx.lineWidth = 1.75;
      ctx.strokeStyle = fill;
      ctx.stroke();
    } else {
      ctx.lineWidth = 2;
      ctx.strokeStyle = c.halo;
      ctx.stroke();
      ctx.fillStyle = fill;
      ctx.fill();
    }
    ctx.globalAlpha = 1;
    if (on) {
      ctx.beginPath();
      ctx.arc(x, y, r + 4, 0, 2 * Math.PI);
      ctx.lineWidth = 2;
      ctx.strokeStyle = d.id === scene.partner && scene.onAir ? c.tx : c.accent;
      ctx.stroke();
    }
  }

  // The operator: a ring with a dot, in the accent colour.
  ctx.beginPath();
  ctx.arc(view.x, view.y, 5, 0, 2 * Math.PI);
  ctx.fillStyle = c.halo;
  ctx.fill();
  ctx.lineWidth = 2;
  ctx.strokeStyle = c.accent;
  ctx.stroke();
  ctx.beginPath();
  ctx.arc(view.x, view.y, 2, 0, 2 * Math.PI);
  ctx.fillStyle = c.accent;
  ctx.fill();

  ctx.textAlign = 'left';
  const bold = `700 ${LABEL_PX}px ${font}`;
  const plain = `600 ${LABEL_PX}px ${font}`;
  const small = `500 ${RING_PX}px ${font}`;
  const must = (d: MapDot) => d.id === scene.selected || d.id === scene.partner || d.id === scene.hover;
  const wanted: LabelDot[] = scene.dots.map((d, i) => {
    ctx.font = d.strong || must(d) ? bold : plain;
    return { x: px[i][0], y: px[i][1], r: dotRadius(d.strength) + (must(d) ? 4 : 1), text: d.label, width: ctx.measureText(d.label).width, rank: d.rank, must: must(d) };
  });
  // The operator's own mark.
  wanted.push({ x: view.x, y: view.y, r: 7, text: '', width: 0, rank: Infinity });
  ctx.font = small;
  for (const km of rings) {
    const r = kmToMap(km) * view.k;
    const label = kmText(km);
    wanted.push({ x: view.x, y: view.y, r: 0, text: label, width: ctx.measureText(label).width, rank: Infinity, spots: RING_LABELS.map((a) => [view.x + r * Math.sin(a * RAD), view.y - r * Math.cos(a * RAD)] as const) });
  }
  for (const l of placeLabels(wanted, LABEL_PX + 3, w, h, scene.covered)) {
    const d = scene.dots[l.i];
    if (!d) {
      ctx.font = small;
      text(wanted[l.i].text, l.x, l.y, c.text2);
      continue;
    }
    ctx.font = d.strong || must(d) ? bold : plain;
    ctx.globalAlpha = must(d) ? 1 : 1 - 0.45 * d.age;
    text(d.label, l.x, l.y, c.text);
    ctx.globalAlpha = 1;
  }
}
