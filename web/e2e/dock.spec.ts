// The bottom bar: one row of controls that act on the first tap, the status line while calling
// or in a QSO, and the ••• menu. Taps that can lead to a transmission play a silent clip through
// a media element inside the tap, so iOS does not mute output on the silent switch; Halt and the
// taps that turn things off play nothing. Decodes come through the screen-review hooks.
import { expect, test, type Locator, type Page } from './test';

async function setUp(page: Page) {
  await page.goto('./#/settings');
  for (const [name, value] of [
    ['Callsign', '9V1NE'],
    ['Grid', 'OJ11'],
  ]) {
    const field = page.getByRole('textbox', { name });
    await field.fill(value);
    await field.press('Enter');
  }
  await page.getByRole('link', { name: 'Operate' }).click();
  return page.getByRole('region', { name: 'Transmit' });
}

/** Halt's face: its fill, text colour and edge. */
function haltLook(bar: Locator) {
  return bar
    .getByRole('button', { name: 'Halt' })
    .locator('.face')
    .evaluate((el) => {
      const cs = getComputedStyle(el);
      return { fill: cs.backgroundColor, text: cs.color, edge: cs.boxShadow };
    });
}

/** sRGB channels and alpha of a computed colour. */
const channels = (c: string) => (c.match(/[\d.]+/g) ?? []).map(Number);

/** A slot of decodes that ended a moment ago. */
async function decoded(page: Page, texts: [string, number][]) {
  await page.evaluate((ds) => {
    const slot = Math.floor(Date.now() / 15_000) * 15_000 - 15_000;
    window.__rr73!.decoded(
      slot,
      ds.map(([text, hz]) => ({ text, freq_hz: hz, dt_s: 0.1, snr_db: -8 })),
    );
  }, texts);
}

const row = (page: Page, text: string) => page.getByTestId('decode-list').locator('button.dr', { has: page.locator('.c-msg', { hasText: new RegExp(`^${text}$`) }) });

test('CQ, Tx on and Hunt each play the silent clip inside the tap', async ({ page }) => {
  await page.addInitScript(() => {
    const w = window as unknown as { __clips: number };
    w.__clips = 0;
    const play = HTMLMediaElement.prototype.play;
    HTMLMediaElement.prototype.play = function (this: HTMLMediaElement) {
      w.__clips++;
      return play.call(this);
    };
  });
  const clips = () => page.evaluate(() => (window as unknown as { __clips: number }).__clips);
  const bar = await setUp(page);
  expect(await clips()).toBe(0);

  // No band confirmation: CQ turns Tx on at once.
  await bar.getByRole('button', { name: 'CQ', exact: true }).click();
  expect(await clips()).toBe(1);
  await expect(bar.getByRole('button', { name: 'CQ', exact: true })).toHaveAttribute('aria-pressed', 'true');
  await expect(bar.getByRole('button', { name: 'Tx on' })).toHaveAttribute('aria-pressed', 'true');
  await bar.getByRole('button', { name: 'Tx on' }).click();
  await expect(bar.getByRole('button', { name: 'Tx off' })).toHaveAttribute('aria-pressed', 'false');
  expect(await clips()).toBe(1);
  await bar.getByRole('button', { name: 'Tx off' }).click();
  await expect(bar.getByRole('button', { name: 'Tx on' })).toBeVisible();
  expect(await clips()).toBe(2);
  await bar.getByRole('button', { name: 'Halt' }).click();
  await expect(bar.getByRole('button', { name: 'Tx off' })).toBeVisible();
  expect(await clips()).toBe(2);

  // Hunt turns Tx on and stops CQ.
  await bar.getByRole('button', { name: 'CQ', exact: true }).click();
  await bar.getByRole('button', { name: 'Hunt', exact: true }).click();
  await expect(bar.getByRole('button', { name: 'Hunt', exact: true })).toHaveAttribute('aria-pressed', 'true');
  await expect(bar.getByRole('button', { name: 'CQ', exact: true })).toHaveAttribute('aria-pressed', 'false');
  await expect(bar.getByRole('button', { name: 'Tx on' })).toHaveAttribute('aria-pressed', 'true');
  expect(await clips()).toBe(4);
  await bar.getByRole('button', { name: 'Hunt', exact: true }).click();
  await expect(bar.getByRole('button', { name: 'Hunt', exact: true })).toHaveAttribute('aria-pressed', 'false');
  await expect(bar.getByRole('button', { name: 'Tx off' })).toBeVisible();
  expect(await clips()).toBe(4);
});

