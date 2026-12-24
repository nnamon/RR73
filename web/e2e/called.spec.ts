// A station calling while RR73 is out of sight: the page's title names it, and so does a
// notification with the switch on. The page is hidden by hand, as audio.spec does, and the
// browser's notifications are a stand-in that keeps what it was given.
import { expect, test, type Page } from '@playwright/test';
import type { Decode } from '../src/lib/decode/types';

interface Shown {
  title: string;
  body: string;
  silent: boolean;
}
declare global {
  interface Window {
    shown: Shown[];
  }
}

/** Notifications the page shows go to window.shown; the browser answers `answer` when asked. */
const standIn = (page: Page, answer: 'granted' | 'denied') =>
  page.addInitScript((a) => {
    window.shown = [];
    class Stub {
      static permission = 'default';
      static requestPermission() {
        Stub.permission = a;
        return Promise.resolve(a);
      }
      onclick: (() => void) | null = null;
      constructor(title: string, o: { body: string; silent: boolean }) {
        window.shown.push({ title, body: o.body, silent: o.silent });
      }
      close() {}
    }
    Object.defineProperty(window, 'Notification', { value: Stub, configurable: true });
  }, answer);

const show = (page: Page, state: 'hidden' | 'visible') =>
  page.evaluate((s) => {
    Object.defineProperty(document, 'visibilityState', { value: s, configurable: true });
    document.dispatchEvent(new Event('visibilitychange'));
  }, state);

const decoded = (page: Page, texts: string[]) =>
  page.evaluate((t) => {
    const now = Date.now();
    const decodes: Decode[] = t.map((text, i) => ({ text, freq_hz: 800 + 200 * i, dt_s: 0.1, snr_db: -12 }));
    window.__rr73!.decoded(now - (now % 15_000) - 15_000, decodes);
  }, texts);

/** Opens a screen with the station set, once the page has its test hooks. */
async function open(page: Page, path: string) {
  await page.goto(path);
  await page.waitForFunction(() => !!window.__rr73);
  await page.evaluate(() => window.__rr73!.settings({ callsign: '9V1NE', grid: 'OJ11' }));
}

test('the title names a station that calls while the window is hidden, until it shows again', async ({ page }) => {
  await open(page, './#/operate');
  await expect(page).toHaveTitle('Operate · RR73');
  await decoded(page, ['9V1NE K1ABC FN42']);
  await expect(page).toHaveTitle('Operate · RR73');
  await show(page, 'hidden');
  // Heard before the window was hidden, and a message to someone else: no news.
  await decoded(page, ['9V1NE K1ABC FN42', '9V1DE AB4SS EM73']);
  await expect(page).toHaveTitle('Operate · RR73');
  await decoded(page, ['CQ OE3OGC JN87', '9V1NE AB4SS EM73']);
  await expect(page).toHaveTitle('AB4SS is calling you · RR73');
  await show(page, 'visible');
  await expect(page).toHaveTitle('Operate · RR73');
});

test('with the switch on, a notification has the message and makes no sound', async ({ page }) => {
  await standIn(page, 'granted');
  await open(page, './#/settings/ft8');
  const notify = page.getByRole('switch', { name: /Notify when a station calls/ });
  await expect(notify).not.toBeChecked();
  await show(page, 'hidden');
  await decoded(page, ['9V1NE K1ABC FN42']);
  await expect(page).toHaveTitle('K1ABC is calling you · RR73');
  expect(await page.evaluate(() => window.shown)).toEqual([]);

  await show(page, 'visible');
  await notify.click();
  await expect(notify).toBeChecked();
  await decoded(page, ['9V1NE OE3OGC JN87']);
  await show(page, 'hidden');
  await decoded(page, ['9V1NE AB4SS EM73']);
  await decoded(page, ['9V1NE AB4SS EM73']);
  await expect.poll(() => page.evaluate(() => window.shown)).toEqual([{ title: 'AB4SS is calling you', body: '9V1NE AB4SS EM73 · −12 dB · 20m FT8', silent: true }]);
});

test('refused by the browser, the switch stays off and says why', async ({ page }) => {
  await standIn(page, 'denied');
  await page.goto('./#/settings/ft8');
  const notify = page.getByRole('switch', { name: /Notify when a station calls/ });
  await notify.click();
  await expect(page.getByRole('alert')).toHaveText('The browser blocks notifications from RR73. Allow them in the browser’s settings for this site.');
  await expect(notify).not.toBeChecked();
});

test.describe('on iOS', () => {
  test.use({ userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1' });

  test('there is no switch, since audio stops with the page hidden', async ({ page }) => {
    await page.goto('./#/settings/ft8');
    await expect(page.getByRole('switch', { name: 'Hold Tx frequency' })).toBeVisible();
    await expect(page.getByRole('switch', { name: /Notify/ })).toHaveCount(0);
  });
});
