import { describe, expect, it } from 'vitest';
import { heardStations } from './heard';
import { toSpots, type WsprDecode } from './spots';

const at = (min: number) => Date.UTC(2026, 9, 14, 14, min);
const d = (text: string, snr = -20): WsprDecode => ({ text, freq_hz: 1500, dt_s: 0.2, drift_hz_per_s: 0, snr_db: snr });
const slot = (min: number, ds: WsprDecode[]) => ({ spots: toSpots(ds, at(min), { myGrid: 'OJ11vi', myCall: '9V1NE', dialHz: 14_095_600, grids: new Map() }) });

describe('stations heard in WSPR', () => {
  it('gives each callsign one dot, from its latest spot', () => {
    const slots = [slot(4, [d('VK6XLR OF78 37', -13), d('G4ZFQ IO90 30', -28)]), slot(2, [d('VK6XLR OF78 37', -19), d('JA5NVN PM74 23')]), slot(0, [d('VK6XLR OF78 37')])];
    const out = heardStations(slots, null);
    expect(out.map((s) => s.key)).toEqual(['VK6XLR', 'G4ZFQ', 'JA5NVN']);
    expect(out[0].spot.slotStartMs).toBe(at(4));
    expect(out[0].spot.snrDb).toBe(-13);
    // A row of an older slot finds the station too.
    expect(out[0].ids.has(slots[2].spots[0].id)).toBe(true);
    expect(out[0].ids.size).toBe(3);
    // Inside the grid it sent: OF78 runs from 114° to 116° east and 32° to 31° south.
    expect(out[0].at.lon).toBeGreaterThan(114);
    expect(out[0].at.lon).toBeLessThan(116);
    expect(out[0].at.lat).toBeGreaterThan(-32);
    expect(out[0].at.lat).toBeLessThan(-31);
  });

  it('leaves out our own callsign, hashes with no callsign and stations with no known place', () => {
    const out = heardStations([slot(2, [d('9V1NE OJ11 37'), d('<...> OF78GI 37'), d('PJ4/K1ABC 37'), d('DU1IVT PK04 30')])], null);
    expect(out.map((s) => s.key)).toEqual(['DU1IVT']);
  });
});
