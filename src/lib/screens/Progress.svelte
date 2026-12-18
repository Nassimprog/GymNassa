<script lang="ts">
  import BackHeader from '../components/BackHeader.svelte';
  import { router } from '../router.svelte';
  import { dbChanges } from '../db/liveQuery.svelte';
  import {
    getProfileSettings,
    getAllExercises,
    getLogsInRange,
    getCardioInRange,
    getMetricsInRange,
    getMealsInRange,
    getLatestWeightKg,
    getLogsForExercise,
  } from '../db/queries';
  import { buildHeatmap, buildWeeklyVolume, CATEGORY_ORDER } from '../progress';
  import { resolveTdee, resolveCalorieTarget, sumMacros, macroSplit, rollingAverage, type MacroSplit } from '../nutrition';
  import { addDays, dateStr, dayIndex, formatShortDate, formatWeight, round1, todayStr } from '../format';
  import { formatBodyWeight, formatCircumference, BODY_MEASUREMENT_FIELDS, type BodyMeasurementKey } from '../units';
  import LineChart from '../charts/LineChart.svelte';
  import type { EventMarkerPoint, LinePoint } from '../charts/types';
  import StackedBarChart from '../charts/StackedBarChart.svelte';
  import Heatmap from '../charts/Heatmap.svelte';
  import CalorieChart from '../charts/CalorieChart.svelte';
  import MacroBar from '../charts/MacroBar.svelte';
  import type { EventMarker, ExerciseDoc, GoalMarker, MealDoc, MetricDoc, MuscleCategory, ProfileSettingsDoc } from '../db/schema';

  let { focus = null }: { focus?: 'calories' | null } = $props();

  const HEATMAP_DAYS = 16 * 7; // spec: 12–16 weeks
  const VOLUME_WEEKS = 12;
  const BODYWEIGHT_DAYS = 90;
  const CALORIE_DAYS = 30;
  const ROLLING_WINDOW = 7;
  const MIN_TREND_KCAL = 500;

  let loading = $state(true);
  let settings = $state<ProfileSettingsDoc | null>(null);
  let exercises = $state<ExerciseDoc[]>([]);
  let heatmapDays = $state<ReturnType<typeof buildHeatmap>>([]);
  let volumeWeeks = $state<ReturnType<typeof buildWeeklyVolume>>([]);
  let bodyweightPoints = $state<LinePoint[]>([]);
  let selectedExerciseSlug = $state<string>('');
  let est1RmPoints = $state<LinePoint[]>([]);
  let loadingEst1Rm = $state(false);

  // --- Body measurements (same window/source as bodyweight — one picker
  // instead of five permanent chart cards, same pattern as the Est. 1RM
  // exercise picker above it) ---
  let metricsForRange = $state<MetricDoc[]>([]);
  let selectedMeasurement = $state<BodyMeasurementKey>('waistCm');
  let measurementPoints: LinePoint[] = $derived(
    metricsForRange
      .filter((m) => m[selectedMeasurement] != null)
      .map((m) => ({
        x: dayIndex(m.date),
        y: m[selectedMeasurement] as number,
        dateLabel: formatShortDate(m.date),
        valueLabel: formatCircumference(m[selectedMeasurement] as number, settings?.circumferenceUnit ?? 'cm'),
      })),
  );

  // --- Nutrition (spec 4.8) ---
  let calorieDailyPoints = $state<LinePoint[]>([]);
  let calorieAvgPoints = $state<LinePoint[]>([]);
  let calorieTargetValue = $state<number | null>(null);
  let calorieDayOptions = $state<string[]>([]); // most recent first, for the macro-breakdown day picker
  let mealsForRange = $state<MealDoc[]>([]);
  let selectedMacroDate = $state(todayStr());
  // The bar highlighted in the calorie chart. It and the macro breakdown's day
  // picker follow each other.
  let chartSelectedX = $state<number | null>(null);

  function selectChartDay(x: number | null): void {
    chartSelectedX = x;
    selectedMacroDate = calorieDayOptions.find((d) => dayIndex(d) === x) ?? todayStr();
  }

  let calorieTargetLabel = $derived(
    calorieTargetValue == null ? '' : `${settings?.calorieTarget != null ? 'Target' : 'TDEE'} ${calorieTargetValue}`,
  );
  let macroSplitForDay: MacroSplit = $derived(
    macroSplit(sumMacros(mealsForRange.filter((m) => m.date === selectedMacroDate))),
  );

  let exercisesWithHistory = $derived(
    [...exercises].filter((e) => e.pb.reps > 0).sort((a, b) => a.name.localeCompare(b.name)),
  );

  let eventMarkers: EventMarkerPoint[] = $derived(
    (settings?.markers ?? [])
      .filter((m): m is EventMarker => m.kind === 'event')
      .map((m) => ({ x: dayIndex(m.date), label: m.label })),
  );

  let bodyweightGoal = $derived(
    (settings?.markers.find((m) => m.kind === 'goal' && m.metric === 'bodyweight') as GoalMarker | undefined) ??
      null,
  );
  let est1RmGoal = $derived(
    (settings?.markers.find(
      (m) => m.kind === 'goal' && m.metric === 'est1rm' && m.exerciseId === `exercise:${selectedExerciseSlug}`,
    ) as GoalMarker | undefined) ?? null,
  );

  function exerciseCategoryMap(all: ExerciseDoc[]): Map<string, MuscleCategory> {
    return new Map(all.map((e) => [e._id, e.category]));
  }

  async function loadEst1Rm(slug: string): Promise<void> {
    if (!slug) {
      est1RmPoints = [];
      return;
    }
    loadingEst1Rm = true;
    try {
      const logs = await getLogsForExercise(slug);
      est1RmPoints = logs
        .filter((l) => l.est1Rm != null)
        .map((l) => ({
          x: dayIndex(l.date),
          y: l.est1Rm as number,
          dateLabel: formatShortDate(l.date),
          valueLabel: `${formatWeight(l.est1Rm as number)}kg`,
        }));
    } finally {
      loadingEst1Rm = false;
    }
  }

  async function load(): Promise<void> {
    const today = todayStr();
    const heatmapStart = dateStr(addDays(new Date(), -(HEATMAP_DAYS - 1)));
    const bodyweightStart = dateStr(addDays(new Date(), -(BODYWEIGHT_DAYS - 1)));
    const calorieStart = dateStr(addDays(new Date(), -(CALORIE_DAYS - 1)));

    const [s, allExercises, logs, cardio, metrics, meals, latestWeightKg] = await Promise.all([
      getProfileSettings(),
      getAllExercises(),
      getLogsInRange(heatmapStart, today),
      getCardioInRange(heatmapStart, today),
      getMetricsInRange(bodyweightStart, today),
      getMealsInRange(calorieStart, today),
      getLatestWeightKg(),
    ]);
    settings = s;
    exercises = allExercises;
    const catById = exerciseCategoryMap(allExercises);

    heatmapDays = buildHeatmap(HEATMAP_DAYS, logs, cardio, catById);
    volumeWeeks = buildWeeklyVolume(VOLUME_WEEKS, logs, cardio, catById);
    metricsForRange = metrics;
    bodyweightPoints = metrics.map((m) => ({
      x: dayIndex(m.date),
      y: m.weightKg,
      dateLabel: formatShortDate(m.date),
      valueLabel: formatBodyWeight(m.weightKg, s.weightUnit),
      secondaryLabel: `BMI ${m.bmi.toFixed(1)}`,
    }));

    mealsForRange = meals;
    const { tdee } = resolveTdee(s, latestWeightKg);
    calorieTargetValue = resolveCalorieTarget(tdee, s.calorieTarget);

    const caloriesByDate = new Map<string, number>();
    for (const m of meals) caloriesByDate.set(m.date, round1((caloriesByDate.get(m.date) ?? 0) + m.calories));

    // Full window for the macro-breakdown day picker below — that one's a
    // live "what have I eaten" check, so today (still in progress) staying
    // selectable by default is exactly what's wanted there.
    const dailyDates: string[] = [];
    for (let i = CALORIE_DAYS - 1; i >= 0; i--) dailyDates.push(dateStr(addDays(new Date(), -i)));
    calorieDayOptions = [...dailyDates].reverse();
    if (!dailyDates.includes(selectedMacroDate)) selectedMacroDate = today;

    // Every day keeps its bar, from the first one with anything logged. Days
    // with nothing or very little logged are gaps in logging more than real
    // intake, so the average line leaves them out (the chart marks the stretch
    // it skips). Today only appears once something is logged.
    const kcalOn = (d: string): number => caloriesByDate.get(d) ?? 0;
    const counts = (d: string): boolean => kcalOn(d) >= MIN_TREND_KCAL;
    const firstLogged = dailyDates.findIndex((d) => kcalOn(d) > 0);
    const trendDates = firstLogged === -1 ? [] : dailyDates.slice(firstLogged).filter((d) => d !== today || kcalOn(d) > 0);
    calorieDailyPoints = trendDates.map((d) => {
      const dayMeals = meals.filter((m) => m.date === d);
      const hasProtein = dayMeals.some((m) => m.protein != null);
      return {
        x: dayIndex(d),
        y: kcalOn(d),
        dateLabel: formatShortDate(d),
        valueLabel: `${kcalOn(d)} kcal`,
        secondaryLabel: hasProtein ? `${Math.round(sumMacros(dayMeals).protein)}g protein` : 'no protein logged',
      };
    });
    const countedDates = trendDates.filter(counts);
    const avgValues = rollingAverage(countedDates.map(kcalOn), ROLLING_WINDOW);
    calorieAvgPoints = countedDates.map((d, i) => ({
      x: dayIndex(d),
      y: Math.round(avgValues[i]),
      dateLabel: formatShortDate(d),
      valueLabel: `${Math.round(avgValues[i])} kcal`,
    }));

    const withHistory = allExercises.filter((e) => e.pb.reps > 0).sort((a, b) => a.name.localeCompare(b.name));
    if (withHistory.length > 0) {
      // Keep whatever the user already has selected across a live refresh
      // (e.g. data arriving via replication) — only default to the first
      // exercise on the very first load, or if the previous selection no
      // longer has history.
      if (!selectedExerciseSlug || !withHistory.some((e) => e._id === `exercise:${selectedExerciseSlug}`)) {
        selectedExerciseSlug = withHistory[0]._id.slice(withHistory[0]._id.indexOf(':') + 1);
      }
      await loadEst1Rm(selectedExerciseSlug);
    } else {
      selectedExerciseSlug = '';
      est1RmPoints = [];
    }

    loading = false;
  }

  // Re-runs on mount and again whenever the local db changes — including
  // docs landing via CouchDB replication — so charts and the heatmap
  // update without needing a navigation swipe to force a remount.
  $effect(() => {
    dbChanges.version;
    void load();
  });

  function handleExerciseChange(e: Event): void {
    const slug = (e.target as HTMLSelectElement).value;
    selectedExerciseSlug = slug;
    void loadEst1Rm(slug);
  }

  function goToDay(date: string): void {
    router.navigate(`/timeline/${date}`);
  }

  function handleMeasurementChange(e: Event): void {
    selectedMeasurement = (e.target as HTMLSelectElement).value as BodyMeasurementKey;
  }

  // Deep link from the meal logger ("See calorie trend" right after
  // logging) — jump straight to the Calories card instead of making the
  // user scroll past heatmap/bodyweight/1RM/volume to find it. Guarded so
  // it only fires once per visit, not on every dbChanges-triggered reload.
  let scrolledToFocus = false;
  $effect(() => {
    if (!loading && focus === 'calories' && !scrolledToFocus) {
      scrolledToFocus = true;
      document.getElementById('calories-section')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
  });
</script>

<main class="screen">
  <BackHeader title="Progress" accent="var(--color-other)" variant="home" />

  {#if loading}
    <p class="muted">Loading…</p>
  {:else}
    <section class="card">
      <h2>Training heatmap</h2>
      <Heatmap days={heatmapDays} onSelectDay={goToDay} />
    </section>

    <section class="card">
      <div class="card-header">
        <h2>Bodyweight</h2>
        {#if bodyweightGoal}
          <span class="goal-chip muted">Goal: {formatBodyWeight(bodyweightGoal.targetValue, settings?.weightUnit ?? 'kg')}</span>
        {/if}
      </div>
      <LineChart
        points={bodyweightPoints}
        color="var(--color-other)"
        goalValue={bodyweightGoal?.targetValue ?? null}
        goalLabel={bodyweightGoal?.label ?? ''}
        eventMarkers={eventMarkers}
      />
    </section>

    <section class="card">
      <div class="card-header">
        <h2>Body measurements</h2>
        <select value={selectedMeasurement} onchange={handleMeasurementChange}>
          {#each BODY_MEASUREMENT_FIELDS as f (f.key)}
            <option value={f.key}>{f.label}</option>
          {/each}
        </select>
      </div>
      {#if measurementPoints.length === 0}
        <p class="muted">No {BODY_MEASUREMENT_FIELDS.find((f) => f.key === selectedMeasurement)?.label.toLowerCase()} measurements logged yet — add one on Body metrics.</p>
      {:else}
        <LineChart points={measurementPoints} color="var(--color-legs)" eventMarkers={eventMarkers} />
      {/if}
    </section>

    <section class="card">
      <div class="card-header">
        <h2>Est. 1RM</h2>
        {#if exercisesWithHistory.length > 0}
          <select value={selectedExerciseSlug} onchange={handleExerciseChange}>
            {#each exercisesWithHistory as ex (ex._id)}
              <option value={ex._id.slice(ex._id.indexOf(':') + 1)}>{ex.name}</option>
            {/each}
          </select>
        {/if}
      </div>
      {#if exercisesWithHistory.length === 0}
        <p class="muted">Log a few sets on an exercise to see its strength trend here.</p>
      {:else if loadingEst1Rm}
        <p class="muted">Loading…</p>
      {:else}
        {#if est1RmGoal}
          <p class="goal-chip muted">Goal: {formatWeight(est1RmGoal.targetValue)}kg</p>
        {/if}
        <LineChart
          points={est1RmPoints}
          color="var(--color-push)"
          goalValue={est1RmGoal?.targetValue ?? null}
          goalLabel={est1RmGoal?.label ?? ''}
          eventMarkers={eventMarkers}
        />
      {/if}
    </section>

    <section class="card">
      <h2>Weekly volume</h2>
      <StackedBarChart
        bars={volumeWeeks.map((w) => ({ label: formatShortDate(w.weekStart), byCategory: w.byCategory, total: w.total }))}
        categories={CATEGORY_ORDER}
      />
    </section>

    <section class="card" id="calories-section">
      <h2>Calories</h2>
      {#if calorieTargetValue == null}
        <p class="muted card-hint">Set your date of birth, sex, and activity level in Config to see a target line here.</p>
      {/if}
      <CalorieChart
        points={calorieDailyPoints}
        avgPoints={calorieAvgPoints}
        targetValue={calorieTargetValue}
        targetLabel={calorieTargetLabel}
        bind:selectedX={() => chartSelectedX, selectChartDay}
      />
    </section>

    <section class="card">
      <div class="card-header">
        <h2>Macro breakdown</h2>
        {#if calorieDayOptions.length > 0}
          <select bind:value={selectedMacroDate} onchange={() => (chartSelectedX = dayIndex(selectedMacroDate))}>
            {#each calorieDayOptions as d (d)}
              <option value={d}>{d === todayStr() ? 'Today' : formatShortDate(d)}</option>
            {/each}
          </select>
        {/if}
      </div>
      <MacroBar split={macroSplitForDay} />
    </section>

    <div class="marker-shortcuts">
      <button class="marker-shortcut-btn" onclick={() => router.navigate('/config/new-goal-marker')}>+ Goal line</button>
      <button class="marker-shortcut-btn" onclick={() => router.navigate('/config/new-event-marker')}>+ Event marker</button>
    </div>
    <button class="manage-markers" onclick={() => router.navigate('/config')}>Manage goal &amp; event markers</button>
  {/if}
</main>

<style>
  .card {
    background: var(--color-surface);
    border-radius: var(--radius-lg);
    padding: 1.1rem 1.1rem 1.25rem;
    margin-top: 1.25rem;
  }

  .card h2 {
    font-size: 1.05rem;
    margin: 0 0 0.75rem;
  }

  .card-header {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 0.5rem;
    margin-bottom: 0.75rem;
  }

  .card-header h2 {
    margin: 0;
  }

  .card-header select {
    background: var(--color-surface-raised);
    color: var(--color-text);
    border: none;
    border-radius: var(--radius-md);
    padding: 0.4rem 0.5rem;
    font-size: 0.85rem;
    max-width: 55%;
  }

  .goal-chip {
    font-size: 0.8rem;
  }

  .manage-markers {
    width: 100%;
    margin-top: 0.6rem;
    background: var(--color-surface);
    color: var(--color-text-muted);
    border: none;
    border-radius: var(--radius-md);
    padding: 0.8rem;
    font-weight: 600;
  }

  .marker-shortcuts {
    display: flex;
    gap: 0.6rem;
    margin-top: 1.25rem;
  }

  .marker-shortcut-btn {
    flex: 1;
    background: var(--color-surface);
    color: var(--color-text);
    border: none;
    border-radius: var(--radius-md);
    padding: 0.8rem;
    font-weight: 600;
  }
</style>
