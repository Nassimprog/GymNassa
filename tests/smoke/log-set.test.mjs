// Smoke test: the single most-used path in the whole app — open an
// exercise, log a set, see it persisted. Drives the real UI (not a direct
// queries.ts call) because the thing that would actually hurt is this
// exact flow breaking, e.g. a future input-handling refactor silently
// switching onchange for oninput and leaving the weight/reps fields dead.
import { assert, freshPage, openApp } from './_shared.mjs';

const EXERCISE_SLUG = 'barbell-bench-press'; // stable seeded exercise (seedData/exercises.ts)
const WEIGHT_KG = 82.5;
const REPS = 6;

async function setNumberField(page, selector, value) {
  const el = await page.$(selector);
  assert(el, `no input matching "${selector}"`);
  await el.evaluate((node, v) => {
    node.value = String(v);
    node.dispatchEvent(new Event('change', { bubbles: true }));
  }, value);
}

export default async function run(browser) {
  const page = await freshPage(browser);
  await openApp(page);

  await page.evaluate(async (slug) => {
    const { router } = await import('/src/lib/router.svelte.ts');
    router.navigate(`/exercise/${slug}`);
  }, EXERCISE_SLUG);
  await page.waitForSelector('.log-set-btn', { timeout: 8000 });

  const weightSelector = '.next-set-row input[type="number"]';
  const inputs = await page.$$(weightSelector);
  assert(inputs.length >= 2, `expected weight+reps inputs in .next-set-row, found ${inputs.length}`);
  await setNumberField(page, weightSelector, WEIGHT_KG);
  // Reps is the second number input in that row.
  await page.$$eval(
    weightSelector,
    (els, reps) => {
      els[1].value = String(reps);
      els[1].dispatchEvent(new Event('change', { bubbles: true }));
    },
    REPS,
  );

  const disabledBeforeClick = await page.$eval('.log-set-btn', (b) => b.disabled);
  assert(!disabledBeforeClick, 'Log set button is still disabled after entering weight+reps');

  await page.click('.log-set-btn');
  await page.waitForSelector('.today-sets', { timeout: 5000 });

  // UI check: the set shows up in the "Today" list for this exercise.
  const uiText = await page.$eval('.today-sets', (el) => el.textContent);
  assert(uiText.includes(`${REPS}`), `"Today" list doesn't mention ${REPS} reps: ${uiText}`);

  // Real check, independent of the UI's own text rendering: read the
  // logged doc straight out of PouchDB (same principle as the earlier
  // "PT said it deleted it but the UI text just hadn't changed" bug this
  // app's history already ran into once).
  const persisted = await page.evaluate(async (slug) => {
    const { getLogsForDate } = await import('/src/lib/db/queries.ts');
    const { todayStr } = await import('/src/lib/format.ts');
    const logs = await getLogsForDate(todayStr());
    const log = logs.find((l) => l.exerciseId === `exercise:${slug}`);
    return log ? log.sets : null;
  }, EXERCISE_SLUG);

  assert(persisted != null, 'No LogDoc found for this exercise today');
  assert(persisted.length === 1, `expected 1 logged set, found ${persisted.length}`);
  assert(persisted[0].weightKg === WEIGHT_KG, `expected weightKg ${WEIGHT_KG}, got ${persisted[0].weightKg}`);
  assert(persisted[0].reps === REPS, `expected reps ${REPS}, got ${persisted[0].reps}`);

  await page.close();
}
