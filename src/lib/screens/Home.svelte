<script lang="ts">
  import { router } from '../router.svelte';
  import { dbChanges } from '../db/liveQuery.svelte';
  import { templateSession } from '../templateSession.svelte';
  import GymCodeOverlay from '../components/GymCodeOverlay.svelte';
  import {
    getAllExercises,
    getLogsForDate,
    getCardioForDate,
    getMetric,
    getMealsForDate,
    getLatestWeightKg,
    getAllTemplates,
    getProfileSettings,
    getDeviceSettings,
    startTemplate,
    slugOf,
  } from '../db/queries';
  import { formatSetsSummary, formatCardioSummary, formatMetricSummary, todayStr } from '../format';
  import { CATEGORY_LABELS, CATEGORY_LIST } from '../categories';
  import { CARDIO_MODALITY_LABELS } from '../cardio';
  import { resolveTdee, resolveCalorieTarget, sumMacros, computeNetCalories, formatDeficit } from '../nutrition';
  import { exportReminderDue } from '../localOnly';
  import type { CardioDoc, LogDoc, MealDoc, MetricDoc, TemplateDoc, WeightUnit } from '../db/schema';

  type TodayEntry =
    | { kind: 'log'; sortKey: string; log: LogDoc }
    | { kind: 'cardio'; sortKey: string; cardio: CardioDoc }
    | { kind: 'metric'; sortKey: string; metric: MetricDoc };

  let todayEntries = $state<TodayEntry[]>([]);
  let exerciseNames = $state<Map<string, string>>(new Map());
  let templates = $state<TemplateDoc[]>([]);
  let startingTemplateSlug = $state<string | null>(null);
  let loading = $state(true);
  let gymCode = $state('');
  let showGymCode = $state(false);
  let weightUnit = $state<WeightUnit>('kg');
  // Local-only and no backup for a month: a nudge towards Config > Data.
  let backupDue = $state(false);

  // --- Nutrition summary card (spec 4.8) ---
  let todayMeals = $state<MealDoc[]>([]);
  let cardioBurnToday = $state(0);
  let calorieTarget = $state<number | null>(null);

  let macroTotals = $derived(sumMacros(todayMeals));
  let netCalories = $derived(computeNetCalories(macroTotals.calories, cardioBurnToday));
  let deficitText = $derived(calorieTarget != null ? formatDeficit(macroTotals.calories, calorieTarget) : null);
  let calorieProgressPct = $derived(
    calorieTarget != null && calorieTarget > 0 ? Math.min(100, Math.round((macroTotals.calories / calorieTarget) * 100)) : 0,
  );

  async function load(): Promise<void> {
    const [logs, cardioSessions, metric, meals, exercises, allTemplates, settings, latestWeightKg, device] = await Promise.all([
      getLogsForDate(todayStr()),
      getCardioForDate(todayStr()),
      getMetric(todayStr()),
      getMealsForDate(todayStr()),
      getAllExercises(),
      getAllTemplates(),
      getProfileSettings(),
      getLatestWeightKg(),
      getDeviceSettings(),
    ]);
    backupDue = exportReminderDue(device);
    exerciseNames = new Map(exercises.map((e) => [e._id, e.name]));
    templates = allTemplates;
    gymCode = settings.gymCode;
    weightUnit = settings.weightUnit;

    todayMeals = meals;
    cardioBurnToday = cardioSessions.reduce((sum, c) => sum + c.estimatedKcal, 0);
    const { tdee } = resolveTdee(settings, latestWeightKg);
    calorieTarget = resolveCalorieTarget(tdee, settings.calorieTarget);

    const entries: TodayEntry[] = [
      ...logs.map((log): TodayEntry => ({ kind: 'log', sortKey: log.updatedAt, log })),
      ...cardioSessions.map((cardio): TodayEntry => ({ kind: 'cardio', sortKey: cardio.updatedAt, cardio })),
    ];
    if (metric) entries.push({ kind: 'metric', sortKey: metric.updatedAt, metric });
    entries.sort((a, b) => b.sortKey.localeCompare(a.sortKey)); // newest first
    todayEntries = entries;

    loading = false;
  }

  // Re-runs on mount and again whenever the local db changes — including
  // docs landing via CouchDB replication — so today's entries show up
  // without needing a navigation swipe to force a remount.
  $effect(() => {
    dbChanges.version;
    void load();
  });

  function entryKey(entry: TodayEntry): string {
    if (entry.kind === 'log') return entry.log._id;
    if (entry.kind === 'cardio') return entry.cardio._id;
    return entry.metric._id;
  }

  /** Pre-creates today's log stubs (spec 4.6), then jumps into the first exercise — with the rest of the routine reachable from there via templateSession (spec: quick-start stranded users on exercise #1 with no way to reach the others). */
  async function handleStartTemplate(t: TemplateDoc): Promise<void> {
    const slug = slugOf(t._id);
    startingTemplateSlug = slug;
    try {
      await startTemplate(slug);
      const exercises = t.exerciseIds
        .map((id): { slug: string; name: string } | null => {
          const name = exerciseNames.get(id);
          return name ? { slug: slugOf(id), name } : null;
        })
        .filter((e): e is { slug: string; name: string } => e != null);
      if (exercises.length > 0) {
        templateSession.start(t.name, exercises);
        router.navigate(`/exercise/${exercises[0].slug}`);
      }
    } finally {
      startingTemplateSlug = null;
    }
  }
