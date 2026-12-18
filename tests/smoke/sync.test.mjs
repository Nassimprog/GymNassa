// Smoke test: real two-way PouchDB replication, exercising the exact
// filter the app ships (sync.svelte.ts's isSyncableDoc), against a second
// *real* local PouchDB standing in for "the remote" — no CouchDB server,
// no mocked HTTP, so this is testing actual replication behaviour rather
// than a hand-written stub of it. Specifically guards against the
// regression class this app already hit once: a stale settings:device doc
// on the "remote" leaking back onto a fresh local install (see docs/build-diary.md's
// Phase-9-follow-up nutrition/Ollama-settings history).
import { assert, freshPage } from './_shared.mjs';

export default async function run(browser) {
  const page = await freshPage(browser);
  // No credentials needed — this exercises PouchDB directly, below the sync manager.
  await page.waitForFunction(() => document.querySelector('.title') != null, { timeout: 8000 });

  const result = await page.evaluate(async () => {
    const { PouchDB } = await import('/tests/smoke/fixtures/rawPouch.ts');
    const { db } = await import('/src/lib/db/index.ts');
    const { isSyncableDoc } = await import('/src/lib/sync.svelte.ts');

    const fakeRemote = new PouchDB('smoketest-fake-remote');
    try {
      // The exact scenario that bit this app once: the "remote" already has
      // its own settings:device-shaped doc sitting on it (e.g. left over
      // from before the exclusion filter existed). It must never overwrite
      // the local one.
      await fakeRemote.put({
        _id: 'settings:device',
        type: 'settings',
        couchDbUrl: 'https://should-never-land-locally.invalid',
        couchDbUsername: 'wrong-user',
        theme: 'light',
        createdAt: '2000-01-01T00:00:00.000Z',
        updatedAt: '2000-01-01T00:00:00.000Z',
      });
      // And the remote has a genuine syncable doc the local side doesn't
      // have yet, to prove the pull direction actually moves data, not
      // just push.
      await fakeRemote.put({ _id: 'muscle:smoketest-pull-check', type: 'muscle', name: 'Smoke Test Muscle' });

      const localDeviceBefore = await db.get('settings:device');

      await db.sync(fakeRemote, { filter: isSyncableDoc });

      const localDeviceAfter = await db.get('settings:device');
      const pulledDoc = await db.get('muscle:smoketest-pull-check').catch(() => null);
      const remoteHasExercises = await fakeRemote.allDocs({ startkey: 'exercise:', endkey: 'exercise:￿' });
      const remoteDeviceDoc = await fakeRemote.get('settings:device').catch((err) => (err.status === 404 ? null : Promise.reject(err)));

      return {
        localCouchDbUrlBefore: localDeviceBefore.couchDbUrl,
        localCouchDbUrlAfter: localDeviceAfter.couchDbUrl,
        pulledDocName: pulledDoc?.name ?? null,
        remoteExerciseCount: remoteHasExercises.rows.length,
        // Expect the ORIGINAL (bad) value to still be sitting on the fake
        // remote — proving the push side never tried to overwrite it with
        // the local one either, since the filter excludes it both ways.
        remoteDeviceCouchDbUrl: remoteDeviceDoc?.couchDbUrl ?? null,
      };
    } finally {
      await fakeRemote.destroy();
    }
  });

  assert(
    result.localCouchDbUrlAfter === result.localCouchDbUrlBefore,
    `settings:device was overwritten by sync — before="${result.localCouchDbUrlBefore}" after="${result.localCouchDbUrlAfter}"`,
  );
  assert(
    result.localCouchDbUrlAfter !== 'https://should-never-land-locally.invalid',
    'the fake remote\'s settings:device doc leaked into the local database',
  );
  assert(result.pulledDocName === 'Smoke Test Muscle', `pull direction didn't work — got ${result.pulledDocName}`);
  assert(result.remoteExerciseCount > 0, 'push direction didn\'t work — no exercise docs landed on the "remote"');
  assert(
    result.remoteDeviceCouchDbUrl === 'https://should-never-land-locally.invalid',
    'the real local settings:device doc was pushed onto the "remote", overwriting its own',
  );

  await page.close();
}