test('a double-tap on a decode calls the station with Tx on at once, and ends CQ', async ({ page }) => {
  const bar = await setUp(page);
  const idle = await haltLook(bar);
  await decoded(page, [
    ['CQ VJ6X OF78', 506],
    ['BH1LKO VK4SHG 73', 1641],
  ]);
  // A tap selects and says how to call (with a mouse, as here: a double-click); a second tap on
  // the selected row clears it.
  await row(page, 'CQ VJ6X OF78').click();
  await expect(row(page, 'CQ VJ6X OF78')).toHaveAttribute('aria-pressed', 'true');
  await expect(bar.getByRole('status')).toContainText('VJ6X · OF78');
  await expect(bar.getByRole('status')).toContainText('Double-click to call');
  await page.waitForTimeout(500);
  await row(page, 'CQ VJ6X OF78').click();
  await expect(row(page, 'CQ VJ6X OF78')).toHaveAttribute('aria-pressed', 'false');
  // Idle: the frequencies and the slot RR73 transmits in. Rx stays at the station.
  await expect(bar.getByRole('status')).toHaveText(/^Tx 1500 Hz · Rx 50[56] Hz\s*1st \(Even\)$/);

  await row(page, 'CQ VJ6X OF78').dblclick();
  await expect(bar.getByRole('button', { name: 'Tx on' })).toHaveAttribute('aria-pressed', 'true');
  await expect(bar.getByRole('list', { name: 'QSO progress' })).toBeVisible();
  // Rx moves to the station; Hold Tx keeps Tx. Audio is off here, so the bar says why nothing goes out.
  await expect(page.getByRole('slider', { name: 'Receive frequency, Hz' })).toHaveValue('505');
  await expect(bar.getByRole('status')).toContainText('Audio off');
  // Halt is a red tint with red text, the same as before the call: the Tx button carries the state.
  expect(await haltLook(bar)).toEqual(idle);
  expect(idle.edge).toBe('none');
  const [r, g, b, a] = channels(idle.fill);
  expect(a).toBeGreaterThan(0);
  expect(r).toBeGreaterThan(Math.max(g, b) + 100);
  const [tr, tg, tb] = channels(idle.text);
  expect(tr).toBeGreaterThan(Math.max(tg, tb) + 100);

  // While calling CQ, a double-tap on another station's CQ turns CQ off and takes the answering
  // steps; the sequencer's tests check that CQ does not come back (qso/sequencer.test.ts).
  await bar.getByRole('button', { name: 'Halt' }).click();
  await bar.getByRole('button', { name: 'CQ', exact: true }).click();
  await expect(bar.getByRole('button', { name: 'CQ', exact: true })).toHaveAttribute('aria-pressed', 'true');
  await expect(bar.getByRole('list', { name: 'QSO progress' })).toHaveText(/CQ.*Report.*R-report.*RR73.*Logged/);
  await decoded(page, [
    ['CQ VJ6X OF78', 506],
    ['CQ A41ZZ LL93', 956],
  ]);
  await row(page, 'CQ A41ZZ LL93').dblclick();
  await expect(bar.getByRole('button', { name: 'CQ', exact: true })).toHaveAttribute('aria-pressed', 'false');
  await expect(bar.getByRole('button', { name: 'Tx on' })).toHaveAttribute('aria-pressed', 'true');
  await expect(bar.getByRole('list', { name: 'QSO progress' })).toHaveText(/OJ11.*Report.*R-report.*RR73.*73/);
});

test('Call a station calls a typed callsign in the Transmit in slot, and refuses what is not a callsign', async ({ page }) => {
  const bar = await setUp(page);
  await bar.getByRole('button', { name: 'More' }).click();
  await page.getByRole('menu', { name: 'More' }).getByRole('menuitem', { name: 'Call a station' }).click();
  const sheet = page.getByRole('dialog', { name: 'Call a station' });
  const field = sheet.getByRole('textbox', { name: 'Callsign' });
  await expect(sheet.getByRole('status')).toHaveText('Tx1 goes out on 1500 Hz in the 1st (Even) slot.');
  await field.fill('hello');
  await sheet.getByRole('button', { name: 'Call' }).click();
  await expect(sheet.getByRole('status')).toHaveText('That isn’t a callsign. Type it as sent, such as K1ABC or VK3/9V1NE.');
  await expect(sheet).toBeVisible();
  await field.fill('k1abc');
  await field.press('Enter');
  await expect(sheet).toBeHidden();
  await expect(bar.getByRole('button', { name: 'Tx on' })).toHaveAttribute('aria-pressed', 'true');
  await expect(bar.getByRole('list', { name: 'QSO progress' })).toContainText('OJ11');
  // Tx1 answers K1ABC.
  await bar.getByRole('button', { name: 'More' }).click();
  await page.getByRole('menu', { name: 'More' }).getByRole('menuitem', { name: 'Edit messages' }).click();
  await expect(page.getByRole('dialog', { name: 'Messages' }).getByRole('textbox').first()).toHaveValue('K1ABC 9V1NE OJ11');
});

