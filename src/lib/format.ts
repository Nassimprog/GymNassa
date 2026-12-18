import type { CardioDoc, MacroFields, MetricDoc, SetEntry, WeightUnit } from './db/schema';
import { formatBodyWeight } from './units';

/** At most one decimal place, so adding 35.1 and 70.3 doesn't show as 105.39999999999999. */
export function round1(n: number): number {
  return Math.round(n * 10) / 10;
}

const COUNT_UNITS = new Set(['scoop', 'capsule', 'tablet']);

/** "5 g", "2,000 IU", "2 scoops". Falls back to the old free-text dose, then to nothing. */
export function formatDose(s: { amount: number | null; unit: string; serving?: string }): string {
  if (s.amount == null) return s.serving ?? '';
  const unit = COUNT_UNITS.has(s.unit) && s.amount !== 1 ? `${s.unit}s` : s.unit;
  return `${s.amount.toLocaleString()} ${unit}`;
}

export function todayStr(): string {
  return dateStr(new Date());
}

/** "14:05", local time — the meal logger's default timestamp (spec 4.8). */
export function nowTimeStr(): string {
  const d = new Date();
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}

/** YYYY-MM-DD in local time (not UTC) — matches how every date-prefixed doc id is built. */
export function dateStr(d: Date): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

/** "Saturday" — the PT's system prompt (chat.svelte.ts) needs this alongside todayStr()/nowTimeStr() so "last Tuesday" resolves to an actual date instead of the model guessing from its training cutoff. */
export function dayOfWeek(d: Date): string {
  return d.toLocaleDateString(undefined, { weekday: 'long' });
}

/** "08-11-2026" — dd-mm-yyyy, for the PT's own prose (chat.svelte.ts: stated to the user, never a tool argument, which stays dateStr()'s YYYY-MM-DD). Never used for storage/doc ids/sorting — dateStr() owns that, deliberately unambiguous and lexically sortable. */
export function dateStrDMY(d: Date): string {
  return `${String(d.getDate()).padStart(2, '0')}-${String(d.getMonth() + 1).padStart(2, '0')}-${d.getFullYear()}`;
}

export function parseDateStr(s: string): Date {
  return new Date(`${s}T00:00:00`);
}

export function addDays(d: Date, n: number): Date {
  const copy = new Date(d);
  copy.setDate(copy.getDate() + n);
  return copy;
}

/** Monday of the week containing `d` (ISO-style week start). */
export function startOfWeek(d: Date): Date {
  const copy = new Date(d);
  const day = copy.getDay(); // 0 = Sunday
  const diff = day === 0 ? -6 : 1 - day;
  copy.setDate(copy.getDate() + diff);
  copy.setHours(0, 0, 0, 0);
  return copy;
}

/** "26 Jul" — compact axis label, no year (charts stay within one year of context). */
export function formatShortDate(dateOrStr: Date | string): string {
  const d = typeof dateOrStr === 'string' ? parseDateStr(dateOrStr) : dateOrStr;
  return d.toLocaleDateString(undefined, { day: 'numeric', month: 'short' });
}

/** Whole days since the Unix epoch, local time — a stable numeric x-axis unit for charts. */
export function dayIndex(dateStr: string): number {
  return Math.floor(parseDateStr(dateStr).getTime() / 86_400_000);
}

/** "1:05" for the rest timer countdown. */
export function formatCountdown(totalSeconds: number): string {
  const s = Math.max(0, Math.round(totalSeconds));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}

export function formatWeight(kg: number): string {
  return Number.isInteger(kg) ? String(kg) : kg.toFixed(1);
}

/**
 * "3×8 @ 30kg" for uniform sets; consecutive identical (weight, reps) sets
 * are grouped, distinct groups joined with a comma. Bodyweight sets (weight
 * 0) drop the "@ 0kg" part. Empty sets render as "Completed".
 */
