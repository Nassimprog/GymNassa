# Multi-stage build (spec 7): compile the PWA, then serve only the static
# output. The build toolchain (Node, npm, source) never ships in the final
# image.
#
# The build stage runs on the build machine's own platform: its output is
# plain HTML/JS/CSS, the same for every architecture, so a multi-arch build
# (amd64 + arm64, see scripts/build-image.sh) compiles it once, natively.
FROM --platform=$BUILDPLATFORM node:22-alpine AS build
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci
COPY . .
RUN npm run build

FROM nginx:1.27-alpine
ARG VERSION=dev
LABEL org.opencontainers.image.title="GymNassa" \
      org.opencontainers.image.description="Local-first fitness tracker PWA with optional CouchDB sync" \
      org.opencontainers.image.licenses="MIT" \
      org.opencontainers.image.version="$VERSION"

# curl is for the one-shot `setup` service (gymnassa-setup), which talks to
# CouchDB's HTTP API. The web server itself doesn't use it.
RUN apk add --no-cache curl

COPY --from=build /app/dist /usr/share/nginx/html
COPY nginx/default.conf.template /etc/nginx/templates/default.conf.template
COPY docker/40-gymnassa-config.sh /docker-entrypoint.d/40-gymnassa-config.sh
COPY docker/gymnassa-setup.sh /usr/local/bin/gymnassa-setup
RUN chmod 755 /docker-entrypoint.d/40-gymnassa-config.sh /usr/local/bin/gymnassa-setup \
 && mkdir -p /etc/nginx/gymnassa

# Safe empty defaults so the container starts cleanly without them:
#   COUCHDB_ORIGIN / OLLAMA_ORIGIN: extra origins the CSP lets the app connect
#     to. Empty means connect-src 'self' only.
#   COUCHDB_UPSTREAM: CouchDB on the Docker network, e.g. http://couchdb:5984.
#     Empty means no /couchdb/ proxy, and the app runs local-only unless the
#     user points it at a CouchDB elsewhere.
# All are read at container start (no rebuild needed). See .env.example.
ENV COUCHDB_ORIGIN="" \
    OLLAMA_ORIGIN="" \
    COUCHDB_UPSTREAM="" \
    COUCHDB_DATABASE="gymnassa"

EXPOSE 80
HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 \
  CMD wget -q -O /dev/null http://127.0.0.1/healthz || exit 1
