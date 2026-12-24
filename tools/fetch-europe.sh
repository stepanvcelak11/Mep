#!/usr/bin/env bash
# Stáhne státy z Geofabriku a nechá z nich jen hlavní tahy: tools/fetch-europe.sh <výstup.osm.pbf> <stát>…
set -euo pipefail
out=$1; shift
tmp=$(mktemp -d); parts=(); missing=()
for c in "$@"; do
  if curl -fsSL --retry 4 --retry-delay 10 -o "$tmp/in.osm.pbf" "https://download.geofabrik.de/europe/$c-latest.osm.pbf"; then
    osmium tags-filter "$tmp/in.osm.pbf" -o "$tmp/$c.osm.pbf" --overwrite \
      w/highway=motorway,motorway_link,trunk,trunk_link,primary,primary_link w/route=ferry n/place=city,town
    parts+=("$tmp/$c.osm.pbf"); echo "$c: $(du -h "$tmp/$c.osm.pbf" | cut -f1)"
  else missing+=("$c"); fi
  rm -f "$tmp/in.osm.pbf"
done
osmium merge "${parts[@]}" -o "$out" --overwrite
rm -rf "$tmp"
if [ ${#missing[@]} -gt 0 ]; then echo "::warning::Nestaženo: ${missing[*]}"; fi
