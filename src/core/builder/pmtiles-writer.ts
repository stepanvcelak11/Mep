import { gzipSync } from 'fflate';
import { zxyToTileId } from 'pmtiles';
import { ByteWriter } from '../bytes';
import type { BBox } from '../geo';

interface Entry { id: number; off: number; len: number; run: number }

/** Minimální zapisovač archivu PMTiles v3 (vektorové dlaždice, gzip). */
export class PmtilesWriter {
  private tiles: { id: number; data: Uint8Array }[] = [];
  private minZ = 99; private maxZ = 0;

  add(z: number, x: number, y: number, mvt: Uint8Array) {
    this.minZ = Math.min(this.minZ, z); this.maxZ = Math.max(this.maxZ, z);
    this.tiles.push({ id: zxyToTileId(z, x, y), data: gzipSync(mvt, { level: 8, mtime: 0 }) });
  }
  get count() { return this.tiles.length; }

  finish(bbox: BBox, layers: string[]): Uint8Array {
    this.tiles.sort((a, b) => a.id - b.id);
    const entries: Entry[] = [];
    const seen = new Map<string, number>(); // stejné malé dlaždice uložit jednou
    const body = new ByteWriter();
    for (const t of this.tiles) {
      const key = t.data.length < 300 ? Array.from(t.data, (b) => String.fromCharCode(b)).join('') : '';
      let off = key ? seen.get(key) : undefined;
      if (off === undefined) { off = body.pos; body.bytes(t.data); if (key) seen.set(key, off); }
      const last = entries[entries.length - 1];
      if (last && last.off === off && last.len === t.data.length && last.id + last.run === t.id) last.run++;
      else entries.push({ id: t.id, off, len: t.data.length, run: 1 });
    }
    const dir = (es: Entry[]) => {
      const w = new ByteWriter();
      w.varint(es.length);
      es.forEach((e, i) => w.varint(e.id - (i ? es[i - 1].id : 0)));
      es.forEach((e) => w.varint(e.run));
      es.forEach((e) => w.varint(e.len));
      es.forEach((e, i) => w.varint(i && e.off === es[i - 1].off + es[i - 1].len ? 0 : e.off + 1));
      return gzipSync(w.done(), { mtime: 0 });
    };
    let root = dir(entries), leaves: Uint8Array = new Uint8Array(0);
    for (let size = 2048; root.length > 16000; size *= 2) {
      const lw = new ByteWriter(), top: Entry[] = [];
      for (let i = 0; i < entries.length; i += size) {
        const d = dir(entries.slice(i, i + size));
        top.push({ id: entries[i].id, off: lw.pos, len: d.length, run: 0 });
        lw.bytes(d);
      }
      root = dir(top); leaves = lw.done();
    }
    const meta = gzipSync(new TextEncoder().encode(JSON.stringify({
      attribution: '© OpenStreetMap', vector_layers: layers.map((id) => ({ id, fields: {} })),
    })), { mtime: 0 });
    const data = body.done();
    const head = new Uint8Array(127), dv = new DataView(head.buffer);
    head.set(new TextEncoder().encode('PMTiles')); head[7] = 3;
    const u64 = (p: number, v: number) => dv.setBigUint64(p, BigInt(v), true);
    let p = 127;
    u64(8, p); u64(16, root.length); p += root.length;
    u64(24, p); u64(32, meta.length); p += meta.length;
    u64(40, p); u64(48, leaves.length); p += leaves.length;
    u64(56, p); u64(64, data.length);
    u64(72, this.tiles.length); u64(80, entries.length); u64(88, entries.length);
    head[96] = 0; head[97] = 2; head[98] = 2; head[99] = 1; head[100] = this.minZ; head[101] = this.maxZ;
    bbox.forEach((v, i) => dv.setInt32(102 + i * 4, Math.round(v * 1e7), true));
    head[118] = this.minZ;
    dv.setInt32(119, Math.round(((bbox[0] + bbox[2]) / 2) * 1e7), true); dv.setInt32(123, Math.round(((bbox[1] + bbox[3]) / 2) * 1e7), true);
    const out = new Uint8Array(p + data.length);
    let o = 0;
    for (const part of [head, root, meta, leaves, data]) { out.set(part, o); o += part.length; }
    return out;
  }
}
