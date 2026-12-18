<script lang="ts">
  // Hand-rolled single-series SVG line chart — no chart library dependency
  // (spec: offline, no CDN). One axis only (never dual-axis, per dataviz
  // skill non-negotiables): a second measure like BMI is a per-point tap
  // label, not a second y-scale.
  import type { EventMarkerPoint, LinePoint } from './types';

  let {
    points,
    color,
    goalValue = null,
    goalLabel = '',
    eventMarkers = [],
    height = 180,
  }: {
    points: LinePoint[];
    color: string;
    goalValue?: number | null;
    goalLabel?: string;
    eventMarkers?: EventMarkerPoint[];
    height?: number;
  } = $props();

  const width = 320;
  const padLeft = 34;
  const padRight = 12;
  const padTop = 16;
  const padBottom = 22;
  const plotW = width - padLeft - padRight;
  let plotH = $derived(height - padTop - padBottom);

  let selected = $state<number | null>(null);

  let xMin = $derived(points.length ? Math.min(...points.map((p) => p.x)) : 0);
  let xMax = $derived(points.length ? Math.max(...points.map((p) => p.x)) : 1);
  let yMin = $derived.by(() => {
    const vals = points.map((p) => p.y);
    if (goalValue != null) vals.push(goalValue);
    return vals.length ? Math.min(...vals) : 0;
  });
  let yMax = $derived.by(() => {
    const vals = points.map((p) => p.y);
    if (goalValue != null) vals.push(goalValue);
    return vals.length ? Math.max(...vals) : 1;
  });
  // A little headroom so the line/goal-line never sits flush on the edge.
  let yPad = $derived(Math.max((yMax - yMin) * 0.12, 0.5));
  let yLo = $derived(yMin - yPad);
  let yHi = $derived(yMax + yPad);

  function scaleX(x: number): number {
    const span = xMax - xMin || 1;
    return padLeft + ((x - xMin) / span) * plotW;
  }
  function scaleY(y: number): number {
    const span = yHi - yLo || 1;
    return padTop + plotH - ((y - yLo) / span) * plotH;
  }

  let pathD = $derived(points.map((p, i) => `${i === 0 ? 'M' : 'L'}${scaleX(p.x)},${scaleY(p.y)}`).join(' '));
  let goalY = $derived(goalValue != null ? scaleY(goalValue) : null);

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

{#if points.length === 0}
  <p class="empty muted">Nothing logged yet.</p>
{:else}
  <svg viewBox="0 0 {width} {height}" role="img" aria-label="Line chart">
    <!-- recessive gridlines: muted, not bright white-on-black -->
    <line x1={padLeft} y1={padTop} x2={padLeft} y2={padTop + plotH} class="axis-line" />
    <line x1={padLeft} y1={padTop + plotH} x2={width - padRight} y2={padTop + plotH} class="axis-line" />

    {#each eventMarkers as marker (marker.label + marker.x)}
      <line x1={scaleX(marker.x)} y1={padTop} x2={scaleX(marker.x)} y2={padTop + plotH} class="event-line" />
      <text x={scaleX(marker.x)} y={padTop - 4} class="event-label" text-anchor="middle">{marker.label}</text>
    {/each}

    {#if goalY != null}
      <line x1={padLeft} y1={goalY} x2={width - padRight} y2={goalY} class="goal-line" />
      <text x={width - padRight} y={goalY - 4} class="goal-label" text-anchor="end">{goalLabel}</text>
    {/if}

    <path d={pathD} fill="none" stroke={color} stroke-width="2" stroke-linecap="round" stroke-linejoin="round" />

    {#each points as p, i (p.x)}
      <circle
        cx={scaleX(p.x)}
        cy={scaleY(p.y)}
        r={i === points.length - 1 || selected === i ? 4 : 2.5}
        fill={color}
      />
      <!-- larger invisible hit target, since the visible dot is too small to tap reliably -->
      <circle
        cx={scaleX(p.x)}
        cy={scaleY(p.y)}
        r="10"
        fill="transparent"
        onclick={() => toggle(i)}
        onkeydown={(e) => onKeyActivate(e, () => toggle(i))}
        role="button"
        tabindex="0"
        aria-label="{p.dateLabel}: {p.valueLabel}"
      />
    {/each}

    {#if selected != null}
      {@const p = points[selected]}
      {@const tx = Math.min(Math.max(scaleX(p.x), padLeft + 34), width - padRight - 34)}
      <g transform="translate({tx}, {Math.max(scaleY(p.y) - 40, padTop + 10)})">
        <rect x="-36" y="-24" width="72" height={p.secondaryLabel ? 48 : 34} rx="4" class="tooltip-bg" />
        <text text-anchor="middle" y="-12" class="tooltip-date">{p.dateLabel}</text>
        <text text-anchor="middle" y="2" class="tooltip-text">{p.valueLabel}</text>
        {#if p.secondaryLabel}
          <text text-anchor="middle" y="16" class="tooltip-subtext">{p.secondaryLabel}</text>
        {/if}
      </g>
    {/if}
  </svg>
  {#if points.length > 0}
    <div class="x-labels muted">
      <span>{points[0].dateLabel}</span>
      <span>{points[points.length - 1].dateLabel}</span>
    </div>
  {/if}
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

  .event-line {
    stroke: var(--color-other);
    stroke-opacity: 0.55;
    stroke-width: 1.5;
    stroke-dasharray: 2 2;
  }

  .event-label {
    fill: var(--color-text-muted);
    font-size: 7px;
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
</style>
