// Rig control with the Yaesu FT-991A and FT-891 end to end in Chromium (docs/design/cat.md, Yaesu
// FT-991A and FT-891), with navigator.serial replaced by a fake radio with an Enhanced and a Standard
// COM port (fake-yaesu.ts): choosing the radio, connecting with RTS high, the dial and the radio
// settings read and read again, a band change setting VFO-A, DATA-USB and the filter, the wrong port,
// the wrong model, the wrong baud rate, an FT-891's sideband, opening again after a reload, and Test
// keying.
import { expect, test, type Page } from '@playwright/test';
import { rigOn } from './fake-ic705';
import { connectYaesu, installFakeYaesu, yaesuLog, yaesuPtt } from './fake-yaesu';

const setting = (page: Page, title: string) => page.getByRole('listitem').filter({ hasText: title });
const advice = (page: Page, text: string) => page.getByTestId('rig-advice').filter({ hasText: text });

test('connects an FT-991A, reads its dial and settings, and a band change sets VFO-A, DATA-USB and the 3000 Hz filter', async ({ page }) => {
  await installFakeYaesu(page, { hz: 14_076_000 });
  await page.goto('./#/settings/rig');
  await rigOn(page);
  await page.getByRole('radio', { name: 'Yaesu FT-991A' }).click();
  await expect(page.getByRole('combobox', { name: 'Baud rate' })).toHaveValue('4800');
  await expect(page.getByTestId('rig-baud')).toHaveText('Baud rate must match the FT-991A’s menu 031 CAT RATE, which is 4800 by default.');
  await expect(page.getByRole('switch', { name: /^Keep Tx audio centred/ })).toHaveCount(0);
  await expect(page.getByTestId('rig-help')).toHaveText('Plug in the FT-991A by USB, tap Connect radio, then choose its Enhanced COM port.');
  await expect(page.getByTestId('rig-other-port')).toHaveText(
    'With menu 071 DATA PTT SELECT or 108 SSB PTT SELECT at RTS, the FT-991A transmits for about 2 s if you choose the cable’s other port. Set both to DAKY before you connect.',
  );
  await page.getByRole('button', { name: 'Connect radio' }).click();
  await expect(page.getByTestId('rig-status')).toHaveText('Connected');
  await expect(page.getByTestId('rig-other-port')).toHaveCount(0);
  await expect(page.getByTestId('rig-dial')).toHaveText('14.076 MHz USB');
  expect(await page.evaluate(() => window.__yaesu.open)).toEqual({ port: 'enhanced', dtr: false, rts: true, baud: 4800, stopBits: 2 });
  expect((await yaesuLog(page))[0].text).toBe('ID;');
  expect(await yaesuPtt(page)).toEqual([]);
  // As delivered: transmit audio from the RTTY/DATA jack, no time-out.
  await expect(setting(page, 'Model')).toContainText('FT-991A');
  await expect(setting(page, 'DATA PORT SELECT')).toContainText('DATA');
  await expect(setting(page, 'DATA IN SELECT')).toContainText('REAR');
  await expect(setting(page, 'TX TOT')).toContainText('OFF');
  await expect(setting(page, 'Filter')).toContainText('2400 Hz');
  await expect(advice(page, 'RTTY/DATA jack')).toHaveText('The FT-991A takes transmit audio from its RTTY/DATA jack. For audio over the USB cable, set menu 072 DATA PORT SELECT to USB.');
  await expect(setting(page, 'DATA MODE')).toContainText('PSK');
  await expect(advice(page, 'DATA MODE')).toHaveText('Set menu 062 DATA MODE to OTHERS, and 064 OTHER DISP and 065 OTHER SHIFT to 1500 Hz, so that the receive filter covers the 200 to 2800 Hz FT8 and FT4 use.');
  await expect(page.getByTestId('rig-mode')).toHaveText('The FT-991A is in USB, and a transmission would go out in that mode. Choose a band to set DATA-USB.');
  // The operator turns the clarifier on at −150 Hz.
  await page.evaluate(() => Object.assign(window.__yaesu, { rxClar: true, clarHz: -150 }));
  await expect(setting(page, 'Clarifier')).toContainText('RX, −150 Hz', { timeout: 7000 });
  await expect(advice(page, 'clarifier')).toHaveText('The clarifier is on: the FT-991A receives 150 Hz below the dial it transmits on, so replies land 150 Hz from the station they answer. Press CLAR to turn it off.');
  await page.evaluate(() => Object.assign(window.__yaesu, { rxClar: false, clarHz: 0 }));
  // The operator sets the menu item: its row follows, and the advice goes.
  await page.evaluate(() => (window.__yaesu.menu['072'] = '1'));
  await expect(setting(page, 'DATA PORT SELECT')).toContainText('USB', { timeout: 7000 });
  await expect(advice(page, 'RTTY/DATA jack')).toHaveCount(0);

  await page.evaluate(() => (location.hash = '#/'));
  const band = page.getByRole('button', { name: /^Change band/ });
  await expect(band).toContainText('14.076');
  await band.click();
  await expect(page.getByTestId('radio-line')).toHaveText('The FT-991A is on 14.076 MHz USB. Choose the band to set DATA-USB.');
  const before = (await yaesuLog(page)).length;
  await page.getByRole('dialog', { name: 'Change band' }).getByText('40m', { exact: true }).click();
  await expect.poll(() => page.evaluate(() => [window.__yaesu.hz, window.__yaesu.mode, window.__yaesu.width])).toEqual([7_074_000, 'C', 17]);
  const sets = (await yaesuLog(page)).slice(before).map((w) => w.text).filter((t) => /^(FA\d|MD0.;|NA0\d|SH0\d)/.test(t));
  expect(sets).toEqual(['FA007074000;', 'MD0C;', 'FA007074000;', 'NA00;', 'SH017;']);
  await expect(band).toContainText('7.074');
  await band.click();
  await expect(page.getByTestId('radio-line')).toHaveText('The FT-991A is on 7.074 MHz DATA-USB.');
  await page.keyboard.press('Escape');
  // On an iPhone SE's width the row keeps the dial and the mode on one line.
  await page.setViewportSize({ width: 375, height: 667 });
  await page.evaluate(() => {
    window.__yaesu.hz = 14_074_000;
    location.hash = '#/settings/rig';
  });
  const dial = page.getByTestId('rig-dial');
  await expect(dial).toHaveText('14.074 MHz DATA-USB');
  expect(await dial.evaluate((el) => el.getBoundingClientRect().height / parseFloat(getComputedStyle(el).lineHeight))).toBeLessThan(1.5);
  await page.evaluate(() => (location.hash = '#/'));

  // The operator turns the radio's dial into 15m: RR73 follows by polling within about 1 s.
  await page.evaluate(() => (window.__yaesu.hz = 21_076_000));
  await expect(band).toContainText('15m', { timeout: 2000 });

  // The port allowed before opens again by itself when the app opens.
  await page.reload();
  await page.evaluate(() => (location.hash = '#/settings/rig'));
  await rigOn(page);
  await expect(page.getByTestId('rig-status')).toHaveText('Connected');
  expect((await page.evaluate(() => window.__yaesu.open))?.rts).toBe(true);
  expect(await yaesuPtt(page)).toEqual([]);
});

