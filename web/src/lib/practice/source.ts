/**
 * The practice band as a capture input. Noise loops without a break; each slot's transmissions
 * are rendered about a second before the slot starts and scheduled on the audio clock at the
 * slot's UTC start. The node goes to the capture worklet only, so the band is never heard
 * through the speaker and needs no microphone.
 */

import type { InputSource, OpenedInput } from '../audio/input';
import type { CaptureReport } from '../audio/report';
import { SLOT_MS, SLOT_RATE, nextSlotStart, slotStart, type FtMode as Mode } from '../clock/slots';
import { NOISE_RMS, mixSlot, mixStartS, noise, type Part, type SlotConditions } from './render';
import type { SimSignal } from './sim';
import { utcNow } from '../clock/utc';

export interface SlotFeed {
  /**
   * False while the band carries no slots (WSPR's noise, the keyboard modes). Slot audio already
   * scheduled stops then: a slot rendered before a change to RTTY would otherwise play on for up
   * to 13 s under the RTTY stations.
   */
  active(): boolean;
  mode(): Mode;
  /** The transmissions of the slot starting at `slotStartMs`, UTC ms. Called once per slot, in order. */
  signals(slotStartMs: number): SimSignal[];
  /** What the band adds to the slot: noise, crashes, carriers. Called after signals(). */
  conditions?(slotStartMs: number): SlotConditions | null;
  /** A transmission at 12 kHz, peak 1. */
  synth(text: string, mode: Mode, f0Hz: number): Promise<Float32Array>;
}

/**
 * The loops the band's noise is the sum of, s. One loop alone repeats the whole band, which the
 * long averages of WSPR's waterfall draw as a ripple. These 3 together repeat after 25 h, and none
 * lines up with the slots.
 */
const NOISE_LOOPS_S = [7.3, 9.7, 13.1];

/** The noise loops at 12 kHz, NOISE_RMS together. */
export function noiseLoops(): Float32Array[] {
  const rms = NOISE_RMS / Math.sqrt(NOISE_LOOPS_S.length);
  return NOISE_LOOPS_S.map((s, i) => noise(Math.round(s * SLOT_RATE), rms, 0x7273 + i));
}
/**
 * A slot is rendered this long before it starts, ms: later than the operator's latest start in
 * the slot before (4.5 s into an FT8 slot, 1.75 s into an FT4 one), and early enough for a
 * station 1.5 s early to start on time.
 */
const LEAD_MS: Record<Mode, number> = { FT8: 2500, FT4: 2000, LQ8: 2500 };
const TICK_MS = 200;

export function practiceReport(contextRate: number, audioSession: string | null): CaptureReport {
  return {
    inputLabel: 'Practice band',
    deviceId: null,
    contextRate,
    trackRate: SLOT_RATE,
    trackChannels: 1,
    arrivingChannels: null,
    channelUsed: null,
    measuredRate: null,
    echoCancellation: null,
    noiseSuppression: null,
    autoGainControl: null,
    audioSession,
  };
}

/** Transmissions with no slots (the keyboard modes): each starts when it is due. */
export interface StreamFeed {
  /** What starts now: 12 kHz audio (peak 1) once rendered, null when it cannot be, and its peak amplitude. */
  due(nowMs: number): { samples: Promise<Float32Array | null>; amplitude: number }[];
}

export class PracticeInput implements InputSource {
  private readonly feed: SlotFeed;
  private readonly now: () => number;
  private readonly session: () => string | null;
  private readonly stream: StreamFeed | null;

  constructor(feed: SlotFeed, now: () => number = () => utcNow(), session: () => string | null = () => null, stream: StreamFeed | null = null) {
    this.feed = feed;
    this.now = now;
    this.session = session;
    this.stream = stream;
  }

  unavailable() {
    return null;
  }

  async open(ctx: AudioContext): Promise<OpenedInput> {
    const out = ctx.createGain();
    const loops = noiseLoops().map((samples) => {
      const loop = ctx.createBufferSource();
      loop.buffer = bufferOf(ctx, samples);
      loop.loop = true;
      loop.connect(out);
      loop.start();
      return loop;
    });
    const runner = new SlotRunner(ctx, out, this.feed, this.now);
    runner.start();
    const streams = this.stream ? new StreamRunner(ctx, out, this.stream, this.now) : null;
    streams?.start();
    return {
      node: out,
      report: practiceReport(ctx.sampleRate, this.session()),
      usable: () => true,
      close() {
        runner.stop();
        streams?.stop();
        for (const loop of loops) {
          try {
            loop.stop();
          } catch {
            // Not started.
          }
          loop.disconnect();
        }
        out.disconnect();
      },
    };
  }
}

