// Shared swipe-from-edge-to-open / swipe-to-close gesture, used by both the
// PT drawer and the nav overlay (spec 7) — both anchor to the right edge, so
// this factors out the touch-tracking logic that was duplicated between
// them in phase 6. Deliberately threshold-based (snap open/closed on
// release), not a finger-following drag — see docs/build-diary.md for why.
export interface EdgeSwipeOptions {
  edge: 'left' | 'right';
  /** How close to the edge (px) a touch must start to count as an open gesture. Keep narrow — must not steal normal scrolling. */
  zonePx?: number;
  openThresholdPx?: number;
  closeThresholdPx?: number;
  /** false: this panel never opens via edge swipe (e.g. the PT drawer, which opens only via its own handle — see docs/build-diary.md). Closing by swipe still works once open. */
  allowOpenBySwipe?: boolean;
  isOpen: () => boolean;
  onOpen: () => void;
  onClose: () => void;
}

/** Attaches window-level touch listeners; call the returned function to detach (e.g. from a component's onMount cleanup). */
export function attachEdgeSwipe(opts: EdgeSwipeOptions): () => void {
  const zonePx = opts.zonePx ?? 20;
  const openThresholdPx = opts.openThresholdPx ?? 60;
  const closeThresholdPx = opts.closeThresholdPx ?? 60;
  const allowOpenBySwipe = opts.allowOpenBySwipe ?? true;
  // Sign of dx that counts as "opening": a left-edge panel opens on a
  // rightward drag (+1); a right-edge panel opens on a leftward drag (-1).
  // Closing is always the opposite sign — dragging the panel back toward
  // the edge it came from.
  const openSign = opts.edge === 'left' ? 1 : -1;

  let touchStartX = 0;
  let touchStartY = 0;
  let tracking = false;
  let dragging = false;
  let dragDx = 0;

  function nearEdge(x: number): boolean {
    return opts.edge === 'left' ? x <= zonePx : x >= window.innerWidth - zonePx;
  }

  function handleTouchStart(e: TouchEvent): void {
    const t = e.touches[0];
    if (!t) return;
    if (!opts.isOpen() && (!allowOpenBySwipe || !nearEdge(t.clientX))) {
      tracking = false;
      return;
    }
    touchStartX = t.clientX;
    touchStartY = t.clientY;
    tracking = true;
    dragging = false;
    dragDx = 0;
  }

  function handleTouchMove(e: TouchEvent): void {
    if (!tracking) return;
    const t = e.touches[0];
    if (!t) return;
    const dx = t.clientX - touchStartX;
    const dy = t.clientY - touchStartY;

    if (!dragging) {
      if (Math.abs(dx) < 10 && Math.abs(dy) < 10) return;
      if (Math.abs(dy) > Math.abs(dx)) {
        tracking = false; // predominantly vertical — leave it to normal scrolling
        return;
      }
      dragging = true;
    }

    const wantSign = opts.isOpen() ? -openSign : openSign;
    if (Math.sign(dx) === wantSign) {
      e.preventDefault();
      dragDx = dx;
    }
  }

  function handleTouchEnd(): void {
    if (dragging) {
      const isOpen = opts.isOpen();
      if (!isOpen && Math.sign(dragDx) === openSign && Math.abs(dragDx) > openThresholdPx) {
        opts.onOpen();
      } else if (isOpen && Math.sign(dragDx) === -openSign && Math.abs(dragDx) > closeThresholdPx) {
        opts.onClose();
      }
    }
    tracking = false;
    dragging = false;
    dragDx = 0;
  }

  window.addEventListener('touchstart', handleTouchStart, { passive: true });
  window.addEventListener('touchmove', handleTouchMove, { passive: false });
  window.addEventListener('touchend', handleTouchEnd);

  return () => {
    window.removeEventListener('touchstart', handleTouchStart);
    window.removeEventListener('touchmove', handleTouchMove);
    window.removeEventListener('touchend', handleTouchEnd);
  };
}
