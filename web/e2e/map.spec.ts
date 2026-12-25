// The station map in Operate, with decodes injected through the screen-review hooks: in the
// decode list's place on a phone, and under the Rx frequency list on a large screen, in WSPR
// beside the spots; and the path to one station in its details. The map is a
// canvas; in the test build its wrapper lists where each dot is (ui/StationMap.svelte, data-dots).
// Runs in Chromium with a mouse, and in WebKit with touch (playwright.config.ts).
import { expect, test, type Page } from './test';
import { SLOT, d, inject, rowOf } from './operate-checks';

interface Dot {
  id: string;
  label: string;
  approx: boolean;
  colour: string | null;
  x: number;
  y: number;
}

const map = (page: Page) => page.getByTestId('station-map');
const dots = async (page: Page): Promise<Dot[]> => JSON.parse((await map(page).getAttribute('data-dots')) ?? '[]');
const calls = async (page: Page) => (await dots(page)).map((x) => x.id).sort();
/** The dots on the map, which come after the outlines and the country file: within 5 s, or longer on a loaded machine. */
const onMap = (page: Page) => expect.poll(() => calls(page), { timeout: 15_000 });

/** Presses the map at a station's dot, or at a point of it, `times` times. */
async function press(page: Page, at: string | { x: number; y: number }, times = 1) {
  const box = (await map(page).boundingBox())!;
  const p = typeof at === 'string' ? (await dots(page)).find((x) => x.id === at)! : at;
  const touch = await page.evaluate(() => navigator.maxTouchPoints > 0);
  for (let i = 0; i < times; i++) {
    if (touch) await page.touchscreen.tap(box.x + p.x, box.y + p.y);
    else await page.mouse.click(box.x + p.x, box.y + p.y);
  }
}

/** The newest slot of 5 stations around Singapore, and the slot before it. */
async function band(page: Page) {
  const now = Date.now() - (Date.now() % SLOT);
  await inject(page, now - 2 * SLOT, [d('CQ ZL1TQK RF73', -18, 2210), d('CQ A41ZZ LL93', -4, 956)]);
  await inject(page, now - SLOT, [d('CQ JA1KXM PM95', -7, 1246), d('K1ABC BA4IE OM86', -15, 1897), d('K1ABC VK4SHG 73', 4, 1641), d('VK4SHG ZL1TQK R-09', -20, 2210)]);
}

async function open(page: Page, settings: Record<string, unknown> = {}) {
  await page.goto('./');
  await page.waitForFunction(() => !!window.__rr73);
  await page.evaluate((s) => window.__rr73!.settings({ callsign: '9V1NE', grid: 'OJ11', freqPicked: true, ...s }), settings);
}

