<script module lang="ts">
  /** What the fields have to say, shown by the parent under their group. */
  export interface FieldMessage {
    text: string;
    bad: boolean;
  }
</script>

<script lang="ts">
  /**
   * The Callsign and Grid rows, for a .group in Settings, on Operate before both are set and in the
   * sheet that asks for them. Each field is checked and saved as it loses focus, or with `hold`
   * only by commit(). Return in Callsign goes on to an empty Grid.
   */
  import LocateButton from './LocateButton.svelte';
  import type { LocateResult } from '../lib/location/locate';
  import { isGrid } from '../lib/qso/messages';
  import { normaliseCallsign, normaliseGrid, settings, updateSettings } from '../lib/state/settings.svelte';

  let { hold = false, message = $bindable(null) }: { hold?: boolean; message?: FieldMessage | null } = $props();

  const id = `station-${Math.random().toString(36).slice(2, 8)}`;
  let callsign = $state(settings.callsign);
  let grid = $state(settings.grid);
  let gridField = $state<HTMLInputElement | null>(null);
  $effect(() => {
    callsign = settings.callsign;
  });
  $effect(() => {
    grid = settings.grid;
  });

  function say(text: string): false {
    message = { text, bad: true };
    return false;
  }

  function saveCallsign() {
    callsign = normaliseCallsign(callsign);
    if (!hold && callsign !== settings.callsign) void updateSettings({ callsign });
  }

  function saveGrid(): boolean {
    const g = grid.trim();
    if (g && !isGrid(g)) return say('A grid square is 4 or 6 characters, such as OJ11 or OJ11ab.');
    if (message?.bad) message = null;
    grid = g ? normaliseGrid(g) : '';
    if (!hold && grid !== settings.grid) void updateSettings({ grid });
    return true;
  }

  function useGps(r: LocateResult) {
    if (!r.ok) return void say(r.message);
    grid = r.grid;
    saveGrid();
    message = r.note ? { text: r.note, bad: false } : null;
  }

  function onenter(e: KeyboardEvent & { currentTarget: HTMLInputElement }, inCallsign: boolean) {
    if (e.key !== 'Enter') return;
    if (inCallsign && callsign.trim() && !grid.trim()) {
      e.preventDefault();
      gridField?.focus();
    } else if (!hold) e.currentTarget.blur();
  }

  /** Checks and saves both fields. False when one is missing or wrong, which the message says. */
  export function commit(gridNeeded = true): boolean {
    saveCallsign();
    if (!callsign) return say('Type your callsign.');
    if (!saveGrid()) return false;
    if (gridNeeded && !grid) return say('Type your grid, or tap Use GPS.');
    void updateSettings({ callsign, grid });
    return true;
  }
</script>

<label class="row">
  <span class="row-title">Callsign</span>
  <input
    class="row-field mono up"
    type="text"
    bind:value={callsign}
    onblur={saveCallsign}
    onkeydown={(e) => onenter(e, true)}
    placeholder="Required"
    enterkeyhint={grid.trim() ? 'done' : 'next'}
    autocapitalize="characters"
    autocomplete="off"
    spellcheck="false"
    maxlength="13"
  />
</label>
<div class="row">
  <label class="row-title" for="{id}-grid">Grid</label>
  <input
    id="{id}-grid"
    bind:this={gridField}
    class="row-field mono up"
    type="text"
    bind:value={grid}
    oninput={() => (message = null)}
    onblur={saveGrid}
    onkeydown={(e) => onenter(e, false)}
    placeholder="Required"
    enterkeyhint="done"
    autocapitalize="characters"
    autocomplete="off"
    spellcheck="false"
    maxlength="6"
  />
  <LocateButton chars={6} onresult={useGps} />
</div>

<style>
  .up {
    text-transform: uppercase;
  }

  .up::placeholder {
    font-family: var(--rr-sans);
    text-transform: none;
  }
</style>
