import type { MuscleCategory } from './db/schema';

export const CATEGORY_LABELS: Record<MuscleCategory, string> = {
  push: 'Push',
  pull: 'Pull',
  legs: 'Legs',
  cardio: 'Cardio',
  other: 'Other',
};

export const CATEGORY_LIST: MuscleCategory[] = ['push', 'pull', 'legs', 'cardio', 'other'];
