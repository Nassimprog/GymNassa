// Builds the context summary sent as the PT's system message (spec 5.7):
// readable bullets, never the raw database. Everything the user has entered
// about themselves is in it; history is windowed, and MAX_CHARS caps the
// whole thing so it fits a 16k context window (see llm.ts). Settings
// that are credentials or app plumbing (sync login, gym door code, server
// addresses) are deliberately left out.
import {
  getAllExercises,
  getCardioInRange,
  getLogsForExercise,
  getLogsInRange,
  getMealsInRange,
  getMetricsInRange,
  getLatestWeightKg,
  getProfileSettings,
  getRecentMetrics,
  getAllTemplates,
  getSavedMeals,
  getSupplements,
  computeBmi,
  slugOf,
  epley1Rm,
} from '../db/queries';
import { effectiveAge, resolveTdee, resolveCalorieTarget, sumMacros } from '../nutrition';
import { addDays, dateStr, parseDateStr, round1, startOfWeek, todayStr } from '../format';
import { doseText, isEmptySupplement } from '../supplements';
import { CARDIO_MODALITY_LABELS } from '../cardio';
import { CATEGORY_LABELS, CATEGORY_LIST } from '../categories';
import type { ExerciseDoc, GoalMarker, LogDoc, MealDoc, MetricDoc, SetEntry } from '../db/schema';

function isBodyweightGoalMarker(m: { kind: string }): m is GoalMarker {
  return m.kind === 'goal' && (m as GoalMarker).metric === 'bodyweight';
}

const METRIC_WEEKS = 8;
const TRAINING_WEEKS = 4;
const MAX_PBS = 10;
const MAX_WEIGH_INS = 8;
const MAX_CARDIO_SESSIONS = 12;
const MAX_FAVOURITES = 30;
const MAX_CHARS = 14000;

function bestSetOf(sets: SetEntry[]): SetEntry {
  return sets.reduce((best, s) => (epley1Rm(s.weightKg, s.reps) > epley1Rm(best.weightKg, best.reps) ? s : best));
}

function formatSet(s: SetEntry): string {
  return `${s.weightKg}kg×${s.reps}${s.rpe != null ? ` @RPE${s.rpe}` : ''}`;
}

/** The newest entry that actually has this value, from a newest-first list. */
function latestWith<T>(metrics: MetricDoc[], read: (m: MetricDoc) => T | null): { value: T; date: string } | null {
  for (const m of metrics) {
    const value = read(m);
    if (value != null) return { value, date: m.date };
  }
  return null;
}

function formatFeet(cm: number): string {
  const inches = Math.round(cm / 2.54);
  return `${Math.floor(inches / 12)}ft ${inches % 12}in`;
}

