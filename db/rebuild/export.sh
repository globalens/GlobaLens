#!/bin/sh
# Print the immutable key under a private export root; pg_dump reads as readonly.
here=$(CDPATH= cd -- "$(dirname -- "$0")" && pwd)
. "$here/common.sh"
[ "$#" -eq 1 ] || fail 'usage: export.sh PRIVATE_EXPORT_DIRECTORY'
root=$1
mkdir -p -- "$root"
[ "$(stat -c '%a' -- "$root")" = 700 ] || fail 'export directory must be private (0700)'
scratch=$(mktemp -d "$root/.p1-export-XXXXXX")
trap 'rm -rf -- "$scratch"' EXIT
shape=$(schema_hash readonly) || exit 1
pg_dump --no-password --username=readonly --format=custom --compress=gzip:6 --data-only \
    --strict-names --no-large-objects --no-owner --no-acl --table=ingest.interval \
    --table=ingest.known_gap --table=ingest.publish_pass --table=prov.source \
    --file="$scratch/data.dump"
check_inventory "$scratch/data.dump"
key="p1/$shape/$(sha "$scratch/data.dump").dump"
mkdir -p -- "$root/p1/$shape"
# A hard link exposes only complete bytes. Never replace an existing archive, even on retry.
if ! ln -- "$scratch/data.dump" "$root/$key" 2>/dev/null; then
    cmp -s -- "$scratch/data.dump" "$root/$key" || fail 'export key exists with different bytes or cannot be created'
fi
printf '%s\n' "$key"