function bufferOf(ctx: BaseAudioContext, samples: Float32Array): AudioBuffer {
  // A 12 kHz buffer: the context resamples it to its own rate, and the worklet back to 12 kHz.
  const b = ctx.createBuffer(1, samples.length, SLOT_RATE);
  b.copyToChannel(samples as Float32Array<ArrayBuffer>, 0);
  return b;
}

/** Renders and schedules each slot ahead of time while the context runs. */
export class SlotRunner {
  private timer: ReturnType<typeof setInterval> | null = null;
  private readonly done = new Set<number>();
  private readonly playing = new Set<AudioBufferSourceNode>();
  private mode: Mode | null = null;

  constructor(
    private readonly ctx: BaseAudioContext,
    private readonly out: AudioNode,
    private readonly feed: SlotFeed,
    private readonly now: () => number,
  ) {}

  start() {
    this.tick();
    this.timer = setInterval(() => this.tick(), TICK_MS);
  }

  stop() {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
    this.silence();
  }

  /** Stops every slot scheduled or playing. */
  private silence() {
    for (const p of this.playing) {
      try {
        p.stop();
      } catch {
        // Not started.
      }
      p.disconnect();
    }
    this.playing.clear();
  }

  /** Renders the current slot at the first tick (its rest plays), then each next slot LEAD_MS before it starts. */
  tick() {
    if (this.ctx.state !== 'running') return;
    if (!this.feed.active()) {
      // Back in a slot mode, the slot under way renders again from the first tick.
      this.mode = null;
      this.done.clear();
      this.silence();
      return;
    }
    const mode = this.feed.mode();
    if (mode !== this.mode) {
      this.mode = mode;
      this.done.clear();
      void this.prepare(slotStart(this.now(), mode), mode);
    }
    const next = nextSlotStart(this.now(), mode);
    if (this.now() >= next - LEAD_MS[mode] && !this.done.has(next)) void this.prepare(next, mode);
  }

  private async prepare(startMs: number, mode: Mode) {
    this.done.add(startMs);
    for (const s of this.done) if (s < startMs - 4 * SLOT_MS[mode]) this.done.delete(s);
    const signals = this.feed.signals(startMs);
    const conditions = this.feed.conditions?.(startMs) ?? null;
    const parts: Part[] = [];
    await Promise.all(
      signals.map(async (signal) => {
        try {
          parts.push({ samples: await this.feed.synth(signal.text, mode, signal.freqHz), signal });
        } catch {
          // A message that does not encode is left out of the slot.
        }
      }),
    );
    // The band may have left the slot modes while the slot rendered.
    if (!this.timer || this.ctx.state !== 'running' || !this.feed.active()) return;
    this.schedule(startMs + mixStartS(parts) * 1000, mixSlot(mode, parts, NOISE_RMS, conditions));
  }

  /** Plays `samples` from `startMs` (UTC ms), less what has gone by. */
  private schedule(startMs: number, samples: Float32Array) {
    const src = this.ctx.createBufferSource();
    src.buffer = bufferOf(this.ctx, samples);
    src.connect(this.out);
    const t = this.ctx.currentTime;
    const when = t + (startMs - this.now()) / 1000;
    const late = Math.max(0, t - when);
    if (late >= samples.length / SLOT_RATE) return;
    src.start(Math.max(t, when), late);
    this.playing.add(src);
    src.onended = () => {
      src.disconnect();
      this.playing.delete(src);
    };
  }
}

/** Plays a StreamFeed's transmissions as they fall due, checked every 250 ms. */
export class StreamRunner {
  private timer: ReturnType<typeof setInterval> | null = null;
  private readonly playing = new Set<AudioBufferSourceNode>();

  constructor(
    private readonly ctx: BaseAudioContext,
    private readonly out: AudioNode,
    private readonly feed: StreamFeed,
    private readonly now: () => number,
  ) {}

  start() {
    this.timer = setInterval(() => this.tick(), 250);
  }

  stop() {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
    for (const p of this.playing) {
      try {
        p.stop();
      } catch {
        // Not started.
      }
      p.disconnect();
    }
    this.playing.clear();
  }

  tick() {
    if (this.ctx.state !== 'running') return;
    for (const t of this.feed.due(this.now())) {
      void t.samples.then((samples) => {
        if (!samples || !this.timer || this.ctx.state !== 'running') return;
        const scaled = new Float32Array(samples.length);
        for (let i = 0; i < samples.length; i++) scaled[i] = samples[i] * t.amplitude;
        const src = this.ctx.createBufferSource();
        src.buffer = bufferOf(this.ctx, scaled);
        src.connect(this.out);
        src.start(this.ctx.currentTime + 0.05);
        this.playing.add(src);
        src.onended = () => {
          src.disconnect();
          this.playing.delete(src);
        };
      });
    }
  }
}
