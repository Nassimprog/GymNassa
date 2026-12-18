<script lang="ts">
  import { onMount } from 'svelte';
  import BackHeader from '../components/BackHeader.svelte';
  import {
    getProfileSettings,
    updateProfileSettings,
    getMetric,
    saveMetric,
    computeBmi,
    addRestingHrReading,
    removeRestingHrReading,
  } from '../db/queries';
  import { todayStr, formatHrReadings } from '../format';
  import { BOUNDS, clamp } from '../validate';
  import {
    kgToLb,
    lbToKg,
    stoneLbToKg,
    kgToStoneLbRounded,
    feetInchesToCm,
    cmToFeetInchesRounded,
    cmToCircumferenceInput,
    circumferenceInputToCm,
    WEIGHT_UNIT_LABELS,
    HEIGHT_UNIT_LABELS,
    CIRCUMFERENCE_UNIT_LABELS,
    BODY_MEASUREMENT_FIELDS,
    type BodyMeasurementKey,
  } from '../units';
  import type { ProfileSettingsDoc, WeightUnit, HeightUnit, CircumferenceUnit } from '../db/schema';

  // Bounds key happens to equal the field key for every one of these
  // (waistCm/hipsCm/chestCm/armCm/thighCm), so this just pairs the shared
  // label list with its validation bounds rather than redeclaring either.
  const MEASUREMENTS = BODY_MEASUREMENT_FIELDS.map((f) => ({ ...f, bounds: f.key }));
  type MeasurementKey = BodyMeasurementKey;
  type MeasurementInputs = Record<BodyMeasurementKey, number | null>;

  let settings = $state<ProfileSettingsDoc | null>(null);
  let loading = $state(true);
  let saving = $state(false);
  let savedAt = $state<string | null>(null);

  let weightUnit = $state<WeightUnit>('kg');
  let heightUnit = $state<HeightUnit>('cm');

  // Canonical values (always kg/cm) — drive the BMI preview and the save
  // call. The unit-specific fields below are just display/input views onto
  // these, converted whichever way settings.weightUnit/heightUnit says.
  let heightInput = $state(0);
  let weightInput = $state(0);
  let sysInput = $state<number | null>(null);
  let diaInput = $state<number | null>(null);

  // Unit-specific raw input fields — only the ones matching the current
  // unit are actually shown; see the template.
  let weightSingleInput = $state(0); // kg or lb
  let weightStoneInput = $state(0);
  let weightLbInput = $state(0);
  let heightSingleInput = $state(0); // cm or m
  let heightFeetInput = $state(0);
  let heightInchesInput = $state(0);

  // Body measurements — optional, collapsed by default (see showMeasurements
  // below). Only one alternate unit (inches), so these skip the compound
  // stone/feet-and-inches shape weight/height need.
  let circumferenceUnit = $state<CircumferenceUnit>('cm');
  let measurementCm = $state<MeasurementInputs>({ waistCm: null, hipsCm: null, chestCm: null, armCm: null, thighCm: null });
  let measurementInput = $state<Record<MeasurementKey, number | ''>>({ waistCm: '', hipsCm: '', chestCm: '', armCm: '', thighCm: '' });
  // Collapsed unless today's entry already has at least one measurement —
  // same "never silently hide data that's already there" rule the saved-
  // meal Advanced section follows.
  let showMeasurements = $state(false);

  function populateMeasurementInputs(): void {
    for (const { key } of MEASUREMENTS) {
      const cm = measurementCm[key];
      measurementInput[key] = cm == null ? '' : cmToCircumferenceInput(cm, circumferenceUnit);
    }
  }

  function updateMeasurement(key: MeasurementKey, boundsKey: keyof typeof BOUNDS, raw: string): void {
    if (raw.trim() === '') {
      measurementInput[key] = '';
      measurementCm[key] = null;
      return;
    }
    const val = Number(raw);
    measurementInput[key] = val;
    const b = BOUNDS[boundsKey];
    measurementCm[key] = clamp(circumferenceInputToCm(val, circumferenceUnit), b.min, b.max);
  }

  async function handleCircumferenceUnitChange(raw: string): Promise<void> {
    circumferenceUnit = raw as CircumferenceUnit;
    populateMeasurementInputs();
    settings = await updateProfileSettings({ circumferenceUnit });
  }

  function populateWeightInputs(kg: number): void {
    if (weightUnit === 'st') {
      const { stone, lb } = kgToStoneLbRounded(kg);
      weightStoneInput = stone;
      weightLbInput = lb;
    } else if (weightUnit === 'lb') {
      weightSingleInput = Math.round(kgToLb(kg) * 10) / 10;
    } else {
      weightSingleInput = kg;
    }
  }

  function populateHeightInputs(cm: number): void {
    if (heightUnit === 'ftin') {
      const { feet, inches } = cmToFeetInchesRounded(cm);
      heightFeetInput = feet;
      heightInchesInput = inches;
    } else if (heightUnit === 'm') {
      heightSingleInput = Math.round((cm / 100) * 100) / 100;
    } else {
      heightSingleInput = cm;
    }
  }

  // Resting HR is its own "add to log" flow (like ExerciseDetail's sets),
  // not bundled into the weight/height/BP save — see addRestingHrReading.
  let hrReadings = $state<number[]>([]);
  let nextHr = $state<number | null>(null);
  let addingHr = $state(false);

  // Height lives in the settings singleton (spec 4.5/4.6) but is always
  // editable right here rather than only-once-then-hidden — locking it
  // behind a not-yet-built Settings screen would mean no way to fix a typo
  // or a real change without waiting for a later phase.
  let bmiPreview = $derived(computeBmi(weightInput, heightInput));
  let canSave = $derived(weightInput > 0 && heightInput > 0);

  onMount(async () => {
    const [s, existing] = await Promise.all([getProfileSettings(), getMetric(todayStr())]);
    settings = s;
    weightUnit = s.weightUnit;
    heightUnit = s.heightUnit;
    circumferenceUnit = s.circumferenceUnit;
    if (s.heightCm > 0) heightInput = s.heightCm;
    if (existing) {
      weightInput = existing.weightKg;
      sysInput = existing.bloodPressure.sys;
      diaInput = existing.bloodPressure.dia;
      hrReadings = existing.restingHr;
      measurementCm = {
        waistCm: existing.waistCm,
        hipsCm: existing.hipsCm,
        chestCm: existing.chestCm,
        armCm: existing.armCm,
        thighCm: existing.thighCm,
      };
      showMeasurements = MEASUREMENTS.some(({ key }) => measurementCm[key] != null);
    }
    populateWeightInputs(weightInput);
    populateHeightInputs(heightInput);
    populateMeasurementInputs();
    loading = false;
  });

  function updateHeightSingle(raw: string): void {
    const val = Number(raw);
    heightSingleInput = val;
    const cm = heightUnit === 'm' ? val * 100 : val;
    heightInput = clamp(cm, BOUNDS.heightCm.min, BOUNDS.heightCm.max);
  }
  function updateHeightFeetInches(): void {
    const cm = feetInchesToCm(heightFeetInput, heightInchesInput);
    heightInput = clamp(cm, BOUNDS.heightCm.min, BOUNDS.heightCm.max);
  }
  function updateWeightSingle(raw: string): void {
    const val = Number(raw);
    weightSingleInput = val;
    const kg = weightUnit === 'lb' ? lbToKg(val) : val;
    weightInput = clamp(kg, BOUNDS.bodyWeightKg.min, BOUNDS.bodyWeightKg.max);
  }
  function updateWeightStoneLb(): void {
    const kg = stoneLbToKg(weightStoneInput, weightLbInput);
    weightInput = clamp(kg, BOUNDS.bodyWeightKg.min, BOUNDS.bodyWeightKg.max);
  }

  // Lets the unit be switched right here rather than only in Config → Units
  // — re-derives the unit-specific input fields from the canonical
  // kg/cm value already entered (not re-fetched from the saved metric), so
  // switching units mid-entry doesn't discard whatever's currently typed.
  // Persisted immediately, same as Config's own pickers, so it sticks for
  // next time too.
  async function handleWeightUnitChange(raw: string): Promise<void> {
    weightUnit = raw as WeightUnit;
    populateWeightInputs(weightInput);
    settings = await updateProfileSettings({ weightUnit });
  }
  async function handleHeightUnitChange(raw: string): Promise<void> {
    heightUnit = raw as HeightUnit;
    populateHeightInputs(heightInput);
    settings = await updateProfileSettings({ heightUnit });
  }
  function updateSys(raw: string): void {
    sysInput = raw.trim() === '' ? null : clamp(Number(raw), BOUNDS.systolic.min, BOUNDS.systolic.max);
  }
  function updateDia(raw: string): void {
    diaInput = raw.trim() === '' ? null : clamp(Number(raw), BOUNDS.diastolic.min, BOUNDS.diastolic.max);
  }
  function updateNextHr(raw: string): void {
    nextHr = raw.trim() === '' ? null : clamp(Number(raw), BOUNDS.restingHr.min, BOUNDS.restingHr.max);
  }

  async function handleSave(): Promise<void> {
    if (!settings || !canSave) return;
    saving = true;
    try {
      if (heightInput !== settings.heightCm) {
        settings = await updateProfileSettings({ heightCm: heightInput });
      }
      await saveMetric({
        weightKg: weightInput,
        heightCm: heightInput,
        bloodPressure: { sys: sysInput, dia: diaInput },
        waistCm: measurementCm.waistCm,
        hipsCm: measurementCm.hipsCm,
        chestCm: measurementCm.chestCm,
        armCm: measurementCm.armCm,
        thighCm: measurementCm.thighCm,
      });
      savedAt = new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
    } finally {
      saving = false;
    }
  }

  async function handleAddHr(): Promise<void> {
    if (nextHr == null) return;
    addingHr = true;
    try {
      const updated = await addRestingHrReading(nextHr);
      hrReadings = updated.restingHr;
      nextHr = null;
    } finally {
      addingHr = false;
    }
  }

  async function handleRemoveHr(index: number): Promise<void> {
    const updated = await removeRestingHrReading(index);
    hrReadings = updated?.restingHr ?? [];
  }