test('the Standard COM port gets no more than ID; and closes, and Connect radio then takes the Enhanced one', async ({ page }) => {
  await installFakeYaesu(page);
  await page.goto('./');
  await page.evaluate(() => (window.__yaesu.choose = 'standard'));
  await connectYaesu(page, 'Yaesu FT-991A', 'Not connected');
  await expect(page.getByTestId('rig-help')).toHaveText(
    'No reply from the FT-991A. Check that it is on and that Baud rate matches its menu 031 CAT RATE, then tap Reconnect radio. If there is still no reply, tap Connect radio and choose the cable’s other port. On Windows the right one is Enhanced COM port.',
  );
  expect((await yaesuLog(page)).map((w) => `${w.port} ${w.text}`)).toEqual(['standard ID;', 'standard ID;', 'standard ID;']);
  expect(await page.evaluate(() => window.__yaesu.open)).toBeNull();
  await page.evaluate(() => (window.__yaesu.choose = 'enhanced'));
  await page.getByRole('button', { name: /^Connect radio/ }).click();
  await expect(page.getByTestId('rig-status')).toHaveText('Connected');
  // The browser forgot the other port, so the right one opens by itself from now on.
  expect(await page.evaluate(() => window.__yaesu.granted)).toEqual(['enhanced']);
});

