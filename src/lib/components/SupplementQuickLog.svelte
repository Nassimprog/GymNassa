<script lang="ts">
  import { dbChanges } from '../db/liveQuery.svelte';
  import ConfirmDialog from './ConfirmDialog.svelte';
  import {
    getSupplements,
    createSupplement,
    updateSupplement,
    deleteSupplement,
    getMealsForDate,
    deleteMeal,
    slugOf,
  } from '../db/queries';
  import { todayStr } from '../format';
  import { SUPPLEMENT_LABEL } from '../nutrition';
  import { BOUNDS, clamp } from '../validate';
  import { SUPPLEMENT_UNITS, type MealDoc, type SupplementDoc, type SupplementExtras, type SupplementUnit } from '../db/schema';
  import { SUPPLEMENT_SUGGESTIONS } from '../db/seedData/supplements';
  import {
    BLEND,
    blendValue,
    chipLine,
    doseText,
    isBlendMacro as isMacro,
    isEmptySupplement as isEmpty,
    logSupplement,
    type BlendKey,
  } from '../supplements';

  // Hidden until opened: most visits to the meal screen are for something else.
  let expanded = $state(false);
  let supplements = $state<SupplementDoc[]>([]);
  // Today's supplement entries, newest first. Undo takes the newest one off, as
  // many times as there is something to take off.
  let todaysLogs = $state<MealDoc[]>([]);
  let managing = $state(false);
  let busy = $state(false);

  let todaysCounts = $derived.by(() => {
    const counts = new Map<string, number>();
    for (const m of todaysLogs) counts.set(m.name, (counts.get(m.name) ?? 0) + 1);
    return counts;
  });
  let latest = $derived(todaysLogs[0] ?? null);

  async function refresh(): Promise<void> {
    const [list, today] = await Promise.all([getSupplements(), getMealsForDate(todayStr())]);
    supplements = list;
    todaysLogs = today
      .filter((m) => m.label === SUPPLEMENT_LABEL)
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  }

  // Also re-reads when the PT logs or edits one, or sync brings changes in.
  $effect(() => {
    void dbChanges.version;
    void refresh();
  });

  async function logNow(s: SupplementDoc): Promise<void> {
    await logSupplement(s);
    await refresh();
  }

  async function tap(s: SupplementDoc): Promise<void> {
    if (busy) return;
    if (managing) return startEdit(s, false);
    if (isEmpty(s)) return startEdit(s, true);
    busy = true;
    try {
      await logNow(s);
    } finally {
      busy = false;
    }
  }

  async function undo(): Promise<void> {
    if (!latest || busy) return;
    busy = true;
    try {
      await deleteMeal(latest._id);
      await refresh();
    } finally {
      busy = false;
    }
  }

  // --- Add / edit ---
  interface Draft {
    slug: string | null; // null while adding
    name: string;
    amount: number | null;
    unit: SupplementUnit;
    /** Once the user picks a unit themselves, typing a known name stops choosing it for them. */
    unitChosen: boolean;
    calories: number | null;
    protein: number | null;
    /** Not on the form any more; carried over so an older entry keeps them. */
    carbs: number | null;
    fat: number | null;
    blend: Partial<Record<BlendKey, number | null>>;
    /** Which blend items have a field showing. */
    blendOn: BlendKey[];
    /** The first tap on an empty one: save, then log it. */
    logAfter: boolean;
  }
  let draft = $state<Draft | null>(null);
  let formError = $state<string | null>(null);
  let confirmDelete = $state(false);

  const KNOWN_NAMES = SUPPLEMENT_SUGGESTIONS.map((s) => s.name);

  function startAdd(): void {
    formError = null;
    draft = {
      slug: null,
      name: '',
      amount: null,
      unit: 'g',
      unitChosen: false,
      calories: null,
      protein: null,
      carbs: null,
      fat: null,
      blend: {},
      blendOn: [],
      logAfter: false,
    };
  }

  function startEdit(s: SupplementDoc, logAfter: boolean): void {
    formError = null;
    const blend: Draft['blend'] = {};
    for (const b of BLEND) blend[b.key] = blendValue(s, b.key);
    draft = {
      slug: slugOf(s._id),
      name: s.name,
      amount: s.amount,
      unit: s.unit,
      unitChosen: true,
      calories: s.calories || null,
      protein: s.protein,
      carbs: s.carbs,
      fat: s.fat,
      blend,
      blendOn: BLEND.filter((b) => blend[b.key] != null).map((b) => b.key),
      logAfter,
    };
  }

  /** A name the suggestions know brings its usual unit, until one is picked by hand. */
  function nameChanged(): void {
    if (!draft || draft.unitChosen) return;
    const typed = draft.name.trim().toLowerCase();
    const known = SUPPLEMENT_SUGGESTIONS.find((s) => s.name.toLowerCase() === typed);
    if (known) draft.unit = known.unit;
  }

  type NumField = 'amount' | 'calories' | 'protein';
  function parseNum(raw: string, bounds: { min: number; max: number }): number | null {
    return raw.trim() === '' ? null : clamp(Number(raw), bounds.min, bounds.max);
  }
  function setNum(field: NumField, raw: string, bounds: { min: number; max: number }): void {
    if (draft) draft[field] = parseNum(raw, bounds);
  }

  function toggleBlend(key: BlendKey): void {
    if (!draft) return;
    if (draft.blendOn.includes(key)) {
      draft.blendOn = draft.blendOn.filter((k) => k !== key);
      draft.blend[key] = null;
    } else {
      draft.blendOn = [...draft.blendOn, key];
    }
  }

  async function saveDraft(): Promise<void> {
    if (!draft) return;
    const name = draft.name.trim();
    if (!name) {
      formError = 'Give it a name.';
      return;
    }
    const d = draft;
    const val = (k: BlendKey): number | null => (d.blendOn.includes(k) ? (d.blend[k] ?? null) : null);
    const extras: SupplementExtras = {};
    for (const b of BLEND) {
      const v = val(b.key);
      if (!isMacro(b.key) && v != null) extras[b.key] = v;
    }
    const fields = {
      name,
      amount: d.amount,
      unit: d.unit,
      calories: d.calories ?? 0,
      protein: d.protein,
      carbs: d.carbs,
      fat: d.fat,
      fibre: val('fibre'),
      sugar: val('sugar'),
      sodium: val('sodium'),
      saturatedFat: null,
      extras,
    };
    if (d.logAfter && isEmpty({ ...fields, serving: undefined } as SupplementDoc)) {
      formError = 'Fill in at least one thing to log: an amount, calories or protein.';
      return;
    }
    busy = true;
    try {
      const saved = d.slug ? await updateSupplement(d.slug, fields) : await createSupplement(fields);
      draft = null;
      if (d.logAfter) await logNow(saved);
      else await refresh();
    } finally {
      busy = false;
    }
  }

  async function removeDraft(): Promise<void> {
    if (!draft?.slug) return;
    busy = true;
    try {
      await deleteSupplement(draft.slug);
      confirmDelete = false;
      draft = null;
      await refresh();
    } finally {
      busy = false;
    }
  }

  function toggleOpen(): void {
    expanded = !expanded;
    if (!expanded) {
      managing = false;
      draft = null;
    }
  }

  function toggleManage(): void {
    managing = !managing;
    draft = null;
  }
