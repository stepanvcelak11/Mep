import { ByteReader, ByteWriter } from './bytes';
import { type BBox, distance, latToTile, lonToTile } from './geo';

/** Pravidelná mřížka výšek v metrech. */
export class Dem {
  constructor(readonly bbox: BBox, readonly w: number, readonly h: number, readonly data: Float32Array | Int16Array) {}

  /** Bilineární výška; mimo mřížku NaN. */
  at(lon: number, lat: number): number {
    const x = ((lon - this.bbox[0]) / (this.bbox[2] - this.bbox[0])) * (this.w - 1);
    const y = ((this.bbox[3] - lat) / (this.bbox[3] - this.bbox[1])) * (this.h - 1);
    if (!(x >= 0 && y >= 0 && x <= this.w - 1 && y <= this.h - 1)) return NaN;
    const x0 = Math.min(this.w - 2, Math.floor(x)), y0 = Math.min(this.h - 2, Math.floor(y));
    const fx = x - x0, fy = y - y0, i = y0 * this.w + x0, d = this.data;
    return (d[i] * (1 - fx) + d[i + 1] * fx) * (1 - fy) + (d[i + this.w] * (1 - fx) + d[i + this.w + 1] * fx) * fy;
  }

  encode(): Uint8Array {
    const w = new ByteWriter();
    for (const v of this.bbox) w.svarint(Math.round(v * 1e7));
    w.varint(this.w); w.varint(this.h);
    for (let y = 0; y < this.h; y++) {
      // Predikce z levého souseda, první sloupec z řádku nad ním.
      let p = y ? Math.round(this.data[(y - 1) * this.w]) : 0;
      for (let x = 0; x < this.w; x++) { const v = Math.round(this.data[y * this.w + x]); w.svarint(v - p); p = v; }
    }
    return w.done();
  }

  static decode(buf: Uint8Array): Dem {
    const r = new ByteReader(buf);
    const bbox = [0, 0, 0, 0].map(() => r.svarint() / 1e7) as BBox;
    const w = r.varint(), h = r.varint(), d = new Int16Array(w * h);
    for (let y = 0; y < h; y++) {
      let p = y ? d[(y - 1) * w] : 0;
      for (let x = 0; x < w; x++) { p += r.svarint(); d[y * w + x] = p; }
    }
    return new Dem(bbox, w, h, d);
  }
}

/** Načte dlaždici výšek 256×256 v kódování Terrarium jako RGBA/RGB pixely. */
export type FetchTerrarium = (z: number, x: number, y: number) => Promise<{ data: ArrayLike<number>; channels: 3 | 4 } | null>;

/** Poskládá mřížku z dlaždic Terrarium (otevřená data, AWS Terrain Tiles). */
export async function buildDem(bbox: BBox, fetchTile: FetchTerrarium, onProgress?: (f: number) => void): Promise<Dem> {
  const midLat = (bbox[1] + bbox[3]) / 2;
  const wm = distance(bbox[0], midLat, bbox[2], midLat), hm = distance(bbox[0], bbox[1], bbox[0], bbox[3]);
  const step = Math.max(40, Math.sqrt((wm * hm) / 4e6)); // nejvýš ~4 mil. vzorků
  const w = Math.max(2, Math.ceil(wm / step) + 1), h = Math.max(2, Math.ceil(hm / step) + 1);
  const pxAtZ0 = 156543 * Math.cos((midLat * Math.PI) / 180);
  const z = Math.max(5, Math.min(12, Math.round(Math.log2(pxAtZ0 / step)) + 1));

  const x0 = Math.floor(lonToTile(bbox[0], z)), x1 = Math.floor(lonToTile(bbox[2], z));
  const y0 = Math.floor(latToTile(bbox[3], z)), y1 = Math.floor(latToTile(bbox[1], z));
  const tw = (x1 - x0 + 1) * 256, th = (y1 - y0 + 1) * 256;
  const px = new Float32Array(tw * th);
  const jobs: [number, number][] = [];
  for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) jobs.push([x, y]);
  let done = 0;
  const total = jobs.length;
  await Promise.all(Array.from({ length: 8 }, async () => {
    for (let j = jobs.pop(); j; j = jobs.pop()) {
      const [x, y] = j;
      const t = await fetchTile(z, x, y);
      if (t) for (let r = 0; r < 256; r++) for (let c = 0; c < 256; c++) {
        const i = (r * 256 + c) * t.channels;
        px[((y - y0) * 256 + r) * tw + (x - x0) * 256 + c] = t.data[i] * 256 + t.data[i + 1] + t.data[i + 2] / 256 - 32768;
      }
      onProgress?.(++done / total);
    }
  }));

  const out = new Float32Array(w * h);
  for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) {
    const lon = bbox[0] + ((bbox[2] - bbox[0]) * i) / (w - 1), lat = bbox[3] - ((bbox[3] - bbox[1]) * j) / (h - 1);
    const fx = Math.max(0, Math.min(tw - 1.001, (lonToTile(lon, z) - x0) * 256 - 0.5));
    const fy = Math.max(0, Math.min(th - 1.001, (latToTile(lat, z) - y0) * 256 - 0.5));
    const xi = Math.floor(fx), yi = Math.floor(fy), a = fx - xi, b = fy - yi, k = yi * tw + xi;
    out[j * w + i] = (px[k] * (1 - a) + px[k + 1] * a) * (1 - b) + (px[k + tw] * (1 - a) + px[k + tw + 1] * a) * b;
  }
  return new Dem(bbox, w, h, out);
}

