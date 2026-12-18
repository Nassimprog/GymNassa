// Smoke test: the PT's supplement tools (tools.ts) and the Supplements section
// of its context (context.ts). Goes through parseToolCall -> execute(), the
// same path as the confirm button, then reads what was written from PouchDB.
import { assert, freshPage, openApp } from './_shared.mjs';

export default async function run(browser) {
  const page = await freshPage(browser);
  await openApp(page);

  const r = await page.evaluate(async () => {
    const { parseToolCall, buildToolContext } = await import('/src/lib/pt/tools.ts');
    const { buildContextSummary } = await import('/src/lib/pt/context.ts');
    const { getProfileSettings, getMealsForDate, getSupplements } = await import('/src/lib/db/queries.ts');
    const { todayStr } = await import('/src/lib/format.ts');
    const ctx = await buildToolContext((await getProfileSettings()).goal);
    const call = (name, args) => parseToolCall(name, args, ctx, '');
    const out = {};

    // The starter one has no dose yet: logging it is refused with a hint to ask.
    out.contextBefore = await buildContextSummary();
    out.emptyLog = await call('log_supplement', { name: 'protein shake' });

    // Fill in the user's own blend, then log two.
    const save = await call('save_supplement', { name: 'Protein shake', amount: 1, unit: 'scoop', calories: 130, protein: 25, creatine: 5, sugar: 2 });
    out.saveDescription = save.ok ? save.call.description : save.error;
    if (save.ok) await save.call.execute();
    const log = await call('log_supplement', { name: 'protein shake', doses: 2, time: '08:15' });
    out.logDescription = log.ok ? log.call.description : log.error;
    if (log.ok) await log.call.execute();
    out.meals = (await getMealsForDate(todayStr())).filter((m) => m.name === 'Protein shake');

    // A new one, a rename, an unknown name, a delete.
    const add = await call('save_supplement', { name: 'Ashwagandha', amount: 600, unit: 'mg' });
    if (add.ok) await add.call.execute();
    const rename = await call('save_supplement', { name: 'Protein shake', newName: 'Night shake', creatine: 0 });
    out.renameDescription = rename.ok ? rename.call.description : rename.error;
    if (rename.ok) await rename.call.execute();
    out.unknown = await call('log_supplement', { name: 'Fish oil' });
    out.badUnit = await call('save_supplement', { name: 'Iron', amount: 14, unit: 'grains' });
    const del = await call('delete_supplement', { name: 'Vitamin D3' });
    if (del.ok) await del.call.execute();

    out.supplements = await getSupplements();
    out.contextAfter = await buildContextSummary();
    return out;
  });

  assert(r.contextBefore.includes('## Supplements') && r.contextBefore.includes('Protein shake: no dose set yet'), 'the context should list the empty starters');
  assert(!r.emptyLog.ok && r.emptyLog.error.includes('no dose set yet'), `logging an empty supplement should be refused: ${JSON.stringify(r.emptyLog)}`);
  assert(r.saveDescription.startsWith('Update supplement "Protein shake"') && r.saveDescription.includes('creatine 5 g'), `save description: ${r.saveDescription}`);
  assert(r.logDescription.includes('×2') && r.logDescription.includes('1 scoop · creatine 5 g · sugar 2 g'), `log description: ${r.logDescription}`);

  assert(r.meals.length === 2, `expected two shakes, got ${r.meals.length}`);
  for (const m of r.meals) {
    assert(m.label === 'Supplement', `logged as "${m.label}", not Supplement`);
    assert(m.calories === 130 && m.protein === 25 && m.sugar === 2 && m.time === '08:15', `wrong figures: ${JSON.stringify(m)}`);
    assert(m.notes === '1 scoop · creatine 5 g · sugar 2 g', `notes: ${m.notes}`);
  }

  assert(r.renameDescription.includes('rename to "Night shake"') && r.renameDescription.includes('no creatine'), `rename: ${r.renameDescription}`);
  assert(!r.unknown.ok && r.unknown.error.includes('Saved ones'), 'an unknown supplement should be refused with the saved names');
  assert(!r.badUnit.ok, 'an unknown unit should be refused');

  const names = r.supplements.map((s) => s.name);
  assert(names.join('|') === 'Night shake|Ashwagandha', `supplements now: ${names.join(', ')}`);
  const shake = r.supplements[0];
  assert(shake.calories === 130 && !shake.extras?.creatine && shake.sugar === 2, `the renamed shake lost or kept the wrong figures: ${JSON.stringify(shake)}`);
  const ash = r.supplements[1];
  assert(ash.amount === 600 && ash.unit === 'mg' && ash.calories === 0, 'the new supplement is wrong');
  assert(r.contextAfter.includes('- Night shake: 1 scoop · sugar 2 g, 130 kcal, 25g protein per dose'), 'the context should show the saved dose');

  await page.close();
}
