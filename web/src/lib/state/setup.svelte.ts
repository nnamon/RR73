/**
 * The callsign and grid, asked for where they are missing: Operate's empty list has their fields
 * until both are set (ui/SetUp.svelte), and tapping something that transmits opens a sheet with
 * them (ui/SetUpSheet.svelte), after which it goes ahead.
 */
import { isGrid } from '../qso/messages';
import { log } from '../log/log.svelte';
import { settings, settingsStatus } from './settings.svelte';

/** True once RR73 can transmit in every mode: a callsign and a grid. */
export function stationSet(): boolean {
  return !!settings.callsign.trim() && isGrid(settings.grid);
}

/** A new operator: the station is not set up, or the log has no QSO yet. False until storage has been read. */
export function newHere(): boolean {
  return settingsStatus.loaded && (!stationSet() || (log.ready && !log.qsos.length));
}

export const setup = $state<{ open: boolean; gridNeeded: boolean }>({ open: false, gridNeeded: true });

interface Waiting {
  /** Runs in the tap on Done, for a mode that has to start again. FT8's sequencer carries on by itself once the callsign and grid are there. */
  then?: () => void;
  /** Runs when the sheet closes without Done, so that nothing goes on air once the fields are set later. */
  drop?: () => void;
}
let waiting: Waiting = {};

/** Opens the sheet for what was tapped. */
export function askStation({ gridNeeded = true, ...rest }: Waiting & { gridNeeded?: boolean } = {}): void {
  waiting = rest;
  setup.gridNeeded = gridNeeded;
  setup.open = true;
}

/** Closes the sheet once its fields are saved, and carries on with what was tapped. */
export function stationSaved(): void {
  const { then } = waiting;
  waiting = {};
  setup.open = false;
  then?.();
}

/** The sheet has closed. Without Done, what was tapped is off. */
export function stationDropped(): void {
  const { drop } = waiting;
  waiting = {};
  drop?.();
}
