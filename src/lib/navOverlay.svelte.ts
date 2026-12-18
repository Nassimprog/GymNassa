// Reactive singleton for the hamburger nav overlay (spec 7) — same pattern
// as auth.svelte.ts/sync.svelte.ts/chat.svelte.ts: lives outside any one
// component so open/closed state is a single source of truth regardless of
// which component (AppHeader's button, an edge swipe) triggered it.
// Deliberately has no dependency on ptChat — mutual exclusion between this
// and the PT drawer is handled at the call sites (both are already in
// scope wherever either is opened), which avoids a circular import between
// the two state modules.
class NavOverlay {
  isOpen = $state(false);

  open(): void {
    this.isOpen = true;
  }

  close(): void {
    this.isOpen = false;
  }
}

export const navOverlay = new NavOverlay();
