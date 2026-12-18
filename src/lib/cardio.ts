import type { CardioModality } from './db/schema';

export const CARDIO_MODALITY_LABELS: Record<CardioModality, string> = {
  treadmill: 'Treadmill',
  cycle: 'Bike',
  stairmaster: 'Stair machine',
  rower: 'Rower',
  boxing: 'Boxing',
  bjj: 'BJJ',
  ninjutsu: 'Ninjutsu',
  other: 'Other',
};

/** Shortcuts pinned to the top of the Cardio exercise list — the machines actually used day to day. */
export const CARDIO_MACHINE_SHORTCUTS: { modality: CardioModality; label: string }[] = [
  { modality: 'treadmill', label: CARDIO_MODALITY_LABELS.treadmill },
  { modality: 'cycle', label: CARDIO_MODALITY_LABELS.cycle },
  { modality: 'stairmaster', label: CARDIO_MODALITY_LABELS.stairmaster },
];

/** Modalities with no meaningful speed to log — pace/intensity is baked into a flat MET instead. */
const FLAT_MET_MODALITIES: ReadonlySet<CardioModality> = new Set(['stairmaster', 'boxing', 'bjj', 'ninjutsu']);

export function needsSpeedInput(modality: CardioModality): boolean {
  return !FLAT_MET_MODALITIES.has(modality);
}

interface MetBand {
  maxKmh: number;
  met: number;
}

// Rough compendium-of-physical-activities-style MET bands per modality/speed.
// Good enough for an "estimate" label, not medical-grade.
const MET_TABLE: Record<CardioModality, MetBand[]> = {
  treadmill: [
    { maxKmh: 4, met: 2.8 },
    { maxKmh: 6.5, met: 3.8 },
    { maxKmh: 8, met: 8.3 },
    { maxKmh: 9.5, met: 9.8 },
    { maxKmh: 11, met: 11.0 },
    { maxKmh: 12.5, met: 11.8 },
    { maxKmh: Infinity, met: 12.8 },
  ],
  cycle: [
    { maxKmh: 16, met: 4.0 },
    { maxKmh: 19, met: 6.8 },
    { maxKmh: 22.5, met: 8.0 },
    { maxKmh: 25.5, met: 10.0 },
    { maxKmh: 30, met: 12.0 },
    { maxKmh: Infinity, met: 15.8 },
  ],
  stairmaster: [{ maxKmh: Infinity, met: 9.0 }],
  rower: [
    { maxKmh: 8, met: 3.5 },
    { maxKmh: 11, met: 7.0 },
    { maxKmh: Infinity, met: 8.5 },
  ],
  // Boxing/BJJ are sparring-heavy combat sports (compendium "boxing, in
  // ring" / "martial arts, judo, jujitsu" bands). Ninjutsu training leans
  // much more on forms/technique drilling than live sparring, hence the
  // lower flat MET.
  boxing: [{ maxKmh: Infinity, met: 9.8 }],
  bjj: [{ maxKmh: Infinity, met: 10.3 }],
  ninjutsu: [{ maxKmh: Infinity, met: 4.5 }],
  other: [{ maxKmh: Infinity, met: 7.0 }],
};

function metFor(modality: CardioModality, speedKmh: number): number {
  const bands = MET_TABLE[modality];
  return (bands.find((b) => speedKmh <= b.maxKmh) ?? bands[bands.length - 1]).met;
}

/**
 * kcal/min ≈ MET × 3.5 × bodyweightKg / 200 (standard MET formula). Always
 * display with "~". `bodyWeightKg` is required (not defaulted) — the caller
 * must resolve a real logged weight and prompt for one if there isn't one
 * yet, rather than silently estimating off a made-up number.
 */
export function estimateKcal(
  modality: CardioModality,
  speedKmh: number,
  minutes: number,
  bodyWeightKg: number,
): number {
  if (minutes <= 0) return 0;
  const met = metFor(modality, speedKmh);
  const kcalPerMinute = (met * 3.5 * bodyWeightKg) / 200;
  return Math.round(kcalPerMinute * minutes);
}
