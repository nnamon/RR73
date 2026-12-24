/**
 * Averages the display spectrum over time and neighbouring bins before it is drawn.
 *
 * The power of noise in one FFT bin is exponential: its spread is as large as its mean, so a
 * single FFT per row draws noise as speckle that hides weak signals. Averaging the FFTs of about
 * half a second leaves the noise even. The times below are per mode, in the views of spectrum.ts:
 * long enough to settle the noise, short enough to keep the edges of a slot.
 *
 * Measured on FT8-like signals in white noise at Normal contrast (L* of a signal's pixels over
 * the noise's, in standard deviations of the noise, mean of 3 runs): 0.96 to 3.9 at -12 dB, 0.48
 * to 1.7 at -18 dB.
 */

/** FFTs apart by this share of their length at most: past that, a Hann window leaves audio unused. */
const MAX_STEP = 1 / 3;

/** How a row of `rowSamples` divides into FFTs: `steps` of them, `step` samples apart. */
export function stepsFor(rowSamples: number, fft: number): { steps: number; step: number } {
  const steps = Math.max(1, Math.ceil(rowSamples / (fft * MAX_STEP)));
  return { steps, step: Math.max(64, Math.round(rowSamples / steps)) };
}

export class PowerAverage {
  private readonly bins: number;
  private readonly spread: number;
  private readonly weights: Float64Array;
  /** The last FFTs' powers, `at` the oldest once the ring is full. */
  private readonly ring: Float64Array[] = [];
  private at = 0;
  private readonly sum: Float64Array;

  /** Averages `count` FFTs of `bins` bins under a Hann window. */
  constructor(bins: number, count: number, spread: number) {
    this.bins = bins;
    this.spread = spread;
    const n = Math.max(1, Math.round(count));
    this.weights = Float64Array.from({ length: n }, (_, i) => Math.sin((Math.PI * (i + 1)) / (n + 1)) ** 2);
    this.sum = new Float64Array(bins);
  }

  /** FFTs in a full average. */
  get count(): number {
    return this.weights.length;
  }

  /** Forgets the FFTs held, after a break in the audio. */
  reset() {
    this.ring.length = 0;
    this.at = 0;
  }

  /** Adds an FFT's powers, dB. */
  add(db: Float32Array) {
    const p = this.ring.length < this.count ? new Float64Array(this.bins) : this.ring[this.at];
    for (let k = 0; k < this.bins; k++) p[k] = Number.isFinite(db[k]) ? 10 ** (db[k] / 10) : 0;
    if (this.ring.length < this.count) this.ring.push(p);
    else this.at = (this.at + 1) % this.count;
  }

  /** The average of the FFTs held, dB. With fewer than `count`, as after a break, of those. */
  read(out = new Float32Array(this.bins)): Float32Array {
    const { bins, spread, sum, ring } = this;
    const n = ring.length;
    sum.fill(0);
    let total = 0;
    for (let i = 0; i < n; i++) {
      // Oldest first; a part-filled ring takes the newest end of the window.
      const w = this.weights[this.count - n + i];
      const p = ring[(this.at + i) % n];
      total += w;
      for (let k = 0; k < bins; k++) sum[k] += w * p[k];
    }
    const scale = total * (1 + 2 * spread);
    for (let k = 0; k < bins; k++) {
      const v = sum[k] + spread * (sum[k > 0 ? k - 1 : 0] + sum[k < bins - 1 ? k + 1 : k]);
      out[k] = v > 0 ? 10 * Math.log10(v / scale) : -Infinity;
    }
    return out;
  }
}
