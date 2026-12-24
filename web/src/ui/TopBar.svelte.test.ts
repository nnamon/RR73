// @vitest-environment jsdom
import { flushSync, mount, unmount } from 'svelte';
import { afterEach, describe, expect, it, vi } from 'vitest';
import TopBar from './TopBar.svelte';

afterEach(() => {
  vi.restoreAllMocks();
  document.body.innerHTML = '';
});

describe('TopBar', () => {
  it('measures its row when the mode changes, and leaves it alone as the clock runs', () => {
    const props = $state({
      band: '20m',
      mode: 'FT8',
      dialHz: 14_074_000,
      utc: '13:14:30',
      progress: 0.1,
      tone: 'rx' as const,
      state: 'Receiving',
      onair: false,
      rmsDb: -30,
      live: true,
      spots: true,
      onband: () => {},
    });
    const bar = mount(TopBar, { target: document.body, props });
    flushSync();
    const reads = vi.spyOn(window, 'getComputedStyle');
    for (let i = 2; i < 10; i++) {
      props.progress = i / 10;
      props.utc = `13:14:3${i}`;
      flushSync();
    }
    expect(reads).not.toHaveBeenCalled();
    props.mode = 'FT8 Hound';
    flushSync();
    expect(reads).toHaveBeenCalled();
    unmount(bar);
  });
});
