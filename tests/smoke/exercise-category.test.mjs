// Smoke test: cardio exercises are listed under Cardio only, and a category
// or muscle change made through the PT survives the seed that runs on every
// app start.
import { assert, freshPage, openApp } from './_shared.mjs';

export default async function run(browser) {
  const page = await freshPage(browser);
  await openApp(page);

  const result = await page.evaluate(async () => {
    const { parseToolCall, buildToolContext } = await import('/src/lib/pt/tools.ts');
    const { getAllMuscles, getAllExercises, getExercise, exercisesForMuscleIds } = await import('/src/lib/db/queries.ts');
    const { seedIfNeeded } = await import('/src/lib/db/seed.ts');

    const listed = async (group, category) => {
      const muscles = (await getAllMuscles()).filter((m) => m.group === group);
      const ids = new Set(muscles.map((m) => m._id));
      return exercisesForMuscleIds(await getAllExercises(), ids, category).map((e) => e.name);
    };
    const calves = await listed('calves', 'legs');
    const cardio = await listed('cardio', 'cardio');

    const noop = await parseToolCall('update_exercise', { exerciseName: 'Jump Rope', category: 'cardio' }, await buildToolContext('hypertrophy'), '');

    const change = await parseToolCall('update_exercise', { exerciseName: 'Jump Rope', category: 'legs' }, await buildToolContext('hypertrophy'), '');
    await change.call.execute();
    await seedIfNeeded();
    const after = await getExercise('jump-rope');

    return { calves, cardio, noop, category: after.category, isCardio: after.isCardio };
  });

  assert(result.calves.includes('Standing Calf Raise'), 'calf raise missing from Calves');
  assert(!result.calves.includes('Jump Rope'), 'Jump Rope still listed under Calves');
  assert(result.cardio.includes('Jump Rope'), 'Jump Rope missing from Cardio');
  assert(!result.noop.ok && result.noop.error.includes('already'), 'a no-op category change should be refused');
  assert(result.category === 'legs' && result.isCardio === false, `change was reverted: ${result.category}`);

  await page.close();
}
