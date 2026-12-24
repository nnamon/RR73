import { describe, expect, it } from 'vitest';
import { PowerAverage, stepsFor } from './average';
import { prng } from '../testing/signal';

const BINS = 400;

/** One FFT of noise with exponential power around 0 dB. */
function noise(r: () => number): Float32Array {
  return Float32Array.from({ length: BINS }, () => 10 * Math.log10(-Math.log(1 - r())));
}

/** Standard deviation of dB values. */
function spreadOf(db: Float32Array): number {
  const mean = db.reduce((a, b) => a + b, 0) / db.length;
  return Math.sqrt(db.reduce((a, b) => a + (b - mean) ** 2, 0) / db.length);
}

describe('stepsFor', () => {
  it('spaces FFTs by a third of their length at most', () => {
    // A phone's waterfall, 390 rows for 45 s: 1385 samples a row, 3 FFTs of 2048.
    expect(stepsFor(1385, 2048)).toEqual({ steps: 3, step: 462 });
    // 870 rows for 60 s: 2 FFTs a row.
    expect(stepsFor(828, 2048)).toEqual({ steps: 2, step: 414 });
    for (const rowSamples of [300, 1000, 5000, 11_000]) {
      const { steps, step } = stepsFor(rowSamples, 2048);
      expect(step).toBeLessThanOrEqual(2048 / 3 + 1);
      expect(Math.abs(steps * step - rowSamples)).toBeLessThanOrEqual(steps);
    }
  });
});

describe('PowerAverage', () => {
  it('keeps the average power and evens out the noise', () => {
    const r = prng(3);
    const a = new PowerAverage(BINS, 12, 0.5);
    for (let i = 0; i < 12; i++) a.add(noise(r));
    const out = a.read();
    const mean = 10 * Math.log10(out.reduce((s, v) => s + 10 ** (v / 10), 0) / BINS);
    expect(Math.abs(mean)).toBeLessThan(0.3);
    // One FFT of noise spreads 5.6 dB; the average 1.3 dB.
    expect(spreadOf(noise(r))).toBeGreaterThan(4.5);
    expect(spreadOf(out)).toBeLessThan(1.8);
  });

  it('spreads a bin over its neighbours without changing the total power', () => {
    const a = new PowerAverage(5, 1, 0.5);
    a.add(Float32Array.from([-Infinity, -Infinity, 0, -Infinity, -Infinity]));
    const p = Array.from(a.read(), (v) => 10 ** (v / 10));
    expect(p[2]).toBeCloseTo(0.5, 6);
    expect(p[1]).toBeCloseTo(0.25, 6);
    expect(p[3]).toBeCloseTo(0.25, 6);
    expect(p[0]).toBe(0);
  });

  it('averages what it holds after a break, and forgets what came before it', () => {
    const a = new PowerAverage(3, 8, 0);
    for (let i = 0; i < 8; i++) a.add(new Float32Array(3).fill(20));
    a.reset();
    a.add(new Float32Array(3).fill(-10));
    expect(a.read()[1]).toBeCloseTo(-10, 5);
    expect(new PowerAverage(3, 8, 0).read()[0]).toBe(-Infinity);
  });

  it('drops the oldest FFT once it is full', () => {
    const a = new PowerAverage(1, 3, 0);
    for (const db of [30, 0, 0, 0]) a.add(Float32Array.from([db]));
    expect(a.read()[0]).toBeCloseTo(0, 5);
  });
});
