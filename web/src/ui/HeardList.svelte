<script lang="ts">
  /**
   * Spots › Heard you: the stations that reported the operator's signal to PSK Reporter in the
   * last 30 min, live from its MQTT feed (lib/state/heard.svelte.ts), on a map and as a list,
   * newest first. Each row: the receiver, its grid and distance, the band, the SNR it heard and the
   * time. A tap on a receiver, on the map or in the list, marks it in both.
   */
  import StationMap from './StationMap.svelte';
  import { kmText, type MapDot } from '../lib/map/draw';
  import { inCountry, inGrid } from '../lib/map/stations';
  import { utcHm } from '../lib/clock/format';
  import { gridCentre, gridPath, normaliseGrid, reference } from '../lib/reference';
  import { heard } from '../lib/state/heard.svelte';
  import { clock } from '../lib/state/now.svelte';
  import { practice } from '../lib/state/practice.svelte';
  import { settings } from '../lib/state/settings.svelte';

  const km = (locator: string) => {
    const p = gridPath(settings.grid, locator);
    return p ? `${Math.round(p.km).toLocaleString('en-GB')} km` : null;
  };
  const snr = (db: number | null) => (db === null ? '' : `${db < 0 ? '−' : '+'}${String(Math.abs(Math.round(db))).padStart(2, '0')} dB`);

  const locator = (h: { locator: string }) => normaliseGrid(h.locator) || h.locator.slice(0, 4);

  let countries = $state.raw(reference.loadedCountries());
  if (!reference.loadedCountries()) void reference.warm().then(() => (countries = reference.loadedCountries()));
  const centre = $derived(gridCentre(settings.grid) ?? (settings.callsign ? inCountry(countries, settings.callsign) : null));
  let selected = $state<string | null>(null);
  const HALF_HOUR = 30 * 60_000;
  /** One dot for each receiver, from its latest report on any band. */
  const dots = $derived.by(() => {
    const out = new Map<string, MapDot>();
    const newest = (heard.list[0]?.atS ?? 0) * 1000;
    for (const h of heard.list) {
      if (out.has(h.receiver)) continue;
      const exact = inGrid(locator(h), h.receiver);
      const at = exact ?? inCountry(countries, h.receiver);
      const strength = Math.min(1, Math.max(0, ((h.snrDb ?? -10) + 24) / 34));
      const age = Math.min(1, (newest - h.atS * 1000) / HALF_HOUR);
      if (at) out.set(h.receiver, { id: h.receiver, label: h.receiver, at, approx: !exact, strength, colour: 'accent', age, rank: age + (1 - strength) / 2 });
    }
    return [...out.values()];
  });
  const farthest = $derived(heard.list.reduce((m, h) => Math.max(m, gridPath(settings.grid, h.locator)?.km ?? 0), 0));
  const count = $derived(`${dots.length} ${dots.length === 1 ? 'receiver' : 'receivers'}`);

  const empty = $derived.by(() => {
    if (!settings.callsign.trim()) return 'Set your callsign in Settings to see who hears you.';
    if (practice.on) return 'Paused while the practice band is on.';
    if (heard.feed === 'refused') return 'PSK Reporter’s feed refused the connection.';
    if (heard.feed === 'retrying') return 'PSK Reporter’s feed is unreachable. RR73 tries again within 5 min.';
    if (heard.feed === 'connecting') return 'Connecting to PSK Reporter’s feed.';
    return 'Stations that report your signal to PSK Reporter appear here within minutes of each transmission.';
  });
</script>

<div class="section">
  <h2 class="section-head">Heard you, last 30 min</h2>
  {#if heard.list.length}
    {#if centre && dots.length}
      <div class="group map">
        <StationMap {centre} {dots} label="Map of {count} that heard you" caption={farthest ? `${count}, farthest ${kmText(farthest)}` : count} {selected} nowMs={clock.ms} still onselect={(id) => (selected = id === selected ? null : id)} />
      </div>
    {/if}
    <ul class="group" aria-label="Stations that heard you in the last 30 min">
      {#each heard.list as h (`${h.receiver}|${h.band}`)}
        {@const dist = km(h.locator)}
        <li>
          <button class="row hr" class:sel={h.receiver === selected} aria-pressed={h.receiver === selected} onclick={() => (selected = h.receiver === selected ? null : h.receiver)}>
            <span class="row-main">
              <span class="row-title mono">{h.receiver}</span>
              <span class="row-sub">{[locator(h), dist, h.band].filter(Boolean).join(' · ')}</span>
            </span>
            <span class="side">
              <span class="snr mono">{snr(h.snrDb)}</span>
              <span class="row-sub mono">{utcHm(h.atS * 1000)} UTC</span>
            </span>
          </button>
        </li>
      {/each}
    </ul>
  {:else}
    <div class="group"><p class="none" role="status">{empty}</p></div>
  {/if}
</div>

<style>
  .map {
    display: flex;
    height: var(--rr-map-inline);
    margin-bottom: var(--rr-space-3);
  }

  .hr {
    color: var(--rr-label);
  }

  .hr.sel {
    background: var(--rr-sel-tint);
  }

  /* On the tint the grey text takes the label colour, as on a selected decode row. */
  .hr.sel .row-sub {
    color: var(--rr-label);
  }

  li + li .hr::before {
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

  .side {
    display: flex;
    flex: none;
    flex-direction: column;
    align-items: flex-end;
  }

  .snr {
    font-size: var(--rr-text-body);
    color: var(--rr-label);
  }

  .none {
    padding: var(--rr-space-3) var(--rr-space-4);
    font-size: var(--rr-text-sub);
    line-height: var(--rr-leading-sub);
    color: var(--rr-label2);
  }
</style>
