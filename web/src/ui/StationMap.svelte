<script lang="ts">
  /**
   * A map of stations around the operator (lib/map): true distance and bearing from the centre,
   * the night side shaded, a dot for each station, and a line to the one being worked or
   * selected. The outlines load the first time a map shows and are drawn offline.
   *
   * By itself it keeps the operator in the middle at the smallest range that shows every
   * station. A drag moves it, a pinch or the wheel zooms, and the button at the top right puts it
   * back. A tap on a station selects it, a second one calls it (`oncall`), and a tap on the sea
   * clears the selection. A screen reader gets `label` for the picture: the same stations are in
   * the list it stands beside or replaces.
   *
   * `still`, for a map inside a page that scrolls: taps work, and a drag or the wheel moves the
   * page. `fit="path"` shows the operator and the selected station alone, as close as both fit.
   */
  import { onMount, untrack, type Snippet } from 'svelte';
  import Icon from './Icon.svelte';
  import { drawMap, dotRadius, nightPaths, outlinePaths, type MapColours, type MapDot, type Paths, type Scene } from '../lib/map/draw';
  import type { Box } from '../lib/map/labels';
  import type { Outlines } from '../lib/map/land';
  import { Projection } from '../lib/map/project';
  import { clampView, fitPath, fitView, zoomAt, type View } from '../lib/map/view';
  import { contrast, luminance, readableOn, rgb, hex, type Rgb } from '../lib/decode/highlight-colour';
  import { parseColor } from '../lib/waterfall/colormap';
  import { DOUBLE_TAP_MS } from './DecodeList.svelte';
  import { settings } from '../lib/state/settings.svelte';
  import type { LatLon } from '../lib/reference/grid';

  let {
    centre,
    dots,
    label,
    selected = null,
    partner = null,
    onAir = false,
    nowMs,
    active = true,
    caption = null,
    leastKm = 5000,
    still = false,
    fit = 'all',
    onselect,
    oncall,
    ondetail,
    children,
  }: {
    centre: LatLon;
    dots: readonly MapDot[];
    /** What the map shows, for a screen reader. */
    label: string;
    selected?: string | null;
    partner?: string | null;
    onAir?: boolean;
    /** UTC, for the night side; null leaves it out. */
    nowMs: number | null;
    /** False while the screen is hidden: nothing is drawn. */
    active?: boolean;
    caption?: string | null;
    /** The range with no stations, km. */
    leastKm?: number;
    still?: boolean;
    fit?: 'all' | 'path';
    onselect?: (id: string | null) => void;
    oncall?: (id: string) => void;
    ondetail?: (id: string) => void;
    /** A card about the selected station (MapCard), at the foot of a map 300 px high or more, or at its top when the station is at the foot. */
    children?: Snippet;
  } = $props();

  let wrap: HTMLDivElement;
  let canvas: HTMLCanvasElement;
  let width = $state(0);
  let height = $state(0);
  let dpr = $state(1);
  let outlines = $state.raw<Outlines | null>(null);
  let colours = $state.raw<MapColours | null>(null);
  let font = 'sans-serif';
  /** The operator moved or zoomed the map: it stays put until the button puts it back. */
  let own = $state(false);
  let view = $state.raw<View>({ k: 1, x: 0, y: 0 });
  let hover = $state<string | null>(null);

  const TOKENS: Record<keyof MapColours, string> = {
    space: '--rr-plain',
    sea: '--rr-map-sea',
    land: '--rr-map-land',
    border: '--rr-map-border',
    night: '--rr-map-night',
    ring: '--rr-map-ring',
    halo: '--rr-map-halo',
    dot: '--rr-map-dot',
    text: '--rr-label',
    text2: '--rr-label2',
    accent: '--rr-accent',
    tx: '--rr-tx-text',
  };

  function readColours() {
    const probe = document.createElement('i');
    wrap.append(probe);
    const read = (token: string) => {
      probe.style.color = `var(${token})`;
      return getComputedStyle(probe).color;
    };
    colours = Object.fromEntries(Object.entries(TOKENS).map(([k, t]) => [k, read(t)])) as unknown as MapColours;
    font = getComputedStyle(wrap).fontFamily;
    probe.remove();
  }

  onMount(() => {
    void import('../lib/map/land').then((m) => (outlines = m.readOutlines()));
    const size = new ResizeObserver(() => {
      // Behind another screen it measures 0, and keeps the size and the view it had.
      if (!wrap.clientWidth) return;
      width = wrap.clientWidth;
      height = wrap.clientHeight;
      dpr = Math.min(3, window.devicePixelRatio || 1);
    });
    size.observe(wrap);
    const dark = matchMedia('(prefers-color-scheme: dark)');
    dark.addEventListener('change', readColours);
    // Not passive: the wheel zooms the map and nothing under it scrolls.
    canvas.addEventListener('wheel', wheel, { passive: false });
    canvas.addEventListener('touchend', noClick);
    return () => {
      size.disconnect();
      dark.removeEventListener('change', readColours);
      canvas.removeEventListener('wheel', wheel);
      canvas.removeEventListener('touchend', noClick);
      stop();
      cancelAnimationFrame(queued);
    };
  });
  $effect(() => {
    void settings.theme;
    void settings.font;
    // App.svelte sets the theme on the root element in the same flush.
    queueMicrotask(readColours);
  });

  const frame = $derived({ width, height });
  const projection = $derived(new Projection(centre));
  const paths = $derived<Paths | null>(outlines ? outlinePaths(projection, outlines.land, outlines.borders) : null);
  const minute = $derived(nowMs === null ? null : Math.floor(nowMs / 60_000));
  const night = $derived(minute === null ? [] : nightPaths(projection, minute * 60_000));
  const places = $derived(dots.map((d) => projection.forward(d.at)));

  /** Dot colours that keep 3:1 on the land, as graphics must. */
  const shades = $derived.by(() => {
    if (!colours) return () => null;
    const [r, g, b] = parseColor(colours.land);
    const land: Rgb = [r, g, b];
    const theme = luminance(land) < 0.2 ? 'dark' : 'light';
    const seen = new Map<string, string>();
    const accent = colours.accent;
    return (c: string | null) => {
      if (!c) return null;
      if (c === 'accent') return accent;
      let v = seen.get(c);
      if (!v) seen.set(c, (v = contrast(rgb(c), land) >= 3 ? hex(rgb(c)) : readableOn(c, land, theme, 3)));
      return v;
    };
  });
  const shaded = $derived(dots.map((d) => ({ ...d, colour: shades(d.colour) })));

  // The map's own view: it follows the stations until the operator moves it.
  const fitted = $derived.by(() => {
    const at = fit === 'path' ? places[dots.findIndex((d) => d.id === selected)] : undefined;
    return at ? fitPath(at, frame) : fitView(places, frame, leastKm);
  });
  /** The next step of the way to a new view; 0 with the map at rest. */
  let moving = 0;
  let shown = false;
  function stop() {
    cancelAnimationFrame(moving);
    moving = 0;
  }
  function goTo(to: View) {
    stop();
    const from = view;
    if (!shown || matchMedia('(prefers-reduced-motion: reduce)').matches) {
      view = to;
      shown = width > 0;
      return;
    }
    if (from.k === to.k && from.x === to.x && from.y === to.y) return;
    const t0 = performance.now();
    const tick = (t: number) => {
      const p = Math.min(1, (t - t0) / 260);
      const e = 1 - (1 - p) ** 3;
      // The scale moves evenly in its logarithm, so the zoom has one speed.
      view = p < 1 ? { k: from.k * (to.k / from.k) ** e, x: from.x + (to.x - from.x) * e, y: from.y + (to.y - from.y) * e } : to;
      moving = p < 1 ? requestAnimationFrame(tick) : 0;
    };
    moving = requestAnimationFrame(tick);
  }
  $effect(() => {
    const to = fitted;
    if (width && !own) untrack(() => goTo(to));
  });
  // A new size keeps a moved map's middle in the middle.
  let last = { width: 0, height: 0 };
  $effect(() => {
    const f = frame;
    untrack(() => {
      if (own && last.width) view = clampView({ ...view, x: view.x + (f.width - last.width) / 2, y: view.y + (f.height - last.height) / 2 }, f);
    });
    last = f;
  });

  // The card stands at the top while the selected station is where the card would be, or within a
  // fingertip of it: a second tap calls the station.
  const CARD_PX = 58;
  const low = $derived.by(() => {
    const at = selected === null ? undefined : places[dots.findIndex((d) => d.id === selected)];
    return !!at && view.y + at[1] * view.k > height - CARD_PX - 28;
  });

  /** What stands on the map, px: the caption, the button and the station's card. */
  const covered = (): Box[] =>
    [...wrap.children]
      .filter((e): e is HTMLElement => e instanceof HTMLElement && e !== canvas)
      .map((e) => ({ l: e.offsetLeft, t: e.offsetTop, r: e.offsetLeft + e.offsetWidth, b: e.offsetTop + e.offsetHeight }));

  // One drawing at a time waits for the next frame, and it draws the newest state. While the view
  // moves, each frame has a step and then a drawing: a drawing cancelled for a newer one, or asked
  // for by the step it is to show, would miss its frame.
  let queued = 0;
  let draw: (() => void) | null = null;
  function redraw() {
    queued = moving ? requestAnimationFrame(redraw) : 0;
    draw?.();
  }
  $effect(() => {
    const c = colours;
    if (!active || !c || !width || !height) return;
    const scene: Scene = { dots: shaded, places, selected, partner, onAir, hover, covered: [] };
    const args = [frame, dpr, view, paths, night, scene, c, font] as const;
    draw = () => {
      const [f, scale] = args;
      const [w, h] = [Math.round(f.width * scale), Math.round(f.height * scale)];
      if (canvas.width !== w) canvas.width = w;
      if (canvas.height !== h) canvas.height = h;
      scene.covered = covered();
      const ctx = canvas.getContext('2d');
      if (ctx) drawMap(ctx, ...args);
      // Where each dot is, for the browser tests; other builds leave this out.
      if (import.meta.env.VITE_E2E === '1') {
        const v = args[2];
        wrap.dataset.dots = JSON.stringify(dots.map((d, i) => ({ id: d.id, label: d.label, approx: !!d.approx, colour: d.colour, x: Math.round(v.x + places[i][0] * v.k), y: Math.round(v.y + places[i][1] * v.k) })));
      }
    };
    queued ||= requestAnimationFrame(redraw);
  });

  // Pointers down on the map: one drags, two pinch.
  const pointers = new Map<number, { x: number; y: number }>();
  let press: { x: number; y: number; at: number; moved: boolean; held: boolean; timer: ReturnType<typeof setTimeout> } | null = null;
  let lastTap: { id: string; at: number } | null = null;
  const HOLD_MS = 500;

  const local = (e: PointerEvent | WheelEvent) => {
    const r = canvas.getBoundingClientRect();
    return { x: e.clientX - r.left, y: e.clientY - r.top };
  };

  /** The station nearest a point, within a fingertip, or a few px of a mouse pointer. */
  function hit(p: { x: number; y: number }, mouse: boolean): string | null {
    let best: string | null = null;
    let near = Infinity;
    places.forEach(([x, y], i) => {
      const d = Math.hypot(view.x + x * view.k - p.x, view.y + y * view.k - p.y) - dotRadius(dots[i].strength);
      if (d < near && d <= (mouse ? 6 : 20)) [best, near] = [dots[i].id, d];
    });
    return best;
  }

  function down(e: PointerEvent) {
    if (e.button !== 0) return;
    canvas.setPointerCapture(e.pointerId);
    const p = local(e);
    pointers.set(e.pointerId, p);
    if (press) clearTimeout(press.timer);
    const held = hit(p, e.pointerType === 'mouse');
    const now: NonNullable<typeof press> = {
      ...p,
      at: performance.now(),
      moved: pointers.size > 1,
      held: false,
      timer: setTimeout(() => {
        if (now.moved || !held || !ondetail) return;
        now.held = true;
        ondetail(held);
      }, HOLD_MS),
    };
    press = now;
  }

  function move(e: PointerEvent) {
    const p = local(e);
    const was = pointers.get(e.pointerId);
    if (!was) {
      if (e.pointerType === 'mouse') hover = hit(p, true);
      return;
    }
    if (press && !press.moved && Math.hypot(p.x - press.x, p.y - press.y) < 6) return;
    if (press) press.moved = true;
    if (still) return;
    stop();
    const other = [...pointers].find(([id]) => id !== e.pointerId)?.[1];
    if (other) {
      const d0 = Math.hypot(was.x - other.x, was.y - other.y);
      const d1 = Math.hypot(p.x - other.x, p.y - other.y);
      const mid = { x: (p.x + other.x) / 2, y: (p.y + other.y) / 2 };
      const z = d0 > 0 ? zoomAt(view, d1 / d0, mid.x, mid.y, frame) : view;
      view = clampView({ ...z, x: z.x + (p.x - was.x) / 2, y: z.y + (p.y - was.y) / 2 }, frame);
    } else {
      view = clampView({ ...view, x: view.x + p.x - was.x, y: view.y + p.y - was.y }, frame);
    }
    own = true;
    pointers.set(e.pointerId, p);
  }

  function up(e: PointerEvent) {
    const was = pointers.delete(e.pointerId);
    const p = press;
    if (!was || !p || pointers.size) return;
    press = null;
    clearTimeout(p.timer);
    if (p.moved || p.held || e.type === 'pointercancel') return;
    const id = hit(local(e), e.pointerType === 'mouse');
    const now = performance.now();
    if (id && lastTap?.id === id && now - lastTap.at < DOUBLE_TAP_MS) {
      lastTap = null;
      oncall?.(id);
      return;
    }
    lastTap = id ? { id, at: now } : null;
    onselect?.(id);
  }

  /** A tap is done with at pointerup. The click that follows a touch would land on the card, or the sheet, that the tap has put under the finger. */
  function noClick(e: TouchEvent) {
    if (e.cancelable) e.preventDefault();
  }

  function wheel(e: WheelEvent) {
    if (still) return;
    e.preventDefault();
    stop();
    const p = local(e);
    // A trackpad pinch arrives as a wheel with ctrlKey and small steps.
    const step = e.deltaY * (e.deltaMode === 1 ? 16 : 1) * (e.ctrlKey ? 0.01 : 0.0022);
    view = zoomAt(view, Math.exp(-Math.max(-0.6, Math.min(0.6, step))), p.x, p.y, frame);
    own = true;
  }

  function putBack() {
    own = false;
    goTo(fitted);
  }
