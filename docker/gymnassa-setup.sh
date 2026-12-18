#!/bin/sh
# One-time (and safe to re-run) CouchDB setup for the bundled docker-compose.yml.
# Runs as the `setup` service on every `docker compose up`, and exits once it's done:
#   - refuses to go on with a missing or placeholder password
#   - creates CouchDB's system databases and the app's database
#   - creates (or updates the password of) a non-admin user for the app
#   - gives that user, and only that user, access to the database
#   - requires a valid login for every request, and sets CORS
# The app container waits for this to succeed, so a bad .env stops the stack
# with the message below instead of starting half set up.
set -eu

couch="${COUCHDB_URL:-http://couchdb:5984}"
admin_user="${COUCHDB_ADMIN_USER:-}"
admin_pass="${COUCHDB_ADMIN_PASSWORD:-}"
app_user="${COUCHDB_APP_USER:-}"
app_pass="${COUCHDB_APP_PASSWORD:-}"
database="${COUCHDB_DATABASE:-gymnassa}"
# Only needed when the browser talks to CouchDB directly (CouchDB published for
# Tailscale or LAN use). Through the built-in /couchdb/ proxy it's same-origin.
cors_origins="${COUCHDB_CORS_ORIGINS:-${APP_PUBLIC_URL:-}}"

fail() {
  echo "" >&2
  echo "gymnassa-setup: $*" >&2
  echo "gymnassa-setup: fix .env (see .env.example), then run: docker compose up -d" >&2
  echo "" >&2
  exit 1
}

check_secret() {
  name="$1"
  value="$2"
  [ -n "$value" ] || fail "$name is not set."
  lower=$(printf '%s' "$value" | tr '[:upper:]' '[:lower:]')
  case "$lower" in
    change-me* | changeme* | password* | admin | couchdb | secret | gymnassa | example*)
      fail "$name is still a placeholder or a well-known default. Choose a real password." ;;
  esac
  [ "${#value}" -ge 12 ] || fail "$name must be at least 12 characters."
}

[ -n "$admin_user" ] || fail "COUCHDB_ADMIN_USER is not set."
[ -n "$app_user" ] || fail "COUCHDB_APP_USER is not set."
check_secret COUCHDB_ADMIN_PASSWORD "$admin_pass"
check_secret COUCHDB_APP_PASSWORD "$app_pass"
[ "$app_user" != "$admin_user" ] || fail "COUCHDB_APP_USER must differ from COUCHDB_ADMIN_USER: the app should never hold the admin login."
[ "$app_pass" != "$admin_pass" ] || fail "COUCHDB_APP_PASSWORD must differ from COUCHDB_ADMIN_PASSWORD."
case "$database" in
  *[!a-z0-9_-]* | "" | [!a-z]*) fail "COUCHDB_DATABASE must start with a letter and use only a-z, 0-9, _ and -." ;;
esac
case "$app_user" in
  *[!A-Za-z0-9._-]*) fail "COUCHDB_APP_USER may only use letters, digits, '.', '_' and '-'." ;;
esac

# JSON string contents: escape backslashes and double quotes.
json_escape() {
  printf '%s' "$1" | sed 's/\\/\\\\/g; s/"/\\"/g'
}

body_file=$(mktemp)
trap 'rm -f "$body_file"' EXIT

# req METHOD PATH [JSON]: prints the HTTP status; the response body is in $body_file.
req() {
  if [ $# -ge 3 ]; then
    curl -sS -o "$body_file" -w '%{http_code}' -u "$admin_user:$admin_pass" \
      -X "$1" -H 'Content-Type: application/json' --data-binary "$3" "$couch$2"
  else
    curl -sS -o "$body_file" -w '%{http_code}' -u "$admin_user:$admin_pass" -X "$1" "$couch$2"
  fi
}

expect() {
  status="$1"
  what="$2"
  shift 2
  for ok in "$@"; do
    [ "$status" = "$ok" ] && return 0
  done
  fail "$what failed (HTTP $status): $(cat "$body_file")"
}

echo "gymnassa-setup: waiting for CouchDB at $couch ..."
tries=0
until status=$(req GET /_up 2>/dev/null) && [ "$status" = 200 ]; do
  tries=$((tries + 1))
  if [ "$status" = 401 ]; then
    fail "CouchDB rejected COUCHDB_ADMIN_USER/COUCHDB_ADMIN_PASSWORD. They must match the admin CouchDB was first created with (it keeps them in its volume)."
  fi
  [ "$tries" -lt 60 ] || fail "CouchDB didn't come up within two minutes. Check: docker compose logs couchdb"
  sleep 2
done

for db in _users _replicator _global_changes "$database"; do
  expect "$(req PUT "/$db")" "Creating database $db" 201 202 412
done

user_id="org.couchdb.user:$app_user"
user_json="\"_id\":\"$user_id\",\"name\":\"$app_user\",\"type\":\"user\",\"roles\":[],\"password\":\"$(json_escape "$app_pass")\""
status=$(req GET "/_users/$user_id")
if [ "$status" = 200 ]; then
  rev=$(sed -n 's/.*"_rev":"\([^"]*\)".*/\1/p' "$body_file")
  # Re-running sets the password again, so changing it in .env and re-running rotates it.
  expect "$(req PUT "/_users/$user_id" "{\"_rev\":\"$rev\",$user_json}")" "Updating user $app_user" 201 202
  echo "gymnassa-setup: user $app_user exists, password updated"
else
  expect "$status" "Looking up user $app_user" 404
  expect "$(req PUT "/_users/$user_id" "{$user_json}")" "Creating user $app_user" 201 202
  echo "gymnassa-setup: created user $app_user"
fi

security="{\"admins\":{\"names\":[],\"roles\":[]},\"members\":{\"names\":[\"$app_user\"],\"roles\":[]}}"
expect "$(req PUT "/$database/_security" "$security")" "Setting $database permissions" 200

config() {
  expect "$(req PUT "/_node/_local/_config/$1/$2" "\"$(json_escape "$3")\"")" "Setting $1/$2" 200
}

config chttpd require_valid_user true
# Lock out a username after 5 failed logins for 5 minutes (CouchDB 3.4+; on by
# default there, set here so it can't silently be off). It tracks user + client
# IP; behind the app's proxy every client is the proxy, so in practice it's per
# user, which means someone guessing can also lock you out for those 5 minutes.
config chttpd_auth_lockout mode enforce
config chttpd_auth_lockout threshold 5
config chttpd_auth_lockout max_lifetime 300000
if [ -n "$cors_origins" ]; then
  # Space- or comma-separated in .env; CouchDB wants commas.
  origins=$(printf '%s' "$cors_origins" | tr ' ' ',' | sed 's/,,*/,/g; s/^,//; s/,$//')
  config chttpd enable_cors true
  config cors origins "$origins"
  config cors credentials true
  config cors methods "GET, PUT, POST, HEAD, DELETE"
  config cors headers "accept, authorization, content-type, origin, referer"
  echo "gymnassa-setup: CORS allowed for $origins"
else
  config chttpd enable_cors false
fi

echo "gymnassa-setup: done. In the app: Config > Sync, user '$app_user', database '$database'."
