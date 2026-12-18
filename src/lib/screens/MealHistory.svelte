<script lang="ts">
  import BackHeader from '../components/BackHeader.svelte';
  import ConfirmDialog from '../components/ConfirmDialog.svelte';
  import { getAllMeals, getSavedMeals, updateMeals, updateSavedMeal, deleteMeal, slugOf } from '../db/queries';
  import { dbChanges } from '../db/liveQuery.svelte';
  import { mealInstancesOf } from '../nutrition';
  import { formatDateHeading, formatMealSummary } from '../format';
  import { BOUNDS, clamp } from '../validate';
  import type { MacroFields, MealDoc, SavedMealDoc } from '../db/schema';

  const PAGE_SIZE = 50;
  const FIELDS: { key: keyof MacroFields; label: string; bounds: { min: number; max: number } }[] = [
    { key: 'calories', label: 'Calories (kcal)', bounds: BOUNDS.calories },
    { key: 'protein', label: 'Protein (g)', bounds: BOUNDS.proteinG },
    { key: 'carbs', label: 'Carbs (g)', bounds: BOUNDS.carbsG },
    { key: 'sugar', label: 'Sugar (g)', bounds: BOUNDS.sugarG },
    { key: 'fat', label: 'Fat (g)', bounds: BOUNDS.fatG },
    { key: 'saturatedFat', label: 'Saturated fat (g)', bounds: BOUNDS.fatG },
    { key: 'sodium', label: 'Salt / sodium (mg)', bounds: BOUNDS.sodiumMg },
    { key: 'fibre', label: 'Fibre (g)', bounds: BOUNDS.fibreG },
  ];

  let loading = $state(true);
  let meals = $state<MealDoc[]>([]);
  let favourites = $state<SavedMealDoc[]>([]);
  let query = $state('');
  let shown = $state(PAGE_SIZE);

  let openId = $state<string | null>(null);
  // Only the fields actually changed. "Update all" writes just these, so
  // other entries keep whatever else differs between them.
  let edits = $state<Partial<MacroFields>>({});
  // Date/time belong to one entry, so "update all" never copies them to others.
  let when = $state<{ date?: string; time?: string }>({});

  let confirming = $state<'update-all' | 'delete' | null>(null);
  let busy = $state(false);
  let error = $state('');
  let notice = $state('');

  async function refresh(): Promise<void> {
    [meals, favourites] = await Promise.all([getAllMeals(), getSavedMeals()]);
    loading = false;
  }

  // Also re-reads when sync brings in changes from another device.
  $effect(() => {
    void dbChanges.version;
    void refresh();
  });

  const titleOf = (m: MealDoc): string => m.name.trim() || m.label;

  let filtered = $derived(
    query.trim() ? meals.filter((m) => titleOf(m).toLowerCase().includes(query.trim().toLowerCase())) : meals,
  );

  let days = $derived.by(() => {
    const grouped: { date: string; meals: MealDoc[] }[] = [];
    for (const meal of filtered.slice(0, shown)) {
      const last = grouped[grouped.length - 1];
      if (last?.date === meal.date) last.meals.push(meal);
      else grouped.push({ date: meal.date, meals: [meal] });
    }
    return grouped;
  });

  let openMeal = $derived(meals.find((m) => m._id === openId) ?? null);
  let instances = $derived(openMeal ? mealInstancesOf(meals, openMeal) : []);
  let matchingFavourites = $derived(openMeal ? mealInstancesOf(favourites, openMeal) : []);
  let hasMacroEdits = $derived(Object.keys(edits).length > 0);
  let hasEdits = $derived(hasMacroEdits || Object.keys(when).length > 0);
  let entryCount = $derived(`${instances.length} ${instances.length === 1 ? 'entry' : 'entries'}`);
  let allTarget = $derived(matchingFavourites.length > 0 ? `${entryCount} + favourite` : entryCount);
  let changes = $derived(FIELDS.filter((f) => f.key in edits).map((f) => `${f.label}: ${edits[f.key] ?? 'blank'}`));

  function toggle(id: string): void {
    openId = openId === id ? null : id;
    edits = {};
    when = {};
    error = '';
    notice = '';
  }

  function setWhen(meal: MealDoc, key: 'date' | 'time', input: HTMLInputElement): void {
    const next = { ...when };
    // Both are required, so clearing one just restores the saved value.
    if (!input.value || input.value === meal[key]) delete next[key];
    else next[key] = input.value;
    when = next;
    input.value = next[key] ?? meal[key];
    notice = '';
  }

  function setField(meal: MealDoc, key: keyof MacroFields, input: HTMLInputElement, bounds: { min: number; max: number }): void {
    const value = input.value.trim() === '' ? null : clamp(Number(input.value), bounds.min, bounds.max);
    const next: Partial<Record<keyof MacroFields, number | null>> = { ...edits };
    // Calories are required, so clearing them just restores the saved value.
    if (value === meal[key] || (key === 'calories' && value == null)) delete next[key];
    else next[key] = value;
    edits = next as Partial<MacroFields>;
    input.value = String((key in next ? next[key] : meal[key]) ?? '');
    notice = '';
  }

  async function save(all: boolean): Promise<void> {
    if (!openId) return;
    busy = true;
    error = '';
    const done = all ? `Updated ${allTarget}.` : 'Saved.';
    try {
      const macros = $state.snapshot(edits);
      const moved = $state.snapshot(when);
      if (all) {
        const favouriteSlugs = matchingFavourites.map((f) => slugOf(f._id));
        await updateMeals(instances.map((m) => m._id), macros);
        for (const slug of favouriteSlugs) await updateSavedMeal(slug, macros);
        if (Object.keys(moved).length > 0) await updateMeals([openId], moved);
      } else {
        await updateMeals([openId], { ...macros, ...moved });
      }
      await refresh();
      edits = {};
      when = {};
      notice = done;
    } catch (err) {
      error = err instanceof Error ? err.message : 'Could not save.';
    } finally {
      busy = false;
      confirming = null;
    }
  }

  async function remove(): Promise<void> {
    if (!openId) return;
    busy = true;
    error = '';
    try {
      await deleteMeal(openId);
      openId = null;
      edits = {};
      when = {};
      await refresh();
    } catch (err) {
      error = err instanceof Error ? err.message : 'Could not delete.';
    } finally {
      busy = false;
      confirming = null;
    }
  }
