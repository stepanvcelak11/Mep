import { Grow } from './bytes';

export type Tags = Record<string, string>;
export interface OsmNode { id: number; lon: number; lat: number; tags: Tags }
export interface OsmWay { id: number; refs: number[]; tags: Tags; /** tvar přímo ze serveru, bez uzlů (domy) */ line?: [number, number][] }
export interface OsmRelation { id: number; members: { type: 'n' | 'w' | 'r'; ref: number; role: string }[]; tags: Tags }

/** Úsporný sklad uzlů: seřazená ID + souřadnice v 1e-7°, hledání půlením. */
export class NodeStore {
  private ids = new Grow(Float64Array);
  private xs = new Grow(Int32Array);
  private ys = new Grow(Int32Array);
  private sorted = true;

  add(id: number, lon: number, lat: number) {
    if (this.ids.length && id <= this.ids.a[this.ids.length - 1]) this.sorted = false;
    this.ids.push(id); this.xs.push(Math.round(lon * 1e7)); this.ys.push(Math.round(lat * 1e7));
  }
  get size() { return this.ids.length; }

  private sort() {
    const n = this.ids.length;
    const order = new Uint32Array(n).map((_, i) => i);
    const ids = this.ids.a;
    order.sort((a, b) => ids[a] - ids[b]);
    const id2 = new Grow(Float64Array, n || 1), x2 = new Grow(Int32Array, n || 1), y2 = new Grow(Int32Array, n || 1);
    for (const i of order) { id2.push(ids[i]); x2.push(this.xs.a[i]); y2.push(this.ys.a[i]); }
    this.ids = id2; this.xs = x2; this.ys = y2; this.sorted = true;
  }

  /** Pozice uzlu ve skladu, nebo -1. */
  find(id: number): number {
    if (!this.sorted) this.sort();
    const a = this.ids.a;
    let lo = 0, hi = this.ids.length - 1;
    while (lo <= hi) {
      const m = (lo + hi) >>> 1;
      if (a[m] < id) lo = m + 1; else if (a[m] > id) hi = m - 1; else return m;
    }
    return -1;
  }
  lon(i: number) { return this.xs.a[i] / 1e7; }
  lat(i: number) { return this.ys.a[i] / 1e7; }
}

export class OsmData {
  coords = new NodeStore();
  nodes: OsmNode[] = [];
  ways: OsmWay[] = [];
  relations: OsmRelation[] = [];

  addNode(id: number, lon: number, lat: number, tags?: Tags) {
    this.coords.add(id, lon, lat);
    if (tags && isUsefulNode(tags)) this.nodes.push({ id, lon, lat, tags });
  }

  line(w: OsmWay): [number, number][] {
    if (w.line) return w.line;
    const out: [number, number][] = [];
    for (const r of w.refs) { const i = this.coords.find(r); if (i >= 0) out.push([this.coords.lon(i), this.coords.lat(i)]); }
    return out;
  }
}

function isUsefulNode(t: Tags) {
  return !!(t.place || t.amenity || t.natural || t.tourism || t.historic || t.highway || t.railway || t['addr:housenumber'] || t.public_transport || t.shop);
}

interface OverpassElement {
  type: 'node' | 'way' | 'relation'; id: number; lat?: number; lon?: number; nodes?: number[]; tags?: Tags;
  geometry?: { lat: number; lon: number }[];
  members?: { type: 'node' | 'way' | 'relation'; ref: number; role: string }[];
}

/** Načte odpověď Overpass API (`[out:json]`). */
export const fromOverpass = (json: { elements: OverpassElement[]; remark?: string }) => overpassReader().add(json);

/** Skládá víc odpovědí do jedněch dat; prvky na hranici dílů se nezdvojí. */
export function overpassReader() {
  const d = new OsmData(), seen = { node: new Set<number>(), way: new Set<number>(), relation: new Set<number>() };
  return { data: d, add: (json: { elements: OverpassElement[]; remark?: string }) => readInto(d, seen, json) };
}
function readInto(d: OsmData, seen: Record<'node' | 'way' | 'relation', Set<number>>, json: { elements: OverpassElement[]; remark?: string }): OsmData {
  if (json.remark && /error|timed out|out of memory/i.test(json.remark)) throw new Error('Server OSM nestihl odpovědět. Zkus menší oblast.');
  // Overpass může tentýž prvek vrátit vícekrát (víc příkazů `out`).
  for (const e of json.elements) {
    if (seen[e.type].has(e.id)) continue;
    seen[e.type].add(e.id);
    if (e.type === 'node') d.addNode(e.id, e.lon!, e.lat!, e.tags);
    else if (e.type === 'way') d.ways.push({ id: e.id, refs: e.nodes ?? [], tags: e.tags ?? { building: 'yes' }, ...(e.geometry ? { line: e.geometry.map((p): [number, number] => [p.lon, p.lat]) } : {}) });
    else d.relations.push({
      id: e.id, tags: e.tags ?? {},
      members: (e.members ?? []).map((m) => ({ type: m.type[0] as 'n' | 'w' | 'r', ref: m.ref, role: m.role })),
    });
  }
  return d;
}
