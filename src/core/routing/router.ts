import { angleDiff, climb, cumulative, destination, distance, type LonLat } from '../geo';
import type { Dem } from '../dem';
import { F, Surface } from '../tags';
import type { Graph, Mode, Snap } from './graph';
import { buildManeuvers, type Maneuver, type Step } from './maneuvers';
import { effort } from '../effort';
import { makeProfile, type Profile, type RouteOptions } from './profiles';

export interface Route {
  mode: Mode;
  /** [lon, lat, výška] */
  coords: [number, number, number][];
  /** Kumulativní vzdálenost (m) a čas (s) v každém bodě. */
  dist: number[]; time: number[];
  length: number; duration: number; up: number; down: number;
  maneuvers: Maneuver[];
  /** Rychlostní limit od daného metru trasy (0 = neznámý). */
  limits: [number, number][];
  surfaces: { paved: number; gravel: number; ground: number; unknown: number };
  hasElevation: boolean;
}

export class RouteError extends Error {}

/** Binární halda nad typovanými poli. */
class Heap {
  private k = new Float64Array(1024); private v = new Uint32Array(1024); n = 0;
  clear() { this.n = 0; }
  push(key: number, val: number) {
    if (this.n === this.k.length) { const k = new Float64Array(this.n * 2), v = new Uint32Array(this.n * 2); k.set(this.k); v.set(this.v); this.k = k; this.v = v; }
    let i = this.n++;
    while (i > 0) { const p = (i - 1) >> 1; if (this.k[p] <= key) break; this.k[i] = this.k[p]; this.v[i] = this.v[p]; i = p; }
    this.k[i] = key; this.v[i] = val;
  }
  top() { return this.k[0]; }
  pop(): number {
    const out = this.v[0], key = this.k[--this.n], val = this.v[this.n];
    let i = 0;
    for (;;) {
      let c = 2 * i + 1; if (c >= this.n) break;
      if (c + 1 < this.n && this.k[c + 1] < this.k[c]) c++;
      if (this.k[c] >= key) break;
      this.k[i] = this.k[c]; this.v[i] = this.v[c]; i = c;
    }
    this.k[i] = key; this.v[i] = val;
    return out;
  }
}

/** Úsek hrany projetý od `from` do `to` (podíl délky ve směru jízdy). */
interface Piece { d: number; from: number; to: number }

const NONE = 0xffffffff;

/** A* nad hranami: stav = směrová hrana, takže zákazy odbočení platí přesně. */
export class Router {
  private dist: Float32Array; private prev: Uint32Array; private stamp: Uint32Array; private done: Uint32Array; private run = 0;
  private heap = new Heap();
  /** Kolik hran prošlo poslední hledání; málo = uvázl už start. */
  private settled = 0;
  constructor(readonly g: Graph, private dem: Dem | null) {
    const n = g.edgeCount * 2;
    this.dist = new Float32Array(n); this.prev = new Uint32Array(n); this.stamp = new Uint32Array(n); this.done = new Uint32Array(n);
  }

  private get(d: number) { return this.stamp[d] === this.run ? this.dist[d] : Infinity; }
  private set(d: number, v: number, p: number) { this.stamp[d] = this.run; this.dist[d] = v; this.prev[d] = p; }

