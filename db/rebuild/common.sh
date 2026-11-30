# Helpers for the versioned Phase 1 PostgreSQL export. Sourced by export.sh and restore.sh.
# The working directory is private, created by the caller, and contains only these scratch files.
set -eu
umask 077
export LC_ALL=C
: "${PGDATABASE:?set PGDATABASE to the database being rebuilt}"

fail() { printf '%s\n' "P1 rebuild: $1" >&2; exit 1; }
sha() { sha256sum < "$1" | cut -d ' ' -f 1; }

schema_hash() {
    dbrole=$1
    # Scope changes require a new format. Never snapshot a new table implicitly.
    objects=$(psql -X -Awqt -v ON_ERROR_STOP=1 -U "$dbrole" -f "$here/tables.sql") || fail 'cannot read P1 schema'
    [ "$objects" = 'ingest.interval ingest.known_gap ingest.publish_pass prov.source' ] || fail 'unexpected P1 schema tables'
    pg_dump --no-password --username="$dbrole" --schema-only --schema=ingest --schema=prov \
        --no-owner --no-acl --no-comments --no-security-labels --no-publications --no-subscriptions \
        --file="$scratch/schema.sql" || fail 'cannot dump P1 schema'
    # pg_dump generates a random psql restrict key per invocation. Tool-version comments are
    # not database objects either. Keep all the DDL, including checks, types and indexes.
    sed -e '/^\\restrict /d' -e '/^\\unrestrict /d' -e '/^-- Dumped from database version /d' \
        -e '/^-- Dumped by pg_dump version /d' "$scratch/schema.sql" > "$scratch/schema.ddl" || fail 'cannot normalize P1 schema'
    sha "$scratch/schema.ddl"
}

check_inventory() {
    pg_restore --list "$1" > "$scratch/list" || fail 'unreadable archive inventory'
    grep -Eq '^;[[:space:]]+Format: CUSTOM$' "$scratch/list" || fail 'unsupported archive format'
    actual=$(awk '
        /^;/ || !NF { next }
        NF == 8 && $4 == "TABLE" && $5 == "DATA" { print $6 "." $7; next }
        { print "unexpected" }
    ' "$scratch/list" | sort)
    expected=$(printf '%s\n' ingest.interval ingest.known_gap ingest.publish_pass prov.source)
    [ "$actual" = "$expected" ] || fail 'unexpected archive inventory'
}
