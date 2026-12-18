import type { MuscleCategory } from '../db/schema';

export interface LinePoint {
  x: number; // day index, ascending
  y: number;
  dateLabel: string;
  valueLabel: string;
  secondaryLabel?: string; // e.g. "BMI 25.2", shown in the tap tooltip only
}

export interface EventMarkerPoint {
  x: number;
  label: string;
}

export interface StackedBar {
  label: string;
  byCategory: Record<MuscleCategory, number>;
  total: number;
}
