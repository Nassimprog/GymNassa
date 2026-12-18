// Smoke test: the meal screen's quick ways to log. The Supplements card (hidden
// until opened, only Protein shake and Vitamin D3 to start and both empty, the
// first tap on an empty one asks for a dose, one tap logs after that, a blend
// with creatine in it, "Set dose" only on empty ones or while editing, rename,
// undo for every tap, add your own, kept out of Recent), the move from the
// longer starter list, "Log again now" on the confirmation, and the Favourites
// search that is always visible and opens the list as you type.
import { assert, clearAndType, freshPage, openApp } from './_shared.mjs';

const goTo = (page, path) =>
  page.evaluate(async (p) => {
    const { router } = await import('/src/lib/router.svelte.ts');
    router.navigate(p);
  }, path);

const todaysMeals = (page) =>
  page.evaluate(async () => {
    const { getMealsForDate } = await import('/src/lib/db/queries.ts');
    const { todayStr } = await import('/src/lib/format.ts');
    return getMealsForDate(todayStr());
  });

const chipByName = (page, name) =>
  page.evaluateHandle(
    (n) => [...document.querySelectorAll('.supp-chip')].find((c) => c.querySelector('.supp-name')?.textContent === n),
    name,
  );

async function tapChip(page, name) {
  const handle = await chipByName(page, name);
  assert(handle.asElement(), `no supplement chip called ${name}`);
  await handle.asElement().click();
}

/** Fills the open supplement form: amount, then any of the optional figures by their labels. */
async function fillForm(page, { amount, name, unit, blend = [], extra = {} }) {
  await page.waitForSelector('.supp-form');
  if (name != null) await clearAndType(page, '.supp-form input[type="text"]', name);
  if (unit != null) await page.select('.supp-form select', unit);
  if (amount != null) await clearAndType(page, '.supp-form input[placeholder="e.g. 1"]', String(amount));
  for (const item of blend) {
    const chip = (
      await page.evaluateHandle((l) => [...document.querySelectorAll('.supp-blend-chip')].find((b) => b.textContent.trim().endsWith(l)), item)
    ).asElement();
    assert(chip, `no blend option called ${item}`);
    await chip.click();
  }
  for (const [label, value] of Object.entries(extra)) {
    const input = (
      await page.evaluateHandle(
        (l) => [...document.querySelectorAll('.supp-form .supp-field')].find((f) => f.querySelector('span')?.textContent === l)?.querySelector('input'),
        label,
      )
    ).asElement();
    assert(input, `no field called ${label}`);
    await input.evaluate((n) => {
      n.value = '';
    });
    await input.type(String(value));
    await page.keyboard.press('Tab'); // the change event
  }
  await page.keyboard.press('Tab');
}

const chipText = (page, name, text) =>
  page.waitForFunction(
    (n, t) => [...document.querySelectorAll('.supp-chip')].some((c) => c.querySelector('.supp-name')?.textContent === n && c.textContent.includes(t)),
    {},
    name,
    text,
  );

