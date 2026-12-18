# GymNassa build diary

The design and decision log, kept from the original README: why things are
built the way they are, phase by phase. For installing and using the app, see
the [README](../README.md).

---

# GymNassa

Single-user, local-first fitness tracker. Installable PWA, data lives on the
phone in PouchDB/IndexedDB, later syncs to a self-hosted CouchDB over
Tailscale and talks to a local LLM server as an AI "PT". See the full
design spec for the complete plan; this README tracks what's actually built.

**Status: all 7 build-order steps complete** (cardio logger is a minimal
single-interval version, not the full multi-segment builder — the one
deliberate scope trim; see the changelog at the bottom for the full
phase-by-phase history). PWA shell, service worker precache, PouchDB setup,
seed data, and the settings singleton (step 1); the core interaction loop
(step 2): Home grid → category/group/muscle drill-down → exercise detail
with per-set logging → reverse-chronological Log feed, plus adding a custom
exercise on the fly; body metrics (step 3): weight/BP/resting-HR entry with
derived BMI, always-editable height, and the cardio logger using real
logged bodyweight; the Progress tab, templates, and rest timer (step 4): a
training heatmap, bodyweight/est.1RM/weekly-volume charts with goal and
event markers, named templates that pre-create today's log stubs from
Home, and a global rest timer with vibration/notification on completion;
sync + auth (step 5): HTTP Basic sync with credentials stored on the device,
an optional offline app lock (see "Sync credentials and app lock"), and live two-way
PouchDB↔CouchDB replication with a persistent status indicator; the PT
drawer (step 6): a slide-in chat backed by a local OpenAI-compatible server
over Tailscale, with a compact PouchDB context summary sent as the system
message, streaming responses, and chat history that persists and syncs
like everything else; and polish (step 7): the bottom nav bar is gone,
replaced by a persistent header (hamburger menu + rest timer indicator)
and a right-side nav overlay; the PT drawer moved to the right edge with a
teal accent and renders markdown; front/back muscle diagrams on exercise
detail; full JSON export/import (everything except device settings) plus per-collection
CSV export; a gym entry code with QR display; a tap-target/empty-state/OLED
pass; and a Docker deployment with env-configurable CSP. The app works with no
account and no server; CouchDB is only needed for sync (see "CouchDB setup").

## Sync credentials and app lock

Enter the sync URL, username and password once in Config. They are saved in
`settings:device`, which never syncs, and sent as HTTP Basic auth on every
request. There is no session cookie that can expire. Once saved, the password
is not shown again: Config says "Credentials saved", with a Change button.

Sync starts when the app opens. If it fails, the header says why ("Wrong
password", "Network can't be reached") and
it retries, waiting 2 seconds and doubling up to 5 minutes. A wrong password
waits the full 5 minutes, to avoid locking the account. Reopening the app or
regaining a network retries at once.

"Require unlock when opening" (Config, off by default) asks for the sync
password each time the app is opened. The check is against a PBKDF2 key on the
device, so it works offline.

**The trade-off.** The password is now stored on the device in plain text.
Anyone who can read the browser's storage (an unlocked phone with developer
tools, or script injected into the app) can read it and use it against the
sync server from anywhere. Before, only a PBKDF2 key and a short-lived cookie
were kept. It was accepted because the cookie kept expiring and sync stopped
without saying so. What limits the damage: the CouchDB user can reach only the
`gymnassa` database, the CSP blocks inline and third-party scripts, and the
phone's own encryption and screen lock protect the storage. The app lock
guards the screen, not the storage. Give this user a password used nowhere
else, and change it if the phone is lost.

Exports leave the password out, and import ignores `settings:device`, so a
file can't redirect the stored password to another server.

The decisions log further down records earlier phases, and its notes on
`_session` cookies and the login screen no longer apply.

## Sync conflicts: last write wins

When two devices change the same document before syncing, the version with the
newest `updatedAt` is kept and the others are deleted, so they don't come back.
[conflicts.ts](../src/lib/conflicts.ts) does this as changes arrive, after each
replication and at startup. There is no merge and nothing to click.

Anything the app creates by itself (muscles, seeded exercises, default settings
and notes) is dated 1970-01-01, so a real edit always beats a new device's
defaults. Untouched defaults from before this rule are treated the same way.

What this means in practice:

- **Whole documents win or lose.** Logging the same exercise on the same day on
  two devices keeps only the newer log; the sets on the other one are gone. The
  same applies to a day's body metrics (including resting HR readings) and to
  settings, which are one document.
- **Editing anything on a new device before its first sync** dates that whole
  document now, so it beats the server's copy. Let a new device sync first.
- **"Newest" means each device's own clock.** A device with a wrong clock can
  win or lose unfairly.
- **An edit beats a delete.** CouchDB keeps a live revision over a deleted one,
  so a document deleted on one device and edited on another comes back.

## Stack and decisions

The spec left a few choices open; here's what was picked and why.

- **Svelte 5 + TypeScript + Vite**, not React — smaller bundle for a
  mobile-first PWA, per the spec's stated preference.
