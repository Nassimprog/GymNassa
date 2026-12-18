// Smoke test: buildContextSummary() (context.ts) actually surfaces a
// just-logged bodyweight. The PT drawer's system prompt now promises the
// model "the user's current weight, TDEE and recent logs are in the data
// above" (chat.svelte.ts) — that promise is only honest if the data is
// really there, and the real-world complaint this was added for was
// exactly a PT that re-asked for a weight already on file. Calls
// buildContextSummary() directly rather than opening the real drawer: the
// drawer's own context field is a private singleton with no exposed
// getter, and the only observable effect of a stale context would be
// inside the model's own reply, which needs a reachable Ollama host this
// suite deliberately doesn't depend on (see docs/build-diary.md).
import { assert, freshPage, openApp } from './_shared.mjs';

const WEIGHT_KG = 83.4;

export default async function run(browser) {
  const page = await freshPage(browser);
  await openApp(page);

  const summary = await page.evaluate(async (weightKg) => {
    const { saveMetric, getProfileSettings } = await import('/src/lib/db/queries.ts');
    const { buildContextSummary } = await import('/src/lib/pt/context.ts');

    const profile = await getProfileSettings();
    await saveMetric({ weightKg, heightCm: profile.heightCm || 180, bloodPressure: { sys: null, dia: null } });
    return buildContextSummary();
  }, WEIGHT_KG);

  assert(
    summary.includes(`${WEIGHT_KG}kg`),
    `context summary doesn't mention the just-logged weight (${WEIGHT_KG}kg): ${summary.slice(0, 400)}`,
  );
  assert(/TDEE/.test(summary), `context summary doesn't mention TDEE at all: ${summary.slice(0, 400)}`);

  // Everything the user entered about themselves has to reach the model.
  const full = await page.evaluate(async () => {
    const { saveMetric, updateProfileSettings } = await import('/src/lib/db/queries.ts');
    const { buildContextSummary } = await import('/src/lib/pt/context.ts');
    await updateProfileSettings({ heightCm: 181, age: 31, sex: 'male', gymCode: 'door-9876' });
    await saveMetric({ weightKg: 80, heightCm: 181, bloodPressure: { sys: 121, dia: 79 }, waistCm: 84, hipsCm: null, chestCm: null, armCm: 36, thighCm: null });
    return buildContextSummary();
  });
  for (const expected of ['Height: 181 cm', 'Age: 31', 'Sex: male', 'waist 84 cm', 'arm 36 cm', '121/79', 'exercises:']) {
    assert(full.includes(expected), `context summary is missing "${expected}"`);
  }
  assert(!full.includes('door-9876'), 'the gym door code must not be sent to the model');
  assert(!full.includes('(truncated)'), 'a near-empty database should not hit the size cap');

  await page.close();
}
