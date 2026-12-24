import { createReadStream } from 'node:fs';
import { inflateSync } from 'node:zlib';
import { PbfReader } from 'pbf';
import { type BBox, inBBox } from '../src/core/geo';
import { OsmData, type Tags } from '../src/core/osm';

/** Čte soubor po blocích (velké .osm.pbf se nevejdou do jednoho bufferu). */
async function* blobs(path: string): AsyncGenerator<{ type: string; data: Uint8Array }> {
  let buf: Buffer = Buffer.alloc(0);
  const it = createReadStream(path, { highWaterMark: 1 << 22 })[Symbol.asyncIterator]();
  const need = async (n: number) => {
    const parts = [buf]; let have = buf.length;
    while (have < n) { const r = await it.next(); if (r.done) break; parts.push(r.value as Buffer); have += r.value.length; }
    if (parts.length > 1) buf = Buffer.concat(parts);
    return buf.length >= n;
  };
  while (await need(4)) {
    const hl = buf.readUInt32BE(0);
    if (!(await need(4 + hl))) throw new Error('Neúplný soubor PBF');
    const h = new PbfReader(buf.subarray(4, 4 + hl)).readFields((t, r: { type: string; size: number }, p) => {
      if (t === 1) r.type = p.readString(); else if (t === 3) r.size = p.readVarint();
    }, { type: '', size: 0 });
    if (!(await need(4 + hl + h.size))) throw new Error('Neúplný soubor PBF');
    const b = new PbfReader(buf.subarray(4 + hl, 4 + hl + h.size)).readFields((t, r: { raw?: Uint8Array; z?: Uint8Array }, p) => {
      if (t === 1) r.raw = p.readBytes(); else if (t === 3) r.z = p.readBytes();
    }, {});
    if (!b.raw && !b.z) throw new Error('Nepodporovaná komprese PBF');
    yield { type: h.type, data: b.raw ?? inflateSync(b.z!) };
    buf = buf.subarray(4 + hl + h.size);
  }
}

/** Načte .osm.pbf. S `bbox` nechá jen cesty, které do něj zasahují (včetně přesahu). */
export async function readPbf(path: string, bbox?: BBox): Promise<OsmData> {
  const d = new OsmData();
  const inside = new Set<number>();
  for await (const { type, data } of blobs(path)) {
    if (type !== 'OSMData') continue;
    const groups: Uint8Array[] = [];
    const strings: string[] = [];
    const meta = { gran: 100, latOff: 0, lonOff: 0 };
    new PbfReader(data).readFields((t, _, p) => {
      if (t === 1) p.readMessage((t2, _2, p2) => { if (t2 === 1) strings.push(p2.readString()); }, null);
      else if (t === 2) groups.push(p.readBytes());
      else if (t === 17) meta.gran = p.readVarint();
      else if (t === 19) meta.latOff = p.readVarint(true);
      else if (t === 20) meta.lonOff = p.readVarint(true);
    }, null);
    const deg = (v: number, off: number) => (off + meta.gran * v) / 1e9;
    const tagsOf = (k: number[], v: number[]) => { const t: Tags = {}; k.forEach((a, i) => { t[strings[a]] = strings[v[i]]; }); return t; };
    const node = (id: number, lon: number, lat: number, tags?: Tags) => {
      d.addNode(id, lon, lat, tags && bbox && !inBBox(bbox, lon, lat) ? undefined : tags);
      if (bbox && inBBox(bbox, lon, lat)) inside.add(id);
    };
    for (const g of groups) new PbfReader(g).readFields((t, _, p) => {
      if (t === 1) {
        const n = p.readMessage((t2, r: { id: number; la: number; lo: number; k: number[]; v: number[] }, q) => {
          if (t2 === 1) r.id = q.readSVarint(); else if (t2 === 2) q.readPackedVarint(r.k); else if (t2 === 3) q.readPackedVarint(r.v);
          else if (t2 === 8) r.la = q.readSVarint(); else if (t2 === 9) r.lo = q.readSVarint();
        }, { id: 0, la: 0, lo: 0, k: [], v: [] });
        node(n.id, deg(n.lo, meta.lonOff), deg(n.la, meta.latOff), n.k.length ? tagsOf(n.k, n.v) : undefined);
      } else if (t === 2) {
        const n = p.readMessage((t2, r: { id: number[]; la: number[]; lo: number[]; kv: number[] }, q) => {
          if (t2 === 1) q.readPackedSVarint(r.id); else if (t2 === 8) q.readPackedSVarint(r.la); else if (t2 === 9) q.readPackedSVarint(r.lo); else if (t2 === 10) q.readPackedVarint(r.kv);
        }, { id: [], la: [], lo: [], kv: [] });
        let id = 0, la = 0, lo = 0, k = 0;
        for (let i = 0; i < n.id.length; i++) {
          id += n.id[i]; la += n.la[i]; lo += n.lo[i];
          let tags: Tags | undefined;
          while (k < n.kv.length && n.kv[k] !== 0) { (tags ??= {})[strings[n.kv[k]]] = strings[n.kv[k + 1]]; k += 2; }
          k++;
          node(id, deg(lo, meta.lonOff), deg(la, meta.latOff), tags);
        }
      } else if (t === 3) {
        const w = p.readMessage((t2, r: { id: number; k: number[]; v: number[]; refs: number[] }, q) => {
          if (t2 === 1) r.id = q.readVarint(); else if (t2 === 2) q.readPackedVarint(r.k); else if (t2 === 3) q.readPackedVarint(r.v); else if (t2 === 8) q.readPackedSVarint(r.refs);
        }, { id: 0, k: [], v: [], refs: [] });
        for (let i = 1; i < w.refs.length; i++) w.refs[i] += w.refs[i - 1];
        // Cesty bez značek mohou patřit do multipolygonu, proto zůstávají.
        if (!bbox || w.refs.some((r) => inside.has(r))) d.ways.push({ id: w.id, refs: w.refs, tags: tagsOf(w.k, w.v) });
      } else if (t === 4) {
        const r = p.readMessage((t2, o: { id: number; k: number[]; v: number[]; roles: number[]; refs: number[]; types: number[] }, q) => {
          if (t2 === 1) o.id = q.readVarint(); else if (t2 === 2) q.readPackedVarint(o.k); else if (t2 === 3) q.readPackedVarint(o.v);
          else if (t2 === 8) q.readPackedVarint(o.roles); else if (t2 === 9) q.readPackedSVarint(o.refs); else if (t2 === 10) q.readPackedVarint(o.types);
        }, { id: 0, k: [], v: [], roles: [], refs: [], types: [] });
        for (let i = 1; i < r.refs.length; i++) r.refs[i] += r.refs[i - 1];
        d.relations.push({ id: r.id, tags: tagsOf(r.k, r.v), members: r.refs.map((ref, i) => ({ ref, type: (['n', 'w', 'r'] as const)[r.types[i]], role: strings[r.roles[i]] })) });
      }
    }, null);
  }
  return d;
}
