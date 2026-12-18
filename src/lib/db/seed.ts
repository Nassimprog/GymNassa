import { db, ensureIndexes } from './index';
import { EPOCH } from '../conflicts';
import { MUSCLE_SEED } from './seedData/muscles';
import { EXERCISE_SEED } from './seedData/exercises';
import {
  SUPPLEMENT_SEED,
  SUPPLEMENT_SEED_VERSION,
  SUPPLEMENT_SUGGESTIONS,
  RETIRED_SUPPLEMENT_IDS,
} from './seedData/supplements';
import {
  REP_RANGE_BY_GOAL,
  type DeviceSettingsDoc,
  type ExerciseDoc,
  type Goal,
  type MuscleDoc,
  type ProfileSettingsDoc,
  type ProgressMarker,
  type ReferenceNotesDoc,
  type SupplementDoc,
  type WeightUnit,
  type HeightUnit,
} from './schema';

const DEFAULT_GOAL: Goal = 'hypertrophy';

/** Shape of the pre-phase-8 singleton (`settings:app`) — kept only so a still-unmigrated database can be read once and split. Not exported; nothing else should ever see this shape again. */
interface LegacySettingsDoc {
  _id: 'settings:app';
  _rev?: string;
  heightCm: number;
  goal: Goal;
  weightUnit: WeightUnit;
  heightUnit: HeightUnit;
  ollamaUrl: string;
  ollamaModel: string;
  couchDbUrl: string;
  couchDbUsername: string;
  gymCode: string;
  theme: 'dark' | 'light';
  restTimerSeconds: number;
  markers: ProgressMarker[];
}

// Everything created here is dated EPOCH, so that in a sync conflict any real
// edit beats it (see conflicts.ts). That also keeps a fresh install's docs
// identical from one device to the next. The re-syncing of existing docs
// below leaves updatedAt alone for the same reason: it isn't the user's edit.

async function seedMuscles(): Promise<void> {
  const newDocs: MuscleDoc[] = [];
  const updatedDocs: MuscleDoc[] = [];
  for (const m of MUSCLE_SEED) {
    const id = `muscle:${m.id}` as const;
    let existing: MuscleDoc | undefined;
    try {
      existing = await db.get<MuscleDoc>(id);
    } catch (err) {
      if ((err as PouchDB.Core.Error).status !== 404) throw err;
    }
    if (!existing) {
      newDocs.push({
        _id: id,
        type: 'muscle',
        name: m.name,
        group: m.group,
        groupName: m.groupName,
        category: m.category,
        svgIds: m.svgIds,
        createdAt: EPOCH,
        updatedAt: EPOCH,
      });
      continue;
    }
    // svgIds moved from the old hand-drawn SVG's custom IDs to the
    // body-muscles library's own muscle IDs (spec 7 follow-up) — re-sync an
    // existing doc's svgIds so an install seeded before that change doesn't
    // keep pointing at IDs the new diagram doesn't recognise.
    if (JSON.stringify(existing.svgIds) !== JSON.stringify(m.svgIds)) {
      existing.svgIds = m.svgIds;
      updatedDocs.push(existing);
    }
  }
  if (newDocs.length) await db.bulkDocs(newDocs);
  if (updatedDocs.length) await db.bulkDocs(updatedDocs);
}

