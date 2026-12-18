#!/bin/sh
# Runs from the nginx image's /docker-entrypoint.d/ on every container start,
# after the CSP template has been rendered.
#
# 1. The CouchDB proxy. Only when COUCHDB_UPSTREAM is set (the bundled
#    docker-compose.yml sets it), nginx forwards /couchdb/<database> to
#    CouchDB on the private Docker network, so the browser syncs with the
#    app's own origin: no CORS, one HTTPS certificate, CouchDB never published.
#    Only that one database is forwarded; everything else under /couchdb/ is a
#    404 from the template (never Fauxton, _users, _all_dbs or _config).
#    Requests are rate limited per client IP, and much more strictly when they
#    carry no credentials (the app always sends them). Wrong passwords are
#    handled by CouchDB's own lockout, which gymnassa-setup turns on.
#    The upstream is looked up per request, not at startup, so nginx (and the
#    /healthz check) works even while CouchDB is down or missing.
# 2. /gymnassa-server.json, which tells the app the sync path to suggest in
#    Config. Empty when there's no proxy, and the app runs local-only.
#
# The paths can be overridden for tests (tests/nginx/run.mjs).
set -eu

conf="${GYMNASSA_NGINX_CONF_DIR:-/etc/nginx/gymnassa}"
limits="${GYMNASSA_LIMITS_FILE:-/etc/nginx/conf.d/gymnassa-limits.conf}"
params="${GYMNASSA_PROXY_PARAMS:-/etc/nginx/gymnassa-proxy-params}"
html="${GYMNASSA_HTML_DIR:-/usr/share/nginx/html}"
mkdir -p "$conf"
rm -f "$conf"/*.conf "$limits"

upstream="${COUCHDB_UPSTREAM:-}"
database="${COUCHDB_DATABASE:-gymnassa}"

case "$database" in
  *[!a-z0-9_-]* | "" | [!a-z]*)
    echo "gymnassa: COUCHDB_DATABASE must start with a letter and use only a-z, 0-9, _ and - (got '$database')" >&2
    exit 1
    ;;
esac

if [ -z "$upstream" ]; then
  printf '{}\n' > "$html/gymnassa-server.json"
  echo "gymnassa: no COUCHDB_UPSTREAM, so no built-in sync server (local-only, or an external CouchDB via COUCHDB_ORIGIN)"
  exit 0
fi

upstream="${upstream%/}"
case "$upstream" in
  http://* | https://*) ;;
  *)
    echo "gymnassa: COUCHDB_UPSTREAM must start with http:// or https:// (got '$upstream')" >&2
    exit 1
    ;;
esac
# scheme://host[:port] only: a path would replace the request's path in proxy_pass.
hostport="${upstream#*://}"
case "$hostport" in
  "" | */* | *[!A-Za-z0-9.:_\[\]-]*)
    echo "gymnassa: COUCHDB_UPSTREAM must be just scheme://host[:port], e.g. http://couchdb:5984 (got '$upstream')" >&2
    exit 1
    ;;
esac

# The resolver for looking the upstream up per request: NGINX_RESOLVER, or the
# container's own (Docker's 127.0.0.11 on a Compose network).
resolver="${NGINX_RESOLVER:-}"
if [ -z "$resolver" ] && [ -r /etc/resolv.conf ]; then
  resolver=$(awk '/^nameserver/ { ns = $2; if (ns ~ /:/) ns = "[" ns "]"; printf "%s ", ns }' /etc/resolv.conf)
fi
resolver_line=""
# A short timeout: if CouchDB can't be found, sync fails fast with a 502 instead of hanging.
[ -n "$resolver" ] && resolver_line="resolver $resolver valid=30s;
resolver_timeout 5s;"

# Rate limits (http context). Keyed on the client address nginx sees: behind a
# reverse proxy on the same host that's the proxy, so the limit is then shared.
cat > "$limits" <<EOF
# Generated at container start from COUCHDB_UPSTREAM; see 40-gymnassa-config.sh.
limit_req_zone \$binary_remote_addr zone=gymnassa_couchdb:10m rate=10r/s;
# Requests with no Authorization header (never the app's own) get their own, much
# smaller allowance; an empty key isn't counted, so requests with one skip it.
map \$http_authorization \$gymnassa_noauth_key {
    ""      \$binary_remote_addr;
    default "";
}
limit_req_zone \$gymnassa_noauth_key zone=gymnassa_noauth:10m rate=12r/m;
EOF

cat > "$params" <<EOF
limit_req zone=gymnassa_couchdb burst=40 delay=20;
limit_req zone=gymnassa_noauth burst=5 nodelay;
limit_req_status 429;
set \$gymnassa_couchdb $upstream;
# /couchdb/<database>/... -> /<database>/... (the normalised path, so no ../ tricks).
rewrite ^/couchdb/(.*)\$ /\$1 break;
proxy_pass \$gymnassa_couchdb;
proxy_http_version 1.1;
proxy_set_header Connection "";
proxy_set_header X-Forwarded-For \$proxy_add_x_forwarded_for;
proxy_set_header X-Forwarded-Proto \$scheme;
# Live sync holds _changes requests open; don't buffer or time them out early.
proxy_buffering off;
proxy_request_buffering off;
proxy_read_timeout 1h;
client_max_body_size 64m;
# The app sends Basic auth itself; never let the browser pop up a login box.
proxy_hide_header WWW-Authenticate;
EOF

cat > "$conf/couchdb-proxy.conf" <<EOF
# Generated at container start from COUCHDB_UPSTREAM; see 40-gymnassa-config.sh.
$resolver_line
location = /couchdb/$database {
    include $params;
}
location /couchdb/$database/ {
    include $params;
}
EOF

printf '{"syncPath":"/couchdb/%s"}\n' "$database" > "$html/gymnassa-server.json"
echo "gymnassa: syncing through /couchdb/$database -> $upstream/$database"
