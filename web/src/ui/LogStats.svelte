<script lang="ts">
  /**
   * Log › Statistics: the QSOs the search found, in numbers (lib/log/stats.ts). Totals, the grids
   * worked on a map, then bars by band and mode, columns by day, month or year and by UTC hour, the
   * countries with their bands and the farthest QSO. A tap on a band, mode, country or grid
   * adds it to the search, so the list shows those QSOs.
   */
  import ColumnChart from './ColumnChart.svelte';
  import Icon from './Icon.svelte';
  import MapCard from './MapCard.svelte';
  import StationMap from './StationMap.svelte';
  import { openEditor } from '../lib/log/log.svelte';
  import { displayMode } from '../lib/log/qso';
  import { wordFor, type CountryOf } from '../lib/log/search';
  import { placeOf, logStats, type Count } from '../lib/log/stats';
  import type { Qso } from '../lib/log/types';
  import { dateText } from '../lib/log/view';
  import { kmText } from '../lib/map/draw';
  import { inCountry } from '../lib/map/stations';
  import { gridCentre, gridPath, type DxccIndex } from '../lib/reference';
  import { settings } from '../lib/state/settings.svelte';

  let {
    qsos,
    query,
    countries,
    countryOf,
    onword,
  }: {
    qsos: readonly Qso[];
    query: string;
    countries: DxccIndex | null;
    /** The search's own, which has each QSO's text ready. */
    countryOf: CountryOf;
    /** Adds a word to the search. */
    onword: (word: string) => void;
  } = $props();

  const narrow = (r: Count) => onword(wordFor(r.label, r.qsos, qsos, countryOf));

  const s = $derived(logStats(qsos, countries, settings.grid));
  const number = (n: number) => n.toLocaleString('en-GB');
  const plural = (n: number, one: string, many = `${one}s`) => `${number(n)} ${n === 1 ? one : many}`;

  const tiles = $derived([
    { label: 'QSOs', value: s.qsos },
    { label: 'Callsigns', value: s.calls },
    { label: 'Countries', value: s.countries },
    { label: 'Grids', value: s.grids.length },
    { label: 'CQ zones', value: s.zones },
    { label: 'Continents', value: s.continents },
  ]);

  /** The bands' bars count QSOs or countries. */
  let measure = $state<'qsos' | 'countries'>('qsos');
  const bandBars = $derived(s.bands.map((b) => ({ ...b, value: b[measure] })));
  const modeBars = $derived(s.modes.map((m) => ({ ...m, value: m.qsos })));

  // The grids worked: the busiest 60 carry their name.
  const inGrid = $derived.by(() => {
    const out = new Map<string, number>();
    for (const q of qsos) {
      const g = q.gridsquare.trim().slice(0, 4).toUpperCase();
      out.set(g, (out.get(g) ?? 0) + 1);
    }
    return out;
  });
  const centre = $derived(gridCentre(settings.grid) ?? (settings.callsign ? inCountry(countries, settings.callsign) : null));
  let grid = $state<string | null>(null);
  const dots = $derived.by(() => {
    const most = Math.max(1, ...s.grids.map((g) => inGrid.get(g) ?? 0));
    const order = [...s.grids].sort((a, b) => (inGrid.get(b) ?? 0) - (inGrid.get(a) ?? 0));
    const named = new Set(order.slice(0, 60));
    return s.grids.flatMap((g) => {
      const at = gridCentre(g);
      const n = inGrid.get(g) ?? 0;
      return at ? [{ id: g, label: named.has(g) || g === grid ? g : '', at, strength: 0.15 + 0.6 * Math.sqrt(n / most), colour: 'accent', age: 0, rank: -n }] : [];
    });
  });
  const chosen = $derived.by(() => {
    if (!grid || !inGrid.has(grid)) return null;
    const path = gridPath(settings.grid, grid);
    const here = qsos.filter((q) => q.gridsquare.trim().toUpperCase().startsWith(grid!));
    return {
      grid,
      place: placeOf(countries, here[0]?.call ?? '')?.name ?? '',
      figures: [plural(here.length, 'QSO'), path ? `${kmText(path.km)} · ${Math.round(path.bearingDeg)}°` : null].filter(Boolean).join(' · '),
    };
  });

  const TIME = { day: 'By day', month: 'By month', year: 'By year' } as const;
  const timeBars = $derived(s.time.bars.map((b) => ({ key: b.key, label: b.label, value: b.qsos })));
  /** The first, middle and last column named: "11 Oct", "Oct 25" or "2025". */
  const timeTicks = $derived.by(() => {
    const n = timeBars.length;
    const short = (label: string) => (s.time.unit === 'day' ? label.replace(/ \d{4}$/, '') : label);
    return [...new Set(n > 4 ? [0, Math.floor((n - 1) / 2), n - 1] : n > 1 ? [0, n - 1] : [0])].filter((i) => i < n).map((i) => ({ i, text: short(timeBars[i].label) }));
  });
  const two = (h: number) => String(h).padStart(2, '0');
  const hourBars = $derived(s.hours.map((value, h) => ({ key: String(h), label: `${two(h)}:00 UTC`, value })));
  const hourTicks = [0, 6, 12, 18, 23].map((i) => ({ i, text: two(i) }));

  const FEW = 8;
  let all = $state(false);
  const listed = $derived(all ? s.byCountry : s.byCountry.slice(0, FEW));
