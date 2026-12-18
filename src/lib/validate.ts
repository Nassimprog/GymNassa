// Client-side bounds for user-entered numbers (spec 3.5). Gym context: wide
// enough for any real lift/interval, tight enough to catch fat-finger input.
export const BOUNDS = {
  weightKg: { min: 0, max: 500 },
  reps: { min: 0, max: 100 },
  rpe: { min: 1, max: 10 },
  repRangeReps: { min: 1, max: 50 },
  speedKmh: { min: 0, max: 40 },
  minutes: { min: 1, max: 300 },
  bodyWeightKg: { min: 30, max: 300 },
  heightCm: { min: 100, max: 250 },
  systolic: { min: 70, max: 250 },
  diastolic: { min: 40, max: 150 },
  restingHr: { min: 30, max: 220 },
  // Body measurements (circumferences), all in cm regardless of display unit.
  waistCm: { min: 40, max: 200 },
  hipsCm: { min: 40, max: 200 },
  chestCm: { min: 40, max: 200 },
  armCm: { min: 10, max: 70 },
  thighCm: { min: 20, max: 100 },
  restTimerSeconds: { min: 10, max: 600 },
  // Nutrition (spec 4.8) — exact bounds the spec calls for, plus a
  // reasonable range for age (not spec'd numerically, just "required for
  // BMR calculation") and TDEE/calorie target (loose — these are either
  // computed or a deliberately-entered override, not something to
  // second-guess with a tight ceiling).
  age: { min: 13, max: 100 },
  calories: { min: 0, max: 5000 },
  proteinG: { min: 0, max: 500 },
  carbsG: { min: 0, max: 500 },
  fatG: { min: 0, max: 500 },
  fibreG: { min: 0, max: 200 },
  sugarG: { min: 0, max: 200 },
  sodiumMg: { min: 0, max: 10000 },
  volumeMl: { min: 0, max: 5000 },
  supplementAmount: { min: 0, max: 100000 },
  tdeeKcal: { min: 800, max: 6000 },
} as const;

export function clamp(value: number, min: number, max: number): number {
  if (Number.isNaN(value)) return min;
  return Math.min(max, Math.max(min, value));
}

/**
 * A logged set must have a real weight and rep count — 0kg or 0 reps isn't
 * a set, it's an empty submission. (Bodyweight exercises still need *some*
 * nonzero weight entered; there's no separate "no load" path.)
 */
export function canLogSet(weightKg: number, reps: number): boolean {
  return weightKg > 0 && reps > 0;
}
