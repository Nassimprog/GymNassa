<script lang="ts">
  import { onMount, untrack } from 'svelte';
  import BackHeader from '../components/BackHeader.svelte';
  import { router } from '../router.svelte';
  import { saveCardioSession, getLatestWeightKg } from '../db/queries';
  import { estimateKcal, needsSpeedInput, CARDIO_MODALITY_LABELS } from '../cardio';
  import { formatCardioSummary } from '../format';
  import { BOUNDS, clamp } from '../validate';
  import type { CardioDoc, CardioModality } from '../db/schema';

  let { modality: initialModality }: { modality: CardioModality } = $props();

  // Seeds the picker from the tapped shortcut, then becomes a fully local,
  // freely-editable selection — not meant to track the prop afterward (this
  // screen only ever mounts fresh anyway, keyed by route in App.svelte).
  let modality = $state<CardioModality>(untrack(() => initialModality));
  let speedKmh = $state(8);
  let minutes = $state(30);
  let saving = $state(false);
  let saved = $state<CardioDoc | null>(null);
  let loadingWeight = $state(true);
  let bodyWeightKg = $state<number | null>(null);

  let showSpeed = $derived(needsSpeedInput(modality));
  let kcalPreview = $derived(bodyWeightKg != null ? estimateKcal(modality, showSpeed ? speedKmh : 0, minutes, bodyWeightKg) : 0);

  onMount(async () => {
    bodyWeightKg = await getLatestWeightKg();
    loadingWeight = false;
  });

  function updateSpeed(raw: string): void {
    speedKmh = clamp(Number(raw), BOUNDS.speedKmh.min, BOUNDS.speedKmh.max);
  }
  function updateMinutes(raw: string): void {
    minutes = clamp(Number(raw), BOUNDS.minutes.min, BOUNDS.minutes.max);
  }

  async function handleLog(): Promise<void> {
    if (minutes <= 0 || bodyWeightKg == null) return;
    saving = true;
    try {
      saved = await saveCardioSession(modality, showSpeed ? speedKmh : 0, minutes, bodyWeightKg);
    } finally {
      saving = false;
    }
  }

  function logAnother(): void {
    saved = null;
  }
</script>

<main class="screen">
  <BackHeader title={CARDIO_MODALITY_LABELS[modality]} accent="var(--color-cardio)" />

  {#if loadingWeight}
    <p class="muted">Loading…</p>
  {:else if bodyWeightKg == null}
    <section class="confirm-card">
      <p class="confirm-title">Log your weight first</p>
      <p class="muted">
        The kcal estimate needs a bodyweight to work from, and none has been logged yet.
      </p>
      <button class="primary-btn" onclick={() => router.navigate('/metrics')}>Log weight</button>
    </section>
  {:else if saved}
    <section class="confirm-card">
      <p class="confirm-title">Logged</p>
      <p>{CARDIO_MODALITY_LABELS[saved.modality]} — {formatCardioSummary(saved)}</p>
      <div class="confirm-actions">
        <button class="secondary-btn" onclick={logAnother}>Log another</button>
        <button class="primary-btn" onclick={() => router.navigate('/', { replace: true })}>Done</button>
      </div>
    </section>
  {:else}
    <section class="form-card">
      <label class="field">
        <span class="field-label">Modality</span>
        <select bind:value={modality}>
          {#each Object.entries(CARDIO_MODALITY_LABELS) as [value, label] (value)}
            <option value={value}>{label}</option>
          {/each}
        </select>
      </label>

      {#if showSpeed}
        <label class="field">
          <span class="field-label">Speed (km/h)</span>
          <input
            type="number"
            inputmode="decimal"
            min={BOUNDS.speedKmh.min}
            max={BOUNDS.speedKmh.max}
            step="0.5"
            value={speedKmh}
            onchange={(e) => updateSpeed((e.target as HTMLInputElement).value)}
          />
        </label>
      {/if}

      <label class="field">
        <span class="field-label">Minutes</span>
        <input
          type="number"
          inputmode="numeric"
          min={BOUNDS.minutes.min}
          max={BOUNDS.minutes.max}
          value={minutes}
          onchange={(e) => updateMinutes((e.target as HTMLInputElement).value)}
        />
      </label>

      <p class="kcal-preview muted">~{kcalPreview} kcal estimate</p>
    </section>

    <button class="primary-btn log-btn" onclick={handleLog} disabled={saving || minutes <= 0}>
      Log session
    </button>
  {/if}
</main>

<style>
  .form-card,
  .confirm-card {
    background: var(--color-surface);
    border-radius: var(--radius-lg);
    padding: 1.1rem 1.25rem;
    display: flex;
    flex-direction: column;
    gap: 0.9rem;
  }

  .field {
    display: flex;
    flex-direction: column;
    gap: 0.35rem;
  }

  .field-label {
    color: var(--color-text-muted);
    font-size: 0.85rem;
  }

  .field input,
  .field select {
    width: 100%;
    background: var(--color-surface-raised);
    border: none;
    border-radius: var(--radius-md);
    color: var(--color-text);
    padding: 0.75rem 0.7rem;
    font-size: 1.05rem;
  }

  .kcal-preview {
    font-variant-numeric: tabular-nums;
    margin: 0;
  }

  .log-btn {
    width: 100%;
    min-height: 3.75rem;
    margin-top: 1.1rem;
  }

  .primary-btn {
    background: var(--color-cardio);
    color: var(--color-bg);
    border: none;
    border-radius: var(--radius-lg);
    font-family: var(--font-display);
    font-weight: 800;
    font-size: 1.1rem;
    padding: 0.9rem;
  }

  .primary-btn:disabled {
    opacity: 0.6;
  }

  .secondary-btn {
    background: var(--color-surface-raised);
    color: var(--color-text);
    border: none;
    border-radius: var(--radius-lg);
    font-weight: 700;
    padding: 0.9rem;
  }

  .confirm-title {
    font-family: var(--font-display);
    font-weight: 800;
    font-size: 1.2rem;
    color: var(--color-legs);
    margin: 0;
  }

  .confirm-actions {
    display: flex;
    gap: 0.6rem;
    margin-top: 0.4rem;
  }

  .confirm-actions button {
    flex: 1;
  }
</style>
