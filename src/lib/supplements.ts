// Supplements: what one dose contains, how it reads, and logging it. Shared by
// the Supplements card on the meal screen and the PT's tools, so a dose logged
// either way is the same entry.
import { saveMeal } from './db/queries';
import { formatDose, nowTimeStr, round1, todayStr } from './format';
import { SUPPLEMENT_LABEL } from './nutrition';
import { BOUNDS } from './validate';
import type { MealDoc, SupplementDoc, SupplementExtraKey } from './db/schema';

// What else can go in one dose, e.g. creatine in a protein shake. The first
// four are kept on the supplement only; sugar, fibre and sodium are meal
// fields, so they count in the day's totals.
export type BlendMacroKey = 'sugar' | 'fibre' | 'sodium';
export type BlendKey = SupplementExtraKey | BlendMacroKey;

export interface BlendItem {
  key: BlendKey;
  label: string;
  unit: 'g' | 'mg';
  bounds: { min: number; max: number };
}

const EXTRA_G = { min: 0, max: 200 };

export const BLEND: readonly BlendItem[] = [
  { key: 'creatine', label: 'Creatine', unit: 'g', bounds: EXTRA_G },
  { key: 'bcaa', label: 'BCAA', unit: 'g', bounds: EXTRA_G },
  { key: 'glutamine', label: 'Glutamine', unit: 'g', bounds: EXTRA_G },
  { key: 'collagen', label: 'Collagen', unit: 'g', bounds: EXTRA_G },
  { key: 'sugar', label: 'Sugar', unit: 'g', bounds: BOUNDS.sugarG },
  { key: 'fibre', label: 'Fibre', unit: 'g', bounds: BOUNDS.fibreG },
  { key: 'sodium', label: 'Sodium', unit: 'mg', bounds: BOUNDS.sodiumMg },
];

const MACRO_KEYS: readonly BlendKey[] = ['sugar', 'fibre', 'sodium'];

export function isBlendMacro(k: BlendKey): k is BlendMacroKey {
  return MACRO_KEYS.includes(k);
}

export function blendValue(s: SupplementDoc, k: BlendKey): number | null {
  return isBlendMacro(k) ? s[k] : (s.extras?.[k] ?? null);
}

/** Nothing filled in at all: there's nothing to log until the user says what one dose is. */
export function isEmptySupplement(s: SupplementDoc): boolean {
  if (s.amount || s.serving || s.calories || s.protein || s.carbs || s.fat) return false;
  return BLEND.every((b) => !blendValue(s, b.key));
}

/** "1 scoop · creatine 5 g": the dose, then whatever else is in it. */
export function doseText(s: SupplementDoc): string {
  const parts = [formatDose(s)];
  for (const b of BLEND) {
    const v = blendValue(s, b.key);
    if (v) parts.push(`${b.key === 'bcaa' ? b.label : b.label.toLowerCase()} ${round1(v)} ${b.unit}`);
  }
  return parts.filter(Boolean).join(' · ');
}

/** The second line on a card chip: the dose, or failing that what it counts for. */
export function chipLine(s: SupplementDoc): string {
  const dose = formatDose(s);
  if (dose) return dose;
  if (s.calories) return `${round1(s.calories)} kcal`;
  if (s.protein) return `${round1(s.protein)} g protein`;
  return doseText(s);
}

/** One dose, logged as a meal labelled "Supplement", exactly as a tap on the card does. */
export function logSupplement(s: SupplementDoc, date: string = todayStr(), time: string = nowTimeStr()): Promise<MealDoc> {
  return saveMeal({
    date,
    time,
    label: SUPPLEMENT_LABEL,
    name: s.name,
    kind: 'food',
    volumeMl: null,
    calories: s.calories,
    protein: s.protein,
    carbs: s.carbs,
    fat: s.fat,
    fibre: s.fibre,
    sugar: s.sugar,
    sodium: s.sodium,
    saturatedFat: null,
    notes: doseText(s),
  });
}
