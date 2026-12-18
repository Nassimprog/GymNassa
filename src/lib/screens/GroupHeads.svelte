<script lang="ts">
  import { onMount } from 'svelte';
  import BackHeader from '../components/BackHeader.svelte';
  import { router } from '../router.svelte';
  import { getAllMuscles, groupMuscles, slugOf } from '../db/queries';
  import type { MuscleCategory, MuscleDoc } from '../db/schema';

  let { category, group }: { category: MuscleCategory; group: string } = $props();

  let heads = $state<MuscleDoc[]>([]);
  let groupName = $state('');
  let loading = $state(true);

  onMount(async () => {
    const muscles = await getAllMuscles();
    const g = groupMuscles(muscles, category).find((x) => x.group === group);

    if (!g) {
      router.navigate(`/category/${category}`, { replace: true });
      return;
    }

    // Single-head groups skip straight to the exercise list — no point
    // showing a list of one (spec 5.2: "expandable to heads", plural).
    if (g.muscles.length === 1) {
      router.navigate(`/category/${category}/group/${group}/muscle/${slugOf(g.muscles[0]._id)}`, {
        replace: true,
      });
      return;
    }

    heads = g.muscles;
    groupName = g.groupName;
    loading = false;
  });
</script>

<main class="screen">
  <BackHeader title={groupName || '…'} accent={`var(--color-${category})`} showHome />

  {#if loading}
    <p class="muted">Loading…</p>
  {:else}
    <ul class="row-list">
      <li>
        <button
          class="row row-strong"
          onclick={() => router.navigate(`/category/${category}/group/${group}/all`)}
        >
          All {groupName}
        </button>
      </li>
      {#each heads as h (h._id)}
        <li>
          <button
            class="row"
            onclick={() => router.navigate(`/category/${category}/group/${group}/muscle/${slugOf(h._id)}`)}
          >
            {h.name}
          </button>
        </li>
      {/each}
    </ul>
  {/if}
</main>
