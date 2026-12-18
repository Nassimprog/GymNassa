<script lang="ts">
  import { CATEGORY_LABELS } from '../categories';
  import type { MuscleCategory } from '../db/schema';
  import type { StackedBar } from './types';

  let {
    bars,
    categories,
    height = 160,
  }: {
    bars: StackedBar[];
    categories: readonly MuscleCategory[];
    height?: number;
  } = $props();

  const width = 320;
  const padLeft = 26;
  const padRight = 8;
  const padTop = 10;
  const padBottom = 20;
  const plotW = width - padLeft - padRight;
  let plotH = $derived(height - padTop - padBottom);
  const gap = 2; // spec: 2px surface gap between stacked segments

  let maxTotal = $derived(Math.max(1, ...bars.map((b) => b.total)));
  let barW = $derived(bars.length ? plotW / bars.length : plotW);

  let selected = $state<number | null>(null);

  function segments(bar: StackedBar): { category: MuscleCategory; h: number }[] {
    return categories.map((c) => ({ category: c, h: (bar.byCategory[c] / maxTotal) * plotH })).filter((s) => s.h > 0);
  }

  function toggle(i: number): void {
    selected = selected === i ? null : i;
  }

  function onKeyActivate(e: KeyboardEvent, fn: () => void): void {
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      fn();
    }
  }
</script>

{#if bars.length === 0 || maxTotal <= 1}
  <p class="empty muted">Nothing logged yet.</p>
{:else}
  <svg viewBox="0 0 {width} {height}" role="img" aria-label="Weekly volume by category">
    <line x1={padLeft} y1={padTop + plotH} x2={width - padRight} y2={padTop + plotH} class="axis-line" />

    {#each bars as bar, i (bar.label)}
      {@const x = padLeft + i * barW}
      {@const segs = segments(bar)}
      <g
        onclick={() => toggle(i)}
        onkeydown={(e) => onKeyActivate(e, () => toggle(i))}
        role="button"
        tabindex="0"
        aria-label="{bar.label}: {bar.total} total"
      >
        <rect x={x + 1} y={padTop} width={Math.max(barW - 2, 1)} height={plotH} fill="transparent" />
        {#each segs as seg, si (seg.category)}
          {@const yBelow = padTop + plotH - segs.slice(0, si + 1).reduce((s, x2) => s + x2.h, 0)}
          {@const isTop = si === segs.length - 1}
          <rect
            x={x + 1}
            y={yBelow + (si > 0 ? gap / 2 : 0)}
            width={Math.max(barW - 2, 1)}
            height={Math.max(seg.h - (si > 0 ? gap / 2 : 0), 0)}
            rx={isTop ? 3 : 0}
            fill={`var(--color-${seg.category})`}
            opacity={selected == null || selected === i ? 1 : 0.35}
          />
        {/each}
      </g>
    {/each}

    {#if selected != null}
      {@const bar = bars[selected]}
      {@const tx = Math.min(Math.max(padLeft + selected * barW + barW / 2, 40), width - 40)}
      <g transform="translate({tx}, {padTop + 8})">
        <rect x="-38" y="-10" width="76" height={14 + categories.filter((c) => bar.byCategory[c] > 0).length * 10} rx="4" class="tooltip-bg" />
        <text text-anchor="middle" y="2" class="tooltip-text">{bar.label}</text>
        {#each categories.filter((c) => bar.byCategory[c] > 0) as c, ci (c)}
          <text text-anchor="middle" y={14 + ci * 10} class="tooltip-subtext" fill={`var(--color-${c})`}>
            {CATEGORY_LABELS[c]}: {bar.byCategory[c]}
          </text>
        {/each}
      </g>
    {/if}
  </svg>

  <div class="x-labels muted">
    <span>{bars[0].label}</span>
    <span>{bars[bars.length - 1].label}</span>
  </div>

  <ul class="legend">
    {#each categories as c (c)}
      <li>
        <span class="swatch" style:background={`var(--color-${c})`}></span>
        {CATEGORY_LABELS[c]}
      </li>
    {/each}
  </ul>
{/if}

<style>
  svg {
    width: 100%;
    height: auto;
    display: block;
  }

  .empty {
    padding: 1.5rem 0;
    text-align: center;
  }

  .axis-line {
    stroke: var(--color-text-muted);
    stroke-opacity: 0.25;
    stroke-width: 1;
  }

  .tooltip-bg {
    fill: var(--color-surface-raised);
  }

  .tooltip-text {
    fill: var(--color-text);
    font-size: 9px;
    font-weight: 700;
  }

  .tooltip-subtext {
    font-size: 8px;
  }

  .x-labels {
    display: flex;
    justify-content: space-between;
    font-size: 0.75rem;
    margin-top: 0.25rem;
  }

  .legend {
    list-style: none;
    display: flex;
    flex-wrap: wrap;
    gap: 0.6rem;
    padding: 0;
    margin: 0.75rem 0 0;
    font-size: 0.8rem;
    color: var(--color-text-muted);
  }

  .legend li {
    display: flex;
    align-items: center;
    gap: 0.3rem;
  }

  .swatch {
    width: 0.6rem;
    height: 0.6rem;
    border-radius: 2px;
    display: inline-block;
  }
</style>
