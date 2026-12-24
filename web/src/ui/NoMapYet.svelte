<script lang="ts">
  /** In the map's place until the operator has a grid, or a callsign that gives a country, to draw it around. */
  import { href } from '../lib/app/router.svelte';
</script>

<div class="empty">
  <h2>No grid yet</h2>
  <p>The map is drawn around your grid.</p>
  <a href={href('settings', 'station')}>Set your grid</a>
</div>

<style>
  .empty {
    flex: 1;
    padding-top: var(--rr-space-6);
    background: var(--rr-plain);
  }

  a {
    display: inline-flex;
    align-items: center;
    min-height: var(--rr-tap);
    padding: 0 var(--rr-space-2);
    font-size: var(--rr-text-sub);
    color: var(--rr-accent);
  }
</style>
