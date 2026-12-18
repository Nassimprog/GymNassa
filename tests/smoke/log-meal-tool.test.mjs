// Smoke test: the PT's log_meal tool (tools.ts), added for the PT drawer
// fixes from real-world testing (fibre/sugar fields added to the tool
// alongside this test). Goes through the exact parseToolCall -> execute()
// pipeline the real confirm button calls (chat.svelte.ts's
// confirmToolCall) rather than hand-rolling a call into queries.ts
// directly, then reads the saved doc straight out of PouchDB — same
// "don't trust the description text, check what was actually written"
// principle as log-set.test.mjs.
import { assert, freshPage, openApp } from './_shared.mjs';

export default async function run(browser) {
  const page = await freshPage(browser);
  await openApp(page);

  const result = await page.evaluate(async () => {
    const { parseToolCall, buildToolContext } = await import('/src/lib/pt/tools.ts');
    const { getProfileSettings, getMealsForDate } = await import('/src/lib/db/queries.ts');
    const { todayStr } = await import('/src/lib/format.ts');

    const profile = await getProfileSettings();
    const ctx = await buildToolContext(profile.goal);

    const parsed = await parseToolCall(
      'log_meal',
      {
        mealType: 'Lunch',
        name: 'Chicken & Rice',
        calories: 650,
        protein: 55,
        carbs: 70,
        fat: 12,
        fibre: 8,
        sugar: 4,
      },
      ctx,
      '',
    );
    if (!parsed.ok) return { ok: false, error: parsed.error };

    const description = parsed.call.description;
    await parsed.call.execute();
    const meals = await getMealsForDate(todayStr());
    const meal = meals.find((m) => m.name === 'Chicken & Rice');
    return { ok: true, description, meal };
  });

  assert(result.ok, `log_meal tool call failed to parse: ${result.error}`);
  assert(result.description.includes('650'), `description doesn't mention calories: ${result.description}`);

  const meal = result.meal;
  assert(meal != null, 'No MealDoc found for the logged meal');
  assert(meal.label === 'Lunch', `expected label "Lunch", got "${meal.label}"`);
  assert(meal.calories === 650, `expected 650 kcal, got ${meal.calories}`);
  assert(meal.protein === 55, `expected 55g protein, got ${meal.protein}`);
  assert(meal.carbs === 70, `expected 70g carbs, got ${meal.carbs}`);
  assert(meal.fat === 12, `expected 12g fat, got ${meal.fat}`);
  assert(meal.fibre === 8, `expected 8g fibre, got ${meal.fibre}`);
  assert(meal.sugar === 4, `expected 4g sugar, got ${meal.sugar}`);

  await page.close();
}
