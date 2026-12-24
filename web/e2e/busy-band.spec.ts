// The main thread on a busy band with a long log, in Chromium: the sequencer ticks every second,
// and nothing may work through the whole decode list or the whole log on each tick. Decodes and
// the log go in through the screen-review hooks and the ADIF import.
import { expect, test, type Page } from '@playwright/test';
import { SLOT, inject } from './operate-checks';

const L = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ';
const call = (i: number) => `${['K', 'JA', 'DL', 'EA', 'VK'][i % 5]}${i % 10}${L[(i >> 2) % 26]}${L[(i >> 5) % 26]}${L[(i >> 9) % 26]}`;
const grid = (i: number) => `${['EM', 'PM', 'JO', 'IN', 'QF'][i % 5]}${(i >> 3) % 10}${(i >> 6) % 10}`;

/** Milliseconds of long tasks (50 ms and more) while the page idles for `ms`. */
async function busy(page: Page, ms: number): Promise<number> {
  await page.evaluate(() => {
    const w = window as { __long?: number };
    w.__long = 0;
    new PerformanceObserver((l) => {
      for (const e of l.getEntries()) w.__long! += e.duration;
    }).observe({ entryTypes: ['longtask'] });
  });
  await page.waitForTimeout(ms);
  return page.evaluate(() => (window as { __long?: number }).__long!);
}

test('an hour of decodes and 3000 logged QSOs leave the page idle between slots', async ({ page }) => {
  await page.goto('./#/settings/logging');
  await page.waitForFunction(() => !!window.__rr73);
  await page.evaluate(() => window.__rr73!.settings({ callsign: '9V1NE', grid: 'OJ11', freqPicked: true }));
  const field = (k: string, v: string) => `<${k}:${v.length}>${v}`;
  let adif = '<EOH>';
  for (let i = 0; i < 3000; i++) adif += `${field('CALL', call(i))}${field('BAND', '20m')}${field('MODE', 'FT8')}${field('QSO_DATE', `20250${1 + (i % 9)}1${i % 10}`)}${field('TIME_ON', '1200')}${field('GRIDSQUARE', grid(i))}<EOR>`;
  await page.getByTestId('import-file').setInputFiles({ name: 'log.adi', mimeType: 'text/plain', buffer: Buffer.from(adif) });
  await expect(page.getByText(/3,?000 QSOs/).first()).toBeVisible({ timeout: 20_000 });
  await page.goto('./#/operate');
  const now = Date.now() - (Date.now() % SLOT);
  for (let i = 120; i >= 1; i--) await inject(page, now - i * SLOT, Array.from({ length: 30 }, (_, k) => ({ text: k % 2 ? `CQ ${call(i * 31 + k * 13)} ${grid(i * 31 + k * 13)}` : `K1ABC ${call(i * 31 + k * 13)} R-12`, snr_db: -10, freq_hz: 300 + 80 * k, dt_s: 0.1 })));
  await expect(page.getByRole('radio', { name: /^CQ 1,?800/ })).toBeVisible();
  await page.waitForTimeout(1500);
  // Working through the list again on each tick took over 300 ms a second on a desktop.
  expect(await busy(page, 3000)).toBeLessThan(300);
});
