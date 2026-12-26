<script lang="ts">
  /**
   * Operate: one frame for every mode. The top bar, the audio banner and the waterfall stay; the
   * mode's pane (operate/panes.ts) brings the middle of the screen and its controls, with Halt.
   *
   * In compact width the frame is one column, as on the phone. In compact height (a phone on its
   * side) the middle takes the left and the full height, with the waterfall above the controls
   * on the right. In regular width the waterfall runs across at a third of the height, over the
   * middle and the transmit panel on the right, or over a bottom bar in a window taller than
   * wide. The top bar moves to the app in regular width, above every screen.
   */
  import ActivationChip from '../ui/ActivationChip.svelte';
  import AudioBanner from '../ui/AudioBanner.svelte';
  import StationBar from '../ui/StationBar.svelte';
  import Waterfall from '../ui/Waterfall.svelte';
  import NightDisplay from '../ui/NightDisplay.svelte';
  import { PANES, familyOf } from './operate/panes';
  import { logNow, qso, setFrequencies } from '../lib/state/qso.svelte';
  import { loggable } from '../lib/qso/sequencer';
  import { layout } from '../lib/app/layout.svelte';
  import { markedTxHz } from '../lib/qso/view';
  import { settings } from '../lib/state/settings.svelte';
  import { audio, resumeAudio, startAudio, tx } from '../lib/state/station.svelte';
  import { setWsprTxHz, wspr } from '../lib/state/wspr.svelte';
  import { keyboard, session, settle, tapToTune, tuneMark } from '../lib/state/keyboard.svelte';
  import { spaceHz } from '../lib/rtty/settings';

  /** False while another screen is pushed over Operate: the list keeps its place for the return. */
  let { active = true }: { active?: boolean } = $props();

  let wf = $state<ReturnType<typeof Waterfall>>();

  const family = $derived(familyOf(settings.mode));
  const Pane = $derived(PANES[family]);
  const isWspr = $derived(family === 'wspr');
  const isKeyboard = $derived(family === 'keyboard');

  // A selected spot's trace is marked on the waterfall.
  const selectedHz = $derived.by(() => {
    const id = wspr.selected;
    if (!isWspr || !id) return null;
    for (const s of wspr.slots) for (const p of s.spots) if (p.id === id) return p.audioHz;
    return null;
  });

  const live = $derived(audio.status === 'running');
</script>

