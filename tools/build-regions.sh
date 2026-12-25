#!/usr/bin/env bash
# Vyrobí české balíčky: tools/build-regions.sh <czech.osm.pbf> <výstup>
# Silnice celého Česka a podrobné díly podle tools/grid.ts. Potřebuje osmium-tool a jq.
set -euo pipefail
src=$1 out=$2 tmp=$(mktemp -d)
mkdir -p "$out"

osmium tags-filter "$src" -o "$tmp/roads.osm.pbf" --overwrite \
  w/highway=motorway,motorway_link,trunk,trunk_link,primary,primary_link,secondary,secondary_link,tertiary,tertiary_link,unclassified \
  w/route=ferry w/waterway=river nwr/natural=water nwr/landuse=forest,residential n/place r/type=restriction
jq -r '.[] | select(.detail == "roads") | [.id, (.bbox | map(tostring) | join(",")), .name] | @tsv' packs/regions.json |
while IFS=$'\t' read -r id bbox name; do
  npx tsx tools/build-pack.ts --in "$tmp/roads.osm.pbf" --extracted --czech --id "$id" --name "$name" --detail roads --bbox="$bbox" --out "$out" < /dev/null
done
rm -f "$tmp/roads.osm.pbf"

# Nejdřív svislé pruhy, z nich teprve díly: každý průchod pak čte jen malý soubor.
# Osmium si pro každý výřez drží bitmapu všech uzlů planety, proto se dělá jen pár výřezů naráz.
npx tsx tools/grid.ts > "$tmp/grid.json"
vyrez() { osmium extract --config "$1" --strategy smart --option types=multipolygon --overwrite "$2"; }
strips=$(jq '[.[].col] | max / 2 | floor' "$tmp/grid.json")
for ((s = 0; s <= strips; s += 2)); do
  jq --arg d "$tmp" --argjson s "$s" '{directory: $d, extracts: [group_by(.col / 2 | floor)[] | {k: (.[0].col / 2 | floor), b: map(.bbox)} | select(.k >= $s and .k < $s + 2)
    | {output: "strip\(.k).osm.pbf", bbox: [(.b | map(.[0]) | min), (.b | map(.[1]) | min), (.b | map(.[2]) | max), (.b | map(.[3]) | max)]}]}' "$tmp/grid.json" > "$tmp/strips.json"
  vyrez "$tmp/strips.json" "$src"
  for ((k = s; k < s + 2 && k <= strips; k++)); do
    n=$(jq --argjson k "$k" '[.[] | select((.col / 2 | floor) == $k)] | length' "$tmp/grid.json")
    for ((i = 0; i < n; i += 3)); do
      jq --arg d "$tmp" --argjson k "$k" --argjson i "$i" '[.[] | select((.col / 2 | floor) == $k)][$i:$i + 3] | {directory: $d, extracts: map({output: "\(.id).osm.pbf", bbox})}' "$tmp/grid.json" > "$tmp/cells.json"
      vyrez "$tmp/cells.json" "$tmp/strip$k.osm.pbf"
      jq -r --argjson k "$k" --argjson i "$i" '[.[] | select((.col / 2 | floor) == $k)][$i:$i + 3][] | [.id, (.bbox | map(tostring) | join(","))] | @tsv' "$tmp/grid.json" |
        xargs -P 3 -L 1 sh -c 'NODE_OPTIONS=--max-old-space-size=4500 npx tsx tools/build-pack.ts --in "$0/$2.osm.pbf" --extracted --czech --id "$2" --name auto --detail full --bbox="$3" --out "$1" > "$0/$2.log" 2>&1 < /dev/null; r=$?; tail -n 1 "$0/$2.log" | sed "s/^/$2/"; [ $r = 0 ] || { cat "$0/$2.log"; exit 1; }' "$tmp" "$out"
      rm -f "$tmp"/cz-*.osm.pbf
    done
    rm -f "$tmp/strip$k.osm.pbf"
  done
  echo "pruhy do $((s + 1)) hotové, volná paměť $(free -m | awk '/Mem/{print $7}') MB, $(du -sh "$out" | cut -f1)"
done
rm -rf "$tmp"
