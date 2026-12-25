import { GeoJSONVT } from '@maplibre/geojson-vt';
import { fromGeojsonVt } from '@maplibre/vt-pbf';
import type { Feature, Geometry, Position } from 'geojson';
import { contours, type Dem } from '../dem';
import { type BBox, bboxIntersects, boundsOf, latToTile, lonToTile } from '../geo';
import type { OsmData, OsmRelation } from '../osm';
import type { Detail } from '../container';
import { displayName, classifyLand, classifyPoi, F, ROAD, trailColor } from '../tags';
import type { RoadWay } from './graph';
import { PmtilesWriter } from './pmtiles-writer';
import { buildSea } from './sea';

const LAYERS = ['ground', 'land', 'water', 'waterway', 'contour', 'road', 'building', 'rail', 'trail', 'place', 'poi', 'house'] as const;
type Layer = (typeof LAYERS)[number];
type Props = Record<string, string | number>;

const ROAD_MINZ: Record<number, number> = { 1: 5, 2: 6, 3: 7, 4: 9, 5: 10, 6: 11, 7: 12, 8: 12, 9: 13, 10: 12, 11: 12, 12: 13, 13: 12, 14: 13, 15: 13, 16: 13, 17: 7 };
const PLACE_RANK: Record<string, [number, number]> = { city: [1, 5], town: [2, 7], village: [3, 10], suburb: [4, 11], hamlet: [5, 12], quarter: [5, 13], neighbourhood: [6, 13], isolated_dwelling: [7, 14], locality: [7, 14] };

