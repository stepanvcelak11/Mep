import { angleDiff, bearing, type LonLat } from '../geo';
import { joinRoutes } from '../plan';
import type { Route } from './router';

/** Trasa v podrobnější mapě; null = taková mapa tu není nebo tudy cesta nevede. */
export type Local = (from: LonLat, to: LonLat) => Promise<Route | null>;

/** Jak daleko po hlavní trase zkoušet napojení (m). */
const TRY = [0, 300, 700, 1300, 2200, 3500, 5500, 8500, 13000, 19000];
/** Napojení proti směru znamená otočit se na silnici. */
const TURN_BACK = 90;

/** Kousek trasy mezi dvěma jejími body. */
export function slice(r: Route, a: number, b: number): Route {
  const d0 = r.dist[a], len = r.dist[b] - d0, part = r.length ? len / r.length : 0;
  let up = 0, down = 0;
  for (let i = 1; i < r.coords.length; i++) { const h = r.coords[i][2] - r.coords[i - 1][2]; if (i > a && i <= b) { if (h > 0) up += h; else down -= h; } }
  // Součet po bodech nadhodnocuje, proto nikdy víc než u celé trasy.
  up = Math.min(r.up, Math.round(up)); down = Math.min(r.down, Math.round(down));
  const before = r.limits.filter(([at]) => at <= d0).at(-1);
  return {
    ...r, coords: r.coords.slice(a, b + 1), dist: r.dist.slice(a, b + 1).map((x) => x - d0), time: r.time.slice(a, b + 1).map((x) => x - r.time[a]),
    length: len, duration: r.time[b] - r.time[a], up, down,
    maneuvers: r.maneuvers.filter((m) => m.index >= a && m.index <= b).map((m) => ({ ...m, index: m.index - a, at: m.at - d0 })),
    limits: [...(before ? [[0, before[1]] as [number, number]] : []), ...r.limits.filter(([at]) => at > d0 && at < d0 + len).map(([at, v]) => [at - d0, v] as [number, number])],
    surfaces: { paved: r.surfaces.paved * part, gravel: r.surfaces.gravel * part, ground: r.surfaces.ground * part, unknown: r.surfaces.unknown * part },
  };
}

/**
 * Zpřesní začátek a konec trasy z hrubé mapy podle podrobné: najde místo, kde se vyplatí na hrubou trasu
 * najet a kde z ní sjet. `null` u kraje = podrobná mapa tam není a kraj zůstává, jak byl.
 */
export async function refine(main: Route, from: LonLat, to: LonLat, local: Local): Promise<{ route: Route; start: boolean; end: boolean }> {
  const n = main.coords.length - 1, at = (i: number): LonLat => [main.coords[i][0], main.coords[i][1]];
  const azimuth = (r: Route, i: number, j: number) => bearing(r.coords[i][0], r.coords[i][1], r.coords[j][0], r.coords[j][1]);
  const side = async (end: boolean) => {
    let best: { cost: number; leg: Route; i: number } | null = null, misses = 0;
    const seen = new Set<number>();
    for (const m of TRY) {
      if (m > main.length / 2) break;
      const i = end ? main.dist.findLastIndex((d) => d <= main.length - m) : main.dist.findIndex((d) => d >= m);
      if (seen.has(i) || i < 0) continue;
      seen.add(i);
      const leg = end ? await local(at(i), to) : await local(from, at(i));
      if (!leg) { if (++misses > 2) break; continue; }
      let cost = leg.duration + (end ? main.time[i] : main.duration - main.time[i]);
      const k = leg.coords.length - 1;
      if (k > 0 && (end ? i > 0 : i < n)) {
        const back = end ? angleDiff(azimuth(main, i - 1, i), azimuth(leg, 0, 1)) : angleDiff(azimuth(leg, k - 1, k), azimuth(main, i, i + 1));
        if (Math.abs(back) > 140) cost += TURN_BACK;
      }
      if (!best || cost < best.cost) best = { cost, leg, i };
    }
    return best;
  };
  const a = await side(false), b = await side(true);
  const i = a?.i ?? 0, j = Math.max(i, b?.i ?? n);
  if (!a && !b) return { route: main, start: false, end: false };
  const parts = [a?.leg, j > i ? slice(main, i, j) : undefined, b?.leg].filter((x) => x !== undefined && x.coords.length > 1 && x.length > 1) as Route[];
  return { route: parts.length ? joinRoutes(parts) : main, start: !!a, end: !!b };
}