async function seedExercises(goal: Goal): Promise<void> {
  const repRange = REP_RANGE_BY_GOAL[goal];
  const newDocs: ExerciseDoc[] = [];
  const updatedDocs: ExerciseDoc[] = [];
  for (const e of EXERCISE_SEED) {
    const id = `exercise:${e.id}` as const;
    const primaryMuscles = e.primaryMuscles.map((m) => `muscle:${m}`);
    const secondaryMuscles = e.secondaryMuscles.map((m) => `muscle:${m}`);
    let existing: ExerciseDoc | undefined;
    try {
      existing = await db.get<ExerciseDoc>(id);
    } catch (err) {
      if ((err as PouchDB.Core.Error).status !== 404) throw err;
    }
    if (!existing) {
      newDocs.push({
        _id: id,
        type: 'exercise',
        name: e.name,
        primaryMuscles,
        secondaryMuscles,
        category: e.category,
        equipment: e.equipment,
        isCardio: e.isCardio,
        repRange: { ...repRange },
        pb: { weightKg: 0, reps: 0, date: null },
        standardWeightKg: 0,
        notes: '',
        archived: false,
        createdAt: EPOCH,
        updatedAt: EPOCH,
      });
      continue;
    }
    // primaryMuscles/secondaryMuscles/category are seed-owned until the user
    // changes them (the PT's update_exercise), unlike standardWeightKg/
    // repRange/notes/pb/archived which must always survive untouched. Re-sync an existing doc's muscle refs against the
    // current seed so a database seeded before a muscle-mapping correction
    // (this one, or a future one) doesn't keep pointing at stale data
    // forever — same idempotent-backfill shape as seedMuscles() above.
    if (existing.classificationEdited) continue;
    let dirty = false;
    if (
      JSON.stringify(existing.primaryMuscles) !== JSON.stringify(primaryMuscles) ||
      JSON.stringify(existing.secondaryMuscles) !== JSON.stringify(secondaryMuscles)
    ) {
      existing.primaryMuscles = primaryMuscles;
      existing.secondaryMuscles = secondaryMuscles;
      dirty = true;
    }
    if (existing.category !== e.category) {
      existing.category = e.category;
      dirty = true;
    }
    if (dirty) updatedDocs.push(existing);
  }
  if (newDocs.length) await db.bulkDocs(newDocs);
  if (updatedDocs.length) await db.bulkDocs(updatedDocs);
}

/**
 * The starter supplements (names and units only, never amounts or nutrition
 * figures: those are the user's to enter). A version on the (synced) profile
 * records which list this profile has had, so ones the user deletes don't come
 * back. Moving to version 3 removes the earlier starters the user never touched
 * (still dated to the epoch); ones they edited stay. Ids are fixed and
 * the docs identical on every device, so two devices seeding at once agree. A
 * profile created just now already carries the version, so a new install
 * writes nothing extra to it (a seeded doc must stay identical from device to
 * device).
 */
async function seedSupplements(profile: ProfileSettingsDoc, profileIsNew: boolean): Promise<void> {
  const have = profileIsNew ? 0 : (profile.supplementsSeedVersion ?? (profile.supplementsSeeded ? 1 : 0));
  if (have >= SUPPLEMENT_SEED_VERSION) return;
  const docs: SupplementDoc[] = [];
  for (const [i, s] of SUPPLEMENT_SEED.entries()) {
    // Both were in every earlier list: a profile that had them and deleted them meant it.
    if (have > 0) continue;
    const id = `supplement:${s.id}` as const;
    if (await tryGet(id)) continue;
    docs.push({
      _id: id,
      type: 'supplement',
      name: s.name,
      amount: null,
      unit: s.unit,
      calories: 0,
      protein: null,
      carbs: null,
      fat: null,
      fibre: null,
      sugar: null,
      sodium: null,
      saturatedFat: null,
      sortOrder: i + 1,
      createdAt: EPOCH,
      updatedAt: EPOCH,
    });
  }
  if (have > 0) {
    for (const id of RETIRED_SUPPLEMENT_IDS) {
      const doc = await tryGet<SupplementDoc>(`supplement:${id}`);
      if (doc && doc.updatedAt === EPOCH) docs.push({ ...doc, _deleted: true } as SupplementDoc);
    }
  }
  if (docs.length) await db.bulkDocs(docs);
  if (profile.supplementsSeedVersion === SUPPLEMENT_SEED_VERSION) return;
  // An existing install. Not the user's edit, so updatedAt stays as it is (see the note above).
  profile.supplementsSeeded = true;
  profile.supplementsSeedVersion = SUPPLEMENT_SEED_VERSION;
  const res = await db.put(profile);
  profile._rev = res.rev;
}