test('an FT-891 with the FT-991A chosen gets no more than ID;, says which radio it is, and connects once chosen', async ({ page }) => {
  await installFakeYaesu(page, { model: 'ft891' });
  await page.goto('./');
  await connectYaesu(page, 'Yaesu FT-991A', 'Not connected');
  await expect(page.getByTestId('rig-help')).toHaveText('This radio is an FT-891. Choose it above, then tap Connect radio.');
  expect((await yaesuLog(page)).map((w) => w.text)).toEqual(['ID;']);
  expect(await page.evaluate(() => window.__yaesu.open)).toBeNull();
  await connectYaesu(page, 'Yaesu FT-891');
  await expect(setting(page, 'Model')).toContainText('FT-891');
});

test('an FT-891 at another baud rate says so, connects at the right one, and shows what DATA mode needs', async ({ page }) => {
  await installFakeYaesu(page, { model: 'ft891', catRate: 38400 });
  await page.goto('./');
  await connectYaesu(page, 'Yaesu FT-891', 'Not connected');
  await expect(page.getByTestId('rig-help')).toHaveText('Data arrives with no answer from the FT-891. Set Baud rate to match its menu 05-06 CAT RATE, then tap Reconnect radio.');
  await page.getByRole('combobox', { name: 'Baud rate' }).selectOption('38400');
  await page.getByRole('button', { name: 'Reconnect radio' }).click();
  await expect(page.getByTestId('rig-status')).toHaveText('Connected');
  await expect(setting(page, 'DATA BFO')).toContainText('LSB');
  await expect(advice(page, 'DATA BFO')).toHaveText('DATA mode is on the lower sideband, and FT8 uses the upper one. Set menu 08-12 DATA BFO to USB.');
  await expect(advice(page, 'DATA BFO')).toHaveClass(/err/);
  await expect(setting(page, 'DATA PORT SELECT')).toHaveCount(0);
  await page.evaluate(() => (location.hash = '#/'));
  await page.getByRole('button', { name: /^Change band/ }).click();
  await page.getByRole('dialog', { name: 'Change band' }).getByText('40m', { exact: true }).click();
  await expect.poll(() => page.evaluate(() => [window.__yaesu.hz, window.__yaesu.mode, window.__yaesu.width, window.__yaesu.widthOn])).toEqual([7_074_000, 'C', 17, true]);
  // DATA is on the lower sideband until the menu item changes: no band change does that.
  await page.getByRole('button', { name: /^Change band/ }).click();
  const line = page.getByTestId('radio-line');
  await expect(line).toHaveText('The FT-891 is on 7.074 MHz DATA-LSB. Set its menu 08-12 DATA BFO to USB.');
  await page.evaluate(() => (window.__yaesu.menu['0812'] = '0'));
  await expect(line).toHaveText('The FT-891 is on 7.074 MHz DATA-USB.', { timeout: 7000 });
});

test('Test keying keys an FT-891 with TX1 for 1 s and releases it with TX0, with Key the radio with CAT off', async ({ page }) => {
  await installFakeYaesu(page, { model: 'ft891' });
  await page.goto('./');
  // DATA, as the band sheet sets it, on the upper sideband.
  await page.evaluate(() => {
    window.__yaesu.mode = 'C';
    window.__yaesu.menu['0812'] = '0';
  });
  await connectYaesu(page, 'Yaesu FT-891');
  await expect(page.getByRole('switch', { name: /^Key the radio with CAT/ })).not.toBeChecked();
  await page.getByRole('button', { name: 'Test keying' }).click();
  await expect(page.getByTestId('rig-test')).toHaveText(/^Keyed and released at \d\d:\d\d:\d\d UTC\.$/, { timeout: 5000 });
  const p = await yaesuPtt(page);
  expect(p.map((w) => w.text)).toEqual(['TX1;', 'TX0;']);
  expect(p[1].at - p[0].at).toBeGreaterThanOrEqual(950);
  expect(p[1].at - p[0].at).toBeLessThan(1500);
  expect(await page.evaluate(() => window.__yaesu.tx)).toBe(false);
});
