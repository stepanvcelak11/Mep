import { projectToSegment } from './geo';
import type { Route } from './routing/router';

export interface Match { along: number; off: number; index: number; lon: number; lat: number }

/**
 * Poloha na trase. Hledá nejdřív kousek před posledním místem, aby se u okruhů
 * a tras tam a zpět nepřeskočilo na jinou část. Za `until` se nedívá vůbec (výstup z MHD ještě nebyl).
 */
export function matchRoute(r: Pick<Route, 'coords' | 'dist'>, lon: number, lat: number, last: number | null, tolerance = 40, until = Infinity): Match {
  const scan = (from: number, to: number) => {
    let best: Match = { along: 0, off: Infinity, index: 0, lon, lat };
    for (let i = 1; i < r.coords.length; i++) {
      if (r.dist[i] < from || r.dist[i - 1] > to) continue;
      const a = r.coords[i - 1], b = r.coords[i], p = projectToSegment(lon, lat, a[0], a[1], b[0], b[1]);
      if (p.dist < best.off - 0.01) best = { along: r.dist[i - 1] + (r.dist[i] - r.dist[i - 1]) * p.t, off: p.dist, index: i - 1, lon: p.lon, lat: p.lat };
    }
    return best;
  };
  if (last === null) {
    // Na začátku okruhu leží start i cíl na stejném místě – přednost má začátek.
    const head = scan(0, Math.min(400, r.dist[r.dist.length - 1] / 2));
    if (head.off < tolerance) return head;
    return scan(0, Infinity);
  }
  const near = scan(last - 60, Math.min(until, last + 400));
  return near.off <= tolerance ? near : ((w) => (w.off < tolerance ? w : near.off < Infinity ? near : w))(scan(last - 60, until));
}

/** Zbývající čas podle plánu od daného metru trasy. */
export function timeAt(r: Pick<Route, 'dist' | 'time'>, along: number): number {
  let lo = 0, hi = r.dist.length - 1;
  while (hi - lo > 1) { const m = (lo + hi) >> 1; if (r.dist[m] <= along) lo = m; else hi = m; }
  const d = r.dist[hi] - r.dist[lo];
  return r.time[lo] + (d ? ((along - r.dist[lo]) / d) * (r.time[hi] - r.time[lo]) : 0);
}

/** Kdy a na kterém metru trasy se setmí (půl hodiny po západu); null = dojdeš za světla nebo vyrážíš už potmě. */
export function duskOn(r: Pick<Route, 'coords' | 'dist' | 'time' | 'duration'>, start: number): { time: number; along: number } | null {
  const s = sunTimes(start, r.coords[0][0], r.coords[0][1]), dark = (s?.set ?? 0) + 1800000;
  if (!s || start < s.rise - 1800000 || start >= dark || start + r.duration * 1000 <= dark) return null;
  const i = r.time.findIndex((t) => start + t * 1000 >= dark);
  return { time: dark, along: r.dist[Math.max(0, i)] };
}

/** Východ a západ slunce (UTC ms), přesnost ~1 min; polární den/noc → null. */
export function sunTimes(date: number, lon: number, lat: number): { rise: number; set: number } | null {
  const R = Math.PI / 180, J = date / 86400000 + 2440587.5, n = Math.round(J - 2451545 - 0.0009 + lon / 360);
  const js = n + 0.0009 - lon / 360, M = (357.5291 + 0.98560028 * js) % 360;
  const C = 1.9148 * Math.sin(M * R) + 0.02 * Math.sin(2 * M * R) + 0.0003 * Math.sin(3 * M * R), L = (M + C + 282.9372) % 360;
  const tr = 2451545 + js + 0.0053 * Math.sin(M * R) - 0.0069 * Math.sin(2 * L * R), dec = Math.asin(Math.sin(L * R) * Math.sin(23.44 * R));
  const c = (Math.sin(-0.833 * R) - Math.sin(lat * R) * Math.sin(dec)) / (Math.cos(lat * R) * Math.cos(dec));
  if (Math.abs(c) > 1) return null;
  const w = Math.acos(c) / R / 360, ms = (j: number) => (j - 2440587.5) * 86400000;
  return { rise: ms(tr - w), set: ms(tr + w) };
}
