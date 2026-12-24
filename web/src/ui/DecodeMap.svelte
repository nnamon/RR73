<script lang="ts">
  /**
   * Operate's map in FT8, FT4 and LQ8: the stations of the decode list, through the same filter
   * and Hide worked (lib/map/stations.ts), in their decode colours. A tap selects a station as a
   * tap on its row does, and a card gives its country, distance and signal, with Call.
   */
  import MapCard from './MapCard.svelte';
  import NoMapYet from './NoMapYet.svelte';
  import StationMap from './StationMap.svelte';
  import { kmText, type MapDot } from '../lib/map/draw';
  import { inCountry, mapStations, type MapStation } from '../lib/map/stations';
  import { showsRow, type Facts, type Filter, type SlotDecodes } from '../lib/decode/list';
  import { baseCall } from '../lib/decode/marking';
  import { signed, utcTime } from '../lib/clock/format';
  import { log } from '../lib/log/log.svelte';
  import { bare } from '../lib/qso/messages';
  import { displayName, gridCentre, gridPath, type DxccIndex } from '../lib/reference';
  import { gridsHeard } from '../lib/state/grids';
  import { clock } from '../lib/state/now.svelte';
  import { qso, select, type Selected } from '../lib/state/qso.svelte';
  import { settings } from '../lib/state/settings.svelte';

  let {
    slots,
    facts,
    filter,
    hideWorked,
    countries,
    active = true,
    onselect,
    oncall,
    ondetail,
  }: {
    /** Newest first. */
    slots: readonly SlotDecodes[];
    facts: Facts;
    filter: Filter;
    hideWorked: boolean;
    countries: DxccIndex | null;
    active?: boolean;
    onselect: (s: Selected) => void;
    oncall: (s: Selected) => void;
    ondetail: (s: Selected) => void;
  } = $props();

  /** The middle of the map: the operator's grid, or their country until it is set. */
  const centre = $derived(gridCentre(settings.grid) ?? (settings.callsign ? inCountry(countries, settings.callsign) : null));

  const logged = $derived.by(() => {
    const grids = new Map<string, string>();
    // Newest first in the log: the first grid of a callsign is the latest.
    for (const q of log.live) if (q.gridsquare && !grids.has(baseCall(q.call))) grids.set(baseCall(q.call), q.gridsquare);
    return grids;
  });
  const partner = $derived(qso.st.partner ? baseCall(bare(qso.st.partner.call)) : null);
  const stations = $derived.by(() => {
    if (!active) return [];
    return mapStations(slots, {
      facts,
      shows: (f) => showsRow(f, filter, settings.rxHz, hideWorked),
      keep: partner,
      entries: settings.highlights,
      memory: gridsHeard,
      logged: (key) => logged.get(key) ?? null,
      countries,
      myCall: settings.callsign,
    });
  });
  const byKey = $derived(new Map(stations.map((s) => [s.key, s])));

  const newest = $derived(slots.find((s) => s.decodes.length)?.startUtcMs ?? 0);
  const HOUR = 3_600_000;
  const dots = $derived(
    stations.map((s): MapDot => {
      const strength = Math.min(1, Math.max(0, (s.decode.snr_db + 24) / 34));
      const rank = s.toYou ? 0 : Number.isFinite(s.rank) ? 1 + s.rank : 100;
      return {
        id: s.key,
        label: s.call,
        at: s.at,
        approx: s.grid === null,
        strength,
        colour: s.colour,
        age: Math.min(1, (newest - s.slotStartMs) / HOUR),
        fresh: s.slotStartMs === newest,
        rank: rank + (1 - strength) / 2,
        strong: s.toYou,
      };
    }),
  );

  const chosen = $derived.by(() => {
    const id = qso.selected?.id;
    return id === undefined ? null : (stations.find((s) => s.ids.has(id)) ?? null);
  });
  /** From the middle of the operator's grid to the middle of the station's, as on every screen. */
  const path = (s: MapStation) => (s.grid ? gridPath(settings.grid, s.grid) : null);
  const farthest = $derived(stations.reduce((m, s) => Math.max(m, path(s)?.km ?? 0), 0));
  const count = $derived(`${stations.length} ${stations.length === 1 ? 'station' : 'stations'}`);
  const caption = $derived(stations.length ? (farthest ? `${count}, farthest ${kmText(farthest)}` : count) : null);

  const asSelected = (s: MapStation): Selected => ({ decode: s.decode, slotStartMs: s.slotStartMs, id: s.id });
  const country = (s: MapStation) => {
    const r = countries?.lookup(s.call);
    return r?.found ? displayName(r.dxccEntity) : null;
  };

  function tap(id: string | null) {
    const s = id ? byKey.get(id) : null;
    if (!s || s === chosen) select(null);
    else onselect(asSelected(s));
  }
  const withStation = (f: (s: Selected) => void) => (id: string) => {
    const s = byKey.get(id);
    if (s) f(asSelected(s));
  };
</script>

{#if centre}
  <StationMap
    {centre}
    {dots}
    label="Map of {count} heard in the last hour"
    {caption}
    selected={chosen?.key ?? null}
    {partner}
    onAir={!!qso.onAir}
    nowMs={clock.ms}
    {active}
    onselect={tap}
    oncall={withStation(oncall)}
    ondetail={withStation(ondetail)}
  >
    {#if chosen}
      {@const s = chosen}
      {@const p = path(s)}
      <MapCard
        call={s.call}
        place={[country(s), s.grid].filter(Boolean).join(' · ')}
        figures={[p ? `${kmText(p.km)} · ${Math.round(p.bearingDeg)}°` : null, `${signed(Math.round(s.decode.snr_db))} dB`, utcTime(s.slotStartMs)].filter(Boolean).join(' · ')}
        onclick={() => ondetail(asSelected(s))}
      >
        <button class="call" disabled={s.key === partner} onclick={() => oncall(asSelected(s))}>Call</button>
      </MapCard>
    {/if}
  </StationMap>
{:else}
  <NoMapYet />
{/if}

<style>
  .call {
    flex: none;
    min-width: 64px;
    height: var(--rr-tap);
    padding: 0 var(--rr-space-4);
    border-radius: var(--rr-radius-button);
    background: var(--rr-accent-soft);
    font-size: var(--rr-text-body);
    font-weight: var(--rr-weight-semibold);
    color: var(--rr-accent);
  }

  .call:disabled {
    opacity: 0.4;
  }
</style>
