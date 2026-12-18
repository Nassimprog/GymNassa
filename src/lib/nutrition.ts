// Pure nutrition math (spec 4.8 / phase 9) — BMR/TDEE derivation and macro
// arithmetic, kept separate from queries.ts (I/O) the same way cardio.ts
// separates MET math from persistence and progress.ts separates chart
// view-models from it.
import type { ActivityLevel, MacroFields, MealDoc, ProfileSettingsDoc, Sex } from './db/schema';
import { round1, todayStr } from './format';

export const ACTIVITY_MULTIPLIERS: Record<ActivityLevel, number> = {
  sedentary: 1.2,
  light: 1.375,
  moderate: 1.55,
  very: 1.725,
  extra: 1.9,
};

export const ACTIVITY_LEVEL_LABELS: Record<ActivityLevel, string> = {
  sedentary: 'Sedentary (×1.2)',
  light: 'Lightly active (×1.375)',
  moderate: 'Moderately active (×1.55)',
  very: 'Very active (×1.725)',
  extra: 'Extra active (×1.9)',
};

/** Mifflin-St Jeor (spec 4.8) — the constants genuinely differ by sex, not just a sign flip coincidence. */
export function computeBmr(sex: Sex, weightKg: number, heightCm: number, age: number): number {
  const base = 10 * weightKg + 6.25 * heightCm - 5 * age;
  return Math.round(sex === 'male' ? base + 5 : base - 161);
}

export function computeTdeeFromBmr(bmr: number, activityLevel: ActivityLevel): number {
  return Math.round(bmr * ACTIVITY_MULTIPLIERS[activityLevel]);
}

/** Whole years from a YYYY-MM-DD birth date to `today`; null if the date is malformed or in the future. */
export function ageFromBirthDate(birthDate: string, today: string = todayStr()): number | null {
  const b = /^(\d{4})-(\d{2})-(\d{2})$/.exec(birthDate);
  const t = /^(\d{4})-(\d{2})-(\d{2})$/.exec(today);
  if (!b || !t) return null;
  const [by, bm, bd] = [Number(b[1]), Number(b[2]), Number(b[3])];
  const [ty, tm, td] = [Number(t[1]), Number(t[2]), Number(t[3])];
  let age = ty - by;
  if (tm < bm || (tm === bm && td < bd)) age -= 1;
  return age >= 0 ? age : null;
}

/** The age to use: worked out from the birth date when there is one, else the older typed-in age, else null. */
export function effectiveAge(profile: { birthDate?: string | null; age: number | null }, today?: string): number | null {
  if (profile.birthDate) return ageFromBirthDate(profile.birthDate, today);
  return profile.age ?? null;
}

type TdeeProfileInput = Pick<ProfileSettingsDoc, 'age' | 'birthDate' | 'sex' | 'heightCm' | 'activityLevel' | 'tdeeSource' | 'manualTdee'>;

/** What's missing before a TDEE can be shown — Config displays this as a prompt rather than silently showing nothing. */
export function missingTdeeInputs(profile: TdeeProfileInput, latestWeightKg: number | null): string[] {
  if (profile.tdeeSource === 'calculated') {
    return profile.manualTdee == null ? ['a TDEE number'] : [];
  }
  const missing: string[] = [];
  if (effectiveAge(profile) == null) missing.push('date of birth');
  if (profile.sex == null) missing.push('sex');
  if (!profile.heightCm || profile.heightCm <= 0) missing.push('height');
  if (latestWeightKg == null) missing.push('a logged bodyweight');
  return missing;
}

export interface TdeeResolution {
  /** Always null when tdeeSource is 'calculated' — that path bypasses BMR entirely, per spec 4.8. */
  bmr: number | null;
  tdee: number | null;
}

/**
 * Resolves both BMR and TDEE from the profile's nutrition settings plus the
 * latest logged bodyweight (spec 4.8: "Uses the latest bodyweight from the
 * most recent metric:* doc"). Returns nulls rather than throwing when
 * something's missing — callers show missingTdeeInputs()'s prompt instead.
 */