test('a phone shows the map in place of the list: a tap selects, a second one calls, and the filters apply', async ({ page }) => {
  await open(page);
  await band(page);
  const list = page.getByTestId('decode-list');
  await expect(list).toBeVisible();
  await page.getByRole('button', { name: 'Map', exact: true }).click();
  await expect(map(page)).toBeVisible();
  await expect(list).toHaveCount(0);
  const toList = page.getByRole('button', { name: 'List', exact: true });
  const target = (await toList.boundingBox())!;
  expect(target.width).toBeGreaterThanOrEqual(44);
  expect(target.height).toBeGreaterThanOrEqual(44);

  // One dot for each station, ZL1TQK's at the grid of its earlier CQ. VK4SHG sent none: it stands
  // in its country once the country file has loaded.
  await onMap(page).toEqual(['A41ZZ', 'BA4IE', 'JA1KXM', 'VK4SHG', 'ZL1TQK']);
  await page.waitForTimeout(400);
  const all = new Map((await dots(page)).map((x) => [x.id, x]));
  expect([...all.values()].filter((x) => x.approx).map((x) => x.id)).toEqual(['VK4SHG']);
  // Bearings are true around Singapore: Japan north-east, Oman west-north-west, Auckland south-east.
  const box = (await map(page).boundingBox())!;
  const [cx, cy] = [box.width / 2, box.height / 2];
  const from = (id: string) => ({ x: all.get(id)!.x - cx, y: all.get(id)!.y - cy });
  expect(from('JA1KXM').x).toBeGreaterThan(0);
  expect(from('JA1KXM').y).toBeLessThan(0);
  expect(from('A41ZZ').x).toBeLessThan(0);
  expect(from('ZL1TQK').x).toBeGreaterThan(0);
  expect(from('ZL1TQK').y).toBeGreaterThan(0);
  // And distances: Japan 5,300 km away, Auckland 8,400 km.
  expect(Math.hypot(from('ZL1TQK').x, from('ZL1TQK').y) / Math.hypot(from('JA1KXM').x, from('JA1KXM').y)).toBeCloseTo(8400 / 5290, 1);
  await expect(map(page).getByText(/^5 stations, farthest 8,\d{3} km$/)).toBeVisible();

  // A tap selects the station as a tap on its row does, and the card says where it is.
  await press(page, 'JA1KXM');
  const card = map(page).locator('.who');
  await expect(card).toContainText('JA1KXM Japan · PM95');
  await expect(card).toContainText(/5,\d{3} km · \d+° · −7 dB/);
  // The sea clears it: the Indian Ocean, above the card.
  await press(page, { x: 40, y: box.height - 110 });
  await expect(card).toHaveCount(0);
  await press(page, 'JA1KXM');
  await expect(card).toBeVisible();
  await toList.click();
  await expect(rowOf(page, 'CQ JA1KXM PM95')).toHaveAttribute('aria-pressed', 'true');
  await page.getByRole('button', { name: 'Map', exact: true }).click();

  // The list's filter is the map's.
  await page.getByRole('radio', { name: /^CQ/ }).click();
  await onMap(page).toEqual(['A41ZZ', 'JA1KXM', 'ZL1TQK']);
  await page.getByRole('radio', { name: 'All' }).click();
  await onMap(page).toHaveLength(5);

  // A double-tap calls, and the station keeps its dot whatever the filter.
  await page.waitForTimeout(400);
  const bar = page.getByRole('region', { name: 'Transmit' });
  const steps = bar.getByRole('list', { name: 'QSO progress' });
  // On a loaded machine 2 taps can land too far apart for a double-tap.
  await expect(async () => {
    if (!(await steps.isVisible())) await press(page, 'BA4IE', 2);
    await expect(steps).toHaveText(/OJ11.*Report.*R-report.*RR73.*73/, { timeout: 1000 });
  }).toPass({ timeout: 15_000 });
  await page.getByRole('radio', { name: /^CQ/ }).click();
  await onMap(page).toEqual(['A41ZZ', 'BA4IE', 'JA1KXM', 'ZL1TQK']);
  await bar.getByRole('button', { name: 'Halt' }).click();
});

test('a station at the foot of the map: one tap selects it, a second one calls it, and the card stands clear of it', async ({ page }) => {
  // Perth, due south, at the foot of a small phone's map.
  await page.setViewportSize({ width: 375, height: 667 });
  await open(page);
  const now = Date.now() - (Date.now() % SLOT);
  await inject(page, now - SLOT, [d('CQ VK6XLR OF78', -13, 1462)]);
  await page.getByRole('button', { name: 'Map', exact: true }).click();
  await onMap(page).toEqual(['VK6XLR']);
  await page.waitForTimeout(400);
  const box = (await map(page).boundingBox())!;
  const dot = (await dots(page))[0];
  expect(dot.y).toBeGreaterThan(box.height - 50);

  await press(page, 'VK6XLR');
  const card = page.getByTestId('map-card');
  await expect(card).toContainText('VK6XLR');
  const c = (await card.boundingBox())!;
  expect(c.y + c.height).toBeLessThan(box.y + dot.y - 20);
  // The tap did nothing on the card that it opened. A double-tap is over after 300 ms.
  await page.waitForTimeout(500);
  const steps = page.getByRole('region', { name: 'Transmit' }).getByRole('list', { name: 'QSO progress' });
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(steps).toHaveCount(0);

  await expect(async () => {
    if (!(await steps.isVisible())) await press(page, 'VK6XLR', 2);
    await expect(steps).toHaveText(/OJ11.*Report/, { timeout: 1000 });
  }).toPass({ timeout: 15_000 });
  await page.getByRole('region', { name: 'Transmit' }).getByRole('button', { name: 'Halt' }).click();
});