</script>

<main class="screen">
  <BackHeader title="Body metrics" accent="var(--color-other)" />

  {#if loading}
    <p class="muted">Loading…</p>
  {:else}
    <section class="form-card">
      <div class="field">
        <div class="field-header">
          <span class="field-label">Height — used to calculate BMI</span>
          <select
            class="unit-select"
            value={heightUnit}
            onchange={(e) => handleHeightUnitChange((e.target as HTMLSelectElement).value)}
          >
            {#each Object.entries(HEIGHT_UNIT_LABELS) as [value, label] (value)}
              <option {value}>{label}</option>
            {/each}
          </select>
        </div>
        {#if heightUnit === 'ftin'}
          <div class="field-pair">
            <label class="field">
              <span class="field-label">Feet</span>
              <input
                type="number"
                inputmode="numeric"
                min="0"
                max="8"
                value={heightFeetInput || ''}
                onchange={(e) => { heightFeetInput = Number((e.target as HTMLInputElement).value); updateHeightFeetInches(); }}
              />
            </label>
            <label class="field">
              <span class="field-label">Inches</span>
              <input
                type="number"
                inputmode="numeric"
                min="0"
                max="11"
                value={heightInchesInput || ''}
                onchange={(e) => { heightInchesInput = Number((e.target as HTMLInputElement).value); updateHeightFeetInches(); }}
              />
            </label>
          </div>
        {:else}
          <input
            type="number"
            inputmode="decimal"
            step={heightUnit === 'm' ? '0.01' : '1'}
            value={heightSingleInput || ''}
            onchange={(e) => updateHeightSingle((e.target as HTMLInputElement).value)}
          />
        {/if}
      </div>

      <div class="field">
        <div class="field-header">
          <span class="field-label">Weight</span>
          <select
            class="unit-select"
            value={weightUnit}
            onchange={(e) => handleWeightUnitChange((e.target as HTMLSelectElement).value)}
          >
            {#each Object.entries(WEIGHT_UNIT_LABELS) as [value, label] (value)}
              <option {value}>{label}</option>
            {/each}
          </select>
        </div>
        {#if weightUnit === 'st'}
          <div class="field-pair">
            <label class="field">
              <span class="field-label">Stone</span>
              <input
                type="number"
                inputmode="numeric"
                min="0"
                value={weightStoneInput || ''}
                onchange={(e) => { weightStoneInput = Number((e.target as HTMLInputElement).value); updateWeightStoneLb(); }}
              />
            </label>
            <label class="field">
              <span class="field-label">Lb</span>
              <input
                type="number"
                inputmode="numeric"
                min="0"
                max="13"
                value={weightLbInput || ''}
                onchange={(e) => { weightLbInput = Number((e.target as HTMLInputElement).value); updateWeightStoneLb(); }}
              />
            </label>
          </div>
        {:else}
          <input
            type="number"
            inputmode="decimal"
            step="0.1"
            value={weightSingleInput || ''}
            onchange={(e) => updateWeightSingle((e.target as HTMLInputElement).value)}
          />
        {/if}
      </div>
      {#if bmiPreview > 0}
        <span class="bmi-preview muted">BMI {bmiPreview.toFixed(1)}</span>
      {/if}

      <div class="field-pair">
        <label class="field">
          <span class="field-label">Systolic</span>
          <input
            type="number"
            inputmode="numeric"
            min={BOUNDS.systolic.min}
            max={BOUNDS.systolic.max}
            placeholder="–"
            value={sysInput ?? ''}
            onchange={(e) => updateSys((e.target as HTMLInputElement).value)}
          />
        </label>
        <label class="field">
          <span class="field-label">Diastolic</span>
          <input
            type="number"
            inputmode="numeric"
            min={BOUNDS.diastolic.min}
            max={BOUNDS.diastolic.max}
            placeholder="–"
            value={diaInput ?? ''}
            onchange={(e) => updateDia((e.target as HTMLInputElement).value)}
          />
        </label>
      </div>

      <label class="measurements-toggle">
        <input type="checkbox" bind:checked={showMeasurements} />
        <span>Body measurements (waist, hips, chest, arms, thighs)</span>
      </label>
      {#if showMeasurements}
        <div class="field-header">
          <span class="field-label">Unit</span>
          <select
            class="unit-select"
            value={circumferenceUnit}
            onchange={(e) => handleCircumferenceUnitChange((e.target as HTMLSelectElement).value)}
          >
            {#each Object.entries(CIRCUMFERENCE_UNIT_LABELS) as [value, label] (value)}
              <option {value}>{label}</option>
            {/each}
          </select>
        </div>
        {#each MEASUREMENTS as { key, label, bounds } (key)}
          <label class="field">
            <span class="field-label">{label}</span>
            <input
              type="number"
              inputmode="decimal"
              step="0.1"
              placeholder="–"
              value={measurementInput[key]}
              onchange={(e) => updateMeasurement(key, bounds, (e.target as HTMLInputElement).value)}
            />
          </label>
        {/each}
      {/if}
    </section>

    <button class="save-btn" onclick={handleSave} disabled={saving || !canSave}>
      {savedAt ? 'Update' : 'Save'}
    </button>
    {#if !canSave}
      <p class="hint muted">Enter your height and weight to save.</p>
    {:else if savedAt}
      <p class="hint muted">Saved at {savedAt}. Re-saving today updates this entry.</p>
    {/if}

    <section class="hr-card">
      <h2>Resting heart rate</h2>
      <div class="hr-row">
        <input
          type="number"
          inputmode="numeric"
          min={BOUNDS.restingHr.min}
          max={BOUNDS.restingHr.max}
          placeholder="bpm"
          value={nextHr ?? ''}
          onchange={(e) => updateNextHr((e.target as HTMLInputElement).value)}
        />
        <button onclick={handleAddHr} disabled={addingHr || nextHr == null}>Add to log</button>
      </div>

      {#if hrReadings.length > 0}
        <p class="muted hr-summary">{formatHrReadings(hrReadings)} today</p>
        <ul class="hr-list">
          {#each hrReadings as reading, i (i)}
            <li>
              <span>{reading} bpm</span>
              <button class="remove-hr" onclick={() => handleRemoveHr(i)} aria-label="Remove reading {i + 1}">×</button>
            </li>
          {/each}
        </ul>
      {/if}
    </section>
  {/if}
</main>

<style>
  .form-card,
  .hr-card {
    background: var(--color-surface);
    border-radius: var(--radius-lg);
    padding: 1.1rem 1.25rem;
    display: flex;
    flex-direction: column;
    gap: 0.9rem;
  }

  .hr-card {
    margin-top: 1.5rem;
  }

  .hr-card h2 {
    font-size: 1.05rem;
    margin: 0;
  }

  .hr-row {
    display: flex;
    gap: 0.6rem;
  }

  .hr-row input {
    flex: 1;
    background: var(--color-surface-raised);
    border: none;
    border-radius: var(--radius-md);
    color: var(--color-text);
    padding: 0.75rem 0.7rem;
    font-size: 1.05rem;
  }

  .hr-row button {
    background: var(--color-other);
    color: var(--color-bg);
    border: none;
    border-radius: var(--radius-md);
    padding: 0 1.1rem;
    font-weight: 700;
  }

  .hr-row button:disabled {
    opacity: 0.6;
  }

  .hr-summary {
    margin: 0;
    font-size: 0.85rem;
  }

  .hr-list {
    list-style: none;
    padding: 0;
    margin: 0;
    display: flex;
    flex-direction: column;
    gap: 0.4rem;
  }

  .hr-list li {
    background: var(--color-surface-raised);
    border-radius: var(--radius-md);
    padding: 0.6rem 0.9rem;
    display: flex;
    align-items: center;
    justify-content: space-between;
    font-variant-numeric: tabular-nums;
  }

  .remove-hr {
    background: none;
    border: none;
    color: var(--color-push);
    font-size: 1.2rem;
    width: 2.75rem;
    height: 2.75rem;
    flex-shrink: 0;
  }

  .field {
    display: flex;
    flex-direction: column;
    gap: 0.35rem;
  }

  .field-pair {
    display: flex;
    gap: 0.6rem;
  }

  .field-pair .field {
    flex: 1;
  }

  .field-label {
    color: var(--color-text-muted);
    font-size: 0.85rem;
  }

  .field-header {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 0.6rem;
  }

  .unit-select {
    background: var(--color-surface-raised);
    color: var(--color-text);
    border: none;
    border-radius: var(--radius-md);
    padding: 0.3rem 0.5rem;
    font-size: 0.85rem;
    flex-shrink: 0;
  }

  .field input {
    width: 100%;
    background: var(--color-surface-raised);
    border: none;
    border-radius: var(--radius-md);
    color: var(--color-text);
    padding: 0.75rem 0.7rem;
    font-size: 1.05rem;
  }

  .bmi-preview {
    font-size: 0.85rem;
  }

  .measurements-toggle {
    display: flex;
    align-items: center;
    gap: 0.6rem;
    font-size: 0.88rem;
    color: var(--color-text-muted);
    margin-top: 0.3rem;
  }

  .save-btn {
    width: 100%;
    min-height: 3.75rem;
    margin-top: 1.1rem;
    background: var(--color-other);
    color: var(--color-bg);
    border: none;
    border-radius: var(--radius-lg);
    font-family: var(--font-display);
    font-weight: 800;
    font-size: 1.15rem;
  }

  .save-btn:disabled {
    opacity: 0.6;
  }

  .hint {
    text-align: center;
    font-size: 0.85rem;
    margin: 0.5rem 0 0;
  }
</style>