  private turn(from: number, to: number): number {
    if (from >> 1 === to >> 1) return 90;
    const b = angleDiff(this.exitBearing(from), this.entryBearing(to));
    const a = Math.abs(b);
    return a < 30 ? 0 : b < 0 ? (a > 120 ? 12 : 7) : a > 120 ? 8 : 3;
  }
  /** Rovinný azimut první/poslední úsečky hrany, bez alokací (volá se při každé expanzi). */
  private segBearing(e: number, atStart: boolean, reverse: boolean) {
    const { g } = this, lo = g.gOff[e], hi = g.gOff[e + 1], n = atStart ? g.a[e] : g.b[e];
    const x = g.nx[n], y = g.ny[n], far = atStart ? g.b[e] : g.a[e], k = atStart ? lo : hi - 1;
    const x2 = hi > lo ? g.gx[k] : g.nx[far], y2 = hi > lo ? g.gy[k] : g.ny[far];
    const away = (Math.atan2((x2 - x) * Math.cos((y * Math.PI) / 180e6), y2 - y) * 180) / Math.PI;
    return reverse ? away + 180 : away;
  }
  private entryBearing(d: number) { return this.segBearing(d >> 1, !(d & 1), false); }
  private exitBearing(d: number) { return this.segBearing(d >> 1, !!(d & 1), true); }

  /** Smí se z hrany `d` pokračovat na `o`? Otočení na místě jen ve slepé ulici. */
  private canFollow(d: number, o: number, p: Profile): boolean {
    const { g } = this;
    if (!g.allowed(o, p.mode)) return false;
    if (d >> 1 === o >> 1 && d !== o) {
      const v = g.head(d);
      for (let i = g.adjOff[v]; i < g.adjOff[v + 1]; i++) if (g.adj[i] !== o && g.allowed(g.adj[i], p.mode)) return false;
    }
    return !(p.mode === 'car' && g.banned.get(d)?.includes(o));
  }

  private search(s: Snap, t: Snap, p: Profile, penalty?: Map<number, number>): Piece[] | null {
    const { g, heap } = this;
    const cost = penalty?.size ? (d: number) => p.cost(d) * (penalty.get(d >> 1) ?? 1) : p.cost;
    this.run++; heap.clear(); this.settled = 0;
    const h = (d: number) => { const v = g.head(d); return distance(g.nx[v] / 1e6, g.ny[v] / 1e6, t.lon, t.lat) * p.minCost; };
    /** Podíl hrany od začátku (ve směru d) po cíl. */
    const goal = (d: number) => (d & 1 ? 1 - t.frac : t.frac);
    let best = Infinity, bestPrev = NONE, bestD = NONE, direct = false;

    for (const d of [s.edge * 2, s.edge * 2 + 1]) {
      if (!g.allowed(d, p.mode)) continue;
      const from = d & 1 ? 1 - s.frac : s.frac;
      if (s.edge === t.edge && goal(d) >= from) { const c = cost(d) * (goal(d) - from); if (c < best) { best = c; bestD = d; direct = true; } }
      const c = cost(d) * (1 - from);
      if (c < this.get(d)) { this.set(d, c, NONE); heap.push(c + h(d), d); }
    }
    while (heap.n && heap.top() < best) {
      const d = heap.pop();
      if (this.done[d] === this.run) continue;
      this.done[d] = this.run; this.settled++;
      const v = g.head(d), base = this.dist[d];
      for (let i = g.adjOff[v]; i < g.adjOff[v + 1]; i++) {
        const o = g.adj[i];
        const goalEdge = o >> 1 === t.edge;
        if (this.done[o] === this.run && !goalEdge) continue;
        if (!this.canFollow(d, o, p)) continue;
        const c0 = base + (p.turnCost ? this.turn(d, o) : 0), full = cost(o);
        if (goalEdge) { const c = c0 + full * goal(o); if (c < best) { best = c; bestD = o; bestPrev = d; direct = false; } }
        const c = c0 + full;
        if (c < this.get(o) && this.done[o] !== this.run) { this.set(o, c, d); heap.push(c + h(o), o); }
      }
    }
    if (best === Infinity) return null;
    const startAt = (d: number) => (d & 1 ? 1 - s.frac : s.frac);
    if (direct) return [{ d: bestD, from: startAt(bestD), to: goal(bestD) }];
    const chain: Piece[] = [{ d: bestD, from: 0, to: goal(bestD) }];
    for (let d = bestPrev; d !== NONE; d = this.prev[d]) chain.push({ d, from: this.prev[d] === NONE ? startAt(d) : 0, to: 1 });
    return chain.reverse();
  }

