import type { MuscleCategory } from '../schema';

// Seed muscle taxonomy (spec 4.1). Groups nest heads (e.g. delts →
// front/side/rear); each head carries its own training category since a
// group can span push/pull (delts: front+side push, rear pull).
// svgIds are body-muscles (npm) muscle IDs — see MUSCLE_MAP in that
// package for the full list. The library's anatomy is coarser than this
// taxonomy in a few places (no separate "mid chest", no rhomboid or
// brachialis region, one triceps "medial head" id missing, quad heads
// collapsed into one region), so several entries here intentionally map
// to more than one library ID, or to the closest anatomical neighbour —
// documented per entry below.
export interface MuscleSeed {
  id: string;
  name: string;
  group: string;
  groupName: string;
  category: MuscleCategory;
  svgIds: string[];
}

function bilateral(base: string): string[] {
  return [`${base}-left`, `${base}-right`];
}

export const MUSCLE_SEED: MuscleSeed[] = [
  // --- Push ---
  { id: 'chest-upper', name: 'Upper chest', group: 'chest', groupName: 'Chest', category: 'push', svgIds: bilateral('chest-upper') },
  // No "mid chest" region in the library — lights up the whole pec (upper + lower) as the closest available approximation.
  { id: 'chest-mid', name: 'Mid chest', group: 'chest', groupName: 'Chest', category: 'push', svgIds: [...bilateral('chest-upper'), ...bilateral('chest-lower')] },
  { id: 'chest-lower', name: 'Lower chest', group: 'chest', groupName: 'Chest', category: 'push', svgIds: bilateral('chest-lower') },
  { id: 'delts-front', name: 'Front delt', group: 'delts', groupName: 'Shoulders', category: 'push', svgIds: bilateral('shoulder-front') },
  { id: 'delts-side', name: 'Side delt', group: 'delts', groupName: 'Shoulders', category: 'push', svgIds: bilateral('shoulder-side') },
  { id: 'triceps-long-head', name: 'Long head', group: 'triceps', groupName: 'Triceps', category: 'push', svgIds: bilateral('triceps-long') },
  { id: 'triceps-lateral-head', name: 'Lateral head', group: 'triceps', groupName: 'Triceps', category: 'push', svgIds: bilateral('triceps-lateral') },
  // No medial-head region in the library — approximated with both visible triceps heads.
  { id: 'triceps-medial-head', name: 'Medial head', group: 'triceps', groupName: 'Triceps', category: 'push', svgIds: [...bilateral('triceps-lateral'), ...bilateral('triceps-long')] },

  // --- Pull ---
  { id: 'lats', name: 'Lats', group: 'back', groupName: 'Back', category: 'pull', svgIds: [...bilateral('lats-upper'), ...bilateral('lats-mid'), ...bilateral('lats-lower')] },
  { id: 'traps-upper', name: 'Upper traps', group: 'back', groupName: 'Back', category: 'pull', svgIds: bilateral('traps-upper') },
  { id: 'traps-mid-lower', name: 'Mid/lower traps', group: 'back', groupName: 'Back', category: 'pull', svgIds: [...bilateral('traps-mid'), ...bilateral('traps-lower')] },
  // No rhomboid region in the library — mid traps is the closest anatomical neighbour (rhomboids sit just beneath it).
  { id: 'rhomboids', name: 'Rhomboids', group: 'back', groupName: 'Back', category: 'pull', svgIds: bilateral('traps-mid') },
  { id: 'delts-rear', name: 'Rear delt', group: 'delts', groupName: 'Shoulders', category: 'pull', svgIds: bilateral('deltoid-rear') },
  // The library has one undivided "biceps" region — both heads map to it.
  { id: 'biceps-long-head', name: 'Long head', group: 'biceps', groupName: 'Biceps', category: 'pull', svgIds: bilateral('biceps') },
  { id: 'biceps-short-head', name: 'Short head', group: 'biceps', groupName: 'Biceps', category: 'pull', svgIds: bilateral('biceps') },
  // No distinct brachialis region — bundled with biceps, same as most simplified body maps.
  { id: 'brachialis', name: 'Brachialis', group: 'biceps', groupName: 'Biceps', category: 'pull', svgIds: bilateral('biceps') },

  // --- Legs ---
  // The library has one undivided "quads" region — all three heads map to it.
  { id: 'quads-rectus-femoris', name: 'Rectus femoris', group: 'quads', groupName: 'Quads', category: 'legs', svgIds: bilateral('quads') },
  { id: 'quads-vastus-lateralis', name: 'Vastus lateralis', group: 'quads', groupName: 'Quads', category: 'legs', svgIds: bilateral('quads') },
  { id: 'quads-vastus-medialis', name: 'Vastus medialis', group: 'quads', groupName: 'Quads', category: 'legs', svgIds: bilateral('quads') },
  { id: 'hamstrings', name: 'Hamstrings', group: 'hamstrings', groupName: 'Hamstrings', category: 'legs', svgIds: [...bilateral('hamstrings-lateral'), ...bilateral('hamstrings-medial')] },
  { id: 'glutes-max', name: 'Glute max', group: 'glutes', groupName: 'Glutes', category: 'legs', svgIds: bilateral('gluteus-maximus') },
  { id: 'glutes-med', name: 'Glute medius', group: 'glutes', groupName: 'Glutes', category: 'legs', svgIds: bilateral('gluteus-medius') },
  { id: 'calves-gastrocnemius', name: 'Gastrocnemius', group: 'calves', groupName: 'Calves', category: 'legs', svgIds: [...bilateral('calves-gastroc-lateral'), ...bilateral('calves-gastroc-medial')] },
  { id: 'calves-soleus', name: 'Soleus', group: 'calves', groupName: 'Calves', category: 'legs', svgIds: bilateral('calves-soleus') },
  { id: 'adductors', name: 'Adductors', group: 'hips', groupName: 'Hips', category: 'legs', svgIds: bilateral('adductors') },
  // No abductor region — glute medius is the actual primary hip abductor anatomically, not just a stand-in.
  { id: 'abductors', name: 'Abductors', group: 'hips', groupName: 'Hips', category: 'legs', svgIds: bilateral('gluteus-medius') },
  { id: 'hip-flexors', name: 'Hip flexors', group: 'hips', groupName: 'Hips', category: 'legs', svgIds: bilateral('hip-flexor') },

  // --- Cardio ---
  // No cardiovascular region in a muscle-only body map — intentionally unmapped; cardio exercises just show an empty diagram.
  { id: 'cardio-system', name: 'Heart & lungs', group: 'cardio', groupName: 'Cardiovascular', category: 'cardio', svgIds: [] },

  // --- Other (core, forearms, neck, mobility) ---
  { id: 'abs-rectus', name: 'Rectus abdominis', group: 'core', groupName: 'Core', category: 'other', svgIds: [...bilateral('abs-upper'), ...bilateral('abs-lower')] },
  { id: 'obliques', name: 'Obliques', group: 'core', groupName: 'Core', category: 'other', svgIds: bilateral('obliques') },
  { id: 'erector-spinae', name: 'Erector spinae', group: 'core', groupName: 'Core', category: 'other', svgIds: bilateral('lower-back-erectors') },
  { id: 'forearm-flexors', name: 'Forearm flexors', group: 'forearms', groupName: 'Forearms', category: 'other', svgIds: bilateral('forearm-flexors') },
  { id: 'forearm-extensors', name: 'Forearm extensors', group: 'forearms', groupName: 'Forearms', category: 'other', svgIds: bilateral('forearm-extensors') },
  { id: 'neck', name: 'Neck', group: 'neck', groupName: 'Neck', category: 'other', svgIds: bilateral('neck') },
];
