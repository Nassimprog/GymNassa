// Smoke test: use the app local-only first, then connect a sync server later
// through Config. Everything already on the device must be uploaded, by the
// app's real sync code, to a CouchDB stand-in (the fake host's 'pouch' mode,
// backed by a real in-browser PouchDB). settings:device must never go up.
import { assert, credentials, freshPage, openApp, saveCredentials, setServerMode } from './_shared.mjs';

export default async function run(browser) {
  const page = await freshPage(browser);
  await openApp(page);

  // A while of local-only use.
  await page.evaluate(async () => {
    const { saveMeal, createSupplement } = await import('/src/lib/db/queries.ts');
    await saveMeal({
      date: '2026-11-02', time: '08:00', label: 'Breakfast', name: 'Offline oats', kind: 'food', volumeMl: null,
      calories: 350, protein: 12, carbs: 60, fat: 6, fibre: null, sugar: null, sodium: null, saturatedFat: null, notes: '',
    });
    await createSupplement({
      name: 'Offline creatine', amount: 5, unit: 'g', calories: 0, protein: null, carbs: null, fat: null,
      fibre: null, sugar: null, sodium: null, saturatedFat: null, extras: {},
    });
  });

  await setServerMode(page, 'pouch');
  await saveCredentials(page);

  // Wait for the upload to land on the "server".
  const remote = await page.waitForFunction(
    async () => {
      const { PouchDB } = await import('/tests/smoke/fixtures/rawPouch.ts');
      const db = new PouchDB('smoke-remote');
      const all = await db.allDocs({ include_docs: true });
      const docs = all.rows.map((r) => r.doc);
      const meal = docs.find((d) => d.type === 'meal' && d.name === 'Offline oats');
      const supp = docs.find((d) => d.type === 'supplement' && d.name === 'Offline creatine');
      if (!meal || !supp) return false;
      return { count: docs.length, ids: docs.map((d) => d._id), meal, supp };
    },
    { timeout: 20000, polling: 500 },
  ).then((h) => h.jsonValue());

  assert(remote.meal.calories === 350, 'the meal arrived with the wrong figures');
  assert(remote.ids.includes('settings:profile'), 'the profile should sync too');
  assert(remote.ids.some((id) => id.startsWith('exercise:')), 'the exercise library should sync too');
  assert(!remote.ids.includes('settings:device'), 'settings:device must never be uploaded');

  const status = await page.waitForFunction(
    async () => {
      const { syncManager } = await import('/src/lib/sync.svelte.ts');
      return syncManager.status === 'synced' || syncManager.status === 'syncing' ? syncManager.status : false;
    },
    { timeout: 10000 },
  ).then((h) => h.jsonValue());
  assert(status, 'sync should be running');

  // Every request carried the app's Basic auth, never a cookie.
  const requests = await page.evaluate(() => window.__smokeRequests);
  const expected = `Basic ${Buffer.from(`${credentials.username}:${credentials.password}`).toString('base64')}`;
  assert(requests.length > 3 && requests.every((r) => r.auth === expected && r.credentials === 'omit'), 'a sync request went without the stored Basic auth');

  await page.close();
}