export default async function run(browser) {
  const page = await freshPage(browser);
  await openApp(page);
  await goTo(page, '/meal');
  await page.waitForSelector('.supp-toggle', { timeout: 8000 });

  // --- Supplements start hidden, with just two empty ones ---
  assert((await page.$('.supp-chip')) === null, 'the supplements should start hidden');
  await page.click('.supp-toggle');
  await page.waitForSelector('.supp-chip');
  const names = await page.$$eval('.supp-chip .supp-name', (els) => els.map((e) => e.textContent));
  assert(names.join('|') === 'Protein shake|Vitamin D3', `expected only Protein shake and Vitamin D3, got ${names.join(', ')}`);
  const seeded = await page.evaluate(async () => (await import('/src/lib/db/queries.ts')).getSupplements());
  assert(
    seeded.every((s) => s.amount === null && s.calories === 0 && s.protein === null && s.carbs === null && s.fat === null && !s.serving),
    'a starter supplement came with made-up amounts or nutrition',
  );
  assert(seeded.find((s) => s.name === 'Vitamin D3').unit === 'IU', 'vitamin D should be in IU');
  await chipText(page, 'Protein shake', 'Set dose');

  // The first tap on an empty one asks what's in it: a blend with creatine, no carbs or fat.
  await tapChip(page, 'Protein shake');
  await page.waitForSelector('.supp-form');
  const labels = await page.$$eval('.supp-form .supp-field > span', (els) => els.map((e) => e.textContent));
  assert(!labels.some((l) => l.startsWith('Carbs') || l.startsWith('Fat')), `carbs and fat should be gone: ${labels.join(', ')}`);
  await fillForm(page, { amount: 1, blend: ['Creatine'], extra: { Calories: 120, 'Protein (g)': 24, 'Creatine (g)': 5 } });
  await page.$eval('.supp-primary', (b) => b.click());
  await page.waitForFunction(() => document.querySelector('.supp-status')?.textContent.includes('Protein shake'));
  let meals = await todaysMeals(page);
  const firstShake = meals.find((m) => m.name === 'Protein shake');
  assert(
    firstShake && firstShake.label === 'Supplement' && firstShake.protein === 24 && firstShake.calories === 120 && firstShake.notes === '1 scoop · creatine 5 g',
    `the shake was not logged as expected: ${JSON.stringify(firstShake)}`,
  );
  // Filled in now: the chip shows the dose, not "Set dose", and one tap logs.
  await chipText(page, 'Protein shake', '1 scoop');
  assert(!(await page.evaluate(() => [...document.querySelectorAll('.supp-chip')][0].textContent.includes('Set dose'))), 'a filled-in one should not say Set dose');
  await tapChip(page, 'Protein shake');
  await chipText(page, 'Protein shake', '×2');

  // Vitamin D in IU.
  await tapChip(page, 'Vitamin D3');
  await fillForm(page, { amount: 2000 });
  await page.$eval('.supp-primary', (b) => b.click());
  await chipText(page, 'Vitamin D3', '2,000 IU');
  meals = await todaysMeals(page);
  assert(meals.find((m) => m.name === 'Vitamin D3').notes === '2,000 IU', 'IU dose was not logged');

  // Edit: every chip offers Set dose; tapping opens it to rename.
  await page.$eval('.supp-header .supp-link', (b) => b.click()); // Edit
  await chipText(page, 'Protein shake', 'Set dose');
  await chipText(page, 'Vitamin D3', 'Set dose');
  await tapChip(page, 'Protein shake');
  await fillForm(page, { name: 'Night shake' });
  assert((await page.$eval('.supp-form .supp-field input[placeholder="–"]', (i) => i.value)) === '120', 'the edit form lost the calories');
  await page.$eval('.supp-primary', (b) => b.click());
  await page.waitForFunction(() => [...document.querySelectorAll('.supp-name')].some((e) => e.textContent === 'Night shake'));

  // Add your own with nothing in it yet: it says Set dose, and won't log empty.
  await page.$eval('.supp-add', (b) => b.click());
  await fillForm(page, { name: 'Ashwagandha', unit: 'mg' });
  await page.$eval('.supp-primary', (b) => b.click());
  await page.waitForFunction(() => [...document.querySelectorAll('.supp-name')].some((e) => e.textContent === 'Ashwagandha'));
  await page.$eval('.supp-header .supp-link', (b) => b.click()); // Done
  const added = await page.$$eval('.supp-chip .supp-name', (els) => els.map((e) => e.textContent));
  assert(added.at(-1) === 'Ashwagandha', 'a new supplement should come last');
  await chipText(page, 'Ashwagandha', 'Set dose');
  await tapChip(page, 'Ashwagandha');
  await page.waitForSelector('.supp-form');
  await page.$eval('.supp-primary', (b) => b.click());
  await page.waitForSelector('.supp-form .error');
  await fillForm(page, { amount: 600 });
  await page.$eval('.supp-primary', (b) => b.click());
  await page.waitForFunction(() => document.querySelector('.supp-status')?.textContent.includes('600 mg'));

  // Undo stays for every tap, newest first, until nothing is left.
  assert((await todaysMeals(page)).filter((m) => m.label === 'Supplement').length === 4, 'expected four supplement entries');
  const undoOnce = async (expectedLeft) => {
    await page.$eval('.supp-status .supp-link', (b) => b.click());
    await page.waitForFunction(
      async (n) => {
        const { getMealsForDate } = await import('/src/lib/db/queries.ts');
        const { todayStr } = await import('/src/lib/format.ts');
        return (await getMealsForDate(todayStr())).filter((m) => m.label === 'Supplement').length === n;
      },
      { timeout: 5000 },
      expectedLeft,
    );
  };
  await undoOnce(3);
  await undoOnce(2);
  await undoOnce(1);
  await undoOnce(0);
  await page.waitForFunction(() => document.querySelector('.supp-status') === null);

  // Closing the card hides it again; Recent never shows supplements.
  await tapChip(page, 'Vitamin D3');
  await page.waitForFunction(() => document.querySelector('.supp-status')?.textContent.includes('Vitamin D3'));
  await page.click('.supp-toggle');
  await page.waitForFunction(() => document.querySelector('.supp-grid') === null);
  assert((await page.$eval('.supp-today', (e) => e.textContent)).includes('1 today'), 'the collapsed card should say how many today');
  const recentTitle = await page.$eval('.meal-list-title', (e) => e.textContent);
  assert(recentTitle.startsWith('Recent (0)'), `supplements leaked into Recent: ${recentTitle}`);

  // --- Log again now ---
  await clearAndType(page, 'input[placeholder^="e.g. Chicken"]', 'Chocolate bar');
  await clearAndType(page, 'input[placeholder="e.g. 650"]', '230');
  await page.keyboard.press('Tab');
  await page.click('.log-btn');
  await page.waitForSelector('.confirm-card', { timeout: 5000 });
  await page.click('.again-btn');
  await page.waitForFunction(() => document.querySelector('.confirm-title')?.textContent.includes('2 in a row'), { timeout: 5000 });
  await page.click('.again-btn');
  await page.waitForFunction(() => document.querySelector('.confirm-title')?.textContent.includes('3 in a row'), { timeout: 5000 });
  meals = await todaysMeals(page);
  const bars = meals.filter((m) => m.name === 'Chocolate bar');
  assert(bars.length === 3 && bars.every((m) => m.calories === 230), `expected three bars, got ${bars.length}`);
  assert(new Set(bars.map((m) => m._id)).size === 3, 'the repeats reused one entry');

  // --- Favourites search ---
  await page.evaluate(async () => {
    const { createSavedMeal } = await import('/src/lib/db/queries.ts');
    const base = { kind: 'food', volumeMl: null, protein: null, carbs: null, fat: null, fibre: null, sugar: null, sodium: null, saturatedFat: null };
    await createSavedMeal({ ...base, name: 'Banana', calories: 105 });
    await createSavedMeal({ ...base, name: 'Oats', calories: 150 });
  });
  await goTo(page, '/');
  await goTo(page, '/meal');
  await page.waitForSelector('.meal-list-search', { timeout: 8000 });
  const searches = await page.$$('.meal-list-search');
  assert(searches.length === 2, 'both lists should show their search box without being opened');
  assert((await page.$$eval('.meal-list-row', (rows) => rows.length)) === 0, 'the lists should start collapsed');
  await searches[1].type('ban');
  await page.waitForFunction(() => [...document.querySelectorAll('.meal-list-name')].some((e) => e.textContent === 'Banana'));
  assert(
    (await page.$$eval('.meal-list-name', (els) => els.map((e) => e.textContent))).every((t) => t.toLowerCase().includes('ban')),
    'the list did not narrow to the search',
  );

  // --- Moving from the longer starter list ---
  // An install on version 2: untouched starters (one still in the version 1
  // shape), one the user edited, and Vitamin D3 deleted.
  await page.evaluate(async () => {
    const { db } = await import('/src/lib/db/index.ts');
    const EPOCH = new Date(0).toISOString();
    const base = { type: 'supplement', calories: 0, protein: null, carbs: null, fat: null, fibre: null, sugar: null, sodium: null, saturatedFat: null, createdAt: EPOCH, updatedAt: EPOCH };
    await db.put({ ...base, _id: 'supplement:creatine', name: 'Creatine', amount: null, unit: 'g', sortOrder: 2 });
    await db.put({ ...base, _id: 'supplement:magnesium', name: 'Magnesium', serving: '1 capsule', calories: 0, sortOrder: 11 });
    await db.put({ ...base, _id: 'supplement:zinc', name: 'Zinc', amount: 15, unit: 'mg', sortOrder: 12, updatedAt: '2026-12-01T00:00:00.000Z' });
    await db.remove(await db.get('supplement:vitamin-d'));
    const profile = await db.get('settings:profile');
    profile.supplementsSeedVersion = 2;
    await db.put(profile);
  });
  await page.reload({ waitUntil: 'networkidle0' });
  await page.waitForSelector('.supp-toggle', { timeout: 8000 }); // reloads onto the meal screen
  const after = await page.evaluate(async () => (await import('/src/lib/db/queries.ts')).getSupplements());
  const left = after.map((s) => s.name);
  assert(!left.includes('Creatine') && !left.includes('Magnesium'), `untouched old starters should be gone: ${left.join(', ')}`);
  assert(left.includes('Zinc'), 'an edited old starter should stay');
  assert(!left.includes('Vitamin D3'), 'a deleted starter came back');
  assert(left.includes('Night shake') && left.includes('Ashwagandha'), "the user's own were touched");

  await page.close();
}