  private snapAll(points: LonLat[], mode: Mode): Snap[] {
    return points.map((p, i) => {
      const s = this.g.snap(p[0], p[1], mode);
      if (!s) throw new RouteError(`${i === 0 ? 'U startu' : i === points.length - 1 ? 'U cíle' : `U bodu ${i + 1}`} není žádná vhodná cesta.`);
      return s;
    });
  }

  private through(snaps: Snap[], points: LonLat[], p: Profile, penalty?: Map<number, number>): Piece[] {
    const all: Piece[] = [];
    for (let i = 1; i < snaps.length; i++) {
      let leg = this.search(snaps[i - 1], snaps[i], p, penalty);
      // Zákazy odbočení umí odříznout i ulici, která je jinak součástí sítě. Zkusit nejbližší jinou.
      const skip = new Set<number>();
      for (let tries = 0; !leg && tries < 5; tries++) {
        const k = this.settled < Math.min(500, this.g.edgeCount / 2) && i === 1 ? 0 : i, at = points[k];
        skip.add(snaps[k].edge);
        const other = this.g.snap(at[0], at[1], p.mode, 600, skip);
        if (!other) break;
        snaps[k] = other; leg = this.search(snaps[i - 1], snaps[i], p, penalty);
      }
      if (!leg) throw new RouteError('Mezi body nevede žádná průchozí cesta.');
      all.push(...leg);
    }
    return all;
  }

  /** Hlavní trasa a až dvě rozumně odlišné alternativy. */
  route(points: LonLat[], mode: Mode, o: RouteOptions, alternatives = 0): Route[] {
    const p = makeProfile(this.g, mode, o), snaps = this.snapAll(points, mode);
    const first = this.through(snaps, points, p);
    const found = [first];
    const penalty = new Map<number, number>();
    const time = (ps: Piece[]) => ps.reduce((s, x) => s + p.time(x.d) * (x.to - x.from), 0);
    for (let tries = 0; tries < alternatives * 2 && found.length <= alternatives; tries++) {
      for (const x of found[found.length - 1]) penalty.set(x.d >> 1, (penalty.get(x.d >> 1) ?? 1) * 1.5);
      const alt = this.through(snaps, points, p, penalty);
      const distinct = found.every((f) => {
        const s = new Set(f.map((x) => x.d >> 1));
        let same = 0, all = 0;
        for (const x of alt) { const l = this.g.len[x.d >> 1] * (x.to - x.from); all += l; if (s.has(x.d >> 1)) same += l; }
        return same / all < 0.65;
      });
      if (distinct && time(alt) < time(first) * 1.45 + 60) found.push(alt);
    }
    return found.map((f) => this.assemble(f, p, points));
  }

