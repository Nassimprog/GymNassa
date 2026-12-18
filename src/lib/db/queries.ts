import { db, allByType, docExists, ensureIndexes, RANGE_END } from './index';
import { todayStr } from '../format';
import { estimateKcal } from '../cardio';
import { canLogSet } from '../validate';
import type {
  BloodPressure,
  CardioDoc,
  CardioModality,
  ChatDoc,
  DeviceSettingsDoc,
  Equipment,
  EventMarker,
  ExerciseDoc,
  GoalMarker,
  LogDoc,
  MacroFields,
  MealDoc,
  MealKind,
  MetricDoc,
  MuscleCategory,
  MuscleDoc,
  ProfileSettingsDoc,
  ProgressMarker,
  ReferenceNotesDoc,
  RepRange,
  SavedMealDoc,
  SupplementDoc,
  SupplementUnit,
  SupplementExtras,
  SetEntry,
  TemplateDoc,
  ToolCallRecord,
} from './schema';

export function slugOf(id: string): string {
  return id.slice(id.indexOf(':') + 1);
}

export async function getAllMuscles(): Promise<MuscleDoc[]> {
  return allByType<MuscleDoc>('muscle');
}

export async function getAllExercises(): Promise<ExerciseDoc[]> {
  const all = await allByType<ExerciseDoc>('exercise');
  return all.filter((e) => !e.archived);
}

export async function getExercise(exerciseSlug: string): Promise<ExerciseDoc> {
  return db.get<ExerciseDoc>(`exercise:${exerciseSlug}`);
}

export interface MuscleGroup {
  group: string;
  groupName: string;
  muscles: MuscleDoc[];
}

/** Muscles in `category`, nested by group, in seed order within each group. */
export function groupMuscles(muscles: MuscleDoc[], category: MuscleCategory): MuscleGroup[] {
  const byGroup = new Map<string, MuscleGroup>();
  for (const m of muscles) {
    if (m.category !== category) continue;
    let g = byGroup.get(m.group);
    if (!g) {
      g = { group: m.group, groupName: m.groupName, muscles: [] };
      byGroup.set(m.group, g);
    }
    g.muscles.push(m);
  }
  return [...byGroup.values()].sort((a, b) => a.groupName.localeCompare(b.groupName));
}

/**
 * Exercises to list when browsing `muscleIds` under `category` (spec 5.2), by name.
 * Cardio exercises are listed by their category and nowhere else: jump rope
 * has calves as a primary muscle for the body diagram, but isn't a calf
 * exercise. Everything else is listed by *primary* muscle.
 */
export function exercisesForMuscleIds(
  exercises: ExerciseDoc[],
  muscleIds: ReadonlySet<string>,
  category: MuscleCategory,
): ExerciseDoc[] {
  return exercises
    .filter((e) =>
      category === 'cardio'
        ? e.category === 'cardio'
        : e.category !== 'cardio' && e.primaryMuscles.some((id) => muscleIds.has(id)),
    )
    .sort((a, b) => a.name.localeCompare(b.name));
}

export async function updateExercise(
  exerciseSlug: string,
  patch: Partial<
    Pick<
      ExerciseDoc,
      'name' | 'category' | 'equipment' | 'primaryMuscles' | 'secondaryMuscles' | 'standardWeightKg' | 'repRange' | 'notes' | 'archived'
    >
  >,
): Promise<ExerciseDoc> {
  const exercise = await getExercise(exerciseSlug);
  Object.assign(exercise, patch, { updatedAt: new Date().toISOString() });
  if (patch.category) exercise.isCardio = patch.category === 'cardio';
  // Stops the seed from putting a built-in exercise back on the next start.
  if (patch.category || patch.primaryMuscles || patch.secondaryMuscles) exercise.classificationEdited = true;
  const res = await db.put(exercise);
  exercise._rev = res.rev;
  return exercise;
}

function slugify(name: string): string {
  return name
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/(^-|-$)/g, '');
}

/** A slug for `${prefix}:${slug}` that doesn't collide with an existing doc, appending `-2`, `-3`, ... as needed. */
async function uniqueSlug(prefix: string, name: string, fallback: string): Promise<string> {
  const base = slugify(name) || fallback;
  let slug = base;
  let n = 2;
  while (await docExists(`${prefix}:${slug}`)) {
    slug = `${base}-${n}`;
    n += 1;
  }
  return slug;
}

export interface NewExerciseInput {
  name: string;
  primaryMuscleIds: string[];
  secondaryMuscleIds: string[];
  category: MuscleCategory;
  equipment: Equipment;
  repRange: RepRange;
}

/** User-added exercise (spec 5.2 "add exercise"), not from the seed library. Muscle selection is optional — an exercise with none picked just shows no diagram (MuscleBodyDiagram self-hides on an empty highlight set). */
export async function createExercise(input: NewExerciseInput): Promise<ExerciseDoc> {
  const slug = await uniqueSlug('exercise', input.name, 'exercise');
  const now = new Date().toISOString();
  const doc: ExerciseDoc = {
    _id: `exercise:${slug}`,
    type: 'exercise',
    name: input.name,
    primaryMuscles: input.primaryMuscleIds,
    secondaryMuscles: input.secondaryMuscleIds,
    category: input.category,
    equipment: input.equipment,
    isCardio: input.category === 'cardio',
    repRange: input.repRange,
    pb: { weightKg: 0, reps: 0, date: null },
    standardWeightKg: 0,
    notes: '',
    archived: false,
    createdAt: now,
    updatedAt: now,
  };
  const res = await db.put(doc);
  doc._rev = res.rev;
  return doc;
}