test('the ••• menu holds the rest, acts on the first tap and closes with Escape', async ({ page }) => {
  const bar = await setUp(page);
  const more = bar.getByRole('button', { name: 'More' });
  await more.click();
  await expect(more).toHaveAttribute('aria-expanded', 'true');
  const menu = page.getByRole('menu', { name: 'More' });
  const items = menu.getByRole('menuitem').or(menu.getByRole('menuitemcheckbox'));
  await expect(items).toHaveText(['Call a station', 'Edit messages', 'Find clear Tx', 'Tune for 10 s', 'Repeat CQ Off', 'Answer order First', 'Hunt order Not worked', 'Work dupes Off', 'Transmit in 1st (Even)', 'Hound Off', 'Night display', 'Save slot', 'Clear decodes']);
  await expect(items.first()).toBeFocused();
  await page.keyboard.press('ArrowDown');
  await expect(items.nth(1)).toBeFocused();

  // Values change in place; the menu stays open.
  await menu.getByRole('menuitem', { name: /^Transmit in/ }).click();
  await expect(menu.getByRole('menuitem', { name: /^Transmit in/ })).toHaveText('Transmit in 2nd (Odd)');
  // Answer order opens its choices in the menu's place; a choice leads back to the item with its new value.
  const top = async () => Math.round((await page.locator('header.top').boundingBox())!.y);
  const y = await top();
  await menu.getByRole('menuitem', { name: /^Answer order/ }).click();
  const answer = page.getByRole('menu', { name: 'Answer order' });
  await expect(answer.getByRole('menuitemradio')).toHaveText(['First', 'Strongest', 'Weakest', 'Farthest', 'New']);
  await expect(answer.getByRole('menuitemradio', { name: 'First' })).toHaveAttribute('aria-checked', 'true');
  await expect(answer.getByRole('menuitemradio', { name: 'First' })).toBeFocused();
  // The menu opens without sliding the screen under it.
  expect(await top()).toBe(y);
  await answer.getByRole('menuitemradio', { name: 'Weakest' }).click();
  await expect(answer).toBeHidden();
  await expect(menu.getByRole('menuitem', { name: /^Answer order/ })).toHaveText('Answer order Weakest');
  await expect(menu.getByRole('menuitem', { name: /^Answer order/ })).toBeFocused();
  await menu.getByRole('menuitemcheckbox', { name: /^Work dupes/ }).click();
  await expect(menu.getByRole('menuitemcheckbox', { name: /^Work dupes/ })).toHaveAttribute('aria-checked', 'true');
  await menu.getByRole('menuitem', { name: /^Hunt order/ }).click();
  const hunt = page.getByRole('menu', { name: 'Hunt order' });
  await expect(hunt.getByRole('menuitemradio')).toHaveText(['Not worked', 'Strongest', 'Newest', 'Farthest', 'New call']);
  // Back leaves the choice as it was.
  await hunt.getByRole('menuitem', { name: 'Back to More' }).click();
  await expect(menu.getByRole('menuitem', { name: /^Hunt order/ })).toHaveText('Hunt order Not worked');
  await menu.getByRole('menuitem', { name: /^Hunt order/ }).click();
  await hunt.getByRole('menuitemradio', { name: 'Strongest' }).click();
  await expect(menu.getByRole('menuitem', { name: /^Hunt order/ })).toHaveText('Hunt order Strongest');
  // Run is a setting: it starts nothing.
  await menu.getByRole('menuitemcheckbox', { name: /^Repeat CQ/ }).click();
  await expect(menu.getByRole('menuitemcheckbox', { name: /^Repeat CQ/ })).toHaveText('Repeat CQ On');
  await expect(bar.getByRole('button', { name: 'Tx off' })).toBeVisible();
  // Hound is a switch for the band: the top bar shows it.
  await menu.getByRole('menuitemcheckbox', { name: /^Hound/ }).click();
  await expect(menu.getByRole('menuitemcheckbox', { name: /^Hound/ })).toHaveText('Hound On');
  await expect(page.locator('header.top .mode')).toHaveText('FT8 Hound');
  await menu.getByRole('menuitemcheckbox', { name: /^Hound/ }).click();
  await expect(page.locator('header.top .mode')).toHaveText('FT8');
  await page.keyboard.press('Escape');
  await expect(menu).toBeHidden();
  await expect(more).toBeFocused();

  // Clear decodes empties the list and its selection at once.
  await decoded(page, [['CQ VK2LAW QF56', 1200]]);
  await row(page, 'CQ VK2LAW QF56').click();
  await more.click();
  await menu.getByRole('menuitem', { name: 'Clear decodes' }).click();
  await expect(menu).toBeHidden();
  await expect(page.getByTestId('decode-list').locator('button.dr')).toHaveCount(0);
  await expect(page.getByRole('radio', { name: 'CQ', exact: true })).toHaveText('CQ');
  await expect(bar.getByRole('status')).toHaveText('Decodes cleared');

  // Edit messages opens the Messages sheet.
  await more.click();
  await menu.getByRole('menuitem', { name: 'Edit messages' }).click();
  await expect(page.getByRole('dialog', { name: 'Messages' })).toBeVisible();
  await page.keyboard.press('Escape');

  // CQ with Run on: Stop after this QSO; with a QSO under way, End QSO goes back to idle.
  await bar.getByRole('button', { name: 'CQ', exact: true }).click();
  await more.click();
  const stop = menu.getByRole('menuitemcheckbox', { name: 'Stop after this QSO' });
  await stop.click();
  await expect(stop).toHaveAttribute('aria-checked', 'true');
  await menu.getByRole('menuitem', { name: 'End QSO' }).click();
  await expect(menu).toBeHidden();
  await expect(bar.getByRole('button', { name: 'Tx off' })).toBeVisible();
  await expect(bar.getByRole('button', { name: 'CQ', exact: true })).toHaveAttribute('aria-pressed', 'false');
  // The choices are stored.
  await page.waitForTimeout(500);
  await page.reload();
  await bar.getByRole('button', { name: 'More' }).click();
  await expect(menu.getByRole('menuitem', { name: /^Transmit in/ })).toHaveText('Transmit in 2nd (Odd)');
  await expect(menu.getByRole('menuitemcheckbox', { name: /^Repeat CQ/ })).toHaveAttribute('aria-checked', 'true');
  await expect(menu.getByRole('menuitem', { name: /^Hunt order/ })).toHaveText('Hunt order Strongest');
});

