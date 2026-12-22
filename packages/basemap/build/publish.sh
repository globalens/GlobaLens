#!/usr/bin/env bash
# Put a build's two map files in storage under their content hash (ADR-0038).
#
#   publish.sh FOLDER https://<public address>/
#
# FOLDER holds basemap/<hash>.pmtiles and geo/<hash>.pmtiles, as build.sh writes them. A file that
# is there already is left alone: the storage refuses to overwrite it. Each one is then read back
# through the public address, whole and by range, before anything may point at it.
#
# It needs AWS_ACCESS_KEY_ID and AWS_SECRET_ACCESS_KEY (an R2 token for the bucket globalens-cdn
# alone) and R2_ENDPOINT. .github/workflows/basemap-publish.yml is the only caller.
set -euo pipefail

folder="${1:?the folder with basemap/ and geo/}"
public="${2:?the public address of the storage, with a slash at the end}"
bucket=globalens-cdn
back="$(mktemp -d)"
trap 'rm -rf "$back"' EXIT

sha() { sha256sum "$1" | cut -d ' ' -f 1; }

count=0
for file in "$folder"/basemap/*.pmtiles "$folder"/geo/*.pmtiles; do
  key="${file#"$folder"/}"
  name="$(basename "$file" .pmtiles)"
  hash="$(sha "$file")"
  if [[ ! "$name" =~ ^[0-9a-f]{32}$ || "${hash:0:32}" != "$name" ]]; then
    echo "::error title=basemap::$key is not named after its content"
    exit 1
  fi

  if aws s3api put-object --endpoint-url "$R2_ENDPOINT" --region auto --bucket "$bucket" --key "$key" \
    --body "$file" --if-none-match '*' --content-type application/vnd.pmtiles \
    --cache-control 'public, max-age=31536000, immutable' > "$back/log" 2>&1; then
    echo "uploaded $key"
  elif grep --quiet 'PreconditionFailed' "$back/log"; then
    echo "$key is there already"
  else
    cat "$back/log"
    exit 1
  fi

  curl --silent --show-error --fail --retry 5 --retry-delay 5 --retry-all-errors --output "$back/whole" "$public$key"
  if [ "$(sha "$back/whole")" != "$hash" ]; then
    echo "::error title=basemap::$public$key is not the file that was built"
    exit 1
  fi
  status="$(curl --silent --show-error --fail --retry 5 --retry-delay 5 --output "$back/start" \
    --write-out '%{http_code}' --range 0-126 "$public$key")"
  if [ "$status" != 206 ] || ! cmp --silent "$back/start" <(head -c 127 "$file"); then
    echo "::error title=basemap::$public$key does not answer a byte range (status $status)"
    exit 1
  fi
  count=$((count + 1))
done
if [ "$count" != 2 ]; then
  echo "::error title=basemap::expected one basemap and one geo file, found $count"
  exit 1
fi
