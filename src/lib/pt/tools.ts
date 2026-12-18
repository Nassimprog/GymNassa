// PT tool use (spec 8) — the AI proposes an action, the app parses/
// validates it into something safe to show a human, and only a user tap on
// "Confirm" (see chat.svelte.ts/PtDrawer.svelte) actually calls `execute`.
// Nothing in this file writes to PouchDB on its own; `parseToolCall` is
// pure validation + description-building, `execute` is the one function
// that touches the database, and it's never called except from the
// confirmation flow.
import {
  getAllMuscles,
  getAllExercises,
  getExercise,
  getMetric,
  getProfileSettings,
  createExercise,
  updateExercise,
  createTemplate,
  logSet,
  saveMetric,
  addRestingHrReading,
  addMarker,
  saveReferenceNotes,
  saveMeal,
  deleteMeal,
  getMealsForDate,
  saveCardioSession,
  getLatestWeightKg,
  getSupplements,
  createSupplement,
  updateSupplement,
  deleteSupplement,
  slugOf,
  type SupplementInput,
} from '../db/queries';
import { todayStr, nowTimeStr, round1, formatDose } from '../format';
import { BLEND, doseText, isBlendMacro, isEmptySupplement, logSupplement } from '../supplements';
import { SUPPLEMENT_SUGGESTIONS } from '../db/seedData/supplements';
import { BOUNDS, canLogSet, clamp } from '../validate';
import { CARDIO_MODALITY_LABELS, estimateKcal, needsSpeedInput } from '../cardio';
import {
  REP_RANGE_BY_GOAL,
  type CardioModality,
  type Equipment,
  type ExerciseDoc,
  type Goal,
  type MuscleCategory,
  type MuscleDoc,
  type SupplementDoc,
  type SupplementExtras,
  SUPPLEMENT_UNITS,
} from '../db/schema';

// --- Tool schemas, in the OpenAI format ---

