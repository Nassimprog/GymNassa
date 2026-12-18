<script lang="ts">
  import { onMount } from 'svelte';
  import BackHeader from '../components/BackHeader.svelte';
  import { router } from '../router.svelte';
  import {
    getAllMuscles,
    getAllExercises,
    groupMuscles,
    exercisesForMuscleIds,
    createExercise,
    slugOf,
  } from '../db/queries';
  import { formatWeight } from '../format';
  import { CARDIO_MACHINE_SHORTCUTS } from '../cardio';
  import { CATEGORY_LABELS, CATEGORY_LIST } from '../categories';
  import { REP_RANGE_BY_GOAL, type Equipment, type ExerciseDoc, type MuscleCategory, type MuscleDoc } from '../db/schema';

  let { category, group, muscleSlug }: { category: MuscleCategory; group: string; muscleSlug?: string } =
    $props();

  const EQUIPMENT_OPTIONS: Equipment[] = [
    'barbell',
    'dumbbell',
    'machine',
    'cable',
    'bodyweight',
    'kettlebell',
    'other',
  ];

  let exercises = $state<ExerciseDoc[]>([]);
  let allMuscles = $state<MuscleDoc[]>([]);
  let title = $state('');
  // The muscle this list is scoped to (if any) — used only as a sensible
  // default primary-muscle pick when opening "+ Add exercise", not as a
  // hard requirement any more (spec 7 follow-up: muscle selection is a
  // full, optional picker now, not an implicit single choice from context).
  let contextMuscleId = $state('');
  let loading = $state(true);

  let showAddForm = $state(false);
  let newName = $state('');
  let newEquipment = $state<Equipment>('barbell');
  let creating = $state(false);

  // Grouped-by-category muscle picker for "+ Add exercise" (spec 7 follow-up).
  let musclePickerOpen = $state(false);
  let selectedPrimary = $state<Set<string>>(new Set());
  let selectedSecondary = $state<Set<string>>(new Set());

  let pickerCategories = $derived.by(() =>
    CATEGORY_LIST.map((cat) => ({
      category: cat,
      label: CATEGORY_LABELS[cat],
      groups: groupMuscles(allMuscles, cat),
    })).filter((c) => c.groups.length > 0),
  );

  /** A muscle can be primary, secondary, or neither — never both at once. */
  function toggleMuscleRole(muscleId: string, role: 'primary' | 'secondary'): void {
    const primary = new Set(selectedPrimary);
    const secondary = new Set(selectedSecondary);
    if (role === 'primary') {
      if (primary.has(muscleId)) primary.delete(muscleId);
      else {
        primary.add(muscleId);
        secondary.delete(muscleId);
      }
    } else {
      if (secondary.has(muscleId)) secondary.delete(muscleId);
      else {
        secondary.add(muscleId);
        primary.delete(muscleId);
      }
    }
    selectedPrimary = primary;
    selectedSecondary = secondary;
  }

  function openAddForm(): void {
    // Pre-check the contextual muscle as a starting point (what the old
    // implicit-primary behaviour did) — still fully editable from here.
    selectedPrimary = new Set(contextMuscleId ? [contextMuscleId] : []);
    selectedSecondary = new Set();
    musclePickerOpen = false;
    showAddForm = true;
  }

  onMount(async () => {
    const [muscles, allExercises] = await Promise.all([getAllMuscles(), getAllExercises()]);
    allMuscles = muscles;
    const g = groupMuscles(muscles, category).find((x) => x.group === group);

    if (!g) {
      router.navigate(`/category/${category}`, { replace: true });
      return;
    }

    let muscleIds: Set<string>;
    if (muscleSlug) {
      const m = g.muscles.find((mm) => slugOf(mm._id) === muscleSlug);
      muscleIds = new Set(m ? [m._id] : []);
      title = m?.name ?? g.groupName;
      contextMuscleId = m?._id ?? g.muscles[0]._id;
    } else {
      muscleIds = new Set(g.muscles.map((mm) => mm._id));
      title = g.groupName;
      contextMuscleId = g.muscles[0]._id;
    }

    exercises = exercisesForMuscleIds(allExercises, muscleIds, category);
    loading = false;
  });

  async function handleCreate(): Promise<void> {
    const name = newName.trim();
    if (!name) return;
    creating = true;
    try {
      const created = await createExercise({
        name,
        primaryMuscleIds: [...selectedPrimary],
        secondaryMuscleIds: [...selectedSecondary],
        category,
        equipment: newEquipment,
        repRange: REP_RANGE_BY_GOAL.hypertrophy,
      });
      exercises = [...exercises, created].sort((a, b) => a.name.localeCompare(b.name));
      newName = '';
      showAddForm = false;
    } finally {
      creating = false;
    }
  }
