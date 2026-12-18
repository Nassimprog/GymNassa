Work in progress: not yet submitted to the CasaOS app store.

# CasaOS App Store entry

`docker-compose.yml` and `icon.png` here are a GymNassa entry for the
[CasaOS App Store](https://github.com/IceWhaleTech/CasaOS-AppStore), written
against its v2 submission docs (`docs/specs/compose-and-x-casaos.md` and
`docs/specs/assets-and-i18n.md` in that repository, read December 2026).

## Before submitting

1. Publish the image for amd64 and arm64 by pushing a version tag (e.g.
   `v0.2.0`), which runs `.github/workflows/publish-image.yml`. Make the
   `ghcr.io/nassimprog/gymnassa` package public, and keep the tag in the two
   `image:` lines in step with the release.
2. Choose the `x-casaos.id`. It must be reverse-domain style; the placeholder
   `io.github.gymnassa` is not yours to use unless you own that namespace.
3. Fill in `author` and `developer`, and add `website`/`repo` if you like.
4. Optionally add a `thumbnail` and `screenshot-1.png` etc. next to the icon
   (and list them in `screenshot_link`).
5. In a fork of the store repository, copy this folder to `Apps/GymNassa/`, run
   `./scripts/build_dist.sh` (it should produce `dist/index.json`), and open a
   pull request saying it's a new app, what it is, and how you tested it.

## What's in it

- Required top-level `x-casaos` fields: `id`, `main` (the `gymnassa` UI
  service, not CouchDB), `index`, `port_map` (a quoted string), `icon`, `title`,
  `category`, `version`. Plus `tagline`, `description`, `tips.before_install`,
  `architectures`, `author`, `developer`, `scheme`.
- Top-level `name`, which the store's validation requires.
- Data under `/DATA/AppData/gymnassa/`, as other store apps do.
- No per-service `x-casaos` blocks: the v2 docs call those legacy and remove
  them at build time.

## Couldn't confirm

These weren't settled by the docs I could read; check them against the store
repository (`docs/cicd/overview.md`, `.github/workflows/validator.yml`) and
existing apps before submitting:

- **Passwords.** The docs give no guidance. CasaOS installs a store compose file
  as is, with no `.env`, so the passwords are placeholders that the `setup`
  service refuses. The app doesn't start until they're changed in CasaOS's
  settings before install, which the `before_install` tip says. Other store
  apps simply hardcode database passwords; this one deliberately doesn't.
- **One-shot init containers.** No guidance on a service that runs once and
  exits (`setup`, with `restart: "no"` and the app waiting on
  `service_completed_successfully`). CasaOS's dashboard may show it as stopped.
- **Image tags.** Nothing explicit about `latest` versus pinned tags; other apps
  pin versions (some with digests), so this pins `0.3.0` and `couchdb:3.5`.
- **arm64 for CouchDB.** The official `couchdb` image's docs I read didn't state
  its platforms. Check `docker manifest inspect couchdb:3.5` before listing arm64.
- **`$AppID`, `$PUID`, `$PGID`, `$TZ`** variables, asset size limits, the number
  of screenshots, and `store_app_id` (used by some apps, not in the field list).
- **Category.** The allowed values are Media, Productivity, Home, Networking,
  AI, Finance, Social, Developer and Others; none is health or fitness, so this
  uses `Others`.
- **HTTPS.** CasaOS serves apps over plain HTTP on the LAN, so the PWA can't be
  installed to a home screen without a reverse proxy or Tailscale serve in front.