export const TOOL_DEFINITIONS = [
  {
    type: 'function',
    function: {
      name: 'create_exercise',
      description:
        "Create a new exercise in the user's library, with muscle mappings so it shows correctly on the body diagram. Use this when the user asks to add an exercise that isn't already in their library.",
      parameters: {
        type: 'object',
        properties: {
          name: { type: 'string', description: 'Exercise name, e.g. "Pallof Press"' },
          category: { type: 'string', enum: ['push', 'pull', 'legs', 'cardio', 'other'] },
          equipment: {
            type: 'string',
            enum: ['barbell', 'dumbbell', 'machine', 'cable', 'bodyweight', 'kettlebell', 'other'],
          },
          primaryMuscles: {
            type: 'array',
            items: { type: 'string' },
            description: 'One or more muscle taxonomy IDs (see the muscle ID list in your instructions) — the exercise\'s main mover(s).',
          },
          secondaryMuscles: {
            type: 'array',
            items: { type: 'string' },
            description: 'Muscle taxonomy IDs for synergists/stabilisers, if any.',
          },
          repRangeMin: { type: 'number' },
          repRangeMax: { type: 'number' },
        },
        required: ['name', 'category', 'equipment', 'primaryMuscles'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'update_exercise',
      description:
        "Edit an existing exercise's name, category, equipment, muscle mappings, or rep range. Use this to fix a mistake — e.g. wrong muscles, wrong category, or a duplicate that should just be corrected — rather than creating a new exercise.",
      parameters: {
        type: 'object',
        properties: {
          exerciseName: { type: 'string', description: 'Name of the existing exercise to edit.' },
          newName: { type: 'string', description: 'New name, only if renaming.' },
          category: { type: 'string', enum: ['push', 'pull', 'legs', 'cardio', 'other'] },
          equipment: {
            type: 'string',
            enum: ['barbell', 'dumbbell', 'machine', 'cable', 'bodyweight', 'kettlebell', 'other'],
          },
          primaryMuscles: {
            type: 'array',
            items: { type: 'string' },
            description: 'Replaces the current primary muscles entirely, if given — muscle taxonomy IDs.',
          },
          secondaryMuscles: {
            type: 'array',
            items: { type: 'string' },
            description: 'Replaces the current secondary muscles entirely, if given — muscle taxonomy IDs.',
          },
          repRangeMin: { type: 'number' },
          repRangeMax: { type: 'number' },
        },
        required: ['exerciseName'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'delete_exercise',
      description:
        "Remove an exercise from the user's active library, e.g. an accidental duplicate. Past logs and personal bests for it are kept, just hidden from the active library and pickers.",
      parameters: {
        type: 'object',
        properties: {
          exerciseName: { type: 'string', description: 'Name of the exercise to remove.' },
        },
        required: ['exerciseName'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'create_template',
      description: 'Create a named workout template (a routine) from a list of exercises already in the library, referenced by name.',
      parameters: {
        type: 'object',
        properties: {
          name: { type: 'string', description: 'Template name, e.g. "Push Day A"' },
          exerciseNames: {
            type: 'array',
            items: { type: 'string' },
            description: 'Exercise names in the order they should appear, matched against the existing library.',
          },
        },
        required: ['name', 'exerciseNames'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'log_exercise',
      description: "Log a completed exercise for today, with one or more sets. Use this when the user reports a set/session they just did.",
      parameters: {
        type: 'object',
        properties: {
          exerciseName: { type: 'string', description: 'Name of an exercise already in the library.' },
          sets: {
            type: 'array',
            items: {
              type: 'object',
              properties: {
                weightKg: { type: 'number' },
                reps: { type: 'number' },
                rpe: { type: 'number', description: 'Optional, 1-10.' },
              },
              required: ['weightKg', 'reps'],
            },
          },
        },
        required: ['exerciseName', 'sets'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'log_metric',
      description: "Record body metrics for today: bodyweight, blood pressure, and/or a resting heart-rate reading. Include only the fields the user actually mentioned.",
      parameters: {
        type: 'object',
        properties: {
          weightKg: { type: 'number' },
          bloodPressureSys: { type: 'number' },
          bloodPressureDia: { type: 'number' },
          restingHr: { type: 'number' },
        },
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'log_cardio',
      description:
        "Log a cardio session for today. Needs a logged bodyweight already on file to estimate calories (same as the manual Cardio screen) — if there isn't one, ask the user to log their weight first rather than guessing.",
      parameters: {
        type: 'object',
        properties: {
          modality: { type: 'string', enum: ['treadmill', 'cycle', 'stairmaster', 'rower', 'boxing', 'bjj', 'ninjutsu', 'other'] },
          minutes: { type: 'number', description: 'Total duration.' },
          speedKmh: {
            type: 'number',
            description: 'Average speed in km/h. Not used for stairmaster, boxing, bjj or ninjutsu (pace is baked into a flat estimate) — omit it there.',
          },
        },
        required: ['modality', 'minutes'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'log_meal',
      description:
        "Log something the user ate or drank. date defaults to today and time to now if not given — never ask for them unless the user's phrasing genuinely implies a different day (e.g. 'yesterday', 'on Tuesday').",
      parameters: {
        type: 'object',
        properties: {
          date: { type: 'string', description: 'YYYY-MM-DD. Defaults to today.' },
          time: { type: 'string', description: 'HH:MM 24-hour. Defaults to the current time.' },
          mealType: { type: 'string', enum: ['Breakfast', 'Lunch', 'Dinner', 'Snack'], description: 'Defaults to Snack if unclear.' },
          name: { type: 'string', description: 'What it actually was, e.g. "Chicken & Rice". Optional but encouraged.' },
          kind: { type: 'string', enum: ['food', 'drink'], description: 'Defaults to food. Use drink for anything measured by volume (a coffee, a soda, a protein shake).' },
          volumeMl: { type: 'number', description: 'Serving size in ml — only meaningful when kind is drink, e.g. 330 for a can.' },
          calories: { type: 'number', description: 'The only required field.' },
          protein: { type: 'number' },
          carbs: { type: 'number' },
          fat: { type: 'number' },
          fibre: { type: 'number' },
          sugar: { type: 'number' },
        },
        required: ['calories'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'delete_meal',
      description:
        "Remove a previously-logged meal. Identify it by date (defaults to today if the user doesn't say otherwise — e.g. 'delete my lunch' means today's lunch) plus whatever of name/mealType narrows it down.",
      parameters: {
        type: 'object',
        properties: {
          date: { type: 'string', description: 'YYYY-MM-DD. Defaults to today.' },
          mealType: { type: 'string', enum: ['Breakfast', 'Lunch', 'Dinner', 'Snack', 'Supplement'] },
          name: { type: 'string', description: 'The meal\'s name, if it has one, e.g. "Chicken & Rice".' },
        },
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'log_supplement',
      description:
        "Log a dose of one of the user's saved supplements (the Supplements section below), exactly like tapping it on the app's Supplements card: its saved dose, calories, protein and blend are used. Use this instead of log_meal whenever what they took is on that list. date defaults to today and time to now.",
      parameters: {
        type: 'object',
        properties: {
          name: { type: 'string', description: 'The supplement\'s name as listed, e.g. "Protein shake".' },
          doses: { type: 'number', description: 'How many doses, 1 to 10. Defaults to 1.' },
          date: { type: 'string', description: 'YYYY-MM-DD. Defaults to today.' },
          time: { type: 'string', description: 'HH:MM 24-hour. Defaults to the current time.' },
        },
        required: ['name'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'save_supplement',
      description:
        "Add a supplement to the user's Supplements card, or change one already there (matched by name; only the fields given change). Use newName to rename. Never invent amounts or nutrition: use only figures the user gave you, and ask for any you need.",
      parameters: {
        type: 'object',
        properties: {
          name: { type: 'string', description: 'The supplement to change, or the name of a new one.' },
          newName: { type: 'string', description: 'Rename it to this.' },
          amount: { type: 'number', description: 'How much one dose is, in unit.' },
          unit: { type: 'string', enum: ['g', 'mg', 'µg', 'IU', 'ml', 'scoop', 'capsule', 'tablet'] },
          calories: { type: 'number', description: 'kcal in one dose.' },
          protein: { type: 'number', description: 'Grams of protein in one dose.' },
          creatine: { type: 'number', description: 'Grams of creatine in one dose, e.g. mixed into a shake. 0 removes it.' },
          bcaa: { type: 'number', description: 'Grams of BCAA in one dose. 0 removes it.' },
          glutamine: { type: 'number', description: 'Grams of glutamine in one dose. 0 removes it.' },
          collagen: { type: 'number', description: 'Grams of collagen in one dose. 0 removes it.' },
          sugar: { type: 'number', description: 'Grams of sugar in one dose. 0 removes it.' },
          fibre: { type: 'number', description: 'Grams of fibre in one dose. 0 removes it.' },
          sodium: { type: 'number', description: 'Milligrams of sodium in one dose. 0 removes it.' },
        },
        required: ['name'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'delete_supplement',
      description: "Remove a supplement from the user's Supplements card. Doses already logged stay.",
      parameters: {
        type: 'object',
        properties: {
          name: { type: 'string', description: 'The supplement\'s name as listed.' },
        },
        required: ['name'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'add_goal_line',
      description: 'Add a horizontal target line to a progress chart — either the bodyweight chart or a specific exercise\'s estimated-1RM chart.',
      parameters: {
        type: 'object',
        properties: {
          metric: { type: 'string', enum: ['bodyweight', 'est1rm'] },
          exerciseName: { type: 'string', description: 'Required when metric is "est1rm" — an exercise already in the library.' },
          targetValue: { type: 'number', description: 'Target value in kg.' },
          label: { type: 'string' },
        },
        required: ['metric', 'targetValue', 'label'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'add_event_marker',
      description: 'Add a labelled vertical marker at a date on the progress charts, e.g. "Cut started" or "New programme".',
      parameters: {
        type: 'object',
        properties: {
          date: { type: 'string', description: 'YYYY-MM-DD' },
          label: { type: 'string' },
        },
        required: ['date', 'label'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'save_reference_notes',
      description:
        'Replace your persistent reference notes (read at the start of every session) with new content. This is a full replace, not an append — consolidate anything from the old notes worth keeping into the new content yourself before calling this.',
      parameters: {
        type: 'object',
        properties: {
          content: { type: 'string', description: 'The complete new notes content, max ~1500 characters.' },
        },
        required: ['content'],
      },
    },
  },
] as const;

export type ToolName = (typeof TOOL_DEFINITIONS)[number]['function']['name'];

export function isToolName(name: string): name is ToolName {
  return TOOL_DEFINITIONS.some((t) => t.function.name === name);
}

/** The muscle-ID vocabulary embedded in the system prompt so the model has a closed set of real IDs to pick from (spec 8: "select from the muscle taxonomy"). */
export function formatMuscleVocabulary(muscles: MuscleDoc[]): string {
  return muscles.map((m) => `- ${slugOf(m._id)}: ${m.name} (${m.groupName})`).join('\n');
}

export interface ParsedToolCall {
  description: string;
  execute: () => Promise<string>;
}

export type ParseResult = { ok: true; call: ParsedToolCall } | { ok: false; error: string };

interface ToolContext {
  muscles: MuscleDoc[];
  exercises: { id: string; name: string; category: MuscleCategory }[];
  goal: Goal;
}

function asString(v: unknown): string | null {
  return typeof v === 'string' && v.trim() ? v.trim() : null;
}
function asNumber(v: unknown): number | null {
  const n = typeof v === 'number' ? v : typeof v === 'string' ? Number(v) : NaN;
  return Number.isFinite(n) ? n : null;
}
function asStringArray(v: unknown): string[] {
  return Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : [];
}

/** Exact-name matches first (there may be more than one — this is precisely the "accidental duplicate" case), falling back to substring matches. */
function findExercises(ctx: ToolContext, name: string): ToolContext['exercises'] {
  const target = name.trim().toLowerCase();
  const exact = ctx.exercises.filter((e) => e.name.toLowerCase() === target);
  if (exact.length > 0) return exact;
  return ctx.exercises.filter((e) => e.name.toLowerCase().includes(target));
}

function findExercise(ctx: ToolContext, name: string): { id: string; name: string } | null {
  return findExercises(ctx, name)[0] ?? null;
}

const CATEGORIES: MuscleCategory[] = ['push', 'pull', 'legs', 'cardio', 'other'];
const EQUIPMENT: Equipment[] = ['barbell', 'dumbbell', 'machine', 'cable', 'bodyweight', 'kettlebell', 'other'];
const MEAL_TYPES = ['Breakfast', 'Lunch', 'Dinner', 'Snack'] as const;
const CARDIO_MODALITIES: CardioModality[] = ['treadmill', 'cycle', 'stairmaster', 'rower', 'boxing', 'bjj', 'ninjutsu', 'other'];

function parseCreateExercise(args: Record<string, unknown>, ctx: ToolContext): ParseResult {
  const name = asString(args.name);
  if (!name) return { ok: false, error: 'create_exercise needs a name.' };

  const categoryRaw = asString(args.category)?.toLowerCase();
  const category = CATEGORIES.find((c) => c === categoryRaw);
  if (!category) return { ok: false, error: `create_exercise: "${args.category}" isn't a valid category (push/pull/legs/cardio/other).` };

  const equipmentRaw = asString(args.equipment)?.toLowerCase();
  const equipment: Equipment = EQUIPMENT.find((e) => e === equipmentRaw) ?? 'other';

  const muscleBySlug = new Map(ctx.muscles.map((m) => [slugOf(m._id), m]));
  const resolveMuscleIds = (raw: unknown): { ids: string[]; names: string[] } => {
    const ids: string[] = [];
    const names: string[] = [];
    for (const slug of asStringArray(raw)) {
      const m = muscleBySlug.get(slug);
      if (m) {
        ids.push(m._id);
        names.push(m.name);
      }
    }
    return { ids, names };
  };

  const primary = resolveMuscleIds(args.primaryMuscles);
  if (primary.ids.length === 0) {
    return { ok: false, error: 'create_exercise: none of the given primaryMuscles matched a real muscle ID.' };
  }
  const secondary = resolveMuscleIds(args.secondaryMuscles);

  const defaultRange = REP_RANGE_BY_GOAL[ctx.goal];
  const min = clamp(asNumber(args.repRangeMin) ?? defaultRange.min, BOUNDS.repRangeReps.min, BOUNDS.repRangeReps.max);
  const max = clamp(asNumber(args.repRangeMax) ?? defaultRange.max, BOUNDS.repRangeReps.min, BOUNDS.repRangeReps.max);
  const repRange = min <= max ? { min, max } : { min: max, max: min };

  const description =
    `Create exercise: ${name} (${category}, ${equipment})\n` +
    `Primary: ${primary.names.join(', ')}` +
    (secondary.names.length ? `\nSecondary: ${secondary.names.join(', ')}` : '') +
    `\nRep range: ${repRange.min}-${repRange.max}`;

  return {
    ok: true,
    call: {
      description,
      execute: async () => {
        const created = await createExercise({
          name,
          category,
          equipment,
          primaryMuscleIds: primary.ids,
          secondaryMuscleIds: secondary.ids,
          repRange,
        });
        return `Created "${created.name}".`;
      },
    },
  };
}

function parseUpdateExercise(args: Record<string, unknown>, ctx: ToolContext): ParseResult {
  const exerciseName = asString(args.exerciseName);
  if (!exerciseName) return { ok: false, error: 'update_exercise needs an exerciseName.' };
  const matches = findExercises(ctx, exerciseName);
  if (matches.length === 0) return { ok: false, error: `update_exercise: couldn't find "${exerciseName}" in the library.` };
  const target = matches[0];

  const patch: Partial<Pick<ExerciseDoc, 'name' | 'category' | 'equipment' | 'primaryMuscles' | 'secondaryMuscles'>> = {};
  const changes: string[] = [];

  const newName = asString(args.newName);
  if (newName) {
    patch.name = newName;
    changes.push(`name → "${newName}"`);
  }

  if (args.category !== undefined) {
    const categoryRaw = asString(args.category)?.toLowerCase();
    const category = CATEGORIES.find((c) => c === categoryRaw);
    if (!category) return { ok: false, error: `update_exercise: "${args.category}" isn't a valid category (push/pull/legs/cardio/other).` };
    // Offering a confirm button for a change that does nothing looks like a failed save.
    if (category !== target.category) {
      patch.category = category;
      changes.push(`category → ${category}`);
    }
  }

  if (args.equipment !== undefined) {
    const equipmentRaw = asString(args.equipment)?.toLowerCase();
    const equipment = EQUIPMENT.find((e) => e === equipmentRaw);
    if (!equipment) return { ok: false, error: `update_exercise: "${args.equipment}" isn't valid equipment.` };
    patch.equipment = equipment;
    changes.push(`equipment → ${equipment}`);
  }

  const muscleBySlug = new Map(ctx.muscles.map((m) => [slugOf(m._id), m]));
  const resolveMuscleIds = (raw: unknown): { ids: string[]; names: string[] } => {
    const ids: string[] = [];
    const names: string[] = [];
    for (const slug of asStringArray(raw)) {
      const m = muscleBySlug.get(slug);
      if (m) {
        ids.push(m._id);
        names.push(m.name);
      }
    }
    return { ids, names };
  };

  if (args.primaryMuscles !== undefined) {
    const primary = resolveMuscleIds(args.primaryMuscles);
    if (primary.ids.length === 0) return { ok: false, error: 'update_exercise: none of the given primaryMuscles matched a real muscle ID.' };
    patch.primaryMuscles = primary.ids;
    changes.push(`primary muscles → ${primary.names.join(', ')}`);
  }
  if (args.secondaryMuscles !== undefined) {
    const secondary = resolveMuscleIds(args.secondaryMuscles);
    patch.secondaryMuscles = secondary.ids;
    changes.push(`secondary muscles → ${secondary.names.length ? secondary.names.join(', ') : '(none)'}`);
  }

  const repRangeMin = asNumber(args.repRangeMin);
  const repRangeMax = asNumber(args.repRangeMax);
  if (repRangeMin != null) changes.push(`min reps → ${repRangeMin}`);
  if (repRangeMax != null) changes.push(`max reps → ${repRangeMax}`);

  if (changes.length === 0) {
    const already = args.category !== undefined ? ` "${target.name}" is already in the ${target.category} category.` : '';
    return { ok: false, error: `update_exercise: nothing to change.${already}` };
  }

  const duplicateNote =
    matches.length > 1 ? ` (1 of ${matches.length} exercises currently named "${target.name}" — the others are untouched)` : '';
  const description = `Update "${target.name}"${duplicateNote}:\n${changes.join('\n')}`;

  return {
    ok: true,
    call: {
      description,
      execute: async () => {
        const slug = slugOf(target.id);
        const current = await getExercise(slug);
        const repRange =
          repRangeMin != null || repRangeMax != null
            ? {
                min: clamp(repRangeMin ?? current.repRange.min, BOUNDS.repRangeReps.min, BOUNDS.repRangeReps.max),
                max: clamp(repRangeMax ?? current.repRange.max, BOUNDS.repRangeReps.min, BOUNDS.repRangeReps.max),
              }
            : undefined;
        const updated = await updateExercise(slug, { ...patch, ...(repRange ? { repRange } : {}) });
        return `Updated "${updated.name}".`;
      },
    },
  };
}

function parseDeleteExercise(args: Record<string, unknown>, ctx: ToolContext): ParseResult {
  const exerciseName = asString(args.exerciseName);
  if (!exerciseName) return { ok: false, error: 'delete_exercise needs an exerciseName.' };
  const matches = findExercises(ctx, exerciseName);
  if (matches.length === 0) return { ok: false, error: `delete_exercise: couldn't find "${exerciseName}" in the library.` };
  const target = matches[0];

  const duplicateNote =
    matches.length > 1 ? ` — 1 of ${matches.length} exercises currently named "${target.name}"; the others will be untouched` : '';
  const description = `Remove "${target.name}" from the active library${duplicateNote}. Past logs and personal bests are kept.`;

  return {
    ok: true,
    call: {
      description,
      execute: async () => {
        const updated = await updateExercise(slugOf(target.id), { archived: true });
        return `Removed "${updated.name}" from the library.`;
      },
    },
  };
}

function parseCreateTemplate(args: Record<string, unknown>, ctx: ToolContext): ParseResult {
  const name = asString(args.name);
  if (!name) return { ok: false, error: 'create_template needs a name.' };
  const requested = asStringArray(args.exerciseNames);
  if (requested.length === 0) return { ok: false, error: 'create_template needs at least one exercise name.' };

  const resolved: { id: string; name: string }[] = [];
  const unresolved: string[] = [];
  for (const n of requested) {
    const ex = findExercise(ctx, n);
    if (ex) resolved.push(ex);
    else unresolved.push(n);
  }
  if (unresolved.length > 0) {
    return { ok: false, error: `create_template: couldn't find these exercises in the library: ${unresolved.join(', ')}.` };
  }

  const description = `Create template "${name}" with: ${resolved.map((e) => e.name).join(', ')}`;
  return {
    ok: true,
    call: {
      description,
      execute: async () => {
        await createTemplate({ name, exerciseIds: resolved.map((e) => e.id) });
        return `Created template "${name}".`;
      },
    },
  };
}

function parseLogExercise(args: Record<string, unknown>, ctx: ToolContext): ParseResult {
  const exerciseName = asString(args.exerciseName);
  if (!exerciseName) return { ok: false, error: 'log_exercise needs an exerciseName.' };
  const exercise = findExercise(ctx, exerciseName);
  if (!exercise) return { ok: false, error: `log_exercise: couldn't find "${exerciseName}" in the library.` };

  const rawSets = Array.isArray(args.sets) ? args.sets : [];
  const sets = rawSets
    .map((raw) => {
      if (typeof raw !== 'object' || raw == null) return null;
      const r = raw as Record<string, unknown>;
      const weightKg = clamp(asNumber(r.weightKg) ?? 0, BOUNDS.weightKg.min, BOUNDS.weightKg.max);
      const reps = clamp(asNumber(r.reps) ?? 0, BOUNDS.reps.min, BOUNDS.reps.max);
      const rpe = asNumber(r.rpe);
      return canLogSet(weightKg, reps) ? { weightKg, reps, rpe: rpe != null ? clamp(rpe, BOUNDS.rpe.min, BOUNDS.rpe.max) : null } : null;
    })
    .filter((s): s is { weightKg: number; reps: number; rpe: number | null } => s != null);

  if (sets.length === 0) return { ok: false, error: 'log_exercise: no valid sets (each needs a weight > 0 and reps > 0).' };

  const description =
    `Log ${sets.length} set${sets.length > 1 ? 's' : ''} of ${exercise.name}: ` +
    sets.map((s) => `${s.weightKg}kg×${s.reps}${s.rpe != null ? ` @RPE${s.rpe}` : ''}`).join(', ');

  return {
    ok: true,
    call: {
      description,
      execute: async () => {
        for (const s of sets) await logSet(slugOf(exercise.id), s);
        return `Logged ${sets.length} set${sets.length > 1 ? 's' : ''} of ${exercise.name}.`;
      },
    },
  };
}

function parseLogMetric(args: Record<string, unknown>): ParseResult {
  const weightKg = asNumber(args.weightKg);
  const sys = asNumber(args.bloodPressureSys);
  const dia = asNumber(args.bloodPressureDia);
  const restingHr = asNumber(args.restingHr);

  if (weightKg == null && sys == null && dia == null && restingHr == null) {
    return { ok: false, error: 'log_metric: nothing to log — give at least one of weightKg, bloodPressureSys/Dia, or restingHr.' };
  }

  const parts: string[] = [];
  if (weightKg != null) parts.push(`weight ${weightKg}kg`);
  if (sys != null || dia != null) parts.push(`blood pressure ${sys ?? '?'}/${dia ?? '?'}`);
  if (restingHr != null) parts.push(`resting HR ${restingHr}bpm`);

  return {
    ok: true,
    call: {
      description: `Log metrics: ${parts.join(', ')}`,
      execute: async () => {
        const results: string[] = [];
        if (weightKg != null || sys != null || dia != null) {
          const [profile, existing] = await Promise.all([getProfileSettings(), getMetric(todayStr())]);
          await saveMetric({
            weightKg: weightKg ?? existing?.weightKg ?? 0,
            heightCm: existing?.heightCm ?? profile.heightCm,
            bloodPressure: {
              sys: sys ?? existing?.bloodPressure.sys ?? null,
              dia: dia ?? existing?.bloodPressure.dia ?? null,
            },
            // The PT doesn't log body measurements (spec: no tool for it) —
            // carry forward whatever's already on today's entry rather than
            // wiping it out.
            waistCm: existing?.waistCm ?? null,
            hipsCm: existing?.hipsCm ?? null,
            chestCm: existing?.chestCm ?? null,
            armCm: existing?.armCm ?? null,
            thighCm: existing?.thighCm ?? null,
          });
          results.push('metric saved');
        }
        if (restingHr != null) {
          await addRestingHrReading(restingHr);
          results.push('resting HR logged');
        }
        return results.join('; ');
      },
    },
  };
}

/** Needs a DB lookup (latest bodyweight) before it can even estimate the calorie figure to show — same reason parseDeleteMeal is async. */
async function parseLogCardio(args: Record<string, unknown>): Promise<ParseResult> {
  const modalityRaw = asString(args.modality)?.toLowerCase();
  const modality = CARDIO_MODALITIES.find((m) => m === modalityRaw);
  if (!modality) return { ok: false, error: `log_cardio: "${args.modality}" isn't a valid modality (treadmill/cycle/stairmaster/rower/boxing/bjj/ninjutsu/other).` };

  const minutes = asNumber(args.minutes);
  if (minutes == null || minutes <= 0) return { ok: false, error: 'log_cardio needs a positive minutes value.' };

  const speedKmh = asNumber(args.speedKmh) ?? 0;
  if (needsSpeedInput(modality) && speedKmh <= 0) {
    return { ok: false, error: `log_cardio: ${CARDIO_MODALITY_LABELS[modality]} needs a speedKmh to estimate calories.` };
  }

  const latestWeightKg = await getLatestWeightKg();
  if (latestWeightKg == null) {
    return { ok: false, error: 'log_cardio: no logged bodyweight yet to estimate calories from — log a weight first (log_metric, or the Metrics screen).' };
  }

  const kcal = estimateKcal(modality, speedKmh, minutes, latestWeightKg);
  const speedPart = needsSpeedInput(modality) ? ` at ${speedKmh}km/h` : '';
  const description = `Log cardio: ${CARDIO_MODALITY_LABELS[modality]}, ${minutes} min${speedPart}, ~${kcal} kcal`;

  return {
    ok: true,
    call: {
      description,
      execute: async () => {
        await saveCardioSession(modality, speedKmh, minutes, latestWeightKg);
        return `Logged ${CARDIO_MODALITY_LABELS[modality]}, ${minutes} min (~${kcal} kcal).`;
      },
    },
  };
}

function parseLogMeal(args: Record<string, unknown>): ParseResult {
  const calories = asNumber(args.calories);
  if (calories == null || calories <= 0) return { ok: false, error: 'log_meal needs a positive calories value.' };

  const date = asString(args.date) ?? todayStr();
  const time = asString(args.time) ?? nowTimeStr();
  const mealTypeRaw = asString(args.mealType)?.toLowerCase();
  const label = MEAL_TYPES.find((t) => t.toLowerCase() === mealTypeRaw) ?? 'Snack';
  const name = asString(args.name) ?? '';
  const kindRaw = asString(args.kind)?.toLowerCase();
  const kind = kindRaw === 'drink' ? 'drink' : 'food';
  const volumeMl = kind === 'drink' ? asNumber(args.volumeMl) : null;
  const asMacro = (value: unknown): number | null => {
    const n = asNumber(value);
    return n == null ? null : round1(n);
  };
  const protein = asMacro(args.protein);
  const carbs = asMacro(args.carbs);
  const fat = asMacro(args.fat);
  const fibre = asMacro(args.fibre);
  const sugar = asMacro(args.sugar);

  const title = name ? `${label} — ${name}` : label;
  const macroParts = [
    volumeMl != null ? `${volumeMl}ml` : null,
    protein != null ? `${protein}g protein` : null,
    carbs != null ? `${carbs}g carbs` : null,
    fat != null ? `${fat}g fat` : null,
    fibre != null ? `${fibre}g fibre` : null,
    sugar != null ? `${sugar}g sugar` : null,
  ].filter((p): p is string => p != null);
  const description = `Log ${kind}: ${title}, ${calories} kcal${macroParts.length ? ` (${macroParts.join(', ')})` : ''} at ${time} on ${date}`;

  return {
    ok: true,
    call: {
      description,
      execute: async () => {
        await saveMeal({
          date,
          time,
          label,
          name,
          kind,
          volumeMl,
          calories,
          protein,
          carbs,
          fat,
          fibre,
          sugar,
          sodium: null,
          saturatedFat: null,
          notes: '',
        });
        return `Logged "${title}" (${calories} kcal) on ${date}.`;
      },
    },
  };
}

/** Unlike the other tools, this needs a real DB lookup before it can even describe what it would delete — so it's async (parseToolCall's dispatcher already awaits every case). */
async function parseDeleteMeal(args: Record<string, unknown>): Promise<ParseResult> {
  const date = asString(args.date) ?? todayStr();
  const nameFilter = asString(args.name)?.toLowerCase();
  const mealTypeFilter = asString(args.mealType)?.toLowerCase();

  const meals = await getMealsForDate(date);
  let candidates = meals;
  if (nameFilter) candidates = candidates.filter((m) => m.name.toLowerCase().includes(nameFilter));
  if (mealTypeFilter) candidates = candidates.filter((m) => m.label.toLowerCase() === mealTypeFilter);

  if (candidates.length === 0) {
    const what = [nameFilter ? `named "${args.name}"` : null, mealTypeFilter ? `labelled "${args.mealType}"` : null]
      .filter((p): p is string => p != null)
      .join(' ');
    return { ok: false, error: `delete_meal: couldn't find a meal on ${date}${what ? ` ${what}` : ''}.` };
  }

  const target = candidates[0];
  const title = target.name ? `${target.label} — ${target.name}` : target.label;
  const ambiguityNote =
    candidates.length > 1 ? ` (1 of ${candidates.length} matching meals on ${date} — the others are untouched)` : '';
  const description = `Delete meal: ${title}, ${target.calories} kcal at ${target.time} on ${date}${ambiguityNote}`;

  return {
    ok: true,
    call: {
      description,
      execute: async () => {
        await deleteMeal(target._id);
        return `Deleted "${title}" (${date}).`;
      },
    },
  };
}

// --- Supplements. Read fresh from the database rather than from ToolContext,
// so a supplement saved earlier in the same turn can be logged straight away.

type SupplementMatch = { ok: true; supplement: SupplementDoc } | { ok: false; error: string };

/** Exact name first (ignoring case), then a single partial match. */
function findSupplement(list: SupplementDoc[], name: string, tool: string): SupplementMatch {
  const target = name.trim().toLowerCase();
  const exact = list.find((s) => s.name.toLowerCase() === target);
  if (exact) return { ok: true, supplement: exact };
  const partial = list.filter((s) => s.name.toLowerCase().includes(target));
  if (partial.length === 1) return { ok: true, supplement: partial[0] };
  const saved = list.map((s) => s.name).join(', ') || 'none';
  if (partial.length > 1) {
    return { ok: false, error: `${tool}: "${name}" matches more than one supplement (${partial.map((s) => s.name).join(', ')}). Use the full name.` };
  }
  return { ok: false, error: `${tool}: there's no supplement called "${name}" on the user's card. Saved ones: ${saved}.` };
}

/** "1 scoop · creatine 5 g, 120 kcal, 24g protein", for confirmation cards. */
function describeSupplement(s: SupplementDoc): string {
  const parts = [
    doseText(s) || null,
    s.calories ? `${round1(s.calories)} kcal` : null,
    s.protein ? `${round1(s.protein)}g protein` : null,
  ].filter((p): p is string => p != null);
  return parts.join(', ') || 'nothing filled in yet';
}

async function parseLogSupplement(args: Record<string, unknown>): Promise<ParseResult> {
  const name = asString(args.name);
  if (!name) return { ok: false, error: 'log_supplement needs a name.' };
  const match = findSupplement(await getSupplements(), name, 'log_supplement');
  if (!match.ok) {
    return { ok: false, error: `${match.error} Add it with save_supplement first (ask the user what's in one dose), or use log_meal for a one-off.` };
  }
  const s = match.supplement;
  if (isEmptySupplement(s)) {
    return {
      ok: false,
      error: `log_supplement: "${s.name}" has no dose set yet. Ask the user what one dose is (amount, and calories or protein if any), save it with save_supplement, then log it.`,
    };
  }
  const doses = Math.round(clamp(asNumber(args.doses) ?? 1, 1, 10));
  const date = asString(args.date) ?? todayStr();
  const time = asString(args.time) ?? nowTimeStr();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return { ok: false, error: 'log_supplement: date must be YYYY-MM-DD.' };
  if (!/^\d{2}:\d{2}$/.test(time)) return { ok: false, error: 'log_supplement: time must be HH:MM.' };

  const times = doses > 1 ? ` ×${doses}` : '';
  return {
    ok: true,
    call: {
      description: `Log supplement: ${s.name}${times} (${describeSupplement(s)} each) at ${time} on ${date}`,
      execute: async () => {
        for (let i = 0; i < doses; i++) await logSupplement(s, date, time);
        return `Logged ${s.name}${times} on ${date}.`;
      },
    },
  };
}

const SUPPLEMENT_NUMBER_FIELDS = [
  { key: 'calories', label: 'calories', unit: ' kcal', bounds: BOUNDS.calories },
  { key: 'protein', label: 'protein', unit: 'g', bounds: BOUNDS.proteinG },
] as const;

async function parseSaveSupplement(args: Record<string, unknown>): Promise<ParseResult> {
  const name = asString(args.name);
  if (!name) return { ok: false, error: 'save_supplement needs a name.' };
  const list = await getSupplements();
  // Only an exact name changes an existing one: a partial match could edit the wrong supplement.
  const existing = list.find((s) => s.name.toLowerCase() === name.toLowerCase()) ?? null;

  const newName = asString(args.newName)?.slice(0, 40) ?? null;
  if (newName && newName.toLowerCase() !== existing?.name.toLowerCase() && list.some((s) => s.name.toLowerCase() === newName.toLowerCase())) {
    return { ok: false, error: `save_supplement: there's already a supplement called "${newName}".` };
  }
  const unitRaw = asString(args.unit);
  const unit = SUPPLEMENT_UNITS.find((u) => u.toLowerCase() === unitRaw?.toLowerCase()) ?? null;
  if (unitRaw && !unit) return { ok: false, error: `save_supplement: "${unitRaw}" isn't a unit the app has (${SUPPLEMENT_UNITS.join(', ')}).` };
  const amountRaw = asNumber(args.amount);
  const amount = amountRaw == null ? null : clamp(amountRaw, BOUNDS.supplementAmount.min, BOUNDS.supplementAmount.max);

  const changes: string[] = [];
  const patch: Partial<SupplementInput> = {};
  if (newName) {
    patch.name = newName;
    if (existing) changes.push(`rename to "${newName}"`);
  }
  if (unit) patch.unit = unit;
  if (amount != null) patch.amount = amount;
  if (amount != null || unit) {
    const shown = formatDose({ amount: amount ?? existing?.amount ?? null, unit: unit ?? existing?.unit ?? 'g' });
    changes.push(shown ? `dose ${shown}` : `unit ${unit}`);
  }
  for (const f of SUPPLEMENT_NUMBER_FIELDS) {
    const n = asNumber(args[f.key]);
    if (n == null) continue;
    const v = round1(clamp(n, f.bounds.min, f.bounds.max));
    patch[f.key] = v;
    changes.push(`${f.label} ${v}${f.unit}`);
  }
  const extras: SupplementExtras = { ...(existing?.extras ?? {}) };
  let extrasChanged = false;
  for (const b of BLEND) {
    const n = asNumber(args[b.key]);
    if (n == null) continue;
    const v = n > 0 ? round1(clamp(n, b.bounds.min, b.bounds.max)) : null;
    if (isBlendMacro(b.key)) {
      patch[b.key] = v;
    } else {
      extrasChanged = true;
      if (v == null) delete extras[b.key];
      else extras[b.key] = v;
    }
    changes.push(v == null ? `no ${b.label.toLowerCase()}` : `${b.label.toLowerCase()} ${v} ${b.unit}`);
  }
  if (extrasChanged) patch.extras = extras;

  if (existing) {
    if (changes.length === 0) return { ok: false, error: `save_supplement: nothing to change on "${existing.name}".` };
    return {
      ok: true,
      call: {
        description: `Update supplement "${existing.name}": ${changes.join(', ')}`,
        execute: async () => {
          await updateSupplement(slugOf(existing._id), patch);
          return `Updated "${patch.name ?? existing.name}".`;
        },
      },
    };
  }

  const finalName = newName ?? name.slice(0, 40);
  const suggested = SUPPLEMENT_SUGGESTIONS.find((s) => s.name.toLowerCase() === finalName.toLowerCase());
  const input: SupplementInput = {
    name: finalName,
    amount: patch.amount ?? null,
    unit: patch.unit ?? suggested?.unit ?? 'g',
    calories: patch.calories ?? 0,
    protein: patch.protein ?? null,
    carbs: null,
    fat: null,
    fibre: patch.fibre ?? null,
    sugar: patch.sugar ?? null,
    sodium: patch.sodium ?? null,
    saturatedFat: null,
    extras,
  };
  const draft = { ...input, _id: 'supplement:new', type: 'supplement', sortOrder: 0, createdAt: '', updatedAt: '' } as SupplementDoc;
  return {
    ok: true,
    call: {
      description: `Add supplement "${finalName}": ${describeSupplement(draft)}`,
      execute: async () => {
        await createSupplement(input);
        return `Added "${finalName}" to the Supplements card.`;
      },
    },
  };
}

async function parseDeleteSupplement(args: Record<string, unknown>): Promise<ParseResult> {
  const name = asString(args.name);
  if (!name) return { ok: false, error: 'delete_supplement needs a name.' };
  const match = findSupplement(await getSupplements(), name, 'delete_supplement');
  if (!match.ok) return match;
  const s = match.supplement;
  return {
    ok: true,
    call: {
      description: `Delete supplement: ${s.name} (from the Supplements card; doses already logged stay)`,
      execute: async () => {
        await deleteSupplement(slugOf(s._id));
        return `Deleted "${s.name}" from the Supplements card.`;
      },
    },
  };
}

function parseAddGoalLine(args: Record<string, unknown>, ctx: ToolContext): ParseResult {
  const metricRaw = asString(args.metric);
  if (metricRaw !== 'bodyweight' && metricRaw !== 'est1rm') {
    return { ok: false, error: 'add_goal_line: metric must be "bodyweight" or "est1rm".' };
  }
  const targetValue = asNumber(args.targetValue);
  const label = asString(args.label);
  if (targetValue == null || targetValue <= 0) return { ok: false, error: 'add_goal_line needs a positive targetValue.' };
  if (!label) return { ok: false, error: 'add_goal_line needs a label.' };

  let exerciseId: string | null = null;
  let exerciseName = '';
  if (metricRaw === 'est1rm') {
    const name = asString(args.exerciseName);
    if (!name) return { ok: false, error: 'add_goal_line: metric "est1rm" needs an exerciseName.' };
    const ex = findExercise(ctx, name);
    if (!ex) return { ok: false, error: `add_goal_line: couldn't find "${name}" in the library.` };
    exerciseId = ex.id;
    exerciseName = ex.name;
  }

  const description = `Add goal line: "${label}" — target ${targetValue}kg on ${metricRaw === 'bodyweight' ? 'Bodyweight' : `${exerciseName} est. 1RM`}`;
  return {
    ok: true,
    call: {
      description,
      execute: async () => {
        await addMarker({ kind: 'goal', metric: metricRaw, exerciseId, targetValue, label });
        return `Added goal line "${label}".`;
      },
    },
  };
}

function parseAddEventMarker(args: Record<string, unknown>): ParseResult {
  const date = asString(args.date);
  const label = asString(args.label);
  if (!date || !/^\d{4}-\d{2}-\d{2}$/.test(date)) return { ok: false, error: 'add_event_marker needs a date in YYYY-MM-DD format.' };
  if (!label) return { ok: false, error: 'add_event_marker needs a label.' };

  return {
    ok: true,
    call: {
      description: `Add event marker: "${label}" on ${date}`,
      execute: async () => {
        await addMarker({ kind: 'event', date, label });
        return `Added event marker "${label}".`;
      },
    },
  };
}

function parseSaveReferenceNotes(args: Record<string, unknown>, previousContent: string): ParseResult {
  const content = asString(args.content) ?? '';
  if (!content) return { ok: false, error: 'save_reference_notes needs non-empty content.' };

  const description =
    `Save reference notes:\n\nCurrent:\n"${previousContent || '(empty)'}"\n\nNew:\n"${content}"`;
  return {
    ok: true,
    call: {
      description,
      execute: async () => {
        await saveReferenceNotes(content);
        return 'Reference notes updated.';
      },
    },
  };
}

/** Builds the read-only lookup context every parser needs, once per PT turn rather than once per tool call. */
export async function buildToolContext(goal: Goal): Promise<ToolContext> {
  const [muscles, exercises] = await Promise.all([getAllMuscles(), getAllExercises()]);
  return { muscles, exercises: exercises.map((e) => ({ id: e._id, name: e.name, category: e.category })), goal };
}

export async function parseToolCall(
  name: string,
  rawArgs: Record<string, unknown>,
  ctx: ToolContext,
  referenceNotesContent: string,
): Promise<ParseResult> {
  switch (name) {
    case 'create_exercise':
      return parseCreateExercise(rawArgs, ctx);
    case 'update_exercise':
      return parseUpdateExercise(rawArgs, ctx);
    case 'delete_exercise':
      return parseDeleteExercise(rawArgs, ctx);
    case 'create_template':
      return parseCreateTemplate(rawArgs, ctx);
    case 'log_exercise':
      return parseLogExercise(rawArgs, ctx);
    case 'log_metric':
      return parseLogMetric(rawArgs);
    case 'log_cardio':
      return parseLogCardio(rawArgs);
    case 'log_meal':
      return parseLogMeal(rawArgs);
    case 'delete_meal':
      return parseDeleteMeal(rawArgs);
    case 'log_supplement':
      return parseLogSupplement(rawArgs);
    case 'save_supplement':
      return parseSaveSupplement(rawArgs);
    case 'delete_supplement':
      return parseDeleteSupplement(rawArgs);
    case 'add_goal_line':
      return parseAddGoalLine(rawArgs, ctx);
    case 'add_event_marker':
      return parseAddEventMarker(rawArgs);
    case 'save_reference_notes':
      return parseSaveReferenceNotes(rawArgs, referenceNotesContent);
    default:
      return { ok: false, error: `Unknown tool "${name}".` };
  }
}

// --- Fallback for models with weak/no native tool-use support (spec 8) ---
// Asked for in the system prompt as a last resort: a line of the exact form
// `ACTION: <tool_name> <json args>`. A genuinely free-form prose parser
// ("I'll create an exercise called X...") would be unreliable enough to be
// worse than nothing, so instead the model is given one specific, easy,
// machine-parseable escape hatch to fall back to when its own tool-calling
// mechanism doesn't fire — still text the model generates naturally, just
// in a shape this can reliably extract.
//
// Matched per-line (`m`, not `s`/DOTALL) rather than anchored to the very
// end of the whole message: a real model very often adds a sign-off after
// the action line ("...\n\nLet me know if you need anything else!"), and an
// end-of-string anchor made that trailing text silently break the match —
// the tool call was never extracted, no confirmation card ever appeared,
// and the model's own claim that it "did" something was the only trace
// left, which is exactly the confusing "it said it deleted it but didn't"
// failure this is meant to prevent.
const ACTION_LINE_RE = /^ACTION:\s*(\w+)\s*(\{.*\})\s*$/m;

export interface FallbackActionMatch {
  name: string;
  args: Record<string, unknown>;
  /** The reply text with just the ACTION line itself removed — text before *and* after it is kept, for display. */
  cleanedText: string;
}

export function extractFallbackAction(text: string): FallbackActionMatch | null {
  const match = ACTION_LINE_RE.exec(text);
  if (!match) return null;
  try {
    const args = JSON.parse(match[2]) as Record<string, unknown>;
    const before = text.slice(0, match.index);
    const after = text.slice(match.index + match[0].length);
    return { name: match[1], args, cleanedText: `${before}\n${after}`.trim() };
  } catch {
    return null;
  }
}

/**
 * A very narrow, high-precision safety net for the failure mode above when
 * even the ACTION: convention isn't followed: if the reply's plain text
 * contains the literal snake_case name of a real tool (e.g.
 * "delete_exercise") but no tool call — native or ACTION: — was actually
 * extracted, the model is almost certainly narrating an action it didn't
 * really invoke rather than using this identifier in ordinary conversation
 * (a real PT reply has no reason to say "delete_exercise" in prose).
 * Deliberately not a broader "did the AI claim to do something" classifier
 * — free-form intent-parsing was already considered and rejected elsewhere
 * in this file for being too unreliable; this only fires on the literal,
 * unambiguous tool identifier leaking into the text.
 */
export function mentionsUnexecutedTool(text: string): string | null {
  for (const tool of TOOL_DEFINITIONS) {
    if (new RegExp(`\\b${tool.function.name}\\b`, 'i').test(text)) return tool.function.name;
  }
  return null;
}
