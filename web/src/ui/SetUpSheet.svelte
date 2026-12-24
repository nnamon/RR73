<script lang="ts">
  /**
   * Callsign and grid, opened by a tap on something that transmits while one is missing
   * (lib/state/setup.svelte.ts). Nothing is saved until Done, so a transmission waiting for them
   * starts with Halt back on the screen. Closed any other way, what was tapped is off.
   */
  import Sheet from './Sheet.svelte';
  import StationFields, { type FieldMessage } from './StationFields.svelte';
  import { setup, stationDropped, stationSaved } from '../lib/state/setup.svelte';

  let fields = $state<StationFields>();
  let message = $state<FieldMessage | null>(null);

  $effect(() => {
    if (setup.open) message = null;
  });

  function submit(e: SubmitEvent) {
    e.preventDefault();
    if (fields?.commit(setup.gridNeeded)) stationSaved();
  }
</script>

<Sheet bind:open={setup.open} title="Callsign and grid" done={false} onclose={stationDropped}>
  {#if setup.open}
    <form onsubmit={submit}>
      <div class="group fields">
        <StationFields bind:this={fields} bind:message hold />
      </div>
      <p class="section-foot" class:err={message?.bad} role="status">{message?.text ?? 'You need a callsign and grid to transmit.'}</p>
      <div class="start"><button class="btn primary" type="submit">Done</button></div>
    </form>
  {/if}
</Sheet>

<style>
  .fields {
    margin-top: var(--rr-space-4);
  }

  .err {
    color: var(--rr-tx-text);
  }

  .start {
    display: flex;
    justify-content: center;
    margin-top: var(--rr-space-4);
  }
</style>
