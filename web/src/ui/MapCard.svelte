<script lang="ts">
  /** The station selected on a map: its callsign and place, then the figures; a tap opens its details. `children` adds a button. */
  import type { Snippet } from 'svelte';

  let { call, place, figures, onclick, children }: { call: string; place: string; figures: string; onclick: () => void; children?: Snippet } = $props();
</script>

<div class="who" data-testid="map-card">
  <button class="about" {onclick}>
    <span class="line"><b>{call}</b> {place}</span>
    <span class="sub">{figures}</span>
  </button>
  {@render children?.()}
</div>

<style>
  .who {
    display: flex;
    gap: var(--rr-space-2);
    align-items: center;
    padding-right: var(--rr-space-1-5);
    border-radius: var(--rr-radius-l);
    background: var(--rr-surface);
    box-shadow: 0 2px 12px var(--rr-shadow-thumb);
  }

  .about {
    display: flex;
    flex: 1;
    flex-direction: column;
    justify-content: center;
    min-width: 0;
    min-height: var(--rr-button-large);
    padding: var(--rr-space-1-5) 0 var(--rr-space-1-5) var(--rr-space-3);
    text-align: left;
  }

  .line,
  .sub {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .line {
    font-size: var(--rr-text-sub);
    line-height: var(--rr-leading-sub);
    color: var(--rr-label2);
  }

  .line b {
    color: var(--rr-label);
  }

  .sub {
    font-size: var(--rr-text-foot);
    font-variant-numeric: tabular-nums;
    line-height: var(--rr-leading-foot);
    color: var(--rr-label2);
  }
</style>
