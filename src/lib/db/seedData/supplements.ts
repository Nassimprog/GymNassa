import type { SupplementUnit } from '../schema';

// The Supplements card on the meal screen starts with just these two, empty:
// a name and the unit they're usually measured in. Amounts, calories and the
// rest depend on the product and are for the user to fill in (the first tap on
// an empty one asks). Everything else on the card is the user's own.
export interface SupplementSeed {
  id: string;
  name: string;
  unit: SupplementUnit;
}

/**
 * Bump when the starter list changes. 1 and 2 were longer lists; 3 cut it to
 * these two and retires the rest (see RETIRED_SUPPLEMENT_IDS).
 */
export const SUPPLEMENT_SEED_VERSION = 3;

export const SUPPLEMENT_SEED: SupplementSeed[] = [
  { id: 'protein-shake', name: 'Protein shake', unit: 'scoop' },
  { id: 'vitamin-d', name: 'Vitamin D3', unit: 'IU' },
];

/**
 * Names suggested while typing a new supplement, with the unit each is usually
 * measured in. Also the units for docs left over from the earlier starter lists.
 */
export const SUPPLEMENT_SUGGESTIONS: SupplementSeed[] = [
  ...SUPPLEMENT_SEED,
  { id: 'creatine', name: 'Creatine', unit: 'g' },
  { id: 'collagen', name: 'Collagen', unit: 'g' },
  { id: 'bcaa', name: 'BCAA', unit: 'g' },
  { id: 'eaa', name: 'EAA', unit: 'g' },
  { id: 'pre-workout', name: 'Pre-workout', unit: 'scoop' },
  { id: 'casein', name: 'Casein shake', unit: 'scoop' },
  { id: 'omega-3', name: 'Fish oil', unit: 'capsule' },
  { id: 'multivitamin', name: 'Multivitamin', unit: 'tablet' },
  { id: 'magnesium', name: 'Magnesium', unit: 'mg' },
  { id: 'zinc', name: 'Zinc', unit: 'mg' },
  { id: 'beta-alanine', name: 'Beta-alanine', unit: 'g' },
  { id: 'electrolytes', name: 'Electrolytes', unit: 'scoop' },
  { id: 'vitamin-b12', name: 'Vitamin B12', unit: 'µg' },
  { id: 'vitamin-k2', name: 'Vitamin K2', unit: 'µg' },
  { id: 'vitamin-c', name: 'Vitamin C', unit: 'mg' },
  { id: 'vitamin-e', name: 'Vitamin E', unit: 'IU' },
  { id: 'iron', name: 'Iron', unit: 'mg' },
  { id: 'calcium', name: 'Calcium', unit: 'mg' },
  { id: 'glutamine', name: 'Glutamine', unit: 'g' },
];

/** Starters from versions 1 and 2 that are no longer seeded. Untouched ones are removed once. */
export const RETIRED_SUPPLEMENT_IDS: string[] = SUPPLEMENT_SUGGESTIONS.filter(
  (s) => !SUPPLEMENT_SEED.some((k) => k.id === s.id),
).map((s) => s.id);