test('Messages keeps the text being typed, and the caret where it is, until it is taken', async ({ page }) => {
  const bar = await setUp(page);
  await bar.getByRole('button', { name: 'More' }).click();
  await page.getByRole('menuitem', { name: 'Edit messages' }).click();
  const sheet = page.getByRole('dialog', { name: 'Messages' });
  const tx6 = sheet.getByRole('textbox', { name: 'Tx 6 text' });
  await expect(tx6).toHaveValue('CQ 9V1NE OJ11');
  // The sequencer ticks every second, with nothing to say about this text.
  const pause = () => page.waitForTimeout(1300);
  await tx6.press('Home');
  for (let i = 0; i < 2; i++) await tx6.press('ArrowRight');
  await tx6.pressSequentially(' d');
  await pause();
  await tx6.pressSequentially('x');
  await expect(tx6).toHaveValue(/^CQ DX 9V1NE OJ11$/i);
  await tx6.press('Enter');
  await expect(tx6).toHaveValue('CQ DX 9V1NE OJ11');
  // Text that cannot be sent stays for a correction, with the reason under it.
  await tx6.fill('CQ DX 9V1NE ON A SUMMIT');
  await tx6.press('Enter');
  await expect(sheet.getByRole('alert')).toContainText('Cannot be sent');
  await pause();
  await expect(tx6).toHaveValue('CQ DX 9V1NE ON A SUMMIT');
  // Emptied, the standard message is back.
  await tx6.fill('');
  await tx6.press('Enter');
  await expect(tx6).toHaveValue('CQ 9V1NE OJ11');
  await expect(sheet.getByRole('alert')).toHaveCount(0);
});

