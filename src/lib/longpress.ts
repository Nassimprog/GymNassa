// Long-press gesture for chips whose plain tap already means something
// (apply this preset) — a second action needs a different gesture rather
// than a second always-visible button crowding a small pill (spec: "recents
// maybe by long press with a pop up"). Pointer Events cover touch and mouse
// alike, no extra dependency.
//
// The tricky part isn't detecting the hold, it's that releasing the finger
// after a successful long-press still fires a normal `click` right after —
// fighting that with stopPropagation/capture ordering is fragile across
// browsers, so instead this just stamps `data-long-pressed` on the node the
// moment it fires, and the caller's own onclick checks-and-ignores it. Ordinary
// taps always start each cycle with that reset to 'false'.
const DURATION_MS = 500;
const MOVE_TOLERANCE_PX = 10;

export function longpress(node: HTMLElement, onLongPress: () => void): { destroy: () => void; update: (fn: () => void) => void } {
  let handler = onLongPress;
  let timer: ReturnType<typeof setTimeout> | null = null;
  let startX = 0;
  let startY = 0;

  node.dataset.longPressed = 'false';

  function clearTimer(): void {
    if (timer != null) clearTimeout(timer);
    timer = null;
  }

  function start(e: PointerEvent): void {
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    node.dataset.longPressed = 'false';
    startX = e.clientX;
    startY = e.clientY;
    clearTimer();
    timer = setTimeout(() => {
      node.dataset.longPressed = 'true';
      handler();
    }, DURATION_MS);
  }

  function move(e: PointerEvent): void {
    if (Math.abs(e.clientX - startX) > MOVE_TOLERANCE_PX || Math.abs(e.clientY - startY) > MOVE_TOLERANCE_PX) clearTimer();
  }

  function suppressContextMenu(e: Event): void {
    e.preventDefault();
  }

  node.addEventListener('pointerdown', start);
  node.addEventListener('pointermove', move);
  node.addEventListener('pointerup', clearTimer);
  node.addEventListener('pointerleave', clearTimer);
  node.addEventListener('pointercancel', clearTimer);
  node.addEventListener('contextmenu', suppressContextMenu);

  return {
    update(fn: () => void) {
      handler = fn;
    },
    destroy() {
      clearTimer();
      node.removeEventListener('pointerdown', start);
      node.removeEventListener('pointermove', move);
      node.removeEventListener('pointerup', clearTimer);
      node.removeEventListener('pointerleave', clearTimer);
      node.removeEventListener('pointercancel', clearTimer);
      node.removeEventListener('contextmenu', suppressContextMenu);
    },
  };
}

/** The companion check for a chip's own onclick — bail out (and reset) when the click is actually the tail end of a long-press. */
export function wasLongPress(node: HTMLElement): boolean {
  const was = node.dataset.longPressed === 'true';
  node.dataset.longPressed = 'false';
  return was;
}
