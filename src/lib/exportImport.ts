// Full-fidelity backup/restore (spec 7) — the JSON export/import round-trip
// is the source of truth for "lossless"; the CSV files are a read-only
// convenience for spreadsheets, not something Import ever reads back.
import { db, allByType } from './db/index';
import { todayStr } from './format';
import { updateDeviceSettings } from './db/queries';
import type { AnyDoc, CardioDoc, DeviceSettingsDoc, ExerciseDoc, LogDoc, MealDoc, MetricDoc } from './db/schema';

export interface ExportBundle {
  exportedAt: string;
  version: 1;
  docs: AnyDoc[];
}

// Returns T, not Omit<T, '_rev'> — Omit doesn't distribute over a union
// generic (a known TS gotcha, see queries.ts's NewMarker comment), which
// would collapse AnyDoc down to only its common fields. _rev is already
// optional on every doc type, so simply not populating it at runtime is a
// valid T on its own.
function stripRev<T extends { _rev?: string }>(doc: T): T {
  const { _rev, ...rest } = doc;
  return rest as T;
}

/** Every real doc in the database — Mango index design docs are PouchDB-internal, not user data, and get recreated by ensureIndexes() regardless. */
async function getAllUserDocs(): Promise<AnyDoc[]> {
  const res = await db.allDocs<AnyDoc>({ include_docs: true });
  return res.rows
    .map((row) => row.doc)
    .filter((doc): doc is PouchDB.Core.ExistingDocument<AnyDoc & PouchDB.Core.AllDocsMeta> => doc != null)
    .filter((doc) => !doc._id.startsWith('_design/'))
    .map((doc) => stripSecrets(stripRev(doc) as AnyDoc));
}

/** A backup file gets copied around, so it never carries the sync password or LLM API key. */
function stripSecrets(doc: AnyDoc): AnyDoc {
  if (doc._id !== 'settings:device') return doc;
  const { couchDbPassword, llmApiKey, ...rest } = doc as DeviceSettingsDoc;
  return rest;
}

export async function buildExportBundle(): Promise<ExportBundle> {
  return { exportedAt: new Date().toISOString(), version: 1, docs: await getAllUserDocs() };
}

