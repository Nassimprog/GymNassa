<script lang="ts">
  import { onMount } from 'svelte';
  import { seedIfNeeded } from './lib/db/seed';
  import { getDeviceSettings } from './lib/db/queries';
  import { dbChanges } from './lib/db/liveQuery.svelte';
  import { ptChat } from './lib/pt/chat.svelte';
  import { db } from './lib/db/index';
  import { watchConflicts } from './lib/conflicts';
  import { todayStr } from './lib/format';
  import { router, parseRoute } from './lib/router.svelte';
  import { auth } from './lib/auth.svelte';
  import { syncManager } from './lib/sync.svelte';
  import AppHeader from './lib/components/AppHeader.svelte';
  import NavOverlay from './lib/components/NavOverlay.svelte';
  import Login from './lib/screens/Login.svelte';
  import Home from './lib/screens/Home.svelte';
  import CategoryGroups from './lib/screens/CategoryGroups.svelte';
  import GroupHeads from './lib/screens/GroupHeads.svelte';
  import ExerciseList from './lib/screens/ExerciseList.svelte';
  import ExerciseDetail from './lib/screens/ExerciseDetail.svelte';
  import CardioLogger from './lib/screens/CardioLogger.svelte';
  import MetricsEntry from './lib/screens/MetricsEntry.svelte';
  import MealLogger from './lib/screens/MealLogger.svelte';
  import MealHistory from './lib/screens/MealHistory.svelte';
  import Timeline from './lib/screens/Timeline.svelte';
  import Progress from './lib/screens/Progress.svelte';
  import ConfigScreen from './lib/screens/ConfigScreen.svelte';
  import CreditsScreen from './lib/screens/CreditsScreen.svelte';
  import RestTimerOverlay from './lib/components/RestTimerOverlay.svelte';
  import PtDrawer from './lib/components/PtDrawer.svelte';

  let ready = $state(false);
  let initError = $state('');

  onMount(async () => {
    try {
      // Best-effort: ask the browser to exempt this origin from storage
      // eviction under pressure. Installed PWAs can still have IndexedDB
      // (the local PouchDB database, including settings:device's saved
      // sync credentials) and localStorage (PBKDF2 unlock material,
      // auth.svelte.ts) cleared by the OS otherwise — which forces retyping
      // the credentials and a full re-sync from scratch. Not awaited (never blocks startup); silently a no-op
      // where unsupported, and Safari grants this automatically for
      // home-screen-installed PWAs instead of exposing the API at all.
      if (navigator.storage?.persist) {
        navigator.storage.persist().then((granted) => {
          if (!granted) console.warn('[storage] Persistent storage was not granted — local data may be evicted under storage pressure.');
        });
      }
      await seedIfNeeded();
      dbChanges.start();
      watchConflicts(db);
      await ptChat.init();
      await auth.init(await getDeviceSettings());
      ready = true;
    } catch (err) {
      initError = err instanceof Error ? err.message : String(err);
    }
  });

  // Replication is a layer on top of the app, not a condition for using it. It
  // starts as soon as the app is open (and unlocked, if that's required) and
  // stops while locked. It retries on its own — see sync.svelte.ts.
  $effect(() => {
    if (ready && auth.status === 'unlocked') {
      syncManager.start();
    } else {
      syncManager.stop();
    }
  });

  // Screens fetch "today" once in onMount; Svelte only re-renders on
  // reactive state changes, so if the app is left open (or just
  // backgrounded, not killed) across midnight, nothing naturally notices
  // the date changed — "Today" headers and today's logged data go stale
  // until something forces a remount. Watching for the day to roll over and
  // bumping this key remounts whatever screen is showing, which re-runs its
  // onMount and refetches fresh — same mechanism `{#key router.path}` below
  // already uses for navigation.
  let todayKey = $state(todayStr());

  function refreshTodayKey(): void {
    const now = todayStr();
    if (now !== todayKey) todayKey = now;
  }

  // Reopening the app or getting a network back is a good moment to reconnect
  // at once rather than waiting out the retry backoff.
  function resyncOnResume(): void {
    if (auth.status === 'unlocked') syncManager.restart();
  }

  onMount(() => {
    const onVisible = () => {
      refreshTodayKey();
      if (document.visibilityState === 'visible') resyncOnResume();
    };
    document.addEventListener('visibilitychange', onVisible);
    window.addEventListener('focus', refreshTodayKey);
    window.addEventListener('focus', resyncOnResume);
    window.addEventListener('online', resyncOnResume);
    // Also catches a day rollover while the app stays open and visible
    // (not just after backgrounding/refocusing).
    const interval = window.setInterval(refreshTodayKey, 5 * 60 * 1000);
    return () => {
      document.removeEventListener('visibilitychange', onVisible);
      window.removeEventListener('focus', refreshTodayKey);
      window.removeEventListener('focus', resyncOnResume);
      window.removeEventListener('online', resyncOnResume);
      window.clearInterval(interval);
    };
  });

  let route = $derived(parseRoute(router.path));
</script>

{#if initError}
  <main class="screen">
    <p class="error">Failed to initialise: {initError}</p>
  </main>
{:else if !ready || auth.status === 'checking'}
  <main class="screen">
    <p class="muted">Loading…</p>
  </main>
{:else if auth.status === 'locked'}
  <Login />
{:else}
  {#key `${router.path}:${todayKey}`}
    {#if route.name === 'home'}
      <Home />
    {:else if route.name === 'timeline'}
      <Timeline jumpToDate={route.jumpToDate} />
    {:else if route.name === 'progress'}
      <Progress focus={route.focus} />
    {:else if route.name === 'metrics'}
      <MetricsEntry />
    {:else if route.name === 'meal'}
      <MealLogger />
    {:else if route.name === 'meal-history'}
      <MealHistory />
    {:else if route.name === 'config'}
      <ConfigScreen openTemplateForm={route.openTemplateForm} openMarkerForm={route.openMarkerForm} />
    {:else if route.name === 'credits'}
      <CreditsScreen />
    {:else if route.name === 'category'}
      <CategoryGroups category={route.category} />
    {:else if route.name === 'group'}
      <GroupHeads category={route.category} group={route.group} />
    {:else if route.name === 'group-exercises'}
      <ExerciseList category={route.category} group={route.group} />
    {:else if route.name === 'muscle-exercises'}
      <ExerciseList category={route.category} group={route.group} muscleSlug={route.muscleSlug} />
    {:else if route.name === 'exercise'}
      <ExerciseDetail exerciseSlug={route.exerciseSlug} />
    {:else if route.name === 'cardio-log'}
      <CardioLogger modality={route.modality} />
    {:else}
      <main class="screen">
        <p class="muted">Page not found.</p>
        <button onclick={() => router.navigate('/')}>Go home</button>
      </main>
    {/if}
  {/key}
  <AppHeader />
  <RestTimerOverlay />
  {#if ptChat.enabled}
    <PtDrawer />
  {/if}
  <NavOverlay />
{/if}
