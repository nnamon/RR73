/**
 * Which stations get their callsign on the map, and where it goes: right of the dot, or left,
 * above or below it. Labels go in by rank, and one that would cover another label or a dot, or go
 * over the frame's edge or under what stands on the map, is left out. The rings' distances go in the
 * same way, at places of their own.
 */

export interface LabelDot {
  /** Centre of the dot, px. */
  x: number;
  y: number;
  /** Radius, px; 0 for a label with no dot. */
  r: number;
  /** Empty for a mark that takes no label and that none may cover. */
  text: string;
  /** Width of the text, px. */
  width: number;
  /** Lower goes first. */
  rank: number;
  /** Always labelled, whatever it covers. */
  must?: boolean;
  /** Where the text may go instead of around the dot, best first: its middle, px. */
  spots?: readonly (readonly [number, number])[];
}

export interface PlacedLabel {
  /** Index of the dot in the input. */
  i: number;
  /** Left end of the text and its middle, px. */
  x: number;
  y: number;
}

/** A part of the map, px. */
export interface Box {
  l: number;
  t: number;
  r: number;
  b: number;
}

const GAP = 3;

/** Labels `height` px high for the dots, within a frame of `width` by `frameHeight` and clear of the parts `covered`; at most `limit`. */
export function placeLabels(dots: readonly LabelDot[], height: number, width: number, frameHeight: number, covered: readonly Box[] = [], limit = 60): PlacedLabel[] {
  const order = dots.map((_, i) => i).sort((a, b) => Number(!!dots[b].must) - Number(!!dots[a].must) || dots[a].rank - dots[b].rank);
  const boxes = dots.map((d): Box | null => (d.r ? { l: d.x - d.r, t: d.y - d.r, r: d.x + d.r, b: d.y + d.r } : null));
  const taken: Box[] = [...covered];
  const out: PlacedLabel[] = [];
  const hits = (a: Box, b: Box) => a.l < b.r && b.l < a.r && a.t < b.b && b.t < a.b;
  for (const i of order) {
    if (out.length >= limit) break;
    const d = dots[i];
    if (!d.text || (!d.spots && (d.x < 0 || d.y < 0 || d.x > width || d.y > frameHeight))) continue;
    const off = d.r + GAP;
    const spots: [number, number][] = d.spots
      ? d.spots.map(([x, y]) => [x - d.width / 2, y])
      : [
          [d.x + off, d.y],
          [d.x - off - d.width, d.y],
          [d.x - d.width / 2, d.y - off - height / 2],
          [d.x - d.width / 2, d.y + off + height / 2],
        ];
    const box = ([x, y]: [number, number]): Box => ({ l: x - 1, t: y - height / 2, r: x + d.width + 1, b: y + height / 2 });
    const inside = (b: Box) => b.l >= 0 && b.t >= 0 && b.r <= width && b.b <= frameHeight;
    let at = spots.find((s) => {
      const b = box(s);
      return inside(b) && !taken.some((t) => hits(b, t)) && !boxes.some((o, j) => o && j !== i && hits(b, o));
    });
    if (!at && d.must) at = spots.find((s) => inside(box(s))) ?? spots[0];
    if (!at) continue;
    taken.push(box(at));
    out.push({ i, x: at[0], y: at[1] });
  }
  return out;
}
