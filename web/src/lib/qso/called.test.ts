import { describe, expect, it } from 'vitest';
import type { Decode } from '../decode/types';
import { Callers, SAME_CALLER_MS } from './called';

const d = (text: string, snr_db = -12): Decode => ({ text, freq_hz: 1200, dt_s: 0.1, snr_db });
const calls = (c: Callers, texts: string[], nowMs = 0, me = '9V1NE') => c.fresh(texts.map((t) => d(t)), me, nowMs).map((x) => x.call);

describe('Callers', () => {
  it('names the stations whose message is to you', () => {
    const c = new Callers();
    expect(c.fresh([d('CQ AB4SS EM73'), d('9V1NE AB4SS EM73', -7), d('K1ABC 9V1DE OJ11')], '9V1NE', 0)).toEqual([{ call: 'AB4SS', text: '9V1NE AB4SS EM73', snrDb: -7 }]);
    expect(calls(new Callers(), ['9V1NE/P AB4SS -12'])).toEqual(['AB4SS']);
    expect(calls(new Callers(), ['CQ AB4SS EM73'])).toEqual([]);
    expect(calls(new Callers(), ['9V1NE AB4SS EM73'], 0, '')).toEqual([]);
  });

  it('names a station once while it goes on calling, and again after 10 min of silence', () => {
    const c = new Callers();
    expect(calls(c, ['9V1NE AB4SS EM73'], 0)).toEqual(['AB4SS']);
    expect(calls(c, ['9V1NE AB4SS R-05'], 30_000)).toEqual([]);
    expect(calls(c, ['9V1NE AB4SS EM73'], 30_000 + SAME_CALLER_MS - 1)).toEqual([]);
    expect(calls(c, ['9V1NE AB4SS EM73'], 30_000 + 2 * SAME_CALLER_MS)).toEqual(['AB4SS']);
  });

  it('leaves out the end of a QSO and a caller with no name', () => {
    expect(calls(new Callers(), ['9V1NE AB4SS RR73', '9V1NE 9V1DE 73', '9V1NE OE3OGC RRR', '9V1NE <...> -10'])).toEqual([]);
  });

  it('reads the report to you in a DXpedition message', () => {
    expect(calls(new Callers(), ['K1ABC RR73; 9V1NE <KH1/KH7Z> -08'])).toEqual(['KH1/KH7Z']);
  });

  it('counts a message seen in the early pass and again in the final one once', () => {
    const c = new Callers();
    expect(calls(c, ['9V1NE AB4SS EM73'], 13_000)).toEqual(['AB4SS']);
    expect(calls(c, ['9V1NE AB4SS EM73'], 15_100)).toEqual([]);
  });
});
