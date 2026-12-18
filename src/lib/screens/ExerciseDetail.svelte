<script lang="ts">
  import { onMount } from 'svelte';
  import BackHeader from '../components/BackHeader.svelte';
  import MuscleBodyDiagram from '../components/MuscleBodyDiagram.svelte';
  import ConfirmDialog from '../components/ConfirmDialog.svelte';
  import {
    getExercise,
    getLog,
    logSet,
    removeLoggedSet,
    updateExercise,
    getLatestWeightKg,
    getProfileSettings,
    getAllMuscles,
  } from '../db/queries';
  import { formatWeight, formatCountdown, todayStr } from '../format';
  import { BOUNDS, canLogSet, clamp } from '../validate';
  import { restTimer } from '../restTimer.svelte';
  import { goBack, router } from '../router.svelte';
  import { templateSession } from '../templateSession.svelte';
  import type { ExerciseDoc, LogDoc } from '../db/schema';

  let { exerciseSlug }: { exerciseSlug: string } = $props();

  // Only worth showing when there's actually somewhere else to go — a
  // one-exercise template has nothing to move between.
  let inTemplateSession = $derived(
    templateSession.exercises.length > 1 && templateSession.exercises.some((e) => e.slug === exerciseSlug),
  );
  let templateIndex = $derived(templateSession.exercises.findIndex((e) => e.slug === exerciseSlug));
  let hasPrevInTemplate = $derived(templateIndex > 0);
  let hasNextInTemplate = $derived(templateIndex >= 0 && templateIndex < templateSession.exercises.length - 1);

  function goToTemplateOffset(offset: number): void {
    const target = templateSession.exercises[templateIndex + offset];
    if (target) router.navigate(`/exercise/${target.slug}`);
  }

  /** Keeps the current exercise's pill in view on landing here — this screen fully remounts on every navigation (App.svelte's `{#key router.path}`), so without this the pill row always resets to scrolled-to-the-start and the user has to go hunting for their place again. */
  function scrollIntoViewIfActive(node: HTMLElement, isActive: boolean): void {
    if (isActive) node.scrollIntoView({ behavior: 'instant', inline: 'center', block: 'nearest' });
  }

  let exercise = $state<ExerciseDoc | null>(null);
  let existingLog = $state<LogDoc | null>(null);
  let loading = $state(true);
  let saving = $state(false);

  let standardWeightInput = $state(0);
  let repMinInput = $state(0);
  let repMaxInput = $state(0);

  let deleteDialogOpen = $state(false);
  let deleting = $state(false);

  // The set about to be logged — shown like a stat row, submitted with the
  // one big button. Weight/reps carry over between taps so identical sets
  // need no retyping; RPE is cleared each time since it tends to vary more.
  let nextWeight = $state(0);
  let nextReps = $state(0);
  let nextRpe = $state<number | null>(null);

  // Latest logged bodyweight — offered as a one-tap fill for bodyweight
  // exercises instead of typing it in each time (or defaulting to 0, which
  // is no longer allowed to be logged at all).
  let bodyWeightKg = $state<number | null>(null);

  // Default rest duration, read from settings once; the running timer
  // itself lives in the global restTimer store so it survives navigating
  // away from this screen and back (spec 5.3).
  let defaultRestSeconds = $state(90);

  // Front/back muscle diagram highlight sets (spec 5.3/7) — svgIds, not
  // muscle doc ids, since that's what MuscleBodyDiagram's paths are keyed by.
  let primarySvgIds = $state<ReadonlySet<string>>(new Set());
  let secondarySvgIds = $state<ReadonlySet<string>>(new Set());
  // Collapsed by default — most visits to this screen are just "log a
  // set", not "study the anatomy".
  let muscleDiagramOpen = $state(false);

  interface RankedMuscle {
    label: string;
    level: 'Primary' | 'Secondary';
  }
  let rankedMuscles = $state<RankedMuscle[]>([]);

  /** "Long head" alone is ambiguous between biceps/triceps — prefix with the group name unless the muscle's own name already makes that clear (e.g. "Mid chest" already says "chest"). */
  function muscleLabel(name: string, groupName: string): string {
    return name.toLowerCase().includes(groupName.toLowerCase()) ? name : `${groupName} — ${name}`;
  }

  onMount(async () => {
    const [ex, log, latestBodyWeight, settings, allMuscles] = await Promise.all([
      getExercise(exerciseSlug),
      getLog(todayStr(), exerciseSlug),
      getLatestWeightKg(),
      getProfileSettings(),
      getAllMuscles(),
    ]);
    exercise = ex;
    existingLog = log;
    bodyWeightKg = latestBodyWeight;
    defaultRestSeconds = settings.restTimerSeconds;
    standardWeightInput = ex.standardWeightKg;
    repMinInput = ex.repRange.min;
    repMaxInput = ex.repRange.max;

    const muscleById = new Map<string, (typeof allMuscles)[number]>(allMuscles.map((m) => [m._id, m]));
    const primary = new Set<string>();
    for (const id of ex.primaryMuscles) {
      for (const svgId of muscleById.get(id)?.svgIds ?? []) primary.add(svgId);
    }
    const secondary = new Set<string>();
    for (const id of ex.secondaryMuscles) {
      for (const svgId of muscleById.get(id)?.svgIds ?? []) secondary.add(svgId);
    }
    primarySvgIds = primary;
    secondarySvgIds = secondary;

    // Ranked most-to-least engaged (spec 7): the taxonomy only distinguishes
    // primary vs. secondary, so that ordering — all primaries, then all
    // secondaries — is as fine-grained a ranking as the data actually supports.
    rankedMuscles = [
      ...ex.primaryMuscles.map((id): RankedMuscle | null => {
        const m = muscleById.get(id);
        return m ? { label: muscleLabel(m.name, m.groupName), level: 'Primary' as const } : null;
      }),
      ...ex.secondaryMuscles.map((id): RankedMuscle | null => {
        const m = muscleById.get(id);
        return m ? { label: muscleLabel(m.name, m.groupName), level: 'Secondary' as const } : null;
      }),
    ].filter((m): m is RankedMuscle => m != null);

    const lastSet = log?.sets[log.sets.length - 1];
    nextWeight = lastSet?.weightKg ?? ex.standardWeightKg;
    nextReps = lastSet?.reps ?? ex.repRange.min;

    loading = false;
  });

  function useBodyWeight(): void {
    if (bodyWeightKg != null) nextWeight = bodyWeightKg;
  }

  function updateNextWeight(raw: string): void {
    nextWeight = clamp(Number(raw), BOUNDS.weightKg.min, BOUNDS.weightKg.max);
  }
  function updateNextReps(raw: string): void {
    nextReps = clamp(Number(raw), BOUNDS.reps.min, BOUNDS.reps.max);
  }
  function updateNextRpe(raw: string): void {
    nextRpe = raw.trim() === '' ? null : clamp(Number(raw), BOUNDS.rpe.min, BOUNDS.rpe.max);
  }

  async function handleLogSet(): Promise<void> {
    if (!canLogSet(nextWeight, nextReps)) return;
    saving = true;
    try {
      existingLog = await logSet(exerciseSlug, { weightKg: nextWeight, reps: nextReps, rpe: nextRpe });
      exercise = await getExercise(exerciseSlug); // pick up a PB change, if any
      nextRpe = null;
    } finally {
      saving = false;
    }
  }

  async function handleRemoveSet(index: number): Promise<void> {
    existingLog = await removeLoggedSet(exerciseSlug, index);
  }

  async function saveStandardWeight(): Promise<void> {
    const value = clamp(standardWeightInput, BOUNDS.weightKg.min, BOUNDS.weightKg.max);
    standardWeightInput = value;
    if (!exercise || value === exercise.standardWeightKg) return;
    exercise = await updateExercise(exerciseSlug, { standardWeightKg: value });
  }

  async function saveRepRange(): Promise<void> {
    let min = clamp(repMinInput, BOUNDS.repRangeReps.min, BOUNDS.repRangeReps.max);
    let max = clamp(repMaxInput, BOUNDS.repRangeReps.min, BOUNDS.repRangeReps.max);
    if (min > max) [min, max] = [max, min];
    repMinInput = min;
    repMaxInput = max;
    if (!exercise || (min === exercise.repRange.min && max === exercise.repRange.max)) return;
    exercise = await updateExercise(exerciseSlug, { repRange: { min, max } });
  }

  async function handleConfirmDelete(): Promise<void> {
    deleting = true;
    try {
      await updateExercise(exerciseSlug, { archived: true });
      goBack();
    } finally {
      deleting = false;
      deleteDialogOpen = false;
    }
  }
