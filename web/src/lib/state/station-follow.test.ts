// @vitest-environment jsdom
// An input that appears after audio started: on iOS a Bluetooth headset lists its microphone only
// once it is in call mode, and capture moves to it without a tap.
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { EngineState } from '../audio/engine';

const { h } = vi.hoisted(() => ({ h: { calls: [] as string[], listed: [] as string[], opens: new Set<string | null>(), change: [] as (() => void)[] } }));

vi.mock('../app/platform', async (importOriginal) => ({ ...(await importOriginal<typeof import('../app/platform')>()), platform: 'ios' }));
vi.mock('../audio/unlock', async (importOriginal) => ({ ...(await importOriginal<typeof import('../audio/unlock')>()), playClip: () => 0 }));

vi.mock('../audio/engine', async (importOriginal) => {
  const real = await importOriginal<typeof import('../audio/engine')>();
  class FakeEngine {
    readonly mapper = { inputOffsetS: 0 };
    readonly output = { sinkId: null, error: null };
    state: EngineState = { status: 'off', reason: null, stoppedAtUtcMs: null, error: null };
    id: string | null = null;
    private state$: ((s: EngineState) => void) | null = null;
    onState(fn: (s: EngineState) => void) {
      this.state$ = fn;
    }
    onReport() {}
    onChunk() {}
    onOutput() {}
    async useOutput() {
      return this.output;
    }
    async open(id: string | null) {
      this.id = id;
      const ok = h.opens.has(id);
      this.state = { status: ok ? 'running' : 'failed', reason: null, stoppedAtUtcMs: null, error: ok ? null : 'no-device' };
      this.state$?.(this.state);
      return this.state;
    }
    start(id: string | null) {
      h.calls.push(`start ${id}`);
      return this.open(id);
    }
    useInput(id: string | null) {
      h.calls.push(`use ${id}`);
      return this.open(id);
    }
    resume() {
      h.calls.push('resume');
      return this.open(this.id);
    }
  }
  return { ...real, CaptureEngine: FakeEngine };
});

Object.defineProperty(navigator, 'mediaDevices', {
  configurable: true,
  value: {
    addEventListener: (_: string, fn: () => void) => h.change.push(fn),
    enumerateDevices: async () => h.listed.map((id) => ({ kind: 'audioinput', deviceId: id, label: id, groupId: 'g' })),
  },
});
const { resumeAudio, startAudio, useInput } = await import('./station.svelte');
const { updateSettings } = await import('./settings.svelte');

const settle = () => new Promise((r) => setTimeout(r, 20));
async function change(...listed: string[]) {
  h.listed = listed;
  for (const fn of h.change) fn();
  await settle();
}

beforeEach(async () => {
  h.listed = ['phone'];
  h.opens = new Set([null, 'phone', 'bt']);
  await updateSettings({ inputDeviceId: null, inputDeviceLabel: '' });
  // The engine lives as long as the module: back to System default, running.
  await startAudio();
  await useInput(null);
  await change('phone');
  h.calls.length = 0;
});

describe('an input that appears while the app is open', () => {
  it('takes over on System default, once per tap however often it comes and goes', async () => {
    await change('phone', 'bt');
    expect(h.calls).toEqual(['use bt']);
    await change('phone');
    await change('phone', 'bt');
    expect(h.calls).toEqual(['use bt']);
  });

  it('falls back to the default when it does not open', async () => {
    h.opens.delete('bt');
    await change('phone', 'bt');
    expect(h.calls).toEqual(['use bt', 'start null']);
  });

  it('resumes on the default after it has gone', async () => {
    await change('phone', 'bt');
    h.opens.delete('bt');
    h.listed = ['phone'];
    expect((await resumeAudio()).status).toBe('running');
    expect(h.calls).toEqual(['use bt', 'resume', 'start null']);
  });

  it('starts the chosen input when it is listed after it was missing', async () => {
    await updateSettings({ inputDeviceId: 'bt', inputDeviceLabel: 'bt' });
    h.opens.delete('bt');
    await useInput('bt');
    h.calls.length = 0;
    h.opens.add('bt');
    await change('phone', 'bt');
    expect(h.calls).toEqual(['start bt']);
  });

  it('leaves another chosen input alone', async () => {
    await updateSettings({ inputDeviceId: 'phone', inputDeviceLabel: 'phone' });
    await useInput('phone');
    h.calls.length = 0;
    await change('phone', 'bt');
    expect(h.calls).toEqual([]);
  });
});
