<script lang="ts">
  import { onMount } from 'svelte';
  import BackHeader from '../components/BackHeader.svelte';
  import { router } from '../router.svelte';
  import { getAllMuscles, groupMuscles, type MuscleGroup } from '../db/queries';
  import { CATEGORY_LABELS } from '../categories';
  import type { MuscleCategory } from '../db/schema';

  let { category }: { category: MuscleCategory } = $props();

  let groups = $state<MuscleGroup[]>([]);
  let loading = $state(true);

  onMount(async () => {
    const muscles = await getAllMuscles();
    const found = groupMuscles(muscles, category);

    // A category with only one group (e.g. Cardio) skips straight past this
    // screen — GroupHeads then applies the same rule for a single-muscle
    // group, so Cardio goes tile-tap straight to its exercise list.
    if (found.length === 1) {
      router.navigate(`/category/${category}/group/${found[0].group}`, { replace: true });
      return;
    }

    groups = found;
    loading = false;
  });
</script>

<main class="screen">
  <BackHeader title={CATEGORY_LABELS[category]} accent={`var(--color-${category})`} showHome />

  {#if loading}
    <p class="muted">Loading…</p>
  {:else if groups.length === 0}
    <p class="muted">No muscle groups in this category yet.</p>
  {:else}
    <ul class="row-list">
      {#each groups as g (g.group)}
        <li>
          <button class="row" onclick={() => router.navigate(`/category/${category}/group/${g.group}`)}>
            <span>{g.groupName}</span>
            {#if g.muscles.length > 1}
              <span class="muted">{g.muscles.length} heads</span>
            {/if}
          </button>
        </li>
      {/each}
    </ul>
  {/if}
</main>
