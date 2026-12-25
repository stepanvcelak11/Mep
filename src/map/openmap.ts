import { VectorTile, type VectorTileFeature } from '@mapbox/vector-tile';
import { fromVectorTileJs, type VectorTileLayerLike } from '@maplibre/vt-pbf';
import { PbfReader } from 'pbf';

/** Volně dostupné dlaždice OpenFreeMap z dat OpenStreetMap. Adresa se mění s každým vydáním, proto se nejdřív zjistí. */
let planet: Promise<string> | null = null;
const planetUrl = () => (planet ??= fetch('https://tiles.openfreemap.org/planet').then(async (r) => { if (!r.ok) throw new Error(`OpenFreeMap: ${r.status}`); return ((await r.json()) as { tiles: string[] }).tiles[0]; }).catch((e) => { planet = null; throw e; }));
export async function planetTile(z: number, x: number, y: number, signal?: AbortSignal): Promise<Uint8Array> {
  const r = await fetch((await planetUrl()).replace('{z}', `${z}`).replace('{x}', `${x}`).replace('{y}', `${y}`), { signal });
  if (r.status === 404 || r.status === 204) return new Uint8Array(0);
  if (!r.ok) { planet = null; throw new Error(`OpenFreeMap: ${r.status}`); }
  return new Uint8Array(await r.arrayBuffer());
}

/** Co se při stahování oblasti bere z hotových dlaždic; cesty, značky a místa mají vlastní data OSM podrobnější. */
export const BACKDROP = ['ground', 'land', 'water', 'waterway', 'building', 'rail', 'place', 'house'];

type P = Record<string, string | number | boolean>;
type Out = [layer: string, props: P] | null;

const PATHS = new Set(['footway', 'path', 'steps', 'cycleway', 'bridleway', 'pedestrian']);
const ROADS = new Set(['motorway', 'trunk', 'primary', 'secondary', 'tertiary', 'service', 'track']);
const RANK: Record<string, number> = { city: 1, town: 2, village: 3, suburb: 4, hamlet: 5, quarter: 5, neighbourhood: 6, isolated_dwelling: 7 };
const POI: Record<string, string> = { drinking_water: 'water', toilets: 'toilets', bench: 'bench', fuel: 'fuel', charging_station: 'charging', parking: 'parking', hospital: 'hospital', pharmacy: 'pharmacy', castle: 'castle', ruins: 'castle', viewpoint: 'viewpoint', shelter: 'shelter', alpine_hut: 'shelter', wilderness_hut: 'shelter', bus_stop: 'stop', tram_stop: 'stop', station: 'station', halt: 'station', spring: 'spring' };
const COVER: Record<string, string> = { wood: 'forest', grass: 'grass', rock: 'rock', ice: 'rock', sand: 'rock', wetland: 'wetland' };
const USE: Record<string, string> = { residential: 'urban', industrial: 'industry', commercial: 'industry', retail: 'industry', quarry: 'industry', railway: 'industry', cemetery: 'grass', pitch: 'grass' };
/** Česky, jinak latinkou, jinak místně. */
const name = (p: P) => String(p['name:cs'] ?? p['name:latin'] ?? p.name ?? '');

/** Prvek ze schématu OpenMapTiles → vrstva a vlastnosti, které zná náš styl. */
export function translate(layer: string, p: P): Out {
  const c = String(p.class ?? ''), sub = String(p.subclass ?? ''), n = name(p), named: P = n ? { n } : {};
  switch (layer) {
    case 'water': return ['water', {}];
    case 'water_name': return n ? ['water', { n }] : null;
    case 'waterway': return ['river', 'canal', 'stream'].includes(c) ? ['waterway', { k: c, ...named }] : null;
    case 'landcover': return sub === 'park' || sub === 'garden' ? ['land', { k: 'park' }] : COVER[c] ? ['land', { k: COVER[c] }] : null;
    case 'landuse': return USE[c] ? ['land', { k: USE[c] }] : null;
    case 'building': return ['building', {}];
    case 'housenumber': return p.housenumber ? ['house', { n: String(p.housenumber).split('/').pop()! }] : null;
    case 'transportation': {
      if (c === 'rail' || c === 'transit') return ['rail', { k: ['tram', 'subway', 'light_rail', 'narrow_gauge'].includes(sub) ? sub : 'rail' }];
      const k = c === 'path' ? (PATHS.has(sub) ? sub : null) : c === 'minor' ? 'residential' : c === 'busway' ? 'service' : ROADS.has(c) || c === 'ferry' ? c : null;
      if (!k) return null;
      const out: P = { k };
      if (p.ramp) out.ln = 1;
      if (p.brunnel === 'tunnel') out.tn = 1;
      if (p.oneway === 1 || p.oneway === -1) out.ow = p.oneway;
      return ['road', out];
    }
    // Názvy ulic jsou tu zvlášť od čar; `name` žádná čára stylu nekreslí, jen popisky.
    case 'transportation_name': { const r: P = p.ref && ['motorway', 'trunk', 'primary', 'secondary'].includes(c) ? { r: String(p.ref) } : {}; return n || 'r' in r ? ['road', { k: 'name', ...named, ...r }] : null; }
    case 'place': return RANK[c] && n ? ['place', { k: c, n, rank: RANK[c], pop: 100 - Number(p.rank ?? 50) }] : null;
    case 'mountain_peak': return ['poi', { k: 'peak', ...named, ...(p.ele ? { e: Math.round(Number(p.ele)) } : {}) }];
    case 'poi': { const k = POI[sub] ?? POI[c]; return k ? ['poi', { k, ...named }] : null; }
  }
  return null;
}

/** Přeloží dlaždici OpenMapTiles do našich vrstev, takže ji kreslí stejný styl jako stažené mapy. */
export function fromOpenMapTiles(buf: Uint8Array, only?: readonly string[]): Uint8Array {
  const groups: Record<string, { f: VectorTileFeature; p: P }[]> = {};
  let extent = 4096;
  for (const l of Object.values(new VectorTile(new PbfReader(buf)).layers)) {
    for (let i = 0; i < l.length; i++) {
      const f = l.feature(i), t = translate(l.name, f.properties as P);
      if (t && (!only || only.includes(t[0]))) { extent = l.extent; (groups[t[0]] ??= []).push({ f, p: t[1] }); }
    }
  }
  if (!Object.keys(groups).length) return new Uint8Array(0);
  const a = -extent / 32, b = extent - a, layers: Record<string, VectorTileLayerLike> = {
    // Podklad zakryje hrubší mapu pod sebou.
    ground: { name: 'ground', version: 2, extent, length: 1, feature: () => ({ id: undefined, type: 3, extent, properties: {}, loadGeometry: () => [[[a, a], [b, a], [b, b], [a, b], [a, a]].map(([x, y]) => ({ x, y }))] }) as never },
  };
  for (const [n, fs] of Object.entries(groups)) layers[n] = { name: n, version: 2, extent, length: fs.length, feature: (i: number) => { const { f, p } = fs[i]; return { id: undefined, type: f.type, extent, properties: p, loadGeometry: () => f.loadGeometry() } as never; } };
  return fromVectorTileJs({ layers });
}
