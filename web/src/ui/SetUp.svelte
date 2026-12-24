<script lang="ts">
  /**
   * Operate's empty list for a new operator. Until the callsign and grid are set it has their
   * fields; until the log has a QSO, the practice band and the guide. In a Safari tab, which
   * loses its log after a week without use, it also shows how to get the app.
   */
  import Icon from './Icon.svelte';
  import KeepLogRow from './KeepLogRow.svelte';
  import StationFields, { type FieldMessage } from './StationFields.svelte';
  import { href } from '../lib/app/router.svelte';
  import { setPracticeOn } from '../lib/practice/runtime.svelte';
  import { practice } from '../lib/state/practice.svelte';
  import { stationSet } from '../lib/state/setup.svelte';

  let message = $state<FieldMessage | null>(null);
</script>

<div class="setup" data-testid="set-up">
  {#if !stationSet()}
    <div class="section">
      <h2 class="section-head">Station</h2>
      <div class="group"><StationFields bind:message /></div>
      <p class="section-foot" class:err={message?.bad} role="status">{message?.text ?? 'You need a callsign and grid to transmit.'}</p>
    </div>
  {/if}
  <div class="section">
    <div class="group">
      <label class="row">
        <span class="row-main"><span class="row-title">Practice band</span><span class="row-sub">Simulated stations, no radio needed</span></span>
        <input type="checkbox" role="switch" class="switch" checked={practice.on} onchange={(e) => void setPracticeOn(e.currentTarget.checked)} />
      </label>
      <KeepLogRow to={['getting-started', 'installing']} />
      <a class="row link" href={href('settings', 'guide', 'getting-started')}>
        <span class="row-main"><span class="row-title">Getting started guide</span></span>
        <Icon name="chevright" size={13} class="row-chevron" />
      </a>
    </div>
  </div>
</div>

<style>
  .setup {
    max-width: var(--rr-form);
    margin: 0 auto;
    padding: 0 0 var(--rr-space-4) var(--rr-safe-left);
  }

  .err {
    color: var(--rr-tx-text);
  }

  .link {
    color: var(--rr-label);
  }

  label.row {
    cursor: pointer;
  }
</style>