function logId(date: string, exerciseSlug: string): `log:${string}` {
  return `log:${date}:${exerciseSlug}`;
}

export async function getLog(date: string, exerciseSlug: string): Promise<LogDoc | null> {
  try {
    return await db.get<LogDoc>(logId(date, exerciseSlug));
  } catch (err) {
    if ((err as PouchDB.Core.Error).status === 404) return null;
    throw err;
  }
}

/** Logs with at least one set — excludes empty template stubs (spec 4.6) not yet touched today. */
export async function getLogsForDate(date: string): Promise<LogDoc[]> {
  const res = await db.allDocs<LogDoc>({
    startkey: `log:${date}:`,
    endkey: `log:${date}:${RANGE_END}`,
    include_docs: true,
  });
  return res.rows
    .map((row) => row.doc)
    .filter((doc): doc is NonNullable<typeof doc> => doc != null)
    .filter((doc) => doc.sets.length > 0);
}

/** All logs with at least one set between two dates (inclusive), for charts (spec 5.6). */
export async function getLogsInRange(startDate: string, endDate: string): Promise<LogDoc[]> {
  const res = await db.allDocs<LogDoc>({
    startkey: `log:${startDate}`,
    endkey: `log:${endDate}${RANGE_END}`,
    include_docs: true,
  });
  return res.rows
    .map((row) => row.doc)
    .filter((doc): doc is NonNullable<typeof doc> => doc != null)
    .filter((doc) => doc.sets.length > 0);
}

/** Every logged session for one exercise, oldest first — the est. 1RM chart's series (spec 5.6). */
export async function getLogsForExercise(exerciseSlug: string, limit = 1000): Promise<LogDoc[]> {
  await ensureIndexes();
  const res = await db.find({
    selector: { type: 'log', exerciseId: `exercise:${exerciseSlug}` },
    limit,
  });
  return (res.docs as LogDoc[])
    .filter((d) => d.sets.length > 0 && d.est1Rm != null)
    .sort((a, b) => a.date.localeCompare(b.date));
}

export interface LogPage {
  logs: LogDoc[];
  hasMore: boolean;
  nextStartKey: string | null;
}

const LOG_PAGE_SIZE = 20;

/**
 * Reverse-chronological page of logs (spec 5.5). Pass the previous page's
 * `nextStartKey` to continue. The cursor walks *every* log doc (including
 * empty template stubs) so pagination stays correct; only the returned
 * `logs` are filtered to ones with an actual set, so a page can come back
 * with fewer than the nominal page size if it contained untouched stubs.
 */
export async function getLogPage(beforeId: string | null): Promise<LogPage> {
  const res = await db.allDocs<LogDoc>({
    include_docs: true,
    descending: true,
    limit: LOG_PAGE_SIZE + 1,
    startkey: beforeId ?? `log:${RANGE_END}`,
    endkey: 'log:',
    skip: beforeId ? 1 : 0,
  });
  const docs = res.rows.map((row) => row.doc).filter((doc): doc is NonNullable<typeof doc> => doc != null);
  const hasMore = docs.length > LOG_PAGE_SIZE;
  const pageDocs = docs.slice(0, LOG_PAGE_SIZE);
  return {
    logs: pageDocs.filter((d) => d.sets.length > 0),
    hasMore,
    nextStartKey: hasMore ? pageDocs[pageDocs.length - 1]._id : null,
  };
}

/** Epley formula: estimated 1RM from a single set (spec 4.3). */
export function epley1Rm(weightKg: number, reps: number): number {
  if (weightKg <= 0 || reps <= 0) return 0;
  return Math.round(weightKg * (1 + reps / 30) * 10) / 10;
}

interface BestSet {
  set: SetEntry;
  est1Rm: number;
}

function bestSet(sets: SetEntry[]): BestSet | null {
  let best: BestSet | null = null;
  for (const set of sets) {
    const est1Rm = epley1Rm(set.weightKg, set.reps);
    if (est1Rm > 0 && (!best || est1Rm > best.est1Rm)) best = { set, est1Rm };
  }
  return best;
}

/** PB only ratchets up here — removing a mis-entered set does not roll a PB back. */
async function maybeUpdatePb(exerciseSlug: string, best: BestSet, date: string): Promise<void> {
  const exercise = await getExercise(exerciseSlug);
  const currentEst = epley1Rm(exercise.pb.weightKg, exercise.pb.reps);
  if (best.est1Rm > currentEst) {
    exercise.pb = { weightKg: best.set.weightKg, reps: best.set.reps, date };
    exercise.updatedAt = new Date().toISOString();
    const res = await db.put(exercise);
    exercise._rev = res.rev;
  }
}

