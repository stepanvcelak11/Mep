#!/usr/bin/env bash
# Vyrobí české balíčky z packs/regions.json: tools/build-regions.sh <czech.osm.pbf> <výstup>
# Potřebuje osmium-tool a jq.
set -euo pipefail
src=$1 out=$2 tmp=$(mktemp -d)
mkdir -p "$out"
regions=packs/regions.json

# Osmium si pro každý výřez drží bitmapu všech uzlů planety, deset najednou se do 16 GB nevejde. Proto po dvou.
n=$(jq '[.[] | select(.detail == "full")] | length' $regions)
for ((i = 0; i < n; i += 2)); do
  jq --arg d "$tmp" --argjson i "$i" '{directory: $d, extracts: ([.[] | select(.detail == "full") | {output: (.id + ".osm.pbf"), bbox: .bbox}] | .[$i:$i + 2])}' $regions > "$tmp/extracts.json"
  osmium extract --config "$tmp/extracts.json" --strategy smart --option types=multipolygon --overwrite "$src"
  echo "výřezy $((i + 1))–$((i + 2 > n ? n : i + 2)) z $n, volná paměť $(free -m | awk '/Mem/{print $7}') MB"
done
osmium tags-filter "$src" -o "$tmp/roads.osm.pbf" --overwrite \
  w/highway=motorway,motorway_link,trunk,trunk_link,primary,primary_link,secondary,secondary_link,tertiary,tertiary_link,unclassified \
  w/route=ferry w/waterway=river nwr/natural=water nwr/landuse=forest,residential n/place r/type=restriction

jq -r '.[] | select(.detail == "full" or .detail == "roads") | [.id, .detail, (.bbox | map(tostring) | join(",")), .name] | @tsv' $regions |
while IFS=$'\t' read -r id detail bbox name; do
  in="$tmp/$id.osm.pbf"; [ "$detail" = roads ] && in="$tmp/roads.osm.pbf"
  npx tsx tools/build-pack.ts --in "$in" --extracted --id "$id" --name "$name" --detail "$detail" --bbox="$bbox" --out "$out" < /dev/null
  rm -f "$tmp/$id.osm.pbf"
done
rm -rf "$tmp"