/** Prvky pro mapu: `_z` = nejmenší přiblížení, od kterého se prvek do dlaždic zapíše. */
export function collectFeatures(osm: OsmData, roads: RoadWay[], dem: Dem | null, detail: Detail, bbox: BBox, ground: Feature[] = []): Record<Layer, Feature[]> {
  const out = Object.fromEntries(LAYERS.map((l) => [l, [] as Feature[]])) as Record<Layer, Feature[]>;
  const roadsOnly = detail !== 'full';
  const add = (l: Layer, geometry: Geometry, z: number, props: Props) => out[l].push({ type: 'Feature', geometry, properties: { ...props, _z: z } });

  // Pevnina a přesné pobřeží překryjí hrubou podkladovou mapu Evropy.
  if (detail === 'main') out.ground.push(...ground);
  else if (ground.length) out.ground.push(...ground);
  else {
    const [a, b, c, d] = bbox;
    add('ground', { type: 'Polygon', coordinates: [[[a, b], [c, b], [c, d], [a, d], [a, b]]] }, 8, {});
    for (const p of buildSea(osm, bbox)) add('water', { type: 'Polygon', coordinates: p }, 8, {});
  }

  for (const { way, info } of roads) {
    const line = osm.line(way);
    if (line.length < 2) continue;
    const c = ROAD[info.cls];
    const p: Props = { k: info.cls };
    if (info.name) p.n = info.name;
    if (info.ref) p.r = info.ref;
    if (info.speed) p.sp = info.speed;
    if (info.surface) p.sf = info.surface;
    if (info.flags & F.LINK) p.ln = 1;
    if (way.tags.tunnel && way.tags.tunnel !== 'no') p.tn = 1;
    const cf = info.flags & F.CAR_F, cb = info.flags & F.CAR_B;
    if (!cf !== !cb) p.ow = cf ? 1 : -1;
    add('road', { type: 'LineString', coordinates: line }, Math.max(ROAD_MINZ[c], info.flags & F.LINK ? 10 : 0), p);
  }

  for (const n of osm.nodes) {
    const g: Geometry = { type: 'Point', coordinates: [n.lon, n.lat] };
    const r = PLACE_RANK[n.tags.place ?? ''];
    if (r && n.tags.name && (detail !== 'main' || r[0] <= 2)) add('place', g, r[1], { k: n.tags.place, n: displayName(n.tags), rank: r[0], pop: Math.round((+n.tags.population || 0) / 100) });
    if (!roadsOnly && n.tags['addr:housenumber']) add('house', g, 14, { n: houseLabel(n.tags) });
    const poi = roadsOnly ? null : classifyPoi(n.tags);
    if (poi) add('poi', g, poi === 'peak' || poi === 'station' ? 11 : 13, poiProps(poi, n.tags));
  }

  const waysById = new Map(osm.ways.map((w) => [w.id, w]));
  const addPoly = (tags: Record<string, string>, coordinates: Position[][]) => {
    if (!roadsOnly && tags.building && tags.building !== 'no' && tags.location !== 'underground') {
      add('building', { type: 'Polygon', coordinates }, 14, {});
      if (tags['addr:housenumber']) { const b = boundsOf(coordinates[0]); add('house', { type: 'Point', coordinates: [(b[0] + b[2]) / 2, (b[1] + b[3]) / 2] }, 14, { n: houseLabel(tags) }); }
    }
    const kind = classifyLand(tags);
    if (kind) {
      const b = boundsOf(coordinates[0]), size = Math.max(b[2] - b[0], (b[3] - b[1]) * 1.5);
      const z = size > 0.05 ? 7 : size > 0.015 ? 9 : size > 0.007 ? 11 : size > 0.0035 ? 12 : size > 0.0012 ? 13 : 14;
      const g: Geometry = { type: 'Polygon', coordinates };
      if (kind === 'water') add('water', g, z, tags.name && size > 0.003 ? { n: tags.name } : {});
      else if (detail !== 'main' && !roadsOnly || detail === 'roads' && size > 0.02 && (kind === 'forest' || kind === 'urban')) add('land', g, z, { k: kind });
    }
    const poi = roadsOnly ? null : classifyPoi(tags);
    if (poi && poi !== 'bench') {
      const b = boundsOf(coordinates[0]);
      add('poi', { type: 'Point', coordinates: [(b[0] + b[2]) / 2, (b[1] + b[3]) / 2] }, 13, poiProps(poi, tags));
    }
  };

  for (const w of osm.ways) {
    const t = w.tags;
    if (t.railway && ['rail', 'tram', 'light_rail', 'narrow_gauge', 'subway'].includes(t.railway) && !t.service) {
      if (t.tunnel === 'yes' && t.railway === 'subway') continue;
      const line = osm.line(w);
      if (line.length > 1) add('rail', { type: 'LineString', coordinates: line }, t.railway === 'rail' ? 9 : 13, { k: t.railway });
    } else if (['river', 'canal', 'stream'].includes(t.waterway ?? '') && t.tunnel !== 'culvert') {
      if (roadsOnly && t.waterway !== 'river') continue;
      const line = osm.line(w);
      if (line.length > 1) add('waterway', { type: 'LineString', coordinates: line }, t.waterway === 'river' ? 8 : 12, { k: t.waterway, ...(t.name ? { n: t.name } : {}) });
    } else if (w.refs.length > 3 && w.refs[0] === w.refs[w.refs.length - 1]) {
      const ring = osm.line(w);
      if (ring.length > 3) addPoly(t, [ring]);
    }
  }

  const trail = new Map<number, Set<string>>();
  for (const r of osm.relations) {
    if (r.tags.type === 'multipolygon') {
      const polys = assemble(osm, waysById, r);
      for (const p of polys) addPoly(r.tags, p);
    } else if (!roadsOnly && (r.tags.route === 'hiking' || r.tags.route === 'foot')) {
      const c = trailColor(r.tags);
      if (c) for (const m of r.members) if (m.type === 'w') (trail.get(m.ref) ?? trail.set(m.ref, new Set()).get(m.ref)!).add(c);
    }
  }
  for (const [id, cols] of trail) {
    const w = waysById.get(id);
    const line = w ? osm.line(w) : [];
    // Souběžné značky se kreslí vedle sebe: `o` je pořadí, posun řeší styl.
    if (line.length > 1) [...cols].sort().forEach((c, i) => add('trail', { type: 'LineString', coordinates: line }, 11, { c, o: i - (cols.size - 1) / 2 }));
  }

  if (dem && !roadsOnly) {
    for (const c of contours(dem, 10)) add('contour', { type: 'LineString', coordinates: c.line }, c.ele % 50 === 0 ? 12 : 14, { e: c.ele, m: c.ele % 50 === 0 ? 1 : 0 });
  }
  return out;
}

/** V Česku „123/4“: orientační číslo stačí, celé by se na dům nevešlo. */
const houseLabel = (t: Record<string, string>) => t['addr:streetnumber'] || t['addr:housenumber'].split('/').pop()!.trim();

function poiProps(k: string, t: Record<string, string>): Props {
  const p: Props = { k };
  if (t.name) p.n = t.name;
  if (t.ele && k === 'peak') p.e = Math.round(+t.ele.replace(',', '.')) || 0;
  return p;
}

