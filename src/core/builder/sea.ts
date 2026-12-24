import type { Position } from 'geojson';
import type { BBox } from '../geo';
import type { OsmData } from '../osm';

/**
 * Moře z linií `natural=coastline` (pevnina vlevo, voda vpravo ve směru linie).
 * Linie se ořežou na obdélník oblasti a konce se spojí po jeho obvodu po směru hodin.
 */
export function buildSea(osm: OsmData, b: BBox): Position[][][] {
  const parts = osm.ways.filter((w) => w.tags.natural === 'coastline' && w.refs.length > 1).map((w) => w.refs);
  if (!parts.length) return [];
  const byStart = new Map(parts.map((p) => [p[0], p])), hasPrev = new Set(parts.map((p) => p[p.length - 1]));
  const used = new Set<number[]>(), chains: number[][] = [];
  const grow = (p: number[]) => {
    const c = [...p]; used.add(p);
    for (let n = byStart.get(c[c.length - 1]); n && !used.has(n); n = byStart.get(c[c.length - 1])) { used.add(n); for (let i = 1; i < n.length; i++) c.push(n[i]); }
    chains.push(c);
  };
  for (const p of parts) if (!hasPrev.has(p[0])) grow(p);
  for (const p of parts) if (!used.has(p)) grow(p);

  const inside = (p: Position) => p[0] >= b[0] && p[0] <= b[2] && p[1] >= b[1] && p[1] <= b[3];
  const islands: Position[][] = [], pieces: Position[][] = [];
  for (const c of chains) {
    const line = osm.line({ id: 0, refs: c, tags: {} });
    const closed = c[0] === c[c.length - 1];
    if (closed && line.every(inside)) { if (line.length > 3) islands.push(line); continue; }
    // Uzavřenou linii začít venku, ať se kus uvnitř nerozdělí.
    let pts: Position[] = line;
    if (closed) { const k = line.findIndex((p) => !inside(p)); pts = [...line.slice(k), ...line.slice(1, k + 1)]; }
    let cur: Position[] | null = inside(pts[0]) ? null : [];
    // Linie končící uvnitř oblasti = neúplná data; takový kus nejde uzavřít.
    for (let i = 1; i < pts.length; i++) {
      const s = clip(pts[i - 1], pts[i], b);
      if (!s) continue;
      if (cur && !cur.length) cur.push(s.a);
      if (cur) cur.push(s.b);
      if (s.leaves) { if (cur && cur.length > 1) pieces.push(cur); cur = []; }
    }
  }

  const area = (r: Position[]) => r.reduce((s, p, i) => { const q = r[(i + 1) % r.length]; return s + p[0] * q[1] - q[0] * p[1]; }, 0);
  const corners: Position[] = [[b[0], b[3]], [b[2], b[3]], [b[2], b[1]], [b[0], b[1]]]; // po směru hodin od SZ
  const w = b[2] - b[0], h = b[3] - b[1], per = 2 * (w + h), cornerAt = [0, w, w + h, 2 * w + h];
  /** Poloha na obvodu po směru hodin od severozápadního rohu. */
  const along = (p: Position) => {
    const d = [Math.abs(p[1] - b[3]), Math.abs(p[0] - b[2]), Math.abs(p[1] - b[1]), Math.abs(p[0] - b[0])], k = d.indexOf(Math.min(...d));
    return k === 0 ? p[0] - b[0] : k === 1 ? w + b[3] - p[1] : k === 2 ? w + h + b[2] - p[0] : 2 * w + h + p[1] - b[1];
  };
  const polys: Position[][][] = [];
  const open = new Set(pieces);
  for (const first of pieces) {
    if (!open.has(first)) continue;
    const ring: Position[] = [];
    for (let p: Position[] | undefined = first; p && open.has(p);) {
      open.delete(p); ring.push(...p);
      const at = along(p[p.length - 1]);
      let next: Position[] | undefined, best = Infinity;
      for (const q of [first, ...open]) { const d = (along(q[0]) - at + per) % per; if (d < best) { best = d; next = q; } }
      corners.map((c, i) => [(cornerAt[i] - at + per) % per, c] as const).filter(([d]) => d > 0 && d < best).sort((x, y) => x[0] - y[0]).forEach(([, c]) => ring.push(c));
      p = next;
    }
    ring.push(ring[0]); polys.push([ring]);
  }
  const land = islands.filter((r) => area(r) > 0);
  if (!polys.length && land.length) polys.push([[...corners, corners[0]]]);
  for (const i of land) (polys.length === 1 ? polys[0] : polys.find((p) => within(i[0], p[0])))?.push(i);
  for (const i of islands) if (area(i) < 0) polys.push([i]);
  return polys;
}

function clip(p: Position, q: Position, b: BBox): { a: Position; b: Position; leaves: boolean } | null {
  let t0 = 0, t1 = 1;
  const dx = q[0] - p[0], dy = q[1] - p[1];
  for (const [d, e] of [[-dx, p[0] - b[0]], [dx, b[2] - p[0]], [-dy, p[1] - b[1]], [dy, b[3] - p[1]]]) {
    if (d === 0) { if (e < 0) return null; continue; }
    const r = e / d;
    if (d < 0) t0 = Math.max(t0, r); else t1 = Math.min(t1, r);
  }
  if (t0 >= t1) return null;
  const at = (t: number): Position => [p[0] + dx * t, p[1] + dy * t];
  return { a: at(t0), b: at(t1), leaves: t1 < 1 };
}

function within([x, y]: Position, r: Position[]) {
  let c = false;
  for (let i = 0, j = r.length - 1; i < r.length; j = i++) if (r[i][1] > y !== r[j][1] > y && x < ((r[j][0] - r[i][0]) * (y - r[i][1])) / (r[j][1] - r[i][1]) + r[i][0]) c = !c;
  return c;
}