<section class="operate {layout.size}" class:upright={layout.upright} class:keyboard={isKeyboard} aria-labelledby="operate-title">
  <h1 id="operate-title" class="visually-hidden">Operate</h1>
  {#if layout.size !== 'regular'}<StationBar />{/if}
  <div class="notes" data-part="notes">
    <ActivationChip />

    <AudioBanner
      status={audio.status}
      reason={audio.reason}
      error={audio.error}
      stoppedAtUtcMs={audio.stoppedAtUtcMs}
      onstart={() => void startAudio()}
      onresume={() => void resumeAudio()}
      logCall={family === 'ft' && loggable(qso.st.partner) ? (qso.st.partner?.call ?? null) : null}
      onlog={logNow}
    />
  </div>

  {#if isWspr}
    <Waterfall
      bind:this={wf}
      mode="WSPR"
      rxHz={null}
      txHz={settings.wspr.txHz}
      markHz={selectedHz}
      txSlots={tx.slots}
      contrast={settings.waterfallContrast}
      palette={settings.waterfallPalette}
      stoppedAtUtcMs={audio.status === 'stopped' ? audio.stoppedAtUtcMs : null}
      hint={!settings.freqPicked}
      onset={(f) => f.txHz !== undefined && setWsprTxHz(f.txHz)}
    />
  {:else if isKeyboard}
    <Waterfall
      bind:this={wf}
      mode="RTTY"
      rxHz={null}
      txHz={0}
      contrast={settings.waterfallContrast}
      palette={settings.waterfallPalette}
      stoppedAtUtcMs={audio.status === 'stopped' ? audio.stoppedAtUtcMs : null}
      hint={!live}
      onset={() => undefined}
      pair={{ markHz: keyboard.markHz, spaceHz: spaceHz(settings.rtty, keyboard.markHz), air: session.tx !== 'off' }}
      strip={keyboard.keyboardUp}
      ontune={(mark, done) => {
        tuneMark(mark);
        if (done) settle();
      }}
      onfind={tapToTune}
    />
  {:else}
    <Waterfall
      bind:this={wf}
      mode={settings.mode}
      rxHz={settings.rxHz}
      txHz={markedTxHz(qso.st, settings.txHz)}
      txSlots={tx.slots}
      contrast={settings.waterfallContrast}
      palette={settings.waterfallPalette}
      stoppedAtUtcMs={audio.status === 'stopped' ? audio.stoppedAtUtcMs : null}
      hint={!settings.freqPicked}
      onset={setFrequencies}
    />
  {/if}

  <Pane {active} waterfall={wf} />
  {#if !isKeyboard}<NightDisplay />{/if}
</section>

<style>
  .operate {
    display: flex;
    flex-direction: column;
    height: 100%;
    overflow-y: auto;
    overscroll-behavior: contain;
    padding-top: var(--rr-safe-top);

    /* The status bar's inset matches the opaque top bar. */
    background: linear-gradient(var(--rr-dock-solid), var(--rr-dock-solid)) top / 100% var(--rr-safe-top) no-repeat, var(--rr-plain);
  }

  /* The phone: one column, the pane's parts in the frame's own flow. */
  .notes,
  .compact > :global([data-part]) {
    display: contents;
  }

  /* In a window too short for the column, Operate scrolls under the buttons, so Halt never leaves the screen. */
  .compact > :global([data-part='controls'] > *) {
    position: sticky;
    bottom: 0;
  }

  /*
   * A phone on its side: the middle on the left at full height; the waterfall and the controls in
   * a column on the right. Panes that bring no parts of their own fill the frame below the bar.
   * Short of height, as with the audio banner showing, the waterfall gives way and the controls
   * keep Halt whole. The middle counts for nothing in the rows, or its list would stretch them.
   */
  .compact-height {
    --rr-waterfall: 100%;

    display: grid;
    grid-template:
      'top top' auto
      'notes notes' auto
      'middle wf' minmax(0, var(--rr-side-waterfall))
      'middle controls' minmax(max-content, 1fr)
      / minmax(0, 1fr) calc(var(--rr-side) + var(--rr-safe-right));
    overflow: hidden;
  }

  /* A small window on a computer is taller than a phone on its side: the waterfall takes up to half of it. */
  @media (height >= 500px) {
    .compact-height {
      grid-template-rows: auto auto minmax(0, 50dvh) minmax(max-content, 1fr);
    }
  }

  .compact-height > :global([data-part='middle']) {
    contain: size;
  }

  /* Side by side, the middle's right edge and the controls' left edge are not the screen's. */
  .compact-height > :global([data-part='middle']),
  .regular:not(.upright) > :global([data-part='middle']) {
    --rr-safe-right: 0px;
  }

  .compact-height > :global([data-part='controls']),
  .regular:not(.upright) > :global([data-part='controls']) {
    --rr-safe-left: 0px;
  }

  .compact-height > :global(.top) {
    grid-area: top;
  }

  .compact-height > :global(.wf-wrap) {
    grid-area: wf;
    padding-right: var(--rr-safe-right);
    background: var(--rr-dock);
  }

  /*
   * Regular width: the waterfall across at a third of the height, the middle and the transmit
   * panel under it; upright, the controls along the bottom. On its side, the waterfall gives way
   * down to a quarter of the height where the panel would not show Tx1 to Tx6 and Halt whole.
   */
  .regular {
    --rr-waterfall: clamp(25dvh, 100dvh - var(--rr-safe-top) - var(--rr-top-regular) - var(--rr-panel-tall), 100dvh / 3);

    display: grid;
    grid-template:
      'notes notes' auto
      'wf wf' auto
      'middle controls' minmax(0, 1fr)
      / minmax(0, 1fr) var(--rr-panel);
    overflow: hidden;
    padding-top: 0;
  }

  .regular.upright {
    --rr-waterfall: calc(100dvh / 3);

    grid-template:
      'notes' auto
      'wf' auto
      'middle' minmax(0, 1fr)
      'controls' auto
      / minmax(0, 1fr);
  }

  /* The keyboard modes read text: the waterfall takes a quarter of the height. */
  .regular.keyboard {
    --rr-waterfall: calc(100dvh / 4);
  }

  .regular > :global(.wf-wrap) {
    grid-area: wf;
  }

  .notes {
    grid-area: notes;
  }

  .compact-height > .notes,
  .regular > .notes {
    display: block;
  }

  .compact-height > :global([data-part='middle']),
  .regular > :global([data-part='middle']) {
    display: flex;
    grid-area: middle;
    flex-direction: column;
    min-width: 0;
    min-height: 0;
  }

  .compact-height > :global([data-part='controls']),
  .regular > :global([data-part='controls']) {
    display: flex;
    grid-area: controls;
    flex-direction: column;
    min-width: 0;
    min-height: 0;
  }

</style>
