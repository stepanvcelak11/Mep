import { climb, cumulative } from './geo';
import type { Maneuver } from './routing/maneuvers';
import type { Route } from './routing/router';
import type { Journey, RideLeg } from './transit/raptor';

export type Segment = { type: 'walk'; route: Route; toName: string; dep: number; arr: number } | { type: 'ride'; leg: RideLeg };

/** Jeden návrh cesty. MHD plán má navíc rozpis úseků, ale naviguje se přes společnou `route`. */
export interface Plan {
  route: Route;
  transit?: { journey: Journey; segments: Segment[]; day: number };
  /** Upozornění k trase, např. chybějící podrobná mapa u cíle. */
  notice?: string;
  /** Spočítal ji server na internetu, v telefonu tu mapa není. */
  web?: boolean;
  /** Úseky trasy (v metrech), kde uživatel jede – tam se nehlídá sejití z trasy. */
  rides?: [number, number][];
}

export const VEHICLE: Record<number, string> = { 0: 'Tramvaj', 1: 'Metro', 2: 'Vlak', 3: 'Autobus', 4: 'Loď', 5: 'Lanovka', 6: 'Lanovka', 7: 'Lanovka', 11: 'Trolejbus' };
export const vehicleName = (t: number) => VEHICLE[t] ?? 'Spoj';

/** Spojí pěší úseky a jízdy do jedné trasy s pokyny „Nastupte / Vystupte“. */
export function combine(journey: Journey, segments: Segment[], day: number): Plan {
  const coords: Route['coords'] = [], time: number[] = [], maneuvers: Maneuver[] = [], rides: [number, number][] = [];
  const limits: Route['limits'] = [], surfaces = { paved: 0, gravel: 0, ground: 0, unknown: 0 };
  let up = 0, down = 0, at = 0;
  segments.forEach((s, i) => {
    const base = coords.length, start = at;
    if (s.type === 'walk') {
      const r = s.route, k = r.duration ? (s.arr - s.dep) / r.duration : 1;
      r.coords.forEach((c, j) => { coords.push(c); time.push(s.dep - journey.dep + r.time[j] * k); });
      for (const m of r.maneuvers) {
        if ((m.turn === 'arrive' && i < segments.length - 1) || (m.turn === 'depart' && i > 0)) continue;
        maneuvers.push({ ...m, at: m.at + start, index: m.index + base });
      }
      up += r.up; down += r.down; at += r.length;
      for (const k2 of Object.keys(surfaces) as (keyof typeof surfaces)[]) surfaces[k2] += r.surfaces[k2];
    } else {
      const l = s.leg, pts = l.stops.map((q) => [q.lon, q.lat, 0] as [number, number, number]), cum = cumulative(pts);
      pts.forEach((c, j) => { c[2] = coords.length ? coords[Math.max(0, base - 1)][2] : 0; coords.push(c); time.push((j ? l.stops[j].arr : l.dep) - journey.dep); });
      const n = l.stops.length - 1;
      maneuvers.push({ turn: 'board', at: start, index: base, text: `Nastupte: ${vehicleName(l.vehicle).toLowerCase()} ${l.line}, směr ${l.head}`, street: `${l.line} → ${l.head}` });
      maneuvers.push({ turn: 'alight', at: start + cum[n], index: base + n, text: `Vystupte na zastávce ${l.stops[n].name}`, street: l.stops[n].name, stops: n });
      at += cum[n]; rides.push([start, at]);
    }
  });
  const dist = cumulative(coords);
  // Mezi konci úseků může být pár metrů mezera – pokyny srovnat podle skutečné vzdálenosti.
  for (const m of maneuvers) m.at = dist[m.index];
  const alights = maneuvers.filter((m) => m.turn === 'alight'), boards = maneuvers.filter((m) => m.turn === 'board');
  boards.forEach((b, i) => { rides[i] = [b.at, alights[i].at]; });
  return {
    route: { mode: 'foot', coords, dist, time, length: dist[dist.length - 1] ?? 0, duration: journey.arr - journey.dep, up, down, maneuvers, limits, surfaces, hasElevation: false },
    transit: { journey, segments, day }, rides,
  };
}

