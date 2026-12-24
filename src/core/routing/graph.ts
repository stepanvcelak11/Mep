import { GRAPH_VERSION } from '../builder/graph';
import { ByteReader } from '../bytes';
import { projectToSegment } from '../geo';
import { F } from '../tags';

export type Mode = 'car' | 'foot' | 'run' | 'bike';

export interface Snap { edge: number; frac: number; lon: number; lat: number; dist: number }

const Q = 1e6;

/**
 * Graf v typovaných polích. Směrová hrana = `edge*2` (a→b) nebo `edge*2+1` (b→a).
 */
export class Graph {
  readonly nx: Int32Array; readonly ny: Int32Array; readonly nele: Int16Array;
  readonly a: Uint32Array; readonly b: Uint32Array;
  readonly flags: Uint32Array; readonly speed: Uint8Array; readonly name: Uint32Array;
  /** Délka v decimetrech, stoupání/klesání ve směru a→b v metrech. */
  readonly len: Uint32Array; readonly up: Uint16Array; readonly down: Uint16Array;
  readonly gOff: Uint32Array; readonly gx: Int32Array; readonly gy: Int32Array;
  readonly names: string[];
  /** Jak daleko od sítě smí ležet start a cíl (m). */
  reach = 2500;
  readonly banned = new Map<number, number[]>();
  /** CSR sousednost: směrové hrany vycházející z uzlu. */
  readonly adjOff: Uint32Array; readonly adj: Uint32Array;
  readonly nodeCount: number; readonly edgeCount: number;

  private grid: { cell: number; x0: number; y0: number; w: number; h: number; off: Uint32Array; list: Uint32Array };
  private comps = new Map<number, { root: Uint32Array; size: Uint32Array; max: number }>();

  constructor(buf: Uint8Array) {
    const r = new ByteReader(buf);
    if (r.varint() !== GRAPH_VERSION) throw new Error('Balíček vznikl v jiné verzi aplikace, stáhni ho znovu');
    this.nx = r.deltas(Int32Array); this.ny = r.deltas(Int32Array); this.nele = r.deltas(Int16Array);
    this.a = r.deltas(Uint32Array);
    const n = r.varint(); this.b = new Uint32Array(n); for (let i = 0; i < n; i++) this.b[i] = this.a[i] + r.svarint();
    this.flags = r.arr(Uint32Array); this.speed = r.arr(Uint8Array); this.name = r.arr(Uint32Array);
    this.len = r.arr(Uint32Array); this.up = r.arr(Uint16Array); this.down = r.arr(Uint16Array);
    const counts = r.arr(Uint32Array);
    r.varint();
    this.gOff = new Uint32Array(n + 1);
    for (let i = 0; i < n; i++) this.gOff[i + 1] = this.gOff[i] + counts[i];
    this.gx = new Int32Array(this.gOff[n]); this.gy = new Int32Array(this.gOff[n]);
    for (let e = 0; e < n; e++) {
      let x = this.nx[this.a[e]], y = this.ny[this.a[e]];
      for (let k = this.gOff[e]; k < this.gOff[e + 1]; k++) { x += r.svarint(); y += r.svarint(); this.gx[k] = x; this.gy[k] = y; }
    }
    this.names = r.strs();
    const ban = r.arr(Uint32Array);
    for (let i = 0; i < ban.length; i += 2) { const l = this.banned.get(ban[i]); if (l) l.push(ban[i + 1]); else this.banned.set(ban[i], [ban[i + 1]]); }

    this.nodeCount = this.nx.length; this.edgeCount = n;
    this.adjOff = new Uint32Array(this.nodeCount + 1);
    for (let e = 0; e < n; e++) { this.adjOff[this.a[e] + 1]++; this.adjOff[this.b[e] + 1]++; }
    for (let i = 0; i < this.nodeCount; i++) this.adjOff[i + 1] += this.adjOff[i];
    const fill = this.adjOff.slice(); this.adj = new Uint32Array(2 * n);
    for (let e = 0; e < n; e++) { this.adj[fill[this.a[e]]++] = e * 2; this.adj[fill[this.b[e]]++] = e * 2 + 1; }
    this.grid = this.buildGrid();
  }

