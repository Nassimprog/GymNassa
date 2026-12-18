// Data model — see spec section 4. Every doc carries `type`, `createdAt`,
// `updatedAt` (ISO 8601), and an `_id` prefixed by type for cheap range
// queries (`exercise:...`, `log:2026-07-26:...`).

export type MuscleCategory = 'push' | 'pull' | 'legs' | 'cardio' | 'other';

export interface MuscleDoc {
  _id: `muscle:${string}`;
  _rev?: string;
  type: 'muscle';
  name: string;
  group: string;
  groupName: string;
  category: MuscleCategory;
  /** Path IDs in the front/back body SVGs (wired up in phase 2). */
  svgIds: string[];
  createdAt: string;
  updatedAt: string;
}

export type Equipment =
  | 'barbell'
  | 'dumbbell'
  | 'machine'
  | 'cable'
  | 'bodyweight'
  | 'kettlebell'
  | 'other';

export interface RepRange {
  min: number;
  max: number;
}

export interface PersonalBest {
  weightKg: number;
  reps: number;
  date: string | null;
}

export interface ExerciseDoc {
  _id: `exercise:${string}`;
  _rev?: string;
  type: 'exercise';
  name: string;
  primaryMuscles: string[];
  secondaryMuscles: string[];
  /** Denormalised from the primary muscle's category, for the home-grid drill-down. */
  category: MuscleCategory;
  equipment: Equipment;
  isCardio: boolean;
  /** Category or muscles were changed by the user, so the seed must leave them alone. */
  classificationEdited?: boolean;
  repRange: RepRange;
  pb: PersonalBest;
  standardWeightKg: number;
  notes: string;
  /** Soft-delete flag so PBs/history survive removal from the active library. */
  archived: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface HeartRate {
  avg: number | null;
  max: number | null;
}

export interface SetEntry {
  weightKg: number;
  reps: number;
  rpe: number | null;
}

export interface LogDoc {
  _id: `log:${string}`;
  _rev?: string;
  type: 'log';
  date: string; // YYYY-MM-DD
  exerciseId: string;
  completed: boolean;
  sets: SetEntry[];
  /** Epley estimate from the best set, stored for graphing. Null until a set exists. */
  est1Rm: number | null;
  heartRate: HeartRate;
  notes: string;
  createdAt: string;
  updatedAt: string;
}

export type CardioModality = 'treadmill' | 'cycle' | 'stairmaster' | 'rower' | 'boxing' | 'bjj' | 'ninjutsu' | 'other';

export interface CardioInterval {
  speedKmh: number;
  minutes: number;
}

export interface CardioDoc {
  _id: `cardio:${string}`;
  _rev?: string;
  type: 'cardio';
  date: string;
  modality: CardioModality;
  intervals: CardioInterval[];
  /** MET-based estimate; always displayed with "~" in the UI. */
  estimatedKcal: number;
  heartRate: HeartRate;
  notes: string;
  createdAt: string;
  updatedAt: string;
}

export interface BloodPressure {
  sys: number | null;
  dia: number | null;
}

export interface MetricDoc {
  _id: `metric:${string}`;
  _rev?: string;
  type: 'metric';
  date: string;
  weightKg: number;
  heightCm: number;
  /** Derived, never hand-entered. */
  bmi: number;
  bloodPressure: BloodPressure;
  /** Appendable log of readings for the day, not a single overwritten value — see addRestingHrReading. */
  restingHr: number[];
  /**
   * Body measurements (circumferences) — all optional, all null for any doc
   * saved before this field existed (see normalizeMetric in queries.ts).
   * Unlike weight/height these aren't everyday numbers, so leaving any of
   * them blank on a given day's entry is the normal case, not a gap to fix.
   */
  waistCm: number | null;
  hipsCm: number | null;
  chestCm: number | null;
  armCm: number | null;
  thighCm: number | null;
  createdAt: string;
  updatedAt: string;
}

/** Shared by MealDoc and SavedMealDoc — every macro but calories is optional (spec 4.8: "calories is the only truly required field"), defaulting to null (unfilled), never 0. */
export interface MacroFields {
  calories: number;
  protein: number | null;
  carbs: number | null;
  fat: number | null;
  fibre: number | null;
  sugar: number | null;
  sodium: number | null;
  saturatedFat: number | null;
}

/** What's being logged — distinct from (and orthogonal to) `label`'s Breakfast/Lunch/Dinner/Snack time-of-day tag. A drink additionally carries `volumeMl`; a food's is always null. */
export type MealKind = 'food' | 'drink';

/** One logged meal (spec 4.8). Multiple per day are normal — one doc per entry, id'd by save time (not the user-editable `time` field, which would make editing the time re-key the doc). */
export interface MealDoc extends MacroFields {
  _id: `meal:${string}`;
  _rev?: string;
  type: 'meal';
  date: string; // YYYY-MM-DD
  time: string; // HH:MM, local, user-editable
  /** Fixed category — "Breakfast"/"Lunch"/"Dinner"/"Snack" — kept as a plain string rather than a union so a stray legacy value never fails to load, but the UI only ever offers those four. */
  label: string;
  /** What was actually eaten, e.g. "Chicken & Rice" — separate from `label` so meals can be organised by time-of-day *and* recalled by name (user request: "categorise by breakfast/lunch etc but have manual names instead"). Optional; falls back to `label` for display when empty. */
  name: string;
  /** Defaults to 'food' for any doc saved before this field existed — see normalizeMeal in queries.ts. */
  kind: MealKind;
  /** Serving size for a drink, e.g. 330 for a can — null for food, and for any drink logged before this field existed. */
  volumeMl: number | null;
  notes: string;
  createdAt: string;
  updatedAt: string;
}

/** A reusable meal template saved from the logger (spec 4.8 "saved meals / favourites") — tapping one in the logger pre-fills all its fields. */
export interface SavedMealDoc extends MacroFields {
  _id: `saved-meal:${string}`;
  _rev?: string;
  type: 'saved-meal';
  name: string;
  kind: MealKind;
  volumeMl: number | null;
  createdAt: string;
  updatedAt: string;
}

/** How a supplement dose is measured. IU is International Units (vitamins D and E, for example). */
export type SupplementUnit = 'g' | 'mg' | 'µg' | 'IU' | 'ml' | 'scoop' | 'capsule' | 'tablet';

export const SUPPLEMENT_UNITS: readonly SupplementUnit[] = ['g', 'mg', 'µg', 'IU', 'ml', 'scoop', 'capsule', 'tablet'];

/** Things often mixed into a shake that have no meal field of their own, in grams. (Sugar, fibre and sodium use the meal fields.) */
export type SupplementExtraKey = 'creatine' | 'bcaa' | 'glutamine' | 'collagen';
export type SupplementExtras = Partial<Record<SupplementExtraKey, number>>;

/** A supplement on the meal screen's quick-log card: one tap logs one dose of it as a meal. `sortOrder` keeps the popular ones first. */
export interface SupplementDoc extends MacroFields {
  _id: `supplement:${string}`;
  _rev?: string;
  type: 'supplement';
  name: string;
  /** How much one tap logs, in `unit`. Null until the user has said (the starter ones begin that way). */
  amount: number | null;
  unit: SupplementUnit;
  /** Free-text dose from before amount and unit existed. Only shown while `amount` is empty. */
  serving?: string;
  /** What else is in one dose, e.g. creatine mixed into a protein shake. Only the ones the user added. */
  extras?: SupplementExtras;
  sortOrder: number;
  createdAt: string;
  updatedAt: string;
}

export interface TemplateDoc {
  _id: `template:${string}`;
  _rev?: string;
  type: 'template';
  name: string;
  exerciseIds: string[];
  createdAt: string;
  updatedAt: string;
}

export type Goal = 'strength' | 'hypertrophy' | 'endurance';

/** A horizontal target line on the bodyweight or est. 1RM chart (spec 5.6). */
export interface GoalMarker {
  id: string;
  kind: 'goal';
  metric: 'bodyweight' | 'est1rm';
  /** Which exercise's 1RM this targets; null/unused when metric is 'bodyweight'. */
  exerciseId: string | null;
  targetValue: number;
  label: string;
}

/** A labelled vertical line at a date, shown on any progress chart (spec 5.6). */
export interface EventMarker {
  id: string;
  kind: 'event';
  date: string;
  label: string;
}

export type ProgressMarker = GoalMarker | EventMarker;

export type WeightUnit = 'kg' | 'lb' | 'st';
export type HeightUnit = 'cm' | 'm' | 'ftin';
/** Unit for waist/hips/chest/arm/thigh measurements — storage is always cm regardless, same convention as WeightUnit/HeightUnit. */
export type CircumferenceUnit = 'cm' | 'in';

// --- Nutrition (spec 4.8 / phase 9) ---

export type Sex = 'male' | 'female';

/** Standard TDEE activity multipliers (spec 4.8) — the picker's option order. */
export type ActivityLevel = 'sedentary' | 'light' | 'moderate' | 'very' | 'extra';

/** "estimated" = BMR (Mifflin-St Jeor) × activity multiplier; "calculated" = the user's own number from a DEXA/metabolic test, entered directly (see nutrition.ts). */
export type TdeeSource = 'estimated' | 'calculated';

// Settings split in two (phase 8): `settings:profile` syncs to CouchDB —
// it's the user's training identity, meaningful on any device they log in
// from. `settings:device` stays local only (excluded from replication, see
// sync.svelte.ts's `filter`) — it's this specific install's connection
// details, which have no business following the user to another device
// (a different phone might reasonably point at a different Ollama host).
export interface ProfileSettingsDoc {
  _id: 'settings:profile';
  _rev?: string;
  type: 'settings';
  heightCm: number;
  goal: Goal;
  /** Storage is always kg/cm regardless of this — display/input unit preference only (spec 7). */
  weightUnit: WeightUnit;
  heightUnit: HeightUnit;
  /** Missing entirely on any profile doc saved before this field existed — defaults to 'cm' wherever it's read (see updateProfileSettings/seedSettings). */
  circumferenceUnit: CircumferenceUnit;
  /** Legacy: true once the first starter supplements were added. See `supplementsSeedVersion`. */
  supplementsSeeded?: boolean;
  /** Which version of the starter supplement list this profile has had added, so ones the user deletes don't come back. */
  supplementsSeedVersion?: number;
  gymCode: string;
  /** Default rest timer duration in seconds (spec 5.3), editable in Config. */
  restTimerSeconds: number;
  /** Goal lines and event markers for the Progress charts (spec 5.6). */
  markers: ProgressMarker[];
  /**
   * Free-text instructions appended to the PT's system prompt (spec 8),
   * e.g. "I train 4 days a week", "No cable machine available". No length
   * cap in the UI — see chat.svelte.ts's token-budget warning if this ever
   * gets long enough to matter.
   */
  profilePrompt: string;
  /**
   * Nutrition (spec 4.8) — no age (or birth date) / sex means BMR can't be derived yet; Config prompts for them.
   * The age is worked out from `birthDate` (YYYY-MM-DD) so it never needs updating. `age` is the
   * older, typed-in value: only used while no birth date is set, and cleared when one is saved.
   * Docs written before `birthDate` existed lack it entirely, so read it as `birthDate ?? null`.
   */
  birthDate: string | null;
  age: number | null;
  sex: Sex | null;
  activityLevel: ActivityLevel;
  tdeeSource: TdeeSource;
  /** Only meaningful when tdeeSource is 'calculated' — a number entered directly (DEXA/metabolic test), bypassing the BMR derivation entirely. */
  manualTdee: number | null;
  /** Optional override: when set, deficit/surplus is computed against this instead of TDEE (e.g. "TDEE minus 500" without doing the maths daily). */
  calorieTarget: number | null;
  /**
   * Where the PT's settings used to live, before they moved to
   * DeviceSettingsDoc. Only read once, to carry them over (see seed.ts).
   */
  ollamaUrl?: string;
  ollamaModel?: string;
  createdAt: string;
  updatedAt: string;
}

export interface DeviceSettingsDoc {
  _id: 'settings:device';
  _rev?: string;
  type: 'settings';
  /** Full remote database URL, e.g. https://couch.example.com/gymnassa (spec 2/5 sync). */
  couchDbUrl: string;
  /** The dedicated CouchDB user's name. */
  couchDbUsername: string;
  /**
   * The CouchDB password, in plain text, so sync can send it on every request.
   * This doc never syncs and exports leave the field out. Never display or log it.
   */
  couchDbPassword?: string;
  /** Ask for the sync password each time the app is opened. Off when missing. */
  requireUnlock?: boolean;
  /** Shows the AI personal trainer. Off for a new install. */
  ptEnabled?: boolean;
  /** Any OpenAI-compatible server, as a root URL or an API base ending in /v1. */
  llmBaseUrl?: string;
  llmModel?: string;
  /** Optional. Kept like the sync password: never synced, exported, displayed or logged. */
  llmApiKey?: string;
  theme: 'dark' | 'light';
  /** When this install first ran (or first ran this version). The export reminder counts from it until the first export. */
  installedAt?: string;
  /** When a JSON backup was last exported on this device. */
  lastExportAt?: string;
  /**
   * ISO timestamp of this device's most recent one-off full from-scratch
   * pull of the remote (sync.svelte.ts's `ensureFullCatchUp`) — missing
   * entirely on an older device doc. Live `sync()`'s incremental checkpoint
   * is what normally keeps a device caught up, but a string of server
   * restarts/redeploys mid-replication left real devices with a checkpoint
   * that claimed to be caught up while actual historical docs (a week of
   * real meal logs) were never pulled down — confirmed by reading the
   * remote directly and finding them present server-side the whole time.
   * Purely informational now (last-run time for debugging) — whether to
   * actually run again is gated by `fullResyncVersion` below.
   */
  fullResyncAt?: string;
  /**
   * Must equal sync.svelte.ts's `FULL_CATCHUP_VERSION` for `ensureFullCatchUp`
   * to skip re-running. The first shipped version of that pull omitted
   * `checkpoint: false`, so it silently reused the exact same (stuck)
   * checkpoint as the already-broken live sync and fetched nothing new —
   * yet still completed "successfully" and set this field, which would
   * otherwise have permanently skipped the real fix on devices that had
   * already run the broken version. Bumping the version number forces one
   * more genuine run on exactly those devices without re-running it
   * pointlessly on devices that never had the bug.
   */
  fullResyncVersion?: number;
  createdAt: string;
  updatedAt: string;
}

/**
 * The PT's persistent cross-session memory (spec 8) — the AI reads this at
 * the start of every session and can overwrite it wholesale via the
 * save_reference_notes tool (a full replace, not an append — see pt/tools.ts).
 * The user can also view/edit it directly in Config.
 */
export interface ReferenceNotesDoc {
  _id: 'notes:pt-reference';
  _rev?: string;
  type: 'notes';
  content: string;
  createdAt: string;
  updatedAt: string;
}

/** One tool call the AI proposed on an assistant turn, awaiting/past user confirmation (spec 8). */
export interface ToolCallRecord {
  id: string;
  name: string;
  /** Parsed, already-validated arguments — see pt/tools.ts's ParsedToolCall. Kept as a loose record here since ChatDoc is persisted/exported as plain JSON. */
  args: Record<string, unknown>;
  /** Human-readable description shown on the card, precomputed at save-time so history replays identically even if lookups (exercise names, muscle names) later change. */
  description: string;
  status: 'pending' | 'confirmed' | 'cancelled' | 'failed';
  /** Set once status leaves 'pending' — success text, or the error message on 'failed'. */
  resultMessage?: string;
}

export interface ChatDoc {
  _id: `chat:${string}`;
  _rev?: string;
  type: 'chat';
  role: 'user' | 'assistant';
  content: string;
  /** Present only on an assistant turn that proposed one or more tool calls (spec 8). */
  toolCalls?: ToolCallRecord[];
  /** Set when the reply names a real tool (e.g. "delete_exercise") in plain text without actually invoking it — a weak-tool-use model claiming an action happened when nothing was executed. Shown as a distinct warning, not folded into `content`, so it's never mistaken for the AI's own words. */
  notice?: string;
  createdAt: string;
  updatedAt: string;
}

export type AnyDoc =
  | MuscleDoc
  | ExerciseDoc
  | LogDoc
  | CardioDoc
  | MetricDoc
  | MealDoc
  | SavedMealDoc
  | SupplementDoc
  | TemplateDoc
  | ProfileSettingsDoc
  | DeviceSettingsDoc
  | ReferenceNotesDoc
  | ChatDoc;

export const REP_RANGE_BY_GOAL: Record<Goal, RepRange> = {
  strength: { min: 3, max: 6 },
  hypertrophy: { min: 6, max: 12 },
  endurance: { min: 15, max: 20 },
};