export function resolveTdee(profile: TdeeProfileInput, latestWeightKg: number | null): TdeeResolution {
  if (profile.tdeeSource === 'calculated') {
    return { bmr: null, tdee: profile.manualTdee ?? null };
  }
  const age = effectiveAge(profile);
  if (age == null || profile.sex == null || !profile.heightCm || profile.heightCm <= 0 || latestWeightKg == null) {
    return { bmr: null, tdee: null };
  }
  const bmr = computeBmr(profile.sex, latestWeightKg, profile.heightCm, age);
  return { bmr, tdee: computeTdeeFromBmr(bmr, profile.activityLevel) };
}

/** The calorie target a day's total is actually judged against — the manual override if set, otherwise TDEE. */
export function resolveCalorieTarget(tdee: number | null, calorieTargetOverride: number | null): number | null {
  return calorieTargetOverride ?? tdee;
}

/**
 * The meal label for anything logged from the Supplements card. They're ordinary
 * meals, so they count towards the day's calories and protein, but the meal
 * screen keeps them out of "Recent".
 */
export const SUPPLEMENT_LABEL = 'Supplement';

type FoodIdentity = { _id: string; name: string; kind: string; volumeMl: number | null };

/** Which meal the logger preselects for an "HH:MM" time. Anything outside the three meal windows is a snack. */
export function mealLabelForTime(time: string): 'Breakfast' | 'Lunch' | 'Dinner' | 'Snack' {
  const hour = Number(time.slice(0, 2));
  if (hour >= 5 && hour < 11) return 'Breakfast';
  if (hour >= 11 && hour < 16) return 'Lunch';
  if (hour >= 16 && hour < 22) return 'Dinner';
  return 'Snack';
}

/**
 * Every entry in `meals` (logged meals or favourites) of the same food as
 * `meal`, itself included if it's in the list: same name
 * (ignoring case and outer spaces), food/drink kind and volume, since a 250ml
 * and a 500ml drink have different macros. An unnamed entry matches only
 * itself — sharing "Lunch" doesn't make two meals the same food.
 */
export function mealInstancesOf<T extends FoodIdentity>(meals: T[], meal: FoodIdentity): T[] {
  const name = meal.name.trim().toLowerCase();
  if (!name) return meals.filter((m) => m._id === meal._id);
  return meals.filter((m) => m.name.trim().toLowerCase() === name && m.kind === meal.kind && m.volumeMl === meal.volumeMl);
}

export const MACRO_KCAL_PER_G = { protein: 4, carbs: 4, fat: 9 } as const;

export interface MacroTotals {
  calories: number;
  protein: number;
  carbs: number;
  fat: number;
}

/** Sums a day's (or any set of) meals — missing optional macros count as 0 toward the total without turning into a misleading "0g logged". */
export function sumMacros(meals: readonly MacroFields[]): MacroTotals {
  const totals = meals.reduce(
    (acc, m) => ({
      calories: acc.calories + m.calories,
      protein: acc.protein + (m.protein ?? 0),
      carbs: acc.carbs + (m.carbs ?? 0),
      fat: acc.fat + (m.fat ?? 0),
    }),
    { calories: 0, protein: 0, carbs: 0, fat: 0 },
  );
  return {
    calories: round1(totals.calories),
    protein: round1(totals.protein),
    carbs: round1(totals.carbs),
    fat: round1(totals.fat),
  };
}

export interface MacroSplitEntry {
  grams: number;
  kcal: number;
  pct: number;
}

export interface MacroSplit {
  protein: MacroSplitEntry;
  carbs: MacroSplitEntry;
  fat: MacroSplitEntry;
}

