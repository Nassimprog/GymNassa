<script lang="ts">
  import { restTimer } from '../restTimer.svelte';
  import { router } from '../router.svelte';
  import { navOverlay } from '../navOverlay.svelte';
  import { ptChat } from '../pt/chat.svelte';
  import { syncManager } from '../sync.svelte';
  import { formatCountdown } from '../format';

  function goToTimerExercise(): void {
    if (restTimer.exerciseSlug) router.navigate(`/exercise/${restTimer.exerciseSlug}`);
  }

  // Nav overlay and PT drawer are mutually exclusive (spec 7) — opening one
  // always closes the other, regardless of which trigger (button, edge
  // swipe) opened it.
  function openNavOverlay(): void {
    ptChat.close();
    navOverlay.open();
  }

  // PT moved from a free-floating draggable handle to a fixed top-left
  // header button — it no longer needs to be dragged out of the way of
  // content, and a fixed, always-in-the-same-place trigger is more
  // discoverable than one that could be anywhere on screen.
  function openPt(): void {
    navOverlay.close();
    void ptChat.open();
  }
</script>

<header class="app-header">
  {#if ptChat.enabled}
    <button
      class="pt-btn"
      onclick={openPt}
      aria-label={ptChat.reachable === 'offline' ? 'Open PT chat (no connection)' : 'Open PT chat'}
    >
      PT
      {#if ptChat.reachable === 'offline'}
        <span class="pt-alert" title="Can't connect to the PT" aria-hidden="true">!</span>
      {/if}
    </button>
  {/if}

  <!-- The middle column is always the screen's centre, whatever sits in the
       side columns; the timer and a sync error share it when both show. -->
  <div class="header-centre">
    {#if restTimer.running}
      <button class="timer-chip tabular" onclick={goToTimerExercise}>
        ⏱ {formatCountdown(restTimer.remainingSeconds)}
      </button>
    {/if}

    {#if syncManager.status === 'error' && syncManager.failure}
      <!-- With the timer showing there's no room for the words, so the error shrinks to a "!". -->
      <button
        class="sync-chip"
        class:compact={restTimer.running}
        onclick={() => router.navigate('/config')}
        title={syncManager.failure.short}
        aria-label={restTimer.running ? `Sync problem: ${syncManager.failure.short}` : undefined}
      >
        {restTimer.running ? '!' : syncManager.failure.short}
      </button>
    {/if}
  </div>

  <button class="hamburger-btn" onclick={openNavOverlay} aria-label="Open menu">
    ☰
    <span
      class="sync-dot"
      class:sync-synced={syncManager.status === 'synced'}
      class:sync-syncing={syncManager.status === 'syncing'}
      class:sync-pending={syncManager.status === 'pending'}
      class:sync-offline={syncManager.status === 'offline'}
      class:sync-error={syncManager.status === 'error'}
      title={syncManager.label}
      aria-label={syncManager.label}
    ></span>
  </button>
</header>

<style>
  .app-header {
    position: fixed;
    top: 0;
    left: 0;
    right: 0;
    height: calc(var(--header-height) + env(safe-area-inset-top));
    padding: env(safe-area-inset-top) 0.75rem 0;
    display: grid;
    grid-template-columns: minmax(0, 1fr) auto minmax(0, 1fr);
    column-gap: 0.6rem;
    align-items: center;
    background: var(--color-bg);
    border-bottom: 1px solid var(--color-surface);
    z-index: 20;
  }

  /* Square (not circular) per spec 7 follow-up — same brand as the old
     floating handle, just fixed in place instead of draggable. */
  .pt-btn {
    grid-column: 1;
    justify-self: start;
    position: relative;
    background: var(--color-pt);
    color: var(--color-bg);
    border: none;
    border-radius: var(--radius-md);
    min-width: 2.75rem;
    min-height: 2.75rem;
    font-family: var(--font-display);
    font-weight: 800;
    font-size: 0.95rem;
  }

  /* Red "!" for a PT server that can't be reached. The centre of the header
     is for the main database connection (.sync-chip), not for this. */
  /* Sits inside the button's corner: hanging it outside pushed it past the top
     of the header, where phones' status bar clipped it. */
  .pt-alert {
    position: absolute;
    top: 0.15rem;
    right: 0.15rem;
    width: 0.9rem;
    height: 0.9rem;
    border-radius: 999px;
    background: var(--color-push);
    color: #fff;
    font-size: 0.62rem;
    font-weight: 800;
    line-height: 0.9rem;
    text-align: center;
  }

  .header-centre {
    grid-column: 2;
    min-width: 0;
    /* Never reach the PT and menu buttons: 2 buttons + their gaps + the header's side padding, plus a margin. */
    max-width: calc(100vw - 10rem);
    display: flex;
    align-items: center;
    justify-content: center;
    gap: 0.4rem;
  }

  /* A slim pill, vertically centred in the header. */
  .timer-chip {
    flex-shrink: 0;
    background: var(--color-legs);
    color: var(--color-bg);
    border: none;
    border-radius: 999px;
    min-height: 0;
    height: 2rem;
    padding: 0 0.8rem;
    line-height: 1;
    font-family: var(--font-display);
    font-weight: 800;
    font-size: 0.9rem;
  }

  .hamburger-btn {
    grid-column: 3;
    justify-self: end;
    position: relative;
    background: none;
    border: none;
    color: var(--color-text);
    font-size: 1.4rem;
    min-width: 2.75rem;
    min-height: 2.75rem;
    display: flex;
    align-items: center;
    justify-content: center;
  }

  /* Sync status (spec 2/5) — moved here from the old bottom nav's Config
     tab now that the bottom nav is gone; still a subtle persistent dot,
     no toasts/popups. */
  .sync-dot {
    position: absolute;
    top: 0.35rem;
    right: 0.35rem;
    width: 0.45rem;
    height: 0.45rem;
    border-radius: 999px;
  }

  .sync-dot.sync-synced {
    background: var(--color-legs);
  }

  .sync-dot.sync-syncing {
    background: var(--color-cardio);
    animation: sync-pulse 1.1s ease-in-out infinite;
  }

  .sync-dot.sync-pending {
    background: var(--color-cardio);
    opacity: 0.7;
  }

  .sync-dot.sync-offline {
    background: var(--color-text-muted);
    opacity: 0.6;
  }

  .sync-dot.sync-error {
    background: var(--color-push);
    width: 0.65rem;
    height: 0.65rem;
  }

  .sync-chip {
    background: none;
    border: 1px solid var(--color-push);
    color: var(--color-push);
    border-radius: 999px;
    padding: 0.3rem 0.7rem;
    font-size: 0.8rem;
    font-weight: 700;
    min-width: 0;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }

  .sync-chip.compact {
    flex-shrink: 0;
    width: 1.6rem;
    height: 1.6rem;
    padding: 0;
    display: flex;
    align-items: center;
    justify-content: center;
    font-size: 0.85rem;
    line-height: 1;
  }

  @keyframes sync-pulse {
    0%,
    100% {
      opacity: 1;
      transform: scale(1);
    }
    50% {
      opacity: 0.5;
      transform: scale(1.3);
    }
  }
</style>
