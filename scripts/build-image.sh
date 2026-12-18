#!/bin/sh
# Builds the GymNassa image for amd64 and arm64 (Raspberry Pi 4/5 and other
# 64-bit ARM boards), tagged with the version from package.json and `latest`.
# Never pushes unless you ask it to.
#
#   scripts/build-image.sh                         # build both platforms (check only, nothing stored)
#   LOAD=1 scripts/build-image.sh                  # build this machine's platform into local Docker
#   IMAGE=registry.example.com/you/gymnassa PUSH=1 scripts/build-image.sh   # build both and push
#
# Needs Docker with buildx. Building arm64 on an amd64 machine (or the other way
# round) also needs QEMU emulation, once per machine:
#   docker run --privileged --rm tonistiigi/binfmt --install all
set -eu

cd "$(dirname "$0")/.."

image="${IMAGE:-gymnassa}"
platforms="${PLATFORMS:-linux/amd64,linux/arm64}"
version=$(sed -n 's/^[[:space:]]*"version":[[:space:]]*"\([^"]*\)".*/\1/p' package.json | head -n 1)
[ -n "$version" ] || { echo "build-image: couldn't read the version from package.json" >&2; exit 1; }

set -- --platform "$platforms" --build-arg "VERSION=$version" -t "$image:$version" -t "$image:latest"

if [ "${PUSH:-}" = 1 ]; then
  case "$image" in
    */*) ;;
    *) echo "build-image: PUSH=1 needs IMAGE set to a registry path, e.g. IMAGE=registry.example.com/you/gymnassa" >&2; exit 1 ;;
  esac
  set -- "$@" --push
  echo "build-image: building $image:$version and :latest for $platforms, then pushing"
elif [ "${LOAD:-}" = 1 ]; then
  # A multi-platform image can't be loaded into the local image store; load this machine's platform only.
  native="linux/$(docker version --format '{{.Server.Arch}}')"
  set -- --platform "$native" --build-arg "VERSION=$version" -t "$image:$version" -t "$image:latest" --load
  echo "build-image: building $image:$version and :latest for $native into local Docker"
else
  echo "build-image: building $image:$version for $platforms (not stored: LOAD=1 to keep it, PUSH=1 to push)"
fi

# A builder that can do multi-platform builds (the default "docker" driver can't).
if ! docker buildx inspect gymnassa-builder >/dev/null 2>&1; then
  docker buildx create --name gymnassa-builder --driver docker-container >/dev/null
fi

docker buildx build --builder gymnassa-builder "$@" .
