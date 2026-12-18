// Smoke test: age is worked out from a saved date of birth, so it keeps
// itself current. Checks the birthday edge cases, that a birth date wins over
// an older typed-in age (which is still used until one is set), and that the
// PT's context carries the calculated age but never the birth date itself.
import { assert, freshPage, openApp } from './_shared.mjs';

export default async function run(browser) {
  const page = await freshPage(browser);
  await openApp(page);

  const result = await page.evaluate(async () => {
    const { ageFromBirthDate, effectiveAge } = await import('/src/lib/nutrition.ts');
    const { updateProfileSettings } = await import('/src/lib/db/queries.ts');
    const { buildContextSummary } = await import('/src/lib/pt/context.ts');

    const edges = {
      dayBefore: ageFromBirthDate('1990-06-15', '2024-06-14'),
      onBirthday: ageFromBirthDate('1990-06-15', '2024-06-15'),
      leapDay: ageFromBirthDate('2000-02-29', '2023-02-28'),
      leapDayAfter: ageFromBirthDate('2000-02-29', '2023-03-01'),
      future: ageFromBirthDate('2999-01-01', '2024-06-15'),
      junk: ageFromBirthDate('not-a-date', '2024-06-15'),
    };
    const legacyOnly = effectiveAge({ birthDate: null, age: 40 }, '2024-06-15');
    const dobWins = effectiveAge({ birthDate: '1990-06-15', age: 40 }, '2024-06-15');

    // Saved through the real settings path, then read by the PT context.
    const birth = new Date();
    birth.setFullYear(birth.getFullYear() - 30);
    birth.setDate(birth.getDate() - 2); // a couple of days past the 30th birthday
    const dob = `${birth.getFullYear()}-${String(birth.getMonth() + 1).padStart(2, '0')}-${String(birth.getDate()).padStart(2, '0')}`;
    await updateProfileSettings({ birthDate: dob, age: null, sex: 'female', heightCm: 170 });
    const context = await buildContextSummary();
    return { edges, legacyOnly, dobWins, dob, context };
  });

  assert(result.edges.dayBefore === 33, `day before birthday: ${result.edges.dayBefore}`);
  assert(result.edges.onBirthday === 34, `on birthday: ${result.edges.onBirthday}`);
  assert(result.edges.leapDay === 22, `leap day, 28 Feb: ${result.edges.leapDay}`);
  assert(result.edges.leapDayAfter === 23, `leap day, 1 Mar: ${result.edges.leapDayAfter}`);
  assert(result.edges.future === null, 'a future birth date has no age');
  assert(result.edges.junk === null, 'a malformed birth date has no age');
  assert(result.legacyOnly === 40, 'the typed-in age is used while there is no birth date');
  assert(result.dobWins === 34, 'a birth date wins over the typed-in age');
  assert(result.context.includes('Age: 30'), `context should show the calculated age: ${result.context.slice(0, 300)}`);
  assert(!result.context.includes(result.dob), 'the birth date itself must not be sent to the model');

  await page.close();
}