</script>

<main class="screen">
  <BackHeader title={title || '…'} accent={`var(--color-${category})`} showHome />

  {#if loading}
    <p class="muted">Loading…</p>
  {:else}
    {#if category === 'cardio'}
      <ul class="row-list">
        {#each CARDIO_MACHINE_SHORTCUTS as m (m.modality)}
          <li>
            <button class="row row-strong" onclick={() => router.navigate(`/cardio/${m.modality}`)}>
              {m.label}
            </button>
          </li>
        {/each}
      </ul>
    {/if}

    {#if exercises.length === 0}
      <p class="muted">No exercises here yet — use "+ Add exercise" below to create one.</p>
    {:else}
      <ul class="row-list">
        {#each exercises as ex (ex._id)}
          <li>
            <button class="row exercise-row" onclick={() => router.navigate(`/exercise/${slugOf(ex._id)}`)}>
              <span class="exercise-name">{ex.name}</span>
              <span class="exercise-meta">
                <span class="tag">{ex.equipment}</span>
                {#if ex.pb.reps > 0}
                  <span class="pb-badge">PB {formatWeight(ex.pb.weightKg)}kg×{ex.pb.reps}</span>
                {/if}
              </span>
            </button>
          </li>
        {/each}
      </ul>
    {/if}

    <section class="add-exercise">
      {#if !showAddForm}
        <button class="add-toggle" onclick={openAddForm}>+ Add exercise</button>
      {:else}
        <div class="add-form">
          <label class="field">
            <span class="field-label">Name</span>
            <input type="text" maxlength="60" bind:value={newName} placeholder="Exercise name" />
          </label>
          <label class="field">
            <span class="field-label">Equipment</span>
            <select bind:value={newEquipment}>
              {#each EQUIPMENT_OPTIONS as eq (eq)}
                <option value={eq}>{eq}</option>
              {/each}
            </select>
          </label>

          <div class="muscle-picker">
            <button
              type="button"
              class="muscle-picker-toggle"
              onclick={() => (musclePickerOpen = !musclePickerOpen)}
              aria-expanded={musclePickerOpen}
            >
              <span>
                Muscles worked
                <span class="muted">({selectedPrimary.size + selectedSecondary.size} selected, optional)</span>
              </span>
              <span class="toggle-chevron" class:open={musclePickerOpen}>▾</span>
            </button>

            {#if musclePickerOpen}
              <div class="muscle-picker-body">
                {#each pickerCategories as pc (pc.category)}
                  <div class="picker-category">
                    <p class="picker-category-label">{pc.label}</p>
                    {#each pc.groups as g (g.group)}
                      <ul class="picker-muscle-list">
                        {#each g.muscles as m (m._id)}
                          <li class="picker-muscle-row">
                            <span class="picker-muscle-name">{m.name}</span>
                            <span class="picker-role-buttons">
                              <button
                                type="button"
                                class="role-btn role-primary"
                                class:active={selectedPrimary.has(m._id)}
                                onclick={() => toggleMuscleRole(m._id, 'primary')}
                              >
                                Primary
                              </button>
                              <button
                                type="button"
                                class="role-btn role-secondary"
                                class:active={selectedSecondary.has(m._id)}
                                onclick={() => toggleMuscleRole(m._id, 'secondary')}
                              >
                                Secondary
                              </button>
                            </span>
                          </li>
                        {/each}
                      </ul>
                    {/each}
                  </div>
                {/each}
              </div>
            {/if}
          </div>

          <div class="add-actions">
            <button class="cancel-btn" onclick={() => (showAddForm = false)}>Cancel</button>
            <button class="save-btn" onclick={handleCreate} disabled={creating || !newName.trim()}>
              Save exercise
            </button>
          </div>
        </div>
      {/if}
    </section>
  {/if}
</main>

<style>
  .exercise-row {
    flex-direction: column;
    align-items: stretch;
    gap: 0.4rem;
  }

  .exercise-name {
    font-weight: 600;
  }

  .exercise-meta {
    display: flex;
    align-items: center;
    gap: 0.5rem;
    flex-wrap: wrap;
  }

  .tag {
    background: var(--color-surface-raised);
    color: var(--color-text-muted);
    border-radius: 999px;
    padding: 0.15rem 0.6rem;
    font-size: 0.8rem;
    text-transform: capitalize;
  }

  .pb-badge {
    background: var(--color-surface-raised);
    color: var(--color-legs);
    border-radius: 999px;
    padding: 0.15rem 0.6rem;
    font-size: 0.8rem;
    font-variant-numeric: tabular-nums;
  }

  .add-exercise {
    margin-top: 1.25rem;
  }

  .add-toggle {
    width: 100%;
    background: none;
    border: 1px dashed var(--color-text-muted);
    border-radius: var(--radius-md);
    color: var(--color-text-muted);
    padding: 0.9rem;
    font-weight: 600;
  }

  .add-form {
    background: var(--color-surface);
    border-radius: var(--radius-lg);
    padding: 1rem 1.1rem;
    display: flex;
    flex-direction: column;
    gap: 0.75rem;
  }

  .field {
    display: flex;
    flex-direction: column;
    gap: 0.3rem;
  }

  .field-label {
    color: var(--color-text-muted);
    font-size: 0.8rem;
  }

  .field input,
  .field select {
    width: 100%;
    background: var(--color-surface-raised);
    border: none;
    border-radius: var(--radius-md);
    color: var(--color-text);
    padding: 0.7rem;
    font-size: 1rem;
    text-transform: capitalize;
  }

  .muscle-picker {
    background: var(--color-surface-raised);
    border-radius: var(--radius-md);
    overflow: hidden;
  }

  .muscle-picker-toggle {
    width: 100%;
    background: none;
    border: none;
    color: var(--color-text);
    padding: 0.75rem 0.85rem;
    min-height: 2.75rem;
    display: flex;
    align-items: center;
    justify-content: space-between;
    font-weight: 600;
    font-size: 0.9rem;
    text-align: left;
  }

  .toggle-chevron {
    color: var(--color-text-muted);
    transition: transform 150ms ease;
    flex-shrink: 0;
    margin-left: 0.5rem;
  }

  .toggle-chevron.open {
    transform: rotate(180deg);
  }

  .muscle-picker-body {
    display: flex;
    flex-direction: column;
    gap: 0.85rem;
    padding: 0 0.85rem 0.85rem;
    max-height: 340px;
    overflow-y: auto;
  }

  .picker-category-label {
    margin: 0 0 0.4rem;
    font-size: 0.78rem;
    font-weight: 700;
    text-transform: uppercase;
    letter-spacing: 0.04em;
    color: var(--color-text-muted);
  }

  .picker-muscle-list {
    list-style: none;
    margin: 0 0 0.5rem;
    padding: 0;
    display: flex;
    flex-direction: column;
    gap: 0.4rem;
  }

  .picker-muscle-row {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 0.5rem;
  }

  .picker-muscle-name {
    font-size: 0.88rem;
    flex: 1;
    min-width: 0;
  }

  .picker-role-buttons {
    display: flex;
    gap: 0.35rem;
    flex-shrink: 0;
  }

  .role-btn {
    background: var(--color-surface);
    color: var(--color-text-muted);
    border: none;
    border-radius: 999px;
    padding: 0.35rem 0.6rem;
    font-size: 0.72rem;
    font-weight: 700;
    min-height: 2rem;
  }

  /* Matches the diagram's own intensity colours (ExerciseDetail's legend) so a "Primary"/"Secondary" pick here maps visually to what the diagram will show. */
  .role-btn.role-primary.active {
    background: #dc2626;
    color: #fff;
  }

  .role-btn.role-secondary.active {
    background: #eab308;
    color: #1a1500;
  }

  .add-actions {
    display: flex;
    gap: 0.6rem;
  }

  .add-actions button {
    flex: 1;
    border: none;
    border-radius: var(--radius-md);
    padding: 0.75rem;
    font-weight: 700;
  }

  .cancel-btn {
    background: var(--color-surface-raised);
    color: var(--color-text);
  }

  .save-btn {
    background: var(--color-text);
    color: var(--color-bg);
  }

  .save-btn:disabled {
    opacity: 0.5;
  }
</style>
