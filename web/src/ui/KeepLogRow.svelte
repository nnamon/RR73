<script lang="ts">
  /**
   * A row for a .group in a Safari tab, which loses its log after a week without use: how to put
   * RR73 on the Home Screen or in the Dock. Nothing elsewhere (lib/app/platform.ts, keepLogBy).
   */
  import Icon from './Icon.svelte';
  import { keepLog } from '../lib/app/platform';
  import { href } from '../lib/app/router.svelte';

  let {
    to = ['logging', 'a-log-in-a-browser-tab'],
  }: {
    /** The guide's page and section it opens. */
    to?: [string, string];
  } = $props();
</script>

{#if keepLog}
  <a class="row" href={href('settings', 'guide', ...to)} data-testid="keep-log">
    <span class="row-main"><span class="row-title">{keepLog === 'dock' ? 'Add to Dock' : 'Add to Home Screen'}</span><span class="row-sub">Browser-tab logs clear after 7 days of inactivity</span></span>
    <Icon name="chevright" size={13} class="row-chevron" />
  </a>
{/if}

<style>
  .row {
    color: var(--rr-label);
  }
</style>
