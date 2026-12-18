<script lang="ts">
  import HealthDisclaimer from '../components/HealthDisclaimer.svelte';
  import { onMount } from 'svelte';
  import BackHeader from '../components/BackHeader.svelte';
  import ConfirmDialog from '../components/ConfirmDialog.svelte';
  import SearchableMealList from '../components/SearchableMealList.svelte';
  import SupplementQuickLog from '../components/SupplementQuickLog.svelte';
  import { router } from '../router.svelte';
  import {
    saveMeal,
    deleteMeal,
    getRecentMeals,
    getSavedMeals,
    createSavedMeal,
    deleteSavedMeal,
    slugOf,
    type SaveMealInput,
  } from '../db/queries';
  import { dedupeRecentMeals, mealLabelForTime, SUPPLEMENT_LABEL, type RecentMealSummary } from '../nutrition';
  import { todayStr, nowTimeStr, formatMealSummary, formatMealTitle } from '../format';
  import { BOUNDS, clamp } from '../validate';
  import type { MealDoc, MealKind, SavedMealDoc } from '../db/schema';

  const STANDARD_LABELS = ['Breakfast', 'Lunch', 'Dinner', 'Snack'];
  const VOLUME_PRESETS_ML = [250, 330, 500];
  const RECENT_LIMIT = 8;

  // Narrows both lists, including what a search looks through. Separate from
  // the form's Food/Drink choice, which describes the meal being logged.
  const LIST_FILTERS = ['All', 'Food', 'Drink', 'Snack'] as const;
  let listFilter = $state<(typeof LIST_FILTERS)[number]>('All');
  // Favourites have no meal type, so "snack" means anything ever logged as one.
  let snackNames = $state(new Set<string>());

  function matchesFilter(m: { name: string; kind: MealKind; label?: string }): boolean {
    if (listFilter === 'All') return true;
    if (listFilter === 'Drink') return m.kind === 'drink';
    if (listFilter === 'Food') return m.kind === 'food';
    return m.label === 'Snack' || snackNames.has(m.name.trim().toLowerCase());
  }

  let loading = $state(true);
  let recentMeals = $state<RecentMealSummary[]>([]);
  let savedMeals = $state<SavedMealDoc[]>([]);
  let shownRecent = $derived(recentMeals.filter(matchesFilter));
  let shownFavourites = $derived(savedMeals.filter((m) => matchesFilter(m)));

  // Ticking this hides every macro except protein (calories always shows).
  let quickAdd = $state(false);

  // Food vs drink is orthogonal to both the meal-type tag (time-of-day,
  // just a bonus label — user confirmed those never gate anything) and the
  // free-text name — it only changes whether a volume field shows up.
  let kindChoice = $state<MealKind>('food');
  let volumeMlInput = $state<number | null>(null);

  // Category (fixed 4) and name (free text, what was actually eaten) are
  // independent — categorising by time-of-day and recalling by name are
  // both useful, so neither should have to stand in for the other.
  let nameInput = $state('');

  let dateInput = $state(todayStr());
  let timeInput = $state(nowTimeStr());
  // Preselected from the time, and again whenever the time changes; tapping a
  // chip overrides it until then.
  let labelChoice = $state<string>(mealLabelForTime(nowTimeStr()));

  function syncLabelToTime(): void {
    if (timeInput) labelChoice = mealLabelForTime(timeInput);
  }

  let caloriesInput = $state<number | null>(null);
  let proteinInput = $state<number | null>(null);
  let carbsInput = $state<number | null>(null);
  let fatInput = $state<number | null>(null);
  let fibreInput = $state<number | null>(null);
  let sugarInput = $state<number | null>(null);
  let sodiumInput = $state<number | null>(null);
  let saturatedFatInput = $state<number | null>(null);
  let notesInput = $state('');

  let saveAsFavourite = $state(false);
  let saving = $state(false);
  let saved = $state<MealDoc | null>(null);
  // How many times in a row "Log again now" has logged this meal (1 = just the first).
  let timesLogged = $state(1);
  // Logging still succeeds even when the favourite name collides with an
  // existing one (see assertUniqueSavedMealName in queries.ts) — only the
  // favourite-save half is reported as failed, surfaced here rather than
  // thrown past the log that already happened.
  let favouriteSaveError = $state<string | null>(null);

  let canSave = $derived(caloriesInput != null && caloriesInput > 0);

  async function refreshRecentAndFavourites(): Promise<void> {
    const [recent, favourites] = await Promise.all([getRecentMeals(1000), getSavedMeals()]);
    // Supplements have their own card; a dozen creatine entries would bury everything else here.
    recentMeals = dedupeRecentMeals(
      recent.filter((m) => m.label !== SUPPLEMENT_LABEL),
      recent.length,
    );
    snackNames = new Set(
      recent.filter((m) => m.label === 'Snack' && m.name.trim()).map((m) => m.name.trim().toLowerCase()),
    );
    savedMeals = favourites;
  }

  onMount(async () => {
    await refreshRecentAndFavourites();
    loading = false;
  });

  function resetMacroInputs(): void {
    nameInput = '';
    kindChoice = 'food';
    volumeMlInput = null;
    caloriesInput = null;
    proteinInput = null;
    carbsInput = null;
    fatInput = null;
    fibreInput = null;
    sugarInput = null;
    sodiumInput = null;
    saturatedFatInput = null;
    notesInput = '';
    saveAsFavourite = false;
    favouriteSaveError = null;
  }

  /** Recent/favourite rows pre-fill what was eaten. Date, time and meal type stay as they are, since "what" and "when" are independent. */
  function applyPreset(preset: {
    name?: string;
    kind: MealKind;
    volumeMl: number | null;
    calories: number;
    protein: number | null;
    carbs: number | null;
    fat: number | null;
    fibre: number | null;
    sugar: number | null;
    sodium: number | null;
    saturatedFat: number | null;
  }): void {
    if (preset.name != null) nameInput = preset.name;
    kindChoice = preset.kind;
    volumeMlInput = preset.volumeMl;
    caloriesInput = preset.calories;
    proteinInput = preset.protein;
    carbsInput = preset.carbs;
    fatInput = preset.fat;
    fibreInput = preset.fibre;
    sugarInput = preset.sugar;
    sodiumInput = preset.sodium;
    saturatedFatInput = preset.saturatedFat;
  }

  // --- Picking/removing a Recent or Favourite row (tap = apply, long-press = remove, same gestures the chips used, now routed through SearchableMealList's id-based callbacks) ---
  interface RemoveTarget {
    kind: 'recent' | 'favourite';
    id: string;
    title: string;
    message: string;
  }
  let removeTarget = $state<RemoveTarget | null>(null);
  let removing = $state(false);

  function pickRecent(id: string): void {
    const m = recentMeals.find((r) => r._id === id);
    if (m) applyPreset(m);
  }

  function pickFavourite(id: string): void {
    const m = savedMeals.find((f) => slugOf(f._id) === id);
    if (m) applyPreset(m);
  }

  function confirmRemoveRecent(id: string): void {
    const m = recentMeals.find((r) => r._id === id);
    if (!m) return;
    removeTarget = {
      kind: 'recent',
      id: m._id,
      title: m.name || m.label,
      message: `Removes this specific logged entry (${formatMealSummary(m)}) — not every meal you've ever logged under this name.`,
    };
  }

  function confirmRemoveFavourite(id: string): void {
    const m = savedMeals.find((f) => slugOf(f._id) === id);
    if (!m) return;
    removeTarget = {
      kind: 'favourite',
      id,
      title: m.name,
      message: "This only removes it from Favourites — it doesn't touch anything you've already logged.",
    };
  }

  async function handleConfirmRemove(): Promise<void> {
    if (!removeTarget) return;
    removing = true;
    try {
      if (removeTarget.kind === 'recent') {
        await deleteMeal(removeTarget.id);
      } else {
        await deleteSavedMeal(removeTarget.id);
      }
      await refreshRecentAndFavourites();
      removeTarget = null;
    } finally {
      removing = false;
    }
  }

  function updateNum(setter: (v: number | null) => void, raw: string, bounds: { min: number; max: number }): void {
    setter(raw.trim() === '' ? null : clamp(Number(raw), bounds.min, bounds.max));
  }

  async function handleSave(): Promise<void> {
    if (!canSave || caloriesInput == null) return;
    saving = true;
    favouriteSaveError = null;
    try {
      const volumeMl = kindChoice === 'drink' ? volumeMlInput : null;
      const input: SaveMealInput = {
        date: dateInput,
        time: timeInput,
        label: labelChoice,
        name: nameInput.trim(),
        kind: kindChoice,
        volumeMl,
        calories: caloriesInput,
        protein: proteinInput,
        carbs: carbsInput,
        fat: fatInput,
        fibre: fibreInput,
        sugar: sugarInput,
        sodium: sodiumInput,
        saturatedFat: saturatedFatInput,
        notes: notesInput.trim(),
      };
      saved = await saveMeal(input);
      timesLogged = 1;
      if (saveAsFavourite) {
        try {
          await createSavedMeal({
            // Falls back to the category when no name was given, same as a
            // quick-add-only entry — still a meaningful favourite title.
            name: input.name || input.label,
            kind: input.kind,
            volumeMl: input.volumeMl,
            calories: input.calories,
            protein: input.protein,
            carbs: input.carbs,
            fat: input.fat,
            fibre: input.fibre,
            sugar: input.sugar,
            sodium: input.sodium,
            saturatedFat: input.saturatedFat,
          });
        } catch (err) {
          // The meal itself is already logged (saved above) — a name
          // collision on the favourite shouldn't make it look like nothing
          // happened at all.
          favouriteSaveError = err instanceof Error ? err.message : 'Could not save as a favourite.';
        }
      }
      await refreshRecentAndFavourites();
    } finally {
      saving = false;
    }
  }

  /** Logs the same meal again, dated and timed now, for when you eat several of the same thing. */
  async function logAgainNow(): Promise<void> {
    if (!saved || saving) return;
    saving = true;
    try {
      const { _id, _rev, type, createdAt, updatedAt, ...fields } = saved;
      saved = await saveMeal({ ...fields, date: todayStr(), time: nowTimeStr() });
      timesLogged += 1;
      await refreshRecentAndFavourites();
    } finally {
      saving = false;
    }
  }

  function logAnother(): void {
    saved = null;
    timesLogged = 1;
    resetMacroInputs();
    timeInput = nowTimeStr();
    syncLabelToTime();
  }
