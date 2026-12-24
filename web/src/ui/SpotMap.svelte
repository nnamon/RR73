<script lang="ts">
  /**
   * Operate's map in WSPR: the stations heard in the slots Operate keeps, 2 h of them, from their
   * latest spot (lib/wspr/heard.ts). The dot's size is the SNR. A tap selects a station as a tap
   * on its row does, which marks its trace on the waterfall, and a card gives the spot.
   */
  import MapCard from './MapCard.svelte';
  import NoMapYet from './NoMapYet.svelte';
  import StationMap from './StationMap.svelte';
  import { kmText, type MapDot } from '../lib/map/draw';
  import { inCountry } from '../lib/map/stations';
  import { signed, utcHm } from '../lib/clock/format';
  import { displayName, gridCentre, reference } from '../lib/reference';
  import { clock } from '../lib/state/now.svelte';
  import { settings } from '../lib/state/settings.svelte';
  import { wsprStation } from '../lib/state/wspr.svelte';
  import { heardStations, type HeardStation } from '../lib/wspr/heard';
  import { wattsText } from '../lib/wspr/power';
  import type { Spot } from '../lib/wspr/spots';

  let {
    slots,
    selectedId,
    active = true,
    onselect,
    ondetail,
  }: {
    /** Newest first. */
    slots: readonly { startUtcMs: number; spots: readonly Spot[] }[];
    selectedId: string | null;
    active?: boolean;
    /** The spot tapped, or null for the sea. */
    onselect: (s: Spot | null) => void;
    ondetail: (s: Spot) => void;
  } = $props();

  let countries = $state.raw(reference.loadedCountries());
  if (!reference.loadedCountries()) void reference.warm().then(() => (countries = reference.loadedCountries()));

  const centre = $derived(gridCentre(wsprStation().grid) ?? (settings.callsign ? inCountry(countries, settings.callsign) : null));
  const stations = $derived(active ? heardStations(slots, countries) : []);
  const byKey = $derived(new Map(stations.map((s) => [s.key, s])));
  const newest = $derived(slots.find((s) => s.spots.length)?.startUtcMs ?? 0);
  const TWO_HOURS = 2 * 3_600_000;
  const dots = $derived(
    stations.map((s): MapDot => {
      const strength = Math.min(1, Math.max(0, (s.spot.snrDb + 30) / 40));
      const age = Math.min(1, (newest - s.spot.slotStartMs) / TWO_HOURS);
      return { id: s.key, label: s.spot.call!, at: s.at, approx: !s.spot.grid, strength, colour: null, age, fresh: s.spot.slotStartMs === newest, rank: age + (1 - strength) / 2 };
    }),
  );
  const chosen = $derived(selectedId === null ? null : (stations.find((s) => s.ids.has(selectedId)) ?? null));

  const farthest = $derived(stations.reduce((m, s) => Math.max(m, s.spot.km ?? 0), 0));
  const count = $derived(`${stations.length} ${stations.length === 1 ? 'station' : 'stations'}`);
  const caption = $derived(stations.length ? (farthest ? `${count}, farthest ${kmText(farthest)}` : count) : null);

  function place(s: HeardStation): string {
    const r = countries?.lookup(s.spot.call!);
    return [r?.found ? displayName(r.dxccEntity) : null, s.spot.grid].filter(Boolean).join(' · ');
  }
  const figures = ({ spot: s }: HeardStation) =>
    [s.km === null || s.bearingDeg === null ? null : `${kmText(s.km)} · ${Math.round(s.bearingDeg)}°`, `${signed(Math.round(s.snrDb))} dB`, s.powerDbm === null ? null : wattsText(s.powerDbm), utcHm(s.slotStartMs)].filter(Boolean).join(' · ');

  function tap(id: string | null) {
    const s = id ? byKey.get(id) : null;
    onselect(!s || s === chosen ? null : s.spot);
  }
</script>

{#if centre}
  <StationMap
    {centre}
    {dots}
    label="Map of {count} heard in the last 2 h"
    {caption}
    selected={chosen?.key ?? null}
    nowMs={clock.ms}
    {active}
    onselect={tap}
    ondetail={(id) => {
      const s = byKey.get(id);
      if (s) ondetail(s.spot);
    }}
  >
    {#if chosen}
      {@const s = chosen}
      <MapCard call={s.spot.call!} place={place(s)} figures={figures(s)} onclick={() => ondetail(s.spot)} />
    {/if}
  </StationMap>
{:else}
  <NoMapYet />
{/if}