test('without a grid or a callsign the map asks for the grid', async ({ page }) => {
  await open(page, { callsign: '', grid: '' });
  await band(page);
  await page.getByRole('button', { name: 'Map', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'No grid yet' })).toBeVisible();
  await page.getByRole('link', { name: 'Set your grid' }).click();
  await expect(page.getByRole('textbox', { name: 'Grid' })).toBeVisible();
});

/** Two WSPR slots, with VK6XLR in both and our own callsign in the newer one. */
async function wsprBand(page: Page) {
  await page.evaluate(() => window.__rr73!.settings({ mode: 'WSPR', band: '20m' } as never));
  const now = Date.now() - (Date.now() % 120_000);
  const spot = (text: string, snr_db: number, freq_hz: number) => ({ text, snr_db, freq_hz, dt_s: 0.2, drift_hz_per_s: 0 });
  for (const [ago, ds] of [
    [2, [spot('VK6XLR OF78 37', -13, 1462), spot('DU1IVT PK04 30', -10, 1508)]],
    [1, [spot('VK6XLR OF78 37', -20, 1462), spot('G4ZFQ IO90 30', -28, 1426), spot('9V1NE OJ11 37', 3, 1500)]],
  ] as const)
    await page.evaluate(([at, d]) => window.__rr73!.wsprDecoded(at as number, d as never), [now - ago * 120_000, ds] as const);
}

test('WSPR on a phone swaps its spots for the map from the bottom bar', async ({ page }) => {
  await open(page);
  await wsprBand(page);
  const bar = page.getByRole('region', { name: 'Beacon' });
  const list = page.getByTestId('spot-list');
  await expect(list.locator('button.sr')).toHaveCount(5);
  await bar.getByRole('button', { name: 'Map', exact: true }).click();
  await expect(list).toHaveCount(0);
  // One dot for each callsign, less our own.
  await onMap(page).toEqual(['DU1IVT', 'G4ZFQ', 'VK6XLR']);
  await expect(map(page).getByText(/^3 stations, farthest 10,\d{3} km$/)).toBeVisible();
  await page.waitForTimeout(400);
  await press(page, 'VK6XLR');
  const card = page.getByTestId('map-card');
  await expect(card).toContainText('VK6XLR Australia · OF78');
  await expect(card).toContainText(/3,\d{3} km · \d+° · −20 dB · 5 W · \d\d:\d\d/);
  // A tap marks the trace on the waterfall, as on the spot's row.
  await expect(page.getByTestId('selected-marker')).toBeVisible();
  await card.getByRole('button').click();
  const sheet = page.getByRole('dialog', { name: 'VK6XLR' });
  await expect(sheet).toContainText(/Australia · OF78 · 3,\d{3} km · \d+°/);
  await expect(sheet.getByRole('group', { name: 'Map of the path to VK6XLR' })).toBeVisible();
  await page.keyboard.press('Escape');
  await bar.getByRole('button', { name: 'List', exact: true }).click();
  await expect(list.locator('button.sr[aria-pressed=true]')).toHaveText(/VK6XLR/);
});

test('a station’s details and the status line place it by the grid it sent earlier', async ({ page }) => {
  await open(page);
  const now = Date.now() - (Date.now() % SLOT);
  await inject(page, now - 3 * SLOT, [d('CQ JA1KXM PM95', -7, 1246)]);
  await inject(page, now - SLOT, [d('K1ABC JA1KXM R-11', -9, 1246), d('K1ABC VK4SHG 73', 4, 1641)]);
  await rowOf(page, 'K1ABC JA1KXM R-11').click();
  await expect(page.getByRole('region', { name: 'Transmit' }).getByRole('status')).toHaveText(/JA1KXM · PM95 · 5,\d{3} km/);
  const details = async (text: string) => {
    const box = (await rowOf(page, text).boundingBox())!;
    await page.mouse.move(box.x + 40, box.y + box.height / 2);
    await page.mouse.down();
    await page.waitForTimeout(700);
    await page.mouse.up();
  };
  await details('K1ABC JA1KXM R-11');
  const ja = page.getByRole('dialog', { name: 'JA1KXM' });
  await expect(ja).toContainText(/Japan · PM95 · 5,\d{3} km · \d+°/);
  await expect(ja).toContainText(/Zones\s*CQ 25 · ITU 45 · Asia/);
  await expect(ja.getByRole('group', { name: 'Map of the path to JA1KXM' })).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(ja).toBeHidden();
  // No grid yet: the country alone, with no distance.
  await details('K1ABC VK4SHG 73');
  const vk = page.getByRole('dialog', { name: 'VK4SHG' });
  await expect(vk).toContainText(/VK4SHG\s*Australia\s*Call VK4SHG/);
  await expect(vk.getByTestId('station-map')).toHaveAttribute('data-dots', /"approx":true/);
});

