import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { FromWaterfall, ToWaterfall } from './protocol';
import { RR73_POSITIONS, type WaterfallPalette } from './colormap';

const PALETTE: WaterfallPalette = {
  stops: [
    [4, 6, 10],
    [10, 21, 48],
    [18, 62, 110],
    [26, 127, 154],
    [76, 195, 163],
    [240, 210, 90],
    [255, 248, 230],
  ],
  positions: [...RR73_POSITIONS],
  background: [4, 6, 10],
  line: [255, 255, 255, 0.18],
};

const T0 = Date.UTC(2026, 9, 13, 13, 14, 50);
/** Samples in a message, as the app sends them: about 24 a second. */
const CHUNK = 512;

interface Scope {
  postMessage: (m: FromWaterfall) => void;
  onmessage: ((e: { data: ToWaterfall }) => void) | null;
}

describe('the waterfall worker', () => {
  let scope: Scope;
  let posted: FromWaterfall[];
  /** Times the picture moved: each is a copy of the whole canvas. */
  let moves: number;

  const send = (data: ToWaterfall) => scope.onmessage!({ data });
  const samples = (i: number): ToWaterfall => ({
    type: 'samples',
    samples: Float32Array.from({ length: CHUNK }, (_, k) => 0.02 * Math.sin(k * 0.7 + i)),
    utcMs: T0 + ((i * CHUNK) / 12000) * 1000,
    index: i * CHUNK,
  });
  const newest = () => {
    const frame = posted.filter((m) => m.type === 'frame').at(-1)!;
    return frame.type === 'frame' ? frame.info.newestUtcMs : 0;
  };

  beforeEach(async () => {
    vi.useFakeTimers();
    vi.resetModules();
    posted = [];
    moves = 0;
    scope = { postMessage: (m) => posted.push(m), onmessage: null };
    vi.stubGlobal('self', scope);
    await import('./waterfall.worker');
    const canvas = { width: 0, height: 0 };
    const ctx = {
      canvas,
      createImageData: (w: number, h: number) => ({ width: w, height: h, data: new Uint8ClampedArray(w * h * 4) }),
      putImageData: () => {},
      drawImage: () => moves++,
      fillRect: () => {},
    };
    send({ type: 'init', canvas: { ...canvas, getContext: () => ctx } as unknown as OffscreenCanvas, palette: PALETTE, mode: 'FT8', width: 300, height: 450 });
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it('draws the rows of all the audio that waited in one step', () => {
    // 4 s of audio at once, as after a stall: 40 rows.
    for (let i = 0; i < 94; i++) send(samples(i));
    expect(moves).toBe(0);
    vi.runAllTimers();
    expect(moves).toBe(1);
    // The newest row is on time: half a second at most behind the last sample, for its average.
    expect(T0 + 4010 - newest()).toBeLessThan(600);
  });

  it('draws after each message when it keeps up', () => {
    for (let i = 0; i < 48; i++) {
      send(samples(i));
      vi.runAllTimers();
    }
    // 2 s of audio in rows of 100 ms, less the first frame's.
    expect(moves).toBeGreaterThanOrEqual(15);
  });

  it('draws the rows that wait before a change of palette, size or mode', () => {
    for (let i = 0; i < 48; i++) send(samples(i));
    send({ type: 'resize', width: 300, height: 400 });
    expect(moves).toBe(1);
    expect(T0 + 2048 - newest()).toBeLessThan(600);
    vi.runAllTimers();
    expect(moves).toBe(1);
  });
});
