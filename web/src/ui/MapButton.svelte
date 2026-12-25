<script lang="ts">
  /**
   * The station map's button in a header row, a 44 pt target. On a phone (`swap`) it puts the map
   * in the list's place and back, and shows what a tap brings. On a large screen the map stands
   * beside the list: a chip like Hide worked and Sort turns it on and off, ticked while it shows.
   */
  import Icon from './Icon.svelte';

  let { on, swap = false, onclick }: { on: boolean; swap?: boolean; onclick: () => void } = $props();
</script>

{#if swap}
  <button class="swap" aria-label={on ? 'List' : 'Map'} {onclick}><Icon name={on ? 'list' : 'map'} size={22} /></button>
{:else}
  <button class="toggle" class:on aria-pressed={on} {onclick}>
    <span class="pill">{#if on}<Icon name="check" size={13} />{/if}Map</span>
  </button>
{/if}

<style>
  button {
    display: flex;
    flex: none;
    align-items: center;
    justify-content: center;
    min-width: var(--rr-tap);
    height: var(--rr-tap);
    margin-left: auto;
  }

  /* Reaches over the edges of a 36 pt row. */
  .swap {
    margin-top: calc((var(--rr-filters) - var(--rr-tap)) / 2);
    margin-bottom: calc((var(--rr-filters) - var(--rr-tap)) / 2);
    color: var(--rr-accent);
  }

  .toggle {
    padding: 0 var(--rr-space-half);
  }

  .pill {
    display: flex;
    gap: var(--rr-space-1);
    align-items: center;
    height: var(--rr-chip);
    padding: 0 calc(var(--rr-space-2) + var(--rr-space-half));
    border-radius: var(--rr-radius-pill);
    background: var(--rr-fill-bg);
    font-size: var(--rr-text-sub);
    font-weight: var(--rr-weight-semibold);
  }

  .on .pill {
    background: var(--rr-accent-fill);
    color: var(--rr-on-fill);
  }

  .toggle:focus-visible {
    outline: none;
  }

  .toggle:focus-visible .pill {
    outline: 2px solid var(--rr-accent);
    outline-offset: 1px;
  }
</style>