/** Spoj, na který se teprve jde nebo čeká; `slack` = kolik sekund zbude na zastávce (záporné = podle řádu ho nestihneš). */
export function nextRide(p: Plan, along: number, now: number): { leg: RideLeg; wait: number; slack: number } | null {
  if (!p.transit || !p.rides) return null;
  const legs = p.transit.segments.flatMap((s) => (s.type === 'ride' ? [s.leg] : []));
  const i = p.rides.findIndex(([, b]) => along < b - 30);
  if (i < 0 || !legs[i] || along > p.rides[i][0] + 60) return null; // už se jede, nebo zbývá jen dojít
  const wait = legs[i].dep - now;
  return { leg: legs[i], wait, slack: wait - Math.max(0, p.rides[i][0] - along - 25) / 1.4 };
}

/** Kolik zastávek zbývá do výstupu; 1 = vystupuje se na příští. Zastávka je za námi, jakmile ji vůz o kousek přejede. */
export function stopsLeft(r: Pick<Route, 'dist'>, m: Maneuver, along: number): number {
  let n = 0;
  for (let i = m.index; i > m.index - (m.stops ?? 0); i--) if (r.dist[i] > along - 30) n++;
  return Math.max(1, n);
}

/** Trasa z hotové čáry (GPX, zpáteční stopa) – bez pokynů k odbočení. */
export function routeFromCoords(coords: [number, number, number][], mode: Route['mode'], kmh: number, hasElevation: boolean): Route {
  const dist = cumulative(coords), length = dist[dist.length - 1] ?? 0, v = kmh / 3.6;
  const c = hasElevation ? climb(coords.map((p) => p[2])) : { up: 0, down: 0 };
  const extra = mode === 'foot' ? c.up * 6 : mode === 'run' ? c.up * 2.9 : 0, duration = length / v + extra;
  return {
    mode, coords, dist, time: dist.map((d) => (length ? (d / length) * duration : 0)), length, duration, up: c.up, down: c.down, limits: [], hasElevation,
    maneuvers: [{ turn: 'arrive', at: length, index: coords.length - 1, text: 'Jste v cíli', street: '' }], surfaces: { paved: 0, gravel: 0, ground: 0, unknown: length },
  };
}

/** Naváže trasy za sebe (např. místní silnice → hlavní tahy → místní silnice). */
export function joinRoutes(rs: Route[]): Route {
  if (rs.length === 1) return rs[0];
  const coords: Route['coords'] = [], time: number[] = [], maneuvers: Maneuver[] = [], limits: Route['limits'] = [];
  const surfaces = { paved: 0, gravel: 0, ground: 0, unknown: 0 };
  let t = 0, up = 0, down = 0, d = 0;
  rs.forEach((r, i) => {
    const base = coords.length;
    r.coords.forEach((c, j) => { coords.push(c); time.push(t + r.time[j]); });
    for (const m of r.maneuvers) if (!((m.turn === 'arrive' && i < rs.length - 1) || (m.turn === 'depart' && i > 0))) maneuvers.push({ ...m, index: m.index + base });
    for (const [at, v] of r.limits) limits.push([at + d, v]);
    for (const k of Object.keys(surfaces) as (keyof typeof surfaces)[]) surfaces[k] += r.surfaces[k];
    t += r.duration; up += r.up; down += r.down; d += r.length;
  });
  const dist = cumulative(coords);
  for (const m of maneuvers) m.at = dist[m.index];
  return { mode: rs[0].mode, coords, dist, time, length: dist[dist.length - 1], duration: t, up, down, maneuvers, limits, surfaces, hasElevation: rs.every((r) => r.hasElevation) };
}