async function saveLog(exerciseSlug: string, date: string, sets: SetEntry[], existing: LogDoc | null): Promise<LogDoc> {
  const now = new Date().toISOString();
  const best = bestSet(sets);

  const doc: LogDoc = {
    _id: logId(date, exerciseSlug),
    _rev: existing?._rev,
    type: 'log',
    date,
    exerciseId: `exercise:${exerciseSlug}`,
    completed: true,
    sets,
    est1Rm: best?.est1Rm ?? null,
    heartRate: existing?.heartRate ?? { avg: null, max: null },
    notes: existing?.notes ?? '',
    createdAt: existing?.createdAt ?? now,
    updatedAt: now,
  };
  const res = await db.put(doc);
  doc._rev = res.rev;

  if (best) await maybeUpdatePb(exerciseSlug, best, date);

  return doc;
}

/**
 * Appends one set to today's log for an exercise, creating the log doc if
 * this is the first set today (spec 5.3). Each tap is a save — there is no
 * separate "complete" step.
 */
export async function logSet(exerciseSlug: string, set: SetEntry): Promise<LogDoc> {
  if (!canLogSet(set.weightKg, set.reps)) {
    throw new Error('A set needs a weight greater than 0kg and at least 1 rep.');
  }
  const date = todayStr();
  const existing = await getLog(date, exerciseSlug);
  const sets = existing ? [...existing.sets, set] : [set];
  return saveLog(exerciseSlug, date, sets, existing);
}

/** Removes one already-logged set today; deletes the log doc entirely if that was the last set. */
export async function removeLoggedSet(exerciseSlug: string, index: number): Promise<LogDoc | null> {
  const date = todayStr();
  const existing = await getLog(date, exerciseSlug);
  if (!existing) return null;

  const sets = existing.sets.filter((_, i) => i !== index);
  if (sets.length === 0) {
    // existing came straight from db.get(), so _rev is always populated —
    // the `| undefined` in LogDoc's type is only for docs not yet persisted.
    if (existing._rev) await db.remove(existing._id, existing._rev);
    return null;
  }
  return saveLog(exerciseSlug, date, sets, existing);
}

// --- Cardio sessions (minimal version of spec 5.4/4.4, pulled forward) ---

export async function saveCardioSession(
  modality: CardioModality,
  speedKmh: number,
  minutes: number,
  bodyWeightKg: number,
): Promise<CardioDoc> {
  const now = new Date().toISOString();
  // `now` alone isn't a safe unique id — toISOString() only has millisecond
  // resolution, so two sessions saved in quick succession (e.g. "Log
  // another") can collide. The suffix disambiguates while keeping ids
  // sorting chronologically, since it only breaks ties within the same ms.
  const suffix = Math.random().toString(36).slice(2, 8);
  const doc: CardioDoc = {
    _id: `cardio:${now}-${suffix}`,
    type: 'cardio',
    date: todayStr(),
    modality,
    intervals: [{ speedKmh, minutes }],
    estimatedKcal: estimateKcal(modality, speedKmh, minutes, bodyWeightKg),
    heartRate: { avg: null, max: null },
    notes: '',
    createdAt: now,
    updatedAt: now,
  };
  const res = await db.put(doc);
  doc._rev = res.rev;
  return doc;
}

/**
 * Cardio sessions are low-volume (a handful a week) so, unlike logs, they're
 * just fetched in one capped batch rather than truly paginated — `cardio:`
 * ids are pure ISO timestamps, so a single descending allDocs scan is
 * already exactly chronological.
 */
export async function getRecentCardioSessions(limit = 50): Promise<CardioDoc[]> {
  const res = await db.allDocs<CardioDoc>({
    include_docs: true,
    descending: true,
    startkey: `cardio:${RANGE_END}`,
    endkey: 'cardio:',
    limit,
  });
  return res.rows.map((row) => row.doc).filter((doc): doc is NonNullable<typeof doc> => doc != null);
}

export async function getCardioForDate(date: string): Promise<CardioDoc[]> {
  const recent = await getRecentCardioSessions(200);
  return recent.filter((c) => c.date === date);
}

/** Cardio sessions between two dates (inclusive), for charts (spec 5.6) — `cardio:` ids sort by date first. */
export async function getCardioInRange(startDate: string, endDate: string): Promise<CardioDoc[]> {
  const res = await db.allDocs<CardioDoc>({
    startkey: `cardio:${startDate}`,
    endkey: `cardio:${endDate}${RANGE_END}`,
    include_docs: true,
  });
  return res.rows.map((row) => row.doc).filter((doc): doc is NonNullable<typeof doc> => doc != null);
}

// --- Meals (spec 4.8 / phase 9) ---

export interface SaveMealInput {
  date: string;
  time: string;
  label: string;
  name: string;
  kind: MealKind;
  volumeMl: number | null;
  calories: number;
  protein: number | null;
  carbs: number | null;
  fat: number | null;
  fibre: number | null;
  sugar: number | null;
  sodium: number | null;
  saturatedFat: number | null;
  notes: string;
}

