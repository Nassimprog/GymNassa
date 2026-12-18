<script lang="ts">
  import { tick } from 'svelte';
  import BackHeader from '../components/BackHeader.svelte';
  import ConfirmDialog from '../components/ConfirmDialog.svelte';
  import { dbChanges } from '../db/liveQuery.svelte';
  import {
    getAllExercises,
    getLogPage,
    getRecentCardioSessions,
    getRecentMetrics,
    getRecentMeals,
    deleteMeal,
    getProfileSettings,
  } from '../db/queries';
  import {
    formatDateHeading,
    formatSetsSummary,
    formatCardioSummary,
    formatMetricSummary,
    formatMealSummary,
    formatMealTitle,
    round1,
  } from '../format';
  import { formatBodyWeight } from '../units';
  import { CARDIO_MODALITY_LABELS } from '../cardio';
  import type { CardioDoc, LogDoc, MealDoc, MetricDoc, WeightUnit } from '../db/schema';

  let { jumpToDate = null }: { jumpToDate?: string | null } = $props();

  type DayEntry =
    | { kind: 'log'; log: LogDoc }
    | { kind: 'cardio'; cardio: CardioDoc }
    | { kind: 'metric'; metric: MetricDoc }
    | { kind: 'meal'; meal: MealDoc };

  let logs = $state<LogDoc[]>([]);
  // Cardio sessions, metrics, and meals are low-volume, so unlike logs
  // they're loaded in one capped batch up front rather than paginated
  // alongside the log stream (see getRecentCardioSessions / getRecentMetrics
  // / getRecentMeals).
  let cardioSessions = $state<CardioDoc[]>([]);
  let metrics = $state<MetricDoc[]>([]);
  let meals = $state<MealDoc[]>([]);
  let exerciseNames = $state<Map<string, string>>(new Map());
  let loading = $state(true);
  let loadingMore = $state(false);
  let hasMore = $state(false);
  let nextKey = $state<string | null>(null);
  let weightUnit = $state<WeightUnit>('kg');

  interface DayGroup {
    date: string;
    entries: DayEntry[];
    exerciseCount: number;
    totalCardioMinutes: number;
    metric: MetricDoc | null;
    totalCalories: number;
  }

  let dayGroups = $derived.by((): DayGroup[] => {
    const byDate = new Map<string, DayGroup>();
    const order: string[] = [];

    function bucket(date: string): DayGroup {
      let g = byDate.get(date);
      if (!g) {
        g = { date, entries: [], exerciseCount: 0, totalCardioMinutes: 0, metric: null, totalCalories: 0 };
        byDate.set(date, g);
        order.push(date);
      }
      return g;
    }

    for (const log of logs) {
      const g = bucket(log.date);
      g.entries.push({ kind: 'log', log });
      // A count of exercises done, not a sum of individual sets — "2×6 @
      // 20kg" already shows set detail per exercise, so the day header
      // gives the higher-level number instead of double-counting sets.
      g.exerciseCount += 1;
    }
    for (const cardio of cardioSessions) {
      const g = bucket(cardio.date);
      g.entries.push({ kind: 'cardio', cardio });
      g.totalCardioMinutes += cardio.intervals.reduce((sum, iv) => sum + iv.minutes, 0);
    }
    for (const metric of metrics) {
      const g = bucket(metric.date);
      g.entries.push({ kind: 'metric', metric });
      g.metric = metric;
    }
    for (const meal of meals) {
      const g = bucket(meal.date);
      g.entries.push({ kind: 'meal', meal });
      g.totalCalories = round1(g.totalCalories + meal.calories);
    }

    return order
      .map((date) => byDate.get(date))
      .filter((g): g is DayGroup => g != null)
      .sort((a, b) => b.date.localeCompare(a.date));
  });

  function daySummary(day: DayGroup): string {
    const parts: string[] = [];
    if (day.exerciseCount > 0) {
      parts.push(`${day.exerciseCount} ${day.exerciseCount === 1 ? 'exercise' : 'exercises'}`);
    }
    if (day.totalCardioMinutes > 0) parts.push(`${day.totalCardioMinutes} min cardio`);
    if (day.metric) parts.push(formatBodyWeight(day.metric.weightKg, weightUnit));
    if (day.totalCalories > 0) parts.push(`${day.totalCalories.toLocaleString()} kcal`);
    return parts.join(' · ');
  }

  function entryKey(entry: DayEntry): string {
    if (entry.kind === 'log') return entry.log._id;
    if (entry.kind === 'cardio') return entry.cardio._id;
    if (entry.kind === 'meal') return entry.meal._id;
    return entry.metric._id;
  }

  async function loadPage(): Promise<void> {
    const page = await getLogPage(nextKey);
    logs = [...logs, ...page.logs];
    hasMore = page.hasMore;
    nextKey = page.nextStartKey;
  }

  let hasLoadedOnce = false;

  async function load(): Promise<void> {
    const isInitial = !hasLoadedOnce;
    hasLoadedOnce = true;

    const [exercises, cardio, recentMetrics, recentMeals, settings] = await Promise.all([
      getAllExercises(),
      getRecentCardioSessions(),
      getRecentMetrics(),
      getRecentMeals(),
      getProfileSettings(),
    ]);
    exerciseNames = new Map(exercises.map((e) => [e._id, e.name]));
    cardioSessions = cardio;
    metrics = recentMetrics;
    meals = recentMeals;
    weightUnit = settings.weightUnit;

    // New data (e.g. arriving via replication) can land anywhere in the
    // log history, so there's no cheap way to patch already-loaded pages
    // in place — reset pagination and reload the first page fresh.
    logs = [];
    nextKey = null;
    hasMore = false;
    await loadPage();

    // Jumping to a day from the Progress heatmap (spec 5.6): keep paging
    // back through the log stream until it covers the target date, or
    // there's nothing more to load. Only on the initial load — a live
    // refresh shouldn't re-trigger the jump-and-scroll.
    if (isInitial && jumpToDate) {
      while (hasMore && (logs.length === 0 || logs[logs.length - 1].date > jumpToDate)) {
        await loadPage();
      }
    }

    loading = false;

    if (isInitial && jumpToDate) {
      await tick();
      document.getElementById(`day-${jumpToDate}`)?.scrollIntoView({ block: 'start' });
    }
  }

  // Re-runs on mount and again whenever the local db changes — including
  // docs landing via CouchDB replication — so the log fills in without
  // needing a navigation swipe to force a remount.
  $effect(() => {
    dbChanges.version;
    void load();
  });

  async function loadMore(): Promise<void> {
    loadingMore = true;
    try {
      await loadPage();
    } finally {
      loadingMore = false;
    }
  }

  let mealToDelete = $state<MealDoc | null>(null);
  let deletingMeal = $state(false);

  async function handleConfirmDeleteMeal(): Promise<void> {
    if (!mealToDelete) return;
    deletingMeal = true;
    try {
      await deleteMeal(mealToDelete._id);
      meals = meals.filter((m) => m._id !== mealToDelete?._id);
      mealToDelete = null;
    } finally {
      deletingMeal = false;
    }
  }
