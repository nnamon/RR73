/**
 * The map's coastlines and borders, read from land-data.ts. Loaded with a dynamic import the first
 * time a map shows, so the outlines stay out of the app's first download; the service worker
 * keeps the file with the rest of the app, so maps draw offline.
 */

import { BORDERS, LAND, UNITS } from './land-data';
import { unitVector, type Lines } from './project';

/** Reads lines stored by tools/refdata/land.mjs: a count, then steps from point to point, as zigzag varints in base64. */
export function decodeLines(text: string, units = UNITS): Lines {
  const bytes = Uint8Array.from(atob(text), (c) => c.charCodeAt(0));
  let at = 0;
  const next = () => {
    let v = 0;
    let scale = 1;
    for (;;) {
      const b = bytes[at++];
      v += (b & 127) * scale;
      if (b < 128) break;
      scale *= 128;
    }
    return v % 2 ? -(v + 1) / 2 : v / 2;
  };
  const starts = [0];
  const xyz: number[] = [];
  while (at < bytes.length) {
    const n = next();
    let x = 0;
    let y = 0;
    for (let i = 0; i < n; i++) {
      x += next();
      y += next();
      xyz.push(...unitVector(y / units, x / units));
    }
    starts.push(starts[starts.length - 1] + n);
  }
  return { xyz: Float64Array.from(xyz), starts: Uint32Array.from(starts) };
}

export interface Outlines {
  land: Lines;
  borders: Lines;
}

let outlines: Outlines | null = null;

/** The outlines, decoded once. */
export function readOutlines(): Outlines {
  return (outlines ??= { land: decodeLines(LAND), borders: decodeLines(BORDERS) });
}