/** `name`/`kind`/`volumeMl` were all added after some databases already had meal docs without them — read through here so the rest of the app can assume they're always present instead of every call site guarding against `undefined`. */
function normalizeMeal(doc: MealDoc): MealDoc {
  if (doc.name == null) doc.name = '';
  if (doc.kind == null) doc.kind = 'food';
  if (doc.volumeMl === undefined) doc.volumeMl = null;
  return doc;
}

/** One doc per entry, id'd by save time — not by `date`/`time`, which are user-editable and would otherwise force re-keying the doc on every edit (spec 4.8: "Timestamp: defaults to now, editable"). */
export async function saveMeal(input: SaveMealInput): Promise<MealDoc> {
  const now = new Date().toISOString();
  const suffix = Math.random().toString(36).slice(2, 8);
  const doc: MealDoc = {
    _id: `meal:${now}-${suffix}`,
    type: 'meal',
    ...input,
    createdAt: now,
    updatedAt: now,
  };
  const res = await db.put(doc);
  doc._rev = res.rev;
  return doc;
}

/**
 * Meals for one exact date, via the `{type, date}` Mango index that
 * ensureIndexes() already provisions. Unlike cardio/logs, a meal's `date`
 * field can diverge from its save timestamp (the date/time are user-
 * editable), so the id-prefix range trick those use isn't safe here — this
 * goes through the real indexed field instead.
 */
export async function getMealsForDate(date: string): Promise<MealDoc[]> {
  await ensureIndexes();
  // pouchdb-find defaults `limit` to 25 (matching CouchDB's own default) when
  // it's left out — harmless here (25+ meals in a single day is implausible)
  // but explicit so neither call site relies on that default by accident.
  const res = await db.find({ selector: { type: 'meal', date }, limit: 1000 });
  return (res.docs as MealDoc[]).map(normalizeMeal).sort((a, b) => a.time.localeCompare(b.time));
}

/**
 * Meals between two dates (inclusive), oldest first — Progress charts and PT context (spec 4.8/5.6/5.7).
 *
 * The explicit `limit` matters here, unlike most other call sites: this
 * spans many days (Progress's 30-day window, the PT's nutrition context),
 * and pouchdb-find silently caps `find()` at 25 results when no `limit` is
 * given. At a few meals a day that cap was reached in under a week, so
 * everything in the range past the 25th result (in ascending date order —
 * i.e. the *most recent* days of the window) silently came back empty, with
 * no error and no indication the query had been truncated. Confirmed as a
 * real incident: a user's logged meals were present in CouchDB the whole
 * time and visible via raw `_all_docs`, yet absent from every date-ranged
 * view in the app — nothing to do with sync.
 */
export async function getMealsInRange(startDate: string, endDate: string): Promise<MealDoc[]> {
  await ensureIndexes();
  const res = await db.find({ selector: { type: 'meal', date: { $gte: startDate, $lte: endDate } }, limit: 5000 });
  return (res.docs as MealDoc[]).map(normalizeMeal).sort((a, b) => a.date.localeCompare(b.date) || a.time.localeCompare(b.time));
}

/**
 * Most recently *saved* meals, capped — same simplification
 * getRecentCardioSessions makes: good enough for filling in the Timeline's
 * recent history (each doc's own `date` field still drives which day
 * group it lands in), while anything that needs real date-range
 * correctness (daily totals, deficit calc, charts, PT context) goes
 * through getMealsForDate/getMealsInRange above instead.
 */
export async function getRecentMeals(limit = 200): Promise<MealDoc[]> {
  const res = await db.allDocs<MealDoc>({
    include_docs: true,
    descending: true,
    startkey: `meal:${RANGE_END}`,
    endkey: 'meal:',
    limit,
  });
  return res.rows
    .map((row) => row.doc)
    .filter((doc): doc is NonNullable<typeof doc> => doc != null)
    .map(normalizeMeal);
}

/** Every logged meal, latest eaten first. Uses allByType rather than find() so no result limit can silently truncate it. */
export async function getAllMeals(): Promise<MealDoc[]> {
  const docs = await allByType<MealDoc>('meal');
  return docs.map(normalizeMeal).sort((a, b) => b.date.localeCompare(a.date) || b.time.localeCompare(a.time));
}

/** Applies the same changes to each of these meals. */
export async function updateMeals(mealIds: string[], patch: Partial<MacroFields & Pick<MealDoc, 'date' | 'time'>>): Promise<void> {
  const res = await db.allDocs<MealDoc>({ keys: mealIds, include_docs: true });
  const now = new Date().toISOString();
  const docs = res.rows.flatMap((row) => ('doc' in row && row.doc ? [{ ...row.doc, ...patch, updatedAt: now }] : []));
  const results = await db.bulkDocs(docs);
  const failed = results.filter((r) => 'error' in r).length;
  if (failed > 0) throw new Error(`${failed} of ${docs.length} entries could not be updated. Try again.`);
}

/** Removes one logged meal entry — a plain delete, not a soft-archive like exercises (a mislogged meal has no history worth preserving the way a PB does). */
export async function deleteMeal(mealId: string): Promise<void> {
  const doc = await db.get<MealDoc>(mealId);
  if (doc._rev) await db.remove(doc._id, doc._rev);
}

// --- Saved meals / favourites (spec 4.8) ---

