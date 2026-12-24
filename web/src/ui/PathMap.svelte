<script lang="ts">
  /**
   * The path from the operator to one station in a sheet: a still map as close as both ends fit.
   * With only the station's country known, the dot is hollow. Nothing shows when neither a grid nor
   * the country file places both ends.
   */
  import StationMap from './StationMap.svelte';
  import { baseCall } from '../lib/decode/marking';
  import { inCountry } from '../lib/map/stations';
  import { gridCentre, reference } from '../lib/reference';
  import { clock } from '../lib/state/now.svelte';
  import { settings } from '../lib/state/settings.svelte';

  let { call, grid, from = settings.grid }: { call: string; grid: string | null; from?: string } = $props();

  let countries = $state.raw(reference.loadedCountries());
  if (!reference.loadedCountries()) void reference.warm().then(() => (countries = reference.loadedCountries()));

  const centre = $derived(gridCentre(from) ?? (settings.callsign ? inCountry(countries, settings.callsign) : null));
  const exact = $derived(grid ? gridCentre(grid) : null);
  const at = $derived(exact ?? inCountry(countries, call));
  const id = $derived(baseCall(call));
</script>

{#if centre && at}
  <div class="path">
    <StationMap
      {centre}
      dots={[{ id, label: call, at, approx: !exact, strength: 0.6, colour: null, age: 0, fresh: false, rank: 0 }]}
      label="Map of the path to {call}"
      selected={id}
      nowMs={clock.ms}
      still
      fit="path"
    />
  </div>
{/if}

<style>
  .path {
    display: flex;
    height: var(--rr-map-path);
    margin-top: var(--rr-space-3);
    overflow: hidden;
    border-radius: var(--rr-radius-l);
  }
</style>