</script>

<main class="screen">
  <div class="title-row">
    <h1 class="title">GymNassa</h1>
    {#if gymCode}
      <button class="gym-key-btn" onclick={() => (showGymCode = true)} aria-label="Show gym code">🔑</button>
    {/if}
  </div>

  {#if backupDue}
    <button class="backup-reminder" onclick={() => router.navigate('/config')}>
      Your data is only on this device and hasn't been backed up in the last 30 days. Export a backup in Config.
    </button>
  {/if}

  {#if showGymCode}
    <GymCodeOverlay code={gymCode} onClose={() => (showGymCode = false)} />
  {/if}

  <div class="category-grid">
    {#each CATEGORY_LIST as category (category)}
      <button
        class="category-tile"
        class:span-2={category === 'other'}
        style:--tile-color={`var(--color-${category})`}
        onclick={() => router.navigate(`/category/${category}`)}
      >
        {CATEGORY_LABELS[category]}
      </button>
    {/each}
  </div>

  <div class="secondary-actions">
    <button class="metrics-action" onclick={() => router.navigate('/metrics')}>+ Log weight &amp; metrics</button>
    <button class="metrics-action" onclick={() => router.navigate('/meal')}>+ Log meal</button>
  </div>

  <section class="section">
    <h2>Today</h2>
    {#if loading}
      <p class="muted">Loading…</p>
    {:else if todayEntries.length === 0}
      <p class="muted">No exercises logged yet today.</p>
    {:else}
      <ul class="today-list">
        {#each todayEntries as entry (entryKey(entry))}
          <li>
            {#if entry.kind === 'log'}
              <span class="today-name">{exerciseNames.get(entry.log.exerciseId) ?? 'Exercise'}</span>
              <span class="muted">{formatSetsSummary(entry.log.sets)}</span>
            {:else if entry.kind === 'cardio'}
              <span class="today-name">{CARDIO_MODALITY_LABELS[entry.cardio.modality]}</span>
              <span class="muted">{formatCardioSummary(entry.cardio)}</span>
            {:else}
              <span class="today-name">Body metrics</span>
              <span class="muted">{formatMetricSummary(entry.metric, weightUnit)}</span>
            {/if}
          </li>
        {/each}
      </ul>
    {/if}
  </section>

  {#if !loading}
    <button
      type="button"
      class="section nutrition-card"
      onclick={() => router.navigate('/meal')}
      aria-label="Log a meal"
    >
      <h2>Nutrition</h2>
      {#if todayMeals.length === 0}
        <p class="muted">No meals logged yet today.</p>
      {:else}
        <div class="nutrition-total-row">
          <span class="nutrition-total">{macroTotals.calories} kcal</span>
          {#if calorieTarget != null}
            <span class="muted">of {calorieTarget}</span>
          {/if}
        </div>
        {#if calorieTarget != null}
          <div class="nutrition-bar-track">
            <div class="nutrition-bar-fill" style:width="{calorieProgressPct}%"></div>
          </div>
          <p class="nutrition-deficit">{deficitText}</p>
        {/if}
        <p class="nutrition-macros muted">
          {macroTotals.protein}g protein · {macroTotals.carbs}g carbs · {macroTotals.fat}g fat
        </p>
        {#if cardioBurnToday > 0}
          <p class="nutrition-net muted">net ~{netCalories} kcal (consumed minus estimated cardio burn)</p>
        {/if}
      {/if}
      {#if calorieTarget == null}
        <p class="nutrition-setup muted">
          Set your date of birth, sex, and activity level in Config to see your calorie target and deficit/surplus.
        </p>
      {/if}
    </button>
  {/if}

  <section class="section">
    <div class="section-header">
      <h2>Templates</h2>
      <button class="link-btn" onclick={() => router.navigate('/config/new-template')}>+ Add</button>
    </div>
    {#if templates.length === 0}
      <div class="templates-row">
        <p class="muted">No templates yet — add one to quick-start a routine here.</p>
      </div>
    {:else}
      <ul class="templates-list">
        {#each templates as t (t._id)}
          <li>
            <button
              class="template-btn"
              onclick={() => handleStartTemplate(t)}
              disabled={startingTemplateSlug === slugOf(t._id)}
            >
              <span class="template-name">{t.name}</span>
              <span class="muted">{t.exerciseIds.length} exercises</span>
            </button>
          </li>
        {/each}
      </ul>
    {/if}
  </section>
</main>

<style>
  .backup-reminder {
    display: block;
    width: 100%;
    text-align: left;
    margin: 0 0 1rem;
    padding: 0.7rem 0.9rem;
    border: none;
    border-left: 3px solid var(--color-cardio);
    border-radius: var(--radius-md);
    background: var(--color-surface);
    color: var(--color-text);
    font-size: 0.9rem;
  }

  .title-row {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 0.5rem;
    margin: 0.25rem 0 1.25rem;
  }

  .title {
    font-size: 1.8rem;
    margin: 0;
  }

  .gym-key-btn {
    background: none;
    border: none;
    font-size: 1.3rem;
    min-width: 2.75rem;
    min-height: 2.75rem;
    opacity: 0.7;
  }

  .category-grid {
    display: grid;
    grid-template-columns: repeat(2, 1fr);
    gap: 0.9rem;
  }

  .category-tile {
    background: var(--tile-color);
    color: var(--color-bg);
    border: none;
    border-radius: var(--radius-lg);
    min-height: 6.5rem;
    font-family: var(--font-display);
    font-weight: 800;
    font-size: 1.4rem;
    letter-spacing: 0.02em;
  }

  .category-tile.span-2 {
    grid-column: span 2;
  }

  .secondary-actions {
    display: flex;
    gap: 0.6rem;
    margin-top: 0.9rem;
  }

  .metrics-action {
    flex: 1;
    background: var(--color-surface);
    color: var(--color-text-muted);
    border: none;
    border-radius: var(--radius-md);
    padding: 0.8rem;
    font-weight: 600;
  }

  .section {
    margin-top: 1.75rem;
  }

  .nutrition-card {
    display: block;
    width: 100%;
    background: var(--color-surface);
    border: none;
    border-radius: var(--radius-lg);
    padding: 1.1rem 1.1rem 1.25rem;
    margin-top: 1.25rem;
    text-align: left;
    font-family: inherit;
    color: inherit;
  }

  .nutrition-card h2 {
    font-size: 1.1rem;
    margin: 0 0 0.6rem;
  }

  .nutrition-total-row {
    display: flex;
    align-items: baseline;
    gap: 0.4rem;
    margin-bottom: 0.5rem;
  }

  .nutrition-total {
    font-family: var(--font-display);
    font-weight: 800;
    font-size: 1.5rem;
  }

  .nutrition-bar-track {
    background: var(--color-surface-raised);
    border-radius: 999px;
    height: 0.6rem;
    overflow: hidden;
    margin-bottom: 0.5rem;
  }

  .nutrition-bar-fill {
    height: 100%;
    background: var(--color-other);
    border-radius: 999px;
  }

  .nutrition-deficit {
    margin: 0 0 0.6rem;
    font-weight: 600;
    font-size: 0.9rem;
  }

  .nutrition-macros {
    margin: 0;
    font-size: 0.88rem;
  }

  .nutrition-net,
  .nutrition-setup {
    margin: 0.4rem 0 0;
    font-size: 0.8rem;
  }

  .section h2 {
    font-size: 1.1rem;
    margin: 0 0 0.6rem;
  }

  .section-header {
    display: flex;
    align-items: center;
    justify-content: space-between;
    margin-bottom: 0.6rem;
  }

  .section-header h2 {
    margin: 0;
  }

  .link-btn {
    background: none;
    border: none;
    color: var(--color-legs);
    font-weight: 700;
  }

  .today-list {
    list-style: none;
    padding: 0;
    margin: 0;
    display: flex;
    flex-direction: column;
    gap: 0.5rem;
  }

  .today-list li {
    background: var(--color-surface);
    border-radius: var(--radius-md);
    padding: 0.85rem 1rem;
    display: flex;
    justify-content: space-between;
    gap: 0.75rem;
  }

  .today-name {
    font-weight: 600;
  }

  .templates-row {
    background: var(--color-surface);
    border-radius: var(--radius-md);
    padding: 1rem;
    min-height: 3rem;
    display: flex;
    align-items: center;
  }

  .templates-list {
    list-style: none;
    padding: 0;
    margin: 0;
    display: flex;
    flex-direction: column;
    gap: 0.5rem;
  }

  .template-btn {
    width: 100%;
    text-align: left;
    background: var(--color-surface);
    border: none;
    border-radius: var(--radius-md);
    padding: 0.85rem 1rem;
    display: flex;
    justify-content: space-between;
    align-items: center;
    gap: 0.75rem;
  }

  .template-btn:disabled {
    opacity: 0.6;
  }

  .template-name {
    font-weight: 600;
  }
</style>
