<script lang="ts">
  /**
   * Operate's empty list for a new operator. Until the callsign and grid are set it has their
   * fields; until the log has a QSO, the practice band and the guide. In a Safari tab, which
   * loses its log after a week without use, it also shows how to get the app.
   *
   * `typing` is true while the fields are in use, and the pane keeps this panel in place of the
   * decodes that arrive meanwhile. It ends as the focus leaves the panel, with a tap outside it, and
   * after a tap on the practice band or a link. A tap on Use GPS keeps it: its result shows here.
   */
  import Icon from './Icon.svelte';
  import KeepLogRow from './KeepLogRow.svelte';
  import StationFields, { type FieldMessage } from './StationFields.svelte';
  import { href } from '../lib/app/router.svelte';
  import { setPracticeOn } from '../lib/practice/runtime.svelte';
  import { practice } from '../lib/state/practice.svelte';
  import { stationSet } from '../lib/state/setup.svelte';

  let { typing = $bindable(false) }: { typing?: boolean } = $props();

  let message = $state<FieldMessage | null>(null);
  let panel = $state<HTMLElement>();
  let fields = $state<HTMLElement>();
  const holds = (el: HTMLElement | undefined, t: EventTarget | null) => t instanceof Node && !!el?.contains(t);

  /** A tap on the panel is under way. It takes the focus from a field, on Safari only after the finger lifts. */
  let tapping = false;
  let lifted: ReturnType<typeof setTimeout> | undefined;

  function ondown(e: PointerEvent) {
    clearTimeout(lifted);
    tapping = holds(panel, e.target);
    if (tapping) return;
    // The panel goes away under the field, which Safari doesn't tell it, so it saves its text first.
    if (holds(panel, document.activeElement)) (document.activeElement as HTMLElement).blur();
    typing = false;
  }

  function onlift() {
    lifted = setTimeout(() => (tapping = false), 500);
  }

  function onclick(e: MouseEvent) {
    if (!holds(panel, e.target) || (e.target as Element).closest('button')) return;
    // Once the tap has reached the switch or the link.
    setTimeout(() => {
      if (!holds(fields, document.activeElement)) typing = false;
    });
  }
</script>

<svelte:window onpointerdown={ondown} onpointerup={onlift} onpointercancel={onlift} {onclick} />

<div
  class="setup"
  data-testid="set-up"
  bind:this={panel}
  onfocusout={(e) => {
    if (!tapping && !holds(panel, e.relatedTarget)) typing = false;
  }}
>
  {#if !stationSet()}
    <div class="section" bind:this={fields} onfocusin={() => (typing = true)}>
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
