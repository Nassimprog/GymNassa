<script lang="ts">
  // GitHub-contribution-style calendar grid. Weeks as columns, Mon–Sun as
  // rows, oldest week on the left. A day trained in exactly one category
  // gets that category's colour; two categories split diagonally; three or
  // more use a neutral bright fill (spec 5.6) — chosen over a blended/mixed
  // colour since push/legs/cardio/other can be hard to average into
  // anything legible, and the validated palette already has one adjacent
  // pair (legs/cardio) too close for full colour-vision-deficiency
  // separation, so a distinct "busy day" treatment sidesteps relying on
  // color alone to distinguish a blend.
  import { CATEGORY_ORDER, type HeatmapDay } from '../progress';
  import type { MuscleCategory } from '../db/schema';
  import { CATEGORY_LABELS } from '../categories';
  import { formatShortDate } from '../format';

  let {
    days,
    onSelectDay,
  }: {
    days: HeatmapDay[];
    onSelectDay: (date: string) => void;
  } = $props();

  const cell = 12;
  const gap = 3;
  const dayLabels = ['Mon', '', 'Wed', '', 'Fri', '', ''];

  // Pad the front so the first column starts on a Monday, matching the
  // fixed 7-row layout every column after it uses.
  let weeks = $derived.by((): (HeatmapDay | null)[][] => {
    if (days.length === 0) return [];
    const first = new Date(`${days[0].date}T00:00:00`);
    const firstDow = first.getDay(); // 0 = Sunday
    const leadingBlanks = firstDow === 0 ? 6 : firstDow - 1;
    const padded: (HeatmapDay | null)[] = [...Array(leadingBlanks).fill(null), ...days];

    const cols: (HeatmapDay | null)[][] = [];
    for (let i = 0; i < padded.length; i += 7) {
      cols.push(padded.slice(i, i + 7));
    }
    return cols;
  });

  const width = $derived(weeks.length * (cell + gap) + 20);
  const height = 7 * (cell + gap) + 10;

  let selected = $state<HeatmapDay | null>(null);
  // Tapping a legend swatch (push/pull/legs/cardio/other) filters the grid
  // down to just that category — every other day dims to a plain rest-day
  // look, same visual language the grid already uses for an actual rest
  // day, rather than inventing a second "filtered out" treatment.
  let categoryFilter = $state<MuscleCategory | null>(null);

  function toggleFilter(category: MuscleCategory): void {
    categoryFilter = categoryFilter === category ? null : category;
  }

  function resetFilter(): void {
    categoryFilter = null;
  }

  function fillFor(categories: MuscleCategory[]): string {
    if (categoryFilter) return categories.includes(categoryFilter) ? `var(--color-${categoryFilter})` : 'var(--color-surface)';
    if (categories.length === 0) return 'var(--color-surface)';
    if (categories.length === 1) return `var(--color-${categories[0]})`;
    return ''; // handled specially (split or neutral) in markup
  }

  function labelFor(day: HeatmapDay): string {
    if (day.categories.length === 0) return `${formatShortDate(day.date)}: rest day`;
    return `${formatShortDate(day.date)}: ${day.categories.map((c) => CATEGORY_LABELS[c]).join(', ')}`;
  }

  function selectDay(day: HeatmapDay): void {
    selected = day;
    onSelectDay(day.date);
  }

  function onKeyActivate(e: KeyboardEvent, fn: () => void): void {
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      fn();
    }
  }
</script>

{#if days.length === 0}
  <p class="empty muted">Nothing logged yet.</p>
{:else}
  <svg viewBox="0 0 {width} {height}" role="img" aria-label="Training heatmap, last {days.length} days">
    {#each dayLabels as label, row (row)}
      {#if label}
        <text x="0" y={12 + row * (cell + gap) + 9} class="day-label">{label}</text>
      {/if}
    {/each}

    {#each weeks as week, col (col)}
      {#each week as day, row (row)}
        {#if day}
          {@const x = 20 + col * (cell + gap)}
          {@const y = 2 + row * (cell + gap)}
          <g
            onclick={() => selectDay(day)}
            onkeydown={(e) => onKeyActivate(e, () => selectDay(day))}
            role="button"
            tabindex="0"
            aria-label={labelFor(day)}
          >
            {#if categoryFilter || day.categories.length <= 1}
              <rect {x} {y} width={cell} height={cell} rx="2" fill={fillFor(day.categories)} />
            {:else if day.categories.length === 2}
              <clipPath id="clip-{day.date}">
                <rect {x} {y} width={cell} height={cell} rx="2" />
              </clipPath>
              <g clip-path="url(#clip-{day.date})">
                <rect {x} {y} width={cell} height={cell} fill={`var(--color-${day.categories[0]})`} />
                <polygon points="{x + cell},{y} {x + cell},{y + cell} {x},{y + cell}" fill={`var(--color-${day.categories[1]})`} />
              </g>
            {:else}
              <rect {x} {y} width={cell} height={cell} rx="2" fill="var(--color-text)" />
            {/if}
          </g>
        {/if}
      {/each}
    {/each}
  </svg>

  {#if selected}
    <p class="selected-label muted">{labelFor(selected)}</p>
  {/if}

  <ul class="legend">
    <li><span class="swatch" style:background="var(--color-surface-raised)"></span> Rest</li>
    {#each CATEGORY_ORDER as category (category)}
      <li>
        <button
          class="legend-btn"
          class:legend-btn-dimmed={categoryFilter != null && categoryFilter !== category}
          onclick={() => toggleFilter(category)}
          aria-pressed={categoryFilter === category}
        >
          <span class="swatch" style:background="var(--color-{category})"></span> {CATEGORY_LABELS[category]}
        </button>
      </li>
    {/each}
    <li><span class="swatch" style:background="var(--color-text)"></span> Multiple</li>
    {#if categoryFilter}
      <li><button class="legend-btn reset-btn" onclick={resetFilter}>Reset</button></li>
    {/if}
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

  .day-label {
    fill: var(--color-text-muted);
    font-size: 7px;
  }

  .selected-label {
    margin: 0.5rem 0 0;
    font-size: 0.85rem;
  }

  .legend {
    list-style: none;
    display: flex;
    flex-wrap: wrap;
    gap: 0.5rem 0.7rem;
    padding: 0;
    margin: 0.75rem 0 0;
    font-size: 0.75rem;
    color: var(--color-text-muted);
  }

  .legend li {
    display: flex;
    align-items: center;
    gap: 0.3rem;
  }

  .swatch {
    width: 0.55rem;
    height: 0.55rem;
    border-radius: 2px;
    display: inline-block;
  }

  .legend-btn {
    display: flex;
    align-items: center;
    gap: 0.3rem;
    background: none;
    border: none;
    padding: 0;
    color: var(--color-text-muted);
    font-size: 0.75rem;
  }

  .legend-btn-dimmed {
    opacity: 0.45;
  }

  .reset-btn {
    text-decoration: underline;
  }
</style>
