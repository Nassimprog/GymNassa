// Global rest timer (spec 5.3) — a module-level singleton, not
// component-local state, so it survives navigating away from the exercise
// detail screen and back (a Svelte component's own state doesn't survive
// being unmounted; a module import does, since the module itself isn't
// re-evaluated on each navigation — only on a full page reload/kill, where
// losing the timer is explicitly acceptable per spec).
const NOTIFICATION_TAG = 'gymnassa-rest-timer';
const BUZZ_REPEAT_MS = 3000;
const BUZZ_MAX_MS = 30000;
/** Finishing this late means the phone paused the app in the background, so the alert couldn't fire on time. */
export const LATE_FINISH_SECONDS = 5;

class RestTimer {
  durationSeconds = $state(90);
  remainingSeconds = $state(0);
  running = $state(false);
  paused = $state(false);
  /** True from completion until dismissed (tap, new timer or reset) — RestTimerOverlay shows it with a Dismiss button. */
  alerting = $state(false);
  /** How long after the end the alert actually fired: big when the phone had paused the app. */
  lateSeconds = $state(0);
  /** Which exercise this rest is for, so the nav indicator can jump straight back to it. */
  exerciseSlug = $state<string | null>(null);
  /** Shown on the indicator so it reads as "back to X", not just a bare countdown. */
  exerciseName = $state<string | null>(null);

  private endAt = 0;
  private pausedRemaining = 0;
  private intervalId: ReturnType<typeof setInterval> | null = null;
  private permissionRequested = false;
  private buzzIntervalId: ReturnType<typeof setInterval> | null = null;
  private buzzStopId: ReturnType<typeof setTimeout> | null = null;

  constructor() {
    // Phones pause a backgrounded app (an installed PWA very quickly), so the
    // tick stops. Catch up the moment it's back on screen instead of waiting
    // for the next tick.
    if (typeof document !== 'undefined') {
      document.addEventListener('visibilitychange', () => {
        if (!document.hidden && this.running && !this.paused) this.tick();
      });
    }
  }

  start(seconds?: number, exerciseSlug?: string, exerciseName?: string): void {
    if (seconds != null) this.durationSeconds = seconds;
    this.remainingSeconds = this.durationSeconds;
    this.endAt = Date.now() + this.durationSeconds * 1000;
    this.running = true;
    this.paused = false;
    this.dismiss();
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
    this.dismiss();
    this.stopInterval();
  }

  /** Ends the "Rest over" alert: hides it, stops the vibration and clears the phone notification. */
  dismiss(): void {
    this.alerting = false;
    this.stopBuzzing();
    if (typeof navigator !== 'undefined' && navigator.vibrate) navigator.vibrate(0);
    void this.clearNotification();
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
    this.lateSeconds = Math.max(0, Math.round((Date.now() - this.endAt) / 1000));
    this.alerting = true;
    this.startBuzzing();
    void this.notify();
  }

  /**
   * A single buzz is easy to miss with the phone in a pocket, so repeat it
   * until dismissed, giving up after 30s (the on-screen alert stays). Only
   * works while the page is running: browsers don't vibrate for hidden pages.
   */
  private startBuzzing(): void {
    this.stopBuzzing();
    if (typeof navigator === 'undefined' || !navigator.vibrate) return;
    const buzz = () => navigator.vibrate([200, 100, 200]);
    buzz();
    this.buzzIntervalId = setInterval(buzz, BUZZ_REPEAT_MS);
    this.buzzStopId = setTimeout(() => this.stopBuzzing(), BUZZ_MAX_MS);
  }

  private stopBuzzing(): void {
    if (this.buzzIntervalId != null) clearInterval(this.buzzIntervalId);
    if (this.buzzStopId != null) clearTimeout(this.buzzStopId);
    this.buzzIntervalId = null;
    this.buzzStopId = null;
  }

  /**
   * Phone notification when the app isn't on screen. Goes through the service
   * worker: Android Chrome refuses `new Notification()`, which is why the
   * old version never showed one on phones. It stays until acted on.
   *
   * Limit: this only runs if the browser still lets the page run, so a
   * backgrounded or frozen app may show it late, when it's reopened. Firing
   * on time regardless needs a push service, which a local-first app
   * doesn't have.
   */
  private async notify(): Promise<void> {
    if (typeof document === 'undefined' || !document.hidden) return;
    if (typeof Notification === 'undefined' || Notification.permission !== 'granted') return;
    const body = this.exerciseName ? `Time for your next set of ${this.exerciseName}.` : 'Time for your next set.';
    const options = {
      body,
      tag: NOTIFICATION_TAG,
      renotify: true,
      requireInteraction: true,
      vibrate: [200, 100, 200],
      icon: '/icons/icon-192.png',
      actions: [{ action: 'dismiss', title: 'Dismiss' }],
    } as NotificationOptions;
    try {
      const reg = await this.serviceWorkerRegistration();
      if (reg) await reg.showNotification('Rest over', options);
      else new Notification('Rest over', options);
    } catch {
      // Spec 5.3: a nice-to-have, never something to surface as an error.
    }
  }

  private async clearNotification(): Promise<void> {
    try {
      const reg = await this.serviceWorkerRegistration();
      for (const n of (await reg?.getNotifications({ tag: NOTIFICATION_TAG })) ?? []) n.close();
    } catch {
      // Nothing to clear, or no service worker.
    }
  }

  /** The service worker registration, or null if there isn't one (or it isn't ready in 1.5s). */
  private async serviceWorkerRegistration(): Promise<ServiceWorkerRegistration | null> {
    if (typeof navigator === 'undefined' || !('serviceWorker' in navigator)) return null;
    return Promise.race([
      navigator.serviceWorker.ready,
      new Promise<null>((resolve) => setTimeout(() => resolve(null), 1500)),
    ]);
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