</script>

{#snippet barRows(rows: readonly (Count & { value: number })[], one: string, many: string)}
  {@const most = Math.max(1, ...rows.map((r) => r.value))}
  <ul class="bars">
    {#each rows as r (r.label)}
      <li>
        <button class="bar-row" aria-label="{r.label}: {plural(r.value, one, many)}. Show these QSOs" onclick={() => narrow(r)}>
          <span class="name">{r.label}</span>
          <span class="track"><i style:width="{(r.value / most) * 100}%"></i></span>
          <span class="value">{number(r.value)}</span>
        </button>
      </li>
    {/each}
  </ul>
{/snippet}

{#if query.trim()}
  <p class="for">{plural(s.qsos, 'QSO')} for {query.trim()}</p>
{/if}
<div class="section">
  <dl class="group tiles" aria-label="Totals">
    {#each tiles as t (t.label)}
      <div><dt>{t.label}</dt><dd>{number(t.value)}</dd></div>
    {/each}
  </dl>
</div>

{#if centre && dots.length}
  <div class="section">
    <div class="group map">
      <StationMap {centre} {dots} label="Map of {plural(dots.length, 'grid')} worked" caption="{plural(dots.length, 'grid')} worked" selected={chosen?.grid ?? null} nowMs={null} still leastKm={2000} onselect={(id) => (grid = id === grid ? null : id)}>
        {#if chosen}
          {@const c = chosen}
          <MapCard call={c.grid} place={c.place} figures={c.figures} onclick={() => onword(c.grid)} />
        {/if}
      </StationMap>
    </div>
  </div>
{/if}

<div class="section">
  <div class="group">
    <div class="head">
      <h2 id="stats-bands">By band</h2>
      <div class="seg measure" role="radiogroup" aria-label="Count for each band">
        {#each [['qsos', 'QSOs'], ['countries', 'Countries']] as const as [id, label] (id)}
          <label class="seg-i" class:on={measure === id}><input class="visually-hidden" type="radio" name="stats-measure" value={id} checked={measure === id} onchange={() => (measure = id)} />{label}</label>
        {/each}
      </div>
    </div>
    {#if measure === 'qsos'}{@render barRows(bandBars, 'QSO', 'QSOs')}{:else}{@render barRows(bandBars, 'country', 'countries')}{/if}
  </div>
</div>

{#if modeBars.length > 1}
  <div class="section">
    <div class="group">
      <div class="head"><h2>By mode</h2></div>
      {@render barRows(modeBars, 'QSO', 'QSOs')}
    </div>
  </div>
{/if}

{#if timeBars.length > 1}
  <div class="section"><ColumnChart title={TIME[s.time.unit]} unit="QSOs" bars={timeBars} ticks={timeTicks} /></div>
{/if}
<div class="section"><ColumnChart title="By hour, UTC" unit="QSOs" bars={hourBars} ticks={hourTicks} /></div>

{#if s.byCountry.length}
  <div class="section">
    <h2 class="section-head">Countries</h2>
    <ul class="group" aria-label="Countries worked">
      {#each listed as c (c.label)}
        <li>
          <button class="row country" onclick={() => narrow(c)}>
            <span class="row-main"><span class="row-title">{c.label}</span><span class="row-sub">{c.bands.join(' ')}</span></span>
            <span class="row-value">{number(c.qsos)}</span>
          </button>
        </li>
      {/each}
      {#if s.byCountry.length > FEW}
        <li><button class="row more" onclick={() => (all = !all)}>{all ? `Show the first ${FEW}` : `Show all ${number(s.byCountry.length)}`}</button></li>
      {/if}
    </ul>
  </div>
{/if}

{#if s.farthest}
  {@const f = s.farthest}
  <div class="section">
    <h2 class="section-head">Farthest QSO</h2>
    <div class="group">
      <button class="row country" onclick={() => openEditor(f.qso.id)}>
        <span class="row-main">
          <span class="row-title">{f.qso.call}</span>
          <span class="row-sub">{[placeOf(countries, f.qso.call)?.name, `${f.qso.band} ${displayMode(f.qso)}`, dateText(f.qso.start)].filter(Boolean).join(' · ')}</span>
        </span>
        <span class="row-value">{kmText(f.km)}</span>
        <Icon name="chevright" size={13} class="row-chevron" />
      </button>
    </div>
  </div>
{/if}

<style>
  .for {
    margin-top: var(--rr-space-2);
    padding: 0 var(--rr-space-8);
    font-size: var(--rr-text-sub);
    color: var(--rr-label2);
    text-align: center;
  }

  .tiles {
    display: grid;
    grid-template-columns: repeat(3, 1fr);
    gap: var(--rr-space-3) var(--rr-space-2);
    margin: 0;
    padding: var(--rr-space-3) var(--rr-space-4);
  }

  .tiles > div {
    display: flex;
    flex-direction: column-reverse;
    min-width: 0;
  }

  dt {
    font-size: var(--rr-text-foot);
    line-height: var(--rr-leading-foot);
    color: var(--rr-label2);
  }

  dd {
    margin: 0;
    font-size: var(--rr-text-title);
    font-variant-numeric: tabular-nums;
    font-weight: var(--rr-weight-semibold);
  }

  .map {
    display: flex;
    height: var(--rr-map-tall);
  }

  .head {
    display: flex;
    gap: var(--rr-space-3);
    align-items: center;
    justify-content: space-between;
    min-height: var(--rr-tap);
    padding: var(--rr-space-1) var(--rr-space-2) 0 var(--rr-space-4);
  }

  .head h2 {
    font-size: var(--rr-text-sub);
    font-weight: var(--rr-weight-semibold);
  }

  .measure {
    flex: none;
    width: 200px;
  }

  .bars {
    padding-bottom: var(--rr-space-1);
  }

  .bar-row {
    display: flex;
    gap: var(--rr-space-2);
    align-items: center;
    width: 100%;
    height: var(--rr-tap);
    padding: 0 var(--rr-space-4);
  }

  .name {
    flex: none;
    width: 3.4em;
    font-size: var(--rr-text-sub);
    text-align: left;
  }

  .track {
    flex: 1;
    min-width: 0;
  }

  .track i {
    display: block;
    height: 16px;
    min-width: 2px;
    border-radius: 0 var(--rr-radius-s) var(--rr-radius-s) 0;
    background: var(--rr-accent);
  }

  .value {
    flex: none;
    min-width: 3em;
    font-size: var(--rr-text-sub);
    font-variant-numeric: tabular-nums;
    color: var(--rr-label2);
    text-align: right;
  }

  .country {
    color: var(--rr-label);
  }

  .country .row-value {
    font-variant-numeric: tabular-nums;
  }

  .more {
    color: var(--rr-accent);
  }

  li + li .row::before {
    content: '';
    position: absolute;
    top: 0;
    right: 0;
    left: var(--rr-space-4);
    height: var(--rr-hairline);
    background: var(--rr-sep);
    transform: scaleY(0.5);
    transform-origin: 0 0;
  }

  @media (hover: hover) {
    .bar-row:hover,
    .country:hover {
      background: var(--rr-hover);
    }
  }
</style>
