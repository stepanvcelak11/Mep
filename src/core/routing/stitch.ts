import { type BBox, distance, inBBox, type LonLat } from '../geo';
import { joinRoutes } from '../plan';
import type { Mode } from './graph';
import type { RouteOptions } from './profiles';
import { type Route, RouteError, type Router } from './router';

export interface Area { bbox: BBox; load: () => Promise<Router> }
const overlap = (a: BBox, b: BBox): BBox | null => {
  const o: BBox = [Math.max(a[0], b[0]), Math.max(a[1], b[1]), Math.min(a[2], b[2]), Math.min(a[3], b[3])];
  return o[2] > o[0] && o[3] > o[1] ? o : null;
};
export const APART = 'Body leží v oblastech, které na sebe nenavazují. Stáhni ještě mapu místa mezi nimi.';

/** Nejkratší řada překrývajících se oblastí od `p` do `q` (indexy). */
export function chain(areas: { bbox: BBox }[], p: LonLat, q: LonLat): number[] | null {
  const from = new Map<number, number>(), queue: number[] = [];
  areas.forEach((a, i) => { if (inBBox(a.bbox, p[0], p[1])) { from.set(i, -1); queue.push(i); } });
  for (let k = 0; k < queue.length; k++) {
    const i = queue[k];
    if (inBBox(areas[i].bbox, q[0], q[1])) { const out: number[] = []; for (let x = i; x >= 0; x = from.get(x)!) out.unshift(x); return out; }
    areas.forEach((a, j) => { if (!from.has(j) && overlap(areas[i].bbox, a.bbox)) { from.set(j, i); queue.push(j); } });
  }
  return null;
}

/**
 * Místa, kde se dá přejít z jedné mapy do druhé: leží na cestě, která je v obou stejná.
 * Kandidáti se seřadí podle vzdušné zajížďky a rozprostřou, aby nebyli všichni na jedné ulici.
 */
function crossings(a: Router, b: Router, box: BBox, p: LonLat, q: LonLat, mode: Mode): LonLat[] {
  const N = 14, all: { at: LonLat; air: number; speed: number }[] = [];
  const cell = Math.max(distance(box[0], box[1], box[2], box[1]), distance(box[0], box[1], box[0], box[3])) / N;
  for (let i = 0; i < N; i++) for (let j = 0; j < N; j++) {
    const lon = box[0] + ((i + 0.5) / N) * (box[2] - box[0]), lat = box[1] + ((j + 0.5) / N) * (box[3] - box[1]);
    const s = a.g.snap(lon, lat, mode, Math.max(60, cell));
    if (!s || !inBBox(box, s.lon, s.lat)) continue;
    const t = b.g.snap(s.lon, s.lat, mode, 8);
    if (t) all.push({ at: [s.lon, s.lat], air: distance(p[0], p[1], s.lon, s.lat) + distance(s.lon, s.lat, q[0], q[1]), speed: a.g.speed[s.edge] });
  }
  const out: LonLat[] = [], take = (n: number) => { for (const c of all) if (out.length < n && out.every((o) => distance(o[0], o[1], c.at[0], c.at[1]) > cell * 0.8)) out.push(c.at); };
  all.sort((x, y) => x.air - y.air); take(mode === 'car' ? 5 : 8);
  // Autem bývá zajížďka na rychlejší silnici výhodná, proto zkusit i tu.
  if (mode === 'car') { all.sort((x, y) => x.air / Math.max(30, x.speed) - y.air / Math.max(30, y.speed)); take(12); }
  return out;
}

/** Trasa přes hranice stažených oblastí. V každém překryvu zkusí několik přechodů a nechá nejrychlejší. */
export async function stitch(areas: Area[], points: LonLat[], mode: Mode, o: RouteOptions): Promise<Route> {
  const legs: Route[] = [];
  for (let k = 1; k < points.length; k++) {
    const q = points[k], way = chain(areas, points[k - 1], q);
    if (!way) throw new RouteError(APART);
    let p = points[k - 1];
    for (let i = 0; i < way.length; i++) {
      const r = await areas[way[i]].load();
      if (i === way.length - 1) { legs.push(r.route([p, q], mode, o)[0]); break; }
      const next = await areas[way[i + 1]].load(), last = i + 2 === way.length;
      let best: { cost: number; leg: Route; at: LonLat } | null = null, err: unknown;
      for (const at of crossings(r, next, overlap(areas[way[i]].bbox, areas[way[i + 1]].bbox)!, p, q, mode)) try {
        const leg = r.route([p, at], mode, o)[0];
        // Zbytek cesty: v poslední oblasti přesně, jinak odhad podle dosavadní rychlosti.
        const rest = last ? next.route([at, q], mode, o)[0].duration : (distance(at[0], at[1], q[0], q[1]) * 1.3 * leg.duration) / Math.max(1, leg.length);
        if (!best || leg.duration + rest < best.cost) best = { cost: leg.duration + rest, leg, at };
      } catch (e) { if (!(e instanceof RouteError)) throw e; err = e; }
      if (!best) throw err ?? new RouteError('Stažené oblasti se sice překrývají, ale nevede mezi nimi žádná společná cesta.');
      legs.push(best.leg); p = best.at;
    }
  }
  return joinRoutes(legs);
}
