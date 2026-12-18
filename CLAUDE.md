# GymNassa

Single-user, local-first fitness tracker PWA (Svelte 5 + TypeScript + Vite,
PouchDB syncing to CouchDB, optional "PT" drawer on an OpenAI-compatible LLM
server). [README.md](README.md) is the self-hosting guide;
[docs/build-diary.md](docs/build-diary.md) is the detailed design/decisions
log; [CHANGELOG.md](CHANGELOG.md) is the bug/incident history.

## Commands

```bash
npm run dev          # dev server (PWA/service worker enabled)
npm run build        # production build to dist/
npm run preview      # serve the production build locally
npm run check        # svelte-check (TypeScript + Svelte diagnostics)
npm run test:smoke   # smoke suite (needs a Chromium browser; set SMOKE_BROWSER_PATH if not Edge)
docker compose up -d # app + CouchDB + one-shot setup on 127.0.0.1:8044 (needs .env, see .env.example)
```

## Rules

- All reads and writes go through PouchDB, and the app must keep working
  offline.
- `settings:device` is the only doc that must never sync. The sync filter
  (`isSyncableDoc` in [src/lib/sync.svelte.ts](src/lib/sync.svelte.ts))
  excludes it rather than allow-listing types; keep it that way.
- Log doc IDs are `log:{date}:{exerciseSlug}`, so editing the same exercise on
  the same day on two devices produces a conflict. Only the newer version is
  kept; the other one's sets are lost.
- Conflicts are resolved by last write wins
  ([src/lib/conflicts.ts](src/lib/conflicts.ts)): newest `updatedAt` is kept,
  the other revisions are deleted. So every user edit must set `updatedAt`,
  and anything the app writes by itself (seeding, backfills) must use `EPOCH`
  or leave `updatedAt` alone.
- CouchDB CORS origins are set on the CouchDB server. For the bundled
  Docker stack, the one-shot `setup` service
  ([docker/gymnassa-setup.sh](docker/gymnassa-setup.sh)) sets them from `.env`.
- The image proxies `/couchdb/<database>` (only that database) to CouchDB when
  `COUCHDB_UPSTREAM` is set ([docker/40-gymnassa-config.sh](docker/40-gymnassa-config.sh)),
  and writes `/gymnassa-server.json` so Config can suggest the sync URL. With it
  unset the app is local-only or uses an external CouchDB via `COUCHDB_ORIGIN`.
  CouchDB itself is never published by default; keep it that way.
  Everything else under `/couchdb/` is a 404, the proxy is rate limited
  (10 r/s per IP, much less without credentials), and setup turns on CouchDB's
  auth lockout. `npm run test:nginx` checks all of this against a real nginx
  ([tests/nginx/run.mjs](tests/nginx/run.mjs)); run it after touching the
  template or the hook. `/healthz` must never depend on CouchDB.
- The app must stay fully usable with no sync server (local-only); a device
  can connect one later and its data uploads then.
- Import validates every doc before writing and rolls back on a failed write
  (`validateBundle`/`importJson` in [src/lib/exportImport.ts](src/lib/exportImport.ts)).
  A new doc type needs a rule in `DOC_RULES` there, or imports will reject it.
- No personal host names, IP addresses or server paths in tracked files. They
  come from environment variables (`.env.local`, container env) or user
  settings; deployment notes go in `CLAUDE.local.md`.
- The PT talks to a self-hosted LLM server over a private network, never a
  public endpoint. Its URL, model and API key live only in `settings:device`;
  never display, log or export the key. The server needs a 16384-token context
  (`OLLAMA_CONTEXT_LENGTH=16384`), because the OpenAI API can't ask for it.
- Sync uses HTTP Basic with the username and password stored in
  `settings:device`; there is no `_session` cookie flow. The password is in
  plain text on the device (accepted trade-off, see docs/build-diary.md). Never display
  or log it, and keep it out of exports: `exportImport.ts` strips it and import
  skips `settings:device`.
- The app lock ("Require unlock when opening") is optional and off by default.
  It only guards the UI; unlocking checks a PBKDF2 key, so it works offline.
- Smoke tests must only use the fake sync host in `tests/smoke/_shared.mjs`.

## Workflow

- Never commit directly to `main`. Start each change on a new branch named
  `fix/…` or `feat/…`.
- Before committing, run `npm run check`, `npm run build` and
  `npm run test:smoke`.
- Never create or push tags: releases are done by the owner. (A `v*.*.*` tag
  triggers the image publish workflow.)

## Releasing

- Dependencies changed? Run `node scripts/generate-notices.mjs` (and add any
  new shipped package to its list).
- Image: `scripts/build-image.sh` (amd64 + arm64, tags `latest` and the
  `package.json` version; pushes only with `PUSH=1`). Bump the version in
  `package.json` and `casaos/docker-compose.yml` together.
- Shell scripts under `docker/` must keep LF endings (`.gitattributes`).
- Deployment details are in the gitignored `CLAUDE.local.md`.

## Current state

- **Docker stack verified on real hardware:** a clean `docker compose up`,
  local-only start, then connecting the server from Config synced a phone and a
  PC through the built-in `/couchdb` proxy. Re-test that flow after changing
  the compose file, the setup script, the nginx hook or the template.
- **Backlog:**
  - Multi-interval cardio. The schema already stores an `intervals` array, but
    the logger only ever writes one interval.
  - ~~PT and supplements~~ (done): `log_supplement`, `save_supplement`,
    `delete_supplement` in [src/lib/pt/tools.ts](src/lib/pt/tools.ts), a
    Supplements section in the context, shared logging in
    [src/lib/supplements.ts](src/lib/supplements.ts).
  - ~~New-device first-sync race~~ (done): seeded docs are dated to the epoch.
  - ~~PT fixes~~ (done): `log_meal` tool ([src/lib/pt/tools.ts](src/lib/pt/tools.ts)),
    context rebuilt on drawer open, prompt rule against 4-space list indents and
    emojis, and a ~1.6 g/kg protein default (all in
    [src/lib/pt/chat.svelte.ts](src/lib/pt/chat.svelte.ts)).
- **Security:**
  - Run `npm audit` monthly.
  - The production CSP comes **only** from the nginx header
    ([nginx/default.conf.template](nginx/default.conf.template)), never from a
    `<meta>` tag. The dev-only meta CSP in `index.html` is removed from builds
    by the `transformIndexHtml` plugin in [vite.config.ts](vite.config.ts).
    Keep it that way: two CSPs in effect means the browser enforces the
    stricter one, and that has already blocked sync once.

@CLAUDE.local.md
