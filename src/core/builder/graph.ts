import { ByteWriter } from '../bytes';
import type { Detail } from '../container';
import type { Dem } from '../dem';
import { climb, distance, projectToSegment } from '../geo';
import type { OsmData, OsmWay } from '../osm';
import { classifyRoad, F, ROAD, type RoadInfo } from '../tags';

/**
 * Z cest OSM udělá routovací graf: uzly jsou křižovatky, hrany úseky mezi nimi.
 * Formát čte `routing/graph.ts` – při změně zvyš GRAPH_VERSION v obou směrech.
 */
export const GRAPH_VERSION = 1;

export interface RoadWay { way: OsmWay; info: RoadInfo }

const MAX_CLASS: Record<Detail, number> = { full: 99, roads: ROAD.unclassified, main: ROAD.primary };
/** Zjednodušení tvaru hran (m) – na trasu nemá vliv, délky se počítají z původní geometrie. */
export const SIMPLIFY: Record<Detail, number> = { full: 1, roads: 4, main: 15 };

export function selectRoads(osm: OsmData, detail: Detail): RoadWay[] {
  const hike = new Set<number>(), bike = new Set<number>();
  for (const r of osm.relations) {
    const s = r.tags.route === 'hiking' || r.tags.route === 'foot' ? hike : r.tags.route === 'bicycle' ? bike : null;
    if (s) for (const m of r.members) if (m.type === 'w') s.add(m.ref);
  }
  const out: RoadWay[] = [];
  for (const way of osm.ways) {
    const info = classifyRoad(way.tags);
    if (!info) continue;
    if (ROAD[info.cls] > MAX_CLASS[detail] && !(info.cls === 'ferry' && info.flags & (F.CAR_F | F.CAR_B))) continue;
    if (hike.has(way.id)) info.flags |= F.HIKE_NET;
    if (bike.has(way.id)) info.flags |= F.BIKE_NET;
    out.push({ way, info });
  }
  return out;
}

