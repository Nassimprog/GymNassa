// Body-metric unit conversion and display. Storage always stays canonical
// (kg / cm, unchanged) — every doc, chart, and sync payload is completely
// unaffected; only the display/input boundary in MetricsEntry (and
// wherever a body-metric weight/height is shown) converts. Exercise/plate
// weights (PB, set weight, est. 1RM) deliberately stay kg-only — see
// format.ts's formatWeight and the decisions log (docs/build-diary.md) for why this is
// scoped to body metrics specifically, not the whole app.
import type { WeightUnit, HeightUnit, CircumferenceUnit } from './db/schema';
export type { WeightUnit, HeightUnit, CircumferenceUnit };

const KG_PER_LB = 0.45359237;
const LB_PER_STONE = 14;
const CM_PER_INCH = 2.54;
const IN_PER_FOOT = 12;

export function kgToLb(kg: number): number {
  return kg / KG_PER_LB;
}
export function lbToKg(lb: number): number {
  return lb * KG_PER_LB;
}
export function stoneLbToKg(stone: number, lb: number): number {
  return lbToKg(stone * LB_PER_STONE + lb);
}

export function cmToInches(cm: number): number {
  return cm / CM_PER_INCH;
}
export function inchesToCm(inches: number): number {
  return inches * CM_PER_INCH;
}
export function feetInchesToCm(feet: number, inches: number): number {
  return inchesToCm(feet * IN_PER_FOOT + inches);
}

/** Whole stone + whole lb (0–13), for display — carries 14lb into +1 stone after rounding. */
export function kgToStoneLbRounded(kg: number): { stone: number; lb: number } {
  let stone = Math.floor(kgToLb(kg) / LB_PER_STONE);
  let lb = Math.round(kgToLb(kg) - stone * LB_PER_STONE);
  if (lb >= LB_PER_STONE) {
    stone += 1;
    lb -= LB_PER_STONE;
  }
  return { stone, lb };
}

/** Whole feet + whole inches (0–11), for display — carries 12in into +1 foot after rounding. */
export function cmToFeetInchesRounded(cm: number): { feet: number; inches: number } {
  let feet = Math.floor(cmToInches(cm) / IN_PER_FOOT);
  let inches = Math.round(cmToInches(cm) - feet * IN_PER_FOOT);
  if (inches >= IN_PER_FOOT) {
    feet += 1;
    inches -= IN_PER_FOOT;
  }
  return { feet, inches };
}

export const WEIGHT_UNIT_LABELS: Record<WeightUnit, string> = { kg: 'Kilograms', lb: 'Pounds', st: 'Stone' };
export const HEIGHT_UNIT_LABELS: Record<HeightUnit, string> = { cm: 'Centimetres', m: 'Metres', ftin: 'Feet & inches' };
export const CIRCUMFERENCE_UNIT_LABELS: Record<CircumferenceUnit, string> = { cm: 'Centimetres', in: 'Inches' };

/** Shared by MetricsEntry's input form and Progress's measurement-trend picker, so the set and its labels can't drift between the two. */
export const BODY_MEASUREMENT_FIELDS = [
  { key: 'waistCm', label: 'Waist' },
  { key: 'hipsCm', label: 'Hips' },
  { key: 'chestCm', label: 'Chest' },
  { key: 'armCm', label: 'Arms' },
  { key: 'thighCm', label: 'Thighs' },
] as const;
export type BodyMeasurementKey = (typeof BODY_MEASUREMENT_FIELDS)[number]['key'];

/** Converts a stored cm value to whatever unit the circumference input field is showing, 1dp. */
export function cmToCircumferenceInput(cm: number, unit: CircumferenceUnit): number {
  return unit === 'in' ? Math.round(cmToInches(cm) * 10) / 10 : cm;
}
/** The reverse of cmToCircumferenceInput — what gets stored from whatever the input field held. */
export function circumferenceInputToCm(value: number, unit: CircumferenceUnit): number {
  return unit === 'in' ? inchesToCm(value) : value;
}

/** "80.0kg" / "176.4lb" / "12st 9lb" — the unit-aware counterpart to format.ts's formatWeight (kg-only, for exercise weights). */
export function formatBodyWeight(kg: number, unit: WeightUnit): string {
  if (unit === 'lb') return `${kgToLb(kg).toFixed(1)}lb`;
  if (unit === 'st') {
    const { stone, lb } = kgToStoneLbRounded(kg);
    return `${stone}st ${lb}lb`;
  }
  return `${Number.isInteger(kg) ? kg : kg.toFixed(1)}kg`;
}

/** "180cm" / "1.80m" / "5'11"" */
export function formatHeight(cm: number, unit: HeightUnit): string {
  if (unit === 'm') return `${(cm / 100).toFixed(2)}m`;
  if (unit === 'ftin') {
    const { feet, inches } = cmToFeetInchesRounded(cm);
    return `${feet}'${inches}"`;
  }
  return `${Math.round(cm)}cm`;
}

/** "81.0cm" / "31.9in" — waist/hips/chest/arm/thigh, same unit-aware convention as formatBodyWeight/formatHeight. */
export function formatCircumference(cm: number, unit: CircumferenceUnit): string {
  if (unit === 'in') return `${cmToInches(cm).toFixed(1)}in`;
  return `${cm.toFixed(1)}cm`;
}
