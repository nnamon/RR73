import { describe, expect, it } from 'vitest';
import { midnightPoint, subsolarPoint } from './sun';

const utc = (s: string) => Date.parse(`${s}Z`);

describe('the sun', () => {
  it('stands over the equator at the equinoxes and the tropics at the solstices', () => {
    // Times from the US Naval Observatory's Earth's Seasons, 2026.
    expect(subsolarPoint(utc('2026-03-20T14:46:00')).lat).toBeCloseTo(0, 1);
    expect(subsolarPoint(utc('2026-06-21T08:25:00')).lat).toBeCloseTo(23.44, 1);
    expect(subsolarPoint(utc('2026-09-23T00:05:00')).lat).toBeCloseTo(0, 1);
    expect(subsolarPoint(utc('2026-12-21T20:50:00')).lat).toBeCloseTo(-23.44, 1);
  });

  it('crosses Greenwich early in November and late in February, by the equation of time', () => {
    // +16.4 min on 3 November puts the sun 4.1° west at 12:00 UTC; −14.2 min on 11 February, 3.55° east.
    expect(Math.abs(subsolarPoint(utc('2026-11-03T12:00:00')).lon - -4.1)).toBeLessThan(0.05);
    expect(Math.abs(subsolarPoint(utc('2026-02-11T12:00:00')).lon - 3.55)).toBeLessThan(0.05);
  });

  it('has its midnight on the other side', () => {
    const at = utc('2026-12-24T05:00:00');
    const s = subsolarPoint(at);
    const m = midnightPoint(at);
    expect(m.lat).toBeCloseTo(-s.lat, 9);
    expect(Math.abs(Math.abs(m.lon - s.lon) - 180)).toBeLessThan(1e-9);
    expect(Math.abs(m.lon)).toBeLessThanOrEqual(180);
  });
});
