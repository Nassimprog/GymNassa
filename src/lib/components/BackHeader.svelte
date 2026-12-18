<script lang="ts">
  import type { Snippet } from 'svelte';
  import { goBack, router } from '../router.svelte';

  // 'home' is for top-level screens reached straight from Home (Log,
  // Progress, Config), and for ExerciseDetail while hopping between a
  // template's exercises — a house icon that always jumps straight to '/'
  // rather than a back arrow that walks history one step at a time. That
  // distinction actually matters for the template case: hopping between N
  // exercises pushes N history entries, so goBack() there would need N
  // taps to reach Home instead of one. 'back' keeps using goBack() since a
  // real drill-down (category → group → exercise) should return to its
  // immediate parent, not jump past it.
  let {
    title,
    accent,
    actions,
    variant = 'back',
    showHome = false,
  }: {
    title: string;
    accent?: string;
    actions?: Snippet;
    variant?: 'back' | 'home';
    /** Adds a Home button before the back arrow. Ignored for the 'home' variant, which already is one. */
    showHome?: boolean;
  } = $props();

  function handleClick(): void {
    if (variant === 'home') {
      router.navigate('/');
    } else {
      goBack();
    }
  }
</script>

{#snippet house()}
  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
    <path d="M3 11.5 12 3l9 8.5" />
    <path d="M5 10.5V21h5v-6h4v6h5V10.5" />
  </svg>
{/snippet}

<header class="back-header" style:--accent={accent ?? 'var(--color-text)'}>
  {#if showHome && variant === 'back'}
    <button class="back-btn" onclick={() => router.navigate('/')} aria-label="Home">{@render house()}</button>
  {/if}
  <button class="back-btn" onclick={handleClick} aria-label={variant === 'home' ? 'Home' : 'Back'}>
    {#if variant === 'home'}
      {@render house()}
    {:else}
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
        <polyline points="15 5 8 12 15 19" />
      </svg>
    {/if}
  </button>
  <h1>{title}</h1>
  {#if actions}
    <div class="back-header-actions">{@render actions()}</div>
  {/if}
</header>

<style>
  .back-header {
    display: flex;
    align-items: center;
    gap: 0.75rem;
    margin-bottom: 0.5rem;
  }

  .back-btn {
    background: var(--color-surface);
    border: none;
    border-radius: var(--radius-md);
    width: 2.75rem;
    height: 2.75rem;
    color: var(--color-text);
    display: flex;
    align-items: center;
    justify-content: center;
    flex-shrink: 0;
  }

  .back-btn svg {
    width: 1.3rem;
    height: 1.3rem;
  }

  h1 {
    flex: 1;
    min-width: 0;
    font-size: 1.4rem;
    margin: 0;
    border-left: 4px solid var(--accent);
    padding-left: 0.6rem;
  }

  .back-header-actions {
    display: flex;
    align-items: center;
    gap: 0.4rem;
    flex-shrink: 0;
  }
</style>