/** Protein/carbs/fat as a share of macro-derived calories (spec 4.8: 4/4/9 kcal/g) — a separate figure from the day's logged `calories` total, which is entered independently and won't always match exactly. */
export function macroSplit(totals: Pick<MacroTotals, 'protein' | 'carbs' | 'fat'>): MacroSplit {
  const proteinKcal = totals.protein * MACRO_KCAL_PER_G.protein;
  const carbsKcal = totals.carbs * MACRO_KCAL_PER_G.carbs;
  const fatKcal = totals.fat * MACRO_KCAL_PER_G.fat;
  const totalKcal = proteinKcal + carbsKcal + fatKcal;
  const pct = (kcal: number): number => (totalKcal > 0 ? Math.round((kcal / totalKcal) * 100) : 0);
  return {
    protein: { grams: totals.protein, kcal: proteinKcal, pct: pct(proteinKcal) },
    carbs: { grams: totals.carbs, kcal: carbsKcal, pct: pct(carbsKcal) },
    fat: { grams: totals.fat, kcal: fatKcal, pct: pct(fatKcal) },
  };
}

/** "320 kcal remaining" under target, "150 kcal over" over it — spec 4.8's deficit/surplus figure. */
export function formatDeficit(consumedKcal: number, targetKcal: number): string {
  const diff = Math.round(targetKcal - consumedKcal);
  return diff >= 0 ? `${diff} kcal remaining` : `${Math.abs(diff)} kcal over`;
}

/** Trailing average over up to `window` days ending at each index — the Progress chart's smoothing line (spec 4.8: "so one bad day doesn't look catastrophic in isolation"). Short leading windows (day 1, 2, ...) average over whatever's available rather than needing a full window first. */
export function rollingAverage(values: readonly number[], window: number): number[] {
  const result: number[] = [];
  for (let i = 0; i < values.length; i++) {
    const slice = values.slice(Math.max(0, i - window + 1), i + 1);
    result.push(slice.reduce((sum, v) => sum + v, 0) / slice.length);
  }
  return result;
}

export type RecentMealSummary = Pick<
  MealDoc,
  '_id' | 'label' | 'name' | 'kind' | 'volumeMl' | 'calories' | 'protein' | 'carbs' | 'fat' | 'fibre' | 'sugar' | 'sodium' | 'saturatedFat'
>;

/**
 * Recently-logged meals collapsed to unique meals, most-recently-logged
 * first — the meal logger's "Recent" quick-pick row. Deduplicates by name
 * when a meal has one (that's the identity the user actually recalls a
 * meal by — "Chicken & Rice" — regardless of small day-to-day calorie
 * variance), falling back to label + macros for quick-add entries that
 * were never given a name. `meals` must already be most-recent-first
 * (getRecentMeals() returns them that way). Keeps the representative
 * meal's own `_id` so "remove from Recent" (long-press) can delete that
 * exact logged entry rather than guessing which of several same-named
 * meals was meant.
 */
export function dedupeRecentMeals(meals: readonly MealDoc[], limit: number): RecentMealSummary[] {
  const seen = new Set<string>();
  const result: RecentMealSummary[] = [];
  for (const m of meals) {
    const key = m.name.trim()
      ? `name:${m.name.trim().toLowerCase()}`
      : `label:${m.label.toLowerCase()}|${m.calories}|${m.protein}|${m.carbs}|${m.fat}`;
    if (seen.has(key)) continue;
    seen.add(key);
    result.push({
      _id: m._id,
      label: m.label,
      name: m.name,
      kind: m.kind,
      volumeMl: m.volumeMl,
      calories: m.calories,
      protein: m.protein,
      carbs: m.carbs,
      fat: m.fat,
      fibre: m.fibre,
      sugar: m.sugar,
      sodium: m.sodium,
      saturatedFat: m.saturatedFat,
    });
    if (result.length >= limit) break;
  }
  return result;
}

/** Consumed minus estimated cardio burn — context only, never subtracted from the deficit calc by default (spec 4.8: subtracting exercise calories from a target is a common nutrition-tracking mistake). */
export function computeNetCalories(consumedKcal: number, cardioBurnKcal: number): number {
  return Math.round(consumedKcal - cardioBurnKcal);
}
