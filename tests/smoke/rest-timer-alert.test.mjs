// Smoke test: when the rest timer ends, the "Rest over" alert stays on screen
// with a Dismiss button, and the phone keeps buzzing until it's dismissed.
// (Before, it flashed for a second and buzzed once.) The notification for a
// hidden app goes through the service worker and needs a real phone, so it
// isn't covered here.
import { assert, freshPage, openApp } from './_shared.mjs';

export default async function run(browser) {
  const page = await freshPage(browser);
  await openApp(page);

  await page.evaluate(async () => {
    window.__buzzes = [];
    navigator.vibrate = (pattern) => {
      window.__buzzes.push(pattern);
      return true;
    };
    const { restTimer } = await import('/src/lib/restTimer.svelte.ts');
    restTimer.start(1);
  });

  await page.waitForSelector('.alert', { timeout: 5000 });
  const first = await page.evaluate(() => window.__buzzes.length);
  assert(first >= 1, 'the phone should buzz when the rest ends');

  // Still there, and still buzzing, a few seconds later.
  await new Promise((r) => setTimeout(r, 3400));
  assert(await page.$('.alert'), 'the alert must stay until dismissed');
  const later = await page.evaluate(() => window.__buzzes.length);
  assert(later > first, `the buzz should repeat (had ${first}, now ${later})`);

  await page.click('.alert .dismiss-btn');
  await page.waitForFunction(() => !document.querySelector('.alert'), { timeout: 3000 });
  const stopped = await page.evaluate(() => window.__buzzes.at(-1));
  assert(stopped === 0, `dismissing should cancel the vibration (last call: ${JSON.stringify(stopped)})`);

  const atDismiss = await page.evaluate(() => window.__buzzes.length);
  await new Promise((r) => setTimeout(r, 3400));
  const after = await page.evaluate(() => window.__buzzes.length);
  assert(after === atDismiss, 'no buzzing after dismissal');

  await page.close();
}