</script>

<main class="screen">
  {#if loading || !exercise}
    <p class="muted">Loading…</p>
  {:else}
    <BackHeader
      title={exercise.name}
      accent={`var(--color-${exercise.category})`}
      variant={inTemplateSession ? 'home' : 'back'}
      showHome
    >
      {#snippet actions()}
        <button class="delete-exercise-btn" onclick={() => (deleteDialogOpen = true)} aria-label="Delete exercise">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
            <path d="M4 7h16" />
            <path d="M9 7V4h6v3" />
            <path d="M6 7l1 13a1 1 0 0 0 1 1h8a1 1 0 0 0 1-1l1-13" />
            <path d="M10 11v6" />
            <path d="M14 11v6" />
          </svg>
        </button>
      {/snippet}
    </BackHeader>

    {#if inTemplateSession}
      <section class="template-session">
        <div class="template-session-header">
          <span class="template-session-name">{templateSession.templateName}</span>
          <button class="template-session-finish" onclick={() => templateSession.end()}>Finish</button>
        </div>
        <div class="template-session-row">
          <button
            class="template-nav-btn"
            onclick={() => goToTemplateOffset(-1)}
            disabled={!hasPrevInTemplate}
            aria-label="Previous exercise"
          >
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
              <polyline points="15 5 8 12 15 19" />
            </svg>
          </button>
          <div class="template-session-pills">
            {#each templateSession.exercises as ex (ex.slug)}
              <button
                class="template-pill"
                class:active={ex.slug === exerciseSlug}
                use:scrollIntoViewIfActive={ex.slug === exerciseSlug}
                onclick={() => router.navigate(`/exercise/${ex.slug}`)}
              >
                {ex.name}
              </button>
            {/each}
          </div>
          <button
            class="template-nav-btn"
            onclick={() => goToTemplateOffset(1)}
            disabled={!hasNextInTemplate}
            aria-label="Next exercise"
          >
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
              <polyline points="9 5 16 12 9 19" />
            </svg>
          </button>
        </div>
      </section>
    {/if}

    <section class="stats-card">
      <div class="stat-row">
        <span class="stat-label">PB</span>
        {#if exercise.pb.reps > 0}
          <span class="stat-value">
            {formatWeight(exercise.pb.weightKg)}kg × {exercise.pb.reps}
            <span class="muted">— {exercise.pb.date}</span>
          </span>
        {:else}
          <span class="muted">Not set yet</span>
        {/if}
      </div>

      <div class="stat-row">
        <label class="stat-label" for="standard-weight">Standard weight</label>
        <span class="stat-input-group">
          <input
            id="standard-weight"
            class="stat-input"
            type="number"
            inputmode="decimal"
            min={BOUNDS.weightKg.min}
            max={BOUNDS.weightKg.max}
            step="0.5"
            bind:value={standardWeightInput}
            onchange={saveStandardWeight}
          />
          <span class="muted">kg</span>
        </span>
      </div>

      <div class="stat-row">
        <span class="stat-label">Rep range</span>
        <span class="stat-input-group">
          <input
            class="stat-input small"
            type="number"
            aria-label="Minimum reps"
            min={BOUNDS.repRangeReps.min}
            max={BOUNDS.repRangeReps.max}
            bind:value={repMinInput}
            onchange={saveRepRange}
          />
          <span class="muted">–</span>
          <input
            class="stat-input small"
            type="number"
            aria-label="Maximum reps"
            min={BOUNDS.repRangeReps.min}
            max={BOUNDS.repRangeReps.max}
            bind:value={repMaxInput}
            onchange={saveRepRange}
          />
        </span>
      </div>
    </section>

    <section class="muscle-diagram">
      <button class="muscle-diagram-toggle" onclick={() => (muscleDiagramOpen = !muscleDiagramOpen)} aria-expanded={muscleDiagramOpen}>
        <span>Muscles worked{#if rankedMuscles.length > 0}<span class="muted"> ({rankedMuscles.length})</span>{/if}</span>
        <span class="toggle-chevron" class:open={muscleDiagramOpen}>▾</span>
      </button>

      {#if muscleDiagramOpen}
        <div class="muscle-diagram-body">
          <MuscleBodyDiagram primaryIds={primarySvgIds} secondaryIds={secondarySvgIds} />

          <div class="muscle-legend">
            <span class="legend-title">Key:</span>
            <span class="legend-item"><span class="legend-swatch legend-primary"></span> Primary</span>
            <span class="legend-item"><span class="legend-swatch legend-secondary"></span> Secondary</span>
          </div>

          {#if rankedMuscles.length > 0}
            <ol class="muscle-rank-list">
              {#each rankedMuscles as m, i (m.label + i)}
                <li>
                  <span>{m.label}</span>
                  <span class="muted rank-level">{m.level}</span>
                </li>
              {/each}
            </ol>
          {/if}
        </div>
      {/if}
    </section>

    <section class="next-set-card">
      <div class="next-set-row">
        <label class="next-field">
          <span class="field-label">
            Weight (kg)
            {#if exercise.equipment === 'bodyweight' && bodyWeightKg != null}
              <button type="button" class="bodyweight-btn" onclick={useBodyWeight}>
                Use bodyweight ({formatWeight(bodyWeightKg)}kg)
              </button>
            {/if}
          </span>
          <input
            type="number"
            inputmode="decimal"
            min={BOUNDS.weightKg.min}
            max={BOUNDS.weightKg.max}
            step="0.5"
            value={nextWeight}
            onchange={(e) => updateNextWeight((e.target as HTMLInputElement).value)}
          />
        </label>
        <label class="next-field">
          <span class="field-label">Reps</span>
          <input
            type="number"
            inputmode="numeric"
            min={BOUNDS.reps.min}
            max={BOUNDS.reps.max}
            value={nextReps}
            onchange={(e) => updateNextReps((e.target as HTMLInputElement).value)}
          />
        </label>
        <label class="next-field rpe-field">
          <span class="field-label">RPE</span>
          <input
            type="number"
            inputmode="decimal"
            min={BOUNDS.rpe.min}
            max={BOUNDS.rpe.max}
            step="0.5"
            placeholder="–"
            value={nextRpe ?? ''}
            onchange={(e) => updateNextRpe((e.target as HTMLInputElement).value)}
          />
        </label>
      </div>
    </section>

    <button
      class="log-set-btn"
      style:--accent={`var(--color-${exercise.category})`}
      onclick={handleLogSet}
      disabled={saving || !canLogSet(nextWeight, nextReps)}
    >
      Log set
    </button>
    {#if !canLogSet(nextWeight, nextReps)}
      <p class="hint muted">Enter a weight and reps to log a set.</p>
    {/if}

    <section class="rest-timer">
      {#if !restTimer.running}
        <button class="timer-btn" onclick={() => restTimer.start(defaultRestSeconds, exerciseSlug, exercise?.name)}>
          ⏱ Start rest timer ({defaultRestSeconds}s)
        </button>
      {:else}
        <div class="timer-running">
          <span class="timer-count tabular">{formatCountdown(restTimer.remainingSeconds)}</span>
          <div class="timer-actions">
            {#if restTimer.paused}
              <button onclick={() => restTimer.resume()}>Resume</button>
            {:else}
              <button onclick={() => restTimer.pause()}>Pause</button>
            {/if}
            <button onclick={() => restTimer.reset()}>Reset</button>
          </div>
        </div>
      {/if}
    </section>

    {#if existingLog && existingLog.sets.length > 0}
      <section class="today-sets">
        <h2>Today</h2>
        <ul>
          {#each existingLog.sets as set, i (i)}
            <li>
              <span>
                {#if set.weightKg > 0}{formatWeight(set.weightKg)}kg × {set.reps}{:else}{set.reps} reps{/if}
                {#if set.rpe}<span class="muted"> · RPE {set.rpe}</span>{/if}
              </span>
              <button class="remove-set" onclick={() => handleRemoveSet(i)} aria-label="Remove set {i + 1}">×</button>
            </li>
          {/each}
        </ul>
      </section>
    {/if}

    <ConfirmDialog
      open={deleteDialogOpen}
      title="Delete {exercise.name}?"
      message="This removes it from your active library and quick-pickers. Past logs and personal bests are kept."
      busy={deleting}
      onConfirm={handleConfirmDelete}
      onCancel={() => (deleteDialogOpen = false)}
    />
  {/if}
</main>

<style>
  .template-session {
    background: var(--color-surface);
    border-radius: var(--radius-lg);
    padding: 0.85rem 1rem;
    margin-bottom: 0.85rem;
    display: flex;
    flex-direction: column;
    gap: 0.6rem;
  }

  .template-session-header {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 0.75rem;
  }

  .template-session-name {
    font-weight: 700;
    font-size: 0.9rem;
  }

  .template-session-finish {
    background: none;
    border: none;
    color: var(--color-text-muted);
    font-size: 0.8rem;
    font-weight: 600;
    text-decoration: underline;
    padding: 0.25rem 0;
    flex-shrink: 0;
  }

  .template-session-row {
    display: flex;
    align-items: center;
    gap: 0.4rem;
  }

  .template-nav-btn {
    flex-shrink: 0;
    width: 2.25rem;
    height: 2.25rem;
    background: var(--color-surface-raised);
    color: var(--color-text);
    border: none;
    border-radius: 999px;
    display: flex;
    align-items: center;
    justify-content: center;
  }

  .template-nav-btn svg {
    width: 1.1rem;
    height: 1.1rem;
  }

  .template-nav-btn:disabled {
    opacity: 0.35;
  }

  .template-session-pills {
    display: flex;
    gap: 0.5rem;
    overflow-x: auto;
    padding-bottom: 0.1rem;
    -webkit-overflow-scrolling: touch;
  }

  .template-pill {
    flex-shrink: 0;
    background: var(--color-surface-raised);
    color: var(--color-text-muted);
    border: none;
    border-radius: 999px;
    padding: 0.5rem 0.9rem;
    font-size: 0.85rem;
    font-weight: 600;
    white-space: nowrap;
  }

  .template-pill.active {
    background: var(--color-text);
    color: var(--color-bg);
  }

  .stats-card {
    background: var(--color-surface);
    border-radius: var(--radius-lg);
    padding: 1.1rem 1.25rem;
    display: flex;
    flex-direction: column;
    gap: 0.85rem;
    margin-bottom: 1.25rem;
  }

  .stat-row {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 0.75rem;
  }

  .stat-label {
    color: var(--color-text-muted);
  }

  .stat-value {
    font-family: var(--font-display);
    font-weight: 800;
    font-variant-numeric: tabular-nums;
  }

  .stat-input-group {
    display: flex;
    align-items: center;
    gap: 0.4rem;
  }

  .stat-input {
    width: 4.5rem;
    background: var(--color-surface-raised);
    border: none;
    border-radius: var(--radius-md);
    color: var(--color-text);
    padding: 0.5rem 0.6rem;
    font-size: 1rem;
    text-align: right;
    font-variant-numeric: tabular-nums;
  }

  .stat-input.small {
    width: 3.25rem;
  }

  .muscle-diagram {
    background: var(--color-surface);
    border-radius: var(--radius-lg);
    margin-bottom: 0.85rem;
    overflow: hidden;
  }

  .muscle-diagram-toggle {
    width: 100%;
    background: none;
    border: none;
    color: var(--color-text);
    padding: 0.9rem 1rem;
    min-height: 2.75rem;
    display: flex;
    align-items: center;
    justify-content: space-between;
    font-weight: 700;
  }

  .toggle-chevron {
    color: var(--color-text-muted);
    transition: transform 150ms ease;
  }

  .toggle-chevron.open {
    transform: rotate(180deg);
  }

  .muscle-diagram-body {
    display: flex;
    flex-direction: column;
    gap: 0.85rem;
    padding: 0 0.85rem 0.85rem;
  }

  .muscle-legend {
    display: flex;
    align-items: center;
    gap: 0.9rem;
    font-size: 0.8rem;
    color: var(--color-text-muted);
  }

  .legend-title {
    font-weight: 700;
  }

  .legend-item {
    display: flex;
    align-items: center;
    gap: 0.35rem;
  }

  .legend-swatch {
    width: 0.8rem;
    height: 0.8rem;
    border-radius: 999px;
    flex-shrink: 0;
  }

  /* Matches body-muscles' own INTENSITY_COLORS[8]/[3] (its fill colours
     are fixed by intensity, not category-tinted) so the legend swatches
     always match what the diagram actually shows. */
  .legend-primary {
    background: #dc2626;
  }

  .legend-secondary {
    background: #eab308;
  }

  /* Native decimal numbering (not a custom counter) — a counter driven via
     li::before would itself become a flex item and break the
     justify-content: space-between layout below. */
  .muscle-rank-list {
    list-style: decimal;
    padding: 0 0 0 1.4rem;
    margin: 0;
    display: flex;
    flex-direction: column;
    gap: 0.4rem;
  }

  .muscle-rank-list li {
    background: var(--color-surface-raised);
    border-radius: var(--radius-md);
    padding: 0.6rem 0.8rem;
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 0.5rem;
    font-size: 0.9rem;
    font-variant-numeric: tabular-nums;
  }

  .muscle-rank-list li::marker {
    color: var(--color-text-muted);
  }

  .muscle-rank-list li > span:first-child {
    color: var(--color-text);
  }

  .rank-level {
    font-size: 0.75rem;
    flex-shrink: 0;
  }

  .next-set-card {
    background: var(--color-surface);
    border-radius: var(--radius-lg);
    padding: 1rem 1.1rem;
    margin-bottom: 0.85rem;
  }

  .next-set-row {
    display: flex;
    gap: 0.6rem;
  }

  .next-field {
    flex: 2;
    display: flex;
    flex-direction: column;
    gap: 0.3rem;
  }

  .next-field.rpe-field {
    flex: 1;
  }

  .field-label {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 0.5rem;
    color: var(--color-text-muted);
    font-size: 0.8rem;
  }

  .bodyweight-btn {
    background: none;
    border: none;
    color: var(--color-legs);
    font-size: 0.75rem;
    font-weight: 700;
    text-decoration: underline;
    padding: 0;
  }

  .next-field input {
    width: 100%;
    background: var(--color-surface-raised);
    border: none;
    border-radius: var(--radius-md);
    color: var(--color-text);
    padding: 0.7rem 0.5rem;
    text-align: center;
    font-size: 1.1rem;
    font-variant-numeric: tabular-nums;
  }

  .log-set-btn {
    width: 100%;
    min-height: 3.75rem;
    background: var(--accent);
    color: var(--color-bg);
    border: none;
    border-radius: var(--radius-lg);
    font-family: var(--font-display);
    font-weight: 800;
    font-size: 1.15rem;
  }

  .log-set-btn:disabled {
    opacity: 0.6;
  }

  .hint {
    text-align: center;
    font-size: 0.85rem;
    margin: 0.5rem 0 0;
  }

  .rest-timer {
    margin-top: 0.85rem;
  }

  .timer-btn {
    width: 100%;
    background: var(--color-surface);
    color: var(--color-text-muted);
    border: none;
    border-radius: var(--radius-md);
    padding: 0.85rem;
    font-weight: 600;
  }

  .timer-running {
    background: var(--color-surface);
    border-radius: var(--radius-md);
    padding: 0.85rem 1rem;
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 0.75rem;
  }

  .timer-count {
    font-family: var(--font-display);
    font-weight: 800;
    font-size: 1.4rem;
  }

  .timer-actions {
    display: flex;
    gap: 0.5rem;
  }

  .timer-actions button {
    background: var(--color-surface-raised);
    color: var(--color-text);
    border: none;
    border-radius: var(--radius-md);
    padding: 0.5rem 0.9rem;
    font-weight: 600;
  }

  .today-sets {
    margin-top: 1.5rem;
  }

  .today-sets h2 {
    font-size: 1.1rem;
    margin: 0 0 0.6rem;
  }

  .today-sets ul {
    list-style: none;
    padding: 0;
    margin: 0;
    display: flex;
    flex-direction: column;
    gap: 0.5rem;
  }

  .today-sets li {
    background: var(--color-surface);
    border-radius: var(--radius-md);
    padding: 0.75rem 1rem;
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 0.75rem;
    font-variant-numeric: tabular-nums;
  }

  .delete-exercise-btn {
    background: var(--color-surface);
    border: none;
    border-radius: var(--radius-md);
    width: 2.75rem;
    height: 2.75rem;
    color: var(--color-text);
    display: flex;
    align-items: center;
    justify-content: center;
    flex-shrink: 0;
  }

  .delete-exercise-btn svg {
    width: 1.15rem;
    height: 1.15rem;
  }

  .remove-set {
    background: none;
    border: none;
    color: var(--color-push);
    font-size: 1.3rem;
    width: 2.75rem;
    height: 2.75rem;
    flex-shrink: 0;
  }
</style>
