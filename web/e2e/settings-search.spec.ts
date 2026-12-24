// The search at the top of Settings: rows by their titles and by other words for them, and the
// guide's sections. A result opens its screen at the row.
import { expect, test, type Page } from '@playwright/test';

const field = (page: Page) => page.getByRole('searchbox', { name: 'Search Settings and the guide' });
const results = (page: Page, group: 'settings' | 'guide') => page.getByTestId(`found-${group}`).getByRole('link');

/** The row a result led to is on screen, marked, and has the focus. */
async function arrived(page: Page, title: string) {
  const row = page.locator('main .pane:not([hidden]) .screen .found');
  await expect(row).toContainText(title);
  await expect(row).toBeInViewport({ ratio: 1 });
  await expect(row).toBeFocused();
}

test('a search opens the row it found, and is still there on the way back', async ({ page }) => {
  await page.setViewportSize({ width: 393, height: 852 });
  await page.goto('./#/settings');
  await field(page).fill('chime');
  await expect(results(page, 'settings')).toHaveText(['Start chimeRadio and audio']);
  await expect(page.getByRole('link', { name: 'Web SDR' })).toHaveCount(0);
  await results(page, 'settings').click();
  await expect(page.getByRole('heading', { level: 1, name: 'Radio and audio' })).toBeAttached();
  await arrived(page, 'Start chime');
  await expect(page.locator('.found')).toHaveCount(0);

  await page.getByRole('link', { name: 'Settings' }).click();
  await expect(field(page)).toHaveValue('chime');
  // Leaving Settings ends the search.
  await page.getByRole('link', { name: 'Operate' }).click();
  await expect(page.getByTestId('decode-list')).toBeVisible();
  await page.goto('./#/settings');
  await expect(field(page)).toHaveValue('');
  await expect(page.getByRole('link', { name: /Web SDR/ })).toBeVisible();
});

test('on a phone, a row of the Settings list itself takes the place of the results', async ({ page }) => {
  await page.setViewportSize({ width: 393, height: 852 });
  await page.goto('./#/settings');
  await field(page).fill('night');
  await results(page, 'settings').first().click();
  await expect(field(page)).toHaveValue('');
  await arrived(page, 'Night display');

  // The theme has a heading and no title of its own.
  await field(page).fill('dark mode');
  await field(page).press('Enter');
  await expect(page.locator('.found')).toContainText('Dark');
  await expect(page.getByRole('heading', { name: 'Appearance' })).toBeInViewport();
});

test('beside the detail, the results stay while one after another opens', async ({ page }) => {
  await page.setViewportSize({ width: 1180, height: 820 });
  await page.goto('./#/settings');
  await field(page).fill('watchdog');
  const [ft8, rtty] = [results(page, 'settings').filter({ hasText: /^Watchdog.*FT8/ }), results(page, 'settings').filter({ hasText: /^Watchdog.*RTTY/ })];
  await rtty.click();
  await expect(page).toHaveURL(/#\/settings\/rtty$/);
  await arrived(page, 'Watchdog');
  await ft8.click();
  await expect(page).toHaveURL(/#\/settings\/ft8$/);
  await arrived(page, 'Watchdog');
  // A tap on the result already open goes back to its row.
  await expect(page.locator('.found')).toHaveCount(0);
  await ft8.click();
  await arrived(page, 'Watchdog');
});

test('finds the guide too, and says when there is nothing', async ({ page }) => {
  await page.setViewportSize({ width: 393, height: 852 });
  await page.goto('./#/settings');
  await field(page).fill('calling cq');
  await results(page, 'guide').first().click();
  await expect(page).toHaveURL(/#\/settings\/guide\/making-qsos\/calling-cq$/);
  await expect(page.getByRole('heading', { name: 'Calling CQ' })).toBeFocused();
  await page.goto('./#/settings');
  await field(page).fill('xyzzy');
  await expect(page.getByRole('heading', { name: 'No settings or guide pages match “xyzzy”' })).toBeVisible();
});
