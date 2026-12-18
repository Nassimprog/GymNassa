<script lang="ts">
  // Body diagram backed by the body-muscles npm package (Apache-2.0 — see
  // Credits) instead of hand-drawn SVG. Its own BodyChart class owns the
  // actual SVG rendering; this component just feeds it a bodyState built
  // from primary/secondary muscle IDs and drives the front/back toggle.
  import { onDestroy } from 'svelte';
  import { BodyChart, ViewSide, MUSCLE_MAP, type BodyState } from 'body-muscles';

  let {
    primaryIds,
    secondaryIds,
  }: {
    primaryIds: ReadonlySet<string>;
    secondaryIds: ReadonlySet<string>;
  } = $props();

  // Which view (FRONT/BACK) each library muscle belongs to, read from the
  // library's own data — so the "default to whichever view the primary
  // muscles are on" rule always matches what BodyChart will actually
  // render, rather than a guess that could drift from the library's own
  // layout.
  const VIEW_BY_ID = new Map(MUSCLE_MAP.map((m) => [m.id, m.view]));

  const prefersReducedMotion =
    typeof window !== 'undefined' && window.matchMedia('(prefers-reduced-motion: reduce)').matches;

  let allHighlighted = $derived(new Set<string>([...primaryIds, ...secondaryIds]));
  let hasHighlight = $derived(allHighlighted.size > 0);

  // Primary muscles set last so a muscle in both sets (shouldn't happen,
  // but harmless if it does) always ends up primary, not secondary.
  let bodyState = $derived.by((): BodyState => {
    const state: BodyState = {};
    for (const id of secondaryIds) state[id] = { intensity: 3, selected: false };
    for (const id of primaryIds) state[id] = { intensity: 8, selected: true };
    return state;
  });

  let view = $state<ViewSide>(ViewSide.FRONT);
  // Picked once, the first time this exercise's muscles are known — a
  // manual toggle afterwards should stick, not get overridden by a
  // bodyState re-render.
  let viewChosen = false;

  let hostEl = $state<HTMLDivElement | null>(null);
  let chart: BodyChart | null = null;

  $effect(() => {
    if (!hostEl || !hasHighlight) return;
    if (!viewChosen) {
      viewChosen = true;
      // Default to whichever view the *primary* muscles are on, not all
      // highlighted muscles — a primary muscle should never be hidden
      // behind the toggle just because a secondary muscle happens to sit
      // on the other side (e.g. a barbell row: lats primary/back, but
      // biceps secondary/front — this should still open on the back).
      const primaryList = [...primaryIds];
      view = primaryList.length > 0 && primaryList.every((id) => VIEW_BY_ID.get(id) === ViewSide.BACK)
        ? ViewSide.BACK
        : ViewSide.FRONT;
    }
    if (!chart) {
      chart = new BodyChart(hostEl, { view, bodyState, enableTransitions: !prefersReducedMotion });
    } else {
      chart.update({ bodyState });
    }
  });

  onDestroy(() => chart?.destroy());

  function toggleView(): void {
    view = view === ViewSide.FRONT ? ViewSide.BACK : ViewSide.FRONT;
    chart?.update({ view });
  }
</script>

{#if hasHighlight}
  <div class="muscle-diagram">
    <button type="button" class="view-toggle" onclick={toggleView}>
      <span aria-hidden="true">⇄</span> {view === ViewSide.FRONT ? 'Front' : 'Back'}
    </button>
    <div class="body-chart-host" bind:this={hostEl}></div>
  </div>
{/if}

<style>
  .muscle-diagram {
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: 0.5rem;
  }

  .view-toggle {
    background: var(--color-surface-raised);
    color: var(--color-text-muted);
    border: none;
    border-radius: 999px;
    min-height: 2.5rem;
    padding: 0 1rem;
    font-weight: 700;
    font-size: 0.85rem;
  }

  .body-chart-host {
    width: 100%;
    display: flex;
    justify-content: center;
  }

  /* BodyChart renders its own SVG with inline sizing (width:100%,
     max-width:400px, max-height:70vh) sized for a full page, not a card —
     unconstrained that's tall enough to dominate the screen (the library's
     viewBox is a tall portrait figure). Height-drive the size instead so
     it settles into a sensible card footprint, width capped so it never
     overflows. transition/filter are left alone so BodyChart's own hover/
     select glow still works; only sizing is overridden. */
  .body-chart-host :global(.body-chart-container) {
    width: 100% !important;
    height: auto !important;
    padding: 0 !important;
  }

  .body-chart-host :global(.body-chart-svg) {
    width: auto !important;
    height: min(280px, 42vh) !important;
    max-width: 100% !important;
    max-height: none !important;
  }
</style>