async function buildProfileSection(exercisesById: ReadonlyMap<string, ExerciseDoc>): Promise<string[]> {
  const trendStart = dateStr(addDays(new Date(), -(METRIC_WEEKS * 7 - 1)));
  // Newest first, and not date-limited: an old measurement is still the latest one.
  const [settings, metrics] = await Promise.all([getProfileSettings(), getRecentMetrics(1000)]);

  const lines = ['## Profile and body', `- Goal: ${settings.goal}`];

  const heightCm = settings.heightCm > 0 ? settings.heightCm : (latestWith(metrics, (m) => m.heightCm || null)?.value ?? 0);
  lines.push(heightCm > 0 ? `- Height: ${heightCm} cm (${formatFeet(heightCm)})` : '- Height: not entered');
  lines.push(`- Age: ${effectiveAge(settings) ?? 'not entered'}`, `- Sex: ${settings.sex ?? 'not entered'}`);
  lines.push(`- Activity level: ${settings.activityLevel}`);
  if (settings.weightUnit !== 'kg' || settings.heightUnit !== 'cm' || settings.circumferenceUnit !== 'cm') {
    lines.push(
      `- Preferred units: weight ${settings.weightUnit}, height ${settings.heightUnit}, measurements ${settings.circumferenceUnit} (data here is metric)`,
    );
  }

  const weighIns = metrics.filter((m) => m.weightKg > 0);
  const latestWeight = weighIns[0];
  if (latestWeight) {
    const recent = weighIns.filter((m) => m.date >= trendStart);
    const trend = latestWeight.weightKg - (recent[recent.length - 1] ?? latestWeight).weightKg;
    const trendStr = recent.length > 1 ? `, ${trend >= 0 ? '+' : ''}${trend.toFixed(1)}kg over the last ${METRIC_WEEKS} weeks` : '';
    const bmi = heightCm > 0 ? ` (BMI ${computeBmi(latestWeight.weightKg, heightCm)})` : '';
    lines.push(`- Bodyweight: ${latestWeight.weightKg}kg${bmi} as of ${latestWeight.date}${trendStr}`);
    if (weighIns.length > 1) {
      const history = weighIns.slice(0, MAX_WEIGH_INS).map((m) => `${m.date} ${m.weightKg}kg`);
      lines.push(`- Recent weigh-ins (newest first): ${history.join(', ')}`);
    }
  } else {
    lines.push('- No bodyweight entries yet.');
  }

  const { bmr, tdee } = resolveTdee(settings, latestWeight?.weightKg ?? null);
  if (bmr != null) lines.push(`- BMR: ${Math.round(bmr)} kcal/day`);
  if (tdee != null) lines.push(`- TDEE: ${Math.round(tdee)} kcal/day`);
  if (settings.calorieTarget != null) lines.push(`- Calorie target set by the user: ${settings.calorieTarget} kcal/day`);

  const measurements = (
    [
      ['waist', 'waistCm'],
      ['hips', 'hipsCm'],
      ['chest', 'chestCm'],
      ['arm', 'armCm'],
      ['thigh', 'thighCm'],
    ] as const
  ).flatMap(([label, key]) => {
    const found = latestWith(metrics, (m) => m[key]);
    return found ? [`${label} ${found.value} cm (${found.date})`] : [];
  });
  lines.push(`- Body measurements: ${measurements.length ? measurements.join(', ') : 'none entered'}`);

  const bp = latestWith(metrics, (m) =>
    m.bloodPressure.sys != null && m.bloodPressure.dia != null ? `${m.bloodPressure.sys}/${m.bloodPressure.dia}` : null,
  );
  if (bp) lines.push(`- Latest blood pressure: ${bp.value} (${bp.date})`);

  const hr = latestWith(metrics, (m) => m.restingHr[m.restingHr.length - 1] ?? null);
  if (hr) lines.push(`- Latest resting HR: ${hr.value} bpm (${hr.date})`);

  // The protein guidance in the system prompt prefers a goal bodyweight; a
  // goal line is the only place one is recorded.
  const goalWeightMarker = settings.markers.find(isBodyweightGoalMarker);
  if (goalWeightMarker) {
    lines.push(`- Goal bodyweight: ${goalWeightMarker.targetValue}kg ("${goalWeightMarker.label}")`);
  }
  for (const m of settings.markers) {
    if (m.kind === 'event') lines.push(`- Event: ${m.label} on ${m.date}`);
    else if (m.metric === 'est1rm') {
      const name = (m.exerciseId && exercisesById.get(m.exerciseId)?.name) || 'exercise';
      lines.push(`- Strength goal: ${name} est. 1RM ${m.targetValue}kg ("${m.label}")`);
    }
  }

  return lines;
}

