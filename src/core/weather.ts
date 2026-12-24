import type { LonLat } from './geo';
import type { Plan } from './plan';
import { timeAt } from './tracker';

/** Předpověď pro jedno místo po čtvrthodinách. */
export interface Cell { lon: number; lat: number; fetched: number; t: number[]; rain: number[]; code: number[]; temp: number[]; gust: number[]; prob: number[] }
/** Kde a kdy uživatel bude; `dry` = jede vozem MHD, déšť na něj nemůže. */
export interface Spot { at: number; t: number; lon: number; lat: number; dry: boolean }

export type Kind = 'dry' | 'rain' | 'snow' | 'storm' | 'ice';
export interface Outlook {
  kind: Kind; from: number; to: number; atKm: number; peak: number; prob: number; strength: string;
  tmin: number; tmax: number; gust: number; age: number;
  /** Nejbližší pozdější odchod, kdy trasa vyjde (skoro) v suchu. */
  better: number | null;
}

const Q = 15 * 60000, CELL = 0.05;
export const cellKey = (lon: number, lat: number) => `${Math.round(lat / CELL)},${Math.round(lon / CELL)}`;
export const cellCenter = (key: string): LonLat => { const [a, b] = key.split(',').map(Number); return [+(b * CELL).toFixed(2), +(a * CELL).toFixed(2)]; };

/** Trasa po pěti minutách od metru `from`, kde je uživatel v čase `now`. */
export function spotsOf(p: Pick<Plan, 'route' | 'rides'>, now: number, from = 0): Spot[] {
  const r = p.route, t0 = timeAt(r, from), total = Math.max(0, r.duration - t0), n = Math.min(400, Math.max(1, Math.ceil(total / 300))), out: Spot[] = [];
  let i = 1;
  for (let k = 0; k <= n; k++) {
    const t = t0 + (total * k) / n;
    while (i < r.time.length - 1 && r.time[i] < t) i++;
    const s = r.time[i] - r.time[i - 1], u = s ? Math.max(0, Math.min(1, (t - r.time[i - 1]) / s)) : 1, a = r.coords[i - 1], b = r.coords[i];
    const at = r.dist[i - 1] + (r.dist[i] - r.dist[i - 1]) * u;
    out.push({ at, t: now + (t - t0) * 1000, lon: a[0] + (b[0] - a[0]) * u, lat: a[1] + (b[1] - a[1]) * u, dry: !!p.rides?.some(([x, y]) => at > x + 1 && at < y - 1) });
  }
  return out;
}

/** Čtverce předpovědi podél trasy; u dlouhých cest rovnoměrný výběr, ať se neposílá zbytečně moc dotazů. */
export function cellsFor(spots: Spot[], max = 12): string[] {
  const all = [...new Set(spots.map((s) => cellKey(s.lon, s.lat)))];
  return all.length <= max ? all : Array.from({ length: max }, (_, i) => all[Math.round((i * (all.length - 1)) / (max - 1))]);
}

function nearest(cells: Cell[], s: Spot): Cell | null {
  let best: Cell | null = null, d = 0.5 ** 2; // dál než ~40 km už předpověď o trase nic neříká
  const k = Math.cos((s.lat * Math.PI) / 180);
  for (const c of cells) { const q = ((c.lon - s.lon) * k) ** 2 + (c.lat - s.lat) ** 2; if (q < d) { d = q; best = c; } }
  return best;
}
/** Srážky jsou součet za čtvrthodinu, která v daném čase končí. */
const slot = (c: Cell, t: number) => Math.ceil((t - c.t[0]) / Q - 1e-9);

const isSnow = (c: number) => (c >= 71 && c <= 77) || c === 85 || c === 86;
const isIce = (c: number) => c === 56 || c === 57 || c === 66 || c === 67;
const strengthOf = (mmh: number) => (mmh < 2.5 ? 'slabý' : mmh < 8 ? 'střední' : 'silný');

function scan(spots: Spot[], cells: Cell[], shift = 0) {
  let wet = 0, known = 0, sum = 0;
  const hits: { s: Spot; mm: number; code: number; prob: number }[] = [];
  let tmin = Infinity, tmax = -Infinity, gust = 0, age = Infinity;
  for (const s of spots) {
    const c = nearest(cells, s), i = c ? slot(c, s.t + shift) : -1;
    if (!c || i < 0 || i >= c.t.length) continue;
    known++; age = Math.min(age, c.fetched);
    tmin = Math.min(tmin, c.temp[i]); tmax = Math.max(tmax, c.temp[i]); gust = Math.max(gust, s.dry ? 0 : c.gust[i]);
    const mm = c.rain[i];
    if (s.dry || !((mm >= 0.1 && c.prob[i] >= 25) || c.code[i] >= 95 || isIce(c.code[i]))) continue;
    wet++; sum += mm; hits.push({ s, mm, code: c.code[i], prob: c.prob[i] });
  }
  return { wet, known, sum, hits, tmin, tmax, gust, age };
}