export function buildGraph(osm: OsmData, roads: RoadWay[], dem: Dem | null, tolerance = 1): Uint8Array {
  const { coords } = osm;
  const MODES = F.CAR_F | F.CAR_B | F.FOOT | F.BIKE_F | F.BIKE_B;
  const usable = roads.filter((r) => r.info.flags & MODES);

  // 1) Křižovatky = konce cest a uzly použité víckrát.
  const uses = new Uint8Array(coords.size + 1);
  const resolved = usable.map(({ way, info }) => {
    const refs: number[] = [];
    for (const r of way.refs) { const i = coords.find(r); if (i >= 0 && refs[refs.length - 1] !== i) refs.push(i); }
    refs.forEach((i, k) => { uses[i] = Math.min(9, uses[i] + (k === 0 || k === refs.length - 1 ? 2 : 1)); });
    return { refs, info, id: way.id };
  }).filter((r) => r.refs.length > 1);

  // 2) Uzly seřazené podle polohy (dobře se komprimují a blízké leží v paměti u sebe).
  const nodes: number[] = [];
  for (let i = 0; i < coords.size; i++) if (uses[i] > 1) nodes.push(i);
  const cell = (i: number) => Math.floor(coords.lat(i) * 50) * 100000 + Math.floor(coords.lon(i) * 50);
  nodes.sort((a, b) => cell(a) - cell(b) || coords.lon(a) - coords.lon(b));
  const nodeIdx = new Int32Array(coords.size).fill(-1);
  nodes.forEach((n, i) => { nodeIdx[n] = i; });

  // 3) Rozsekat cesty na hrany.
  const names: string[] = [''];
  const nameIdx = new Map<string, number>([['', 0]]);
  const intern = (s: string) => { let i = nameIdx.get(s); if (i === undefined) { i = names.length; names.push(s); nameIdx.set(s, i); } return i; };
  interface Edge { a: number; b: number; pts: number[]; flags: number; speed: number; name: number; way: number }
  const edges: Edge[] = [];
  for (const { refs, info, id } of resolved) {
    const name = intern(info.name && info.ref ? `${info.ref}\t${info.name}` : info.ref ? `${info.ref}\t` : info.name);
    let start = 0;
    for (let k = 1; k < refs.length; k++) {
      if (nodeIdx[refs[k]] < 0) continue;
      edges.push({ a: nodeIdx[refs[start]], b: nodeIdx[refs[k]], pts: refs.slice(start, k + 1), flags: info.flags, speed: info.speed, name, way: id });
      start = k;
    }
  }
  edges.sort((p, q) => p.a - q.a || p.b - q.b);

  // 4) Zákazy odbočení: (hrana příjezdu, hrana odjezdu); hrana*2+1 = proti směru.
  const byWay = new Map<number, number[]>();
  edges.forEach((e, i) => { const l = byWay.get(e.way); if (l) l.push(i); else byWay.set(e.way, [i]); });
  const outAt = new Map<number, number[]>();
  const banned: number[] = [];
  const restr = osm.relations.filter((r) => r.tags.type === 'restriction' && /^(no|only)_/.test(r.tags.restriction ?? ''));
  const vias = new Set<number>();
  for (const r of restr) { const v = r.members.find((m) => m.role === 'via' && m.type === 'n'); const i = v ? coords.find(v.ref) : -1; if (i >= 0 && nodeIdx[i] >= 0) vias.add(nodeIdx[i]); }
  edges.forEach((e, i) => {
    if (vias.has(e.a)) (outAt.get(e.a) ?? outAt.set(e.a, []).get(e.a)!).push(i * 2);
    if (vias.has(e.b)) (outAt.get(e.b) ?? outAt.set(e.b, []).get(e.b)!).push(i * 2 + 1);
  });
  for (const r of restr) {
    const from = r.members.find((m) => m.role === 'from'), to = r.members.find((m) => m.role === 'to');
    const via = r.members.find((m) => m.role === 'via' && m.type === 'n');
    if (!from || !to || !via) continue;
    const vi = coords.find(via.ref);
    const v = vi >= 0 ? nodeIdx[vi] : -1;
    if (v < 0) continue;
    const arrive = (byWay.get(from.ref) ?? []).flatMap((i) => [...(edges[i].b === v ? [i * 2] : []), ...(edges[i].a === v ? [i * 2 + 1] : [])]);
    const leave = (outAt.get(v) ?? []);
    const target = leave.filter((d) => edges[d >> 1].way === to.ref);
    if (!arrive.length || !target.length) continue;
    const ban = r.tags.restriction.startsWith('no') ? target : leave.filter((d) => !target.includes(d));
    for (const a of arrive) for (const b of ban) if (a >> 1 !== b >> 1 || /u_turn/.test(r.tags.restriction)) banned.push(a, b);
  }

  // 5) Zápis po sloupcích.
  const w = new ByteWriter();
  const Q = 1e6;
  const qx = (i: number) => Math.round(coords.lon(i) * Q), qy = (i: number) => Math.round(coords.lat(i) * Q);
  w.varint(GRAPH_VERSION);
  w.deltas(nodes.map(qx)); w.deltas(nodes.map(qy));
  w.deltas(nodes.map((n) => { const e = dem?.at(coords.lon(n), coords.lat(n)) ?? NaN; return Number.isFinite(e) ? Math.round(e * 4) : 0; }));
  w.deltas(edges.map((e) => e.a));
  w.varint(edges.length); for (const e of edges) w.svarint(e.b - e.a);
  w.arr(edges.map((e) => e.flags));
  w.arr(edges.map((e) => e.speed));
  w.arr(edges.map((e) => e.name));
  const lens: number[] = [], ups: number[] = [], downs: number[] = [];
  const gx = new ByteWriter(), counts: number[] = [];
  for (const e of edges) {
    let len = 0, px = qx(e.pts[0]), py = qy(e.pts[0]);
    const eles: number[] = [], keep = simplify(osm, e.pts, tolerance);
    let kept = 0;
    for (let k = 0; k < e.pts.length; k++) {
      const p = e.pts[k], lon = coords.lon(p), lat = coords.lat(p);
      if (k) {
        const lo0 = coords.lon(e.pts[k - 1]), la0 = coords.lat(e.pts[k - 1]), seg = distance(lo0, la0, lon, lat);
        if (dem) { const n = Math.floor(seg / 40); for (let s = 1; s <= n; s++) eles.push(dem.at(lo0 + ((lon - lo0) * s) / (n + 1), la0 + ((lat - la0) * s) / (n + 1))); }
        len += seg;
      }
      if (dem) eles.push(dem.at(lon, lat));
      if (keep[k] && k && k < e.pts.length - 1) { kept++; const x = qx(p), y = qy(p); gx.svarint(x - px); gx.svarint(y - py); px = x; py = y; }
    }
    const c = climb(eles.filter(Number.isFinite), 1);
    counts.push(kept); lens.push(Math.max(1, Math.round(len * 10))); ups.push(Math.round(c.up)); downs.push(Math.round(c.down));
  }
  w.arr(lens); w.arr(ups); w.arr(downs); w.arr(counts);
  const g = gx.done(); w.varint(g.length); w.bytes(g);
  w.strs(names);
  w.arr(banned);
  return w.done();
}

/** Douglas–Peucker bez rekurze; vrací, které body nechat. */
function simplify({ coords }: OsmData, pts: number[], tol: number): Uint8Array {
  const keep = new Uint8Array(pts.length); keep[0] = keep[pts.length - 1] = 1;
  const stack = [[0, pts.length - 1]];
  for (let s = stack.pop(); s; s = stack.pop()) {
    const [i, j] = s, a = pts[i], b = pts[j];
    let far = -1, max = tol;
    for (let k = i + 1; k < j; k++) {
      const m = projectToSegment(coords.lon(pts[k]), coords.lat(pts[k]), coords.lon(a), coords.lat(a), coords.lon(b), coords.lat(b)).dist;
      if (m > max) { max = m; far = k; }
    }
    if (far > 0) { keep[far] = 1; stack.push([i, far], [far, j]); }
  }
  return keep;
}