</script>

<main class="screen">
  <BackHeader title="Log" variant="home" />

  {#if loading}
    <p class="muted">Loading…</p>
  {:else if dayGroups.length === 0}
    <p class="muted">Nothing logged yet.</p>
  {:else}
    {#each dayGroups as day (day.date)}
      <section class="day-group" id="day-{day.date}">
        <header class="day-header">
          <h2>{formatDateHeading(day.date)}</h2>
          {#if daySummary(day)}
            <span class="muted">{daySummary(day)}</span>
          {/if}
        </header>
        <ul class="entry-list">
          {#each day.entries as entry (entryKey(entry))}
            <li class="entry">
              <div class="entry-info">
                {#if entry.kind === 'log'}
                  <span class="entry-name">{exerciseNames.get(entry.log.exerciseId) ?? 'Exercise'}</span>
                  <span class="muted">{formatSetsSummary(entry.log.sets)}</span>
                {:else if entry.kind === 'cardio'}
                  <span class="entry-name">{CARDIO_MODALITY_LABELS[entry.cardio.modality]}</span>
                  <span class="muted">{formatCardioSummary(entry.cardio)}</span>
                {:else if entry.kind === 'meal'}
                  <span class="entry-name">{formatMealTitle(entry.meal)}</span>
                  <span class="muted">{formatMealSummary(entry.meal)}</span>
                {:else}
                  <span class="entry-name">Body metrics</span>
                  <span class="muted">{formatMetricSummary(entry.metric, weightUnit)}</span>
                {/if}
              </div>
              {#if entry.kind === 'meal'}
                <button class="entry-delete" onclick={() => (mealToDelete = entry.meal)} aria-label="Delete meal">×</button>
              {/if}
            </li>
          {/each}
        </ul>
      </section>
    {/each}

    {#if hasMore}
      <button class="load-more" onclick={loadMore} disabled={loadingMore}>
        {loadingMore ? 'Loading…' : 'Load more'}
      </button>
    {/if}
  {/if}

  <ConfirmDialog
    open={mealToDelete != null}
    title={mealToDelete ? `Delete ${formatMealTitle(mealToDelete)}?` : ''}
    message="This can't be undone — it'll also come out of that day's totals."
    busy={deletingMeal}
    onConfirm={handleConfirmDeleteMeal}
    onCancel={() => (mealToDelete = null)}
  />
</main>

<style>
  .day-group {
    margin-top: 1.5rem;
  }

  .day-header {
    display: flex;
    align-items: baseline;
    justify-content: space-between;
    margin-bottom: 0.5rem;
  }

  .day-header h2 {
    font-size: 1.1rem;
    margin: 0;
  }

  .entry-list {
    list-style: none;
    padding: 0;
    margin: 0;
    display: flex;
    flex-direction: column;
    gap: 0.5rem;
  }

  .entry {
    background: var(--color-surface);
    border-radius: var(--radius-md);
    padding: 0.85rem 1rem;
    display: flex;
    align-items: center;
    gap: 0.5rem;
  }

  .entry-info {
    flex: 1;
    min-width: 0;
    display: flex;
    justify-content: space-between;
    gap: 0.75rem;
  }

  .entry-name {
    font-weight: 600;
  }

  .entry-delete {
    background: none;
    border: none;
    color: var(--color-push);
    font-size: 1.2rem;
    width: 2.25rem;
    height: 2.25rem;
    flex-shrink: 0;
  }

  .load-more {
    width: 100%;
    background: var(--color-surface);
    border: none;
    border-radius: var(--radius-md);
    padding: 0.9rem;
    margin-top: 1.25rem;
    font-weight: 600;
  }

  .load-more:disabled {
    opacity: 0.6;
  }
</style>