test('a station’s details opened before the country file has loaded name its country once it has', async ({ page }) => {
  let arrive = () => {};
  const held = new Promise<void>((resolve) => (arrive = resolve));
  await page.route('**/data/cty.json', async (route) => {
    await held;
    await route.continue();
  });
  await open(page);
  const now = Date.now() - (Date.now() % SLOT);
  await inject(page, now - SLOT, [d('K1ABC VK4SHG 73', 4, 1641)]);
  await rowOf(page, 'K1ABC VK4SHG 73').hover();
  await page.mouse.down();
  const sheet = page.getByRole('dialog', { name: 'VK4SHG' });
  await expect(sheet).toBeVisible();
  await page.mouse.up();
  await expect(sheet).toContainText('No grid received');
  arrive();
  await expect(sheet).toContainText('Australia', { timeout: 15_000 });
  await expect(sheet.getByTestId('station-map')).toHaveAttribute('data-dots', /"approx":true/);
});

test.describe('on a large screen', () => {
  test.use({ viewport: { width: 1440, height: 900 } });
  test.skip(({ browserName }) => browserName !== 'chromium', 'one engine is enough for the mouse');

  test('the map sits under the Rx frequency list, zooms, comes back and stays off when switched off', async ({ page }) => {
    await open(page);
    await expect(map(page)).toBeVisible();
    // Stations go on the map as they are decoded, with it open.
    await band(page);
    await onMap(page).toHaveLength(5);
    const pane = (await page.locator('section.pane.rx').boundingBox())!;
    const box = (await map(page).boundingBox())!;
    const rx = (await page.getByTestId('rx-list').boundingBox())!;
    expect(box.y).toBeGreaterThanOrEqual(rx.y + rx.height - 1);
    expect(Math.abs(box.y + box.height - (pane.y + pane.height))).toBeLessThanOrEqual(1);
    expect(rx.height).toBeGreaterThan(200);

    // The wheel zooms around the pointer; the button puts the map back.
    await page.waitForTimeout(400);
    const at = async () => (await dots(page)).find((x) => x.id === 'JA1KXM')!;
    const before = await at();
    await page.mouse.move(box.x + before.x, box.y + before.y);
    await page.mouse.wheel(0, -300);
    const back = page.getByRole('button', { name: 'Centre the map' });
    await expect(back).toBeVisible();
    await expect.poll(async () => (await dots(page)).find((x) => x.id === 'A41ZZ')!.x).toBeLessThan(before.x - 100);
    const zoomed = await at();
    expect(Math.abs(zoomed.x - before.x)).toBeLessThanOrEqual(1);
    expect(Math.abs(zoomed.y - before.y)).toBeLessThanOrEqual(1);
    // A drag moves it, and a new size keeps it where the operator put it.
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await page.mouse.down();
    await page.mouse.move(box.x + box.width / 2 + 40, box.y + box.height / 2 + 10, { steps: 4 });
    await page.mouse.up();
    await expect.poll(async () => (await at()).x - zoomed.x).toBe(40);
    await page.setViewportSize({ width: 1300, height: 900 });
    await expect(back).toBeVisible();
    await page.setViewportSize({ width: 1440, height: 900 });
    await expect.poll(async () => (await at()).x - zoomed.x).toBe(40);
    // So does the way to the Log and back, while the map is hidden.
    const left = await at();
    await page.goto('./#/log');
    await expect(map(page)).toBeHidden();
    // Long enough for a frame to be laid out without it.
    await page.waitForTimeout(300);
    await page.goto('./#/operate');
    await expect(map(page)).toBeVisible();
    await page.waitForTimeout(400);
    expect(await at()).toEqual(left);
    await back.click();
    await expect(back).toHaveCount(0);
    await expect.poll(async () => (await at()).x).toBe(before.x);

    // A right-click opens the station's details.
    await page.mouse.click(box.x + before.x, box.y + before.y, { button: 'right' });
    await expect(page.getByRole('dialog', { name: /JA1KXM/ })).toBeVisible();
    await page.keyboard.press('Escape');

    // Off with the chip in the pane's header, ticked while the map shows. The list takes its room,
    // and it is still off after a reload.
    const toggle = page.locator('section.pane.rx').getByRole('button', { name: 'Map', exact: true });
    await expect(toggle).toHaveText('Map');
    await expect(toggle).toHaveAttribute('aria-pressed', 'true');
    await expect(toggle.locator('svg')).toHaveCount(1);
    await toggle.click();
    await expect(map(page)).toHaveCount(0);
    await expect(toggle.locator('svg')).toHaveCount(0);
    const alone = (await page.getByTestId('rx-list').boundingBox())!;
    expect(Math.abs(alone.y + alone.height - (pane.y + pane.height))).toBeLessThanOrEqual(1);
    await page.waitForTimeout(400);
    await page.reload();
    await expect(toggle).toHaveAttribute('aria-pressed', 'false');
    await expect(map(page)).toHaveCount(0);
  });

  test('Map on Operate in Settings is the same switch', async ({ page }) => {
    await open(page);
    await expect(map(page)).toBeVisible();
    await page.goto('./#/settings');
    await page.getByRole('searchbox', { name: 'Search Settings and the guide' }).fill('map');
    await page.getByTestId('found-settings').getByRole('link', { name: /^Map on Operate/ }).click();
    const sw = page.getByRole('switch', { name: 'Map on Operate' });
    await expect(sw).toBeInViewport();
    await expect(sw).toBeChecked();
    await sw.click();
    await page.goto('./#/operate');
    await expect(map(page)).toHaveCount(0);
    const toggle = page.locator('section.pane.rx').getByRole('button', { name: 'Map', exact: true });
    await expect(toggle).toHaveAttribute('aria-pressed', 'false');
    // Off in WSPR too, and on again from either place.
    await wsprBand(page);
    await expect(page.getByTestId('spot-list')).toBeVisible();
    await expect(map(page)).toHaveCount(0);
    await page.getByRole('button', { name: 'Map', exact: true }).click();
    await expect(map(page)).toBeVisible();
    await page.goto('./#/settings/appearance');
    await expect(sw).toBeChecked();
    // A phone opens the map with a button, so it has no switch.
    await page.setViewportSize({ width: 393, height: 852 });
    await page.goto('./#/settings');
    await expect(page.getByRole('switch', { name: 'Callsigns on the waterfall' })).toHaveCount(1);
    await expect(sw).toHaveCount(0);
  });

  test('WSPR has the map beside its spots where the window is wide enough, else under them, and not in a short window', async ({ page }) => {
    await open(page);
    await wsprBand(page);
    const list = page.getByTestId('spot-list');
    const boxes = async () => [(await list.boundingBox())!, (await map(page).boundingBox())!];
    await onMap(page).toEqual(['DU1IVT', 'G4ZFQ', 'VK6XLR']);
    let [l, m] = await boxes();
    expect(m.x).toBeGreaterThanOrEqual(l.x + l.width - 1);
    expect(Math.abs(m.height - l.height)).toBeLessThanOrEqual(1);
    await page.setViewportSize({ width: 744, height: 1133 });
    await expect.poll(async () => (await boxes())[1].x).toBe(0);
    [l, m] = await boxes();
    expect(m.y).toBeGreaterThanOrEqual(l.y + l.height - 1);
    await page.setViewportSize({ width: 1024, height: 600 });
    await expect(map(page)).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'Map', exact: true })).toHaveCount(0);
  });
});