/** Složí multipolygon z členských cest: vnější prstence + díry. */
function assemble(osm: OsmData, ways: Map<number, { id: number; refs: number[]; tags: Record<string, string> }>, r: OsmRelation): Position[][][] {
  const rings = (role: 'inner' | 'outer') => {
    const parts = r.members.filter((m) => m.type === 'w' && (role === 'inner' ? m.role === 'inner' : m.role !== 'inner'))
      .flatMap((m) => { const w = ways.get(m.ref); return w && w.refs.length > 1 ? [w.refs] : []; });
    const done: number[][] = [];
    const open = new Set(parts);
    const ends = new Map<number, number[][]>();
    for (const p of parts) for (const e of [p[0], p[p.length - 1]]) (ends.get(e) ?? ends.set(e, []).get(e)!).push(p);
    for (const p of parts) {
      if (!open.delete(p)) continue;
      const ring = p.slice();
      while (ring[0] !== ring[ring.length - 1]) {
        const end = ring[ring.length - 1];
        const next = ends.get(end)?.find((q) => open.has(q));
        if (!next) break;
        open.delete(next);
        ring.push(...(next[0] === end ? next : next.slice().reverse()).slice(1));
      }
      if (ring.length > 3 && ring[0] === ring[ring.length - 1]) done.push(ring);
    }
    return done.map((refs) => osm.line({ id: 0, refs, tags: {} })).filter((l) => l.length > 3);
  };
  const outer = rings('outer').map((o) => [o] as Position[][]);
  for (const hole of rings('inner')) {
    const host = outer.find((o) => pointInRing(hole[0], o[0]));
    host?.push(hole);
  }
  return outer;
}

function pointInRing([x, y]: Position, ring: Position[]) {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, yi] = ring[i], [xj, yj] = ring[j];
    if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

/** Dlaždice (MVT) s vrstvami `layers`, klíč „z/x/y“. */
export interface Backdrop { layers: readonly string[]; tiles: Map<string, Uint8Array> }

export function buildTiles(features: Record<Layer, Feature[]>, bbox: BBox, maxZoom: number, onProgress?: (f: number) => void, back?: Backdrop): Uint8Array {
  const pm = new PmtilesWriter();
  const minZoom = 5;
  if (back) for (const l of LAYERS) if (back.layers.includes(l)) features[l] = [];
  LAYERS.forEach((l) => { features[l] = features[l].filter((f) => bboxIntersects(featureBounds(f.geometry), bbox)); });
  const index = LAYERS.map((l) => features[l].length ? [l, new GeoJSONVT({ type: 'FeatureCollection', features: features[l] }, {
    maxZoom, indexMaxZoom: maxZoom, indexMaxPoints: 0, extent: 4096, buffer: l === 'place' || l === 'poi' || l === 'house' ? 0 : l === 'building' ? 16 : 80, tolerance: l === 'contour' ? 6 : l === 'building' ? 1.5 : 3,
  })] as const : null).filter((v) => v !== null);
  let total = 0, done = 0;
  const range = (z: number) => [Math.floor(lonToTile(bbox[0], z)), Math.floor(latToTile(bbox[3], z)), Math.floor(lonToTile(bbox[2], z)), Math.floor(latToTile(bbox[1], z))];
  for (let z = minZoom; z <= maxZoom; z++) { const [a, b, c, d] = range(z); total += (c - a + 1) * (d - b + 1); }
  for (let z = minZoom; z <= maxZoom; z++) {
    const [x0, y0, x1, y1] = range(z);
    for (let x = x0; x <= x1; x++) for (let y = y0; y <= y1; y++) {
      const layers: Record<string, { features: never[] }> = {};
      for (const [name, vt] of index) {
        const t = vt.getTile(z, x, y);
        const fs = t?.features.filter((f) => f.geometry.length && ((f.tags?._z as number) ?? 0) <= z)
          .map((f) => { const { _z, ...tags } = f.tags as Props; void _z; return { ...f, id: undefined, tags }; });
        if (fs?.length) layers[name] = { features: fs as never[] };
      }
      const under = back?.tiles.get(`${z}/${x}/${y}`), over = Object.keys(layers).length ? fromGeojsonVt(layers, { version: 2, extent: 4096 }) : null;
      // Dlaždice je jen řada vrstev za sebou; dokud se názvy neopakují, stačí je spojit.
      if (under?.length && over) { const t = new Uint8Array(under.length + over.length); t.set(under); t.set(over, under.length); pm.add(z, x, y, t); }
      else if (over || under?.length) pm.add(z, x, y, (over ?? under)!);
      if (++done % 50 === 0) onProgress?.(done / total);
    }
  }
  return pm.finish(bbox, [...LAYERS]);
}

function featureBounds(g: Geometry): BBox {
  if (g.type === 'Point') return [g.coordinates[0], g.coordinates[1], g.coordinates[0], g.coordinates[1]];
  if (g.type === 'LineString') return boundsOf(g.coordinates);
  if (g.type === 'Polygon') return boundsOf(g.coordinates[0]);
  return [-180, -90, 180, 90];
}