  /**
   * Okruh zadané délky (m), času (s) nebo námahy (výkonové km): trojúhelníky v různých směrech od startu, už použité cesty se penalizují.
   * Vrátí nejlepší návrhy seřazené podle přesnosti délky a malého opakování.
   */
  loops(start: LonLat, target: number, mode: Mode, o: RouteOptions, seed = 0, by: 'length' | 'time' | 'effort' = 'length'): Route[] {
    const p = makeProfile(this.g, mode, o), pace = mode === 'bike' ? 3.6 / o.bikeSpeed : mode === 'run' ? (o.runPace * 60) / 1000 : 3.6 / o.walkSpeed;
    const s = this.snapAll([start], mode)[0];
    const found: { pieces: Piece[]; score: number; dir: number }[] = [];
    for (let k = 0; k < 8; k++) {
      const dir = k * 45 + seed * 17;
      let r = (by === 'time' ? target / pace / 1.15 : by === 'effort' ? (target / effort(mode, 1000, 15)) * 1000 : target) / 3.9;
      let best: { pieces: Piece[]; score: number; dir: number } | null = null;
      for (let it = 0; it < 3; it++) {
        const w = [destination(start[0], start[1], dir - 32, r), destination(start[0], start[1], dir + 32, r)];
        const mid = w.map((q) => this.g.snap(q[0], q[1], mode, 800));
        if (!mid[0] || !mid[1]) { r *= 0.8; continue; }
        const stops = [s, mid[0], mid[1], s];
        const penalty = new Map<number, number>(), pieces: Piece[] = [];
        let fail = false;
        for (let i = 1; i < 4 && !fail; i++) {
          const leg = this.search(stops[i - 1], stops[i], p, penalty);
          if (!leg) { fail = true; break; }
          for (const x of leg) penalty.set(x.d >> 1, 4);
          pieces.push(...leg);
        }
        if (fail) { r *= 0.8; continue; }
        const used = new Map<number, number>(); let length = 0, again = 0, up = 0, time = 0;
        for (const x of pieces) { const l = (this.g.len[x.d >> 1] / 10) * (x.to - x.from); length += l; time += p.time(x.d) * (x.to - x.from); up += (x.d & 1 ? this.g.down : this.g.up)[x.d >> 1] * (x.to - x.from); if (used.has(x.d >> 1)) again += l; used.set(x.d >> 1, 1); }
        const got = by === 'time' ? time : by === 'effort' ? effort(mode, length, up) : length, steep = Math.min(1, (up / length) * 20);
        const err = Math.abs(got - target) / target, score = err * 1.5 + (again / length) * 1.2 + (o.goal === 'easy' ? steep : o.goal === 'hard' ? 1 - steep : 0) * 0.8;
        if (!best || score < best.score) best = { pieces, score, dir };
        if (err < 0.05) break;
        r *= Math.max(0.5, Math.min(1.8, target / got));
      }
      if (best) found.push(best);
    }
    if (!found.length) throw new RouteError('Okruh se tu nepodařilo najít. Zkus jinou délku nebo start.');
    found.sort((a, b) => a.score - b.score);
    const pick: typeof found = [];
    for (const f of found) if (pick.length < 3 && pick.every((q) => Math.abs(angleDiff(q.dir, f.dir)) > 50)) pick.push(f);
    return pick.map((f) => this.assemble(f.pieces, p, [start, start]));
  }

  /** Pěší dosah: čas (s) do všech cílů do `limit` sekund. Používá modul MHD. */
  reach(from: LonLat, targets: { lon: number; lat: number }[], o: RouteOptions, limit: number): Float64Array {
    const out = new Float64Array(targets.length).fill(Infinity);
    const s = this.g.snap(from[0], from[1], 'foot');
    if (!s) return out;
    const { g, heap } = this, p = makeProfile(g, 'foot', { ...o, preferSoft: false });
    const maxAir = (limit * o.walkSpeed) / 3.6;
    const byEdge = new Map<number, { i: number; frac: number; extra: number }[]>();
    targets.forEach((t, i) => {
      if (distance(from[0], from[1], t.lon, t.lat) > maxAir) return;
      const q = g.snap(t.lon, t.lat, 'foot', 250);
      if (!q) return;
      (byEdge.get(q.edge) ?? byEdge.set(q.edge, []).get(q.edge)!).push({ i, frac: q.frac, extra: (q.dist * 3.6) / o.walkSpeed });
    });
    const extra0 = (s.dist * 3.6) / o.walkSpeed;
    const touch = (d: number, base: number, from0: number) => {
      for (const t of byEdge.get(d >> 1) ?? []) {
        const f = d & 1 ? 1 - t.frac : t.frac;
        if (f >= from0) out[t.i] = Math.min(out[t.i], base + p.time(d) * (f - from0) + t.extra);
      }
    };
    this.run++; heap.clear();
    for (const d of [s.edge * 2, s.edge * 2 + 1]) {
      const f = d & 1 ? 1 - s.frac : s.frac;
      touch(d, extra0, f);
      const c = extra0 + p.time(d) * (1 - f);
      this.set(d, c, NONE); heap.push(c, d);
    }
    while (heap.n && heap.top() < limit) {
      const d = heap.pop();
      if (this.done[d] === this.run) continue;
      this.done[d] = this.run;
      const v = g.head(d), base = this.dist[d];
      for (let i = g.adjOff[v]; i < g.adjOff[v + 1]; i++) {
        const o2 = g.adj[i];
        if (this.done[o2] === this.run || !g.allowed(o2, 'foot')) continue;
        touch(o2, base, 0);
        const c = base + p.time(o2);
        if (c < this.get(o2)) { this.set(o2, c, d); heap.push(c, o2); }
      }
    }
    for (let i = 0; i < out.length; i++) if (out[i] > limit) out[i] = Infinity;
    return out;
  }

