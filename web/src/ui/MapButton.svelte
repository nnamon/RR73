<script lang="ts">
  /**
   * The station map's button at the end of a header row: a 44 pt target that reaches over the
   * edges of a 36 pt row. On a phone (`swap`) it puts the map in the list's place and back, and
   * shows what a tap brings; on a large screen it turns the map beside the list on and off.
   */
  import Icon from './Icon.svelte';

  let { on, swap = false, onclick }: { on: boolean; swap?: boolean; onclick: () => void } = $props();
</script>

<button class:off={!swap && !on} aria-label={swap && on ? 'List' : 'Map'} aria-pressed={swap ? undefined : on} {onclick}><Icon name={swap && on ? 'list' : 'map'} size={22} /></button>

<style>
  button {
    display: flex;
    flex: none;
    align-items: center;
    justify-content: center;
    width: var(--rr-tap);
    height: var(--rr-tap);
    margin: calc((var(--rr-filters) - var(--rr-tap)) / 2) 0;
    margin-left: auto;
    color: var(--rr-accent);
  }

  .off {
    color: var(--rr-label3);
  }
</style>
