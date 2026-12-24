<script lang="ts">
  /**
   * Counts in columns, one series: the QSOs of each day, month or hour. Two grid lines carry the
   * scale. The column under the pointer or a finger keeps its colour while the others pale, and the
   * header gives its label and count. Screen readers get every column that is not empty.
   */
  let {
    title,
    unit,
    bars,
    ticks,
  }: {
    title: string;
    /** What a column counts, "QSOs". */
    unit: string;
    bars: readonly { key: string; label: string; value: number }[];
    /** Text under some of the columns, by index. */
    ticks: readonly { i: number; text: string }[];
  } = $props();

  const H = 128;
  /** Room above, below (the ticks) and right (the scale), px. */
  const TOP = 8;
  const BOTTOM = 20;
  const RIGHT = 34;
  const RADIUS = 4;

  let width = $state(0);
  let at = $state<number | null>(null);

  const number = (n: number) => n.toLocaleString('en-GB');
  const most = $derived(Math.max(1, ...bars.map((b) => b.value)));
  /** The scale's top: 1, 2, 4, 6, 8 or 10 times a power of ten, so its half is a whole number from 2 up. */
  const top = $derived.by(() => {
    const p = 10 ** Math.floor(Math.log10(most));
    return [1, 2, 4, 6, 8, 10].map((m) => m * p).find((v) => v >= most) ?? most;
  });
  const lines = $derived(top >= 2 ? [top, top / 2] : [top]);
  const plot = $derived(Math.max(0, width - RIGHT));
  const slot = $derived(plot / Math.max(1, bars.length));
  const thick = $derived(Math.max(1, Math.min(24, slot - 2)));
  const y = (v: number) => TOP + (1 - v / top) * (H - TOP - BOTTOM);

  /** A column with a rounded top and a square foot. */
  function column(i: number, v: number): string {
    const x = slot * (i + 0.5) - thick / 2;
    const [y0, y1] = [H - BOTTOM, y(v)];
    const r = Math.min(RADIUS, thick / 2, y0 - y1);
    return `M${x} ${y0}V${y1 + r}Q${x} ${y1} ${x + r} ${y1}H${x + thick - r}Q${x + thick} ${y1} ${x + thick} ${y1 + r}V${y0}Z`;
  }

  function point(e: PointerEvent) {
    const x = e.clientX - (e.currentTarget as Element).getBoundingClientRect().left;
    const i = Math.floor(x / slot);
    at = i >= 0 && i < bars.length ? i : null;
  }

  const spoken = $derived(`${title}, ${unit}: ${bars.filter((b) => b.value).map((b) => `${b.label} ${number(b.value)}`).join(', ')}`);
</script>

<figure class="group">
  <figcaption class="head">
    <span>{title}</span>
    <span class="unit" data-testid="column-readout">{at === null || !bars[at] ? unit : `${bars[at].label}: ${number(bars[at].value)}`}</span>
  </figcaption>
  <div class="plot" bind:clientWidth={width}>
    {#if width}
      <svg {width} height={H} viewBox="0 0 {width} {H}" role="img" aria-label={spoken} onpointermove={point} onpointerdown={point} onpointerleave={() => (at = null)}>
        {#each lines as v (v)}
          <line class="grid" x1="0" x2={plot} y1={y(v)} y2={y(v)} />
          <text class="yl" x={width} y={y(v) + 4}>{number(v)}</text>
        {/each}
        {#each bars as b, i (b.key)}
          {#if b.value}<path class="col" class:pale={at !== null && at !== i} d={column(i, b.value)} />{/if}
        {/each}
        <line class="base" x1="0" x2={plot} y1={H - BOTTOM} y2={H - BOTTOM} />
        {#each ticks as t (t.i)}
          <text class="xl" class:first={t.i === 0} class:last={t.i === bars.length - 1 && t.i > 0} x={t.i === 0 ? 0 : t.i === bars.length - 1 ? plot : slot * (t.i + 0.5)} y={H - 4}>{t.text}</text>
        {/each}
      </svg>
    {/if}
  </div>
</figure>

<style>
  figure {
    margin: 0;
    padding: var(--rr-space-3) var(--rr-space-4);
  }

  .head {
    display: flex;
    gap: var(--rr-space-2);
    justify-content: space-between;
    font-size: var(--rr-text-sub);
    font-weight: var(--rr-weight-semibold);
  }

  .unit {
    font-size: var(--rr-text-foot);
    font-variant-numeric: tabular-nums;
    font-weight: var(--rr-weight-regular);
    color: var(--rr-label2);
  }

  .plot {
    margin-top: var(--rr-space-2);
  }

  svg {
    display: block;
    touch-action: pan-y;
  }

  .grid {
    stroke: var(--rr-sep);
    stroke-width: 1;
  }

  .base {
    stroke: var(--rr-sep-strong);
    stroke-width: 1;
  }

  .col {
    fill: var(--rr-accent);
  }

  .col.pale {
    opacity: 0.4;
  }

  .yl,
  .xl {
    fill: var(--rr-label2);
    font-size: var(--rr-text-axis);
    font-variant-numeric: tabular-nums;
  }

  .yl,
  .xl.last {
    text-anchor: end;
  }

  .xl {
    text-anchor: middle;
  }

  .xl.first {
    text-anchor: start;
  }
</style>