/**
 * The first starter supplements had a made-up serving text and typical
 * calories and protein. Ones the user never touched go back to just a name and
 * unit; ones they edited keep their figures and gain an empty amount.
 */
async function migrateSupplements(): Promise<void> {
  const res = await db.allDocs<SupplementDoc>({ startkey: 'supplement:', endkey: 'supplement:\ufff0', include_docs: true });
  const fixed: SupplementDoc[] = [];
  for (const row of res.rows) {
    const doc = row.doc;
    if (!doc || doc.unit !== undefined) continue;
    const seed = SUPPLEMENT_SUGGESTIONS.find((s) => `supplement:${s.id}` === doc._id);
    doc.amount = null;
    doc.unit = seed?.unit ?? 'g';
    if (doc.updatedAt === EPOCH) {
      doc.calories = 0;
      doc.protein = null;
      doc.carbs = null;
      doc.fat = null;
      delete doc.serving;
    }
    fixed.push(doc);
  }
  if (fixed.length) await db.bulkDocs(fixed);
}

async function tryGet<T>(id: string): Promise<T | undefined> {
  try {
    return await db.get<T>(id);
  } catch (err) {
    if ((err as PouchDB.Core.Error).status === 404) return undefined;
    throw err;
  }
}

interface SplitSettings {
  profile: ProfileSettingsDoc;
  device: DeviceSettingsDoc;
  /** True when this run created the profile doc. */
  profileIsNew: boolean;
}

/**
 * Idempotent settings bootstrap, handling three cases on every boot:
 *  - Fresh install: no legacy doc, no profile/device docs yet — create both fresh.
 *  - First boot after this phase shipped: a legacy `settings:app` singleton
 *    exists — split its fields into the two new docs, then delete it.
 *  - Every boot after that: profile/device already exist — just backfill
 *    any field added since (profilePrompt) the same way seedMuscles/
 *    seedExercises backfill their own docs.
 * A half-completed migration (bulkDocs succeeded but the legacy delete
 * didn't, say) is handled the same way as case 2 — profile/device already
 * existing just skips their creation, and the legacy doc still gets a
 * best-effort delete attempt at the end.
 */