export function formatSetsSummary(sets: SetEntry[]): string {
  if (sets.length === 0) return 'Completed';
  const groups: { weightKg: number; reps: number; count: number }[] = [];
  for (const s of sets) {
    const last = groups[groups.length - 1];
    if (last && last.weightKg === s.weightKg && last.reps === s.reps) {
      last.count += 1;
    } else {
      groups.push({ weightKg: s.weightKg, reps: s.reps, count: 1 });
    }
  }
  return groups
    .map((g) => (g.weightKg > 0 ? `${g.count}×${g.reps} @ ${formatWeight(g.weightKg)}kg` : `${g.count}×${g.reps}`))
    .join(', ');
}

/** "30 min @ 10km/h · ~245 kcal" (spec 4.4 — always shown with "~"). */
export function formatCardioSummary(cardio: CardioDoc): string {
  const parts = cardio.intervals.map((iv) =>
    iv.speedKmh > 0 ? `${iv.minutes} min @ ${iv.speedKmh}km/h` : `${iv.minutes} min`,
  );
  return `${parts.join(', ')} · ~${Math.round(cardio.estimatedKcal)} kcal`;
}

/** "62 bpm" for one reading, "58–64 bpm (3×)" for several logged the same day. */
export function formatHrReadings(readings: number[]): string {
  if (readings.length === 0) return '';
  if (readings.length === 1) return `${readings[0]} bpm`;
  const min = Math.min(...readings);
  const max = Math.max(...readings);
  return min === max ? `${min} bpm (${readings.length}×)` : `${min}–${max} bpm (${readings.length}×)`;
}

/** "80.0kg (BMI 25.2) · 120/80 · 62 bpm" — BP/HR only appear if recorded. Weight shown in whatever unit settings.weightUnit prefers (storage is always kg, see units.ts). */
export function formatMetricSummary(metric: MetricDoc, weightUnit: WeightUnit = 'kg'): string {
  const parts = [`${formatBodyWeight(metric.weightKg, weightUnit)} (BMI ${metric.bmi.toFixed(1)})`];
  if (metric.bloodPressure.sys != null && metric.bloodPressure.dia != null) {
    parts.push(`${metric.bloodPressure.sys}/${metric.bloodPressure.dia}`);
  }
  if (metric.restingHr.length > 0) parts.push(formatHrReadings(metric.restingHr));
  return parts.join(' · ');
}

/** "330ml · 140 kcal · 0P / 39C / 0F" for a drink, "650 kcal · 40P / 60C / 25F" for a food (spec 4.8) — macro parts only appear if actually logged (quick-add entries may have just calories, or calories + protein); volume only appears when given (drinks). */
export function formatMealSummary(
  m: Pick<MacroFields, 'calories' | 'protein' | 'carbs' | 'fat'> & { volumeMl?: number | null },
): string {
  const macroParts: string[] = [];
  if (m.protein != null) macroParts.push(`${m.protein}P`);
  if (m.carbs != null) macroParts.push(`${m.carbs}C`);
  if (m.fat != null) macroParts.push(`${m.fat}F`);
  const volumePrefix = m.volumeMl != null ? `${m.volumeMl}ml · ` : '';
  return macroParts.length > 0
    ? `${volumePrefix}${m.calories} kcal · ${macroParts.join(' / ')}`
    : `${volumePrefix}${m.calories} kcal`;
}

/** "Breakfast · Chicken & Rice 08:15" when a name's been given, "Breakfast 08:15" otherwise — the Timeline/logger's one-line meal title. */
export function formatMealTitle(m: { label: string; name: string; time: string }): string {
  const title = m.name.trim() ? `${m.label} · ${m.name.trim()}` : m.label;
  return `${title} ${m.time}`;
}

export function formatDateHeading(dateStr: string): string {
  if (dateStr === todayStr()) return 'Today';

  const yesterday = new Date();
  yesterday.setDate(yesterday.getDate() - 1);
  const yStr = `${yesterday.getFullYear()}-${String(yesterday.getMonth() + 1).padStart(2, '0')}-${String(yesterday.getDate()).padStart(2, '0')}`;
  if (dateStr === yStr) return 'Yesterday';

  const d = new Date(`${dateStr}T00:00:00`);
  return d.toLocaleDateString(undefined, { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' });
}
