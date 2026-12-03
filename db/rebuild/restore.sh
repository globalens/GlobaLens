#!/bin/sh
# Restore into a freshly migrated database, against the pointer retained outside that database.
here=$(CDPATH= cd -- "$(dirname -- "$0")" && pwd)
. "$here/common.sh"
[ "$#" -eq 2 ] || fail 'usage: restore.sh ARCHIVE NOW_JSON_FILE_OR_--empty'
archive=$1
name=$(basename -- "$archive")
shape=$(basename -- "$(dirname -- "$archive")")
[ "$(basename -- "$(dirname -- "$(dirname -- "$archive")")")" = p1 ] || fail 'invalid P1 export key'
printf '%s/%s\n' "$shape" "$name" | grep -Eq '^[a-f0-9]{64}/[a-f0-9]{64}\.dump$' || fail 'invalid P1 export key'
scratch=$(mktemp -d)
trap 'rm -rf -- "$scratch"' EXIT
# Use one private copy for both verification and decoding.
cp -- "$archive" "$scratch/data.dump"
[ "$(sha "$scratch/data.dump").dump" = "$name" ] || fail 'archive digest mismatch'
actual_shape=$(schema_hash migrator) || exit 1
[ "$shape" = "$actual_shape" ] || fail 'target schema differs from export schema'
check_inventory "$scratch/data.dump"
pg_restore --data-only --no-owner --no-acl --exit-on-error --file="$scratch/data.sql" "$scratch/data.dump" || fail 'archive cannot be decoded'
if [ "$2" = '--empty' ]; then
    pointer=null
else
    pointer=$(cat -- "$2")
fi
# psql -1 wraps all files in a single transaction. A bad seed, COPY or pointer rolls back
# the copied data and brings the migration seeds back as they were.
psql -X -wq -v ON_ERROR_STOP=1 -U migrator --single-transaction -v pointer="$pointer" \
    -f "$here/prepare.sql" -f "$scratch/data.sql" -f "$here/validate.sql"