async function seedSettings(): Promise<SplitSettings> {
  const legacy = await tryGet<LegacySettingsDoc>('settings:app');
  let profile = await tryGet<ProfileSettingsDoc>('settings:profile');
  let device = await tryGet<DeviceSettingsDoc>('settings:device');
  const isNewInstall = !device && !legacy;
  const profileIsNew = !profile;

  if (!profile) {
    const ts = legacy ? new Date().toISOString() : EPOCH;
    profile = {
      _id: 'settings:profile',
      type: 'settings',
      heightCm: legacy?.heightCm ?? 0,
      goal: legacy?.goal ?? DEFAULT_GOAL,
      weightUnit: legacy?.weightUnit ?? 'kg',
      heightUnit: legacy?.heightUnit ?? 'cm',
      circumferenceUnit: 'cm',
      supplementsSeeded: true,
      supplementsSeedVersion: SUPPLEMENT_SEED_VERSION,
      gymCode: legacy?.gymCode ?? '',
      restTimerSeconds: legacy?.restTimerSeconds ?? 90,
      markers: legacy?.markers ?? [],
      profilePrompt: '',
      // Nutrition (spec 4.8) — age/sex genuinely unknown until entered, so
      // BMR/TDEE just don't show (see nutrition.ts's missingTdeeInputs)
      // rather than silently computing off a guess. activityLevel still
      // needs *some* valid default even though it's inert until age/sex
      // are set — 'moderate' is the least-wrong neutral guess of the five.
      birthDate: null,
      age: null,
      sex: null,
      activityLevel: 'moderate',
      tdeeSource: 'estimated',
      manualTdee: null,
      calorieTarget: null,
      // The PT's settings are per device now; only the old singleton has any to keep.
      ...(legacy ? { ollamaUrl: legacy.ollamaUrl, ollamaModel: legacy.ollamaModel } : {}),
      createdAt: ts,
      updatedAt: ts,
    };
    const res = await db.put(profile);
    profile._rev = res.rev;
  } else if (
    profile.profilePrompt == null ||
    profile.activityLevel == null ||
    (profile as Partial<ProfileSettingsDoc>).circumferenceUnit == null
  ) {
    // Backfill for a profile doc split/created before profilePrompt, the
    // nutrition fields or circumferenceUnit existed — same idempotent-backfill shape as
    // seedMuscles/seedExercises above.
    if (profile.profilePrompt == null) profile.profilePrompt = '';
    if ((profile as Partial<ProfileSettingsDoc>).circumferenceUnit == null) profile.circumferenceUnit = 'cm';
    if (profile.activityLevel == null) {
      profile.age = null;
      profile.sex = null;
      profile.activityLevel = 'moderate';
      profile.tdeeSource = 'estimated';
      profile.manualTdee = null;
      profile.calorieTarget = null;
    }
    const res = await db.put(profile);
    profile._rev = res.rev;
  }

  if (!device) {
    const ts = legacy ? new Date().toISOString() : EPOCH;
    device = {
      _id: 'settings:device',
      type: 'settings',
      couchDbUrl: legacy?.couchDbUrl ?? '',
      couchDbUsername: legacy?.couchDbUsername ?? '',
      theme: legacy?.theme ?? 'dark',
      createdAt: ts,
      updatedAt: ts,
    };
    const res = await db.put(device);
    device._rev = res.rev;
  }

  // The PT's settings moved here from the synced profile doc (and before that
  // lived here under other names). Carried over once; an install that had a
  // model set keeps the PT on, a new one starts with it off.
  if (device.ptEnabled === undefined) {
    const old = device as DeviceSettingsDoc & { ollamaUrl?: string; ollamaModel?: string };
    device.llmBaseUrl = isNewInstall ? '' : profile.ollamaUrl || old.ollamaUrl || '';
    device.llmModel = isNewInstall ? '' : profile.ollamaModel || old.ollamaModel || '';
    device.ptEnabled = !!device.llmModel;
    delete old.ollamaUrl;
    delete old.ollamaModel;
    const res = await db.put(device);
    device._rev = res.rev;
  }

  // The export reminder counts from here. This doc never syncs, so the real
  // time is fine (no EPOCH needed). An older install starts counting today.
  if (!device.installedAt) {
    device.installedAt = new Date().toISOString();
    const res = await db.put(device);
    device._rev = res.rev;
  }

  if (legacy?._rev) {
    try {
      await db.remove(legacy._id, legacy._rev);
    } catch {
      // Already gone, or a conflict from a previous partial migration
      // attempt — either way the two new docs above are already correct,
      // so this is not worth failing bootstrap over.
    }
  }

  return { profile, device, profileIsNew };
}

async function seedReferenceNotes(): Promise<void> {
  const existing = await tryGet<ReferenceNotesDoc>('notes:pt-reference');
  if (existing) return;
  const doc: ReferenceNotesDoc = {
    _id: 'notes:pt-reference',
    type: 'notes',
    content: '',
    createdAt: EPOCH,
    updatedAt: EPOCH,
  };
  await db.put(doc);
}

/** Idempotent bootstrap: safe to call on every app start. */
export async function seedIfNeeded(): Promise<SplitSettings> {
  await ensureIndexes();
  const settings = await seedSettings();
  await seedReferenceNotes();
  await seedMuscles();
  await seedExercises(settings.profile.goal);
  await migrateSupplements();
  await seedSupplements(settings.profile, settings.profileIsNew);
  return settings;
}
