# GymNassa

A local-first fitness tracker you host yourself. Log workouts, cardio, body
metrics, meals and supplements on your phone, with progress charts and an
optional AI trainer. It's an installable web app (PWA): your data lives on the
device and works offline, and can sync between devices through your own
CouchDB server.

<!-- Screenshots: add one or two here, e.g.
![Workout logger](docs/screenshots/workout.png)
![Progress charts](docs/screenshots/progress.png)
-->

- No database required: data stays on your device (local-only), or syncs through your own CouchDB server.
- Runs on amd64 and arm64 with Docker. On a Raspberry Pi (4/5) you need a
  **64-bit OS**; the image isn't built for 32-bit.
- The AI trainer is **optional** and off by default. It talks to an
  OpenAI-compatible server you run yourself (Ollama, llama.cpp, LM Studio and
  others).

Built with [Claude Code](https://claude.com/claude-code) under my direction.

## Quick start (Docker)

You need Docker with the Compose plugin. No clone needed: download the compose
file and the settings template into an empty folder.

```bash
mkdir gymnassa && cd gymnassa
curl -fsSLO https://raw.githubusercontent.com/Nassimprog/GymNassa/main/docker-compose.yml
curl -fsSL https://raw.githubusercontent.com/Nassimprog/GymNassa/main/.env.example -o .env
# Edit .env: set COUCHDB_ADMIN_PASSWORD and COUCHDB_APP_PASSWORD
# (12+ characters each, and different from each other).
docker compose up -d
```

This pulls the published image, `ghcr.io/nassimprog/gymnassa`. (Prefer to
build from source? See [Development](#development). The repository is
<https://github.com/Nassimprog/GymNassa.git>.)

Then open <http://localhost:8044> on the same machine. (Port 8044 rarely
clashes with other self-hosted apps; set `APP_PORT` in `.env` to change it.)

**On a headless server** (no browser on the machine itself), go straight to
[HTTPS](#https): the app only listens on `127.0.0.1` by default, and phones need
HTTPS to install it anyway.

The stack has been tested end to end: a clean `docker compose up`, starting
local-only, then connecting the sync server from Config and syncing between a
phone and a PC through the built-in `/couchdb` proxy.

This starts three containers:

| Service   | What it does |
|-----------|--------------|
| `couchdb` | The sync server. Not published to the host: only the app can reach it. Data on the `gymnassa_couchdb-data` volume. |
| `setup`   | Runs on every `docker compose up`, then exits: creates the database, a non-admin user with access to only that database, and requires a login for everything. Safe to re-run. |
| `app`     | The web app (nginx), on `127.0.0.1:8044`. Also forwards `/couchdb/<database>` to CouchDB, so phones sync through the app's own address. |

The stack won't start with a missing variable or a placeholder password: `docker
compose up` names the missing variable, and the `setup` service explains what's
wrong in `docker compose logs setup`. Every setting is described in
[.env.example](.env.example).

## First run

1. Open the app. It works straight away, with no account and no server: data is
   kept on that device.
2. To sync, go to **Config → Sync → Connect a sync server**. The URL is filled in
   for you (`https://your-address/couchdb/gymnassa`). Enter `COUCHDB_APP_USER`
   and `COUCHDB_APP_PASSWORD` from your `.env` and save. Anything already on the
   device is uploaded.
3. Do the same on your other devices. They all share the same data.
4. To install it as an app, use your browser's "Install" or "Add to Home Screen".
   That needs HTTPS (next section).

## HTTPS

Browsers only allow installing a PWA, and only run its offline support, over
HTTPS (or on `localhost`). The app listens on `127.0.0.1:8044` so that a
reverse proxy on the same machine can add HTTPS. Two good options:

### Tailscale serve (private, recommended)

Reachable only from your own devices on your tailnet, with a real certificate.
In the Tailscale admin console, turn on MagicDNS and HTTPS certificates, then on
the server:

```bash
sudo tailscale serve --bg 8044
```

The app is now at `https://<machine-name>.<your-tailnet>.ts.net`. Install
Tailscale on your phone to reach it. Set `APP_PUBLIC_URL` in `.env` to that
address.

### Caddy

Caddy gets and renews certificates by itself. On the same machine, a
`Caddyfile` like:

```caddyfile
gym.example.com {
    reverse_proxy 127.0.0.1:8044
}
```

`gym.example.com` must point at this machine. If that makes the app reachable
from the internet, read [Security](#security) first. To keep it on your LAN
only, point a private DNS name at the machine and use Caddy's DNS challenge,
which needs your DNS provider's Caddy plugin and API token.

## Security

**Never expose CouchDB itself to the internet.** Keep port 5984 unpublished
(the default), or publish it only on a Tailscale or LAN address.

The app's `/couchdb/<database>` path forwards to that one database, behind its
login, so phones sync through the app's own address. If you make the *app*
reachable from the internet, set `COUCHDB_UPSTREAM=` (empty) in `.env` to switch
that path off, and sync over a private network instead (next subsection).

The forwarding is locked down:

- Only `/couchdb/<database>` reaches CouchDB. Anything else under `/couchdb/`
  is a 404, including `_all_dbs`, `_users`, `_utils` (Fauxton), other
  databases and `../` tricks.
- Requests are rate limited to 10 per second per IP address, with a burst
  allowance for a first sync. Requests without credentials are limited to a
  few per minute. Over the limit, the answer is `429`.
- CouchDB locks a user out for 5 minutes after 5 wrong passwords.

If another reverse proxy on the same machine sits in front of the app, every
request seems to come from that proxy. The per-IP limits are then shared by all
your devices, and the lockout effectively applies per user. That's fine for one
person; it just means a wrong password on one phone briefly blocks the others.

`/healthz` doesn't depend on CouchDB, so a local-only container (or one whose
CouchDB is down) still reports healthy.

### Syncing over Tailscale or a LAN, without the proxy

If your app is reachable from the internet, keep sync private: publish CouchDB on a private
address only: uncomment the `ports:` lines under `couchdb` in
[docker-compose.yml](docker-compose.yml) and bind to `127.0.0.1` (then give it
HTTPS on your tailnet with `sudo tailscale serve --bg --https=5984
http://127.0.0.1:5984`; check `tailscale serve --help` for your version), or to a
LAN IP. Never `0.0.0.0` on an internet-facing machine. Then in `.env`:

```bash
COUCHDB_UPSTREAM=
COUCHDB_ORIGIN=https://my-server.my-tailnet.ts.net:5984   # what phones connect to
COUCHDB_CORS_ORIGINS=https://gym.example.com              # the app's address
```

CouchDB needs HTTPS there too, because an HTTPS page can't call plain HTTP. In
the app, use that URL plus `/gymnassa`.

## Updating

```bash
docker compose pull && docker compose up -d
```

Your data is in the volumes and survives updates. Each device picks up the new
version the next time the app is opened. If you pinned a version in
`GYMNASSA_IMAGE`, change it first.

## Backups

- **The volume:** everything synced is in the `gymnassa_couchdb-data` Docker
  volume. Its name is fixed in the compose file, so these commands work
  whatever the folder is called:

  ```bash
  docker compose stop couchdb
  docker run --rm -v gymnassa_couchdb-data:/data -v "$PWD":/backup alpine \
    tar czf /backup/couchdb-$(date +%F).tar.gz -C /data .
  docker compose start couchdb
  ```

  To restore, stop the stack, empty the volume, extract the archive into it the
  same way (`tar xzf ... -C /data`), and start it again.

  Installs from before the names were fixed already used these exact names
  (`gymnassa_couchdb-data` and `gymnassa_couchdb-config`), so nothing needs
  migrating. If you ran the stack from a copy with a different project name,
  check `docker volume ls` and copy the data into the new volume once.

  Because the names are fixed, run one install per machine. A second copy of
  the stack would share (and fight over) the same volumes; to run two, change
  the `name:` of both volumes in `docker-compose.yml` for the second one.
- **In the app:** Config → Data → Export JSON downloads a full backup (without
  your passwords). Import puts it back. It checks every document first and
  either imports all of them or none.

## Local-only or sync

| | Local-only | With sync |
|---|---|---|
| Extra setup | None, no database needed | The Docker stack above, or any CouchDB 3 |
| Where data lives | Only on that device | On each device and on your server |
| Backups | Export regularly: the app reminds you after 30 days | The server holds a copy (back up its volume) |
| Several devices | No | Yes |

A device can start local-only and connect a sync server later; anything already
on it is uploaded then. To run just the app without CouchDB:

```bash
docker run -d -p 127.0.0.1:8044:80 ghcr.io/nassimprog/gymnassa:latest
```

Then the app only connects to its own address (CSP `connect-src 'self'`).

## The AI trainer (optional)

Off by default. Turn it on in Config → AI Personal Trainer and point it at an
OpenAI-compatible server on your private network, such as Ollama, with a model
that supports tool calls. It reads a summary of your logged data and can log
things for you, each one only after you confirm it. The browser connects to
that server directly, so:

- add its address to `OLLAMA_ORIGIN` in `.env` (the CSP blocks it otherwise);
- the server must allow your app's address (for Ollama, `OLLAMA_ORIGINS`);
- give it at least a 16384-token context (`OLLAMA_CONTEXT_LENGTH=16384` for
  Ollama).

## Development

```bash
npm install
npm run dev          # dev server
npm run check        # type check
npm run build        # production build to dist/
npm run test:smoke   # smoke tests (needs Chrome, Edge or Brave: set SMOKE_BROWSER_PATH)
npm run test:nginx   # /couchdb forwarding and rate limits (needs nginx: NGINX_BIN, or NGINX_DOCKER=1)
```

Dev-server settings go in `.env.local` (see [.env.local.example](.env.local.example)).
The design and decision log is in [docs/build-diary.md](docs/build-diary.md),
and bug history in [CHANGELOG.md](CHANGELOG.md).

### Building the image from source

Clone the repository, then use the override file, which builds instead of
pulling (the image is tagged `gymnassa:local`):

```bash
git clone https://github.com/Nassimprog/GymNassa.git && cd GymNassa
cp .env.example .env     # and set the passwords
docker compose -f docker-compose.yml -f docker-compose.build.yml up -d --build
```

To publish multi-arch images yourself:

```bash
scripts/build-image.sh            # amd64 + arm64, a check only
LOAD=1 scripts/build-image.sh     # this machine's platform, into local Docker
IMAGE=registry.example.com/you/gymnassa PUSH=1 scripts/build-image.sh
```

Tags are `latest` plus the version in `package.json`. Pushing a version tag
(e.g. `v0.2.0`, which must match `package.json`) runs
[.github/workflows/publish-image.yml](.github/workflows/publish-image.yml),
which publishes `ghcr.io/nassimprog/gymnassa:0.2.0` and `:latest` for amd64 and
arm64. A manual Forgejo workflow that only builds is in
[.forgejo/workflows/image.yml](.forgejo/workflows/image.yml).

## Your data and privacy

GymNassa has no accounts, analytics or cloud service. Everything you enter,
including the date of birth used to work out your age for the calorie
estimates, is stored on your own device and, if you connect one, on your own
sync server. Nothing goes to me or to any third party. The optional AI trainer
sends a summary of your data (your age, not your date of birth) to the server
you point it at. Exports include your date of birth, so keep them private.
This isn't legal advice: if you host the app for other people, you're the one
responsible for their data.

## Health disclaimer

Not medical advice. Calorie, macro, BMR and TDEE figures are estimates, and the
AI trainer can be wrong. Ask a doctor or dietitian before changing your diet or
training, especially if you have a health condition.

## Licence

MIT © 2026 Nassim Rhaiem, see [LICENSE](LICENSE). Provided as is, without warranty of any kind: you
run it, and look after your data, at your own risk. Third-party licences are in
[THIRD_PARTY_NOTICES.txt](THIRD_PARTY_NOTICES.txt); MET values come from the
Compendium of Physical Activities (see the Credits screen in the app).
