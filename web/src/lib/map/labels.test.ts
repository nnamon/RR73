import { describe, expect, it } from 'vitest';
import { placeLabels, type LabelDot } from './labels';

const dot = (x: number, y: number, rank: number, extra: Partial<LabelDot> = {}): LabelDot => ({ x, y, r: 4, text: 'K1ABC', width: 40, rank, ...extra });
const place = (dots: LabelDot[], limit?: number) => placeLabels(dots, 14, 390, 480, [], limit);

describe('labels on the map', () => {
  it('go right of the dot, then left, above and below, where nothing is in the way', () => {
    expect(place([dot(100, 100, 1)])).toEqual([{ i: 0, x: 107, y: 100 }]);
    // Near the right edge there is no room on the right.
    expect(place([dot(370, 100, 1)])).toEqual([{ i: 0, x: 370 - 7 - 40, y: 100 }]);
    // Dots on both sides: above.
    expect(place([dot(100, 100, 1), dot(120, 100, 2, { text: '' }), dot(80, 100, 2, { text: '' })])).toEqual([{ i: 0, x: 80, y: 86 }]);
  });

  it('never cover each other, a dot or the edge', () => {
    // 60 stations in a small part of the map.
    const dots = Array.from({ length: 60 }, (_, k) => dot(20 + ((k * 53) % 200), 20 + ((k * 31) % 140), k));
    const boxes = place(dots).map((l) => ({ i: l.i, l: l.x, r: l.x + 40, t: l.y - 7, b: l.y + 7 }));
    expect(boxes.length).toBeGreaterThan(3);
    for (const a of boxes) {
      expect(a.l >= 0 && a.t >= 0 && a.r <= 390 && a.b <= 480).toBe(true);
      for (const b of boxes) if (a !== b) expect(a.l < b.r && b.l < a.r && a.t < b.b && b.t < a.b, `${a.i} over ${b.i}`).toBe(false);
      dots.forEach((d, i) => {
        if (i !== a.i) expect(a.l < d.x + 4 && d.x - 4 < a.r && a.t < d.y + 4 && d.y - 4 < a.b, `${a.i} over dot ${i}`).toBe(false);
      });
    }
  });

  it('go to the lowest rank first, and always to a station that must have one', () => {
    // Two stations a few px apart have room for two labels at most; three get the lowest ranks.
    const crowd = [dot(8, 8, 3), dot(12, 8, 1), dot(10, 12, 2)];
    expect(place(crowd)[0].i).toBe(1);
    const must = place([...crowd, dot(11, 10, 99, { must: true })]);
    expect(must[0].i).toBe(3);
    expect(place(Array.from({ length: 9 }, (_, k) => dot(30, 30 + k * 40, k)), 4).map((l) => l.i)).toEqual([0, 1, 2, 3]);
  });

  it('never go under what stands on the map', () => {
    // The caption reaches over the place to the right, then over the one to the left too.
    const caption = (l: number) => [{ l, t: 90, r: 200, b: 106 }];
    expect(placeLabels([dot(100, 100, 1)], 14, 390, 480, caption(100))).toEqual([{ i: 0, x: 53, y: 100 }]);
    expect(placeLabels([dot(100, 100, 1)], 14, 390, 480, caption(20))).toEqual([{ i: 0, x: 80, y: 114 }]);
    // Nowhere, unless it must have one.
    const all = [{ l: 0, t: 0, r: 390, b: 200 }];
    expect(placeLabels([dot(100, 100, 1)], 14, 390, 480, all)).toEqual([]);
    expect(placeLabels([dot(100, 100, 1, { must: true })], 14, 390, 480, all)).toEqual([{ i: 0, x: 107, y: 100 }]);
  });

  it("put a ring's distance at the first of its places that is free, or nowhere", () => {
    const ring = (spots: [number, number][]): LabelDot => ({ x: 0, y: 0, r: 0, text: '5,000 km', width: 40, rank: Infinity, spots });
    const station = dot(200, 300, 1);
    expect(place([station, ring([[200, 300], [200, 100]])]).find((l) => l.i === 1)).toEqual({ i: 1, x: 180, y: 100 });
    expect(place([station, ring([[200, 300]])]).some((l) => l.i === 1)).toBe(false);
  });
});