export interface SaveSavedMealInput {
  name: string;
  kind: MealKind;
  volumeMl: number | null;
  calories: number;
  protein: number | null;
  carbs: number | null;
  fat: number | null;
  fibre: number | null;
  sugar: number | null;
  sodium: number | null;
  saturatedFat: number | null;
}

/** `kind`/`volumeMl` were added after some databases already had favourites without them — same reasoning as normalizeMeal. */
function normalizeSavedMeal(doc: SavedMealDoc): SavedMealDoc {
  if (doc.kind == null) doc.kind = 'food';
  if (doc.volumeMl === undefined) doc.volumeMl = null;
  return doc;
}

export async function getSavedMeals(): Promise<SavedMealDoc[]> {
  const docs = await allByType<SavedMealDoc>('saved-meal');
  return docs.map(normalizeSavedMeal);
}

/** Favourites are recalled by name alone (the picker table), so two sharing one — differing only by slug suffix — would be indistinguishable in the UI and silently ambiguous to tap. Case/whitespace-insensitive, since "Chicken & Rice" and "chicken & rice " are the same collision in practice. */
async function assertUniqueSavedMealName(name: string, excludeSlug?: string): Promise<void> {
  const target = name.trim().toLowerCase();
  const existing = await getSavedMeals();
  const clash = existing.find((m) => m.name.trim().toLowerCase() === target && slugOf(m._id) !== excludeSlug);
  if (clash) throw new Error(`You already have a favourite named "${clash.name}".`);
}

export async function createSavedMeal(input: SaveSavedMealInput): Promise<SavedMealDoc> {
  await assertUniqueSavedMealName(input.name);
  const slug = await uniqueSlug('saved-meal', input.name, 'meal');
  const now = new Date().toISOString();
  const doc: SavedMealDoc = {
    _id: `saved-meal:${slug}`,
    type: 'saved-meal',
    ...input,
    createdAt: now,
    updatedAt: now,
  };
  const res = await db.put(doc);
  doc._rev = res.rev;
  return doc;
}

export async function updateSavedMeal(
  savedMealSlug: string,
  patch: Partial<
    Pick<SavedMealDoc, 'name' | 'kind' | 'volumeMl' | 'calories' | 'protein' | 'carbs' | 'fat' | 'fibre' | 'sugar' | 'sodium' | 'saturatedFat'>
  >,
): Promise<SavedMealDoc> {
  if (patch.name != null) await assertUniqueSavedMealName(patch.name, savedMealSlug);
  const doc = await db.get<SavedMealDoc>(`saved-meal:${savedMealSlug}`);
  Object.assign(doc, patch, { updatedAt: new Date().toISOString() });
  const res = await db.put(doc);
  doc._rev = res.rev;
  return doc;
}

export async function deleteSavedMeal(savedMealSlug: string): Promise<void> {
  const doc = await db.get<SavedMealDoc>(`saved-meal:${savedMealSlug}`);
  if (doc._rev) await db.remove(doc._id, doc._rev);
}

// --- Supplements (quick-log card on the meal screen) ---

export interface SupplementInput extends MacroFields {
  name: string;
  amount: number | null;
  unit: SupplementUnit;
  extras: SupplementExtras;
}

export async function getSupplements(): Promise<SupplementDoc[]> {
  const docs = await allByType<SupplementDoc>('supplement');
  return docs.sort((a, b) => a.sortOrder - b.sortOrder || a.name.localeCompare(b.name));
}

/** Added after the ones already there, so it lands at the end of the card. */
export async function createSupplement(input: SupplementInput): Promise<SupplementDoc> {
  const existing = await getSupplements();
  const slug = await uniqueSlug('supplement', input.name, 'supplement');
  const now = new Date().toISOString();
  const doc: SupplementDoc = {
    _id: `supplement:${slug}`,
    type: 'supplement',
    ...input,
    sortOrder: Math.max(0, ...existing.map((s) => s.sortOrder)) + 1,
    createdAt: now,
    updatedAt: now,
  };
  const res = await db.put(doc);
  doc._rev = res.rev;
  return doc;
}

export async function updateSupplement(slug: string, patch: Partial<SupplementInput>): Promise<SupplementDoc> {
  const doc = await db.get<SupplementDoc>(`supplement:${slug}`);
  Object.assign(doc, patch, { updatedAt: new Date().toISOString() });
  delete doc.serving; // the amount and unit replace the old free-text dose
  const res = await db.put(doc);
  doc._rev = res.rev;
  return doc;
}

export async function deleteSupplement(slug: string): Promise<void> {
  const doc = await db.get<SupplementDoc>(`supplement:${slug}`);
  if (doc._rev) await db.remove(doc._id, doc._rev);
}

// --- Settings (split in two, spec 8 — see schema.ts's ProfileSettingsDoc/DeviceSettingsDoc comments) ---

export async function getProfileSettings(): Promise<ProfileSettingsDoc> {
  return db.get<ProfileSettingsDoc>('settings:profile');
}

export async function getDeviceSettings(): Promise<DeviceSettingsDoc> {
  return db.get<DeviceSettingsDoc>('settings:device');
}

