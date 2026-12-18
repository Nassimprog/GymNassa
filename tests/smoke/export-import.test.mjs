// Smoke test: JSON export -> wipe -> import gives back exactly the same data;
// a file with a malformed or unknown doc is rejected with a clear message and
// writes nothing; and if a write still fails part-way, the docs already
// written are rolled back, so an import never lands partly.
import { assert, freshPage, openApp } from './_shared.mjs';

/** Every user doc, without _rev, keyed by id. settings:device is per device and never imported. */
const snapshot = (page) =>
  page.evaluate(async () => {
    const { db } = await import('/src/lib/db/index.ts');
    const all = await db.allDocs({ include_docs: true });
    const out = {};
    for (const row of all.rows) {
      if (row.id.startsWith('_design/') || row.id === 'settings:device') continue;
      const { _rev, ...doc } = row.doc;
      out[row.id] = doc;
    }
    return out;
  });

async function wipe(page) {
  await page.evaluate(async () => {
    const dbs = await indexedDB.databases();
    await Promise.all(
      dbs.map(
        (d) =>
          new Promise((res) => {
            const req = indexedDB.deleteDatabase(d.name);
            req.onsuccess = req.onerror = req.onblocked = () => res();
          }),
      ),
    );
    localStorage.clear();
  });
  await page.reload({ waitUntil: 'networkidle0' });
  await openApp(page);
}

const importText = (page, text) =>
  page.evaluate(async (t) => {
    const { importJson } = await import('/src/lib/exportImport.ts');
    try {
      return { ok: true, result: await importJson(t) };
    } catch (err) {
      return { ok: false, message: err.message };
    }
  }, text);

export default async function run(browser) {
  const page = await freshPage(browser);
  await openApp(page);

  // Some of everything a user makes.
  await page.evaluate(async () => {
    const q = await import('/src/lib/db/queries.ts');
    const macros = { carbs: null, fat: null, fibre: null, sugar: null, sodium: null, saturatedFat: null };
    await q.saveMeal({ date: '2026-12-01', time: '13:00', label: 'Lunch', name: 'Round-trip rice', kind: 'food', volumeMl: null, calories: 640, protein: 40, ...macros, notes: 'with chicken' });
    await q.createSavedMeal({ name: 'Round-trip banana', kind: 'food', volumeMl: null, calories: 105, protein: 1, ...macros });
    await q.createSupplement({ name: 'Round-trip shake', amount: 1, unit: 'scoop', calories: 120, protein: 24, ...macros, extras: { creatine: 5 } });
    await q.saveReferenceNotes('Squat is stalling.');
    await q.updateDeviceSettings({ couchDbUrl: 'https://sync.smoke.invalid/gymnassa', couchDbUsername: 'smoketest', couchDbPassword: 'never-in-a-backup-123' });
  });
  const before = await snapshot(page);

  const exported = await page.evaluate(async () => {
    const { buildExportBundle } = await import('/src/lib/exportImport.ts');
    return JSON.stringify(await buildExportBundle());
  });
  assert(!exported.includes('never-in-a-backup-123'), 'the export carried the sync password');

  await wipe(page);
  const wiped = await snapshot(page);
  assert(!Object.values(wiped).some((d) => d.name === 'Round-trip rice'), 'the wipe left user data behind');

  const restored = await importText(page, exported);
  assert(restored.ok, `the import failed: ${restored.message}`);
  const after = await snapshot(page);
  const differences = Object.keys({ ...before, ...after }).filter((id) => JSON.stringify(before[id]) !== JSON.stringify(after[id]));
  assert(differences.length === 0, `the round trip changed: ${differences.slice(0, 5).join(', ')}`);
  const device = await page.evaluate(async () => (await import('/src/lib/db/queries.ts')).getDeviceSettings());
  assert(device.couchDbUrl === '', "the import must not take another device's server settings");

  // A file with one bad doc among good ones: rejected with the reason, nothing written.
  const bundle = JSON.parse(exported);
  const good = { _id: 'meal:2026-12-02:smoke-new', type: 'meal', date: '2026-12-02', time: '09:00', label: 'Breakfast', name: 'Should not land', kind: 'food', volumeMl: null, calories: 1, protein: null, carbs: null, fat: null, fibre: null, sugar: null, sodium: null, saturatedFat: null, notes: '', createdAt: '2026-12-02T09:00:00.000Z', updatedAt: '2026-12-02T09:00:00.000Z' };
  const cases = [
    ['unknown type', [...bundle.docs, good, { _id: 'widget:1', type: 'widget' }], 'unknown type "widget"'],
    ['meal without calories', [...bundle.docs, good, { ...good, _id: 'meal:2026-12-02:broken', calories: 'lots' }], 'missing calories'],
    ['id and type mismatch', [...bundle.docs, good, { ...good, _id: 'log:2026-12-02:x' }], "doesn't look like a meal"],
    ['duplicate id', [...bundle.docs, good, good], 'appears more than once'],
    ['not a document', [...bundle.docs, good, 'hello'], "isn't a document"],
    ['reserved field', [...bundle.docs, good, { ...good, _id: 'meal:2026-12-02:del', _deleted: true }], 'unexpected field "_deleted"'],
  ];
  for (const [name, docs, expected] of cases) {
    const res = await importText(page, JSON.stringify({ ...bundle, docs }));
    assert(!res.ok, `${name}: should have been rejected`);
    assert(res.message.startsWith('Nothing was imported') && res.message.includes(expected), `${name}: unclear message "${res.message}"`);
  }
  assert(!(await importText(page, '{not json')).ok, 'broken JSON should be rejected');
  assert(!(await importText(page, JSON.stringify({ ...bundle, version: 2 }))).ok, 'a newer format version should be rejected');
  const unchanged = await snapshot(page);
  assert(!unchanged['meal:2026-12-02:smoke-new'], 'a rejected import wrote a document');
  assert(JSON.stringify(unchanged) === JSON.stringify(after), 'a rejected import changed existing data');

  // A write that fails part-way: everything already written is put back.
  const rolledBack = await page.evaluate(async (goodDoc) => {
    const { db } = await import('/src/lib/db/index.ts');
    const { importJson } = await import('/src/lib/exportImport.ts');
    const realBulk = db.bulkDocs.bind(db);
    let first = true;
    db.bulkDocs = async (docs, opts) => {
      if (!first) return realBulk(docs, opts);
      first = false;
      // Write all but the last, and report the last as failed.
      const written = await realBulk(docs.slice(0, -1), opts);
      return [...written, { error: true, id: docs.at(-1)._id, name: 'conflict', status: 409, message: 'simulated' }];
    };
    const notes = await db.get('notes:pt-reference');
    const file = { version: 1, exportedAt: new Date().toISOString(), docs: [{ ...notes, _rev: undefined, content: 'Overwritten by a failed import' }, goodDoc, { ...goodDoc, _id: 'meal:2026-12-02:last' }] };
    let message = '';
    try {
      await importJson(JSON.stringify(file));
    } catch (err) {
      message = err.message;
    } finally {
      db.bulkDocs = realBulk;
    }
    const notesAfter = await db.get('notes:pt-reference');
    const leftover = await db.get('meal:2026-12-02:smoke-new').then(() => true, () => false);
    return { message, notes: notesAfter.content, leftover };
  }, good);
  assert(rolledBack.message.includes('nothing was imported'), `rollback message: ${rolledBack.message}`);
  assert(rolledBack.notes === 'Squat is stalling.', `an overwritten doc was not restored: ${rolledBack.notes}`);
  assert(!rolledBack.leftover, 'a new doc from the failed import was left behind');

  await page.close();
}
