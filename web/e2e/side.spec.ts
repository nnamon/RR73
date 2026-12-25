// A phone on its side with its insets: 59 pt for the notch on each side and 21 pt for the home
// indicator on an iPhone 15, none on an iPhone SE. Playwright reports none, so each test sets the
// tokens that carry them. Audio stays off, so its banner takes 56 pt of a short screen, and the
// decodes come through the screen-review hooks. Small windows on a computer and an iPad in Split
// View, some of which share the phone's layout, are here too. Runs in WebKit with touch
// (playwright.config.ts).
import { expect, test, type Page } from './test';
import { cutTexts } from './layout-checks';
import { SLOT, d, inject, rowOf } from './operate-checks';

interface Screen {
  name: string;
  width: number;
  height: number;
  side: number;
  foot: number;
}

const SE: Screen = { name: 'iPhone SE', width: 667, height: 375, side: 0, foot: 0 };
const MINI: Screen = { name: 'iPhone 13 mini', width: 812, height: 375, side: 50, foot: 21 };
const IPHONE: Screen = { name: 'iPhone 15', width: 852, height: 393, side: 59, foot: 21 };
const MAX: Screen = { name: 'iPhone 15 Pro Max', width: 932, height: 430, side: 59, foot: 21 };
const IPAD: Screen = { name: 'iPad', width: 1080, height: 810, side: 0, foot: 20 };

const MODES = ['FT8', 'WSPR', 'RTTY'];

async function hold(page: Page, s: Screen) {
  await page.setViewportSize({ width: s.width, height: s.height });
  await page.evaluate(({ side, foot }) => {
    const root = document.documentElement.style;
    root.setProperty('--rr-safe-right', `${side}px`);
    root.setProperty('--rr-safe-left', `${side}px`);
    root.setProperty('--rr-safe-bottom', `${foot}px`);
  }, s);
  // The app follows the window in its own time.
  await expect(page.locator('html')).toHaveAttribute('data-size', s.height < 500 || (s.width > s.height && s.width < 960) ? 'compact-height' : 'regular');
}

const windowOf = (width: number, height: number): Screen => ({ name: `window of ${width} x ${height}`, width, height, side: 0, foot: 0 });

const settings = (page: Page, s: Record<string, unknown>) => page.evaluate((v) => window.__rr73!.settings({ callsign: '9V1NE', grid: 'OJ11', freqPicked: true, ...v }), s);

async function open(page: Page, s: Screen, more: Record<string, unknown> = {}) {
  await page.goto('./');
  await page.waitForFunction(() => !!window.__rr73);
  await settings(page, more);
  await hold(page, s);
}

async function band(page: Page) {
  const now = Date.now() - (Date.now() % SLOT);
  await inject(page, now - SLOT, [d('CQ JA1QXD PM95', -7, 1959), d('CQ 4X1RF KM72', -19, 2120), d('9V1NE VK3ZOI -12', -12, 902), d('JA7KTT 9M2TRX R-09', -14, 1141)]);
  await expect(rowOf(page, 'CQ 4X1RF KM72')).toBeVisible();
}

const box = async (page: Page, selector: string) => {
  const b = (await page.locator(selector).filter({ visible: true }).first().boundingBox())!;
  return { left: b.x, top: b.y, right: b.x + b.width, bottom: b.y + b.height, height: b.height };
};

test('Halt is whole and in reach at every size, with the audio banner showing', async ({ page }) => {
  await open(page, IPHONE);
  for (const mode of MODES) {
    await settings(page, { mode });
    await expect(page.locator('[data-id=halt]').filter({ visible: true })).toHaveCount(1);
    for (const s of [SE, MINI, IPHONE, MAX]) {
      await hold(page, s);
      await expect(page.getByRole('button', { name: 'Start audio' })).toBeVisible();
      const halt = await box(page, '[data-id=halt]');
      const on = `${mode} on an ${s.name}`;
      expect(halt.bottom, on).toBeLessThanOrEqual(s.height - s.foot);
      expect(halt.right, on).toBeLessThanOrEqual(s.width - s.side);
      expect(halt.height, on).toBeGreaterThanOrEqual(44);
      // The waterfall gives way for it, and keeps its ruler.
      expect((await box(page, '[data-testid=waterfall-area]')).height, on).toBeGreaterThanOrEqual(48);
    }
  }
});