// Retries on a write conflict instead of just failing — two settings
// changes fired close together (e.g. changing two Config dropdowns in
// quick succession) each read-modify-write the same singleton doc, so
// whichever's PUT lands second needs to re-read the just-written revision
// and re-apply its own patch on top, or it 409s and that change is
// silently lost. Two near-identical copies (profile/device) rather than a
// shared generic — PouchDB's `put()` overloads don't resolve cleanly
// through a generic type parameter, and it's a small enough loop that
// duplicating it beats fighting that.
export async function updateProfileSettings(
  patch: Partial<
    Pick<
      ProfileSettingsDoc,
      | 'heightCm'
      | 'restTimerSeconds'
      | 'gymCode'
      | 'weightUnit'
      | 'heightUnit'
      | 'circumferenceUnit'
      | 'profilePrompt'
      | 'age'
      | 'birthDate'
      | 'sex'
      | 'activityLevel'
      | 'tdeeSource'
      | 'manualTdee'
      | 'calorieTarget'
    >
  >,
): Promise<ProfileSettingsDoc> {
  for (let attempt = 0; ; attempt += 1) {
    const settings = await getProfileSettings();
    Object.assign(settings, patch, { updatedAt: new Date().toISOString() });
    try {
      const res = await db.put(settings);
      settings._rev = res.rev;
      return settings;
    } catch (err) {
      if ((err as PouchDB.Core.Error).status === 409 && attempt < 4) continue;
      throw err;
    }
  }
}

export async function updateDeviceSettings(
  patch: Partial<
    Pick<
      DeviceSettingsDoc,
      'couchDbUrl' | 'couchDbUsername' | 'couchDbPassword' | 'requireUnlock' | 'theme' | 'ptEnabled' | 'llmBaseUrl' | 'llmModel' | 'llmApiKey' | 'lastExportAt'
    >
  >,
): Promise<DeviceSettingsDoc> {
  for (let attempt = 0; ; attempt += 1) {
    const settings = await getDeviceSettings();
    Object.assign(settings, patch, { updatedAt: new Date().toISOString() });
    try {
      const res = await db.put(settings);
      settings._rev = res.rev;
      return settings;
    } catch (err) {
      if ((err as PouchDB.Core.Error).status === 409 && attempt < 4) continue;
      throw err;
    }
  }
}

// --- PT reference notes (spec 8) ---

const REFERENCE_NOTES_MAX_CHARS = 1500;

export async function getReferenceNotes(): Promise<ReferenceNotesDoc> {
  return db.get<ReferenceNotesDoc>('notes:pt-reference');
}

/**
 * Full replace, not append — the AI (or the user, editing directly in
 * Config) is responsible for consolidating older notes rather than letting
 * this grow unbounded. Hard-capped here regardless of caller, since both
 * the save_reference_notes tool and the Config text area go through this
 * one function; content past the cap is truncated rather than rejected, so
 * a save always succeeds.
 */
export async function saveReferenceNotes(content: string): Promise<ReferenceNotesDoc> {
  const trimmed = content.length > REFERENCE_NOTES_MAX_CHARS ? content.slice(0, REFERENCE_NOTES_MAX_CHARS) : content;
  const doc = await getReferenceNotes();
  doc.content = trimmed;
  doc.updatedAt = new Date().toISOString();
  const res = await db.put(doc);
  doc._rev = res.rev;
  return doc;
}

// --- Body metrics (spec 4.5 / 5.5) ---

function metricId(date: string): `metric:${string}` {
  return `metric:${date}`;
}

/**
 * `restingHr` used to be a single `number | null` value; docs saved before
 * that changed to an appendable log (`number[]`) still have the old shape
 * sitting in existing databases. Every read goes through here so the rest
 * of the app can assume the array shape unconditionally instead of each
 * call site needing to guard against it — a doc gets rewritten in the new
 * shape the next time it's saved anyway.
 */
function normalizeMetric(doc: MetricDoc): MetricDoc {
  if (!Array.isArray(doc.restingHr)) {
    const legacyValue = doc.restingHr as unknown;
    doc.restingHr = legacyValue == null ? [] : [legacyValue as number];
  }
  if (doc.waistCm === undefined) doc.waistCm = null;
  if (doc.hipsCm === undefined) doc.hipsCm = null;
  if (doc.chestCm === undefined) doc.chestCm = null;
  if (doc.armCm === undefined) doc.armCm = null;
  if (doc.thighCm === undefined) doc.thighCm = null;
  return doc;
}

export async function getMetric(date: string): Promise<MetricDoc | null> {
  try {
    const doc = await db.get<MetricDoc>(metricId(date));
    return normalizeMetric(doc);
  } catch (err) {
    if ((err as PouchDB.Core.Error).status === 404) return null;
    throw err;
  }
}

/** BMI = weight / height(m)², rounded to 1 decimal. Never hand-entered. */
export function computeBmi(weightKg: number, heightCm: number): number {
  if (weightKg <= 0 || heightCm <= 0) return 0;
  const heightM = heightCm / 100;
  return Math.round((weightKg / (heightM * heightM)) * 10) / 10;
}