test('Messages takes an edit when its sheet closes and opens again before the encoder has answered', async ({ page }) => {
  const bar = await setUp(page);
  const sheet = page.getByRole('dialog', { name: 'Messages' });
  const tx6 = sheet.getByRole('textbox', { name: 'Tx 6 text' });
  const open = async () => {
    await bar.getByRole('button', { name: 'More' }).click();
    await page.getByRole('menuitem', { name: 'Edit messages' }).click();
    await expect(sheet).toBeVisible();
  };
  // The encoder's worker answers 1 s late.
  await page.evaluate(() => {
    const post = Worker.prototype.postMessage as (this: Worker, ...a: unknown[]) => void;
    Worker.prototype.postMessage = function (this: Worker, ...a: unknown[]) {
      if ((a[0] as { type?: string } | null)?.type === 'pack') setTimeout(() => post.apply(this, a), 1000);
      else post.apply(this, a);
    } as typeof Worker.prototype.postMessage;
  });
  await open();
  await tx6.fill('CQ DX 9V1NE OJ11');
  await page.keyboard.press('Escape');
  await expect(sheet).toBeHidden();
  await open();
  await expect(tx6).toHaveValue('CQ 9V1NE OJ11');
  await expect(tx6).toHaveValue('CQ DX 9V1NE OJ11');
  // A text that can't be sent comes back with the reason.
  await tx6.fill('CQ DX 9V1NE ON A SUMMIT');
  await page.keyboard.press('Escape');
  await expect(sheet).toBeHidden();
  await open();
  await expect(sheet.getByRole('alert')).toContainText('Cannot be sent');
  await expect(tx6).toHaveValue('CQ DX 9V1NE ON A SUMMIT');
});

test('Tune in the ••• menu starts at once, shows in the bar, and Halt stops it', async ({ page }) => {
  const bar = await setUp(page);
  await bar.getByRole('button', { name: 'More' }).click();
  await page.getByRole('menuitem', { name: 'Tune for 10 s' }).click();
  await expect(bar.getByRole('status')).toContainText('Tune');
  await expect(bar.getByRole('status')).toContainText('Tune · 1500 Hz');
  await expect(bar.getByRole('button', { name: 'On air' })).toBeVisible();
  await expect(page.getByRole('timer', { name: /Tuning$/ })).toBeVisible();
  await bar.getByRole('button', { name: 'Halt' }).click();
  await expect(bar.getByRole('status')).toHaveText(/^Tx 1500 Hz · Rx 1500 Hz/);
  await expect(bar.getByRole('button', { name: 'Tx off' })).toBeVisible();
});

test('Night display: from •••, the clock and the stations heard, a tap or a key wakes, and it comes by itself after the idle time', async ({ page }) => {
  await page.clock.install({ time: Date.UTC(2026, 9, 15, 21, 4, 31) });
  await setUp(page);
  const slot = Date.UTC(2026, 9, 15, 21, 4, 15);
  await page.evaluate(
    (s) => window.__rr73!.decoded(s, [
      { text: 'CQ JA1KXM PM95', freq_hz: 900, dt_s: 0.1, snr_db: -12 },
      { text: 'CQ VK2LAW QF56', freq_hz: 1500, dt_s: 0.1, snr_db: -3 },
    ]),
    slot,
  );
  const bar = page.getByRole('region', { name: 'Transmit' });
  await bar.getByRole('button', { name: 'More' }).click();
  await page.getByRole('menuitem', { name: 'Night display' }).click();
  const night = page.getByRole('dialog', { name: 'Night display' });
  await expect(night).toBeVisible();
  await expect(night).toContainText(/21:04:3\d\s*UTC/);
  await expect(night).toContainText('Heard at 21:04:15');
  await expect(night.locator('.heard')).toHaveText(['VK2LAW −03', 'JA1KXM −12']);
  // Nothing can play: no Halt. A tap wakes Operate.
  await expect(night.getByRole('button', { name: 'Halt' })).toHaveCount(0);
  await night.getByRole('button', { name: 'Wake the display' }).click();
  await expect(night).toBeHidden();

  // After 2 min without a touch, by itself.
  await page.getByRole('navigation', { name: 'Screens' }).getByRole('link', { name: 'Settings' }).click();
  await page.getByRole('radiogroup', { name: 'Night display' }).getByText('2 min').click();
  await page.getByRole('link', { name: 'Operate' }).click();
  await page.clock.fastForward('01:30');
  await expect(night).toBeHidden();
  await page.clock.fastForward('00:40');
  await expect(night).toBeVisible();
  // A key wakes it too.
  await page.keyboard.press('Shift');
  await expect(night).toBeHidden();
});

test('the ••• menu draws over the waterfall on a desktop window', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 760 });
  await page.goto('./');
  await page.getByRole('button', { name: 'More' }).click();
  const items = page.getByRole('menu').getByRole('menuitem');
  await expect(items.first()).toBeVisible();
  const n = await items.count();
  for (let i = 0; i < n; i++) {
    const item = items.nth(i);
    const box = (await item.boundingBox())!;
    const onTop = await page.evaluate(([x, y]) => {
      const el = document.elementFromPoint(x, y);
      return el?.closest('[role="menuitem"]')?.textContent?.trim() ?? el?.className ?? null;
    }, [box.x + box.width / 2, box.y + box.height / 2]);
    expect(onTop, `item ${i}`).toBe((await item.textContent())?.trim());
  }
});
