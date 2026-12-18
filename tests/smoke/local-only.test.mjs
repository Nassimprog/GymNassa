// Smoke test: local-only mode, i.e. no sync server at all. The app opens
// straight onto Home without asking for one, says "Local only", logs data
// with no errors, and Config shows the warning, a "Connect a sync server"
// button (prefilled from the host's /gymnassa-server.json when it offers one)
// and a backup reminder after 30 days without an export, also on Home.
import { assert, freshPage, openApp } from './_shared.mjs';

const goTo = (page, path) =>
  page.evaluate(async (p) => {
    const { router } = await import('/src/lib/router.svelte.ts');
    router.navigate(p);
  }, path);

export default async function run(browser) {
  const page = await freshPage(browser);
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => {
    if (m.type() === 'error') errors.push(m.text());
  });
  await openApp(page);

  // No server setup on first launch: Home, and the status says local only.
  const status = await page.evaluate(async () => {
    const { syncManager } = await import('/src/lib/sync.svelte.ts');
    const { getDeviceSettings } = await import('/src/lib/db/queries.ts');
    const device = await getDeviceSettings();
    return { label: syncManager.label, url: device.couchDbUrl, installedAt: device.installedAt };
  });
  assert(status.label === 'Local only', `expected "Local only", got "${status.label}"`);
  assert(status.url === '' && status.installedAt, 'a fresh install should have no server and an install date');

  // Fully usable: log a meal with no server.
  await page.evaluate(async () => {
    const { saveMeal } = await import('/src/lib/db/queries.ts');
    const { todayStr } = await import('/src/lib/format.ts');
    await saveMeal({
      date: todayStr(), time: '12:00', label: 'Lunch', name: 'Local soup', kind: 'food', volumeMl: null,
      calories: 300, protein: 10, carbs: null, fat: null, fibre: null, sugar: null, sodium: null, saturatedFat: null, notes: '',
    });
  });
  assert((await page.$('.backup-reminder')) === null, 'no backup reminder on day one');

  // Config: the warning and the connect button, not the bare form.
  await goTo(page, '/config');
  await page.waitForSelector('.local-only', { timeout: 8000 });
  const note = await page.$eval('.local-only', (e) => e.textContent);
  assert(note.includes('Data lives only on this device; export regularly'), `local-only note: ${note}`);
  assert((await page.$('input[name="sync-url"]')) === null, 'the server form should wait for "Connect a sync server"');
  assert((await page.$('.export-reminder')) === null, 'no export reminder on day one');

  // The host offers a sync path (as the Docker image does): the form is prefilled with it.
  await page.evaluate(() => {
    const inner = window.fetch;
    window.fetch = (input, opts) => {
      const url = typeof input === 'string' ? input : input.url;
      if (url === '/gymnassa-server.json') return Promise.resolve(new Response('{"syncPath":"/couchdb/gymnassa"}'));
      return inner(input, opts);
    };
  });
  await page.click('.connect-sync-btn');
  await page.waitForSelector('input[name="sync-url"]');
  const origin = await page.evaluate(() => location.origin);
  await page.waitForFunction((o) => document.querySelector('input[name="sync-url"]').value === `${o}/couchdb/gymnassa`, { timeout: 5000 }, origin);
  // Cancel goes back to the local-only view, with nothing saved.
  await page.click('.card .cancel-btn');
  await page.waitForSelector('.connect-sync-btn');

  // 31 days on with no export: reminders in Config and on Home.
  await page.evaluate(async () => {
    const { db } = await import('/src/lib/db/index.ts');
    const device = await db.get('settings:device');
    device.installedAt = new Date(Date.now() - 31 * 24 * 60 * 60 * 1000).toISOString();
    await db.put(device);
  });
  await goTo(page, '/');
  await page.waitForSelector('.backup-reminder', { timeout: 5000 });
  await goTo(page, '/config');
  await page.waitForSelector('.export-reminder', { timeout: 5000 });
  assert((await page.$eval('.export-reminder', (e) => e.textContent)).includes("haven't exported"), 'the reminder should say there was no export yet');

  // Exporting clears it and records the time.
  await page.evaluate(() => [...document.querySelectorAll('button')].find((b) => b.textContent.trim() === 'Export JSON').click());
  await page.waitForFunction(() => document.querySelector('.export-reminder') === null, { timeout: 5000 });
  const lastExportAt = await page.evaluate(async () => (await (await import('/src/lib/db/queries.ts')).getDeviceSettings()).lastExportAt);
  assert(lastExportAt && Date.now() - Date.parse(lastExportAt) < 60_000, 'the export time was not recorded');

  // A synced device gets no reminder, whatever the date.
  const synced = await page.evaluate(async () => {
    const { exportReminderDue } = await import('/src/lib/localOnly.ts');
    return exportReminderDue({ couchDbUrl: 'https://sync.smoke.invalid/gymnassa', installedAt: '2000-01-01T00:00:00.000Z' });
  });
  assert(synced === false, 'a device with a sync server should not get the export reminder');

  const real = errors.filter((e) => !e.includes('gymnassa-server.json') && !e.includes('Failed to load resource'));
  assert(real.length === 0, `errors while local-only: ${real.join(' | ')}`);
  await page.close();
}
