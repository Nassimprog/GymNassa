import type { Equipment, MuscleCategory } from '../schema';

// Starter exercise library (spec 4.2 / build order step 1). Muscle
// references are short taxonomy IDs (see muscles.ts); seed.ts prefixes them
// with `muscle:` and derives each exercise's `category` from the primary
// muscle's category when writing the docs.
//
// Every exercise has at least one primary muscle. Compound (multi-joint)
// lifts carry 2-4 secondary muscles reflecting their real synergists/
// stabilizers per standard exercise-science consensus; single-joint
// isolation moves are intentionally left with 0-1 secondary, since padding
// an isolation move's secondary list to hit a count would misrepresent it.
// Deadlift is the one exercise with multiple co-equal primary movers
// (erectors, glutes, hamstrings are all genuine prime movers of a hip
// hinge+lockout, not one "main" muscle with the others merely assisting).
export interface ExerciseSeed {
  id: string;
  name: string;
  primaryMuscles: string[];
  secondaryMuscles: string[];
  category: MuscleCategory;
  equipment: Equipment;
  isCardio: boolean;
}

export const EXERCISE_SEED: ExerciseSeed[] = [
  // --- Push ---
  { id: 'barbell-bench-press', name: 'Bench Press (Barbell)', primaryMuscles: ['chest-mid'], secondaryMuscles: ['triceps-lateral-head', 'triceps-long-head', 'delts-front'], category: 'push', equipment: 'barbell', isCardio: false },
  { id: 'incline-barbell-bench-press', name: 'Incline Bench Press (Barbell)', primaryMuscles: ['chest-upper'], secondaryMuscles: ['delts-front', 'triceps-lateral-head', 'triceps-long-head'], category: 'push', equipment: 'barbell', isCardio: false },
  { id: 'incline-db-press', name: 'Incline Dumbbell Press', primaryMuscles: ['chest-upper'], secondaryMuscles: ['delts-front', 'triceps-lateral-head', 'triceps-long-head'], category: 'push', equipment: 'dumbbell', isCardio: false },
  { id: 'flat-db-press', name: 'Flat Dumbbell Press', primaryMuscles: ['chest-mid'], secondaryMuscles: ['triceps-lateral-head', 'triceps-long-head', 'delts-front'], category: 'push', equipment: 'dumbbell', isCardio: false },
  { id: 'decline-db-press', name: 'Decline Dumbbell Press', primaryMuscles: ['chest-lower'], secondaryMuscles: ['triceps-lateral-head', 'triceps-long-head', 'delts-front'], category: 'push', equipment: 'dumbbell', isCardio: false },
  { id: 'overhead-press-barbell', name: 'Overhead Press (Barbell)', primaryMuscles: ['delts-front'], secondaryMuscles: ['triceps-long-head', 'triceps-lateral-head', 'delts-side', 'traps-upper'], category: 'push', equipment: 'barbell', isCardio: false },
  { id: 'seated-db-shoulder-press', name: 'Seated Dumbbell Shoulder Press', primaryMuscles: ['delts-front'], secondaryMuscles: ['delts-side', 'triceps-long-head', 'triceps-lateral-head'], category: 'push', equipment: 'dumbbell', isCardio: false },
  { id: 'arnold-press', name: 'Arnold Press', primaryMuscles: ['delts-front'], secondaryMuscles: ['delts-side', 'triceps-long-head', 'triceps-lateral-head'], category: 'push', equipment: 'dumbbell', isCardio: false },
  { id: 'lateral-raise', name: 'Lateral Raise', primaryMuscles: ['delts-side'], secondaryMuscles: ['traps-upper'], category: 'push', equipment: 'dumbbell', isCardio: false },
  { id: 'front-raise', name: 'Front Raise', primaryMuscles: ['delts-front'], secondaryMuscles: [], category: 'push', equipment: 'dumbbell', isCardio: false },
  { id: 'cable-chest-fly', name: 'Cable Chest Fly', primaryMuscles: ['chest-mid'], secondaryMuscles: ['delts-front'], category: 'push', equipment: 'cable', isCardio: false },
  { id: 'pec-deck-fly', name: 'Pec Deck Fly', primaryMuscles: ['chest-mid'], secondaryMuscles: ['delts-front'], category: 'push', equipment: 'machine', isCardio: false },
  { id: 'chest-dips', name: 'Dips (Chest)', primaryMuscles: ['chest-lower'], secondaryMuscles: ['triceps-lateral-head', 'triceps-long-head', 'delts-front'], category: 'push', equipment: 'bodyweight', isCardio: false },
  { id: 'close-grip-bench-press', name: 'Close-Grip Bench Press', primaryMuscles: ['triceps-lateral-head'], secondaryMuscles: ['chest-mid', 'delts-front', 'triceps-long-head'], category: 'push', equipment: 'barbell', isCardio: false },
  { id: 'triceps-pushdown', name: 'Triceps Pushdown', primaryMuscles: ['triceps-lateral-head'], secondaryMuscles: ['triceps-long-head'], category: 'push', equipment: 'cable', isCardio: false },
  { id: 'overhead-triceps-extension', name: 'Overhead Triceps Extension', primaryMuscles: ['triceps-long-head'], secondaryMuscles: ['triceps-lateral-head'], category: 'push', equipment: 'dumbbell', isCardio: false },
  { id: 'skull-crushers', name: 'Skull Crushers', primaryMuscles: ['triceps-long-head'], secondaryMuscles: ['triceps-lateral-head'], category: 'push', equipment: 'barbell', isCardio: false },
  { id: 'push-up', name: 'Push-Up', primaryMuscles: ['chest-mid'], secondaryMuscles: ['triceps-lateral-head', 'triceps-long-head', 'delts-front', 'abs-rectus'], category: 'push', equipment: 'bodyweight', isCardio: false },

  // --- Pull ---
  // Multiple co-equal primaries: erectors, glutes, and hamstrings are all
  // genuine prime movers of the hinge+lockout, not one "main" muscle with
  // the others merely assisting.
  { id: 'barbell-deadlift', name: 'Deadlift (Barbell)', primaryMuscles: ['erector-spinae', 'glutes-max', 'hamstrings'], secondaryMuscles: ['lats', 'traps-upper', 'quads-vastus-lateralis', 'forearm-flexors'], category: 'pull', equipment: 'barbell', isCardio: false },
  { id: 'pull-up', name: 'Pull-Up', primaryMuscles: ['lats'], secondaryMuscles: ['biceps-long-head', 'rhomboids', 'delts-rear'], category: 'pull', equipment: 'bodyweight', isCardio: false },
  { id: 'chin-up', name: 'Chin-Up', primaryMuscles: ['lats'], secondaryMuscles: ['biceps-short-head', 'biceps-long-head', 'rhomboids', 'delts-rear'], category: 'pull', equipment: 'bodyweight', isCardio: false },
  { id: 'lat-pulldown', name: 'Lat Pulldown', primaryMuscles: ['lats'], secondaryMuscles: ['biceps-long-head', 'rhomboids', 'delts-rear'], category: 'pull', equipment: 'cable', isCardio: false },
  { id: 'seated-cable-row', name: 'Seated Cable Row', primaryMuscles: ['rhomboids', 'lats'], secondaryMuscles: ['traps-mid-lower', 'biceps-long-head'], category: 'pull', equipment: 'cable', isCardio: false },
  { id: 'bent-over-barbell-row', name: 'Barbell Row (Bent-Over)', primaryMuscles: ['lats'], secondaryMuscles: ['rhomboids', 'traps-mid-lower', 'biceps-long-head', 'delts-rear'], category: 'pull', equipment: 'barbell', isCardio: false },
  { id: 'pendlay-row', name: 'Pendlay Row', primaryMuscles: ['lats'], secondaryMuscles: ['rhomboids', 'traps-mid-lower', 'biceps-long-head'], category: 'pull', equipment: 'barbell', isCardio: false },
  { id: 't-bar-row', name: 'T-Bar Row', primaryMuscles: ['lats'], secondaryMuscles: ['rhomboids', 'traps-mid-lower', 'biceps-long-head'], category: 'pull', equipment: 'machine', isCardio: false },
  { id: 'single-arm-db-row', name: 'Single-Arm Dumbbell Row', primaryMuscles: ['lats'], secondaryMuscles: ['rhomboids', 'biceps-long-head', 'delts-rear'], category: 'pull', equipment: 'dumbbell', isCardio: false },
  { id: 'face-pull', name: 'Face Pull', primaryMuscles: ['delts-rear'], secondaryMuscles: ['traps-mid-lower', 'rhomboids'], category: 'pull', equipment: 'cable', isCardio: false },
  { id: 'rear-delt-fly', name: 'Rear Delt Fly', primaryMuscles: ['delts-rear'], secondaryMuscles: ['traps-mid-lower', 'rhomboids'], category: 'pull', equipment: 'dumbbell', isCardio: false },
  { id: 'barbell-curl', name: 'Barbell Curl', primaryMuscles: ['biceps-short-head', 'biceps-long-head'], secondaryMuscles: ['brachialis'], category: 'pull', equipment: 'barbell', isCardio: false },
  { id: 'dumbbell-curl', name: 'Dumbbell Curl', primaryMuscles: ['biceps-long-head', 'biceps-short-head'], secondaryMuscles: ['brachialis'], category: 'pull', equipment: 'dumbbell', isCardio: false },
  { id: 'hammer-curl', name: 'Hammer Curl', primaryMuscles: ['brachialis'], secondaryMuscles: ['biceps-long-head', 'forearm-flexors'], category: 'pull', equipment: 'dumbbell', isCardio: false },
  { id: 'preacher-curl', name: 'Preacher Curl', primaryMuscles: ['biceps-short-head'], secondaryMuscles: ['brachialis'], category: 'pull', equipment: 'barbell', isCardio: false },
  { id: 'cable-curl', name: 'Cable Curl', primaryMuscles: ['biceps-long-head'], secondaryMuscles: ['biceps-short-head'], category: 'pull', equipment: 'cable', isCardio: false },
  { id: 'barbell-shrug', name: 'Shrugs (Barbell)', primaryMuscles: ['traps-upper'], secondaryMuscles: [], category: 'pull', equipment: 'barbell', isCardio: false },

  // --- Legs ---
  // Quad-dominant compound exercises list all quad heads as primary because
  // all heads fire together in compound knee extension. Listing a single
  // head would highlight a thin strip on the body diagram instead of the
  // full thigh.
  { id: 'back-squat', name: 'Back Squat (Barbell)', primaryMuscles: ['quads-vastus-lateralis', 'quads-rectus-femoris', 'quads-vastus-medialis'], secondaryMuscles: ['glutes-max', 'hamstrings', 'erector-spinae'], category: 'legs', equipment: 'barbell', isCardio: false },
  { id: 'front-squat', name: 'Front Squat', primaryMuscles: ['quads-rectus-femoris', 'quads-vastus-lateralis', 'quads-vastus-medialis'], secondaryMuscles: ['glutes-max', 'erector-spinae'], category: 'legs', equipment: 'barbell', isCardio: false },
  { id: 'leg-press', name: 'Leg Press', primaryMuscles: ['quads-vastus-lateralis', 'quads-rectus-femoris', 'quads-vastus-medialis'], secondaryMuscles: ['glutes-max', 'hamstrings'], category: 'legs', equipment: 'machine', isCardio: false },
  { id: 'romanian-deadlift', name: 'Romanian Deadlift', primaryMuscles: ['hamstrings'], secondaryMuscles: ['glutes-max', 'erector-spinae', 'adductors'], category: 'legs', equipment: 'barbell', isCardio: false },
  { id: 'bulgarian-split-squat', name: 'Bulgarian Split Squat', primaryMuscles: ['quads-vastus-medialis', 'quads-vastus-lateralis', 'quads-rectus-femoris'], secondaryMuscles: ['glutes-max', 'hamstrings'], category: 'legs', equipment: 'dumbbell', isCardio: false },
  { id: 'walking-lunge', name: 'Walking Lunge', primaryMuscles: ['quads-vastus-lateralis', 'quads-rectus-femoris', 'quads-vastus-medialis'], secondaryMuscles: ['glutes-max', 'hamstrings'], category: 'legs', equipment: 'dumbbell', isCardio: false },
  { id: 'leg-extension', name: 'Leg Extension', primaryMuscles: ['quads-rectus-femoris', 'quads-vastus-lateralis', 'quads-vastus-medialis'], secondaryMuscles: [], category: 'legs', equipment: 'machine', isCardio: false },
  { id: 'lying-leg-curl', name: 'Leg Curl (Lying)', primaryMuscles: ['hamstrings'], secondaryMuscles: ['calves-gastrocnemius'], category: 'legs', equipment: 'machine', isCardio: false },
  { id: 'hip-thrust', name: 'Hip Thrust', primaryMuscles: ['glutes-max'], secondaryMuscles: ['hamstrings', 'adductors'], category: 'legs', equipment: 'barbell', isCardio: false },
  { id: 'glute-bridge', name: 'Glute Bridge', primaryMuscles: ['glutes-max'], secondaryMuscles: ['hamstrings'], category: 'legs', equipment: 'bodyweight', isCardio: false },
  { id: 'standing-calf-raise', name: 'Standing Calf Raise', primaryMuscles: ['calves-gastrocnemius'], secondaryMuscles: ['calves-soleus'], category: 'legs', equipment: 'machine', isCardio: false },
  { id: 'seated-calf-raise', name: 'Seated Calf Raise', primaryMuscles: ['calves-soleus'], secondaryMuscles: ['calves-gastrocnemius'], category: 'legs', equipment: 'machine', isCardio: false },
  // 'abductors' maps to gluteus medius (the actual prime mover of hip
  // abduction), so no separate 'glutes-med' secondary is needed.
  { id: 'hip-abduction-machine', name: 'Hip Abduction Machine', primaryMuscles: ['abductors'], secondaryMuscles: [], category: 'legs', equipment: 'machine', isCardio: false },
  { id: 'hip-adduction-machine', name: 'Hip Adduction Machine', primaryMuscles: ['adductors'], secondaryMuscles: [], category: 'legs', equipment: 'machine', isCardio: false },
  { id: 'goblet-squat', name: 'Goblet Squat', primaryMuscles: ['quads-vastus-medialis', 'quads-vastus-lateralis', 'quads-rectus-femoris'], secondaryMuscles: ['glutes-max', 'hamstrings'], category: 'legs', equipment: 'dumbbell', isCardio: false },
  { id: 'cossack-squat', name: 'Cossack Squat', primaryMuscles: ['adductors'], secondaryMuscles: ['quads-vastus-medialis', 'glutes-med'], category: 'legs', equipment: 'bodyweight', isCardio: false },

  // --- Other (core, forearms, neck) ---
  { id: 'plank', name: 'Plank', primaryMuscles: ['abs-rectus'], secondaryMuscles: ['obliques', 'erector-spinae'], category: 'other', equipment: 'bodyweight', isCardio: false },
  { id: 'hanging-leg-raise', name: 'Hanging Leg Raise', primaryMuscles: ['abs-rectus'], secondaryMuscles: ['hip-flexors', 'obliques', 'forearm-flexors'], category: 'other', equipment: 'bodyweight', isCardio: false },
  { id: 'cable-crunch', name: 'Cable Crunch', primaryMuscles: ['abs-rectus'], secondaryMuscles: [], category: 'other', equipment: 'cable', isCardio: false },
  { id: 'russian-twist', name: 'Russian Twist', primaryMuscles: ['obliques'], secondaryMuscles: ['abs-rectus'], category: 'other', equipment: 'bodyweight', isCardio: false },
  { id: 'ab-wheel-rollout', name: 'Ab Wheel Rollout', primaryMuscles: ['abs-rectus'], secondaryMuscles: ['obliques', 'lats', 'delts-front'], category: 'other', equipment: 'other', isCardio: false },
  { id: 'farmers-carry', name: "Farmer's Carry", primaryMuscles: ['forearm-flexors'], secondaryMuscles: ['traps-upper', 'abs-rectus', 'obliques'], category: 'other', equipment: 'dumbbell', isCardio: false },
  { id: 'wrist-curl', name: 'Wrist Curl', primaryMuscles: ['forearm-flexors'], secondaryMuscles: [], category: 'other', equipment: 'barbell', isCardio: false },
  { id: 'reverse-wrist-curl', name: 'Reverse Wrist Curl', primaryMuscles: ['forearm-extensors'], secondaryMuscles: [], category: 'other', equipment: 'barbell', isCardio: false },
  { id: 'back-extension', name: 'Back Extension', primaryMuscles: ['erector-spinae'], secondaryMuscles: ['glutes-max', 'hamstrings'], category: 'other', equipment: 'machine', isCardio: false },
  { id: 'cable-woodchopper', name: 'Cable Woodchopper', primaryMuscles: ['obliques'], secondaryMuscles: ['abs-rectus', 'delts-front'], category: 'other', equipment: 'cable', isCardio: false },

  // --- Cardio (conditioning moves logged as sets/reps rather than intervals) ---
  // 'cardio-system' stays in primaryMuscles (keeps them under Browse >
  // Cardio > Heart & lungs) but has no body-muscles SVG region, so each
  // move also gets its standout muscle promoted to primary alongside it
  // so the diagram actually highlights what's driving the movement.
  { id: 'jump-rope', name: 'Jump Rope', primaryMuscles: ['cardio-system', 'calves-gastrocnemius'], secondaryMuscles: ['calves-soleus'], category: 'cardio', equipment: 'other', isCardio: true },
  { id: 'burpees', name: 'Burpees', primaryMuscles: ['cardio-system', 'quads-rectus-femoris'], secondaryMuscles: ['chest-mid', 'delts-front', 'abs-rectus'], category: 'cardio', equipment: 'bodyweight', isCardio: true },
  { id: 'mountain-climbers', name: 'Mountain Climbers', primaryMuscles: ['cardio-system', 'abs-rectus'], secondaryMuscles: ['hip-flexors', 'quads-rectus-femoris', 'delts-front'], category: 'cardio', equipment: 'bodyweight', isCardio: true },
  { id: 'box-jump', name: 'Box Jump', primaryMuscles: ['cardio-system', 'quads-vastus-lateralis'], secondaryMuscles: ['glutes-max', 'calves-gastrocnemius'], category: 'cardio', equipment: 'other', isCardio: true },
  { id: 'battle-ropes', name: 'Battle Ropes', primaryMuscles: ['cardio-system', 'delts-side'], secondaryMuscles: ['delts-front', 'forearm-flexors', 'abs-rectus'], category: 'cardio', equipment: 'other', isCardio: true },
  { id: 'sled-push', name: 'Sled Push', primaryMuscles: ['cardio-system', 'quads-vastus-lateralis'], secondaryMuscles: ['glutes-max', 'calves-gastrocnemius'], category: 'cardio', equipment: 'other', isCardio: true },
];