</script>

<main class="screen">
  <BackHeader title="Log meal" accent="var(--color-other)" variant="home" />

  {#if loading}
    <p class="muted">Loading…</p>
  {:else if saved}
    <section class="confirm-card">
      <p class="confirm-title">Logged{timesLogged > 1 ? ` · ${timesLogged} in a row` : ''}</p>
      <p>{formatMealTitle(saved)} — {formatMealSummary(saved)}</p>
      {#if favouriteSaveError}
        <p class="error">Not saved as a favourite: {favouriteSaveError}</p>
      {/if}
      <button class="primary-btn done-btn" onclick={() => router.navigate('/', { replace: true })}>Done</button>
      <div class="confirm-actions">
        <button class="secondary-btn again-btn" onclick={logAgainNow} disabled={saving}>
          {saving ? 'Logging…' : 'Log again now'}
        </button>
        <button class="secondary-btn" onclick={logAnother}>Log another</button>
      </div>
    </section>
  {:else}
    <SupplementQuickLog />

    <div class="label-chip-row list-filter" role="group" aria-label="Filter recent and favourites">
      {#each LIST_FILTERS as f (f)}
        <button class="label-chip" class:active={listFilter === f} aria-pressed={listFilter === f} onclick={() => (listFilter = f)}>
          {f}
        </button>
      {/each}
    </div>

    <SearchableMealList
      title="Recent"
      limit={RECENT_LIMIT}
      items={shownRecent.map((m) => ({ id: m._id, name: m.name || m.label, summary: formatMealSummary(m) }))}
      emptyMessage={listFilter === 'All' ? 'Nothing logged yet.' : `No ${listFilter.toLowerCase()} logged yet.`}
      onPick={pickRecent}
      onRemove={confirmRemoveRecent}
    />

    <SearchableMealList
      title="Favourites"
      items={shownFavourites.map((m) => ({ id: slugOf(m._id), name: m.name, summary: formatMealSummary(m) }))}
      emptyMessage={listFilter === 'All'
        ? 'None yet — check "Save this meal as a favourite" below, or add one in Config.'
        : `No ${listFilter.toLowerCase()} favourites.`}
      onPick={pickFavourite}
      onRemove={confirmRemoveFavourite}
    />

    <section class="form-card">
      <label class="quick-toggle">
        <input type="checkbox" bind:checked={quickAdd} />
        <span>Quick add (calories + protein only)</span>
      </label>

      <div class="field">
        <span class="field-label">Type</span>
        <div class="label-chip-row">
          <button class="label-chip" class:active={kindChoice === 'food'} onclick={() => (kindChoice = 'food')}>Food</button>
          <button class="label-chip" class:active={kindChoice === 'drink'} onclick={() => (kindChoice = 'drink')}>Drink</button>
        </div>
      </div>

      {#if kindChoice === 'drink'}
        <div class="field">
          <span class="field-label">Volume</span>
          <div class="label-chip-row">
            {#each VOLUME_PRESETS_ML as v (v)}
              <button class="label-chip" class:active={volumeMlInput === v} onclick={() => (volumeMlInput = v)}>{v}ml</button>
            {/each}
          </div>
          <input
            type="number"
            inputmode="numeric"
            min={BOUNDS.volumeMl.min}
            max={BOUNDS.volumeMl.max}
            placeholder="Other (ml)"
            value={volumeMlInput ?? ''}
            onchange={(e) => updateNum((v) => (volumeMlInput = v), (e.target as HTMLInputElement).value, BOUNDS.volumeMl)}
          />
        </div>
      {/if}

      <label class="field">
        <span class="field-label">Name</span>
        <input type="text" maxlength="60" placeholder="e.g. Chicken &amp; Rice" bind:value={nameInput} />
      </label>

      <div class="field">
        <span class="field-label">Meal type</span>
        <div class="label-chip-row">
          {#each STANDARD_LABELS as l (l)}
            <button class="label-chip" class:active={labelChoice === l} onclick={() => (labelChoice = l)}>{l}</button>
          {/each}
        </div>
      </div>

      <div class="field-pair">
        <label class="field">
          <span class="field-label">Date</span>
          <input type="date" bind:value={dateInput} />
        </label>
        <label class="field">
          <span class="field-label">Time</span>
          <input type="time" bind:value={timeInput} oninput={syncLabelToTime} />
        </label>
      </div>

      <label class="field">
        <span class="field-label">Calories (kcal)</span>
        <input
          type="number"
          inputmode="numeric"
          min={BOUNDS.calories.min}
          max={BOUNDS.calories.max}
          placeholder="e.g. 650"
          value={caloriesInput ?? ''}
          onchange={(e) => updateNum((v) => (caloriesInput = v), (e.target as HTMLInputElement).value, BOUNDS.calories)}
        />
      </label>

      <label class="field">
        <span class="field-label">Protein (g)</span>
        <input
          type="number"
          inputmode="numeric"
          min={BOUNDS.proteinG.min}
          max={BOUNDS.proteinG.max}
          placeholder="–"
          value={proteinInput ?? ''}
          onchange={(e) => updateNum((v) => (proteinInput = v), (e.target as HTMLInputElement).value, BOUNDS.proteinG)}
        />
      </label>

      {#if !quickAdd}
        <div class="field-pair">
          <label class="field">
            <span class="field-label">Carbs (g)</span>
            <input
              type="number"
              inputmode="numeric"
              min={BOUNDS.carbsG.min}
              max={BOUNDS.carbsG.max}
              placeholder="–"
              value={carbsInput ?? ''}
              onchange={(e) => updateNum((v) => (carbsInput = v), (e.target as HTMLInputElement).value, BOUNDS.carbsG)}
            />
          </label>
          <label class="field">
            <span class="field-label">Sugar (g)</span>
            <input
              type="number"
              inputmode="numeric"
              min={BOUNDS.sugarG.min}
              max={BOUNDS.sugarG.max}
              placeholder="–"
              value={sugarInput ?? ''}
              onchange={(e) => updateNum((v) => (sugarInput = v), (e.target as HTMLInputElement).value, BOUNDS.sugarG)}
            />
          </label>
        </div>

        <div class="field-pair">
          <label class="field">
            <span class="field-label">Fat (g)</span>
            <input
              type="number"
              inputmode="numeric"
              min={BOUNDS.fatG.min}
              max={BOUNDS.fatG.max}
              placeholder="–"
              value={fatInput ?? ''}
              onchange={(e) => updateNum((v) => (fatInput = v), (e.target as HTMLInputElement).value, BOUNDS.fatG)}
            />
          </label>
          <label class="field">
            <span class="field-label">Saturated fat (g)</span>
            <input
              type="number"
              inputmode="numeric"
              min={BOUNDS.fatG.min}
              max={BOUNDS.fatG.max}
              placeholder="–"
              value={saturatedFatInput ?? ''}
              onchange={(e) => updateNum((v) => (saturatedFatInput = v), (e.target as HTMLInputElement).value, BOUNDS.fatG)}
            />
          </label>
        </div>

        <div class="field-pair">
          <label class="field">
            <span class="field-label">Salt / sodium (mg)</span>
            <input
              type="number"
              inputmode="numeric"
              min={BOUNDS.sodiumMg.min}
              max={BOUNDS.sodiumMg.max}
              placeholder="–"
              value={sodiumInput ?? ''}
              onchange={(e) => updateNum((v) => (sodiumInput = v), (e.target as HTMLInputElement).value, BOUNDS.sodiumMg)}
            />
          </label>
          <label class="field">
            <span class="field-label">Fibre (g)</span>
            <input
              type="number"
              inputmode="numeric"
              min={BOUNDS.fibreG.min}
              max={BOUNDS.fibreG.max}
              placeholder="–"
              value={fibreInput ?? ''}
              onchange={(e) => updateNum((v) => (fibreInput = v), (e.target as HTMLInputElement).value, BOUNDS.fibreG)}
            />
          </label>
        </div>

        <label class="field">
          <span class="field-label">Notes</span>
          <textarea rows="2" placeholder="Optional" bind:value={notesInput}></textarea>
        </label>
      {/if}

      <label class="quick-toggle">
        <input type="checkbox" bind:checked={saveAsFavourite} />
        <span>Save this meal as a favourite</span>
      </label>
    </section>

    <button class="primary-btn log-btn" onclick={handleSave} disabled={saving || !canSave}>
      {saving ? 'Logging…' : 'Log meal'}
    </button>
    {#if !canSave}
      <p class="hint muted">Enter calories to log.</p>
    {/if}
    <div class="nav-buttons">
      <button class="secondary-btn" onclick={() => router.navigate('/meal/history')}>Logged meals</button>
      <button class="secondary-btn" onclick={() => router.navigate('/progress/calories')}>See calorie trend</button>
    </div>

    <ConfirmDialog
      open={removeTarget != null}
      title={removeTarget ? `Remove "${removeTarget.title}"?` : ''}
      message={removeTarget?.message ?? ''}
      confirmLabel="Remove"
      busy={removing}
      onConfirm={handleConfirmRemove}
      onCancel={() => (removeTarget = null)}
    />
  {/if}

  <HealthDisclaimer />
</main>

<style>
  /* The meal-type/food-drink/volume pickers are small fixed sets that must
     all be visible at once — wrapping to a second row on narrow screens,
     not scrolling one option out of sight with no visual hint it's there.
     (Recent/Favourites used to be a scrolling row like this too; that's
     now SearchableMealList.svelte, which scales past a handful of items
     instead of just scrolling further.) */
  .label-chip-row {
    display: flex;
    flex-wrap: wrap;
    gap: 0.5rem;
  }

  .list-filter {
    margin-bottom: 0.9rem;
  }

  .form-card {
    background: var(--color-surface);
    border-radius: var(--radius-lg);
    padding: 1.1rem 1.25rem;
    display: flex;
    flex-direction: column;
    gap: 0.9rem;
  }

  .quick-toggle {
    display: flex;
    align-items: center;
    gap: 0.6rem;
    font-size: 0.88rem;
    color: var(--color-text-muted);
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

  .field input,
  .field textarea {
    width: 100%;
    background: var(--color-surface-raised);
    border: none;
    border-radius: var(--radius-md);
    color: var(--color-text);
    padding: 0.75rem 0.7rem;
    font-size: 1.05rem;
    font-family: inherit;
    resize: vertical;
  }

  .label-chip {
    flex-shrink: 0;
    background: var(--color-surface-raised);
    color: var(--color-text-muted);
    border: none;
    border-radius: 999px;
    padding: 0.5rem 0.9rem;
    font-size: 0.85rem;
    font-weight: 600;
  }

  .label-chip.active {
    background: var(--color-other);
    color: var(--color-bg);
  }

  .confirm-card,
  .form-card {
    margin-bottom: 0;
  }

  .confirm-card {
    background: var(--color-surface);
    border-radius: var(--radius-lg);
    padding: 1.1rem 1.25rem;
    display: flex;
    flex-direction: column;
    gap: 0.9rem;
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

  .done-btn {
    width: 100%;
    min-height: 3.25rem;
  }

  .nav-buttons {
    display: flex;
    flex-direction: column;
    gap: 0.6rem;
    margin-top: 1.1rem;
  }

  .primary-btn {
    background: var(--color-other);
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

  .log-btn {
    width: 100%;
    min-height: 3.75rem;
    margin-top: 1.1rem;
  }

  .hint {
    text-align: center;
    font-size: 0.85rem;
    margin: 0.5rem 0 0;
  }
</style>