</script>

<main class="screen">
  <BackHeader title="Logged meals" accent="var(--color-other)" />

  {#if loading}
    <p class="muted">Loading…</p>
  {:else if meals.length === 0}
    <p class="muted">Nothing logged yet.</p>
  {:else}
    <input class="search" type="search" placeholder="Search meals…" bind:value={query} oninput={() => (shown = PAGE_SIZE)} />
    {#if filtered.length === 0}
      <p class="muted">No matches for "{query}".</p>
    {/if}

    {#each days as day (day.date)}
      <h2>{formatDateHeading(day.date)}</h2>
      <ul>
        {#each day.meals as meal (meal._id)}
          <li class="meal">
            <button class="meal-row" onclick={() => toggle(meal._id)} aria-expanded={openId === meal._id}>
              <span class="meal-name">{titleOf(meal)}</span>
              <span class="muted tabular">{meal.time}</span>
            </button>

            {#if openId === meal._id}
              <div class="details">
                <p class="muted">{meal.label} · {formatMealSummary(meal)}</p>
                <div class="fields">
                  <label>
                    <span class="muted">Date</span>
                    <input type="date" value={when.date ?? meal.date} onchange={(e) => setWhen(meal, 'date', e.currentTarget)} />
                  </label>
                  <label>
                    <span class="muted">Time</span>
                    <input type="time" value={when.time ?? meal.time} onchange={(e) => setWhen(meal, 'time', e.currentTarget)} />
                  </label>
                  {#each FIELDS as f (f.key)}
                    <label>
                      <span class="muted">{f.label}</span>
                      <input
                        type="number"
                        inputmode="numeric"
                        min={f.bounds.min}
                        max={f.bounds.max}
                        placeholder="–"
                        value={(f.key in edits ? edits[f.key] : meal[f.key]) ?? ''}
                        onchange={(e) => setField(meal, f.key, e.currentTarget, f.bounds)}
                      />
                    </label>
                  {/each}
                </div>

                <button class="action primary" onclick={() => save(false)} disabled={busy || !hasEdits}>Update this entry</button>
                {#if instances.length > 1 || matchingFavourites.length > 0}
                  <button class="action" onclick={() => (confirming = 'update-all')} disabled={busy || !hasMacroEdits}>
                    Update all ({allTarget})
                  </button>
                {/if}
                <button class="action danger" onclick={() => (confirming = 'delete')} disabled={busy}>Delete entry</button>

                {#if notice}<p class="muted" role="status">{notice}</p>{/if}
                {#if error}<p class="error" role="alert">{error}</p>{/if}
              </div>
            {/if}
          </li>
        {/each}
      </ul>
    {/each}

    {#if filtered.length > shown}
      <button class="action more" onclick={() => (shown += PAGE_SIZE)}>Show older meals</button>
    {/if}
  {/if}

  <ConfirmDialog
    open={confirming === 'update-all' && openMeal != null}
    title={openMeal ? `Update all "${titleOf(openMeal)}"?` : ''}
    message={`This changes ${allTarget} of this food, including past days. ${changes.join(', ')}.${Object.keys(when).length > 0 ? ' The new date/time applies to this entry only.' : ''}`}
    confirmLabel="Update all"
    {busy}
    onConfirm={() => save(true)}
    onCancel={() => (confirming = null)}
  />

  <ConfirmDialog
    open={confirming === 'delete' && openMeal != null}
    title={openMeal ? `Delete "${titleOf(openMeal)}"?` : ''}
    message={openMeal ? `Removes only the entry from ${openMeal.date} at ${openMeal.time}. Other entries stay.` : ''}
    {busy}
    onConfirm={remove}
    onCancel={() => (confirming = null)}
  />
</main>

<style>
  .search,
  .fields input {
    width: 100%;
    background: var(--color-surface-raised);
    border: none;
    border-radius: var(--radius-md);
    color: var(--color-text);
    padding: 0.65rem 0.7rem;
    font-size: 1rem;
  }

  h2 {
    font-size: 1rem;
    margin: 1.1rem 0 0.5rem;
  }

  ul {
    list-style: none;
    margin: 0;
    padding: 0;
    display: flex;
    flex-direction: column;
    gap: 0.4rem;
  }

  .meal {
    background: var(--color-surface);
    border-radius: var(--radius-md);
  }

  .meal-row {
    width: 100%;
    min-height: 3rem;
    text-align: left;
    background: none;
    border: none;
    padding: 0.6rem 0.85rem;
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 0.6rem;
  }

  .meal-name {
    font-weight: 700;
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .details {
    padding: 0 0.85rem 0.85rem;
    display: flex;
    flex-direction: column;
    gap: 0.6rem;
  }

  .details p {
    margin: 0;
    font-size: 0.85rem;
  }

  .fields {
    display: grid;
    grid-template-columns: 1fr 1fr;
    gap: 0.6rem;
  }

  .fields label {
    display: flex;
    flex-direction: column;
    justify-content: flex-end;
    gap: 0.3rem;
    font-size: 0.85rem;
    min-width: 0;
  }

  .action {
    width: 100%;
    min-height: 2.75rem;
    background: var(--color-surface-raised);
    border: none;
    border-radius: var(--radius-md);
    font-weight: 700;
  }

  .more {
    margin-top: 1rem;
  }

  .action:disabled {
    opacity: 0.5;
  }

  .primary {
    background: var(--color-other);
    color: var(--color-bg);
  }

  .danger {
    color: var(--color-push);
  }
</style>
