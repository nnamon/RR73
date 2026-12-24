/**
 * Where stations are, for display: the last grid each one sent since the app started, else the
 * latest one its QSOs in the log carry. Nothing here enters a message or the log.
 */

import { baseCall } from '../decode/marking';
import { log } from '../log/log.svelte';
import { GridMemory } from '../map/stations';
import { bare } from '../qso/messages';

/** The last grid each station sent, learned from every slot (views/operate/FtPane.svelte). */
export const gridsHeard = new GridMemory();

/** The grid of a station: `sent` when its message gives one, else what is known of it, else null. */
export function knownGrid(call: string, sent: string | null = null): string | null {
  if (sent) return sent;
  const key = baseCall(bare(call));
  // The log is newest first.
  return gridsHeard.get(key) ?? log.live.find((q) => q.gridsquare && baseCall(q.call) === key)?.gridsquare ?? null;
}
