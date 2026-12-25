/**
 * The search at the top of Settings (ui/SettingsSearch.svelte). What was typed stays while its
 * results are opened one after another, and goes when Settings is left. A result opens its screen,
 * scrolls to the row and marks it for a moment.
 */
import { tick } from 'svelte';
import { notifySupported } from '../state/called.svelte';
import { catSupported } from '../state/cat.svelte';
import { features } from '../state/features.svelte';
import { settings } from '../state/settings.svelte';
import { outputChoiceSupported } from '../audio/sink';
import { monitorSupported } from '../tx/monitor';
import { isDesktop } from './desktop';
import { layout, split } from './layout.svelte';
import { route } from './router.svelte';
import { settingsEntries, type Entry, type Need } from './settings-index';

export const settingsSearch = $state<{ query: string; opened: string | null }>({ query: '', opened: null });

/** The row to go to once its screen shows. */
let target: string | null = null;

const present = (): Record<Need, boolean> => ({
  rig: catSupported(),
  desktop: isDesktop(),
  output: outputChoiceSupported(),
  monitor: outputChoiceSupported() && monitorSupported(),
  activations: features.activations,
  ft8: settings.mode !== 'LQ8',
  notify: notifySupported(),
  map: layout.size === 'regular',
});

/** The screens and rows of Settings that exist here. */
export const entriesHere = (): Entry[] => settingsEntries(present(), split());

/** A tap on a result, whose link opens its screen. On a phone a row of the list itself takes the results' place. */
export function openResult(e: Entry): void {
  settingsSearch.opened = e.id;
  target = e.row ? e.title : null;
  if (!e.path.length) settingsSearch.query = '';
  // The screen is open already: no change of path follows.
  if (route.path.slice(1).join('/') === e.path.join('/')) void tick().then(revealTarget);
}

export function clearSearch(): void {
  settingsSearch.query = '';
  settingsSearch.opened = null;
  target = null;
}

/** How long the row stays marked, ms. */
const MARK_MS = 1600;

/** Where a title can stand on a settings screen, in the order to look. */
const PLACES = ['.row-title', '.section-head', 'button'];

/**
 * Scrolls to the row a result named, marks it and moves focus there. False when there is none to go
 * to, as when the row waits for another switch: the screen then starts at its top.
 */
export function revealTarget(): boolean {
  const title = target;
  target = null;
  const screen = document.querySelector('main .pane:not([hidden]) .screen');
  if (!title || !screen) return false;
  for (const place of PLACES) {
    const hit = [...screen.querySelectorAll<HTMLElement>(place)].find((el) => el.textContent?.trim() === title);
    if (!hit) continue;
    // A heading stands for what follows it.
    const heading = place === '.section-head' && hit.nextElementSibling instanceof HTMLElement;
    const row = heading ? (hit.nextElementSibling as HTMLElement) : (hit.closest<HTMLElement>('.row, .hl-row') ?? hit);
    if (heading) hit.scrollIntoView({ block: 'start' });
    else row.scrollIntoView({ block: 'center' });
    row.classList.add('found');
    setTimeout(() => row.classList.remove('found'), MARK_MS);
    if (!row.matches('a, button')) row.tabIndex = -1;
    row.focus({ preventScroll: true });
    return true;
  }
  return false;
}
