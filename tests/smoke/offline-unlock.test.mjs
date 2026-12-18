// Smoke test: the optional app lock. With "Require unlock when opening" on, a
// reopened app must ask for the password and check it with zero network.
import { assert, clearAndType, credentials, freshPage, saveCredentials } from './_shared.mjs';

export default async function run(browser) {
  const page = await freshPage(browser);
  await saveCredentials(page);

  await page.click('.unlock-toggle input');
  // Turning it on derives the unlock key, then shows "Lock now".
  await page.waitForSelector('.logout-btn', { timeout: 8000 });

  await page.reload({ waitUntil: 'networkidle0' });
  await page.waitForSelector('.login-screen', { timeout: 8000 });
  await page.setOfflineMode(true);

  await clearAndType(page, 'input[autocomplete="current-password"]', 'definitely-the-wrong-password');
  await page.click('.login-btn');
  await page.waitForSelector('.error', { timeout: 8000 });
  const error = await page.$eval('.error', (el) => el.textContent);
  assert(/incorrect/i.test(error), `expected an "incorrect password" error, got: "${error}"`);
  assert((await page.$('.login-screen')) != null, 'a wrong password unlocked the app');

  const requestsWhileLocked = await page.evaluate(() => window.__smokeRequests.length);
  assert(requestsWhileLocked === 0, `sync ran while the app was locked (${requestsWhileLocked} requests)`);

  await clearAndType(page, 'input[autocomplete="current-password"]', credentials.password);
  await page.click('.login-btn');
  await page.waitForFunction(() => document.querySelector('.login-screen') == null, { timeout: 8000 });

  await page.close();
}