function downloadBlob(filename: string, content: string, mime: string): void {
  const blob = new Blob([content], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}

/** Downloads the full backup, and notes the time for the local-only export reminder. */
export async function exportJson(): Promise<void> {
  const bundle = await buildExportBundle();
  downloadBlob(`gymnassa-export-${todayStr()}.json`, JSON.stringify(bundle, null, 2), 'application/json');
  await updateDeviceSettings({ lastExportAt: bundle.exportedAt });
}

// --- Import ---

export interface ImportResult {
  imported: number;
}

// --- Import validation: every doc is checked before anything is written. ---

type FieldKind = 'string' | 'number' | 'array' | 'object';

/** The doc types an export can hold, how their ids start, and a few fields each must have. */
const DOC_RULES: { type: string; prefix?: string; ids?: string[]; fields: Record<string, FieldKind> }[] = [
  { type: 'muscle', prefix: 'muscle:', fields: { name: 'string' } },
  { type: 'exercise', prefix: 'exercise:', fields: { name: 'string', category: 'string' } },
  { type: 'log', prefix: 'log:', fields: { date: 'string', exerciseId: 'string', sets: 'array' } },
  { type: 'cardio', prefix: 'cardio:', fields: { date: 'string', modality: 'string', intervals: 'array' } },
  { type: 'metric', prefix: 'metric:', fields: { date: 'string' } },
  { type: 'meal', prefix: 'meal:', fields: { date: 'string', calories: 'number' } },
  { type: 'saved-meal', prefix: 'saved-meal:', fields: { name: 'string', calories: 'number' } },
  { type: 'supplement', prefix: 'supplement:', fields: { name: 'string' } },
  { type: 'template', prefix: 'template:', fields: { name: 'string', exerciseIds: 'array' } },
  { type: 'chat', prefix: 'chat:', fields: { role: 'string', content: 'string' } },
  { type: 'notes', ids: ['notes:pt-reference'], fields: { content: 'string' } },
  // settings:app is the pre-split singleton an old backup may hold; the next start splits it.
  { type: 'settings', ids: ['settings:profile', 'settings:device', 'settings:app'], fields: {} },
];

const MAX_LISTED_PROBLEMS = 5;

function kindOf(value: unknown): FieldKind | 'other' {
  if (Array.isArray(value)) return 'array';
  if (value === null) return 'other';
  const t = typeof value;
  return t === 'string' || t === 'number' || t === 'object' ? t : 'other';
}

/** What's wrong with one doc, or null if it's fine. */
function docProblem(doc: unknown, index: number): string | null {
  const where = `Item ${index + 1}`;
  if (kindOf(doc) !== 'object') return `${where} isn't a document.`;
  const d = doc as Record<string, unknown>;
  if (typeof d._id !== 'string' || !d._id) return `${where} has no _id.`;
  const label = `"${d._id}"`;
  for (const key of Object.keys(d)) {
    if (key.startsWith('_') && key !== '_id' && key !== '_rev') return `${label} has an unexpected field "${key}".`;
  }
  if (typeof d.type !== 'string') return `${label} has no type.`;
  const rule = DOC_RULES.find((r) => r.type === d.type);
  if (!rule) return `${label} has an unknown type "${d.type}".`;
  const idOk = rule.prefix ? (d._id as string).startsWith(rule.prefix) && (d._id as string).length > rule.prefix.length : rule.ids?.includes(d._id as string);
  if (!idOk) return `${label} doesn't look like a ${rule.type} document.`;
  for (const [field, kind] of Object.entries(rule.fields)) {
    if (kindOf(d[field]) !== kind) return `${label} is missing ${field} (or it isn't a ${kind}).`;
  }
  return null;
}

/** Throws one message listing what's wrong, or returns the docs once all of them pass. */
export function validateBundle(parsed: unknown): AnyDoc[] {
  if (kindOf(parsed) !== 'object' || !Array.isArray((parsed as Partial<ExportBundle>).docs)) {
    throw new Error('Not a GymNassa export file.');
  }
  const bundle = parsed as Partial<ExportBundle> & { docs: unknown[] };
  if (bundle.version !== undefined && bundle.version !== 1) {
    throw new Error(`This export is format version ${String(bundle.version)}, which this version of the app can't read. Nothing was imported.`);
  }
  const problems: string[] = [];
  const seen = new Set<string>();
  bundle.docs.forEach((doc, i) => {
    const problem = docProblem(doc, i);
    if (problem) {
      problems.push(problem);
      return;
    }
    const id = (doc as { _id: string })._id;
    if (seen.has(id)) problems.push(`"${id}" appears more than once.`);
    seen.add(id);
  });
  if (problems.length > 0) {
    const listed = problems.slice(0, MAX_LISTED_PROBLEMS).join(' ');
    const more = problems.length > MAX_LISTED_PROBLEMS ? ` (and ${problems.length - MAX_LISTED_PROBLEMS} more)` : '';
    throw new Error(`Nothing was imported: the file has ${problems.length} problem${problems.length === 1 ? '' : 's'}. ${listed}${more}`);
  }
  return bundle.docs as AnyDoc[];
}

/**
 * Overwrites existing docs (matched by _id) with the imported version and
 * inserts anything new. On a freshly wiped instance (only the just-reseeded
 * settings/muscle/exercise docs present) this reproduces the exact
 * pre-wipe state; on a non-empty instance it genuinely overwrites, which is
 * exactly what the pre-import warning promises.
 *
 * All or nothing: every doc is validated first, and if any write still fails
 * the ones already written are put back the way they were.
 */
export async function importJson(fileText: string): Promise<ImportResult> {
  let parsed: unknown;
  try {
    parsed = JSON.parse(fileText);
  } catch {
    throw new Error('Not valid JSON. Nothing was imported.');
  }
  const docs = validateBundle(parsed);

  // This device keeps its own connection settings: taking a file's server URL
  // while keeping the stored password would send the password to that URL.
  const incoming = docs.filter((doc) => doc._id !== 'settings:device');
  const before = await db.allDocs<AnyDoc>({ keys: incoming.map((d) => d._id), include_docs: true });
  const previous = new Map<string, AnyDoc & { _rev: string }>();
  for (const row of before.rows) {
    if ('doc' in row && row.doc && !('deleted' in row.value && row.value.deleted)) previous.set(row.id, row.doc as AnyDoc & { _rev: string });
  }

  const prepared: AnyDoc[] = incoming.map((doc) => {
    const old = previous.get(doc._id);
    return old ? { ...doc, _rev: old._rev } : stripRev(doc);
  });

  const results = await db.bulkDocs(prepared);
  const failed = results.filter((r): r is PouchDB.Core.Error => 'error' in r && r.error === true);
  if (failed.length > 0) {
    await rollBack(results, previous);
    throw new Error(`${failed.length} of ${prepared.length} documents couldn't be written, so nothing was imported.`);
  }
  return { imported: prepared.length };
}

/** Puts every doc this import did write back to how it was: the old version, or gone if it was new. */
async function rollBack(
  results: (PouchDB.Core.Response | PouchDB.Core.Error)[],
  previous: Map<string, AnyDoc & { _rev: string }>,
): Promise<void> {
  const undo: (AnyDoc & { _rev: string; _deleted?: boolean })[] = [];
  for (const r of results) {
    if (!('ok' in r) || !r.ok) continue;
    const old = previous.get(r.id);
    undo.push(old ? { ...old, _rev: r.rev } : ({ _id: r.id, _rev: r.rev, _deleted: true } as AnyDoc & { _rev: string; _deleted: boolean }));
  }
  if (undo.length > 0) await db.bulkDocs(undo);
}

// --- CSV export (spec 7: exercises, logs, metrics, cardio) ---

function csvEscape(value: unknown): string {
  const s = value == null ? '' : String(value);
  return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

function toCsv(columns: string[], rows: unknown[][]): string {
  const lines = [columns.join(',')];
  for (const row of rows) lines.push(row.map(csvEscape).join(','));
  return lines.join('\n');
}

function exercisesToCsv(exercises: ExerciseDoc[]): string {
  return toCsv(
    ['id', 'name', 'category', 'equipment', 'primaryMuscles', 'secondaryMuscles', 'repMin', 'repMax', 'standardWeightKg', 'pbWeightKg', 'pbReps', 'pbDate', 'archived'],
    exercises.map((e) => [
      e._id,
      e.name,
      e.category,
      e.equipment,
      e.primaryMuscles.join(';'),
      e.secondaryMuscles.join(';'),
      e.repRange.min,
      e.repRange.max,
      e.standardWeightKg,
      e.pb.weightKg,
      e.pb.reps,
      e.pb.date ?? '',
      e.archived,
    ]),
  );
}

function logsToCsv(logs: LogDoc[]): string {
  return toCsv(
    ['date', 'exerciseId', 'sets', 'est1Rm', 'heartRateAvg', 'heartRateMax', 'notes'],
    logs.map((l) => [
      l.date,
      l.exerciseId,
      l.sets.map((s) => `${s.weightKg}kg×${s.reps}${s.rpe != null ? `@RPE${s.rpe}` : ''}`).join('; '),
      l.est1Rm ?? '',
      l.heartRate.avg ?? '',
      l.heartRate.max ?? '',
      l.notes,
    ]),
  );
}

function metricsToCsv(metrics: MetricDoc[]): string {
  return toCsv(
    ['date', 'weightKg', 'heightCm', 'bmi', 'bpSys', 'bpDia', 'restingHr'],
    metrics.map((m) => [m.date, m.weightKg, m.heightCm, m.bmi, m.bloodPressure.sys ?? '', m.bloodPressure.dia ?? '', m.restingHr.join(';')]),
  );
}

function cardioToCsv(sessions: CardioDoc[]): string {
  return toCsv(
    ['date', 'modality', 'intervals', 'estimatedKcal', 'heartRateAvg', 'heartRateMax', 'notes'],
    sessions.map((c) => [
      c.date,
      c.modality,
      c.intervals.map((iv) => `${iv.speedKmh}km/h×${iv.minutes}min`).join('; '),
      c.estimatedKcal,
      c.heartRate.avg ?? '',
      c.heartRate.max ?? '',
      c.notes,
    ]),
  );
}

function mealsToCsv(meals: MealDoc[]): string {
  return toCsv(
    ['date', 'time', 'label', 'name', 'kind', 'volumeMl', 'calories', 'protein', 'carbs', 'fat', 'fibre', 'sugar', 'sodium', 'saturatedFat', 'notes'],
    meals.map((m) => [
      m.date,
      m.time,
      m.label,
      m.name,
      m.kind,
      m.volumeMl ?? '',
      m.calories,
      m.protein ?? '',
      m.carbs ?? '',
      m.fat ?? '',
      m.fibre ?? '',
      m.sugar ?? '',
      m.sodium ?? '',
      m.saturatedFat ?? '',
      m.notes,
    ]),
  );
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/** Four separate CSV downloads (spec 7 offers this or a zip; no zip library needed this way). Staggered slightly since browsers can throttle/block several simultaneous downloads. */
export async function exportCsvBundle(): Promise<void> {
  const [exercises, logs, metrics, cardio, meals] = await Promise.all([
    allByType<ExerciseDoc>('exercise'),
    allByType<LogDoc>('log'),
    allByType<MetricDoc>('metric'),
    allByType<CardioDoc>('cardio'),
    allByType<MealDoc>('meal'),
  ]);

  const date = todayStr();
  const files: [string, string][] = [
    [`gymnassa-exercises-${date}.csv`, exercisesToCsv(exercises)],
    [`gymnassa-logs-${date}.csv`, logsToCsv(logs)],
    [`gymnassa-metrics-${date}.csv`, metricsToCsv(metrics)],
    [`gymnassa-cardio-${date}.csv`, cardioToCsv(cardio)],
    [`gymnassa-meals-${date}.csv`, mealsToCsv(meals)],
  ];

  for (const [filename, content] of files) {
    downloadBlob(filename, content, 'text/csv');
    await sleep(200);
  }
}