  head(d: number) { return d & 1 ? this.a[d >> 1] : this.b[d >> 1]; }
  tail(d: number) { return d & 1 ? this.b[d >> 1] : this.a[d >> 1]; }

  allowed(d: number, mode: Mode): boolean {
    const f = this.flags[d >> 1];
    if (mode === 'car') return (f & (d & 1 ? F.CAR_B : F.CAR_F)) !== 0;
    if (mode === 'bike') return (f & (d & 1 ? F.BIKE_B : F.BIKE_F)) !== 0;
    return (f & F.FOOT) !== 0;
  }

  /** Body hrany ve směru jízdy, včetně koncových uzlů: [lon, lat]. */
  coords(d: number): [number, number][] {
    const e = d >> 1, out: [number, number][] = [[this.nx[this.a[e]] / Q, this.ny[this.a[e]] / Q]];
    for (let k = this.gOff[e]; k < this.gOff[e + 1]; k++) out.push([this.gx[k] / Q, this.gy[k] / Q]);
    out.push([this.nx[this.b[e]] / Q, this.ny[this.b[e]] / Q]);
    return d & 1 ? out.reverse() : out;
  }

  private buildGrid() {
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    const eat = (x: number, y: number) => { if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; };
    for (let i = 0; i < this.nodeCount; i++) eat(this.nx[i], this.ny[i]);
    for (let i = 0; i < this.gx.length; i++) eat(this.gx[i], this.gy[i]);
    // Nejvýš ~1,5 mil. buněk i pro celou Evropu.
    const cell = Math.max(0.004, Math.sqrt(((x1 - x0) / Q) * ((y1 - y0) / Q) / 1.5e6)), S = cell * Q, w = Math.floor((x1 - x0) / S) + 1, h = Math.floor((y1 - y0) / S) + 1;
    const visit = (e: number, f: (cell: number) => void) => {
      let last = -1;
      let px = this.nx[this.a[e]], py = this.ny[this.a[e]];
      for (let k = this.gOff[e]; k <= this.gOff[e + 1]; k++) {
        const end = k === this.gOff[e + 1];
        const qx = end ? this.nx[this.b[e]] : this.gx[k], qy = end ? this.ny[this.b[e]] : this.gy[k];
        const cx0 = Math.floor((Math.min(px, qx) - x0) / S), cx1 = Math.floor((Math.max(px, qx) - x0) / S);
        const cy0 = Math.floor((Math.min(py, qy) - y0) / S), cy1 = Math.floor((Math.max(py, qy) - y0) / S);
        for (let cy = cy0; cy <= cy1; cy++) for (let cx = cx0; cx <= cx1; cx++) { const c = cy * w + cx; if (c !== last) { f(c); last = c; } }
        px = qx; py = qy;
      }
    };
    const off = new Uint32Array(w * h + 1);
    for (let e = 0; e < this.edgeCount; e++) visit(e, (c) => { off[c + 1]++; });
    for (let i = 0; i < w * h; i++) off[i + 1] += off[i];
    const fill = off.slice(), list = new Uint32Array(off[w * h]);
    for (let e = 0; e < this.edgeCount; e++) visit(e, (c) => { list[fill[c]++] = e; });
    return { cell, x0, y0, w, h, off, list };
  }

