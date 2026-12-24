/** Stations that start calling the operator, for the notice while RR73 is out of sight (state/called.svelte.ts). */
import type { Decode } from '../decode/types';
import { bare, parseParts, sameCall } from './messages';

/** After its last message to the operator, how long a station stays the same caller, ms. */
export const SAME_CALLER_MS = 10 * 60_000;

export interface Caller {
  call: string;
  /** Its message, as transmitted. */
  text: string;
  snrDb: number;
}

export class Callers {
  private readonly last = new Map<string, number>();

  /**
   * The stations whose first message to `myCall` is in `decodes`. A station already heard calling
   * within SAME_CALLER_MS is not one of them, nor is one that only sends RR73, RRR or 73. A
   * station whose callsign is unknown (<...>) has no name to give.
   */
  fresh(decodes: readonly Decode[], myCall: string, nowMs: number): Caller[] {
    const out: Caller[] = [];
    if (!myCall.trim()) return out;
    for (const d of decodes) {
      const part = parseParts(d.text, true).find((p) => sameCall(p.to, myCall));
      const call = part?.from ? bare(part.from) : '';
      if (!part || !call || call === '...' || sameCall(call, myCall)) continue;
      const before = this.last.get(call);
      this.last.set(call, nowMs);
      if (before !== undefined && nowMs - before < SAME_CALLER_MS) continue;
      if (part.kind === 'rr73' || part.kind === 'rrr' || part.kind === '73') continue;
      out.push({ call, text: d.text, snrDb: d.snr_db });
    }
    return out;
  }
}