async function buildTrainingSection(exercisesById: ReadonlyMap<string, ExerciseDoc>): Promise<string[]> {
  const today = todayStr();
  const start = dateStr(addDays(new Date(), -(TRAINING_WEEKS * 7 - 1)));
  const logs = await getLogsInRange(start, today);

  const byExercise = new Map<string, LogDoc[]>();
  for (const log of logs) {
    const arr = byExercise.get(log.exerciseId) ?? [];
    arr.push(log);
    byExercise.set(log.exerciseId, arr);
  }

  const lines = [`## Recent training (last ${TRAINING_WEEKS} weeks)`];
  if (byExercise.size === 0) {
    lines.push('- No training sessions logged in this period.');
    return lines;
  }

  for (const [exerciseId, exLogs] of byExercise) {
    const name = exercisesById.get(exerciseId)?.name ?? 'Exercise';
    exLogs.sort((a, b) => a.date.localeCompare(b.date));
    const latest = exLogs[exLogs.length - 1];
    const best = bestSetOf(latest.sets);
    const sets = latest.sets.map(formatSet).join(', ');
    const hr = latest.heartRate.avg != null ? `, avg HR ${latest.heartRate.avg}` : '';
    const notes = latest.notes ? `, notes: "${latest.notes}"` : '';

    // Look at the exercise's full history (not just this window) so the
    // delta is against the true previous session, even if that session
    // fell just outside the training window.
    const fullHistory = await getLogsForExercise(slugOf(exerciseId));
    const idx = fullHistory.findIndex((l) => l._id === latest._id);
    const prev = idx > 0 ? fullHistory[idx - 1] : null;
    const delta = prev && latest.est1Rm != null && prev.est1Rm != null ? latest.est1Rm - prev.est1Rm : null;
    const deltaStr = delta == null ? '' : `, ${delta >= 0 ? '+' : ''}${delta.toFixed(1)}kg est.1RM vs previous session`;

    lines.push(
      `- ${name} (${latest.date}, ${exLogs.length} session(s)): sets ${sets}; best ${formatSet(best)}, est. 1RM ${latest.est1Rm ?? '—'}kg${deltaStr}${hr}${notes}`,
    );
  }

  return lines;
}

function buildPbSection(exercises: ExerciseDoc[]): string[] {
  const withPb = exercises
    .filter((e) => e.pb.reps > 0)
    .map((e) => ({ e, est: epley1Rm(e.pb.weightKg, e.pb.reps) }))
    .sort((a, b) => b.est - a.est)
    .slice(0, MAX_PBS);

  const lines = ['## Current PBs (top by est. 1RM)'];
  if (withPb.length === 0) {
    lines.push('- No PBs recorded yet.');
    return lines;
  }
  for (const { e, est } of withPb) {
    lines.push(`- ${e.name}: ${e.pb.weightKg}kg×${e.pb.reps} (est. 1RM ${est}kg)${e.pb.date ? ` on ${e.pb.date}` : ''}`);
  }
  return lines;
}

async function buildCardioSection(): Promise<string[]> {
  const today = todayStr();
  const start = dateStr(addDays(new Date(), -(TRAINING_WEEKS * 7 - 1)));
  const sessions = await getCardioInRange(start, today);

  const byWeek = new Map<string, { minutes: number; kcal: number }>();
  for (const c of sessions) {
    const weekStart = dateStr(startOfWeek(parseDateStr(c.date)));
    const bucket = byWeek.get(weekStart) ?? { minutes: 0, kcal: 0 };
    bucket.minutes += c.intervals.reduce((sum, iv) => sum + iv.minutes, 0);
    bucket.kcal += c.estimatedKcal;
    byWeek.set(weekStart, bucket);
  }

  const lines = [`## Cardio (last ${TRAINING_WEEKS} weeks, weekly totals)`];
  if (byWeek.size === 0) {
    lines.push('- No cardio sessions logged in this period.');
    return lines;
  }
  for (const [weekStart, { minutes, kcal }] of [...byWeek.entries()].sort((a, b) => a[0].localeCompare(b[0]))) {
    lines.push(`- Week of ${weekStart}: ${minutes} min, ~${Math.round(kcal)} kcal`);
  }
  const newestFirst = [...sessions].sort((a, b) => b.date.localeCompare(a.date)).slice(0, MAX_CARDIO_SESSIONS);
  for (const s of newestFirst) {
    const intervals = s.intervals
      .map((iv) => `${iv.minutes} min${iv.speedKmh > 0 ? ` at ${iv.speedKmh} km/h` : ''}`)
      .join(' + ');
    const hr = s.heartRate.avg != null ? `, avg HR ${s.heartRate.avg}` : '';
    const notes = s.notes ? `, notes: "${s.notes}"` : '';
    lines.push(`  - ${s.date} ${CARDIO_MODALITY_LABELS[s.modality]}: ${intervals}, ~${Math.round(s.estimatedKcal)} kcal${hr}${notes}`);
  }
  return lines;
}