- **PouchDB (`pouchdb-browser` + `pouchdb-find`)** over IndexedDB is the
  only datastore the app talks to. CouchDB replication doesn't exist yet
  (that's step 5); until then everything is local-only, which is also how
  the app stays fully offline-capable from day one.
- **`vite-plugin-pwa`** (Workbox, `generateSW` mode) for the manifest and
  precaching service worker. Workbox only runs at build time — nothing at
  runtime depends on a CDN.
- **No webfonts vendored yet.** The design calls for a condensed/heavy
  display face and a neutral body face; rather than pick and license one
  before it's needed, the app currently uses system font stacks. Swap
  `--font-display`/`--font-body` in [src/app.css](../src/app.css) when real
  faces are chosen — they must be self-hosted per the no-runtime-CDN rule.
- **App icons are generated, not designed.** [scripts/generate-icons.mjs](../scripts/generate-icons.mjs)
  draws a simple dumbbell mark in the Push/ember accent colour directly to
  PNG (no image libraries available offline). Replace with real artwork
  whenever that exists; re-run the script if the placeholder mark itself
  needs to change.
- **Exercise/muscle queries use `allDocs` key ranges, not `db.find`.**
  `pouchdb-find`'s `find()` silently defaults to CouchDB's `limit: 25` when
  none is given — for a ~67-exercise, ~34-muscle library that would
  silently truncate results. IDs are prefixed by type specifically so a
  plain `allDocs({startkey, endkey})` range scan works; see `allByType` in
  [src/lib/db/index.ts](../src/lib/db/index.ts). Mango indexes are still
  created for genuinely filtered queries later (logs by date range, by
  exercise) — see `ensureIndexes`.
- **Log doc IDs are `log:{date}:{exerciseSlug}`**, not the fuller
  `log:{isoTimestamp}:{exerciseSlug}` shown in one of the spec's own
  examples. A deterministic per-day-per-exercise ID is what makes each "Log
  set" tap a plain append-and-upsert by ID instead of a query, and the
  date-first prefix still gives cheap day-range scans (`getLogsForDate`) and
  reverse-chronological pagination (`getLogPage`) via `allDocs`.
- **No router library.** A ~60-line hand-rolled History API router
  ([src/lib/router.svelte.ts](../src/lib/router.svelte.ts)) covers the whole
  route table; pulling in a SPA router felt like overkill for nine routes.
  It also relies on `vite-plugin-pwa`'s existing `navigateFallback:
  '/index.html'` (from step 1) to keep client-side routes working offline.
- **Exercise logging is per-set, not "fill in a list then hit Complete".**
  There's no separate "complete" step: the exercise detail screen shows one
  editable "next set" row (weight/reps/RPE) next to a single "Log set"
  button, and every tap appends that set to today's log immediately.
  Weight/reps carry over between taps (prefilled from the last set, or from
  standard weight / rep-range minimum on the first set of the day) so
  identical back-to-back sets need zero retyping. This replaced an earlier
  "expand a set list, then tap Complete" design that turned out to be more
  taps than it needed to be.
- **PB = best set by estimated 1RM, not heaviest weight**, and it only ever
  moves up. Each `logSet` call compares the new set's Epley estimate against
  the stored PB's own estimate and updates it if beaten — normalising
  weight/rep trade-offs instead of tracking max weight regardless of reps.
  Removing a set (undoing a mis-entry) never rolls a PB back down, even if
  that set was the one that set it; recomputing the true historical best
  would mean scanning all past logs for one "undo a typo" affordance, which
  isn't worth it for a single-user app.
- **A minimal cardio session logger, not the full interval builder.**
  Treadmill/bike/stairmaster are genuinely a different shape from
  weight×reps exercises (spec 4.4's `cardio:*` doc, not `exercise:*`), so
  they're logged through [CardioLogger.svelte](../src/lib/screens/CardioLogger.svelte):
  modality + one speed/duration entry → MET-based kcal estimate. The
  multi-interval builder (several speed/time segments in one session) is
  still deferred. Cardio doc ids are `cardio:{isoTimestamp}-{randomSuffix}`
  — timestamp alone isn't unique (millisecond resolution), which a
  same-millisecond double-save caught during testing.
- **"+ Add exercise"** at the bottom of every exercise list
  ([ExerciseList.svelte](../src/lib/screens/ExerciseList.svelte)) creates a new
  `exercise:*` doc tagged with whatever muscle you were browsing — name and
  equipment only. Full editing (secondary muscles, etc.) is still the later
  exercise-editor phase; this just removes the "the seed library doesn't
  have it" dead end.
- **A logged set needs a real weight and rep count — 0 of either is
  rejected**, both in the UI (disabled button + inline hint) and in
  `logSet()` itself (throws), so the rule holds regardless of caller. That
  also blocks the old "0kg = bodyweight" convention, which is why bodyweight
  exercises get a **"Use bodyweight" quick-fill** button next to the weight
  field instead ([ExerciseDetail.svelte](../src/lib/screens/ExerciseDetail.svelte))
  — shown only for `equipment: 'bodyweight'` exercises, once a weight has
  actually been logged via body metrics.
- **BMI is always derived, never hand-entered**: `computeBmi(weightKg,
  heightCm)` in [queries.ts](../src/lib/db/queries.ts), rounded to 1 decimal.
  Height lives in the settings singleton, and [MetricsEntry.svelte](../src/lib/screens/MetricsEntry.svelte)
  keeps it permanently editable on that same screen rather than hiding it
  after the first save — an original "only ask once" design turned out to
  be a dead end for fixing a typo or a real change, since there's no
  Settings screen yet to edit it elsewhere. `updateSettings()` never had a
  one-time restriction itself; that was purely a UI gate that's now gone.
- **Cardio kcal estimates now require a real logged weight — no silent
  default.** `estimateKcal()`'s `bodyWeightKg` param was a defaulted
  placeholder (75kg) until body metrics existed to provide a real number;
  it's now a required argument (compiler-enforced), and
  [CardioLogger.svelte](../src/lib/screens/CardioLogger.svelte) shows a "Log
  your weight first" prompt linking to `/metrics` instead of estimating off
  a made-up number when `getLatestWeightKg()` returns null.
- **One `metric:{date}` doc per day**, mirroring the log doc's upsert
  pattern for weight/height/BP — re-entering today's values updates the same
  doc rather than creating a duplicate. Timeline and Home's "Today" strip
  both merge it in alongside exercise logs and cardio sessions.
- **Timeline's day header counts exercises, not sets.** It originally summed
  every logged set across the day (spec 5.5's example literally says "4
  sets"), but that read as confusing/redundant next to each entry's own
  "2×6 @ 20kg" set detail — a day with 2 exercises at 2 sets each showed
  "4 sets" with nothing indicating it was 2 different exercises. The header
  now counts distinct exercises logged that day (`day.exerciseCount`,
  [Timeline.svelte](../src/lib/screens/Timeline.svelte)) — e.g. "2 exercises ·
  25 min cardio · 80.0 kg" — leaving the per-set breakdown to each entry.
- **Home's "Today" strip is newest-first**, not append-order. `entries.sort`
  compares `sortKey` (each item's `updatedAt`) descending.
- **Resting HR is an appendable log, not a single overwritten value like
  weight/BP.** `MetricDoc.restingHr` is `number[]`; `addRestingHrReading()`/
  `removeRestingHrReading()` in [queries.ts](../src/lib/db/queries.ts) append
  and remove readings the same way `logSet`/`removeLoggedSet` do for
  exercise sets, and [MetricsEntry.svelte](../src/lib/screens/MetricsEntry.svelte)
  gives HR its own "Add to log" button, separate from the Save button for
  weight/height/BP. `saveMetric()` always preserves whatever HR readings
  already exist rather than overwriting them, and `addRestingHrReading()`
  creates today's metric doc on the fly (carrying forward the latest known
  weight/height) if HR is logged before weight ever is.
- **Fixed: "Today" going stale if the app is left open across midnight.**
  Every screen fetches "today"'s data once in `onMount`; Svelte only
  re-renders on reactive state changes, so if the PWA is backgrounded (not
  killed) or just left open overnight, nothing on its own notices the date
  changed — labels and "today" queries silently keep showing the previous
  day until something forces a refetch. `todayStr()`/`formatDateHeading()`
  themselves were already correct (verified against a mocked system clock,
  including a midnight crossing) — the bug was the missing trigger, not the
  date math. [App.svelte](../src/App.svelte) now watches for the day to change
  (`visibilitychange`, `focus`, and a 5-minute interval as a backstop for
  staying open through midnight while visible) and bumps a `todayKey` that's
  folded into the existing `{#key router.path}` remount block, so every
  screen re-mounts and refetches fresh exactly like a real navigation would.
- **Fixed: the app got stuck on "Loading…" after the `restingHr` schema
  change above.** Any metric doc saved before that change (weight/BP logged
  with HR left blank, which is exactly what testing the previous round would
  have produced) persisted with `restingHr: null` — the old shape. New code
  assumed `restingHr` was always an array; `formatMetricSummary` calling
  `.length` on that stored `null` threw while Home was rendering the Today
  list, which is what left the screen stuck showing "Loading…" (the
  underlying `loading` flag did flip to `false` — the render that would have
  replaced the loading state crashed partway through instead). Reproduced
  directly against the real query functions with a hand-written legacy-shape
  doc before fixing it. Fix: `getMetric()`/`getRecentMetrics()` in
  [queries.ts](../src/lib/db/queries.ts) now normalize `restingHr` on every
  read — `null` or a stray legacy number both become `[]`/`[n]` — so
  everything downstream can keep assuming the array shape unconditionally,
  and a doc self-heals into the new shape the next time it's saved. This is
  the general pattern worth remembering for future schema changes on data
  that might already be persisted in someone's real database: normalize on
  read rather than assuming fresh-install shape.
- **Charts are hand-rolled SVG, no charting library.** Consistent with the
  zero-extra-runtime-dependency stance since step 1 (spec also explicitly
  allows this). [src/lib/charts/](../src/lib/charts/) has three primitives
  (`LineChart`, `StackedBarChart`, `Heatmap`) built per the project's
  dataviz skill: 2px lines, tap-based tooltips instead of hover (this is a
  touch app), recessive muted gridlines, and a legend wherever ≥2 series
  share a chart. One axis only — the bodyweight chart shows BMI as a
  per-point tap label rather than a second y-scale, since a dual-axis chart
  is a hard no per that skill's rules.
- **The category palette (from spec section 6) fails automated
  colour-vision-deficiency validation** on the legs/cardio pair (ΔE 4.0,
  below the floor). Rather than redesign the app's established 5-colour
  identity — used everywhere since step 1 — as a side effect of building
  charts, the heatmap adds secondary encoding instead: a day trained in
  exactly one category gets a solid fill, two categories get a diagonal
  split (not a blended colour), and three or more get a distinct neutral
  bright fill. None of the three states rely on distinguishing two
  similar-but-different hues from each other.
- **Weekly volume's bar height = total sets, and cardio sessions count as 1
  unit each.** The spec allows either total sets or total kg, whichever is
  simpler — sets is simpler here, but cardio sessions (interval-based,
  `cardio:*` docs) don't have "sets" at all, so each logged session
  contributes 1 unit to that week's cardio segment. Documented in
  [progress.ts](../src/lib/progress.ts) alongside the rest of the chart
  view-model builders (kept separate from queries.ts's I/O, same split as
  cardio.ts's MET math).
- **`Omit<ProgressMarker, 'id'>` doesn't distribute over the union** — a
  genuine TypeScript gotcha caught by `svelte-check`: `Omit` over a union
  type collapses to only the fields common to every member, so it silently
  drops `GoalMarker.metric`/`EventMarker.date`. Fixed by spelling out
  `Omit<GoalMarker, 'id'> | Omit<EventMarker, 'id'>` explicitly in
  `addMarker()`'s parameter type instead.
- **Template "quick start" pre-creates empty log stubs**
  (`completed: false, sets: []`), not fully-completed entries — spec 4.6
  wants them "ready to fill in," and starting the same template twice must
  not duplicate an exercise that already has real sets logged. Stubs are
  filtered out of every aggregate view (`getLogsForDate`, `getLogPage`) so
  an unfulfilled stub never shows up as a false "Completed" entry in Home's
  Today strip or the Log feed — they only become visible once a real set is
  logged, at which point they're indistinguishable from any other log doc.
  `getLogPage`'s pagination cursor still walks the *unfiltered* doc
  sequence so paging stays correct; only the returned page's contents are
  filtered, meaning a page can come back with fewer than the nominal page
  size if it contained untouched stubs.
- **The rest timer is a module-level singleton** ([restTimer.svelte.ts](../src/lib/restTimer.svelte.ts)),
  not component state, specifically so it survives navigating away from the
  exercise screen and back (spec 5.3) — a Svelte component's own state is
  gone once unmounted, but a module import isn't re-evaluated on
  navigation, only on a full reload (where losing timer state is
  explicitly acceptable). The countdown is computed from an absolute end
  timestamp on every 250ms tick rather than decremented per-tick, so it
  can't drift. Notification permission is requested once, lazily, on the
  first actual timer start — never blocking, per spec. It also remembers
  which exercise/name it was started from (`restTimer.exerciseSlug`/
  `exerciseName`), so the running-timer indicator is tappable from anywhere
  in the app and jumps straight back, labelled "Back to {exercise}" rather
  than a bare countdown. Originally its own full-width bar fixed to the
  top of the screen, placed there (rather than as a small pill near the
  since-removed bottom nav) because that put it close enough to the nav
  buttons that taps could land ambiguously between the two. Phase 7 folded
  it into [AppHeader.svelte](../src/lib/components/AppHeader.svelte) as a
  chip next to the hamburger icon instead of keeping it as a second bar,
  once the bottom nav (and the ambiguous-tap-target problem that motivated
  the original full-width bar) was gone.
- **Tapping a heatmap day jumps into the Log feed at that date** via a new
  `/timeline/{date}` route segment. Since logs are paginated
  reverse-chronologically, [Timeline.svelte](../src/lib/screens/Timeline.svelte)
  keeps requesting further pages until the target date is covered (or runs
  out), then scrolls that day's section into view — cheap for a personal
  history size, and it reuses the exact same pagination cursor as normal
  "Load more" scrolling.
- **The plaintext password is never persisted, anywhere — not even
  briefly.** [auth.svelte.ts](../src/lib/auth.svelte.ts) uses it exactly
  twice, in memory, per login attempt: once to POST it to CouchDB's
  `_session` endpoint (the browser then holds the resulting session cookie
  itself — our code never touches or stores it), and once to derive a
  PBKDF2 key that gets compared/stored instead of the password. This also
  shapes how replication authenticates: rather than keep the password
  around to send as HTTP Basic Auth on every replication request, the
  remote PouchDB handle is constructed with a `fetch` wrapper forcing
  `credentials: 'include'`, so it rides on whatever CouchDB session cookie
  the browser already has. The practical consequence: if that cookie
  expires server-side before the next login, replication quietly stops
  (status drops to `offline`/`pending`) until the next successful
  login/"Test connection" refreshes it — never a forced re-login, since the
  *local* session (see below) is entirely independent of the CouchDB
  cookie's lifetime.
- **[authCore.ts](../src/lib/authCore.ts) holds every bit of auth logic that
  doesn't touch Svelte state** (PBKDF2, base64/timing-safe helpers,
  localStorage read/write, the `_session`/test-connection fetches);
  [auth.svelte.ts](../src/lib/auth.svelte.ts) is just a thin reactive `Auth`
  class wrapping it. Same split as `restTimer.svelte.ts`'s countdown math
  from earlier phases, for the same reason: a file using Svelte 5 runes
  (`$state`) can only run through the Svelte compiler, so pure logic that
  needs direct unit tests (this project's `.mts` scratch-verification
  scripts, run via plain `tsx`, no browser) has to live somewhere runes
  aren't — otherwise the only way to exercise it at all is a full browser
  session.
- **Two independent sessions, not one.** The local "is the UI unlocked"
  session (30 days, chosen since the spec doesn't pin an exact duration —
  long enough to not be an annoyance on a personal device, short enough
  that "expired" stays meaningful) is stored in `localStorage` and checked
  entirely offline via the PBKDF2 key. CouchDB's own session cookie is
  separate, managed by the browser, and only matters for replication. This
  is why airplane-mode unlock works at all: unlocking the app UI was never
  waiting on the network to begin with.
- **First login must be online — there's no way around it.** Offline
  unlock verifies a password against a key derived from a *previous*
  online login; with nothing to compare against yet, `auth.login()`
  returns a clear error rather than silently letting anyone in. The Login
  screen surfaces this directly ("First login needs a connection to your
  sync server").
- **The login screen can configure the sync server itself**, not just
  username/password — otherwise there'd be no way to reach Config (which
  is *behind* the login gate, like every other route) to enter the CouchDB
  URL in the first place. [Login.svelte](../src/lib/screens/Login.svelte)
  shows a URL field whenever `settings.couchDbUrl` is still empty, and
  saves it to the settings singleton on submit.
- **The dev CSP `<meta>` tag takes extra origins from `DEV_CSP_CONNECT_SRC`**, not pinned
  to the specific hostnames the spec asks for. A meta tag is static HTML
  baked in at build time; it can't be updated based on what someone later
  types into Config's sync-URL field without either a build-time env var
  (fragile for a single build artifact meant to be reused by one person
  who already knows their own hostnames) or a JS-inserted meta tag after
  the fact (unreliable across browsers and can only add restrictions, not
  usefully repoint an existing wildcard). The mechanism that actually *can*
  know the real hostname reliably is the nginx config at deploy time — see
  "CouchDB setup and production headers" below for the exact header to
  set. The meta tag stays as the dev-time fallback it's been since step 1.
- **Sync conflicts were first only logged.** Now resolved by last write wins;
  see "Sync conflicts" near the top.
- **The sync status indicator doesn't trust PouchDB's `paused` event on its
  own.** PouchDB can fire `paused` with no error even when the remote is
  completely unreachable (CSP-blocked, DNS failure, connection refused) —
  it treats a hard-failed initial checkpoint/changes request as "nothing to
  sync" rather than propagating it, which made the indicator briefly claim
  "Synced" while fully offline. [sync.svelte.ts](../src/lib/sync.svelte.ts)
  tracks real reachability at the network layer instead, via the same
  custom `fetch` already used to attach the session cookie: a resolved
  fetch marks the remote reachable, a rejected one marks it unreachable and
  sets the status directly. `paused` with no error only counts as "synced"
  when that reachability flag is actually true.
- **Screens re-fetch on local db changes, not just on their own mount.**
  Home, Timeline, and Progress each fetched their data once in `onMount`;
  that's fine for changes they themselves write, but a doc landing via
  CouchDB replication has no calling screen to notify anyone. Navigating
  away and back "fixed" it only because `App.svelte`'s `{#key router.path}`
  remounts the destination screen. [liveQuery.svelte.ts](../src/lib/db/liveQuery.svelte.ts)
  bridges PouchDB's own `db.changes({live:true, since:'now'})` feed into a
  `$state` counter (debounced 250ms, since a first-sync replication pass
  can land many docs at once); those three screens key their fetch off it
  in an `$effect` instead of `onMount`. Screens with in-progress user input
  (ExerciseDetail, CardioLogger, MetricsEntry, etc.) deliberately don't
  subscribe — remounting mid-entry would blow away whatever the user is
  typing, and nothing about those screens needs live updates from replication
  the way a passive display does.
- **PT drawer state lives in a module singleton, not a component.**
  [chat.svelte.ts](../src/lib/pt/chat.svelte.ts) holds messages, open/closed,
  streaming text, and reachability outside any one component's lifecycle —
  the same pattern as `auth.svelte.ts`/`sync.svelte.ts`. `PtDrawer.svelte` is
  mounted once in `App.svelte`, outside the `{#key router.path}` block, so
  navigating around the app (or the drawer closing) never remounts it and
  never drops an in-flight streamed reply.
- **Closing the drawer doesn't cancel an in-flight reply.** The fetch keeps
  streaming in the background; the finished reply still gets saved and shows
  up next time the drawer opens. Only `isOpen` changes on close — there's no
  reason to throw away tokens the server already sent just because the panel
  isn't visible.
- **The context summary is plain formatted text, not real tokenization.**
  Spec 5.7 asked for "~1500 tokens max"; that was raised to ~3500 (a
  character cap in [context.ts](../src/lib/pt/context.ts)) after the PT couldn't
  see the user's height. It now carries everything entered about the user
  (profile, body measurements, goals, templates, favourites, exercise names),
  with history still windowed. It needs a 16384-token context window on the
  server (see "PT drawer (AI personal trainer)"). Sync credentials, the gym door code and server addresses are left out.
- **1RM deltas use each exercise's full history, not just the training
  window.** The "recent training" section only *lists* the last 4 weeks of
  sessions, but the delta shown for each is against the true previous
  session (via `getLogsForExercise`, already used by the Progress chart)
  even if that session falls just outside the 4-week window — otherwise an
  exercise trained exactly once in the last 4 weeks would never show a
  trend at all.
- **"Last 10 chat turns" is read as the last 10 messages**, user and
  assistant entries both counting, not 10 full user+assistant pairs (which
  would be 20 messages). Chosen as the more conservative reading given the
  context summary already consumes a good chunk of the prompt budget.
- **Swipe-to-close goes toward the edge the drawer opened from (left),
  not "right."** The spec says "swiping the drawer right... closes it," but
  for a drawer anchored to and opening from the left edge, every mainstream
  implementation (Android nav drawers, Material, etc.) closes it by
  dragging it back toward that same edge — i.e. left, retracting it the way
  it came. A rightward drag on an already-open left drawer has no
  established "push it further open" vs. "close it" meaning to hang a
  gesture off. Implemented the conventional direction; flip is a one-line
  change in [PtDrawer.svelte](../src/lib/components/PtDrawer.svelte) if the
  literal spec wording was intended instead.
- **Swipe gestures are threshold-based (snap open/closed), not a
  finger-following drag.** A live drag would need to track a partial
  `transform: translateX()` synced to touch position, cancel cleanly on a
  released gesture that didn't cross the threshold, and interact correctly
  with the CSS transition — meaningfully more state for a purely cosmetic
  improvement over "past N px in the right direction, animate open/closed."
- **The PT uses the OpenAI-compatible API, not Ollama's own.** It works with
  more servers, at one cost: the context window can't be set per request any
  more, so it has to be set on the server.
- **LLM requests never send `credentials: 'include'`.** The only auth is the
  optional API key, sent as a Bearer token and only to the server it was saved
  for. There's no session cookie to attach.
- **No default server URL or model.** Both depend on the user's own machine.
  An existing install keeps the URL and model it had.

### Phase 7 (polish, nav overhaul, final features)

- **Both the nav overlay and the PT drawer live on the right edge, but only
  the nav overlay opens by edge swipe.** Spec 7 asks for the hamburger menu
  to be swipe-openable from the right edge *and* for the PT drawer to move
  to the right edge — but a single physical gesture can't disambiguate
  which of two right-anchored panels the user meant to open. The PT
  drawer's own handle stays a tap-only quick-access shortcut (the spec's
  own words: "doesn't require opening the hamburger menu first"), while
  the edge swipe is bound to the nav overlay, matching how the spec
  introduces the hamburger first as the primary new navigation surface.
  Closing by swiping back toward the edge works for both, once open. See
  [edgeSwipe.ts](../src/lib/edgeSwipe.ts) (`allowOpenBySwipe`) for where this
  is actually decided, and [PtDrawer.svelte](../src/lib/components/PtDrawer.svelte)
  for the reasoning inline.
- **Nav overlay and PT drawer state modules never import each other.**
  Both [navOverlay.svelte.ts](../src/lib/navOverlay.svelte.ts) and
  `chat.svelte.ts` stay independent — mutual exclusion ("opening one closes
  the other") is handled at each call site (`AppHeader`'s hamburger button,
  `NavOverlay`'s PT link and edge-swipe handler, `PtDrawer`'s handle),
  which already has both in scope. Cross-importing them for this would
  create a circular import between two singletons for no real benefit.
- **The rest timer indicator became a header chip, not a second bar.**
  Phase 4 gave it its own full-width bar above the (now-removed) bottom
  nav; with the bottom nav gone and a persistent header taking its place,
  the timer fits naturally as a chip next to the hamburger icon instead of
  needing a bar of its own — one less fixed element competing for
  screen-top space.
- **Markdown parser: snarkdown, not marked.** It covers exactly the spec's
  minimum list (bold, italic, lists, headings, code, line breaks) and
  nothing else, at ~1KB — marked is far more capable (tables, footnotes,
  custom renderers) but none of that is needed for PT chat bubbles, and
  more surface area is more to sanitise. DOMPurify sanitises the resulting
  HTML regardless of what snarkdown itself does or doesn't escape — that's
  the actual security boundary for LLM output, not an implementation
  detail to trust.
- **Export strips `_rev`, import re-attaches the target's current one.**
  A `_rev` from before a wipe means nothing to PouchDB on the other side —
  writing it unchanged would 409 against a doc that doesn't exist yet.
  [exportImport.ts](../src/lib/exportImport.ts) always exports without
  `_rev`, and on import looks up whatever `_rev` the *target* database
  currently has for each id (via one `allDocs()` call, not one `get()` per
  doc) so the write lands as a real update instead of a conflict — this is
  also exactly what makes "warn that it will overwrite existing data" true
  and not just a formality.
- **CSV export is four separate files, not a zip.** The spec offers
  either; bundling a zip client-side means either a new dependency
  (`jszip`) or hand-rolling DEFLATE, for a feature that's a read-only
  spreadsheet convenience, not the backup path (that's JSON). Four
  small downloads triggered with a short stagger between them avoids
  browsers silently dropping a rapid burst of simultaneous downloads.
- **Muscle diagram shapes are generated from a coordinate table, not
  hand-authored path data.** The taxonomy (`seedData/muscles.ts`) commits
  to ~60 stable svgIds across two views; [muscleDiagram.ts](../src/lib/muscleDiagram.ts)
  stores each as `(cx, cy, rx, ry)` and derives the actual bezier `<path>`
  `d` string from that at render time. The rendered elements are still
  genuine `<path>`s with the exact ids the taxonomy expects — this is just
  a far more maintainable way to produce that many of them than pasting
  raw path data, and it's what makes the "clean and functional over
  detailed" simplified art style tractable at all in the time available.
  It's original artwork for this project (see the Credits screen), not
  sourced externally, so there's no licence to attribute.
- **Highlight colour uses `color-mix()` for the secondary/muted variant**
  rather than a second hand-picked colour per category — `color-mix(in
  srgb, var(--highlight-color) 45%, var(--color-surface))` derives a
  dimmed version of whatever category colour is passed in, so adding a
  category later never means remembering to also add its muted variant.
- **Gym code icon simply doesn't render when no code is set** (the spec's
  other option — prompting to set one in Config — would need an extra UI
  state for a case that's just "you haven't used this feature yet").
- **The gym code overlay closes on the mobile back gesture, not just
  tap/Escape**, via the standard technique of pushing one dummy history
  entry on open and treating the resulting `popstate` as a close rather
  than a real navigation — the router's own `popstate` listener just
  re-reads the (unchanged) path when this fires, so it's a no-op for it.
- **nginx's CSP `connect-src` is templated via env vars, not baked in at
  build time.** [nginx/default.conf.template](../nginx/default.conf.template)
  uses nginx's own built-in `envsubst`-on-templates entrypoint mechanism
  (`/etc/nginx/templates/*.template` → `/etc/nginx/conf.d/` at container
  start) rather than a custom entrypoint script — it only substitutes
  variables that are genuinely set in the environment, so nginx's own
  runtime variables (`$uri`, `$host`, …) are never touched. Verified by
  rendering the template with `envsubst` directly and confirming both the
  CSP header and the `$uri` directives came out correct (Docker itself
  wasn't available to actually build/run the image in this environment —
  see the Docker section below for what's unverified).

**Phase 7 follow-up refinements** (user feedback after the initial build):

- **The PT handle is a free-floating, draggable circular button, not an
  edge-anchored pill.** A fixed edge position could sit directly over
  content, or right where the nav overlay's own edge-swipe zone lives, with
  no way to move it. [PtDrawer.svelte](../src/lib/components/PtDrawer.svelte)
  tracks a genuine drag (pointer events, 6px movement threshold to
  distinguish a drag from a tap) and remembers the chosen position in
  `localStorage` (device-local UI preference, not synced PouchDB data —
  same rationale as everything else in `localStorage` in this app). The
  edge-swipe-to-close-the-open-drawer gesture is unaffected — that's about
  the drawer panel itself, which is still anchored to the right edge; only
  the closed-state handle moved.
- **Muscle diagram labels are per-name, not per-shape**, and only for
  shapes that are actually highlighted for the current exercise — a
  bilateral pair (e.g. "Lats" left+right) gets one label, not two, and the
  non-highlighted muscles in the same region stay unlabelled to keep the
  diagram from turning into a wall of text. A region with nothing
  highlighted at all doesn't render — [MuscleBodySvg.svelte](../src/lib/components/MuscleBodySvg.svelte)
  decides this itself from its own props, so `ExerciseDetail.svelte`
  doesn't need to duplicate that logic. (This paragraph originally
  described a front/back whole-body pair, stacked full-width; superseded
  by the zoomed per-region redesign below — the labelling/auto-hide
  behaviour itself carried over unchanged, only "view" became "region.")
- **"Long head"/"Short head" get their muscle group prefixed** ("Biceps —
  Long head") in the ranked list below the diagram, since bare "Long head"
  is ambiguous between biceps and triceps — but not on the diagram labels
  themselves, where space is tighter and the colour/position already
  disambiguates. The heuristic (`muscleLabel()` in ExerciseDetail.svelte)
  only prefixes when the muscle's own name doesn't already say enough
  (e.g. "Mid chest" needs no "Chest —" prefix).
- **The ranked "most to least engaged" list is exactly primary-then-
  secondary order**, not a finer per-muscle score — the taxonomy only ever
  distinguishes those two levels (spec 4.1), so that's the actual ceiling
  on how precisely "engagement" can be ranked from the data that exists.
- **Body-metric units are a display/input-boundary conversion, not a
  storage-format change.** Every doc still stores `weightKg`/`heightCm` in
  kg/cm exactly as before — `weightUnit`/`heightUnit` in Settings only
  affect what [units.ts](../src/lib/units.ts) shows and what MetricsEntry
  reads input as, converting back to kg/cm before every `saveMetric`/
  `updateSettings` call. This means sync, charts, BMI math, and every
  existing doc are completely unaffected regardless of what unit is
  selected — the alternative (storing the user's chosen unit) would have
  meant migrating stored data and touching every consumer of `weightKg`.
- **Scoped to body metrics specifically — exercise/plate weights (PB, set
  weight, est. 1RM) stay kg-only.** `formatWeight` (kg-only) and the new
  `formatBodyWeight`/`formatHeight` (unit-aware) are deliberately separate
  functions in separate files for this reason; a plate is always kg or lb
  by what's stamped on it, never stone, and mixing the two conventions in
  one input would be more confusing than helpful.
- **Stone and feet/inches get paired sub-fields (Stone+Lb, Feet+Inches),
  not a single decimal number.** A UK user thinks in whole stone plus a
  lb remainder, not "12.64 stone" — same for feet/inches. Kilograms,
  pounds, and metres stay single decimal fields, since decimal input is
  already the natural way to think in those units.
- **Found and fixed a real concurrency bug in `updateSettings` while
  testing this**: it was a plain read-modify-write with no conflict
  handling, so two calls fired close together (e.g. changing both the
  weight and height unit dropdowns back-to-back) could race — the second
  write's `_rev` would no longer match after the first one landed, PouchDB
  would reject it with a 409, and that change would silently vanish (the
  UI never surfaced the rejected promise). Now retries by re-reading the
  current doc and reapplying the same patch on conflict, up to 5 attempts
  — see [queries.ts](../src/lib/db/queries.ts). This wasn't a new bug from
  this phase's schema changes; it's been the shape of every Config save
  path since Settings was introduced, just not previously triggered by two
  near-simultaneous writes in testing.

**Second round of follow-ups** (bug report + a request to redesign the muscle diagram entirely):

- **Fixed a real bug: tapping the PT handle didn't always open the drawer.**
  The previous version opened the drawer from inside the pointerup handler
  itself — reasonable in principle, but pointer event delivery has known
  edge cases across browsers/devices (capture handoff, `pointercancel`
  firing instead of `pointerup`, etc.), and there was no fallback if any of
  that misfired. It now opens via the button's native `click` event
  instead — the one activation signal every platform (mouse, touch,
  keyboard Enter/Space, assistive tech) reliably delivers — and pointer
  events are only used to track the drag itself, setting a `justDragged`
  flag that makes the click handler skip opening when the pointer sequence
  was actually a drag. Verified with both a synthetic mouse click and a
  raw CDP touch event (`Input.dispatchTouchEvent`), not just the drag
  gesture test from before.
- **Muscle diagrams were redesigned from whole-body to zoomed per-region
  illustrations** after feedback that the whole body (even labelled) made
  individual regions too small to read, especially for a single-limb
  exercise like a curl — a screenshot of a flexed-arm reference (deltoid/
  biceps/triceps/flexors/extensors all visible on one illustration) was
  provided as the target. [muscleDiagram.ts](../src/lib/muscleDiagram.ts) now
  has five region tables (arm, leg, chest, back, core) instead of a
  front/back whole-body pair; `MuscleBodySvg.svelte` takes a `region` prop
  and looks up that region's shapes and a tightly-cropped `viewBox`
  instead of a fixed whole-body canvas. A single-limb region (arm, leg)
  intentionally overlaps its left/right shape pair at one spot — there's
  one illustrated limb standing in for both sides, not two limbs side by
  side — while the torso regions (chest, back, core) mirror left/right
  across the midline as before. `ellipsePath()` gained an optional
  `rotation` parameter so a muscle's ellipse can follow its limb's actual
  direction (e.g. the forearm's diagonal in the flexed-arm pose) instead
  of always sitting axis-aligned.
- **Each region's `viewBox` was computed, not eyeballed** — a small script
  walked the shape table computing the true rotated bounding box of every
  ellipse (half-width `= rx·|cosθ| + ry·|sinθ|`, half-height the
  complementary form) plus padding, rather than guessing round numbers.
  The first pass under-padded it and a couple of long labels (e.g.
  "Vastus lateralis") clipped past the left edge — caught via an actual
  rendered screenshot, not just eyeballing the coordinate data, and fixed
  by widening the padding used in that computation.
- **A region still shows its full extent (lit and unlit muscles both),
  not just a crop around whatever's highlighted for the current
  exercise.** A tighter per-exercise crop was considered and rejected —
  it would lose the spatial context that's the actual point of a region
  view (seeing where a muscle sits relative to its neighbours, matching
  what the reference image itself shows: the whole arm, not a crop of
  just the flexed part). An unlit muscle in an otherwise-lit region is
  deliberately still there, just dim.
- **The whole "Muscles worked" section is now collapsed by default**, a
  single toggle button showing just a count (e.g. "Muscles worked (3)").
  Most visits to this screen are "log a set," not "study the anatomy," and
  a multi-region exercise (e.g. a squat showing both leg and core) is
  tall enough stacked that it shouldn't be competing with the logging UI
  by default — expanding it is one tap away.

**Third round of follow-ups** (PT handle needing two presses after being
dragged; nav reorder; Config spacing and headings):

- **Fixed the PT handle's double-press bug for real.** The previous fix (a
  `justDragged` boolean cleared by a fixed 400ms `setTimeout`) still failed:
  a genuine follow-up tap made within that window got swallowed along with
  the drag's own trailing click, because a boolean has no way to tell "this
  click is still part of the same gesture" apart from "this is a new,
  separate tap that just happens to be quick." The fix replaces the flag
  with a `lastDragEndTime = performance.now()` timestamp, compared against
  a 150ms window *at the moment each click actually fires*, in
  [PtDrawer.svelte](../src/lib/components/PtDrawer.svelte). Verified with a
  CDP touch-event test that reproduces the exact reported sequence (drag
  the handle, wait ~200ms, single tap) and confirms the drawer opens on
  that first tap.
- **PT moved out of the pinned bottom slot in the nav overlay, Logout took
  its place.** [NavOverlay.svelte](../src/lib/components/NavOverlay.svelte)'s
  PT link became a normal-flow item right after Config instead of being
  pinned to the bottom via `margin-top: auto`; a new Logout button (calling
  the existing `auth.logout()`) took over that pinned-bottom spot instead.
- **Config's `.field` class was missing `margin-bottom` entirely**, so a
  field's input butted directly against whatever followed it — most
  visibly the Sync card's password field against its Test
  Connection/Save button row, but the same gap-of-zero affected every card
  with a trailing field (Units, AI Personal Trainer). One shared CSS fix
  in [ConfigScreen.svelte](../src/lib/screens/ConfigScreen.svelte) covers all
  of them at once, since they share the same layout class.
- **All Config `<h2>` headings capitalised to Title Case** ("AI personal
  trainer" → "AI Personal Trainer", "Rest timer" → "Rest Timer", "Progress
  markers" → "Progress Markers", "Gym code" → "Gym Code").

**Fourth round of follow-ups** (muscle diagram rewritten again — this time
a real hand-drawn front/back body instead of zoomed regions — plus PT
moved off the draggable handle entirely):

- **Muscle diagrams went back to a front/back whole-body pair, but not the
  original phase 7 version** — the zoomed-region redesign from the second
  round read fine per-region but never resembled "a body," and the ask
  this round was explicit: a MuscleWiki-style figure with a visible
  outline and clearly bounded, flat-coloured muscle zones, arms held
  slightly away from the torso so limb muscles aren't flattened against
  it. [front.svg / back.svg](../src/assets/muscles/) are genuine static SVG
  assets now (not data fed through a Svelte component that builds paths at
  runtime) — a silhouette layer (`.body-outline`, stroke + very subtle
  fill) plus one `<path>` per taxonomy `svgId`, generated by
  [generate.mjs](../src/assets/muscles/generate.mjs) and checked into the
  repo alongside them so future coordinate tweaks have a source to re-run,
  not just hand-edited path data.
- **Outline: a smooth spline through hand-plotted points, left side
  authored and the right side mirrored automatically** (`x' = 2·centerX −
  x`) — guarantees perfect left/right symmetry without duplicating (and
  risking drifting) 30-odd coordinate pairs by hand. Muscle "bellies" reuse
  the rotated-ellipse bezier approximation from the previous region
  version — that shape math was never the problem; the missing body
  context around it was.
- **Every one of the taxonomy's 64 `svgId`s was cross-checked against both
  files by script** (parsed `bilateral()`/literal calls out of
  [muscles.ts](../src/lib/db/seedData/muscles.ts), diffed against every `id=`
  attribute in front.svg + back.svg) — confirmed each appears in exactly
  one of the two files, not duplicated and not missing, before wiring up
  the component.
- **[MuscleBodyDiagram.svelte](../src/lib/components/MuscleBodyDiagram.svelte)
  replaces `MuscleBodySvg.svelte`** (deleted, along with the old
  region-table `muscleDiagram.ts`). It injects the raw SVG via `{@html}`
  and then imperatively toggles `.primary`/`.secondary` classes on the
  matching elements in a `$effect` — `{@html}` content isn't itself part
  of Svelte's reactivity graph, so the highlight state has to be applied
  after the fact, same idea as the old component but now against a static
  asset instead of generated markup.
- **Front is the default view unless every highlighted muscle is
  back-only** (spec's own rule, e.g. an exercise that only ever lights up
  lats/traps/rhomboids/rear-delts defaults to Back) — computed once per
  exercise from a precomputed front/back `svgId` set, not re-decided on
  every re-render, so a manual toggle tap sticks instead of snapping back.
- **No more on-diagram text labels.** The zoomed-region version could fit
  labels because it zoomed in; a whole-body figure at phone-screen size
  can't without the text overlapping itself. The existing ranked
  "Muscles worked" list below the diagram (already in
  [ExerciseDetail.svelte](../src/lib/screens/ExerciseDetail.svelte)) is the
  textual complement instead — matching how these diagrams work
  elsewhere: colour + legend on the figure, names in a list beside it.
- **PT moved off the free-floating draggable handle entirely, onto a fixed
  square button at the top-left of the header** — removing the need to
  drag it out of the way in the first place, rather than continuing to
  patch the drag/click interaction. The PT chat drawer opens from the
  left edge again (it was right-edge as of the original phase 7 build);
  the nav overlay (still opened from the hamburger, still top-right) keeps
  the right edge entirely to itself now, so the two panels no longer
  share an edge or need `allowOpenBySwipe` gymnastics to avoid conflicting
  — see [AppHeader.svelte](../src/lib/components/AppHeader.svelte) and
  [PtDrawer.svelte](../src/lib/components/PtDrawer.svelte). The PT entry was
  removed from `NavOverlay.svelte`'s link list — redundant now that PT has
  its own permanent, more discoverable trigger. `localStorage`'s
  `gymnassa:pt-handle-pos` key is simply no longer written; an old value
  left over from before this change is harmless and unread.

**Fifth round of follow-ups** (the hand-drawn muscle diagram from the
fourth round "doesn't look right" — replaced with the `body-muscles` npm
package instead of another custom drawing attempt):

- **Muscle diagram is no longer hand-drawn at all.** Two from-scratch SVG
  attempts (whole-body, then zoomed regions, then whole-body again) all
  had the same ceiling: they were only ever as good as coordinates
  eyeballed and screenshot-reviewed by hand. `body-muscles` (Apache-2.0,
  zero runtime dependencies) is a real anatomical illustration with 70+
  regions and its own intensity colour scale — installed as a normal
  dependency rather than continuing to author line art in-repo.
  [MuscleBodyDiagram.svelte](../src/lib/components/MuscleBodyDiagram.svelte)
  is now a thin wrapper: it builds a `BodyState` from primary/secondary
  muscle IDs (primary → `{ intensity: 8, selected: true }`, secondary →
  `{ intensity: 3, selected: false }`, the library's own fixed red/amber
  scale) and hands it to the library's `BodyChart` class, which owns the
  actual SVG. The old `src/assets/muscles/` (front.svg, back.svg,
  generate.mjs) is deleted.
- **Diagram colour is no longer exercise-category-tinted.** The previous
  hand-drawn versions coloured highlights by category (`--color-push`,
  `--color-legs`, etc.); `body-muscles` has its own fixed intensity-based
  palette (red for primary, amber for secondary, regardless of category)
  and doesn't accept a custom colour, so `MuscleBodyDiagram` dropped the
  `color` prop entirely. The legend swatches in
  [ExerciseDetail.svelte](../src/lib/screens/ExerciseDetail.svelte) were
  updated to the library's actual `INTENSITY_COLORS[8]`/`[3]` hex values
  so they match what the diagram now shows, instead of continuing to
  imply a per-category tint that no longer exists.
- **The muscle taxonomy's `svgIds` were remapped from the old custom IDs
  to `body-muscles`' own muscle IDs** (`chest-upper-left`, `biceps-right`,
  etc., from its exported `MUSCLE_MAP`) in
  [muscles.ts](../src/lib/db/seedData/muscles.ts). The library's anatomy is
  coarser than this taxonomy in a few places, so several taxonomy entries
  intentionally fan out to more than one library ID, or borrow the
  closest anatomical neighbour, rather than losing the distinction
  entirely: "mid chest" (no separate library region) lights up both
  upper *and* lower chest; "rhomboids" and "brachialis" (no library
  region) map to mid-traps and biceps respectively, their closest real
  neighbours; "abductors" (no library region) maps to glute medius, which
  actually *is* the primary hip abductor anatomically, not just a
  stand-in; "triceps medial head" (no library region) maps to both other
  triceps heads. `cardio-system` maps to an empty array — there's no
  cardiovascular region in a muscle-only body map, so a cardio exercise's
  diagram is simply empty rather than pointing at a placeholder muscle.
  Every one of the taxonomy's mapped IDs was cross-checked by script
  against the library's actual `MUSCLE_MAP` before wiring anything up.
- **Existing muscle docs get their `svgIds` backfilled, not just newly
  seeded ones.** The previous seeding logic (`seedMuscles()` in
  [seed.ts](../src/lib/db/seed.ts)) only ever wrote a muscle doc once — fine
  for adding new fields, but this change *edits* an existing field, and a
  database seeded before this change would otherwise keep pointing at
  IDs the new diagram doesn't recognise (silently rendering nothing)
  until a full wipe. It now diffs each existing doc's `svgIds` against
  the current seed data on every bootstrap and re-`put`s only the ones
  that actually changed — same idempotent-backfill shape as the existing
  settings migration just above it in the same file, applied to a second
  doc type for the first time.
- **Front is still the default view unless every highlighted muscle is
  back-only** — same rule as the previous round, just now driven by the
  library's own `view` field per muscle (`MUSCLE_MAP`) instead of a
  hand-maintained ID set, so it can never drift out of sync with what the
  library actually renders on each side. One consequence worth being
  explicit about: an exercise with a back-only *primary* muscle but a
  front-side *secondary* one (e.g. a pull-up: lats primary/back, biceps
  secondary/front) still defaults to front by this rule, since not
  *every* highlighted muscle is back-only — the primary lats highlight is
  one tap away behind the toggle, not hidden, just not the first thing
  shown. This is what the spec's own wording asks for literally ("if
  *all* targeted muscles are on the back"), so it was left as specified
  rather than special-cased around the pull-up example.
- **Diagram sizing overrides the library's inline styles, not its
  defaults.** `BodyChart` sets `width`/`max-width`/`max-height` via
  inline JS styles sized for a full page (`max-height: 70vh` — tall
  enough to dominate an exercise-detail card). `MuscleBodyDiagram`'s CSS
  overrides those with `!important` (necessary to beat an inline style at
  equal specificity) and switches the sizing axis: an explicit `height:
  min(280px, 42vh)` with `width: auto` so the figure scales by height
  into a sensible card footprint instead of stretching to the container's
  full width first and only then getting height-capped.
- **`enableTransitions` is set from `prefers-reduced-motion` explicitly**,
  even though the app's global CSS (`app.css`) already neutralises
  transition durations site-wide via an `!important` rule that would
  catch the library's inline `transition` style too — belt-and-braces,
  and it also skips the hover/select glow filter transition specifically
  rather than just zeroing its duration.
- **body-muscles (Apache-2.0) added to the Credits screen's OSS library
  list.** The "Muscle diagrams" section explaining that the diagrams were
  original in-house artwork was removed along with it — no longer true,
  and there's nothing left to explain that a normal library credit
  doesn't already cover.

**Sixth round of follow-ups** (the body-muscles integration itself worked,
but the exercise library's muscle assignments hadn't caught up — every
exercise needs a real primary/secondary set, not just the handful spot-
checked while the diagram was being built; plus user-created exercises
needed their own muscle picker):

- **Full anatomical audit of all 67 seeded exercises**
  ([exercises.ts](../src/lib/db/seedData/exercises.ts)). Every exercise now
  has at least one primary muscle (already true, verified by script);
  compound lifts (bench press, squat, deadlift, rows, overhead press,
  etc.) were brought up to 2-4 secondary muscles reflecting real
  synergists/stabilizers, while genuine single-joint isolation moves
  (lateral raise, leg extension, wrist curl, etc.) were deliberately left
  at 0-1 — padding an isolation move's secondary list just to hit a count
  would misrepresent it, not improve it. The deadlift now has three
  co-equal primary movers (erectors, glutes, hamstrings — all genuine
  prime movers of a hip hinge, not one "main" muscle with the others
  merely assisting) instead of a single primary with everything else
  demoted to secondary.
- **Barbell Row's secondaries now explicitly include biceps and rear
  delt** (previously rhomboids/traps/erector-spinae only) — a row curls
  the elbow and the rear delt assists the pull, both real synergists, and
  this was also the exercise the spec's own acceptance check named
  explicitly.
- **Default view-selection rewritten to key off *primary* muscles only,
  not every highlighted muscle.** The previous rule ("default to back
  only if *every* highlighted muscle, primary and secondary, is
  back-only") meant a primary muscle could get hidden behind the toggle
  just because an unrelated secondary happened to sit on the other side
  — exactly the barbell row case: lats (primary) is back-only, but
  biceps (secondary) is front-only, so the old rule defaulted front and
  buried the actual primary muscle one tap away.
  [MuscleBodyDiagram.svelte](../src/lib/components/MuscleBodyDiagram.svelte)
  now checks only `primaryIds` against the library's own per-muscle
  `view` field — a primary muscle is never hidden behind the toggle by a
  secondary on the other side.
- **Exercise docs get the same idempotent-backfill treatment muscle docs
  already had.** `seedExercises()` in [seed.ts](../src/lib/db/seed.ts)
  previously only ever wrote a seeded exercise once (`docExists` guard,
  never revisited) — fine for adding new fields, but this round *edits*
  existing `primaryMuscles`/`secondaryMuscles` content, and a database
  seeded before this correction would otherwise keep pointing at the old
  assignments forever. It now diffs each existing seeded exercise's
  muscle refs (and `category`) against the current seed data on every
  bootstrap and only re-`put`s the ones that actually changed — same
  shape as `seedMuscles()`'s existing migration, now applied to a second
  doc type. User-editable fields (`standardWeightKg`, `repRange`,
  `notes`, `pb`, `archived`) are left untouched; there's no UI that lets
  a user edit a seeded exercise's muscles, so re-syncing them from the
  seed can't clobber anything the user actually set. Verified end-to-end
  by temporarily downgrading one exercise's seed data, loading the app
  (seeding the "stale" version), reverting the source, and reloading the
  same local database — the doc was corrected in place without a wipe.
- **User-created exercises get a real muscle picker, not an implicit
  single choice.** "+ Add exercise" previously derived a single, forced
  `primaryMuscleId` purely from which muscle-group screen you happened to
  be browsing, with no way to add secondaries at all.
  [ExerciseList.svelte](../src/lib/screens/ExerciseList.svelte) now shows a
  collapsible, category-grouped checklist of all 34 taxonomy muscles
  (`groupMuscles()` called once per `CATEGORY_LIST` entry), each with
  independent Primary/Secondary toggle buttons (mutually exclusive — a
  muscle is one or the other, never both). The screen's own muscle-group
  context still pre-checks a sensible default primary (what the old
  behaviour did), but it's now just a starting point, fully editable
  before saving. Selection is entirely optional — `createExercise()`
  ([queries.ts](../src/lib/db/queries.ts)) accepts empty arrays fine, and
  `MuscleBodyDiagram` already self-hides on an empty highlight set, so an
  exercise with nothing picked just shows no diagram section, no special
  casing needed.
- **A custom exercise with primary muscles on both views defaults to
  front and shows the rest one tap away — this is correct, not a bug.**
  Chased what looked like a real bug during verification (a custom
  exercise with primaries on both sides only showed one of them) all the
  way down to source-level debug logging before confirming the created
  doc was correct all along — the diagram only renders one view's `<path>`
  elements at a time (the library's own behaviour), so a primary muscle
  on the *other* view is never lost, just not visible until the toggle is
  tapped. Worth recording since it's an easy false alarm to chase again.
- Verified working with zero network after initial load (`page.
  setOfflineMode(true)` in the browser test): diagram rendering, the
  front/back toggle, and creating a custom exercise via the muscle picker
  all work fully offline, as expected for a local-first PouchDB app with
  no external asset fetches in the diagram path.

**Seventh round of follow-ups** ("some of these were still blank" — a
request to comb through every seeded exercise's diagram, not just the
handful spot-checked so far):

- **All 6 cardio exercises showed no primary (red) highlight at all** —
  the actual bug behind "still blank." Their only primary muscle was
  `cardio-system`, which has no body-muscles region (see muscles.ts) and
  so never produces a red highlight; the muscles they actually work
  (calves for jump rope, quads for burpees/box jump/sled push, abs for
  mountain climbers, front delts for battle ropes) were listed as
  *secondary* only, so the diagram showed nothing but a faint amber tint
  — easy to read as "not filled in" next to every strength exercise's
  bold red primary. Fixed in
  [exercises.ts](../src/lib/db/seedData/exercises.ts) by promoting each
  move's one standout muscle to primary alongside `cardio-system` (kept,
  not replaced — it's still what makes these show up under Browse >
  Cardio, and it's a genuine target of the exercise even without a visual
  region of its own).
- **Verified all 67 seeded exercises, not a sample.** A static script
  cross-checked every exercise's primary/secondary muscle refs against
  the taxonomy's `svgIds` (confirms the *data* can't render blank) before
  a full live browser sweep loaded all 67 exercise-detail pages and read
  the actual rendered `<path>` fill colours (confirms it *doesn't* render
  blank) — 0 with no diagram section, 0 with zero primary highlight, and
  exactly two fill colours in use anywhere (`#dc2626` primary, `#eab308`
  secondary — no per-category tint ever leaked back in). A "diagram
  showed nothing for its current view" reading can still happen
  legitimately when an exercise's *secondary* muscles are all on the
  view *not* currently shown (e.g. a front-defaulting exercise whose only
  secondaries are back-only) — that's the front/back toggle's job, not a
  bug, and was left alone.

**Eighth round of follow-ups** (PT should open via a left-edge swipe too,
mirroring the nav overlay's right-edge swipe):

- **PT drawer's edge swipe now opens as well as closes.**
  [PtDrawer.svelte](../src/lib/components/PtDrawer.svelte)'s `attachEdgeSwipe`
  call dropped `allowOpenBySwipe: false` (the library's own default is
  `true`), so a left-edge swipe now opens PT the same way a right-edge
  swipe opens the nav overlay — deliberately symmetric, matching the
  header's PT button (left) and hamburger (right) layout. The original
  reasoning for leaving it swipe-closed-only (avoiding a conflict with
  mobile OSes' own left-edge back-navigation gesture) is a real trade-off,
  but explicitly asked for regardless.
- **Swiping PT open now closes the nav overlay first, and vice versa** —
  same mutual-exclusion invariant every other PT/nav trigger already
  follows (header buttons, the nav overlay's own edge swipe), just
  extended to this new trigger; PT's edge-swipe `onOpen` calls
  `navOverlay.close()` before opening, matching `NavOverlay.svelte`'s own
  `onOpen` closing `ptChat` first.

### Phase 8 (AI tool use, profile prompt, reference document, settings split)

- **Settings split into `settings:profile` (syncs) and `settings:device`
  (local only)**, per spec — `ProfileSettingsDoc`/`DeviceSettingsDoc` in
  [schema.ts](../src/lib/db/schema.ts) replace the old single `SettingsDoc`.
  Migration lives in `seedSettings()` in
  [seed.ts](../src/lib/db/seed.ts): on a database that still has the old
  `settings:app` singleton, its fields are split across the two new docs
  and the old doc is deleted; a genuinely fresh install just creates both
  with defaults directly. The migration re-derives both docs from
  whichever pieces (legacy doc, or already-split docs from a prior partial
  run) actually exist, and best-effort-deletes the legacy doc every time —
  safe to re-run, including after an interrupted first attempt.
- **Exclusion from sync is a PouchDB `filter` function, not a CouchDB
  design-doc filter** — `sync.svelte.ts`'s `db.sync(remote, { filter: doc
  => !doc._id.startsWith('settings:device') })`. Simplest of the options
  the spec offered, and sufficient for a single-writer app with no need
  for the exclusion logic to live server-side.
- **Verified with a real, in-memory, replication-capable mock CouchDB**
  (`express-pouchdb` + `pouchdb-adapter-memory`, wrapped in the same
  `_session` cookie-auth contract the existing lightweight stub uses) —
  not just the auth-only stub used elsewhere in this project's tests. That
  stub can't exercise real `_bulk_docs`/`_changes`/`_revs_diff` traffic at
  all, and this specific feature (a replication filter actually excluding
  a doc from real two-way sync) needed genuine replication to mean
  anything. Confirmed directly against the remote's own HTTP API
  (bypassing the app entirely): `settings:profile` changes pushed by the
  app land on the remote with the right content; `settings:device` never
  appears there at all (404).
- **The new-device first-sync race, since fixed.** A fresh device seeded
  defaults dated "now", which beat older real data under "keep newest". Seeded
  docs are now dated to the epoch (see "Sync conflicts").
- **Profile prompt and reference notes are plain fields/docs, not
  special-cased anywhere in the sync layer** — `profilePrompt` lives on
  `settings:profile` (syncs normally), and `notes:pt-reference`
  ([schema.ts](../src/lib/db/schema.ts)) is its own singleton doc, syncing
  like any other. Both editable directly in Config's new "PT Instructions"
  and "PT Notes" cards, with a UI note that the AI reads and writes the
  latter automatically.
- **Tool definitions, argument validation, and execution all live in one
  new module, [pt/tools.ts](../src/lib/pt/tools.ts)**, kept deliberately
  separate from `chat.svelte.ts` (orchestration) and `ollama.ts`
  (transport). `parseToolCall` never writes anything — it validates the
  AI's raw arguments against real data (muscle taxonomy IDs, existing
  exercise names) and returns a human-readable description plus an
  `execute` closure; only a user tapping Confirm ever calls `execute`.
  Confirm re-runs `parseToolCall` fresh against current data rather than
  trusting a closure captured whenever the AI first proposed the action —
  simpler than trying to serialize a closure into the persisted `ChatDoc`,
  and arguably more correct (e.g. an exercise renamed between proposal and
  confirmation resolves against its current name, not a stale snapshot).
- **Every tool call is attached to the assistant `ChatDoc` that proposed
  it**, not modeled as separate documents — `ChatDoc.toolCalls?:
  ToolCallRecord[]` ([schema.ts](../src/lib/db/schema.ts)), each with its own
  `status` (`pending` → `confirmed`/`cancelled`/`failed`) and
  `resultMessage`. This means the whole confirmation lifecycle survives
  closing the drawer, reloading the app, and sync to another device for
  free — it's just more fields on a doc type that already persists and
  replicates.
- **The muscle-ID vocabulary is embedded directly in the system prompt**
  (`formatMuscleVocabulary()` in pt/tools.ts, called from
  `chat.svelte.ts`), not left for the model to guess at. Every exercise
  the AI proposes has its primary/secondary muscles validated against the
  taxonomy's real slugs at parse time regardless, but giving the model the
  actual closed vocabulary up front measurably improves how often it picks
  a real ID on the first try rather than a near-miss the validator has to
  silently drop.
- **A model with no/weak native tool-calling support falls back to a
  literal `ACTION: tool_name {...json...}` line**, asked for explicitly in
  the system prompt and parsed by `extractFallbackAction()` in
  pt/tools.ts. A true free-form prose parser ("I'll go ahead and create an
  exercise called...") was considered and rejected — reliably extracting
  structured arguments (muscle lists, rep ranges, set arrays) from
  arbitrary natural language is a much harder, much less reliable problem
  than giving the model one specific, easy, machine-parseable escape hatch
  to reach for when its own tool-calling mechanism doesn't fire. Verified
  against the mock Ollama server in "always use the fallback" mode: the
  `ACTION:` line is stripped from the displayed reply and produces an
  identical confirmation card to a native tool call.
- **Cancelling a proposed action sends a real follow-up chat turn**
  (`ptChat.cancelToolCall` calls `sendMessage('Cancel that.')` after
  marking the card cancelled), rather than any special hidden
  system-message plumbing — reuses every bit of existing send/stream/
  history logic, and the AI's acknowledgement is a completely ordinary
  assistant reply from its point of view.
- **Tested against a custom mock Ollama server**
  (`mock-ollama-server.mjs`, not part of the app) that routes on keywords
  in the latest user message and — critically — actually reads back
  sections of the real system prompt it received (the profile-prompt and
  reference-notes sections specifically) to build parts of its reply, so
  "the profile prompt actually influenced this response" and "the
  reference notes actually made it into this session's context" are
  verified by the reply's own content depending on that wiring working,
  not asserted from a canned string. Tested models: none — no real Ollama
  instance is reachable from this dev environment; every tool-use path
  (native `tool_calls`, the `ACTION:` fallback, confirm, cancel, and the
  full offline-confirm flow) was exercised end-to-end against this mock
  instead. qwen3:8b is the model the spec names as having reasonable
  native tool-use support and is the one to try first against a real
  Ollama instance.
- **`update_exercise` and `delete_exercise` tools** added after real usage
  turned up a gap: `create_exercise` had no counterpart for fixing a
  mistake, so an accidental duplicate (or wrong muscle/category) had no
  way to be corrected or removed. `delete_exercise` just sets the
  already-existing `archived` flag on `ExerciseDoc` — the schema was
  already designed for soft-delete ("PBs/history survive removal from the
  active library") but nothing in the app actually set it before now.
  Both tools resolve `exerciseName` via a new `findExercises()` (plural)
  in pt/tools.ts, which — unlike the original single-result
  `findExercise()` still used by the logging/template tools — returns
  every exact-name match; if there's more than one (the literal duplicate
  scenario that prompted this), the confirmation card says so explicitly
  ("1 of 2 exercises currently named ...") so the user isn't surprised
  which document is being touched. `update_exercise` reuses
  `createExercise`'s muscle-ID resolution logic and only patches fields
  actually supplied, merging a partial rep-range change against the
  exercise's current values inside `execute` (matching how `log_metric`
  already merges partial metric updates) rather than requiring both bounds
  every time. `queries.ts`'s `updateExercise()` had its patchable-field
  `Pick<>` widened to cover name/category/equipment/muscles/`archived` —
  previously it only allowed `standardWeightKg`/`repRange`/`notes`, the
  only fields the existing Exercise Detail screen edits.
- **PT replies auto-link real exercise mentions** (`pt/exerciseLinks.ts`'s
  `linkifyExerciseNames()`) rather than asking the model to emit its own
  markdown links — the model doesn't reliably know real exercise slugs, and
  a hand-written link with a guessed slug is just a dead link. Instead this
  runs client-side after `renderMarkdown()`, walking the sanitised reply's
  text nodes (skipping `<a>`/`<code>`/`<pre>`) and wrapping any exact,
  case-insensitive mention of a real exercise name in an `<a
  href="/exercise/{slug}">`, longest names matched first so e.g. "Overhead
  Press" isn't pre-empted by a shorter "Press" that also happens to exist.
  Uses lookaround (`(?<![A-Za-z0-9_])...(?![A-Za-z0-9_])`) instead of `\b`
  for the match boundary — several real names end in a non-word character
  (e.g. "Bench Press (Barbell)"), and `\b` never matches between two
  non-word characters, so a trailing `\b` silently failed to match those
  names at all during testing before switching to lookaround. `PtDrawer`
  intercepts clicks on `.pt-exercise-link` at the message-list level (the
  links are injected via `{@html}`, not real Svelte elements, so there's no
  per-message handler to attach) and routes them through the normal SPA
  router rather than a real page navigation, closing the drawer first the
  same way `NavOverlay` already does before its own navigations.
  `ptChat.exerciseLinks` is refreshed on init, on every context refresh,
  and after any confirmed tool call, so a `create_exercise`/`delete_exercise`
  tool call is reflected in linking immediately, not just after reopening
  the drawer.
- **Exercises can now be deleted from the UI too, not just via the PT**,
  with a confirmation step — a small reusable `ConfirmDialog.svelte`
  (there was no confirm-dialog pattern anywhere in the app yet; template
  and marker deletion elsewhere in Config delete immediately on tap, which
  is fine for those low-stakes, easily-redone actions but not for an
  exercise a user might have real history against). `BackHeader.svelte`
  gained an optional `actions` snippet prop so `ExerciseDetail` could add a
  header delete button without a bespoke header just for this screen; every
  other `BackHeader` call site is unaffected since the prop is optional.
  Deleting sets the same `archived` flag `delete_exercise` (the PT tool,
  above) uses, and afterward calls a new shared `goBack()` helper
  (`router.svelte.ts`) — factored out of what was previously
  `BackHeader`'s private back-button logic — so the user lands back on
  whatever screen they drilled in from rather than some fixed route, and
  that screen naturally re-fetches without the now-archived exercise.
- **Verified end-to-end in a real browser without standing up a mock
  CouchDB or Ollama instance this round** — login was skipped entirely by
  pre-seeding `localStorage`'s `gymnassa:session` key before the app's
  first script runs (exactly the key/shape `auth.svelte.ts` itself reads on
  boot), and Ollama was faked by overriding `window.fetch` for
  `/api/chat`/`/api/tags` to return a scripted NDJSON reply, all via
  Puppeteer's `evaluateOnNewDocument`. Confirmed: a PT reply mentioning the
  seeded "Bench Press (Barbell)" exercise renders as a real link with the
  correct href; clicking it closes the drawer and lands on that exercise's
  detail page; the header delete button opens the confirm dialog; Cancel
  leaves the exercise in the active list untouched; Confirm removes it from
  `getAllExercises()` while the underlying document still exists with
  `archived: true`.
- **Found and fixed a real bug from user testing: `delete_exercise` (and
  any tool call) could silently never execute while the model's own text
  claimed it had.** Root cause was the `ACTION:` fallback regex
  (`extractFallbackAction()`, pt/tools.ts) — it was anchored to the very
  end of the whole message (`/ACTION:\s*(\w+)\s*(\{.*\})\s*$/ms`), so a
  model that added any sign-off after the action line ("...\n\nLet me know
  if you need anything else!") made the whole match fail silently: no tool
  call was ever extracted, no confirmation card appeared, and the model's
  own claim that it had already deleted something was the only thing left
  on screen — exactly the "it said it did it but the exercise was still
  there" report. Fixed by matching per-line (`m` flag, not `s`/DOTALL —
  `^ACTION:...\s*$/m`) so trailing content on later lines no longer breaks
  the match, and by keeping text on *both* sides of the matched line in
  `cleanedText` instead of discarding everything after it. Confirmed the
  original bug reproduces with the old regex and is fixed with the new one
  by replaying the exact shape of reply that broke it (an ACTION: line
  followed by a friendly sign-off).
- **Added a second, narrower safety net for the case where even the
  ACTION: convention isn't followed at all** — `mentionsUnexecutedTool()`
  (pt/tools.ts) checks whether a reply's plain text contains the literal
  snake_case name of a real tool (e.g. "delete_exercise") when neither a
  native tool call nor the ACTION: fallback actually fired. A real PT
  reply has no reason to say that identifier in prose, so this is a
  high-precision, narrow signal — not the free-form "did the AI claim to
  do something" classifier already considered and rejected elsewhere in
  this file for being too unreliable. When it fires, the assistant
  `ChatDoc` gets a new `notice` field (schema.ts) rendered by `PtDrawer` as
  a distinct warning banner (`.pt-notice`, styled apart from both a reply
  bubble and a tool card) saying nothing was actually changed — kept off
  the AI's own `content` field entirely so it's never mistaken for
  something the model itself said. The system prompt also now explicitly
  tells the model never to claim something is done unless it actually made
  a real tool call in that response. Verified all three cases: an
  ACTION: line with trailing text now still produces a working
  confirmation card; a reply that names a tool with no real call at all
  shows the warning banner and genuinely changes nothing; an ordinary
  reply with no tool mention shows no false-positive warning.
- **Header icons switched from emoji/text glyphs to hand-drawn inline
  SVGs** (`BackHeader.svelte`'s back-arrow/home icons, `ExerciseDetail`'s
  trash icon) — no icon library involved, just plain `<svg>` markup, since
  the app has no existing icon-package dependency and the CSP already
  restricts script sources. The immediate reason was the back arrow's "←"
  text glyph visibly sitting low in its button on some fonts (flexbox
  centers the line box, not a glyph's own ink, and Unicode arrow glyphs
  vary a lot in where their visual mass sits within that box) — a hand-
  drawn SVG in a symmetric viewBox doesn't have that problem, confirmed by
  measuring the rendered icon's bounding-box center against its button's
  in a real browser (sub-pixel offset on every header checked).
  `BackHeader` gained a `variant?: 'back' | 'home'` prop (default `'back'`,
  so every existing call site is unaffected) — `'home'` swaps in a house
  icon for `Timeline`/`Progress`/`ConfigScreen`, which are top-level
  screens reached straight from Home rather than part of a drill-down
  chain, so "back" was never quite the right word for what tapping it
  does. The click handler is unchanged either way (`goBack()`) — this is
  purely which icon is shown, not new navigation behaviour. `ConfigScreen`
  previously had no back/home affordance at all (just a plain `<h1>`,
  relying on the hamburger menu or the OS back gesture); it now uses
  `BackHeader` like every other screen.
- **Found and fixed a real gap from user testing: quick-starting a
  multi-exercise template (including one created via the PT's
  `create_template` tool) jumped into the first exercise with no way to
  reach the rest of the routine.** `startTemplate()` always did the right
  thing for logging (it pre-creates a log stub for *every* exercise in the
  template, spec 4.6), but `Home.svelte`'s quick-start button only ever
  navigated to `exerciseIds[0]` — nothing else in the app knew a multi-
  exercise session was in progress. Fixed with a new reactive singleton,
  `templateSession.svelte.ts` (same pattern as `restTimer.svelte.ts` /
  `ptChat.svelte.ts` — lives outside any one screen's lifecycle so it
  survives navigating exercise to exercise), holding just the active
  template's name and its `{slug, name}` list. `ExerciseDetail` shows a
  session bar right under the header — a horizontally-scrollable pill row,
  one per exercise, the current one highlighted — whenever its own
  `exerciseSlug` is a member of the active session's exercise list, deliberately
  derived from route identity rather than a separately-tracked "current
  index" so there's no separate piece of state that can drift out of sync
  with whatever page is actually showing. Tapping any pill jumps straight
  there (not just sequential Next/Prev — the exact "move onto the others"
  the report asked for); "Finish" just clears the session bar in place
  without forcing navigation away from whatever the user is doing. Only
  shown for templates with 2+ exercises — nothing to move between on a
  single-exercise template. Verified end-to-end: built a 3-exercise
  template via the PT tool exactly as reported, quick-started it, jumped
  directly to the 3rd exercise via its pill, then the 2nd, then confirmed
  Finish hides the bar without navigating away.
- **Template session pill row: auto-scrolls the active pill into view and
  gained Prev/Next buttons**, after user feedback that a longer template
  kept losing their place — `ExerciseDetail` fully remounts on every
  navigation (`{#key router.path}` in App.svelte), so the pill row's
  scroll position always reset to the start regardless of which exercise
  you'd actually landed on, forcing a manual scroll to find yourself
  again every time. Fixed with a tiny local action,
  `scrollIntoViewIfActive` (`use:` directive, `ExerciseDetail.svelte`),
  applied to every pill — it calls `scrollIntoView({inline: 'center',
  block: 'nearest'})` on itself only when it's the active one, on mount,
  which happens to line up exactly with the full-remount-per-navigation
  behaviour that caused the problem in the first place. Prev/Next chevron
  buttons now flank the pill row itself (not the header row above it),
  computed from the current exercise's index in
  `templateSession.exercises` and disabled at the two ends — quicker than
  hunting for the right pill by name on a long template, while the pills
  themselves still allow jumping to any exercise directly. Verified with
  an 8-exercise template (long enough that the last pill starts off-
  screen): jumping straight to the last exercise scrolls it fully into
  view automatically, Previous/Next step one at a time while keeping the
  active pill visible, and both buttons correctly disable at their
  respective ends.
- **The header button on a template-session exercise is now Home, and Home
  actually means home** — reported after hopping between several
  exercises via the pill row/Prev/Next and then trying to back out: every
  pill/Prev/Next tap is a `router.navigate()` (a real `pushState`), so
  hopping between N exercises pushes N history entries, and the header's
  old `goBack()` (`window.history.back()`) had to walk back through every
  one of them — including re-visiting exercises already seen — before
  finally reaching Home. Two changes: `ExerciseDetail` now passes
  `variant={inTemplateSession ? 'home' : 'back'}` to `BackHeader` (already
  had the home/back icon split from the previous round), and — the actual
  fix — `BackHeader`'s `'home'` variant no longer calls `goBack()` at all;
  it calls `router.navigate('/')` directly, so it's always exactly one tap
  regardless of how deep the exercise-hopping history has gotten. `'back'`
  is untouched (`goBack()` still walks one real step, which is correct for
  an actual drill-down like category → group → exercise). Verified by
  hopping across 5 exercises in an 8-exercise template (`history.length`
  reaching 9) and confirming a single tap on the header lands on `/`, then
  separately confirming — on a fresh session with no template active — a
  normal drill-down exercise page still shows the back arrow and still
  goes to its immediate parent, not home.

### Phase 9 (Nutrition tracking)

- **BMR/TDEE math lives in a new pure module, [nutrition.ts](../src/lib/nutrition.ts)**
  — `computeBmr`/`computeTdeeFromBmr` (Mifflin-St Jeor), `resolveTdee`/
  `resolveCalorieTarget`/`missingTdeeInputs`, macro math (`sumMacros`,
  `macroSplit`, `MACRO_KCAL_PER_G`), `rollingAverage`, `formatDeficit`, and
  `computeNetCalories` — same split as `cardio.ts` (MET math) and
  `progress.ts` (chart view-models): pure calculation, no I/O, so it's
  trivially testable and reusable across Home, Progress, Config, and the
  PT's context builder without duplicating the formulas four times.
  **Note on the spec's own worked example**: it states "BMR = 10×80 +
  6.25×178 − 5×25 + 5 = 1,797.5" for male/80kg/178cm/25yo — working that
  arithmetic through gives 1,792.5, not 1,797.5 (800 + 1112.5 − 125 + 5).
  `computeBmr` implements the *formula* exactly as stated (which is
  standard Mifflin-St Jeor); the spec's own worked total appears to have a
  small arithmetic slip. Verified end-to-end against the real running app:
  entering those exact inputs (age 25, sex male, 178cm, 80kg logged
  weight, moderate activity) produces BMR 1793, TDEE 2779 — internally
  consistent with the stated formula and multiplier table.
- **Profile settings gained `age`/`sex`/`activityLevel`/`tdeeSource`/
  `manualTdee`/`calorieTarget`** (schema.ts, all synced — this is training
  identity like everything else already on `settings:profile`). `age`/
  `sex` default to `null` rather than guessing, so `missingTdeeInputs()`
  can prompt for exactly what's missing instead of silently showing a
  wrong number computed off placeholders; `activityLevel` still needs
  *some* valid default even though it's inert until age/sex are set —
  `'moderate'` is the least-wrong neutral guess of the five. Backfilled
  for existing databases the same idempotent way `profilePrompt` was
  backfilled in phase 8.
- **A `MealDoc` is id'd by save timestamp, not by its `date`/`time`
  fields** (`meal:{isoTimestamp}-{suffix}`, same collision-avoidance
  suffix as `cardio:*`/`chat:*`) — unlike cardio sessions, a meal's
  date/time are user-editable ("Timestamp: defaults to now, editable"),
  so keying the id to them would force re-keying the doc on every edit.
  The consequence: cardio/logs can range-query by `_id` prefix directly
  (their id *is* their date), but a meal's `date` field can diverge from
  when it was saved (logging breakfast retroactively at lunchtime), so
  `getMealsForDate`/`getMealsInRange` go through the `{type, date}` Mango
  index `ensureIndexes()` already provisioned back in an earlier phase but
  nothing had used yet — reserved for exactly this. `getRecentMeals()`
  (Timeline's capped recent-history fetch) still uses the id-prefix scan
  like `getRecentCardioSessions()`, accepting the same minor
  save-order-vs-logged-date approximation cardio already accepts, since
  each doc's own `date` field still drives which day group it lands in.
- **The meal logger defaults to quick-add (calories + protein only)**
  with Recent and Favourites rows at the very top of the screen — the
  spec's "under 10 seconds" requirement is best served by *not* asking for
  detail nobody's going to type for a quick snack, and by putting the
  fastest path (tap a recent/favourite chip, tap Log) before the manual
  form rather than after it.
- **Saved-meal edits from Config only ever patch name/calories/protein/
  carbs/fat, never fibre/sugar/sodium/saturated fat** — caught while
  writing the edit form: a favourite saved from the logger can carry every
  field, but Config's edit form deliberately doesn't expose the finer
  ones (not worth a bigger form for an infrequent edit path). Naively
  patching all eight fields from Config would have silently zeroed out
  real data the logger saved. `updateSavedMeal`'s patch type is a
  `Partial`, so the fix is just to omit those four keys entirely when
  editing (they're only ever set — to `null` — when *creating* a fresh
  favourite via Config, which has no prior values to lose).
- **New chart components, `CalorieChart.svelte` and `MacroBar.svelte`**
  ([charts/](../src/lib/charts/)) — consulted the dataviz skill before
  building either. `CalorieChart` is bars (daily calories) + a solid
  7-day-rolling-average line + a dashed TDEE/target reference line reusing
  `LineChart`'s existing goal-line convention for visual consistency;
  `MacroBar` is a single flex row (not SVG — a stacked bar with 3
  segments doesn't need it) with a real 2px gap between segments (the
  container's own background shows through, matching the mark-spec's
  "surface gap" rule) and 4px rounded segment ends. Colors are the app's
  existing five category tokens reused in a fixed order (protein →
  `--color-push`, carbs → `--color-cardio`, fat → `--color-other`) rather
  than new hex values — this app's palette was already validated for this
  dark surface in an earlier phase, so reusing it consistently was the
  right call over re-deriving a fourth categorical set. Deliberately
  *not* color-coding calorie bars by over/under-TDEE (red/green): whether
  a surplus is "good" or "bad" depends entirely on the user's own goal
  (bulking vs. cutting), which the app has no business assuming — the
  reference line and tap tooltip communicate the number without a value
  judgment baked into the color.
- **PT context gained a `## Nutrition (last 7 days)` section**
  ([pt/context.ts](../src/lib/pt/context.ts)) — daily calorie totals,
  average macros on logged days, average surplus/deficit vs. TDEE, and
  which of the last 7 days have no meals logged at all (so the PT can
  notice a gap and ask, per spec, rather than silently averaging over
  fewer days than it looks like). Verified by capturing the actual system
  prompt sent to the mock Ollama server (not just trusting a canned
  reply) and confirming it contains the real, current totals.
- **Tested end-to-end against the real running app**: set age/sex/height/
  activity level and confirmed the displayed BMR/TDEE against
  `nutrition.ts`'s own functions called directly; logged three meals
  (two full-detail, one quick-add) and confirmed all three appear on the
  Timeline with the day header's kcal total updated; confirmed Home's
  nutrition card total/deficit/macros; saved a meal as a favourite and
  confirmed tapping it pre-fills a fresh entry; confirmed Progress's
  calorie chart renders a TDEE reference line and the macro-breakdown bar
  matches the day's actual logged split. The literal "kill and reopen in
  airplane mode" requirement was verified against the **production build
  with its real service worker** (`vite build` + `vite preview`), not the
  dev server — logged a meal online, went offline, did a genuine full
  page reload (which only works offline because the service worker serves
  the cached app shell), and confirmed the meal survived and the Home
  total was still correct. A dev-server reload while offline was tried
  first and correctly fails (no service worker in dev mode to serve the
  shell from cache) — a test-environment limitation, not an app bug, and
  not what a real installed PWA would do.
- **Found and fixed a real bug from user testing: the "Custom" meal-name
  chip was invisible.** The label picker's row (Breakfast/Lunch/Dinner/
  Snack/Custom) reused `.chip-row`, the same horizontally-scrolling
  carousel style built for the Recent/Favourites rows — appropriate there
  (a variable, potentially-long list), wrong here (a small fixed set of 5
  that should always be visible together). On a phone-width screen the
  first four labels already filled the row, so "Custom" — the only way to
  reach the free-text name input — scrolled off-screen with no visual
  affordance hinting there was a 5th option to swipe to. Fixed with a
  separate `.label-chip-row` class that wraps instead of scrolling.
  Also addressed the related "I don't see the option to select from saved
  meals" report while investigating: that one wasn't a bug — the
  Favourites row is (correctly) empty until you've saved a meal as a
  favourite at least once — but it gave no indication the feature existed
  at all in that state, so a first-time user had no way to discover it.
  It now always renders its section heading with a muted empty-state
  hint ("None yet — check 'Save this meal as a favourite' below, or add
  one in Config"), matching how every other empty list in this app
  (templates, saved meals in Config, progress markers) already explains
  itself rather than just vanishing.
- **`MealDoc` split "what it was called" from "what kind of meal it
  was"**, after user feedback that the meal-type picker (Breakfast/Lunch/
  Dinner/Snack) had no room left for an actual food name once "Custom"
  was fixed to be reachable — the two were being asked to do the same
  job. `label` is now strictly the 4-item category (the "Custom" chip is
  gone entirely — there's a proper field for that now), and a new `name`
  field (schema.ts) carries the free-text description ("Chicken & Rice"),
  shown at the very top of the logger per the request, and always
  displayed in the Timeline (`formatMealTitle()`, format.ts: "Breakfast ·
  Chicken & Rice 08:15", or just "Breakfast 08:15" with no name given).
  Existing meal docs saved before this change have no `name` field at
  all — `normalizeMeal()` (queries.ts, same pattern as the existing
  `normalizeMetric()` for legacy `restingHr`) backfills `''` on read so
  nothing crashes calling `.trim()` on an old doc.
- **"Pick from lots of those options" is a native `<datalist>`** on the
  Name field, not another chip row — the Recent row is deliberately
  capped to 8 for quick-tap access, but the datalist is fed every
  distinct name ever logged (`distinctMealNames()`, nutrition.ts, over a
  200-meal window) so typing shows real autocomplete suggestions beyond
  what fits as chips, with zero new dependencies. `dedupeRecentMeals()`
  also switched its de-duplication key to prefer `name` over label+macros
  when a meal has one — recalling "Chicken & Rice" shouldn't produce two
  separate Recent entries just because the calories varied slightly
  between two servings of it.
- **Meals can now be deleted from the Timeline** — a plain `×` button per
  meal entry, deleting immediately with no confirmation dialog. This
  matches the severity level of removing a single logged set or a
  resting-HR reading elsewhere in the app (`deleteMeal()`, queries.ts),
  not the confirm-dialog treatment a whole exercise gets — a mislogged
  meal has no PB-style history worth protecting against an accidental tap.
- **Two new PT tools, `log_meal` and `delete_meal`** (pt/tools.ts) — both
  default `date` to today (and `log_meal` defaults `time` to now) when
  the model doesn't supply one, per the request that "delete my lunch"
  should mean today's lunch without the user having to say so.
  `delete_meal` is the first tool whose *parse* step (not just its
  `execute`) needs a real database read — it has to look up the day's
  meals by date/name/mealType before it can even describe what it would
  delete, so unlike the other parsers it's `async`, matching how
  `parseToolCall`'s dispatcher already awaits every case. Ambiguous
  matches (more than one meal fits the given date/name/type) reuse the
  same "1 of N — the others are untouched" disclosure pattern
  `delete_exercise` established, rather than silently guessing. Verified
  against the real code (not just type-checking): a fake native
  `log_meal` tool call with no date produces a confirmation card dated
  today, confirming it writes a real `MealDoc`; a follow-up `delete_meal`
  call by name alone finds and removes exactly that document — confirmed
  by querying PouchDB directly after confirming, not by scraping the PT
  drawer's own chat bubbles (which still show the old messages as chat
  history regardless of what happened in the database, and would have
  made a real deletion look identical to a no-op in a less careful test).
- **Favourites and Recent chips are now removable — by long-press, not a
  visible ×** (`src/lib/longpress.ts`, a new Pointer-Events action, no
  dependency) — a plain tap already means "apply this," so a second
  action needed a different gesture rather than crowding a small pill
  with a second always-visible button. The one real trick: releasing the
  finger after a successful long-press still fires an ordinary `click`
  right after, and fighting that via `stopPropagation`/capture-phase
  ordering is fragile across browsers — so the action just stamps
  `data-long-pressed` on the node the instant it fires, and each chip's
  own `onclick` checks-and-clears that flag (`wasLongPress()`) before
  deciding whether to actually apply the preset. Both chip rows now show
  a small "Tap to reuse · hold to remove" hint so the gesture isn't
  hidden.
  - **Removing a Recent chip deletes that one specific logged meal**, not
    every meal ever logged under that name — `dedupeRecentMeals()`
    (nutrition.ts) already picks one representative `MealDoc` per unique
    name to show, so its `_id` was threaded through `RecentMealSummary`
    precisely so "remove from Recent" has a single, unambiguous, correct
    thing to delete rather than needing to guess or nuking a whole
    history.
  - **Removing a Favourite only deletes the `SavedMealDoc`** — it never
    touches anything already logged, which is worth saying explicitly in
    the confirmation dialog itself (the two "remove" actions look
    identical from the chip alone, but do very different things
    underneath, and the dialog's own message is where that distinction
    actually reaches the user).
  - Both reuse the existing `ConfirmDialog` component rather than a new
    popup type — the long-press *is* the trigger, the dialog that opens
    right after is what actually confirms.
- **Timeline's meal `×` now confirms too**, via the same `ConfirmDialog`
  — reversed from the original "delete immediately, like removing a set"
  design after the user explicitly asked for a confirmation step here as
  well. Verified all of the above against the real database, not just the
  UI state: a genuine mouse-held-down-650ms long-press (Puppeteer's mouse
  API generates real `pointerdown`/`pointerup` events, which is what the
  action listens for) opens the correctly-worded dialog, Cancel leaves
  both the meal log and the favourite untouched, and confirming each one
  removes only what it's supposed to — the meal log survives a favourite
  removal and vice versa.

## Getting started

```bash
npm install
npm run dev       # dev server with PWA/service worker enabled
npm run build     # production build to dist/
npm run preview   # serve the production build locally
npm run check     # svelte-check (TypeScript + Svelte diagnostics)
```

## Project structure

```
src/
  main.ts               — app entry, mounts App.svelte
  App.svelte            — seeds the DB, then routes to a screen + header/nav overlay/PT drawer
  app.css               — design tokens (spec section 6) + a few shared utility classes
  lib/
    router.svelte.ts     — hand-rolled History API router (route table + navigate()/goBack())
    format.ts            — date/weight/sets/cardio/metric formatting + date-range/countdown helpers
    validate.ts           — client-side bounds for every numeric input in the app
    categories.ts          — category id/label list shared by Home + drill-down
    cardio.ts               — MET table, kcal estimate, modality labels, machine shortcuts
    progress.ts              — pure chart view-model builders (heatmap, weekly volume)
    nutrition.ts              — pure BMR/TDEE/macro math (spec 4.8): Mifflin-St Jeor, macro split, rolling average, deficit formatting
    restTimer.svelte.ts       — global rest timer singleton (spec 5.3)
    templateSession.svelte.ts  — active template quick-start session (name + exercise list) so ExerciseDetail can offer moving between exercises
    authCore.ts                — PBKDF2 key storage and check for the app lock, no Svelte runes
    auth.svelte.ts              — the optional app lock's locked/unlocked state
    syncConnection.ts           — Basic auth connection check and failure wording
    sync.svelte.ts               — PouchDB↔CouchDB live replication + status (spec 2)
    navOverlay.svelte.ts          — reactive singleton: hamburger nav overlay open/closed (spec 7)
    edgeSwipe.ts                   — shared swipe-from-edge gesture, used by the nav overlay and PT drawer
    longpress.ts                    — long-press action (Pointer Events) for removing Recent/Favourite meal chips without a visible × (spec 4.8)
    exportImport.ts                 — full JSON export/import (device settings not restored) + per-collection CSV export (spec 7)
    units.ts                          — body-metric weight/height unit conversion + display (kg/lb/st, cm/m/ft-in)
    pt/
      llm.ts                       — OpenAI-compatible client: model list/reachability, SSE streaming, tool calls
      context.ts                    — builds the compact PouchDB summary sent as the system message
      tools.ts                       — tool schemas, argument validation/description, execution (spec 8)
      chat.svelte.ts                 — reactive PT drawer singleton: messages, tool-call confirm/cancel, streaming, refresh
      markdown.ts                     — snarkdown → DOMPurify pipeline for rendering PT replies (spec 7)
      exerciseLinks.ts                 — auto-links real exercise-name mentions in a rendered PT reply to /exercise/{slug}
    charts/
      LineChart.svelte          — bodyweight/est.1RM series, goal line, event markers
      StackedBarChart.svelte     — weekly volume by category
      Heatmap.svelte               — training heatmap (calendar grid)
      CalorieChart.svelte           — daily calories (bars) + 7-day rolling average (line) + TDEE/target reference line (spec 4.8)
      MacroBar.svelte                — one day's protein/carbs/fat split as a stacked bar (spec 4.8)
      types.ts                      — shared chart prop types
    db/
      schema.ts            — TypeScript types for every doc type (source of truth)
      index.ts              — PouchDB instance, Mango indexes, allByType()/docExists() helpers
      queries.ts             — all CRUD + range queries; Epley/PB, BMI, templates, markers, chat, reference notes (spec 8), meals + saved meals (spec 4.8)
      liveQuery.svelte.ts     — bridges PouchDB's own changes feed into Svelte reactivity
      seed.ts                — idempotent bootstrap: profile/device settings split + reference notes + seed data (self-migrating)
      seedData/
        muscles.ts            — muscle taxonomy seed (34 entries)
        exercises.ts          — starter exercise library seed (67 entries)
    components/
      BackHeader.svelte    — shared back button + title + optional trailing `actions` snippet, used by every drill-down screen
      ConfirmDialog.svelte  — generic backdrop + Cancel/confirm modal, used for exercise deletion
      AppHeader.svelte      — persistent top bar: PT button (top-left) + rest timer chip + hamburger + sync dot
      NavOverlay.svelte      — right-side nav panel: Home/Log/Progress/Config, Lock when enabled, edge-swipe, backdrop
      RestTimerOverlay.svelte — fullscreen flash on rest timer completion
      PtDrawer.svelte          — slide-in PT chat (left edge): markdown bubbles, tool-call confirmation cards (spec 8), pull-to-refresh, offline state
      MuscleBodyDiagram.svelte  — wraps body-muscles' BodyChart: builds bodyState from primary/secondary IDs, front/back toggle
      GymCodeOverlay.svelte      — full-screen gym code + QR, dismiss on tap/Escape/back gesture
    screens/
      Login.svelte             — unlock screen, only when "Require unlock when opening" is on
      Home.svelte            — category grid, metrics entry point, Today strip, templates quick-start, gym code icon, nutrition summary card (spec 4.8)
      CategoryGroups.svelte   — category → muscle groups (auto-skips single-group categories)
      GroupHeads.svelte        — group → heads (auto-skips groups with only one head)
      ExerciseList.svelte       — exercises for a muscle/group + cardio shortcuts + "+ Add exercise" with a category-grouped muscle picker
      ExerciseDetail.svelte      — stats card, muscle diagram, next-set row (+ bodyweight quick-fill), Log set, rest timer, today's sets, delete-with-confirmation, template session pill bar
      CardioLogger.svelte         — cardio session logger (modality/speed/minutes → kcal), gated on logged weight
      MetricsEntry.svelte          — weight/BP/resting-HR entry, always-editable height, live BMI
      MealHistory.svelte             — logged meals by day: expand to edit date/time and macros (one entry, or every entry of that food plus its favourite) or delete
      Timeline.svelte               — reverse-chronological Log feed (logs + cardio + metrics + meals), paginated, jump-to-date
      Progress.svelte                — heatmap + bodyweight/est.1RM/weekly-volume/calorie charts + markers + macro breakdown (spec 4.8)
      MealLogger.svelte               — meal logging: quick-add toggle, label chips, Recent/Favourites quick-pick, save-as-favourite (spec 4.8)
      ConfigScreen.svelte             — sync/AI trainer/gym-code/unit settings, PT instructions + reference notes (spec 8), nutrition settings + BMR/TDEE display + saved meals CRUD (spec 4.8), export/import, rest timer default, templates CRUD, progress markers CRUD
      CreditsScreen.svelte             — OSS library credits
scripts/
  generate-icons.mjs    — generates public/icons/*.png (see decisions above)
nginx/
  default.conf.template — production nginx config, CSP connect-src templated from env vars (spec 7)
Dockerfile               — multi-stage build: compile the PWA, serve via nginx
docker-compose.yml        — single `docker compose up` deployment (spec 7)
tests/
  smoke/                 — 3-test critical-path suite, see "Testing" above and tests/smoke/README.md
```

## CouchDB setup and production headers

The app never provisions or administers CouchDB itself — do this once, by
hand, on the CouchDB server before the first login sync is set up
(the app itself works without it).

### 1. Create the database

Using Fauxton or `curl` against your CouchDB admin account:

```bash
curl -X PUT http://localhost:5984/gymnassa \
  -u admin:<admin-password>
```

### 2. Create a dedicated user, scoped to only that database

```bash
curl -X PUT http://localhost:5984/_users/org.couchdb.user:gymnassa \
  -u admin:<admin-password> \
  -H "Content-Type: application/json" \
  -d '{"name": "gymnassa", "password": "<a-strong-password>", "roles": [], "type": "user"}'
```

Then grant that user (and only that user) access to the `gymnassa`
database's security object — **not** as an admin, as a plain member, and
with no roles that would carry over to any other database:

```bash
curl -X PUT http://localhost:5984/gymnassa/_security \
  -u admin:<admin-password> \
  -H "Content-Type: application/json" \
  -d '{"admins": {"names": [], "roles": []}, "members": {"names": ["gymnassa"], "roles": []}}'
```

This is what makes the "wrong database" security check in the spec's
done-when list pass: this user has no roles, so CouchDB's per-database
`_security` membership list is the *only* thing granting access, and it
only names `gymnassa` — requesting any other database (e.g. another
app's database on the same server) with these credentials must come back `403`.

### 3. Require a valid user (disable the admin party)

In `local.ini` (or via `/_node/_local/_config`):

```ini
[couchdb]
; a fresh install already has no admins defined until one is created above;
; once at least one admin exists, the "admin party" is over automatically.
[chttpd]
require_valid_user = true
; Stops the browser showing its own username/password dialog on a 401; the
; app reports a wrong password itself.
WWW-Authenticate =
```

Confirm: `curl -i http://localhost:5984/gymnassa` with **no** credentials
should return `401` with no `WWW-Authenticate` header, not the database
contents.

### 4. CORS — restrict to the PWA's own origin

```ini
[chttpd]
enable_cors = true

[cors]
origins = https://your-server.tailXXXXX.ts.net
credentials = true
methods = GET, PUT, POST, HEAD, DELETE
headers = accept, authorization, content-type, origin, referer
```

`origins` takes exact origins, not wildcards with credentials enabled —
use the PWA's real Tailscale HTTPS hostname (the same one nginx serves it
from), not `*`.

### 5. Point the app at it

In the app's Config screen: CouchDB URL = the full database URL, e.g.
`https://your-server.tailXXXXX.ts.net/gymnassa` (not just the server root).
Username = `gymnassa`, plus its password, then Save. The sync card shows
whether it connected. The CORS `headers` list above must include
`authorization`.

### Production nginx headers

The `<meta>` CSP in `index.html` is a dev-time fallback only (see the
decisions log above for why it can't be dynamically pinned) — browsers
enforce the *intersection* of every CSP in effect, so it can't just sit
alongside the real nginx header without potentially re-blocking something
the header allows. It's stripped from the production build entirely by a
`transformIndexHtml` Vite plugin in
[vite.config.ts](../vite.config.ts) that only runs for `vite build`, not
`vite dev` (confirmed this exact failure mode once already:
a stale Tailscale-only `connect-src` in the shipped meta tag silently
blocked the sync server even though nginx's own header already
allowed it — two CSPs in effect, browser enforcing the stricter one).
`npm run preview` serves the stripped `dist/` build directly, so it runs
with no CSP at all; that's fine for local previewing, just don't mistake
it for what production actually sends. The nginx config actually serving
the built `dist/` in production sends the real header set, pinned to your
actual tailnet hostnames — this is exactly what
[nginx/default.conf.template](../nginx/default.conf.template) does
automatically as part of the Docker deployment below, so if you're using
that, there's nothing to hand-copy. If you're instead running nginx
directly on your server without Docker, the equivalent static config is:

```nginx
add_header Content-Security-Policy "default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data:; connect-src 'self' https://your-server.tailXXXXX.ts.net https://your-machine.tailXXXXX.ts.net:11434; base-uri 'self'; object-src 'none'; form-action 'none'; frame-ancestors 'none'" always;
add_header X-Content-Type-Options "nosniff" always;
add_header Referrer-Policy "no-referrer" always;
add_header X-Frame-Options "DENY" always;
```

(`frame-ancestors` in the CSP and `X-Frame-Options: DENY` are redundant
with each other by design — `frame-ancestors` is the modern replacement,
`X-Frame-Options` is there for older clients that don't understand it.)
Swap in the real CouchDB and Ollama tailnet hostnames for the two
`connect-src` entries above.

**Behind Cloudflare, an inline `<script>` at the end of `<body>` is not
the app's.** It's Cloudflare's own
bot-management/"challenge platform" JS probe (`__CF$cv$params`, loads
`/cdn-cgi/challenge-platform/scripts/jsd/main.js`), injected into the HTML
at Cloudflare's edge for any zone proxied through it — it's not emitted by
this build (`dist/index.html` has no inline scripts) and not something a
deploy step adds. Left alone deliberately: with `script-src 'self'` and no
`unsafe-inline`/nonce, the CSP above should already block this inline
snippet from executing, which is fine — it's a bot-detection probe, not
anything the app depends on. Loosening `script-src` to let it run would
weaken the real protection (blocking injected/XSS'd inline scripts) for a
script that does nothing for this app's own functionality.

**An external scanner (Mozilla Observatory, security-header checkers,
etc.) run against a Cloudflare-proxied deployment will likely get Cloudflare's own
bot-challenge page instead of this app — not a real scan.** The sign is a `403` with `Cf-Mitigated: challenge`, serving
Cloudflare's own CSP for its Turnstile widget (`'unsafe-eval'`,
`style-src 'unsafe-inline'`, `form-action http: https:`, no
`frame-ancestors` at all). Every "failed" header check such a scan
reports will be about *that* page, not the real nginx header above —
scanners run from cloud/datacenter IPs, which is exactly what Cloudflare's
bot detection flags. To get a scan that actually reaches origin, either
lower that zone's security/bot-fight level temporarily or scan from a
residential IP/real browser instead.

## PT drawer (AI personal trainer)

The PT is optional and off by default on a new install: turn on "Enable AI
personal trainer" in Config. It works with any OpenAI-compatible server
(Ollama, LM Studio, llama.cpp, vLLM, LocalAI), through
`/v1/chat/completions` and `/v1/models`. Config takes a server URL, a model
picked from the server's list, and an API key if the server wants one. All of
it is stored in `settings:device`, so it never syncs and is set per device.

What the server needs:

1. **A context window of at least 16384 tokens.** The PT sends your data with
   every message, about 5000 tokens before any chat history, and the OpenAI
   API has no way to ask for a bigger window. **Ollama defaults to 4096 on a
   16 GB GPU and silently cuts the prompt**, so the PT answers as if it had no
   data about you. Set `OLLAMA_CONTEXT_LENGTH=16384` and restart Ollama. Other
   servers have their own setting for this.
2. **To be reachable from the phone.** Ollama only binds `127.0.0.1` by
   default; set `OLLAMA_HOST=0.0.0.0:11434` (or the machine's Tailscale IP).
   Keep it on the tailnet, never a public address.
3. **To accept the app's origin.** Ollama rejects browser requests from
   origins it doesn't know: set `OLLAMA_ORIGINS` to the address the app is
   served from (for example `https://your-server.tailXXXXX.ts.net`, comma-separate several).
   Other servers have their own CORS setting.
4. **HTTPS, if the app is served over HTTPS** (which it must be to install and
   work offline). Browsers block an HTTPS page from calling an `http://`
   address, so put something like `tailscale serve` in front of the server and
   use that `https://` URL.

Put the server's origin in `OLLAMA_ORIGIN` too, so the production CSP allows
it (see "Docker deployment"; the variable keeps its name whatever server you
run). Models without tool support still work: the request is retried without
tools and the app reads an `ACTION:` line from the reply instead.

## Docker deployment

Builds the PWA and serves it via nginx in one image (spec 7) — meant to
sit alongside the other services already running on your server.

```bash
# Edit docker-compose.yml first — COUCHDB_ORIGIN and OLLAMA_ORIGIN need to
# be your real tailnet origins (scheme + host + port, no path), matching
# whatever CORS already allows on the CouchDB side and whatever Ollama is
# reachable at. Space-separate multiple origins in one variable if needed
# (e.g. both https:// and wss:// for CouchDB).
docker compose up -d --build
```

That's the whole deployment step — `docker compose up` builds the image
(multi-stage: `npm ci && npm run build` in a `node:22-alpine` stage, then
only the static `dist/` output copied into `nginx:1.27-alpine`; the
toolchain itself never ships) and starts serving on port 8080 (change the
`ports:` mapping in [docker-compose.yml](../docker-compose.yml) if that
collides with something else already running).

Without compose, the equivalent is:

```bash
docker build -t gymnassa .
docker run -d --name gymnassa -p 8080:80 \
  -e COUCHDB_ORIGIN="https://your-server.tailXXXXX.ts.net:8443" \
  -e OLLAMA_ORIGIN="https://your-machine.tailXXXXX.ts.net:11434" \
  gymnassa
```

**Changing origins later never needs a rebuild** — stop the container,
change the env vars, start it again. They're substituted into the nginx
config at container *start* (via nginx's own template mechanism — see the
decisions log above), not baked into the image at build time.

Once it's up, run through the "CouchDB setup" steps above against this
deployment's real origin (not `localhost`) and confirm `curl -I` on the
site shows the CSP/`X-Content-Type-Options`/`Referrer-Policy`/
`X-Frame-Options` headers from `nginx/default.conf.template`.

The image is built and run this way on the author's own server, using a
separate compose file. The [docker-compose.yml](../docker-compose.yml) here has
placeholder origins and has not been tested as it stands.

## Backup

Include the `gymnassa` CouchDB database (that one database is enough, not the
whole CouchDB data directory) in the server's
regular backups, e.g.:

```bash
curl -X GET http://localhost:5984/gymnassa/_all_docs?include_docs=true \
  -u gymnassa:<password> > gymnassa-backup-$(date +%F).json
```

or a full CouchDB-native backup of just that database via `couchbackup`/
`couchrestore` if that's already the pattern in use for other databases on
the server.

Config → Data → **Export JSON** gives a second, app-independent copy that
doesn't require server access at all — a full dump of every doc
(exercises, logs, cardio, metrics, templates, settings, chat history) in
one file. Exporting, wiping the local database and importing the file
restores everything except **device settings** (`settings:device`): the sync
URL, username, password, app lock and other per-device options. Enter those
again in Config. The password is never written to the file, and import skips
device settings so a file can't redirect sync to another server. Import
overwrites documents with the same id and keeps anything added since the
export.
**Export CSV** additionally gives four spreadsheet-friendly files
(exercises/logs/metrics/cardio) for anyone who just wants to look at the
numbers outside the app — that path is read-only convenience, not
something Import ever reads back.

## Testing

`npm run test:smoke` — a small smoke suite (not broad coverage, on purpose)
covering the paths a regression would actually hurt on: logging a set end to
end (with a direct PouchDB read, not just a UI-text check), real two-way
replication through the shipped `isSyncableDoc` filter, the offline app lock,
stored sync credentials (Basic auth on every request, password absent from the
screen and exports, failure reasons and retry), PT reply sanitising, the PT
`log_meal` and supplement tools, the PT's OpenAI-compatible client, PT context freshness and last-write-wins conflict
resolution. The sync server is mocked on a host
that can't exist; no test reaches a real one.
Needs a Chromium-based browser already installed (`puppeteer-core` never
downloads its own — see [tests/smoke/README.md](../tests/smoke/README.md)
for why, the browser-path override, and what's deliberately out of scope).

## Security posture so far

- Dependencies are pinned to exact versions, except `body-muscles` (`^1.0.0`),
  and the committed lockfile fixes every version that gets installed.
- `npm audit` as of 2026-12-12: nothing in what ships to users
  (`npm audit --omit=dev` is clean). 3 moderate findings remain in build tooling
  (`glob` and `minimatch`, via `vite-plugin-pwa`'s `workbox-build`); npm's only
  fix downgrades `workbox-build` and brings in a high-severity package. DOMPurify
  is at 3.5.1.
- An earlier pass (2026-10-27) fixed 8 findings with patch-level version bumps:
  - **1 of the 8 was an actual production-bundle dependency**: DOMPurify
    (critical — several DOM-XSS bypasses), bumped 3.4.13 → 3.4.17. This is
    the one that sanitises PT (LLM) chat replies before they ever reach
    `{@html}` — see [markdown.ts](../src/lib/pt/markdown.ts) — so it got a
    dedicated regression test (`markdown-sanitize.test.mjs` in the smoke
    suite below) rather than just a version bump taken on faith: it
    renders a `<script>` tag, an `onerror` image, a `javascript:` link,
    and an `onload` SVG through a real DOM element and confirms none of
    them survive or execute, alongside confirming normal markdown
    (bold/italic/lists) still renders.
  - **The other 7 were all build/dev-tooling only** (`vite` dev server,
    and `devalue`/`fast-uri`/`minimatch`/`brace-expansion`/
    `serialize-javascript`/`source-map-js` — all transitive dependencies
    of `svelte`, `vite`, or `vite-plugin-pwa`'s `workbox-build`), never
    reachable from the production bundle (confirmed by grepping the built
    `dist/assets/*.js` output). Fixed by bumping `vite` (6.4.3 → 6.4.5) and
    the `brace-expansion` `overrides` pin (5.0.9 → 5.0.12); the rest were
    resolved automatically by `npm audit fix` once upstream packages
    picked up the patched versions.
  - The `uuid` override remains, forced for the same reason as always
    (`pouchdb-*` hasn't picked up the patched version upstream).
- **Data at rest on device:** there is still no in-app encryption of the
  local PouchDB/IndexedDB data itself — the optional app lock gates the *UI*,
  not the on-disk data, which is the trade-off the original design
  explicitly accepts (device encryption + app login for UI access). If the
  phone itself isn't encrypted, someone with physical access to the device
  and its browser profile could still read the raw IndexedDB contents
  without ever seeing the login screen. Worth knowing before relying on
  this for anything sensitive.
- **The sync password is stored on the device** and sent as HTTP Basic auth.
  See "Sync credentials and app lock" for the trade-off.
- **The app lock is optional and off by default.** When on,
  [App.svelte](../src/App.svelte) renders no screen, header or drawer until
  `auth.status === 'unlocked'`, and sync stays stopped.
- **PT chat responses are sanitised before rendering as HTML.** An LLM
  reply is untrusted input exactly like any other server-provided text —
  [markdown.ts](../src/lib/pt/markdown.ts) runs every assistant message
  through DOMPurify after markdown conversion, before it ever reaches
  `{@html}`. User's own messages are never run through markdown/HTML
  rendering at all (shown as plain text), so there's no injection surface
  there regardless.
- **Docker image ships only the built static output**, not the Node
  toolchain or source (multi-stage build) — smaller attack surface and a
  smaller image. The nginx stage sends the full production header set
  (CSP, `X-Content-Type-Options`, `Referrer-Policy`, `X-Frame-Options`) by
  default; there's no way to run the provided image without them short of
  editing the template.

## Local configuration

Nothing about any particular deployment is in the code. The sync server, LLM
server and model are entered in Config on each device. The production CSP gets
its origins from `COUCHDB_ORIGIN` and `OLLAMA_ORIGIN` on the container. For
`npm run dev` and `npm run preview`, copy [.env.example](../.env.local.example) to
`.env.local`.

## Licence

[MIT](../LICENSE). Licences of the libraries in the built app are in
[THIRD_PARTY_NOTICES.txt](../THIRD_PARTY_NOTICES.txt), also shown on the Credits
screen. This app is not medical advice.

## Credits

The MET values behind the cardio calorie estimates are based on the
[Compendium of Physical Activities](https://pacompendium.com).

## Roadmap (spec section 7)

1. ✅ Scaffold — PWA shell, service worker, PouchDB, seed data, settings
2. ✅ Core loop — Home grid, drill-down, exercise detail, tap-to-complete, timeline
3. ✅ Metrics — weight/BP/resting-HR entry, derived BMI, one-time height capture, cardio logger (single-interval; the multi-segment builder is still pending)
4. ✅ Progress, templates, rest timer — heatmap + bodyweight/est.1RM/weekly-volume charts with goal/event markers, named templates with Home quick-start, global rest timer with vibration/notification
5. ✅ Sync + auth — login screen, CouchDB `_session` auth with PBKDF2 offline unlock, live PouchDB↔CouchDB replication with a persistent status indicator, Logout in Config (see "CouchDB setup" above — this step needs a real server to actually log in with)
6. ✅ PT drawer — Ollama chat, streamed responses, PouchDB context summary, pull-to-refresh, offline/retry state, Ollama URL + model in Config (this step needs a reachable Ollama instance to actually chat with — see "PT drawer (Ollama)" above)
7. ✅ Polish — nav overhaul (hamburger + right-side overlay, PT drawer moved to the right with markdown + a teal accent), rest timer moved to the header, export/import (JSON + CSV), muscle SVG + credits screen, gym code + QR, tap-target/empty-state/OLED audit, Docker deployment with env-configurable CSP (see "Docker deployment" above)

## Changelog

- **Verified on a real homelab.** A clean `docker compose up`, a local-only
  start, then connecting the sync server synced a phone and a PC through the
  built-in `/couchdb` proxy. The default app port moved from 8080 to 8044,
  which rarely clashes with other self-hosted apps (the CasaOS entry too).
- **Hardened /couchdb forwarding.** Only `/couchdb/<database>` is
  proxied; the rest of `/couchdb/` is a 404, so `_all_dbs`, `_users`,
  `_utils`, other databases, `../` and its encoded forms (`%2e%2e`, `%2f`)
  and double slashes never reach CouchDB. nginx rate limits the proxy (10 r/s
  per IP, burst 40) and requests without credentials far harder (12 a minute,
  burst 5). nginx can't limit on response status, so failed logins are left to
  CouchDB's `chttpd_auth_lockout` (5 failures, 5 minutes), which setup now
  turns on explicitly. CouchDB's host is resolved at request time, so nginx
  starts and `/healthz` stays healthy even when CouchDB isn't there.
  `npm run test:nginx` runs the real template and hook in a real nginx
  against a mock CouchDB that records what reaches it.
- **Self-hosting.** A `docker-compose.yml` with the app, CouchDB (unpublished,
  on a named volume) and a one-shot `setup` service that creates the
  database, a non-admin user, member permissions, CORS and
  `require_valid_user`, re-runnable, refusing missing or placeholder
  passwords. nginx proxies `/couchdb/<database>` to CouchDB, so phones sync
  same-origin; `COUCHDB_UPSTREAM=` turns that off. A `/healthz` endpoint
  and HEALTHCHECK, a multi-arch build script and a manual Forgejo workflow
  (no pushing), and a CasaOS store entry. Local-only mode got a Config
  warning, a "Connect a sync server" button and a 30-day export reminder.
  Imports are validated document by document and all-or-nothing. The README
  became a self-hosting guide; this diary moved to docs/.
- **The PT knows your supplements.** Its context lists what's on the
  Supplements card and what one dose holds. Three new tools, each confirmed
  before anything is written like the others: `log_supplement` logs a saved
  one exactly as a tap does (its dose, calories, protein and blend, labelled
  "Supplement", 1 to 10 doses), `save_supplement` adds one or changes,
  renames or fills in one (including creatine, BCAA, glutamine, collagen,
  sugar, fibre and sodium), and `delete_supplement` removes one. It won't log
  a supplement with no dose set and is told never to make figures up, so it
  asks you first. The card updates when the PT logs something.
- **Supplements, your way.** The Supplements card starts collapsed and opens
  on tap (it shows "N today" while closed). It starts with only Protein shake
  and Vitamin D3, both empty; everything else is yours to add. A supplement has
  an amount and unit (g, mg, µg, IU, ml, scoop, capsule or tablet), calories,
  protein, and optionally what else is in it: creatine, BCAA, glutamine,
  collagen, sugar, fibre or sodium (so a protein shake can be your own blend).
  Tapping a filled-in one logs it straight away; "Set dose" shows only on empty
  ones, or on all of them under Edit, where you can also rename and delete.
  Undo stays available for as long as anything was logged today, removing the
  newest entry each time. Existing installs lose the earlier starters they
  never edited; edited ones stay. Carbs and fat are no longer on the form.
- **Quicker meal logging.** A Supplements card on the meal screen, "Log again
  now" on the confirmation for eating several of the same thing, and
  Favourites and Recent search boxes that are always visible and open the list
  as you type. Supplements are logged as meals labelled "Supplement", so they
  count towards calories and protein, and are kept out of Recent.
- **PT connection status.** A PT server that can't be reached shows a red "!"
  on the PT button and "Unable to connect to PT" inside the chat; the header's
  centre chip is only for the main database connection. The sync chip now says
  "Network can't be reached" for any server, not just Tailscale ones.

- **Any OpenAI-compatible server.** The PT moved from Ollama's `/api/chat` to
  `/v1/chat/completions`, with an on/off switch, a model list and an optional
  API key in Config. Ollama users must set `OLLAMA_CONTEXT_LENGTH=16384`.

- **Last write wins.** Sync conflicts are resolved by newest `updatedAt`, and
  seeded docs are dated to the epoch so a new device can't overwrite real data.

- **Stored sync credentials.** Replaced the CouchDB `_session` cookie login
  with HTTP Basic using credentials saved on the device; the login screen
  became an optional app lock; sync failures now say why and retry with
  backoff. After updating, enter the password once in Config.

- **Phase 1 — Scaffold.** PWA shell (installable, service worker precache),
  PouchDB/IndexedDB setup, seed data (34-entry muscle taxonomy, 67-entry
  exercise library), the settings singleton.
- **Phase 2 — Core loop.** Home category grid → muscle group/head
  drill-down → exercise detail with tap-to-log sets → reverse-chronological
  Log feed; adding a custom exercise inline. Found and fixed a
  non-distributive `Omit<Union, K>` TypeScript gotcha along the way (see
  the decisions log).
- **Phase 3 — Metrics.** Weight/blood-pressure/resting-HR entry with
  derived BMI, one-time height capture, and a single-interval cardio
  logger using real logged bodyweight for its kcal estimate.
- **Phase 4 — Progress, templates, rest timer.** A training heatmap and
  bodyweight/est.1RM/weekly-volume charts with goal lines and event
  markers; named templates that pre-create today's log stubs from Home;
  a global rest timer (survives navigation) with vibration/notification.
- **Phase 5 — Sync + auth.** A real login screen backed by CouchDB
  `_session` cookie auth with a PBKDF2 offline-unlock fallback (so
  airplane mode works after the first online login); live two-way
  PouchDB↔CouchDB replication with a persistent status indicator. Found
  and fixed two real bugs during verification: a settings-persistence
  bug in the login form's change-detection logic, and a race between two
  independent call sites both starting replication.
- **Phase 6 — PT drawer.** A slide-in chat backed by a local Ollama
  instance over Tailscale — the one feature that needs a network
  connection — with a compact PouchDB context summary (training history,
  PBs, cardio totals, body metrics) sent as the system message, streaming
  responses, pull-to-refresh, and an offline/retry state. Found and fixed
  a bug where the sync status indicator could claim "Synced" while fully
  offline, because PouchDB's own `paused` event doesn't reliably
  distinguish a hard connection failure from "nothing to sync."
- **Phase 7 — Polish, nav overhaul, final features.** Replaced the bottom
  tab bar with a persistent header (hamburger menu + rest timer chip) and
  a right-side nav overlay; moved the PT drawer to the right edge with a
  teal accent and markdown-rendered (sanitised) replies; added
  JSON export/import plus per-collection CSV export; a gym entry code
  with QR display; original front/back muscle diagrams with per-exercise
  highlighting; a tap-target/empty-state/OLED pass; and a Docker
  deployment with the CSP's `connect-src` configurable via environment
  variables at deploy time.
