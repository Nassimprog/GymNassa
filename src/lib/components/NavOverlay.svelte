<script lang="ts">
  import { onMount } from 'svelte';
  import { router } from '../router.svelte';
  import { navOverlay } from '../navOverlay.svelte';
  import { ptChat } from '../pt/chat.svelte';
  import { auth } from '../auth.svelte';
  import { syncManager } from '../sync.svelte';
  import { attachEdgeSwipe } from '../edgeSwipe';

  // PT has its own fixed header button now (spec 7 follow-up) — no longer
  // needs a slot in this menu too.

  const LINKS: { path: string; label: string }[] = [
    { path: '/', label: 'Home' },
    { path: '/timeline', label: 'Log' },
    { path: '/meal', label: 'Log meal' },
    { path: '/metrics', label: 'Log weight & metrics' },
    { path: '/progress', label: 'Progress' },
    { path: '/config', label: 'Config' },
  ];

  function isActive(path: string): boolean {
    return path === '/' ? router.path === '/' : router.path.startsWith(path);
  }

  function goTo(path: string): void {
    navOverlay.close();
    router.navigate(path);
  }

  function handleLock(): void {
    navOverlay.close();
    auth.lock();
  }

  onMount(() =>
    attachEdgeSwipe({
      edge: 'right',
      isOpen: () => navOverlay.isOpen,
      onOpen: () => {
        ptChat.close();
        navOverlay.open();
      },
      onClose: () => navOverlay.close(),
    }),
  );
</script>

{#if navOverlay.isOpen}
  <div class="nav-backdrop" onclick={() => navOverlay.close()} role="presentation"></div>
{/if}

<nav class="nav-overlay" class:nav-overlay-open={navOverlay.isOpen} aria-label="Navigation" aria-hidden={!navOverlay.isOpen}>
  <!--
    The header's own sync dot (AppHeader.svelte) only explains itself on
    hover/screen-reader, which is nothing on a touchscreen — that's
    exactly what got this mistaken for "the AI/PT is broken" once already
    (they're unrelated: this is CouchDB sync, the PT talks to Ollama
    directly and has its own separate reachable/offline state inside the
    drawer). Spelling it out in plain text right where that dot's button
    actually leads to is the fix, not a worded tooltip nobody can tap.
  -->
  <p class="sync-status">{syncManager.label}</p>

  {#each LINKS as link (link.path)}
    <button class="nav-link" class:active={isActive(link.path)} onclick={() => goTo(link.path)}>
      {link.label}
    </button>
  {/each}

  {#if auth.required}
    <button class="nav-link nav-link-logout" onclick={handleLock}>Lock</button>
  {/if}
</nav>

<style>
  .nav-backdrop {
    position: fixed;
    inset: 0;
    background: rgba(0, 0, 0, 0.45);
    z-index: 60;
  }

  .nav-overlay {
    position: fixed;
    top: 0;
    bottom: 0;
    right: 0;
    width: min(90vw, 380px);
    background: var(--color-surface);
    z-index: 61;
    display: flex;
    flex-direction: column;
    padding: calc(1rem + env(safe-area-inset-top)) 1rem calc(1rem + env(safe-area-inset-bottom));
    gap: 0.5rem;
    transform: translateX(100%);
    transition: transform 0.25s ease;
  }

  .nav-overlay-open {
    transform: translateX(0);
  }

  .sync-status {
    margin: 0 0 0.5rem;
    padding: 0 1rem;
    color: var(--color-text-muted);
    font-size: 0.8rem;
  }

  .nav-link {
    width: 100%;
    min-height: 3.25rem;
    text-align: left;
    background: none;
    border: none;
    border-radius: var(--radius-md);
    padding: 0 1rem;
    color: var(--color-text-muted);
    font-family: var(--font-display);
    font-weight: 700;
    font-size: 1.2rem;
  }

  .nav-link.active {
    color: var(--color-text);
    background: var(--color-surface-raised);
  }

  .nav-link-logout {
    margin-top: auto;
    color: var(--color-push);
  }
</style>
