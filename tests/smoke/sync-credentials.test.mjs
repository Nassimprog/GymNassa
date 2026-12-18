// Smoke test: sync with stored credentials. The password goes out as HTTP
// Basic auth and nowhere else: not back onto the screen, not into an export,
// and never to the old _session endpoint. A failure says why and is retried.
import { assert, credentials, freshPage, openApp, saveCredentials, setServerMode } from './_shared.mjs';

const chipText = (page) => page.$eval('.sync-chip', (el) => el.textContent.trim());

async function waitForChip(page, text) {
  await page.waitForFunction((t) => document.querySelector('.sync-chip')?.textContent.trim() === t, { timeout: 15000 }, text).catch(async () => {
    throw new Error(`expected the sync chip to say "${text}", got "${await chipText(page).catch(() => 'no chip')}"`);
  });
}

export default async function run(browser) {
  const page = await freshPage(browser);
  await openApp(page);
  assert((await page.$('.login-screen')) == null, 'the app asked for a login although the lock is off by default');

  await saveCredentials(page);
  await page.waitForFunction(() => window.__smokeRequests.length > 1, { timeout: 8000 });

  const seen = await page.evaluate(async (password) => {
    const { buildExportBundle, importJson } = await import('/src/lib/exportImport.ts');
    const { getDeviceSettings } = await import('/src/lib/db/queries.ts');
    const exported = JSON.stringify(await buildExportBundle());
    // Importing a file must not replace this device's server or password.
    await importJson(JSON.stringify({ version: 1, docs: [{ _id: 'settings:device', type: 'settings', couchDbUrl: 'https://elsewhere.invalid/db' }] }));
    const device = await getDeviceSettings();
    return {
      requests: window.__smokeRequests,
      onScreen: document.body.innerText.includes(password) || [...document.querySelectorAll('input')].some((i) => i.value === password),
      inExport: exported.includes(password),
      urlAfterImport: device.couchDbUrl,
      passwordAfterImport: device.couchDbPassword === password,
    };
  }, credentials.password);

  const expected = 'Basic ' + Buffer.from(`${credentials.username}:${credentials.password}`).toString('base64');
  assert(seen.requests.every((r) => r.auth === expected), 'a sync request went out without the Basic auth header');
  assert(seen.requests.every((r) => r.credentials === 'omit'), 'a sync request would have sent cookies');
  assert(!seen.requests.some((r) => r.url.includes('/_session')), 'something still calls /_session');
  assert(!seen.onScreen, 'the saved password is still on screen');
  assert(!seen.inExport, 'the password is in the JSON export');
  assert(seen.urlAfterImport === credentials.syncUrl && seen.passwordAfterImport, 'an import changed the connection settings');

  await setServerMode(page, 'unauthorized');
  await page.click('.card .cancel-btn'); // Test connection
  await page.evaluate(async () => (await import('/src/lib/sync.svelte.ts')).syncManager.restart());
  await waitForChip(page, 'Wrong password');

  await setServerMode(page, 'offline');
  await page.evaluate(async () => (await import('/src/lib/sync.svelte.ts')).syncManager.restart());
  await waitForChip(page, "Network can't be reached");

  // No restart this time: the backoff retry has to notice the server is back.
  await setServerMode(page, 'ok');
  await page.waitForFunction(() => document.querySelector('.sync-chip') == null, { timeout: 20000 });

  await page.close();
}
