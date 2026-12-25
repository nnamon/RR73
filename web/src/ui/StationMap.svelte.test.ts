// @vitest-environment jsdom
// When the map is drawn. What it draws needs a browser: e2e/map.spec.ts.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { flushSync, mount, tick, unmount } from 'svelte';
import { drawMap, type MapDot } from '../lib/map/draw';
import type { View } from '../lib/map/view';
import StationMap from './StationMap.svelte';

vi.mock('../lib/map/land', () => ({ readOutlines: () => ({ land: [], borders: [] }) }));
vi.mock('../lib/map/draw', () => ({ drawMap: vi.fn(), dotRadius: () => 4, nightPaths: () => [], outlinePaths: () => null }));
vi.mock('../lib/waterfall/colormap', () => ({ parseColor: () => [255, 255, 255] }));

const SINGAPORE = { lat: 1.35, lon: 103.8 };
const dot = (id: string, lat: number, lon: number): MapDot => ({ id, label: id, at: { lat, lon }, strength: 0.5, colour: null, age: 0, rank: 0 });

/** Frames as a browser runs them: the callbacks asked for before it, with promises settled after each. */
const frames = {
  now: 0,
  last: 0,
  waiting: new Map<number, FrameRequestCallback>(),
  async run(ms = 16) {
    this.now += ms;
    for (const id of [...this.waiting.keys()]) {
      const callback = this.waiting.get(id);
      this.waiting.delete(id);
      callback?.(this.now);
      await tick();
    }
  },
};

/** The view of each drawing so far, and the stations of the last one. */
const scales = () => vi.mocked(drawMap).mock.calls.map((call) => (call[3] as View).k);
const drawn = () => vi.mocked(drawMap).mock.lastCall?.[6].dots.map((d) => d.id);

let app: ReturnType<typeof mount> | null = null;

beforeEach(() => {
  Object.assign(frames, { now: 0, last: 0 });
  frames.waiting.clear();
  vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => {
    frames.waiting.set(++frames.last, callback);
    return frames.last;
  });
  vi.stubGlobal('cancelAnimationFrame', (id: number) => frames.waiting.delete(id));
  vi.stubGlobal('matchMedia', () => ({ matches: false, addEventListener() {}, removeEventListener() {} }));
  vi.stubGlobal(
    'ResizeObserver',
    class {
      constructor(private readonly measured: () => void) {}
      observe() {
        this.measured();
      }
      disconnect() {}
    },
  );
  vi.spyOn(performance, 'now').mockImplementation(() => frames.now);
  vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(400);
  vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockReturnValue(400);
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({} as never);
});

afterEach(() => {
  if (app) unmount(app);
  app = null;
  document.body.innerHTML = '';
  vi.mocked(drawMap).mockClear();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

async function show(caption: string | null = null) {
  const props = $state({ centre: SINGAPORE, dots: [dot('9V1DE', 1.4, 103.9)], label: 'Stations heard', nowMs: null, caption });
  app = mount(StationMap, { target: document.body, props });
  flushSync();
  // The outlines and the colours arrive on their own.
  await vi.waitFor(() => expect(frames.waiting.size).toBeGreaterThan(0));
  await frames.run();
  await vi.dynamicImportSettled();
  await frames.run();
  vi.mocked(drawMap).mockClear();
  return props;
}

describe('drawing the map', () => {
  it('draws each step as it zooms out to a new station', async () => {
    const props = await show();
    props.dots = [...props.dots, dot('OE3OGC', 48.2, 15.6)];
    await tick();
    for (let ms = 0; ms <= 288; ms += 16) await frames.run();
    // 260 ms of zoom at 16 ms a frame, each step further out than the one before.
    const steps = scales();
    expect(new Set(steps).size).toBeGreaterThanOrEqual(16);
    expect(steps).toEqual([...steps].sort((a, b) => b - a));
    expect(frames.waiting.size).toBe(0);
  });

  it('rests when a zoom of the wheel takes over', async () => {
    const props = await show();
    props.dots = [...props.dots, dot('OE3OGC', 48.2, 15.6)];
    await tick();
    for (let i = 0; i < 4; i++) await frames.run();
    document.querySelector('canvas')!.dispatchEvent(new WheelEvent('wheel', { deltaY: -100, cancelable: true }));
    await tick();
    await frames.run();
    const { length } = scales();
    await frames.run();
    expect(scales()).toHaveLength(length);
    expect(frames.waiting.size).toBe(0);
  });

  it('draws the newest stations once, however many changes came since the last frame', async () => {
    const props = await show();
    for (const id of ['AB4SS', '9V1NE', '9V1DE']) {
      props.dots = [dot(id, 1.4, 103.9)];
      await tick();
    }
    await frames.run();
    expect(scales()).toHaveLength(1);
    expect(drawn()).toEqual(['9V1DE']);
  });

  it('says which part of the map the caption covers', async () => {
    const props = await show('28 stations, farthest 17,385 km');
    for (const [side, px] of Object.entries({ offsetLeft: 12, offsetTop: 8, offsetWidth: 170, offsetHeight: 18 })) {
      vi.spyOn(HTMLElement.prototype, side as 'offsetLeft', 'get').mockReturnValue(px);
    }
    props.dots = [dot('AB4SS', 38, -78)];
    await tick();
    await frames.run();
    expect(vi.mocked(drawMap).mock.lastCall?.[6].covered).toEqual([{ l: 12, t: 8, r: 182, b: 26 }]);
  });

  it('draws nothing while nothing changes', async () => {
    await show();
    await frames.run();
    await frames.run();
    expect(scales()).toEqual([]);
  });
});