export interface SaveMetricInput {
  weightKg: number;
  heightCm: number;
  bloodPressure: BloodPressure;
  waistCm: number | null;
  hipsCm: number | null;
  chestCm: number | null;
  armCm: number | null;
  thighCm: number | null;
}

/**
 * One metric doc per day — re-saving today's weight/height/BP/measurements
 * updates it rather than creating a duplicate. Resting HR is logged
 * separately (see addRestingHrReading) and preserved here, not overwritten
 * by this save.
 */
export async function saveMetric(input: SaveMetricInput): Promise<MetricDoc> {
  const date = todayStr();
  const existing = await getMetric(date);
  const now = new Date().toISOString();
  const doc: MetricDoc = {
    _id: metricId(date),
    _rev: existing?._rev,
    type: 'metric',
    date,
    weightKg: input.weightKg,
    heightCm: input.heightCm,
    bmi: computeBmi(input.weightKg, input.heightCm),
    bloodPressure: input.bloodPressure,
    restingHr: existing?.restingHr ?? [],
    waistCm: input.waistCm,
    hipsCm: input.hipsCm,
    chestCm: input.chestCm,
    armCm: input.armCm,
    thighCm: input.thighCm,
    createdAt: existing?.createdAt ?? now,
    updatedAt: now,
  };
  const res = await db.put(doc);
  doc._rev = res.rev;
  return doc;
}

/**
 * Appends one resting-HR reading to today's log — an "add to log" action
 * like logSet(), not an overwritten single value like weight/BP. If no
 * metric doc exists yet today (HR logged before weight), one is created
 * carrying forward the latest known weight/height so an HR-only entry
 * doesn't force re-entering weight first; that placeholder gets replaced
 * for real the next time weight is saved (saveMetric preserves this array).
 */
export async function addRestingHrReading(bpm: number): Promise<MetricDoc> {
  const date = todayStr();
  const existing = await getMetric(date);
  const now = new Date().toISOString();

  if (existing) {
    existing.restingHr = [...existing.restingHr, bpm];
    existing.updatedAt = now;
    const res = await db.put(existing);
    existing._rev = res.rev;
    return existing;
  }

  const [latestWeight, profile] = await Promise.all([getLatestWeightKg(), getProfileSettings()]);
  const weightKg = latestWeight ?? 0;
  const doc: MetricDoc = {
    _id: metricId(date),
    type: 'metric',
    date,
    weightKg,
    heightCm: profile.heightCm,
    bmi: computeBmi(weightKg, profile.heightCm),
    bloodPressure: { sys: null, dia: null },
    restingHr: [bpm],
    waistCm: null,
    hipsCm: null,
    chestCm: null,
    armCm: null,
    thighCm: null,
    createdAt: now,
    updatedAt: now,
  };
  const res = await db.put(doc);
  doc._rev = res.rev;
  return doc;
}

/** Removes one HR reading from today's log by index; the metric doc itself is kept (weight may still be set). */
export async function removeRestingHrReading(index: number): Promise<MetricDoc | null> {
  const date = todayStr();
  const existing = await getMetric(date);
  if (!existing) return null;

  existing.restingHr = existing.restingHr.filter((_, i) => i !== index);
  existing.updatedAt = new Date().toISOString();
  const res = await db.put(existing);
  existing._rev = res.rev;
  return existing;
}

/** `metric:{date}` ids sort chronologically already — no random suffix needed (one per day, by design). */
export async function getRecentMetrics(limit = 90): Promise<MetricDoc[]> {
  const res = await db.allDocs<MetricDoc>({
    include_docs: true,
    descending: true,
    startkey: `metric:${RANGE_END}`,
    endkey: 'metric:',
    limit,
  });
  return res.rows
    .map((row) => row.doc)
    .filter((doc): doc is NonNullable<typeof doc> => doc != null)
    .map(normalizeMetric);
}

/** Latest logged bodyweight, for the cardio kcal estimate and exercise "use bodyweight" quick-fill. */
export async function getLatestWeightKg(): Promise<number | null> {
  const [latest] = await getRecentMetrics(1);
  return latest?.weightKg ?? null;
}

/** Metric entries between two dates (inclusive), oldest first — the bodyweight chart's series (spec 5.6). */
export async function getMetricsInRange(startDate: string, endDate: string): Promise<MetricDoc[]> {
  const res = await db.allDocs<MetricDoc>({
    startkey: `metric:${startDate}`,
    endkey: `metric:${endDate}${RANGE_END}`,
    include_docs: true,
  });
  return res.rows
    .map((row) => row.doc)
    .filter((doc): doc is NonNullable<typeof doc> => doc != null)
    .map(normalizeMetric);
}

// --- Templates (spec 4.6) ---

export interface SaveTemplateInput {
  name: string;
  exerciseIds: string[];
}

export async function getAllTemplates(): Promise<TemplateDoc[]> {
  return allByType<TemplateDoc>('template');
}

export async function getTemplate(templateSlug: string): Promise<TemplateDoc> {
  return db.get<TemplateDoc>(`template:${templateSlug}`);
}

