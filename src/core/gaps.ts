import { climb, distance } from './geo';
import { segmentStarts, trackDistance } from './stats';
import type { Mode } from './routing/graph';

type Coord = [number, number, number | null];
export interface Gap { from: Coord; to: Coord; time: number; length: number }
export type Way = { coords: [number, number, number][]; time: number[]; length: number; hasElevation: boolean };

/** Nejvyšší uvěřitelná průměrná rychlost (m/s). */
const FASTEST: Record<Mode, number> = { foot: 2.5, run: 6, bike: 13, car: 42 };

/** Výpadek: telefon aspoň minutu neposlal polohu a mezitím se o kus posunul. */
export const isGap = (seconds: number, metres: number) => seconds >= 60 && metres >= 120;

export function findGaps(segs: Coord[][], times: number[]): Gap[] {
  const out: Gap[] = [];
  let n = 0;
  for (const s of segs) {
    for (let i = 1; i < s.length; i++) {
      const dt = (times[n + i] - times[n + i - 1]) / 1000, d = distance(s[i - 1][0], s[i - 1][1], s[i][0], s[i][1]);
      if (isGap(dt, d)) out.push({ from: s[i - 1], to: s[i], time: dt, length: d });
    }
    n += s.length;
  }
  return out;
}

/** Doplní výpadky cestou z mapy, kde je uvěřitelná: není to velká zajížďka a dala se za tu dobu stihnout. */
export async function fillGaps(segs: Coord[][], times: number[], mode: Mode, find: (a: Coord, b: Coord) => Promise<Way | null>) {
  const coords: Coord[][] = [], when: number[] = [];
  let n = 0, filled = 0, left = 0;
  for (const s of segs) {
    const out: Coord[] = [];
    for (let i = 0; i < s.length; i++) {
      const t = times[n + i], t0 = times[n + i - 1];
      if (i) {
        const d = distance(s[i - 1][0], s[i - 1][1], s[i][0], s[i][1]), dt = (t - t0) / 1000;
        if (isGap(dt, d)) {
          const w = await find(s[i - 1], s[i]), total = w?.time[w.time.length - 1] ?? 0;
          if (w && total > 0 && w.length < Math.max(d * 2.5, d + 300) && w.length / dt <= FASTEST[mode]) {
            // První a poslední bod jsou na cestě kousek vedle naměřených, ty zůstávají skutečné.
            for (let k = 1; k < w.coords.length - 1; k++) { const c = w.coords[k]; out.push([c[0], c[1], w.hasElevation ? c[2] : null]); when.push(t0 + (w.time[k] / total) * (t - t0)); }
            filled++;
          } else left++;
        }
      }
      out.push(s[i]); when.push(t);
    }
    coords.push(out); n += s.length;
  }
  const flat = coords.flat(), length = trackDistance(flat, segmentStarts(coords)).at(-1) ?? 0;
  const up = flat.every((c) => c[2] !== null) ? Math.round(climb(flat.map((c) => c[2] as number)).up) : null;
  return { coords, times: when, length, up, filled, left };
}