test('the notice of a logged QSO keeps clear of Operate’s buttons, and of RTTY’s text to send', async ({ page }) => {
  await open(page, IPHONE);
  for (const mode of MODES) {
    await settings(page, { mode });
    const now = Date.now();
    await page.evaluate((t) => window.__rr73!.logged({ call: 'JA1KXM', grid: 'PM95', band: '20m', mode: 'FT8', dialHz: 14_074_000, audioHz: 1500, startUtcMs: t - 60_000, endUtcMs: t, reportSent: -10, reportRcvd: -12 }), now);
    await expect(page.getByTestId('log-notice')).toBeVisible();
    for (const s of [SE, IPHONE, IPAD]) {
      await hold(page, s);
      const notice = await box(page, '[data-testid=log-notice] > *');
      const covered = await page.locator('[data-part=controls] button, [aria-label="Text to send"]').evaluateAll(
        (els, n) =>
          els
            .filter((el) => el.checkVisibility())
            .filter((el) => {
              const r = el.getBoundingClientRect();
              return r.left < n.right && r.right > n.left && r.top < n.bottom && r.bottom > n.top;
            })
            .map((el) => el.textContent?.trim() || el.getAttribute('aria-label')),
        notice,
      );
      expect(covered, `${mode} on an ${s.name}`).toEqual([]);
      expect(notice.left).toBeGreaterThanOrEqual(s.side);
    }
  }
});

/** Text and controls on screen that reach under the notch or the far edge's inset, rows that scroll sideways aside. */
const underNotch = (page: Page, side: number) =>
  page.evaluate((side) => {
    const out: string[] = [];
    for (const el of document.querySelectorAll<HTMLElement>('main .pane:not([hidden]) *')) {
      const words = [...el.childNodes].some((n) => n.nodeType === Node.TEXT_NODE && n.textContent?.trim());
      if (!(words || el.matches('button:not(.dr, .sr), a[href], input')) || el.closest('.visually-hidden, .bar.hidden, [data-scroll-x]') || !el.checkVisibility({ visibilityProperty: true, opacityProperty: true })) continue;
      const range = document.createRange();
      range.selectNodeContents(el);
      const r = words ? range.getBoundingClientRect() : el.getBoundingClientRect();
      if (!r.width || r.bottom <= 0 || r.top >= innerHeight) continue;
      if (r.left < side - 0.5 || r.right > innerWidth - side + 0.5) out.push(`${el.textContent?.trim().slice(0, 30) || el.getAttribute('aria-label')} ${Math.round(r.left)} to ${Math.round(r.right)}`);
    }
    return [...new Set(out)];
  }, side);

test('nothing to read or tap sits under the notch', async ({ page }) => {
  await open(page, IPHONE);
  // The waterfall places its ruler a moment after the insets change.
  const clear = (screen: string) => expect.poll(() => underNotch(page, IPHONE.side), { message: screen }).toEqual([]);
  await clear('Operate before the first decode');
  await band(page);
  await clear('the decode list');
  // The slot bars and the rows' tints run to the edge.
  expect((await box(page, '[data-testid=decode-list] .slot-bar')).left).toBe(0);
  await page.getByRole('button', { name: 'Map', exact: true }).click();
  await expect(page.getByTestId('station-map')).toHaveAttribute('data-dots', /JA1QXD/);
  await clear('the map');
  for (const [hash, there] of [
    ['log', 'Add QSO'],
    ['settings/station', 'Use GPS'],
  ]) {
    await page.goto(`./#/${hash}`);
    await expect(page.getByRole('button', { name: there })).toBeVisible();
    await clear(hash);
  }
  // The sections beside the detail keep their whole width inside the inset.
  const sections = (await page.getByRole('navigation', { name: 'Settings sections' }).boundingBox())!;
  expect([sections.x, sections.width]).toEqual([IPHONE.side, 320]);
  await page.goto('./#/operate');
  await settings(page, { mode: 'WSPR' });
  await page.evaluate(() => {
    const start = Math.floor(Date.now() / 120_000) * 120_000 - 120_000;
    window.__rr73!.wsprDecoded(start, [{ text: 'ZL2BRG RE78 23', freq_hz: 1452, dt_s: 0.2, drift_hz_per_s: 0, snr_db: -27 }]);
  });
  await expect(page.getByRole('button', { name: /^ZL2BRG/ })).toBeVisible();
  await clear('the WSPR spots');
});

