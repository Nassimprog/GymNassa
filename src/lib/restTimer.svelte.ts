// Global rest timer (spec 5.3) — a module-level singleton, not
// component-local state, so it survives navigating away from the exercise
// detail screen and back (a Svelte component's own state doesn't survive
// being unmounted; a module import does, since the module itself isn't
// re-evaluated on each navigation — only on a full page reload/kill, where
// losing the timer is explicitly acceptable per spec).
class RestTimer {
  durationSeconds = $state(90);
  remainingSeconds = $state(0);
  running = $state(false);
  paused = $state(false);
  /** Pulses true for ~1.2s on completion — consumed by RestTimerOverlay for the screen flash. */
  justFinished = $state(false);
  /** Which exercise this rest is for, so the nav indicator can jump straight back to it. */
  exerciseSlug = $state<string | null>(null);
  /** Shown on the indicator so it reads as "back to X", not just a bare countdown. */
  exerciseName = $state<string | null>(null);

  private endAt = 0;
  private pausedRemaining = 0;
  private intervalId: ReturnType<typeof setInterval> | null = null;
  private permissionRequested = false;

  start(seconds?: number, exerciseSlug?: string, exerciseName?: string): void {
    if (seconds != null) this.durationSeconds = seconds;
    this.remainingSeconds = this.durationSeconds;
    this.endAt = Date.now() + this.durationSeconds * 1000;
    this.running = true;
    this.paused = false;
    this.justFinished = false;
    this.exerciseSlug = exerciseSlug ?? null;
    this.exerciseName = exerciseName ?? null;
    this.requestNotificationPermissionOnce();
    this.restartInterval();
  }

  pause(): void {
    if (!this.running || this.paused) return;
    this.paused = true;
    this.pausedRemaining = this.remainingSeconds;
    this.stopInterval();
  }

  resume(): void {
    if (!this.running || !this.paused) return;
    this.paused = false;
    this.endAt = Date.now() + this.pausedRemaining * 1000;
    this.restartInterval();
  }

  reset(): void {
    this.running = false;
    this.paused = false;
    this.remainingSeconds = this.durationSeconds;
    this.justFinished = false;
    this.stopInterval();
  }

  private restartInterval(): void {
    this.stopInterval();
    // 250ms tick keeps the displayed countdown responsive without the drift
    // a naive "subtract 1 every setInterval(…, 1000)" accumulates — remaining
    // time is always recomputed from the absolute end timestamp.
    this.intervalId = setInterval(() => this.tick(), 250);
  }

  private stopInterval(): void {
    if (this.intervalId != null) {
      clearInterval(this.intervalId);
      this.intervalId = null;
    }
  }

  private tick(): void {
    const remainMs = this.endAt - Date.now();
    this.remainingSeconds = Math.max(0, Math.ceil(remainMs / 1000));
    if (remainMs <= 0) this.finish();
  }

  private finish(): void {
    this.stopInterval();
    this.running = false;
    this.paused = false;
    this.justFinished = true;

    if (typeof navigator !== 'undefined' && navigator.vibrate) {
      navigator.vibrate([200, 100, 200]);
    }
    if (
      typeof document !== 'undefined' &&
      document.hidden &&
      typeof Notification !== 'undefined' &&
      Notification.permission === 'granted'
    ) {
      try {
        new Notification('Rest timer done', { body: 'Time for your next set.', tag: 'gymnassa-rest-timer' });
      } catch {
        // Notification() can throw in contexts that require the service
        // worker registration API instead — degrade silently (spec 5.3:
        // this is a nice-to-have, never something to surface as an error).
      }
    }

    setTimeout(() => {
      this.justFinished = false;
    }, 1200);
  }

  /** Fire-and-forget, only on first actual use — never blocks starting the timer (spec 5.3). */
  private requestNotificationPermissionOnce(): void {
    if (this.permissionRequested) return;
    this.permissionRequested = true;
    if (typeof Notification !== 'undefined' && Notification.permission === 'default') {
      Notification.requestPermission().catch(() => {});
    }
  }
}

export const restTimer = new RestTimer();