const NUTRITION_DAYS = 7;

/** Last 7 days of nutrition (spec 4.8/7) — daily totals, macro averages, TDEE/surplus-deficit, and any gaps the PT might otherwise not notice from the raw data alone. */
async function buildNutritionSection(): Promise<string[]> {
  const today = todayStr();
  const start = dateStr(addDays(new Date(), -(NUTRITION_DAYS - 1)));
  const [profile, meals, latestWeightKg] = await Promise.all([
    getProfileSettings(),
    getMealsInRange(start, today),
    getLatestWeightKg(),
  ]);

  const { tdee } = resolveTdee(profile, latestWeightKg);
  const target = resolveCalorieTarget(tdee, profile.calorieTarget);

  const lines = [`## Nutrition — meals logged (last ${NUTRITION_DAYS} days)`];
  lines.push(
    target != null
      ? `- TDEE/target: ${target} kcal/day${profile.calorieTarget != null ? ' (manual override)' : ''}`
      : "- TDEE not set up yet (needs age, sex, height, and a logged bodyweight — see Config).",
  );

  const byDate = new Map<string, MealDoc[]>();
  for (let i = NUTRITION_DAYS - 1; i >= 0; i--) byDate.set(dateStr(addDays(new Date(), -i)), []);
  for (const m of meals) byDate.get(m.date)?.push(m);

  const daysWithMeals = [...byDate.entries()].filter(([, dayMeals]) => dayMeals.length > 0);
  const daysWithNoMeals = [...byDate.keys()].filter((d) => (byDate.get(d)?.length ?? 0) === 0);

  if (daysWithMeals.length === 0) {
    lines.push(`- No meals logged in the last ${NUTRITION_DAYS} days.`);
    return lines;
  }

  const dailyTotals = daysWithMeals.map(([date, dayMeals]) => ({ date, ...sumMacros(dayMeals) }));
  const avg = (key: 'calories' | 'protein' | 'carbs' | 'fat') =>
    Math.round(dailyTotals.reduce((sum, t) => sum + t[key], 0) / dailyTotals.length);
  lines.push(
    `- Average on logged days: ${avg('calories')} kcal, ${avg('protein')}g protein, ${avg('carbs')}g carbs, ${avg('fat')}g fat`,
  );

  if (target != null) {
    const diff = avg('calories') - target;
    lines.push(
      diff >= 0 ? `- On average ${diff} kcal over target (surplus)` : `- On average ${Math.abs(diff)} kcal under target (deficit)`,
    );
  }

  // Per-meal detail, not just daily totals — so the PT can actually answer
  // "what did I have for lunch yesterday" from context alone, the same way
  // buildTrainingSection lists real sets rather than just a weekly volume
  // number. There's no dedicated read tool for this (spec 8's tools are for
  // actions, confirmed by the user before they write anything) — meals are
  // low-volume enough that listing them here, like training/cardio/PBs
  // above, is simpler than adding a read-only tool-call path.
  for (const [date, dayMeals] of daysWithMeals) {
    const total = sumMacros(dayMeals).calories;
    lines.push(`  - ${date}: ${total} kcal total`);
    for (const m of dayMeals) {
      const title = m.name ? `${m.label} — ${m.name}` : m.label;
      const macroParts = [
        m.kind === 'drink' && m.volumeMl != null ? `${m.volumeMl}ml` : null,
        m.protein != null ? `${m.protein}g protein` : null,
        m.carbs != null ? `${m.carbs}g carbs` : null,
        m.fat != null ? `${m.fat}g fat` : null,
        m.saturatedFat != null ? `${m.saturatedFat}g sat fat` : null,
        m.fibre != null ? `${m.fibre}g fibre` : null,
        m.sugar != null ? `${m.sugar}g sugar` : null,
        m.sodium != null ? `${m.sodium}mg sodium` : null,
        m.notes ? `notes: "${m.notes}"` : null,
      ].filter((p): p is string => p != null);
      lines.push(`    - ${m.time} ${title}: ${m.calories} kcal${macroParts.length ? ` (${macroParts.join(', ')})` : ''}`);
    }
  }
  if (daysWithNoMeals.length > 0) lines.push(`- No meals logged: ${daysWithNoMeals.join(', ')}`);

  return lines;
}