</script>

<section class="supp-card" aria-label="Supplements">
  <header class="supp-header">
    <button class="supp-toggle" onclick={toggleOpen} aria-expanded={expanded}>
      <h2>Supplements</h2>
      {#if !expanded && todaysLogs.length > 0}<span class="supp-today">{todaysLogs.length} today</span>{/if}
      <span class="supp-chevron" class:open={expanded} aria-hidden="true">▾</span>
    </button>
    {#if expanded}
      <button class="supp-link" onclick={toggleManage}>{managing ? 'Done' : 'Edit'}</button>
    {/if}
  </header>

  {#if expanded}
    {#if managing}
      <p class="muted supp-hint">Tap one to set its dose, rename it or delete it, or add your own.</p>
    {:else if supplements.length === 0}
      <p class="muted supp-hint">None yet. Tap Edit to add some.</p>
    {/if}

    <div class="supp-grid">
      {#each supplements as s (s._id)}
        {@const count = todaysCounts.get(s.name) ?? 0}
        {@const empty = isEmpty(s)}
        {@const line = chipLine(s)}
        <button class="supp-chip" title={empty ? s.name : `${s.name}, ${doseText(s)}`} disabled={busy} onclick={() => void tap(s)}>
          <span class="supp-name">{s.name}</span>
          {#if managing || empty}
            <span class="supp-serving supp-setup">Set dose</span>
          {:else if line}
            <span class="supp-serving">{line}</span>
          {/if}
          {#if count > 0 && !managing}<span class="supp-count" aria-label="{count} today">×{count}</span>{/if}
        </button>
      {/each}
      {#if managing}
        <button class="supp-chip supp-add" onclick={startAdd}>+ Add</button>
      {/if}
    </div>

    {#if latest && !managing && !draft}
      <p class="supp-status" role="status">
        <span>Last: {latest.name}{latest.notes ? ` · ${latest.notes}` : ''} · {latest.time}</span>
        <button class="supp-link" onclick={undo} disabled={busy}>Undo</button>
      </p>
    {/if}

    {#if draft}
      <div class="supp-form">
        {#if draft.logAfter}
          <p class="muted supp-hint">What's in one dose? It's logged as soon as you save.</p>
        {/if}
        <label class="supp-field">
          <span>Name</span>
          <input
            type="text"
            maxlength="40"
            placeholder="e.g. My protein shake"
            list="supp-names"
            bind:value={draft.name}
            oninput={nameChanged}
          />
          <datalist id="supp-names">
            {#each KNOWN_NAMES as n (n)}<option value={n}></option>{/each}
          </datalist>
        </label>
        <div class="supp-pair">
          <label class="supp-field">
            <span>Amount per dose</span>
            <input
              type="number"
              inputmode="decimal"
              step="any"
              min={BOUNDS.supplementAmount.min}
              max={BOUNDS.supplementAmount.max}
              placeholder="e.g. 1"
              value={draft.amount ?? ''}
              onchange={(e) => setNum('amount', e.currentTarget.value, BOUNDS.supplementAmount)}
            />
          </label>
          <label class="supp-field">
            <span>Unit</span>
            <select bind:value={draft.unit} onchange={() => draft && (draft.unitChosen = true)}>
              {#each SUPPLEMENT_UNITS as u (u)}<option value={u}>{u}</option>{/each}
            </select>
          </label>
        </div>
        <div class="supp-pair">
          <label class="supp-field">
            <span>Calories</span>
            <input
              type="number"
              inputmode="decimal"
              step="any"
              min={BOUNDS.calories.min}
              max={BOUNDS.calories.max}
              placeholder="–"
              value={draft.calories ?? ''}
              onchange={(e) => setNum('calories', e.currentTarget.value, BOUNDS.calories)}
            />
          </label>
          <label class="supp-field">
            <span>Protein (g)</span>
            <input
              type="number"
              inputmode="decimal"
              step="any"
              min={BOUNDS.proteinG.min}
              max={BOUNDS.proteinG.max}
              placeholder="–"
              value={draft.protein ?? ''}
              onchange={(e) => setNum('protein', e.currentTarget.value, BOUNDS.proteinG)}
            />
          </label>
        </div>

        <div class="supp-blend">
          <span class="supp-blend-title">Also in it? (optional)</span>
          <div class="supp-blend-chips">
            {#each BLEND as b (b.key)}
              {@const on = draft.blendOn.includes(b.key)}
              <button class="supp-blend-chip" class:on aria-pressed={on} onclick={() => toggleBlend(b.key)}>
                {on ? '✓' : '+'} {b.label}
              </button>
            {/each}
          </div>
          {#if draft.blendOn.length}
            <div class="supp-blend-fields">
              {#each BLEND.filter((b) => draft?.blendOn.includes(b.key)) as b (b.key)}
                <label class="supp-field">
                  <span>{b.label} ({b.unit})</span>
                  <input
                    type="number"
                    inputmode="decimal"
                    step="any"
                    min={b.bounds.min}
                    max={b.bounds.max}
                    placeholder="–"
                    value={draft.blend[b.key] ?? ''}
                    onchange={(e) => draft && (draft.blend[b.key] = parseNum(e.currentTarget.value, b.bounds))}
                  />
                </label>
              {/each}
            </div>
          {/if}
        </div>

        {#if formError}<p class="error supp-hint">{formError}</p>{/if}
        <div class="supp-actions">
          {#if draft.slug && !draft.logAfter}
            <button class="supp-btn supp-danger" onclick={() => (confirmDelete = true)} disabled={busy}>Delete</button>
          {/if}
          <button class="supp-btn" onclick={() => (draft = null)} disabled={busy}>Cancel</button>
          <button class="supp-btn supp-primary" onclick={saveDraft} disabled={busy}>{draft.logAfter ? 'Save and log' : 'Save'}</button>
        </div>
      </div>
    {/if}
  {/if}
</section>

<ConfirmDialog
  open={confirmDelete}
  title={draft ? `Delete "${draft.name}"?` : ''}
  message="This removes it from the Supplements card. Anything you've already logged stays."
  busy={busy}
  onConfirm={removeDraft}
  onCancel={() => (confirmDelete = false)}
/>

<style>
  .supp-card {
    background: var(--color-surface);
    border-radius: var(--radius-lg);
    padding: 0.35rem 1.1rem;
    margin-bottom: 1.1rem;
  }

  .supp-card:has(.supp-grid) {
    padding-bottom: 1rem;
  }

  .supp-header {
    display: flex;
    align-items: center;
    justify-content: space-between;
  }

  .supp-toggle {
    flex: 1;
    display: flex;
    align-items: center;
    gap: 0.6rem;
    min-height: 2.75rem;
    background: none;
    border: none;
    padding: 0;
    color: var(--color-text);
    text-align: left;
  }

  h2 {
    margin: 0;
    font-size: 0.95rem;
  }

  .supp-today {
    color: var(--color-other);
    font-size: 0.8rem;
    font-weight: 700;
  }

  .supp-chevron {
    margin-left: auto;
    color: var(--color-text-muted);
    transition: transform 0.15s ease;
  }

  .supp-chevron.open {
    transform: rotate(180deg);
  }

  .supp-link {
    background: none;
    border: none;
    color: var(--color-other);
    font-weight: 700;
    font-size: 0.9rem;
    min-height: 2.5rem;
    padding: 0 0.25rem 0 1rem;
  }

  .supp-hint {
    margin: 0.2rem 0 0.4rem;
    font-size: 0.82rem;
  }

  /* Wraps, so every supplement is visible and one tap away without scrolling. */
  .supp-grid {
    display: grid;
    grid-template-columns: repeat(3, minmax(0, 1fr));
    gap: 0.4rem;
    margin-top: 0.3rem;
  }

  .supp-chip {
    position: relative;
    display: flex;
    flex-direction: column;
    align-items: flex-start;
    gap: 0.1rem;
    min-height: 2.9rem;
    background: var(--color-surface-raised);
    color: var(--color-text);
    border: none;
    border-radius: var(--radius-md);
    padding: 0.4rem 0.55rem;
    text-align: left;
    min-width: 0;
  }

  .supp-chip:disabled {
    opacity: 0.6;
  }

  .supp-name,
  .supp-serving {
    max-width: 100%;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  /* A long name wraps rather than being cut off. */
  .supp-name {
    font-weight: 700;
    font-size: 0.82rem;
    line-height: 1.2;
    white-space: normal;
    overflow-wrap: anywhere;
  }

  .supp-serving {
    color: var(--color-text-muted);
    font-size: 0.68rem;
  }

  .supp-setup {
    color: var(--color-other);
    font-weight: 700;
  }

  .supp-count {
    position: absolute;
    bottom: 0.3rem;
    right: 0.45rem;
    color: var(--color-other);
    font-weight: 800;
    font-size: 0.8rem;
  }

  .supp-add {
    align-items: center;
    justify-content: center;
    color: var(--color-other);
    font-weight: 800;
  }

  .supp-status {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 0.6rem;
    margin: 0.6rem 0 0;
    font-size: 0.85rem;
    color: var(--color-legs);
  }

  .supp-status .supp-link {
    padding-left: 0.5rem;
  }

  .supp-form {
    display: flex;
    flex-direction: column;
    gap: 0.7rem;
    margin-top: 0.9rem;
    padding-top: 0.9rem;
    border-top: 1px solid var(--color-surface-raised);
  }

  .supp-pair {
    display: flex;
    gap: 0.6rem;
  }

  .supp-pair .supp-field {
    flex: 1;
  }

  .supp-field {
    display: flex;
    flex-direction: column;
    gap: 0.3rem;
    font-size: 0.82rem;
    color: var(--color-text-muted);
  }

  .supp-field input,
  .supp-field select {
    width: 100%;
    background: var(--color-surface-raised);
    border: none;
    border-radius: var(--radius-md);
    color: var(--color-text);
    padding: 0.65rem 0.7rem;
    font-size: 1rem;
    font-family: inherit;
  }

  .supp-actions {
    display: flex;
    gap: 0.5rem;
    justify-content: flex-end;
  }

  .supp-btn {
    min-height: 2.75rem;
    padding: 0 1rem;
    border: none;
    border-radius: var(--radius-md);
    background: var(--color-surface-raised);
    color: var(--color-text);
    font-weight: 700;
  }

  .supp-primary {
    background: var(--color-other);
    color: var(--color-bg);
  }

  .supp-danger {
    margin-right: auto;
    color: var(--color-push);
  }

  .supp-blend {
    display: flex;
    flex-direction: column;
    gap: 0.45rem;
  }

  .supp-blend-title {
    font-size: 0.82rem;
    color: var(--color-text-muted);
  }

  .supp-blend-chips {
    display: flex;
    flex-wrap: wrap;
    gap: 0.4rem;
  }

  .supp-blend-chip {
    min-height: 2.25rem;
    padding: 0 0.8rem;
    border: none;
    border-radius: 999px;
    background: var(--color-surface-raised);
    color: var(--color-text-muted);
    font-size: 0.82rem;
    font-weight: 700;
  }

  .supp-blend-chip.on {
    background: var(--color-other);
    color: var(--color-bg);
  }

  .supp-blend-fields {
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: 0.6rem;
  }
</style>