</script>

<div class="map" role="group" aria-label={label} bind:this={wrap} data-testid="station-map">
  <canvas
    bind:this={canvas}
    class:still
    class:at={hover !== null}
    aria-hidden="true"
    onpointerdown={down}
    onpointermove={move}
    onpointerup={up}
    onpointercancel={up}
    onpointerleave={() => (hover = null)}
    oncontextmenu={(e) => {
      e.preventDefault();
      const id = hit(local(e as unknown as PointerEvent), true);
      if (id) ondetail?.(id);
    }}
  ></canvas>
  {#if caption}<p class="caption">{caption}</p>{/if}
  {#if own}
    <button class="centre" aria-label="Centre the map" onclick={putBack}><span class="face"><Icon name="centre" size={20} /></span></button>
  {/if}
  {#if children}<div class="card" class:top={low}>{@render children()}</div>{/if}
</div>

<style>
  .map {
    container-type: size;
    position: relative;
    flex: 1;
    width: 100%;
    min-height: 0;
    overflow: hidden;
    background: var(--rr-plain);
  }

  canvas {
    position: absolute;
    inset: 0;
    width: 100%;
    height: 100%;
    cursor: grab;
    touch-action: none;
    user-select: none;
    -webkit-touch-callout: none;
  }

  canvas:active {
    cursor: grabbing;
  }

  canvas.still {
    cursor: default;
    touch-action: auto;
  }

  canvas.at {
    cursor: pointer;
  }

  .caption {
    position: absolute;
    top: var(--rr-space-2);
    left: calc(var(--rr-space-3) + var(--rr-safe-left));
    padding: 0 var(--rr-space-1-5);
    border-radius: var(--rr-radius-s);
    background: var(--rr-map-halo);
    font-size: var(--rr-text-caption);
    font-variant-numeric: tabular-nums;
    line-height: var(--rr-leading-foot);
    color: var(--rr-label2);
    pointer-events: none;
  }

  .centre {
    position: absolute;
    top: 0;
    right: 0;
    display: flex;
    align-items: center;
    justify-content: center;
    width: var(--rr-tap);
    height: var(--rr-tap);
    color: var(--rr-accent);
  }

  .face {
    display: flex;
    align-items: center;
    justify-content: center;
    width: var(--rr-halt-small);
    height: var(--rr-halt-small);
    border-radius: var(--rr-radius-m);
    background: var(--rr-surface);
    box-shadow: 0 1px 4px var(--rr-shadow-thumb);
  }

  .card {
    position: absolute;
    right: var(--rr-space-2);
    bottom: var(--rr-space-2);
    left: calc(var(--rr-space-2) + var(--rr-safe-left));
  }

  /* Below the caption and the button. */
  .card.top {
    top: var(--rr-tap);
    bottom: auto;
  }

  /* A short map keeps its room for the stations: the list or the Tx panel beside it has the rest. */
  @container (height < 300px) {
    .card {
      display: none;
    }
  }
</style>
