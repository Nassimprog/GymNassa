<script lang="ts">
  // Horizontal stacked bar for one day's protein/carbs/fat split (spec
  // 4.8) — plain flex/CSS rather than SVG since it's a single row; a 2px
  // surface gap between segments (the container's own background shows
  // through), 4px rounded segment ends.
  import type { MacroSplit } from '../nutrition';

  let { split }: { split: MacroSplit } = $props();

  let hasData = $derived(split.protein.grams + split.carbs.grams + split.fat.grams > 0);
</script>

{#if !hasData}
  <p class="empty muted">No macros logged for this day.</p>
{:else}
  <div class="macro-bar">
    {#if split.protein.pct > 0}
      <div class="segment" style:flex={split.protein.pct} style:background="var(--color-push)"></div>
    {/if}
    {#if split.carbs.pct > 0}
      <div class="segment" style:flex={split.carbs.pct} style:background="var(--color-cardio)"></div>
    {/if}
    {#if split.fat.pct > 0}
      <div class="segment" style:flex={split.fat.pct} style:background="var(--color-other)"></div>
    {/if}
  </div>
  <ul class="macro-legend">
    <li><span class="swatch" style:background="var(--color-push)"></span> Protein {split.protein.grams}g ({split.protein.pct}%)</li>
    <li><span class="swatch" style:background="var(--color-cardio)"></span> Carbs {split.carbs.grams}g ({split.carbs.pct}%)</li>
    <li><span class="swatch" style:background="var(--color-other)"></span> Fat {split.fat.grams}g ({split.fat.pct}%)</li>
  </ul>
{/if}

<style>
  .empty {
    padding: 1rem 0;
    text-align: center;
  }

  .macro-bar {
    display: flex;
    gap: 2px;
    height: 1.1rem;
    border-radius: 4px;
    overflow: hidden;
    background: var(--color-surface-raised);
  }

  .segment {
    border-radius: 4px;
  }

  .macro-legend {
    list-style: none;
    padding: 0;
    margin: 0.75rem 0 0;
    display: flex;
    flex-direction: column;
    gap: 0.35rem;
    font-size: 0.85rem;
    color: var(--color-text-muted);
  }

  .macro-legend li {
    display: flex;
    align-items: center;
    gap: 0.45rem;
  }

  .swatch {
    width: 0.65rem;
    height: 0.65rem;
    border-radius: 2px;
    flex-shrink: 0;
  }
</style>