  /**
   * Části sítě, ve kterých se dá odkudkoli kamkoli i zpátky (silně souvislé komponenty, Tarjan bez rekurze).
   * Bod se tak nechytí na odříznutý ostrůvek ani na jednosměrku, na kterou se nedá dojet.
   */
  private components(mode: Mode) {
    const mask = mode === 'car' ? F.CAR_F | F.CAR_B : mode === 'bike' ? F.BIKE_F | F.BIKE_B : F.FOOT;
    const known = this.comps.get(mask);
    if (known) return { ...known, mask };
    const n = this.nodeCount, { adjOff, adj } = this;
    const root = new Uint32Array(n), size = new Uint32Array(n), low = new Uint32Array(n), order = new Uint32Array(n), next = new Uint32Array(n);
    const stack = new Uint32Array(n), path = new Uint32Array(n), open = new Uint8Array(n);
    let time = 0, sp = 0, max = 0;
    for (let s = 0; s < n; s++) {
      if (order[s]) continue;
      let depth = 0;
      const enter = (v: number) => { order[v] = low[v] = ++time; next[v] = adjOff[v]; stack[sp++] = v; open[v] = 1; path[depth++] = v; };
      enter(s);
      while (depth) {
        const v = path[depth - 1];
        if (next[v] < adjOff[v + 1]) {
          const d = adj[next[v]++];
          if (!this.allowed(d, mode)) continue;
          const w = this.head(d);
          if (!order[w]) enter(w); else if (open[w] && order[w] < low[v]) low[v] = order[w];
          continue;
        }
        depth--;
        if (depth) { const u = path[depth - 1]; if (low[v] < low[u]) low[u] = low[v]; }
        if (low[v] === order[v]) { let w: number, c = 0; do { w = stack[--sp]; open[w] = 0; root[w] = v; c++; } while (w !== v); size[v] = c; if (c > max) max = c; }
      }
    }
    const c = { root, size, max }; this.comps.set(mask, c);
    return { ...c, mask };
  }

  /** Nejbližší místo na síti dostupné pro daný režim. */
  snap(lon: number, lat: number, mode: Mode, maxDist = this.reach, skip?: Set<number>): Snap | null {
    const { cell, x0, y0, w, h, off, list } = this.grid;
    const { root, size, max, mask } = this.components(mode);
    const minSize = Math.min(200, max / 3);
    const cx = Math.floor((lon * Q - x0) / (cell * Q)), cy = Math.floor((lat * Q - y0) / (cell * Q));
    let best: Snap | null = null;
    const step = cell * 111000 * Math.cos((lat * Math.PI) / 180); // šířka buňky v metrech
    for (let r = 0; (r - 1) * step <= maxDist; r++) {
      if (best && best.dist < (r - 1) * step) break;
      for (let y = cy - r; y <= cy + r; y++) for (let x = cx - r; x <= cx + r; x++) {
        if (Math.max(Math.abs(x - cx), Math.abs(y - cy)) !== r || x < 0 || y < 0 || x >= w || y >= h) continue;
        const c = y * w + x;
        for (let i = off[c]; i < off[c + 1]; i++) {
          const e = list[i];
          if (!(this.flags[e] & mask) || skip?.has(e) || root[this.a[e]] !== root[this.b[e]] || size[root[this.a[e]]] < minSize) continue;
          const s = this.projectOnEdge(e, lon, lat);
          if (!best || s.dist < best.dist) best = s;
        }
      }
    }
    return best && best.dist <= maxDist ? best : null;
  }

  private projectOnEdge(e: number, lon: number, lat: number): Snap {
    const pts = this.coords(e * 2);
    let best: Snap = { edge: e, frac: 0, lon: 0, lat: 0, dist: Infinity }, acc = 0, total = 0, at = 0;
    for (let i = 1; i < pts.length; i++) {
      const p = projectToSegment(lon, lat, pts[i - 1][0], pts[i - 1][1], pts[i][0], pts[i][1]);
      const kx = Math.cos((lat * Math.PI) / 180);
      const seg = Math.hypot((pts[i][0] - pts[i - 1][0]) * kx, pts[i][1] - pts[i - 1][1]);
      if (p.dist < best.dist) { best = { edge: e, frac: 0, lon: p.lon, lat: p.lat, dist: p.dist }; at = acc + seg * p.t; }
      acc += seg; total = acc;
    }
    best.frac = total ? at / total : 0;
    return best;
  }
}
