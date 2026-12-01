#!/usr/bin/env bash
# Build the basemap's two PMTiles files (P1 task 18, docs/adr/0021-basemap-build-tools.md):
#
#   basemap/<hash>.pmtiles  the world to zoom 6, extracted from a Protomaps daily build
#   geo/<hash>.pmtiles      Natural Earth's countries and ADM1, keyed by GDELT's codes (Q16)
#
# <hash> is the first 32 hex digits of the file's SHA-256.
#
#   mise exec -- pnpm --filter @globalens/basemap extract [--newest | --protomaps KEY]
#        [--out DIR] [--reports DIR]
#
# By default it rebuilds from the Protomaps build that pins.json records, into .data/cdn at the
# repository root (git-ignored), laid out like the cdn bucket, so a local server can serve that
# folder as the data plane. --newest takes the newest daily build instead, as the pull-request check
# does. manifest.json (for build/pin.ts), the keys report and the code list go to
# .data/basemap-build. Needs Docker and Node 26; the tools run in the image Dockerfile pins.
set -euo pipefail

here="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
package="$(dirname "$here")"
root="$(cd "$package/../.." && pwd)"
out="$root/.data/cdn"
reports="$root/.data/basemap-build"
choice=(--pins "$package/pins.json")

while (($# > 0)); do
  case "$1" in
    --newest) choice=(--newest) ;;
    --protomaps) choice=(--key "${2:?--protomaps needs a build such as 20261128.pmtiles}"); shift ;;
    --out) out="${2:?--out needs a folder}"; shift ;;
    --reports) reports="${2:?--reports needs a folder}"; shift ;;
    --) ;;
    *) echo "build.sh: unknown argument: $1" >&2; exit 2 ;;
  esac
  shift
done

if (($(node -p 'process.versions.node.split(".")[0]') < 26)); then
  echo "build.sh: the TypeScript steps need Node 26 or later; run it through mise exec --" >&2
  exit 2
fi

image="globalens-basemap-tools"
echo "== tools image (tippecanoe, pmtiles), linux/amd64"
docker build --quiet --platform linux/amd64 --tag "$image" "$here" > /dev/null

work="$(mktemp -d)"
trap 'rm -rf "$work"' EXIT
tools() {
  docker run --rm --platform linux/amd64 --user "$(id -u):$(id -g)" \
    --volume "$work:/work" --workdir /work "$image" "$@"
}

echo "== Protomaps build"
curl --fail --silent --show-error --retry 3 --output "$work/builds.json" \
  https://build-metadata.protomaps.dev/builds.json
node "$here/resolve.ts" --builds "$work/builds.json" "${choice[@]}" > "$work/protomaps.json"
key="$(node -p 'JSON.parse(require("node:fs").readFileSync(process.argv[1], "utf8")).key' "$work/protomaps.json")"
if [[ ! "$key" =~ ^[0-9]{8}\.pmtiles$ ]]; then
  echo "build.sh: not a daily build: $key" >&2
  exit 1
fi
echo "$key"

echo "== the world to zoom 6"
tools pmtiles extract "https://build.protomaps.com/$key" basemap.pmtiles --maxzoom=6 --quiet
tools pmtiles verify basemap.pmtiles

echo "== Natural Earth, keyed by GDELT's codes"
node "$here/fetch.ts" --sources "$here/sources.json" --cache "$root/.data/cache/natural-earth" --out "$work"
node "$here/keys.ts" --countries "$work/ne-countries.geojson" --adm1 "$work/ne-adm1.geojson" --out "$work"

echo "== the admin polygons, zoom 0 to 6"
# --detect-shared-borders simplifies a border two polygons share once, the same way for both,
# so neighbouring washes neither overlap nor leave a gap.
tools tippecanoe --output=geo.pmtiles --force --no-progress-indicator --no-tile-stats \
  --minimum-zoom=0 --maximum-zoom=6 --detect-shared-borders \
  --name="GlobaLens admin polygons" \
  --description="Natural Earth countries and ADM1, keyed by GDELT's codes" \
  --attribution="Natural Earth" \
  --named-layer=countries:countries.geojson --named-layer=adm1:adm1.geojson
tools pmtiles verify geo.pmtiles

echo "== named by content"
mkdir -p "$reports"
cp "$work/codes.json" "$work/keys-report.json" "$reports/"
node "$here/manifest.ts" --work "$work" --out "$out" --manifest "$reports/manifest.json" \
  --protomaps "$work/protomaps.json" --sources "$here/sources.json"
echo "manifest: $reports/manifest.json (node packages/basemap/build/pin.ts on it pins these files)"
