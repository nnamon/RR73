/**
 * The values Settings shows beside its rows and sections: what the audio runs at and where QSOs
 * go. They read reactive state, so they belong inside a $derived.
 */
import { log } from '../log/log.svelte';
import { features } from './features.svelte';
import { audio } from './station.svelte';
import { device } from '../app/platform';

/** "48 kHz, mono", or Audio off. */
export function radioSummary(): string {
  const r = audio.report;
  if (audio.status !== 'running' || !r) return 'Audio off';
  const ch = r.channelUsed === 'mono' || !r.channelUsed ? 'mono' : `${r.channelUsed} channel`;
  return `${(r.contextRate / 1000).toFixed(r.contextRate % 1000 ? 1 : 0)} kHz, ${ch}`;
}

/** The destinations on: "Wavelog", "Wavelog, POTA file", "3 destinations", or This phone only (this computer off iOS and Android). Short, for the list of 320 pt beside an open section. */
export function loggingSummary(): string {
  // Activation files count only while Activations is on.
  const on = log.facts.filter((f) => f.active && (features.activations || f.transport !== 'file')).map((f) => f.name);
  if (!on.length) return `This ${device} only`;
  return on.length > 2 ? `${on.length} destinations` : on.join(', ');
}
