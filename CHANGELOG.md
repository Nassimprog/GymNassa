# Changelog

Notable bugs and incidents, newest first. This is a record of *what went
wrong and why* — for routine feature changes, `git log` is the source of
truth.

## 2026-12-12 — Changing an exercise's category through the PT did nothing

**Symptom:** Jump Rope was listed under Legs > Calves. The PT offered to move
it to cardio, and confirming changed nothing.

**Root cause:** its category was already cardio. The muscle lists went by
primary muscle only, and calves is one of Jump Rope's (for the body diagram).
Separately, the startup seed overwrote category and muscles on every built-in
exercise, reverting any PT change to them.

**Fix:** cardio exercises are listed under Cardio only; a changed exercise is
marked `classificationEdited` and the seed leaves it alone; the PT refuses a
category change that would change nothing.

## 2026-11-09 — Progress chart / PT nutrition context silently dropped meals past ~25

**Symptom:** a full week of real, already-synced meal logs (2–8 Nov) was
missing from the Progress calorie trend and the PT's nutrition context,
even though the data was confirmed present in CouchDB the whole time.

**Root cause:** `pouchdb-find`'s `db.find()` silently defaults `limit` to
25 (matching CouchDB's own default) whenever a query doesn't specify one.
`getMealsInRange` — used by both the Progress chart (30-day window) and
the PT's nutrition context — never set one. At a few meals a day, that
cap is reached in under a week, after which every meal past the 25th (in
ascending date order, i.e. the *most recent* days of the window) came
back empty. No error, no warning — it looked exactly like missing data.

**Fix:** added an explicit, generous `limit` to `getMealsInRange` and
`getMealsForDate` (`src/lib/db/queries.ts`). Verified with a seeded
60-meal/30-day test confirming the cap and the fix.

**Red herring:** this was initially (and reasonably, given the symptoms)
investigated as a sync problem — the server restarts/redeploys that week
really had also left real devices with a broken replication checkpoint.
Both things were true and real at once; only one of them explained the
Progress chart. See the next two entries for the sync-side issues, which
are still worth keeping even though they weren't the cause of this one.

## 2026-11-09 — One-off full resync pull didn't actually resync anything

**Symptom:** after fixing the checkpoint issue below, a device that had
already run the (broken) first attempt at the fix reported "Test
connection: success" with no change — because it had already marked
itself as caught up.

**Root cause:** the one-off catch-up pull reused the exact same filter
function as the live sync's own pull half, so PouchDB computed an
identical replication ID for both and read the *same* stuck checkpoint —
completing "successfully" while fetching nothing new.

**Fix:** added `checkpoint: false` to the one-off pull so it genuinely
starts from sequence 0, independent of the live sync's checkpoint. Added
a version marker (`settings:device.fullResyncVersion`) so devices that
already ran the broken attempt re-run the real one instead of skipping it.

## 2026-11-09 — Sync silently stopped reconnecting after server restarts

**Symptom:** after a server restart or redeploy, the app kept behaving as
"logged in" (30-day local session) but replication quietly stopped —
only manually hitting "Test connection" in Settings revived it.

**Root cause:** the CouchDB session cookie replication depends on doesn't
survive a server restart, but nothing re-validated it unless the user
explicitly re-authenticated through Settings. The local login session is
independent of that cookie's validity, so the app never noticed.

**Fix:** reopening/refocusing the app now forces a real sync reconnect
automatically (`src/App.svelte`'s resume handler calls
`syncManager.restart()`), not just a page load.

## 2026-11-0x — PT answered "what's today's date" with a wrong, stale date

**Symptom:** asked for today's date, the PT (Qwen3-8B via Ollama)
answered with a plainly wrong date, in the wrong format, even after being
told the correct one in the system prompt.

**Root cause:** Ollama's small default context window (`num_ctx`) was
silently truncating the system prompt from the front, dropping the early
section that stated the current date before the model ever saw it.

**Fix:** moved the date/time note to the end of the system prompt
(closest to the user's message, safest against front-truncation) and
explicitly requested a larger `num_ctx` (8192) on every Ollama request
instead of trusting its default.
