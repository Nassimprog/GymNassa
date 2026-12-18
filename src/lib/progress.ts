// Pure view-model builders for the Progress screen (spec 5.6) — take
// already-fetched docs and produce chart-ready shapes. Kept separate from
// queries.ts (I/O) the same way cardio.ts separates MET math from
// persistence.
import { addDays, dateStr, parseDateStr, startOfWeek } from './format';
import type { CardioDoc, LogDoc, MuscleCategory } from './db/schema';

export interface HeatmapDay {
  date: string;
  categories: MuscleCategory[];
}

/** One entry per day for the last `days` days (oldest first), ending today. */
export function buildHeatmap(
  days: number,
  logs: LogDoc[],
  cardioSessions: CardioDoc[],
  exerciseCategoryById: ReadonlyMap<string, MuscleCategory>,
): HeatmapDay[] {
  const byDate = new Map<string, Set<MuscleCategory>>();

  function mark(date: string, category: MuscleCategory): void {
    let set = byDate.get(date);
    if (!set) {
      set = new Set();
      byDate.set(date, set);
    }
    set.add(category);
  }

  for (const log of logs) {
    const category = exerciseCategoryById.get(log.exerciseId);
    if (category) mark(log.date, category);
  }
  for (const cardio of cardioSessions) {
    mark(cardio.date, 'cardio');
  }

  const today = new Date();
  const result: HeatmapDay[] = [];
  for (let i = days - 1; i >= 0; i--) {
    const d = dateStr(addDays(today, -i));
    result.push({ date: d, categories: [...(byDate.get(d) ?? [])] });
  }
  return result;
}

const CATEGORY_ORDER: MuscleCategory[] = ['push', 'pull', 'legs', 'cardio', 'other'];

function emptyCategoryCounts(): Record<MuscleCategory, number> {
  return { push: 0, pull: 0, legs: 0, cardio: 0, other: 0 };
}

export interface WeeklyVolumeWeek {
  weekStart: string;
  byCategory: Record<MuscleCategory, number>;
  total: number;
}

/**
 * One bucket per ISO week (Monday start) for the last `weeks` weeks, ending
 * with the current week. Volume unit = total sets logged for exercise-based
 * categories; cardio sessions (which have no "sets") count as 1 unit each —
 * a documented simplification (spec 5.6 allows sets-or-kg, whichever is
 * simplest; sets don't apply to interval cardio sessions at all, so a
 * per-session count is the closest equivalent unit).
 */
export function buildWeeklyVolume(
  weeks: number,
  logs: LogDoc[],
  cardioSessions: CardioDoc[],
  exerciseCategoryById: ReadonlyMap<string, MuscleCategory>,
): WeeklyVolumeWeek[] {
  const byWeek = new Map<string, Record<MuscleCategory, number>>();

  function bucket(weekStart: string): Record<MuscleCategory, number> {
    let counts = byWeek.get(weekStart);
    if (!counts) {
      counts = emptyCategoryCounts();
      byWeek.set(weekStart, counts);
    }
    return counts;
  }

  for (const log of logs) {
    const category = exerciseCategoryById.get(log.exerciseId);
    if (!category) continue;
    const weekStart = dateStr(startOfWeek(parseDateStr(log.date)));
    bucket(weekStart)[category] += log.sets.length;
  }
  for (const cardio of cardioSessions) {
    const weekStart = dateStr(startOfWeek(parseDateStr(cardio.date)));
    bucket(weekStart).cardio += 1;
  }

  const currentWeekStart = startOfWeek(new Date());
  const result: WeeklyVolumeWeek[] = [];
  for (let i = weeks - 1; i >= 0; i--) {
    const weekStart = dateStr(addDays(currentWeekStart, -7 * i));
    const byCategory = byWeek.get(weekStart) ?? emptyCategoryCounts();
    const total = CATEGORY_ORDER.reduce((sum, c) => sum + byCategory[c], 0);
    result.push({ weekStart, byCategory, total });
  }
  return result;
}

export { CATEGORY_ORDER };
