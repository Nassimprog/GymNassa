// Smoke test: last-write-wins conflict resolution (conflicts.ts). A local
// PouchDB stands in for CouchDB, as in sync.test.mjs, so this is real
// replication and real conflicts. "Device A" is the app's own database,
// where the app's own watcher has to do the resolving.
import { assert, freshPage } from './_shared.mjs';

export default async function run(browser) {
  const page = await freshPage(browser);
  await page.waitForFunction(() => document.querySelector('.title') != null, { timeout: 8000 });

  const result = await page.evaluate(async () => {
    const { PouchDB } = await import('/tests/smoke/fixtures/rawPouch.ts');
    const { db } = await import('/src/lib/db/index.ts');
    const { isSyncableDoc } = await import('/src/lib/sync.svelte.ts');
    const { resolveAllConflicts, EPOCH } = await import('/src/lib/conflicts.ts');

    const remote = new PouchDB('smoketest-conflict-remote');
    const deviceB = new PouchDB('smoketest-conflict-device-b');
    const options = { filter: isSyncableDoc };

    const conflictsIn = async (database) =>
      (await database.allDocs({ include_docs: true, conflicts: true })).rows.filter((r) => r.doc._conflicts).map((r) => r.id);
    const waitUntilClean = async (database) => {
      for (let i = 0; i < 50; i += 1) {
        if ((await conflictsIn(database)).length === 0) return;
        await new Promise((resolve) => setTimeout(resolve, 100));
      }
    };
    const edit = async (database, id, patch) => database.put({ ...(await database.get(id)), ...patch });

    try {
      // (b) first, while this is still a brand-new device: the server holds a
      // profile the user edited long ago, and this device only has defaults.
      const seeded = await db.get('settings:profile');
      const seededTimes = [
        seeded.updatedAt,
        (await db.get('notes:pt-reference')).updatedAt,
        (await db.get('muscle:quads-vastus-lateralis')).updatedAt,
        (await db.get('exercise:jump-rope')).updatedAt,
      ];
      const { _rev, ...fields } = seeded;
      // createdAt differs from updatedAt, as it would for a profile that was really edited (conflicts.ts treats an
      // unmodified first revision as a default).
      await remote.put({ ...fields, heightCm: 181, createdAt: '2019-01-01T00:00:00.000Z', updatedAt: '2020-01-01T00:00:00.000Z' });

      // A default seeded before EPOCH existed: newer timestamp, never edited.
      const exercise = await db.get('exercise:barbell-bench-press').catch(() => db.get('exercise:jump-rope'));
      const { _rev: exerciseRev, ...exerciseFields } = exercise;
      await remote.put({ ...exerciseFields, notes: 'stale default', createdAt: '2030-01-01T00:00:00.000Z', updatedAt: '2030-01-01T00:00:00.000Z' });
      await edit(db, exercise._id, { notes: 'my notes', updatedAt: '2021-01-01T00:00:00.000Z' });

      await db.sync(remote, options);
      await waitUntilClean(db);
      await db.sync(remote, options);

      const seedCheck = {
        localHeight: (await db.get('settings:profile')).heightCm,
        remoteHeight: (await remote.get('settings:profile')).heightCm,
        localNotes: (await db.get(exercise._id)).notes,
        remoteNotes: (await remote.get(exercise._id)).notes,
      };

      // (a) One doc, edited on both devices while apart. The older edit is
      // given the longer history, which is what CouchDB would pick by itself,
      // and each device takes a turn at being the newer one.
      const cases = [
        { id: 'template:a-newer', newer: db, older: deviceB },
        { id: 'template:b-newer', newer: deviceB, older: db },
      ];
      for (const c of cases) {
        await db.put({ _id: c.id, type: 'template', name: 'base', exerciseIds: [], createdAt: '2026-01-01T00:00:00.000Z', updatedAt: '2026-01-01T00:00:00.000Z' });
      }
      await db.sync(remote, options);
      await deviceB.sync(remote, options);
      for (const c of cases) {
        await edit(c.older, c.id, { name: 'older draft', updatedAt: '2026-02-01T00:00:00.000Z' });
        await edit(c.older, c.id, { name: 'older', updatedAt: '2026-02-02T00:00:00.000Z' });
        await edit(c.newer, c.id, { name: 'newer', updatedAt: '2026-03-01T00:00:00.000Z' });
      }

      await db.sync(remote, options);
      await deviceB.sync(remote, options);
      await db.sync(remote, options);
      const conflictedBefore = (await conflictsIn(deviceB)).length;
      await resolveAllConflicts(deviceB); // device B runs the same code
      await waitUntilClean(db); // device A: the app's own watcher
      // Carry both sets of deletions everywhere.
      await db.sync(remote, options);
      await deviceB.sync(remote, options);
      await db.sync(remote, options);

      const names = {};
      const leftover = {};
      for (const [label, database] of [['deviceA', db], ['deviceB', deviceB], ['remote', remote]]) {
        names[label] = await Promise.all(cases.map(async (c) => (await database.get(c.id).catch(() => null))?.name));
        leftover[label] = await conflictsIn(database);
      }
      return { EPOCH, seededTimes, seedCheck, conflictedBefore, names, leftover };
    } finally {
      await remote.destroy();
      await deviceB.destroy();
    }
  });

  assert(result.seededTimes.every((t) => t === result.EPOCH), `seeded docs aren't dated to the epoch: ${result.seededTimes}`);
  const { seedCheck } = result;
  assert(seedCheck.localHeight === 181 && seedCheck.remoteHeight === 181, `a seeded profile beat the user's: ${JSON.stringify(seedCheck)}`);
  assert(seedCheck.localNotes === 'my notes' && seedCheck.remoteNotes === 'my notes', `an untouched default beat a user edit: ${JSON.stringify(seedCheck)}`);
  assert(result.conflictedBefore > 0, 'the setup never produced a conflict, so nothing was tested');
  for (const [where, names] of Object.entries(result.names)) {
    assert(names.every((n) => n === 'newer'), `${where} didn't keep the newer edit: ${names}`);
    assert(result.leftover[where].length === 0, `${where} still has conflicts: ${result.leftover[where]}`);
  }

  await page.close();
}