test('messages and callsigns stay whole in the narrowest lists', async ({ page }) => {
  // The decodes beside the controls of a small phone, Rx frequency on an iPad, and WSPR's table beside the map.
  await open(page, SE, { rxHz: 1500 });
  const now = Date.now() - (Date.now() % SLOT);
  await inject(page, now - SLOT, [d('<PJ4/K1ABC> 9V1DE RR73', -7, 1490), d('VE3/XE7EA <JH5AZG> 73', -19, 1500), d('CQ NA K9KCF DN49', -12, 1510), d('JH8KQW DL5MBT -14', -14, 1520)]);
  await page.evaluate((s) => window.__rr73!.ftOnAir(s, 'VK3ZOI 9V1NE R-14', 3), now);
  for (const s of [SE, MINI, { ...IPAD, width: 1024, height: 768 }]) {
    await hold(page, s);
    await expect(page.locator('.c-msg', { hasText: 'VE3/XE7EA <JH5AZG> 73' }).filter({ visible: true })).toHaveCount(s.width === 1024 ? 2 : 1);
    await expect(page.locator('.c-msg', { hasText: 'VK3ZOI 9V1NE R-14' }).filter({ visible: true })).toHaveCount(1);
    expect(await cutTexts(page, '.c-msg'), s.name).toEqual([]);
  }
  await settings(page, { mode: 'WSPR' });
  await page.evaluate(() => {
    const slot = Math.floor(Date.now() / 120_000) * 120_000;
    const spots = ['<PJ4/K1ABC> FK52UD 23', '<9V1NE/QRP> OJ11VI 37', 'W1ABCD FN42 23', 'PY2CDE GG66 30'];
    window.__rr73!.wsprDecoded(slot - 120_000, spots.map((text, i) => ({ text, freq_hz: 1420 + i * 20, dt_s: 0.2, drift_hz_per_s: -1 / 110.6, snr_db: -27 })));
    window.__rr73!.wsprOnAir(slot, '9V1NE OJ11 37');
  });
  for (const s of [SE, MINI, IPAD]) {
    await hold(page, s);
    await expect(page.locator('.sr .call').filter({ visible: true })).toHaveCount(4);
    expect(await cutTexts(page, '.sr .call'), `callsigns on an ${s.name}`).toEqual([]);
    expect(await cutTexts(page, '.sr .msg'), `the message on air on an ${s.name}`).toEqual([]);
    // A grid of 6 characters gives way to a compound callsign, one of 4 stays whole.
    expect((await cutTexts(page, '.sr .grid')).filter((g) => g.length <= 4), `grids on an ${s.name}`).toEqual([]);
  }
});