/** Null, když předpověď trasu nepokrývá (offline bez uložených dat, příliš vzdálený termín). */
export function outlook(spots: Spot[], cells: Cell[], canShift = true): Outlook | null {
  const r = scan(spots, cells);
  if (!spots.length || r.known < spots.length * 0.7) return null;
  const base = { tmin: Math.round(r.tmin), tmax: Math.round(r.tmax), gust: Math.round(r.gust), age: r.age };
  if (!r.hits.length) return { ...base, kind: 'dry', from: 0, to: 0, atKm: 0, peak: 0, prob: 0, strength: '', better: null };
  const has = (f: (c: number) => boolean) => r.hits.some((h) => f(h.code));
  const kind: Kind = has((c) => c >= 95) ? 'storm' : has(isIce) ? 'ice' : has(isSnow) ? 'snow' : 'rain';
  const peak = Math.max(...r.hits.map((h) => h.mm)) * 4, first = r.hits[0], last = r.hits[r.hits.length - 1];
  let better: number | null = null;
  if (canShift) for (let q = 1; q <= 24; q++) {
    const s = scan(spots, cells, q * Q);
    if (s.known === r.known && !s.wet) { better = Math.ceil((spots[0].t + q * Q) / Q) * Q; break; }
  }
  // Zaokrouhlení odchodu nahoru nesmí trefit další přeháňku.
  if (better !== null && scan(spots, cells, better - spots[0].t).wet) better = null;
  return { ...base, kind, from: first.s.t, to: last.s.t, atKm: first.s.at / 1000, peak, prob: Math.max(...r.hits.map((h) => h.prob)), strength: strengthOf(peak), better };
}

export const API = 'https://api.open-meteo.com/v1/forecast';
export function requestUrl(keys: string[]): string {
  const at = keys.map(cellCenter);
  return `${API}?latitude=${at.map((a) => a[1]).join(',')}&longitude=${at.map((a) => a[0]).join(',')}&minutely_15=precipitation,weather_code,temperature_2m,wind_gusts_10m&hourly=precipitation_probability&timeformat=unixtime&timezone=GMT&forecast_days=7`;
}
interface Raw { minutely_15?: { time: number[]; precipitation: (number | null)[]; weather_code: (number | null)[]; temperature_2m: (number | null)[]; wind_gusts_10m: (number | null)[] }; hourly?: { time: number[]; precipitation_probability?: (number | null)[] } }
export function parseForecast(json: unknown, keys: string[], fetched: number): Record<string, Cell> {
  const list = (Array.isArray(json) ? json : [json]) as Raw[], out: Record<string, Cell> = {};
  keys.forEach((k, i) => {
    const m = list[i]?.minutely_15, h = list[i]?.hourly;
    if (!m?.time?.length) return;
    // Konec období může chybět – uříznout, ať chybějící hodnota nevypadá jako sucho.
    let n = m.time.length; while (n && (m.precipitation[n - 1] == null || m.temperature_2m[n - 1] == null)) n--;
    if (!n) return;
    const num = (v: (number | null)[], d = 0) => v.slice(0, n).map((x) => x ?? d), h0 = h?.time?.[0] ?? 0, [lon, lat] = cellCenter(k);
    out[k] = { lon, lat, fetched, t: m.time.slice(0, n).map((t) => t * 1000), rain: num(m.precipitation), code: num(m.weather_code), temp: num(m.temperature_2m), gust: num(m.wind_gusts_10m),
      // Bez údaje o pravděpodobnosti platí samotné množství srážek.
      prob: m.time.slice(0, n).map((t) => h?.precipitation_probability?.[Math.ceil((t - h0) / 3600)] ?? 100) };
  });
  return out;
}

const NOUN: Record<Kind, string> = { dry: '', rain: 'déšť', snow: 'sníh', storm: 'bouřka', ice: 'mrznoucí déšť' };
const VERB: Record<Kind, string> = { dry: '', rain: 'začne pršet', snow: 'začne sněžit', storm: 'přijde bouřka', ice: 'začne mrznoucí déšť' };
const inMin = (ms: number) => { const m = Math.round(ms / 60000 / 5) * 5; return m < 60 ? `${m} min` : `${Math.floor(m / 60)} h${m % 60 ? ` ${m % 60} min` : ''}`; };
/** Hlavní věta. `left` = za jak dlouho od začátku cesty. */
export function headline(o: Outlook, start: number): string {
  if (o.kind === 'dry') return 'Celou cestu bez deště';
  const wait = o.from - start;
  if (wait < 5 * 60000) return { rain: 'Na začátku cesty prší', snow: 'Na začátku cesty sněží', storm: 'Na začátku cesty je bouřka', ice: 'Pozor, na začátku mrznoucí déšť', dry: '' }[o.kind];
  return `Za ${inMin(wait)} ${VERB[o.kind]}`;
}
export const nounOf = (o: Outlook) => (o.kind === 'rain' ? `${o.strength} ${NOUN.rain}` : NOUN[o.kind]);