  private assemble(pieces: Piece[], p: Profile, points: LonLat[]): Route {
    const { g } = this;
    const coords: [number, number, number][] = [];
    const time: number[] = [];
    const steps: Step[] = [];
    const surf = [0, 0, 0, 0];
    const limits: [number, number][] = [];
    let t = 0, along = 0;
    const push = (c: LonLat, ts: number) => {
      const l = coords[coords.length - 1];
      if (l && Math.abs(l[0] - c[0]) < 1e-7 && Math.abs(l[1] - c[1]) < 1e-7) { time[time.length - 1] = ts; return; }
      const e = this.dem?.at(c[0], c[1]) ?? NaN;
      coords.push([c[0], c[1], Number.isFinite(e) ? Math.round(e * 10) / 10 : 0]); time.push(ts);
    };
    for (const x of pieces) {
      const e = x.d >> 1, line = cut(g.coords(x.d), x.from, x.to), cum = cumulative(line), total = cum[cum.length - 1];
      const dur = p.time(x.d) * (x.to - x.from), start = coords.length ? coords.length - 1 : 0;
      line.forEach((c, i) => push(c, t + (total ? (cum[i] / total) * dur : 0)));
      if (total > 0) {
        steps.push({ d: x.d, start, at: along });
        surf[(g.flags[e] & F.SURF) >> F.SURF_SHIFT] += total;
        const lim = g.speed[e];
        if (!limits.length || limits[limits.length - 1][1] !== lim) limits.push([along, lim]);
      }
      t += dur; along += total;
      time[time.length - 1] = t;
    }
    if (coords.length === 1) { coords.push([...coords[0]]); time.push(t); }
    const dist = cumulative(coords);
    const c = this.dem ? climb(coords.map((q) => q[2])) : { up: 0, down: 0 };
    return {
      mode: p.mode, coords, dist, time, length: dist[dist.length - 1], duration: t, up: c.up, down: c.down,
      maneuvers: buildManeuvers(g, steps, coords, dist, p.mode, points),
      limits, hasElevation: !!this.dem,
      surfaces: { unknown: surf[Surface.Unknown], paved: surf[Surface.Paved], gravel: surf[Surface.Gravel], ground: surf[Surface.Ground] },
    };
  }
}

/** Výřez lomené čáry mezi dvěma podíly délky. */
function cut(line: LonLat[], from: number, to: number): LonLat[] {
  if (from <= 0 && to >= 1) return line;
  const cum = cumulative(line), total = cum[cum.length - 1];
  const at = (f: number): LonLat => {
    const m = f * total; let i = 1;
    while (i < cum.length - 1 && cum[i] < m) i++;
    const s = cum[i] - cum[i - 1], k = s ? (m - cum[i - 1]) / s : 0;
    return [line[i - 1][0] + (line[i][0] - line[i - 1][0]) * k, line[i - 1][1] + (line[i][1] - line[i - 1][1]) * k];
  };
  return [at(from), ...line.filter((_, i) => cum[i] > from * total && cum[i] < to * total), at(to)];
}