/** The Supplements card: what log_supplement can log, and what each dose holds. */
async function buildSupplementsSection(): Promise<string[]> {
  const list = await getSupplements();
  const lines = [
    '## Supplements (saved on the Supplements card; doses logged from it appear above as meals labelled "Supplement")',
  ];
  if (list.length === 0) lines.push('- None saved.');
  for (const s of list) {
    if (isEmptySupplement(s)) {
      lines.push(`- ${s.name}: no dose set yet (usually measured in ${s.unit})`);
      continue;
    }
    const parts = [
      doseText(s) || null,
      `${round1(s.calories)} kcal`,
      s.protein ? `${round1(s.protein)}g protein` : null,
    ].filter((p): p is string => p != null);
    lines.push(`- ${s.name}: ${parts.join(', ')} per dose`);
  }
  return lines;
}

/** Templates, favourite meals and the exercise library: what the user has set up, as opposed to what they've done. */
async function buildSavedSection(exercises: ExerciseDoc[], exercisesById: ReadonlyMap<string, ExerciseDoc>): Promise<string[]> {
  const [templates, favourites] = await Promise.all([getAllTemplates(), getSavedMeals()]);

  const lines = ['## Saved templates, favourites and exercise library'];
  for (const t of templates) {
    const names = t.exerciseIds.map((id) => exercisesById.get(id)?.name).filter((n) => n != null);
    lines.push(`- Template "${t.name}": ${names.join(', ')}`);
  }
  for (const f of favourites.slice(0, MAX_FAVOURITES)) {
    lines.push(`- Favourite ${f.kind}: ${f.name}, ${f.calories} kcal${f.protein != null ? `, ${f.protein}g protein` : ''}`);
  }
  for (const category of CATEGORY_LIST) {
    const names = exercises.filter((e) => !e.archived && e.category === category).map((e) => e.name);
    if (names.length) lines.push(`- ${CATEGORY_LABELS[category]} exercises: ${names.join(', ')}`);
  }
  return lines;
}

/** Builds the PouchDB summary sent as the PT's system message (spec 5.7). */
export async function buildContextSummary(): Promise<string> {
  const exercises = await getAllExercises();
  const exercisesById = new Map(exercises.map((e) => [e._id, e]));

  const [profile, training, cardio, nutrition, supplements, saved] = await Promise.all([
    buildProfileSection(exercisesById),
    buildTrainingSection(exercisesById),
    buildCardioSection(),
    buildNutritionSection(),
    buildSupplementsSection(),
    buildSavedSection(exercises, exercisesById),
  ]);
  const pbs = buildPbSection(exercises);

  // Nutrition ahead of training/PBs/cardio: MAX_CHARS below truncates the
  // joined text from the end, and training in particular is unbounded (one
  // line per distinct exercise logged in the window) — without this order,
  // an active lifter's training section could silently crowd nutrition out
  // entirely, which is exactly what made meal data look unavailable to the
  // PT even though it was being built correctly.
  // Supplements right after nutrition: short, and log_supplement needs the names.
  const sections = [profile, nutrition, supplements, training, pbs, cardio, saved];
  let text = sections.map((s) => s.join('\n')).join('\n\n');
  if (text.length > MAX_CHARS) text = `${text.slice(0, MAX_CHARS)}\n…(truncated)`;
  return text;
}