/** Vrstevnice: marching squares + spojení úseček do čar. */
export function contours(dem: Dem, interval: number): { ele: number; line: [number, number][] }[] {
  const { w, h, data: d, bbox } = dem;
  const segs = new Map<number, number[]>(); // výška -> dvojice klíčů hran mřížky
  // Hrana mřížky: 2*i = vodorovná z uzlu i, 2*i+1 = svislá z uzlu i.
  for (let y = 0; y < h - 1; y++) for (let x = 0; x < w - 1; x++) {
    const i = y * w + x;
    // Posun o zlomek metru brání dotyku vrstevnice přesně v uzlu.
    const a = d[i] + 0.013, b = d[i + 1] + 0.013, c = d[i + w + 1] + 0.013, e = d[i + w] + 0.013;
    const lo = Math.min(a, b, c, e), hi = Math.max(a, b, c, e);
    for (let L = Math.ceil(lo / interval) * interval; L < hi; L += interval) {
      const k = (a >= L ? 8 : 0) | (b >= L ? 4 : 0) | (c >= L ? 2 : 0) | (e >= L ? 1 : 0);
      if (k === 0 || k === 15) continue;
      const T = 2 * i, Rr = 2 * (i + 1) + 1, B = 2 * (i + w), Lf = 2 * i + 1;
      let s = segs.get(L); if (!s) segs.set(L, (s = []));
      switch (k) {
        case 1: case 14: s.push(Lf, B); break;
        case 2: case 13: s.push(B, Rr); break;
        case 3: case 12: s.push(Lf, Rr); break;
        case 4: case 11: s.push(T, Rr); break;
        case 6: case 9: s.push(T, B); break;
        case 7: case 8: s.push(Lf, T); break;
        case 5: s.push(Lf, T, B, Rr); break;
        case 10: s.push(Lf, B, T, Rr); break;
      }
    }
  }
  const pos = (key: number, L: number): [number, number] => {
    const i = key >> 1, x = i % w, y = (i - x) / w, v = key & 1;
    const p = d[i] + 0.013, q = d[v ? i + w : i + 1] + 0.013, t = (L - p) / (q - p);
    return [bbox[0] + ((bbox[2] - bbox[0]) * (x + (v ? 0 : t))) / (w - 1), bbox[3] - ((bbox[3] - bbox[1]) * (y + (v ? t : 0))) / (h - 1)];
  };
  const out: { ele: number; line: [number, number][] }[] = [];
  for (const [L, s] of segs) {
    const at = new Map<number, number[]>();
    for (let i = 0; i < s.length; i++) { const l = at.get(s[i]); if (l) l.push(i >> 1); else at.set(s[i], [i >> 1]); }
    const used = new Uint8Array(s.length / 2);
    const walk = (key: number, seg: number, line: number[]) => {
      for (let cur: number | undefined = seg; cur !== undefined && !used[cur];) {
        used[cur] = 1;
        key = s[cur * 2] === key ? s[cur * 2 + 1] : s[cur * 2];
        line.push(key);
        cur = at.get(key)!.find((n) => !used[n]);
      }
    };
    for (let i = 0; i < used.length; i++) {
      if (used[i]) continue;
      const fwd = [s[i * 2]]; walk(s[i * 2], i, fwd);
      const back: number[] = [];
      const n = at.get(s[i * 2])!.find((q) => !used[q]);
      if (n !== undefined) walk(s[i * 2], n, back);
      const keys = back.reverse().concat(fwd);
      if (keys.length >= 6) out.push({ ele: L, line: keys.map((k) => pos(k, L)) });
    }
  }
  return out;
}
