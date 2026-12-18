# Smoke suite

`npm run test:smoke`

Tests covering the paths a regression would actually hurt on — not broad
coverage, deliberately. Each test wipes IndexedDB/localStorage, loads the real
app against a dedicated dev server, and drives it like a user would, plus a
direct PouchDB read where the point is to catch "the UI text looked right but
the data wasn't actually written".

The sync server is mocked (`freshPage()` in `_shared.mjs`) on a host that
can't exist. Keep it that way: tests send a username and password, which must
never reach a real server.

- **log-set.test.mjs** — open a seeded exercise, enter weight/reps, tap Log
  set, confirm it shows up in "Today" *and* is persisted.
- **sync.test.mjs** — real two-way PouchDB replication against a second
  local database standing in for "the remote" (no CouchDB server needed).
  Exercises the actual `isSyncableDoc` filter from `sync.svelte.ts`, and
  specifically guards against a stale `settings:device` doc on the remote
  leaking onto a fresh local install — the exact failure class this app
  hit once already (see docs/build-diary.md's Ollama-settings-sync history).
- **offline-unlock.test.mjs** — save sync credentials, turn on "Require unlock
  when opening", reload, go offline: a wrong password is rejected, sync doesn't
  run while locked, and the right password unlocks.
- **sync-credentials.test.mjs** — the app opens without a login by default;
  saved credentials go out as Basic auth on every request, with no cookies and
  no `_session`; the password isn't on screen or in the JSON export; an import
  can't change the connection; a 401 or dead network shows its reason and the
  retry recovers on its own.
- **markdown-sanitize.test.mjs** — `renderMarkdown()` (markdown.ts) is the
  actual XSS defence for PT chat replies, which are untrusted input exactly
  like any other server-provided text. Renders `<script>`, an `onerror`
  image, a `javascript:` link, and an `onload` SVG through a real detached
  DOM element (not a string match) and confirms none of them survive or
  execute, alongside confirming bold/italic/lists still render. Added
  alongside the dompurify 3.4.13 -> 3.4.17 security bump so a future
  dompurify/snarkdown version change can't silently reopen this.
- **pt-supplements.test.mjs** — the PT's supplement tools through
  `parseToolCall` -> `execute()`: an empty starter can't be logged,
  `save_supplement` fills in a blend, `log_supplement` logs two doses as
  "Supplement" meals with the saved figures and dose notes, rename and remove
  an extra, unknown names and units are refused, `delete_supplement`, and the
  Supplements section of the PT's context before and after.
- **log-meal-tool.test.mjs** — drives the real `log_meal` PT tool
  (tools.ts) through `parseToolCall` -> `execute()`, the exact pipeline the
  confirm button calls, then reads the saved `meal:*` doc straight out of
  PouchDB to confirm every field (including fibre/sugar) actually
  persisted — not just that the confirmation description text looked
  right.
- **rest-timer-alert.test.mjs** — a finished rest timer shows "Rest over" with a Dismiss button, keeps
  buzzing until it's dismissed, and stops the vibration when it is.
- **age-from-dob.test.mjs** — the age worked out from a saved date of
  birth (birthday and leap-day edges), that it wins over the older typed-in
  age, and that the PT context carries the age but never the birth date.
- **pt-context-freshness.test.mjs** — logs a bodyweight, then calls
  `buildContextSummary()` (context.ts) directly and confirms it mentions
  that exact weight and TDEE. Exists because the PT drawer's system prompt
  tells the model its data is already there and never to re-ask for it
  (chat.svelte.ts) — a promise that's only honest if the data really is.
- **pt-llm.test.mjs** — the PT against a mocked OpenAI-compatible server:
  off by default, settings stay on the device and the API key out of exports,
  streamed tool calls arrive in fragments and end in a confirmation card, and a
  model without tool support falls back to the `ACTION:` line.
- **pt-offline.test.mjs** — an unreachable PT server shows a red "!" on the PT
  button and "Unable to connect to PT" inside the chat, and leaves the header's
  main connection chip alone; Retry clears both.
- **meal-quick-log.test.mjs** — the Supplements card (hidden until opened,
  only Protein shake and Vitamin D3 to start, both empty; the first tap asks
  for a dose, a blend with creatine and no carbs or fat; "Set dose" only on
  empty ones or under Edit; rename; won't log an empty one; undo until nothing
  is left; "N today" when closed; kept out of Recent; untouched old starters
  removed on upgrade), "Log again now" on the confirmation, and the Favourites
  search that is always visible and narrows the list as you type.
- **exercise-category.test.mjs** — cardio exercises are listed under Cardio
  only, and a category change made through the PT survives the next startup
  seed.
- **sync-conflicts.test.mjs** — real replication against a local database
  standing in for CouchDB: the newer of two edits wins on every side with no
  conflicts left, and a new device's seeded defaults never overwrite the
  user's.
- **local-only.test.mjs** — no sync server at all: Home opens with no setup,
  the status says "Local only", logging works with no errors, Config shows the
  local-only warning and a "Connect a sync server" button (prefilled from the
  host's `/gymnassa-server.json` when it offers one), and the 30-day backup
  reminder shows in Config and on Home until a JSON export.
- **connect-later.test.mjs** — data logged local-only is uploaded when a server
  is connected later through Config, by the real sync code, to a CouchDB
  stand-in backed by an in-browser PouchDB (the fake host's `pouch` mode);
  `settings:device` never goes up and every request uses Basic auth.
- **export-import.test.mjs** — JSON export -> wipe -> import gives back
  identical data without the sync password; files with an unknown type, a
  missing field, a mismatched id, a duplicate, a non-document or a reserved
  field are rejected with a clear message and write nothing; and a write that
  fails part-way is rolled back.
- **settings-migration.test.mjs** — a pre-split `settings:app` doc is split
  into `settings:profile` and `settings:device` with every value kept (PT
  settings move to the device), the old doc is deleted, and a second start
  changes nothing.

## Requirements

A Chromium-based browser already installed (`puppeteer-core` never
downloads its own, by design — this project pins dependencies tightly and
a browser download is a lot of weight for a small suite). Defaults to the
Edge install path on the machine this was built on:

```
C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe
```

Override with `SMOKE_BROWSER_PATH` if that's not where yours lives.

Each test gets its own incognito-style browser context (`freshPage()` in
`_shared.mjs`), not just a new tab: plain tabs share storage, so one test's
saved credentials would carry into the next.

## What this deliberately doesn't cover

Everything else — meal logging, PT tool calls, cardio, templates, Config
screens, charts. Not because they don't matter, but because a *small*
smoke suite that actually gets run and kept up to date beats a *broad*
one that bit-rots. Add a test here if a specific path burns you
badly enough to be worth the maintenance; don't reach for a broad-coverage
rewrite as the default next step.
