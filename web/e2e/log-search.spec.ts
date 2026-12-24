// The log's search and Statistics in Chromium: words that match callsigns, countries, bands, modes
// and dates; the totals and bars of the QSOs found; and a tap in Statistics that narrows the
// search. A phone has Statistics on a screen of its own, larger screens in the detail pane.
import { expect, test, type Page } from '@playwright/test';
import { bigCtyFixture } from '../src/lib/reference/testing';
import { mockupLog, seed } from './log-data';
import { FIXED_TIME } from './time';

/** The Log with its 11 QSOs: 7 on 11 October 2026 from an activation, 4 on 13 October. */
async function openLog(page: Page) {
  const cty = JSON.stringify(bigCtyFixture());
  await page.route('**/data/cty.json', (route) => route.fulfill({ body: cty, contentType: 'application/json' }));
  await page.clock.install({ time: FIXED_TIME });
  await page.goto('./');
  await page.locator('main h1').first().waitFor({ state: 'attached' });
  await seed(page, mockupLog());
  await page.goto('./#/log');
  await expect(count(page)).toContainText('11 QSOs');
}

const count = (page: Page) => page.locator('.row.count');
const search = (page: Page) => page.getByRole('searchbox', { name: 'Search the log' });
const calls = (page: Page) => page.locator('li.lr .lr-call').allTextContents();
/** A total in Statistics, by its name. */
const total = (page: Page, name: string) => page.getByRole('term').filter({ hasText: new RegExp(`^${name}$`) }).locator('xpath=following-sibling::dd');

test('the search takes a country, band, mode, date or part of a callsign, and every word has to match', async ({ page }) => {
  await openLog(page);
  for (const [query, found] of [
    ['japan', ['JA1KXM', 'JH1RRT']],
    ['new zealand 20m', ['ZL2AB', 'ZL1TQK']],
    ['40m', ['VK5PAS', 'VK3ARR']],
    ['ft4', ['9M2TRX']],
    ['2026-10-13', ['VK2ESN', 'JA1KXM', '9M2TRX', 'YB0AZK']],
    ['australia 2026-10-13', ['VK2ESN']],
    ['vk-0921 pm95', ['JH1RRT']],
    ['zl', ['ZL2AB', 'ZL1TQK']],
  ] as const) {
    await search(page).fill(query);
    await expect(count(page), query).toContainText(`${found.length} of 11 QSOs`);
    expect(await calls(page), query).toEqual([...found]);
  }
  await search(page).fill('france');
  await expect(page.getByRole('heading', { name: 'No QSOs match “france”' })).toBeVisible();
  await expect(count(page)).toHaveCount(0);
});

test('on a phone, Statistics opens from the count, follows the search and narrows it by a tap', async ({ page }) => {
  await openLog(page);
  await count(page).click();
  await expect(page.getByRole('heading', { name: 'Statistics', level: 1 })).toBeVisible();
  await expect(total(page, 'QSOs')).toHaveText('11');
  // VK2ESN is in both days.
  await expect(total(page, 'Callsigns')).toHaveText('10');
  await expect(total(page, 'Countries')).toHaveText('5');
  await expect(page.getByTestId('station-map')).toHaveAttribute('data-dots', /QF56/);

  // The bars by band count QSOs, or countries.
  const band = (name: string) => page.getByRole('button', { name: new RegExp(`^${name}: `) });
  await expect(band('20m')).toHaveAccessibleName('20m: 8 QSOs. Show these QSOs');
  await expect(band('40m')).toHaveAccessibleName('40m: 2 QSOs. Show these QSOs');
  await page.locator('label.seg-i', { hasText: 'Countries' }).click();
  await expect(band('40m')).toHaveAccessibleName('40m: 1 country. Show these QSOs');

  // A tap goes back to the list with the word in the search.
  await band('20m').click();
  await expect(page).toHaveURL(/#\/log$/);
  await expect(search(page)).toHaveValue('20m');
  await expect(count(page)).toContainText('8 of 11 QSOs');

  await count(page).click();
  await expect(page.getByText('8 QSOs for 20m')).toBeVisible();
  await page.getByRole('list', { name: 'Countries worked' }).getByRole('button', { name: /^New Zealand/ }).click();
  await expect(search(page)).toHaveValue('20m "New Zealand"');
  expect(await calls(page)).toEqual(['ZL2AB', 'ZL1TQK']);

  // Statistics with a search that finds nothing, by the browser's way forward to it.
  await search(page).fill('france');
  await page.goto('./#/log/stats');
  await expect(page.getByRole('heading', { name: 'No QSOs match “france”' })).toBeVisible();
});

test('on a large screen, Statistics fills the detail pane while no QSO is open', async ({ page }) => {
  await page.setViewportSize({ width: 1180, height: 820 });
  await openLog(page);
  const stats = page.getByRole('region', { name: 'Statistics' });
  await expect(stats).toBeVisible();
  await expect(count(page)).toHaveAttribute('aria-current', 'true');

  await page.getByRole('button', { name: /^JA1KXM/ }).click();
  await expect(stats).toHaveCount(0);
  await expect(page.getByRole('textbox', { name: 'Callsign', exact: true })).toHaveValue('JA1KXM');
  await count(page).click();
  await expect(stats).toBeVisible();

  // The farthest QSO, Japan from the activation's grid in Victoria, opens in the pane.
  await stats.getByRole('button', { name: /^JH1RRT/ }).click();
  await expect(page.getByRole('textbox', { name: 'Callsign', exact: true })).toHaveValue('JH1RRT');
  await count(page).click();

  await stats.getByRole('button', { name: /^FT4: / }).click();
  await expect(search(page)).toHaveValue('FT4');
  await expect(stats.getByText('1 QSO for FT4')).toBeVisible();
  expect(await calls(page)).toEqual(['9M2TRX']);
});