test('small and short windows keep the messages, the status and Halt whole', async ({ page }) => {
  await open(page, SE, { rxHz: 1500 });
  const now = Date.now() - (Date.now() % SLOT);
  await inject(page, now - SLOT, [d('<PJ4/K1ABC> 9V1DE RR73', -7, 1490), d('VE3/XE7EA <JH5AZG> 73', -19, 1500), d('CQ NA K9KCF DN49', -12, 1510), d('CQ VK3ZOI QF22', -14, 1520)]);
  await rowOf(page, 'CQ VK3ZOI QF22').dblclick();
  await page.evaluate((s) => window.__rr73!.ftOnAir(s, 'VK3ZOI 9V1NE R-14', 3), now);
  const map = page.getByTestId('station-map').filter({ visible: true });
  // Two thirds of an iPad in Split View, windows on a computer, and laptops with the browser's bars.
  for (const [width, height, maps] of [
    [700, 600, 0],
    [748, 744, 0],
    [800, 600, 0],
    [959, 600, 0],
    [960, 600, 0],
    [960, 700, 1],
    [795, 820, 0],
    [1280, 585, 0],
    [1366, 625, 0],
    [820, 1180, 1],
    [1180, 820, 1],
  ]) {
    const s = windowOf(width, height);
    await hold(page, s);
    await expect(map, s.name).toHaveCount(maps);
    await expect(page.locator('.c-msg', { hasText: 'VE3/XE7EA <JH5AZG> 73' }).filter({ visible: true }).first(), s.name).toBeVisible();
    expect(await cutTexts(page, '.c-msg'), s.name).toEqual([]);
    expect(await cutTexts(page, '.bar .status .msg'), s.name).toEqual([]);
    const halt = await box(page, '[data-id=halt]');
    expect(halt.bottom, s.name).toBeLessThanOrEqual(height);
    expect(halt.height, s.name).toBeGreaterThanOrEqual(44);
    // The panel lists its messages with room for one at least, and the one in turn is in view.
    const list = page.locator('.panel .msgs').filter({ visible: true });
    if ((await list.count()) === 0) continue;
    expect((await list.boundingBox())!.height, s.name).toBeGreaterThanOrEqual(34);
    await expect(list.getByRole('radio', { checked: true }), s.name).toBeInViewport({ ratio: 0.9 });
  }
});

test('the station selected shows whole beside the buttons', async ({ page }) => {
  await open(page, SE);
  const now = Date.now() - (Date.now() % SLOT);
  await inject(page, now - SLOT, [d('CQ VK3ZOI QF22', -7, 902), d('CQ PJ4/K1ABC FK52', -12, 1510)]);
  const line = page.locator('.bar .status .msg');
  for (const s of [SE, MINI, IPHONE, MAX]) {
    await hold(page, s);
    for (const [row, text] of [
      ['CQ VK3ZOI QF22', /^VK3ZOI · QF22 · [\d,]+ km$/],
      ['CQ PJ4/K1ABC FK52', /^PJ4\/K1ABC · FK52 · [\d,]+ km$/],
    ] as const) {
      await rowOf(page, row).click();
      await expect(line).toHaveText(text);
      expect(await cutTexts(page, '.bar .status .msg'), `on an ${s.name}`).toEqual([]);
    }
  }
});

test('Settings keeps the chosen section in view in its list', async ({ page }) => {
  await open(page, SE);
  const section = (name: string) => page.getByRole('navigation', { name: 'Settings sections' }).getByRole('link', { name });
  for (const [hash, name] of [
    ['appearance', 'Appearance'],
    ['station', 'Station'],
  ]) {
    await page.goto(`./#/settings/${hash}`);
    await expect(section(name)).toHaveAttribute('aria-current', 'page');
    await expect(section(name)).toBeInViewport({ ratio: 1 });
  }
});

test('a station’s sheet opens at its title, with Call in reach', async ({ page }) => {
  for (const s of [IPHONE, SE]) {
    await open(page, s);
    await band(page);
    const row = rowOf(page, 'CQ 4X1RF KM72');
    await row.hover();
    await page.mouse.down();
    const sheet = page.getByRole('dialog', { name: '4X1RF' });
    await expect(sheet).toBeVisible();
    await page.mouse.up();
    const b = await box(page, 'dialog[open]');
    expect(b.top, s.name).toBeGreaterThanOrEqual(0);
    expect(b.bottom, s.name).toBeLessThanOrEqual(s.height);
    for (const part of [sheet.getByRole('heading', { name: '4X1RF' }), sheet.getByRole('button', { name: 'Done' }), sheet.getByRole('button', { name: /^Call 4X1RF/ })]) await expect(part).toBeInViewport({ ratio: 1 });
    await page.keyboard.press('Escape');
  }
});
