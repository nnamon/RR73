// Playwright's test, with one check on every test: an error that no code in the page caught fails
// it. An effect that Svelte stops for restarting itself shows only as such an error.
import { expect, test as base } from '@playwright/test';

export * from '@playwright/test';

/** Errors that come from the browser or from the way the tests run, and say nothing about the app. */
const NOT_THE_APP = [
  // With service workers blocked (playwright.config.ts), registering one gives the app nothing to read.
  /waiting'/,
  // WebKit: a size that changed while sizes were being reported is reported a frame later.
  /ResizeObserver loop/,
  // WebKit: a request cut off because the test went on to another page.
  /due to access control checks/,
];

export const test = base.extend<{ uncaught: void }>({
  uncaught: [
    async ({ context }, use) => {
      const errors: string[] = [];
      context.on('weberror', (e) => {
        const { message } = e.error();
        if (!NOT_THE_APP.some((m) => m.test(message))) errors.push(message);
      });
      await use();
      expect(errors, 'errors nothing in the page caught').toEqual([]);
    },
    { auto: true },
  ],
});
