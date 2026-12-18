// Smoke test: the settings split. A database from before it has a single
// `settings:app` doc; on the next start seed.ts must split it into the synced
// `settings:profile` and the never-synced `settings:device`, keep every value,
// and delete the old doc.
import { assert, freshPage, openApp } from './_shared.mjs';

export default async function run(browser) {
  const page = await freshPage(browser);
  await openApp(page);

  // Turn this install into a pre-split one: only settings:app.
  await page.evaluate(async () => {
    const { db } = await import('/src/lib/db/index.ts');
    for (const id of ['settings:profile', 'settings:device']) await db.remove(await db.get(id));
    await db.put({
      _id: 'settings:app',
      type: 'settings',
      heightCm: 181,
      goal: 'strength',
      weightUnit: 'lbs',
      heightUnit: 'ftin',
      ollamaUrl: 'https://llm.smoke.invalid',
      ollamaModel: 'old-model',
      couchDbUrl: 'https://sync.smoke.invalid/gymnassa',
      couchDbUsername: 'legacy-user',
      gymCode: '4321',
      theme: 'light',
      restTimerSeconds: 120,
      markers: [{ id: 'm1', kind: 'event', date: '2026-01-05', label: 'Cut started' }],
      createdAt: '2025-06-01T00:00:00.000Z',
      updatedAt: '2025-06-01T00:00:00.000Z',
    });
  });

  await page.reload({ waitUntil: 'networkidle0' });
  await openApp(page);

  const after = await page.evaluate(async () => {
    const { db } = await import('/src/lib/db/index.ts');
    const get = (id) => db.get(id).then((d) => d, () => null);
    return { legacy: await get('settings:app'), profile: await get('settings:profile'), device: await get('settings:device') };
  });

  assert(after.legacy === null, 'settings:app should be gone after the split');
  const p = after.profile;
  assert(p, 'no settings:profile after the split');
  assert(p.heightCm === 181 && p.goal === 'strength' && p.weightUnit === 'lbs' && p.heightUnit === 'ftin', 'profile lost body settings');
  assert(p.gymCode === '4321' && p.restTimerSeconds === 120, 'profile lost the gym code or rest timer');
  assert(p.markers.length === 1 && p.markers[0].label === 'Cut started', 'profile lost the progress markers');
  assert(p.profilePrompt === '' && p.activityLevel === 'moderate' && p.circumferenceUnit === 'cm', 'profile fields added since were not filled in');

  const d = after.device;
  assert(d, 'no settings:device after the split');
  assert(d.couchDbUrl === 'https://sync.smoke.invalid/gymnassa' && d.couchDbUsername === 'legacy-user', 'device lost the sync server');
  assert(d.theme === 'light', 'device lost the theme');
  assert(d.llmBaseUrl === 'https://llm.smoke.invalid' && d.llmModel === 'old-model' && d.ptEnabled === true, 'the PT settings were not carried over to the device');
  assert(d.installedAt, 'device should get an install date');

  // Starting again changes nothing.
  await page.reload({ waitUntil: 'networkidle0' });
  await openApp(page);
  const again = await page.evaluate(async () => {
    const { db } = await import('/src/lib/db/index.ts');
    return { profile: await db.get('settings:profile'), legacy: await db.get('settings:app').then(() => true, () => false) };
  });
  assert(!again.legacy && again.profile._rev === p._rev, 'a second start should leave the split settings alone');

  await page.close();
}
