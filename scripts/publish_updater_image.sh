#!/bin/sh
# Publish the exact local image that passed the offline checks.
set -eu
if [ "$#" -lt 2 ] || [ "$#" -gt 3 ]; then
    echo "Usage: $0 dockerhub-user/repository version [linux/amd64]" >&2
    exit 2
fi
repo=$1
version=$2
platform=${3:-linux/amd64}
tag="$repo:$version"
root=$(CDPATH= cd -- "$(dirname -- "$0")/.." && pwd)
local_id=$(docker image inspect --format '{{.Id}}' "$tag")
actual=$(docker image inspect --format '{{.Os}}/{{.Architecture}}' "$local_id")
if [ "$actual" != "$platform" ]; then
    echo "Expected $platform, found $actual" >&2
    exit 1
fi
sh "$root/scripts/check_updater_image.sh" "$local_id" "$platform"
if [ "$(docker image inspect --format '{{.Id}}' "$tag")" != "$local_id" ]; then
    echo "Local tag changed during image checks" >&2
    exit 1
fi
docker image push "$tag"
docker buildx imagetools inspect "$tag"