export async function createTemplate(input: SaveTemplateInput): Promise<TemplateDoc> {
  const slug = await uniqueSlug('template', input.name, 'template');
  const now = new Date().toISOString();
  const doc: TemplateDoc = {
    _id: `template:${slug}`,
    type: 'template',
    name: input.name,
    exerciseIds: input.exerciseIds,
    createdAt: now,
    updatedAt: now,
  };
  const res = await db.put(doc);
  doc._rev = res.rev;
  return doc;
}

export async function updateTemplate(
  templateSlug: string,
  patch: Partial<Pick<TemplateDoc, 'name' | 'exerciseIds'>>,
): Promise<TemplateDoc> {
  const template = await getTemplate(templateSlug);
  Object.assign(template, patch, { updatedAt: new Date().toISOString() });
  const res = await db.put(template);
  template._rev = res.rev;
  return template;
}

export async function deleteTemplate(templateSlug: string): Promise<void> {
  const template = await getTemplate(templateSlug);
  if (template._rev) await db.remove(template._id, template._rev);
}

async function ensureLogStub(exerciseSlug: string, date: string): Promise<void> {
  const existing = await getLog(date, exerciseSlug);
  if (existing) return;
  const now = new Date().toISOString();
  const doc: LogDoc = {
    _id: logId(date, exerciseSlug),
    type: 'log',
    date,
    exerciseId: `exercise:${exerciseSlug}`,
    completed: false,
    sets: [],
    est1Rm: null,
    heartRate: { avg: null, max: null },
    notes: '',
    createdAt: now,
    updatedAt: now,
  };
  await db.put(doc);
}

/**
 * Pre-creates today's log stub for each exercise in the template so it's
 * ready to fill in during the session (spec 4.6). Exercises that already
 * have a log today (stub or with real sets) are left untouched — never
 * duplicated.
 */
export async function startTemplate(templateSlug: string): Promise<void> {
  const template = await getTemplate(templateSlug);
  const date = todayStr();
  for (const exerciseId of template.exerciseIds) {
    await ensureLogStub(slugOf(exerciseId), date);
  }
}

// --- Progress markers (spec 5.6) ---

// `Omit<ProgressMarker, 'id'>` doesn't distribute over the union (a known TS
// gotcha — Omit collapses to the fields common to every member), which would
// silently drop GoalMarker's `metric`/EventMarker's `date`. Spelling out the
// distributed union keeps each variant's own fields intact.
type NewMarker = Omit<GoalMarker, 'id'> | Omit<EventMarker, 'id'>;

export async function addMarker(marker: NewMarker): Promise<ProfileSettingsDoc> {
  const settings = await getProfileSettings();
  const withId = { ...marker, id: crypto.randomUUID() } as ProgressMarker;
  settings.markers = [...settings.markers, withId];
  settings.updatedAt = new Date().toISOString();
  const res = await db.put(settings);
  settings._rev = res.rev;
  return settings;
}

export async function removeMarker(markerId: string): Promise<ProfileSettingsDoc> {
  const settings = await getProfileSettings();
  settings.markers = settings.markers.filter((m) => m.id !== markerId);
  settings.updatedAt = new Date().toISOString();
  const res = await db.put(settings);
  settings._rev = res.rev;
  return settings;
}

// --- PT chat (spec 5.7) ---

/** Chronological (oldest first) — `chat:{ISO timestamp}-{suffix}` ids sort that way already. */
export async function getAllChatMessages(): Promise<ChatDoc[]> {
  return allByType<ChatDoc>('chat');
}

export async function saveChatMessage(
  role: ChatDoc['role'],
  content: string,
  toolCalls?: ToolCallRecord[],
  notice?: string,
): Promise<ChatDoc> {
  const now = new Date().toISOString();
  // Same collision-avoidance as cardio docs: ISO-timestamp ids are only
  // millisecond-resolution, and a streamed reply is saved right after the
  // user's message that prompted it.
  const suffix = Math.random().toString(36).slice(2, 8);
  const doc: ChatDoc = {
    _id: `chat:${now}-${suffix}`,
    type: 'chat',
    role,
    content,
    ...(toolCalls && toolCalls.length > 0 ? { toolCalls } : {}),
    ...(notice ? { notice } : {}),
    createdAt: now,
    updatedAt: now,
  };
  const res = await db.put(doc);
  doc._rev = res.rev;
  return doc;
}

export async function clearChatHistory(): Promise<void> {
  const all = await getAllChatMessages();
  if (all.length === 0) return;
  await db.bulkDocs(all.map((d) => ({ ...d, _deleted: true as const })));
}

/** Updates one tool call's status within the assistant ChatDoc that proposed it (spec 8 confirmation flow) — Confirm/Cancel both go through here. */
export async function updateToolCallStatus(
  chatDocId: string,
  toolCallId: string,
  status: ToolCallRecord['status'],
  resultMessage?: string,
): Promise<ChatDoc> {
  const doc = await db.get<ChatDoc>(chatDocId);
  const call = doc.toolCalls?.find((c) => c.id === toolCallId);
  if (!call) throw new Error(`Tool call ${toolCallId} not found on ${chatDocId}`);
  call.status = status;
  if (resultMessage !== undefined) call.resultMessage = resultMessage;
  doc.updatedAt = new Date().toISOString();
  const res = await db.put(doc);
  doc._rev = res.rev;
  return doc;
}
