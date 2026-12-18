<script lang="ts">
  import { longpress, wasLongPress } from '../longpress';

  // Replaces the Recent/Favourites horizontal chip-scroller in MealLogger
  // (spec 4.8) — a carousel you have to scroll one-by-one stops scaling
  // once there are more than a handful of entries ("not just horizontally
  // scrolling mindlessly until I find it"). A vertical, searchable,
  // collapsible list scales to any length instead: collapsed by default to
  // keep the logger compact (this is still secondary to the form below),
  // expandable to search/scan, same tap-to-apply/long-press-to-remove
  // gesture as the chips it replaces. The search box is always visible, and
  // typing in it opens the list, so searching takes no extra tap.
  let {
    title,
    items,
    emptyMessage,
    onPick,
    onRemove,
    limit = Infinity,
  }: {
    title: string;
    items: { id: string; name: string; summary: string }[];
    emptyMessage: string;
    onPick: (id: string) => void;
    onRemove: (id: string) => void;
    /** How many to show before searching. A search always covers every item. */
    limit?: number;
  } = $props();

  let open = $state(false);
  let query = $state('');

  let expanded = $derived(open || query.trim() !== '');

  let filtered = $derived(
    query.trim()
      ? items.filter((i) => i.name.toLowerCase().includes(query.trim().toLowerCase()))
      : items.slice(0, limit),
  );

  function toggle(): void {
    if (items.length === 0) return;
    if (expanded) {
      open = false;
      query = '';
    } else {
      open = true;
    }
  }
</script>

<section class="meal-list-section">
  <button class="meal-list-header" onclick={toggle} disabled={items.length === 0} aria-expanded={expanded}>
    <span class="meal-list-title">{title} ({Math.min(items.length, limit)})</span>
    {#if items.length > 0}
      <span class="meal-list-chevron" class:open={expanded}>▾</span>
    {/if}
  </button>

  {#if items.length === 0}
    <p class="muted meal-list-empty">{emptyMessage}</p>
  {:else}
    <input
      class="meal-list-search"
      type="search"
      placeholder="Search {title.toLowerCase()}…"
      aria-label="Search {title.toLowerCase()}"
      bind:value={query}
    />
    {#if !expanded}
      <!-- collapsed: just the search box -->
    {:else if filtered.length === 0}
      <p class="muted meal-list-empty">No matches for "{query}".</p>
    {:else}
      <ul class="meal-list">
        {#each filtered as item (item.id)}
          <li>
            <button
              class="meal-list-row"
              use:longpress={() => onRemove(item.id)}
              onclick={(e) => {
                if (wasLongPress(e.currentTarget as HTMLElement)) return;
                onPick(item.id);
              }}
            >
              <span class="meal-list-name">{item.name}</span>
              <span class="muted">{item.summary}</span>
            </button>
          </li>
        {/each}
      </ul>
    {/if}
  {/if}
</section>

<style>
  .meal-list-section {
    margin-bottom: 1.1rem;
  }

  .meal-list-header {
    width: 100%;
    display: flex;
    align-items: center;
    justify-content: space-between;
    background: none;
    border: none;
    padding: 0;
    color: var(--color-text);
    font-size: 0.95rem;
  }

  .meal-list-header:disabled {
    opacity: 0.6;
  }

  .meal-list-title {
    font-weight: 700;
  }

  .meal-list-chevron {
    color: var(--color-text-muted);
    transition: transform 0.15s ease;
  }

  .meal-list-chevron.open {
    transform: rotate(180deg);
  }

  .meal-list-empty {
    margin: 0.4rem 0 0;
  }

  .meal-list-search {
    width: 100%;
    background: var(--color-surface-raised);
    border: none;
    border-radius: var(--radius-md);
    color: var(--color-text);
    padding: 0.65rem 0.7rem;
    font-size: 0.95rem;
    margin-top: 0.6rem;
  }

  .meal-list {
    list-style: none;
    margin: 0.5rem 0 0;
    padding: 0;
    max-height: 15rem;
    overflow-y: auto;
    display: flex;
    flex-direction: column;
    gap: 0.4rem;
  }

  .meal-list-row {
    width: 100%;
    text-align: left;
    background: var(--color-surface);
    border: none;
    border-radius: var(--radius-md);
    padding: 0.6rem 0.85rem;
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 0.6rem;
  }

  .meal-list-name {
    font-weight: 700;
    font-size: 0.9rem;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .meal-list-row .muted {
    flex-shrink: 0;
    font-size: 0.85rem;
  }
</style>
