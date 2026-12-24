// The first start and a missing callsign: Operate's empty list has the station's fields, the
// practice band and the guide; a tap on CQ before the callsign and grid are set asks for them and
// goes ahead; and a Safari tab says that its log does not last. Runs in Chromium, a desktop browser
// that keeps the log, and in WebKit as an iPhone's Safari tab (playwright.config.ts).
import { expect, test, type Page } from '@playwright/test';

const card = (page: Page) => page.getByTestId('set-up');
const stored = (page: Page) =>
  page.evaluate(
    () =>
      new Promise<{ callsign?: string; grid?: string }>((resolve) => {
        const req = indexedDB.open('rr73');
        req.onsuccess = () => {
          const get = req.result.transaction('kv').objectStore('kv').get('settings');
          get.onsuccess = () => resolve(get.result?.value ?? {});
        };
      }),
  );

/** Logs a QSO as the sequencer does. */
const logged = (page: Page, call: string) =>
  page.evaluate((c) => window.__rr73!.logged({ call: c, grid: 'EM73', band: '20m', mode: 'FT8', dialHz: 14_074_000, audioHz: 1500, startUtcMs: Date.now() - 120_000, endUtcMs: Date.now() - 60_000, reportSent: -10, reportRcvd: -12 }), call);

test('on first start, Operate takes the callsign and grid, and has the practice band and the guide until the first QSO', async ({ page }) => {
  await page.goto('./#/operate');
  await expect(card(page).getByText('You need a callsign and grid to transmit.')).toBeVisible();
  const call = card(page).getByRole('textbox', { name: 'Callsign' });
  const grid = card(page).getByRole('textbox', { name: 'Grid' });
  await call.fill('9v1ne');
  await call.press('Enter');
  // Return goes on to the grid, which is still empty.
  await expect(grid).toBeFocused();
  await grid.fill('oj1');
  await grid.press('Enter');
  await expect(card(page).getByText('A grid square is 4 or 6 characters, such as OJ11 or OJ11ab.')).toBeVisible();
  await grid.fill('oj11');
  await grid.press('Enter');
  await expect(call).toHaveCount(0);
  await expect.poll(() => stored(page)).toMatchObject({ callsign: '9V1NE', grid: 'OJ11' });

  const list = page.getByTestId('decode-list');
  const empty = list.getByRole('heading', { name: 'No decodes yet' });
  await expect(empty).toBeVisible();
  await expect(card(page).getByRole('switch', { name: /Practice band/ })).not.toBeChecked();
  await expect(card(page).getByRole('link', { name: 'Getting started guide' })).toBeVisible();

  // The first QSO ends it.
  await logged(page, 'AB4SS');
  await expect(card(page)).toHaveCount(0);
  await expect(list.getByRole('heading', { name: 'No decodes yet' })).toBeVisible();
});

test('CQ with no callsign asks for it, and goes ahead on Done', async ({ page }) => {
  await page.goto('./#/operate');
  await expect(card(page)).toBeVisible();
  const cq = page.locator('[data-id=cq]');
  const sheet = page.getByRole('dialog', { name: 'Callsign and grid' });
  await cq.click();
  await expect(sheet).toBeVisible();

  // Closed without Done, it saves nothing.
  await sheet.getByRole('textbox', { name: 'Callsign' }).fill('9V1NE');
  await page.keyboard.press('Escape');
  await expect(sheet).toBeHidden();
  expect((await stored(page)).callsign ?? '').toBe('');

  await cq.click();
  await expect(sheet.getByRole('textbox', { name: 'Callsign' })).toHaveValue('');
  await sheet.getByRole('button', { name: 'Done' }).click();
  await expect(sheet.getByText('Type your callsign.')).toBeVisible();
  await sheet.getByRole('textbox', { name: 'Callsign' }).fill('9v1ne');
  await sheet.getByRole('button', { name: 'Done' }).click();
  await expect(sheet.getByText('Type your grid, or tap Use GPS.')).toBeVisible();
  await sheet.getByRole('textbox', { name: 'Grid' }).fill('oj11');
  await sheet.getByRole('textbox', { name: 'Grid' }).press('Enter');
  await expect(sheet).toBeHidden();
  await expect.poll(() => stored(page)).toMatchObject({ callsign: '9V1NE', grid: 'OJ11' });

  // CQ is on, and waits for audio.
  await expect(cq).toHaveClass(/selected/);
  await expect(page.locator('.bar .status .msg')).toHaveText('Audio off');
});

test('with audio off, the list announces no transmission', async ({ page }) => {
  await page.goto('./#/operate');
  await page.waitForFunction(() => !!window.__rr73);
  await page.evaluate(() => window.__rr73!.settings({ callsign: '9V1NE', grid: 'OJ11' }));
  await page.locator('[data-id=cq]').click();
  await expect(page.locator('.bar .status .msg')).toHaveText('Audio off');
  await expect(page.getByTestId('next-row')).toHaveCount(0);
});

test('a Safari tab says its log does not last; other browsers do not', async ({ page, browserName }) => {
  await page.goto('./#/operate');
  const row = page.getByTestId('keep-log');
  await expect(card(page)).toBeVisible();
  if (browserName !== 'webkit') {
    await expect(row).toHaveCount(0);
    return;
  }
  await expect(row).toHaveText(/^Add to Home Screen/);
  await logged(page, 'AB4SS');
  await page.goto('./#/log');
  await row.filter({ visible: true }).click();
  await expect(page.getByRole('heading', { name: 'A log in a browser tab' })).toBeInViewport();
});
