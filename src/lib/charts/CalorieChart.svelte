<script lang="ts">
  // Daily calories (bars) + a rolling average (line) + an optional
  // TDEE/target reference line (spec 4.8) — hand-rolled SVG like the other
  // two chart components, no library. One axis only: the rolling average
  // and the reference line are both still "calories", not a second scale.
  import type { LinePoint } from './types';

  let {
    points,
    avgPoints,
    targetValue = null,
    targetLabel = '',
    height = 180,
    selectedX = $bindable(null),
  }: {
    points: LinePoint[];
    avgPoints: LinePoint[];
    targetValue?: number | null;
    targetLabel?: string;
    height?: number;
    /** The tapped day's `x`, or null when none is selected. */
    selectedX?: number | null;
  } = $props();

  const width = 320;
  const padLeft = 8;
  // A column of its own for the target label, so bars and the line can't cover it.
  const padRight = 40;
  const padTop = 16;
  const padBottom = 22;
  const plotW = width - padLeft - padRight;
  let plotH = $derived(height - padTop - padBottom);

  let selected = $derived.by(() => {
    const i = points.findIndex((p) => p.x === selectedX);
    return i === -1 ? null : i;
  });

  let yMax = $derived.by(() => {
    const vals = [0, ...points.map((p) => p.y), ...avgPoints.map((p) => p.y)];
    if (targetValue != null) vals.push(targetValue);
    return Math.max(...vals) || 1;
  });
  // Headroom so the tallest bar/target line never sits flush on the edge.
  let yHi = $derived(yMax * 1.12);

  /** Centre of the bar for day `x`. */
  function scaleX(x: number): number {
    return padLeft + (points.findIndex((p) => p.x === x) + 0.5) * barW;
  }
  function scaleY(y: number): number {
    return padTop + plotH - (y / yHi) * plotH;
  }

  let barW = $derived(points.length ? plotW / points.length : plotW);
  // One piece of the average line per pair of neighbouring points. A piece that
  // jumps over left-out days is drawn in red.
  let avgSegments = $derived(
    avgPoints.slice(1).map((to, i) => ({ from: avgPoints[i], to, skips: to.x - avgPoints[i].x > 1 })),
  );
  let [targetName, targetNumber] = $derived(targetLabel.split(' '));
  let targetY = $derived(targetValue != null ? scaleY(targetValue) : null);

  function toggle(i: number): void {
    selectedX = selected === i ? null : points[i].x;
  }

  function onKeyActivate(e: KeyboardEvent, fn: () => void): void {
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      fn();
    }
  }
</script>

{#if points.length === 0}
  <p class="empty muted">Nothing logged yet.</p>
{:else}
  <svg viewBox="0 0 {width} {height}" role="img" aria-label="Daily calories">
    <line x1={padLeft} y1={padTop} x2={padLeft} y2={padTop + plotH} class="axis-line" />
    <line x1={padLeft} y1={padTop + plotH} x2={width - padRight} y2={padTop + plotH} class="axis-line" />

    {#each points as p, i (p.x)}
      {@const x = padLeft + i * barW}
      {@const y = scaleY(p.y)}
      <g
        onclick={() => toggle(i)}
        onkeydown={(e) => onKeyActivate(e, () => toggle(i))}
        role="button"
        tabindex="0"
        aria-label="{p.dateLabel}: {p.valueLabel}, {p.secondaryLabel}"
      >
        <rect x={x + 1} y={padTop} width={Math.max(barW - 2, 1)} height={plotH} fill="transparent" />
        <rect
          x={x + 1}
          y={y}
          width={Math.max(barW - 2, 1)}
          height={Math.max(padTop + plotH - y, 0)}
          rx="2"
          fill="var(--color-other)"
          opacity={selected == null || selected === i ? 1 : 0.35}
        />
      </g>
    {/each}

    {#if targetY != null}
      <line x1={padLeft} y1={targetY} x2={width - padRight} y2={targetY} class="goal-line" />
      <text x={width - padRight + 5} y={targetY - 1} class="goal-label">{targetName}</text>
      <text x={width - padRight + 5} y={targetY + 9} class="goal-label">{targetNumber}</text>
    {/if}

    {#each avgSegments as s (s.to.x)}
      <line
        x1={scaleX(s.from.x)}
        y1={scaleY(s.from.y)}
        x2={scaleX(s.to.x)}
        y2={scaleY(s.to.y)}
        stroke={s.skips ? 'var(--color-push)' : 'var(--color-cardio)'}
        stroke-width="2"
        stroke-linecap="round"
      />
    {/each}

    {#if selected != null}
      {@const p = points[selected]}
      {@const avg = avgPoints.find((a) => a.x === p.x)}
      {@const tx = Math.min(Math.max(scaleX(p.x), padLeft + 36), width - padRight - 36)}
      <g transform="translate({tx}, {Math.max(scaleY(Math.max(p.y, avg?.y ?? 0)) - 44, padTop + 10)})">
        <rect x="-40" y="-24" width="80" height={avg ? 60 : 46} rx="4" class="tooltip-bg" />
        <text text-anchor="middle" y="-12" class="tooltip-date">{p.dateLabel}</text>
        <text text-anchor="middle" y="2" class="tooltip-text">{p.valueLabel}</text>
        <text text-anchor="middle" y="16" class="tooltip-subtext">{p.secondaryLabel}</text>
        {#if avg}
          <text text-anchor="middle" y="29" class="tooltip-subtext">avg {avg.valueLabel}</text>
        {/if}
      </g>
    {/if}
  </svg>
  <div class="x-labels muted">
    <span>{points[0].dateLabel}</span>
    <span>{points[points.length - 1].dateLabel}</span>
  </div>
  <ul class="legend">
    <li><span class="swatch" style:background="var(--color-other)"></span> Daily</li>
    <li><span class="swatch swatch-line" style:background="var(--color-cardio)"></span> 7-day avg</li>
    <li><span class="swatch swatch-line" style:background="var(--color-push)"></span> Skips days under 500 kcal</li>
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

  .goal-line {
    stroke: var(--color-text);
    stroke-opacity: 0.6;
    stroke-width: 1.5;
    stroke-dasharray: 4 3;
  }

  .goal-label {
    fill: var(--color-text);
    font-size: 8px;
  }

  .tooltip-bg {
    fill: var(--color-surface-raised);
  }

  .tooltip-text {
    fill: var(--color-text);
    font-size: 10px;
    font-weight: 700;
  }

  .tooltip-date {
    fill: var(--color-text-muted);
    font-size: 7px;
    letter-spacing: 0.02em;
  }

  .tooltip-subtext {
    fill: var(--color-text-muted);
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
    gap: 0.9rem;
    padding: 0;
    margin: 0.6rem 0 0;
    font-size: 0.8rem;
    color: var(--color-text-muted);
  }

  .legend li {
    display: flex;
    align-items: center;
    gap: 0.35rem;
  }

  .swatch {
    width: 0.6rem;
    height: 0.6rem;
    border-radius: 2px;
    display: inline-block;
  }

  .swatch-line {
    border-radius: 999px;
    height: 0.15rem;
  }
</style>
