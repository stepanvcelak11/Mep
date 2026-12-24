import { Unzip, UnzipInflate } from 'fflate';
import { Grow } from '../bytes';
import { type BBox, inBBox } from '../geo';
import { DAY, type Timetable } from './format';

/** Jeden řádek CSV včetně uvozovek. */
export function csvRow(line: string): string[] {
  if (!line.includes('"')) return line.split(',');
  const out: string[] = []; let cur = '', q = false;
  for (let i = 0; i < line.length; i++) {
    const c = line[i];
    if (q) { if (c === '"') { if (line[i + 1] === '"') { cur += '"'; i++; } else q = false; } else cur += c; }
    else if (c === '"') q = true; else if (c === ',') { out.push(cur); cur = ''; } else cur += c;
  }
  out.push(cur);
  return out;
}

const secs = (s: string) => { const m = /^\s*(\d+):(\d\d):(\d\d)/.exec(s); return m ? +m[1] * 3600 + +m[2] * 60 + +m[3] : -1; };
const day = (s: string) => Date.UTC(+s.slice(0, 4), +s.slice(4, 6) - 1, +s.slice(6, 8));

export interface GtfsOptions { bbox?: BBox; /** od kterého dne (UTC půlnoc) */ from: number; maxDays?: number; onProgress?: (f: number) => void }

/**
 * Proudové čtení GTFS zipu – `stop_times.txt` má miliony řádků, proto se nikdy nedrží v paměti jako text.
 */
export async function parseGtfs(zip: Blob, o: GtfsOptions): Promise<Timetable> {
  const stops: { id: string; name: string; lon: number; lat: number }[] = [], stopIdx = new Map<string, number>();
  const routes = new Map<string, { name: string; type: number; color: string }>();
  const trips = new Map<string, { route: string; service: string; head: string }>();
  const cal: string[][] = [], calDates: string[][] = [];
  const tripNum = new Map<string, number>(), stopNum = new Map<string, number>();
  const intern = (m: Map<string, number>, k: string) => { let i = m.get(k); if (i === undefined) { i = m.size; m.set(k, i); } return i; };
  const st = { trip: new Grow(Uint32Array), stop: new Grow(Uint32Array), seq: new Grow(Uint32Array), arr: new Grow(Int32Array), dep: new Grow(Int32Array) };

  type Get = (row: string[], k: string) => string;
  const handlers: Record<string, (r: string[], g: Get) => void> = {
    'stops.txt': (r, g) => {
      const lon = +g(r, 'stop_lon'), lat = +g(r, 'stop_lat');
      if (+(g(r, 'location_type') || 0) !== 0 || (o.bbox && !inBBox(o.bbox, lon, lat))) return;
      stopIdx.set(g(r, 'stop_id'), stops.length);
      stops.push({ id: g(r, 'stop_id'), name: g(r, 'stop_name'), lon, lat });
    },
    'routes.txt': (r, g) => routes.set(g(r, 'route_id'), { name: g(r, 'route_short_name') || g(r, 'route_long_name'), type: +g(r, 'route_type'), color: g(r, 'route_color') }),
    'trips.txt': (r, g) => trips.set(g(r, 'trip_id'), { route: g(r, 'route_id'), service: g(r, 'service_id'), head: g(r, 'trip_headsign') }),
    'calendar.txt': (r, g) => cal.push(['service_id', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday', 'sunday', 'start_date', 'end_date'].map((k) => g(r, k))),
    'calendar_dates.txt': (r, g) => calDates.push([g(r, 'service_id'), g(r, 'date'), g(r, 'exception_type')]),
    'stop_times.txt': (r, g) => {
      // Zastávky s „nástup i výstup zakázán“ pro cestujícího neexistují.
      if (g(r, 'pickup_type') === '1' && g(r, 'drop_off_type') === '1') return;
      const a = secs(g(r, 'arrival_time')), d = secs(g(r, 'departure_time'));
      st.trip.push(intern(tripNum, g(r, 'trip_id'))); st.stop.push(intern(stopNum, g(r, 'stop_id'))); st.seq.push(+g(r, 'stop_sequence'));
      st.arr.push(a < 0 ? d : a); st.dep.push(d < 0 ? a : d);
    },
  };

  const seenFiles = new Set<string>();
  let failure: unknown = null;
  const unzip = new Unzip((f) => {
    const base = f.name.split('/').pop()!, h = handlers[base];
    if (!h) return;
    seenFiles.add(base);
    const dec = new TextDecoder(); let rest = '', cols: Map<string, number> | null = null;
    const get: Get = (row, k) => { const i = cols!.get(k); return i === undefined ? '' : (row[i] ?? '').trim(); };
    const line = (l: string) => {
      if (l.endsWith('\r')) l = l.slice(0, -1);
      if (!l) return;
      const row = csvRow(l);
      if (!cols) cols = new Map(row.map((c, i) => [c.replace(/^\ufeff/, '').trim(), i]));
      else h(row, get);
    };
    f.ondata = (err, data, final) => {
      if (err) { failure = err; return; }
      const parts = (rest + dec.decode(data, { stream: !final })).split('\n');
      rest = parts.pop()!;
      for (const p of parts) line(p);
      if (final) line(rest);
    };
    f.start();
  });
  unzip.register(UnzipInflate);
  const CH = 1 << 19;
  for (let p = 0; p < zip.size; p += CH) {
    unzip.push(new Uint8Array(await zip.slice(p, p + CH).arrayBuffer()), p + CH >= zip.size);
    if (failure) throw new Error('Soubor GTFS se nepodařilo rozbalit');
    o.onProgress?.(Math.min(0.9, (p / zip.size) * 0.9));
  }
  for (const f of ['stops.txt', 'routes.txt', 'trips.txt', 'stop_times.txt']) if (!seenFiles.has(f)) throw new Error(`V souboru chybí ${f} – opravdu je to GTFS?`);

  // Dny provozu
  const maxDays = o.maxDays ?? 60;
  const service = new Map<string, Uint8Array>();
  const bits = (id: string) => { let b = service.get(id); if (!b) service.set(id, (b = new Uint8Array(Math.ceil(maxDays / 8)))); return b; };
  let last = -1;
  for (const [id, ...c] of cal) {
    const s = day(c[7]), e = day(c[8]), b = bits(id);
    for (let i = 0; i < maxDays; i++) {
      const d = o.from + i * DAY;
      if (d >= s && d <= e && c[(new Date(d).getUTCDay() + 6) % 7] === '1') { b[i >> 3] |= 1 << (i & 7); last = Math.max(last, i); }
    }
  }
  for (const [id, date, type] of calDates) {
    const i = (day(date) - o.from) / DAY;
    if (i < 0 || i >= maxDays) continue;
    const b = bits(id);
    if (type === '1') { b[i >> 3] |= 1 << (i & 7); last = Math.max(last, i); } else b[i >> 3] &= ~(1 << (i & 7));
  }
  if (last < 0) throw new Error('Jízdní řád už neplatí (žádný spoj ode dneška). Stáhni novější.');

  // Seskupení spojů do patternů
  const n = st.trip.length, order = new Uint32Array(n); for (let i = 0; i < n; i++) order[i] = i;
  const T = st.trip.a, Sq = st.seq.a;
  let sorted = true;
  for (let i = 1; i < n && sorted; i++) if (T[i] < T[i - 1] || (T[i] === T[i - 1] && Sq[i] < Sq[i - 1])) sorted = false;
  if (!sorted) order.sort((a, b) => T[a] - T[b] || Sq[a] - Sq[b]);
  const tripName = [...tripNum.keys()], stopMap = new Int32Array(stopNum.size).fill(-1);
  for (const [k, i] of stopNum) stopMap[i] = stopIdx.get(k) ?? -1;

  const services: Uint8Array[] = [], serviceIdx = new Map<string, number>();
  const routeList: { name: string; type: number; color: string }[] = [], routeIdx = new Map<string, number>();
  const heads: string[] = [], headIdx = new Map<string, number>();
  const profiles: Uint32Array[] = [], profIdx = new Map<string, number>();
  const pats = new Map<string, { route: number; head: number; stops: number[]; trips: [number, number, number][] }>();
  for (let i = 0; i < n;) {
    let j = i; while (j < n && T[order[j]] === T[order[i]]) j++;
    const trip = trips.get(tripName[T[order[i]]]);
    const from = i; i = j;
    const b = trip && service.get(trip.service);
    if (!trip || !b || !b.some((v) => v)) continue;
    const ss: number[] = [], times: number[] = [];
    for (let k = from; k < j; k++) { const q = order[k], s = stopMap[st.stop.a[q]]; if (s >= 0 && st.arr.a[q] >= 0) { ss.push(s); times.push(st.arr.a[q], st.dep.a[q]); } }
    if (ss.length < 2) continue;
    const start = times[0], rel = times.map((t) => Math.max(0, t - start)), pk = rel.join();
    let pf = profIdx.get(pk); if (pf === undefined) { pf = profiles.push(Uint32Array.from(rel)) - 1; profIdx.set(pk, pf); }
    let sv = serviceIdx.get(trip.service); if (sv === undefined) { sv = services.push(b) - 1; serviceIdx.set(trip.service, sv); }
    let ri = routeIdx.get(trip.route); if (ri === undefined) { ri = routeList.push(routes.get(trip.route) ?? { name: '?', type: 3, color: '' }) - 1; routeIdx.set(trip.route, ri); }
    let hi = headIdx.get(trip.head); if (hi === undefined) { hi = heads.push(trip.head) - 1; headIdx.set(trip.head, hi); }
    const key = `${ri}|${hi}|${ss.join()}`;
    let p = pats.get(key); if (!p) pats.set(key, (p = { route: ri, head: hi, stops: ss, trips: [] }));
    p.trips.push([start, pf, sv]);
  }
  if (!pats.size) throw new Error('V oblasti nejedou žádné spoje');
  const list = [...pats.values()];
  for (const p of list) p.trips.sort((a, b) => a[0] - b[0]);
  o.onProgress?.(1);
  return {
    baseDay: o.from, days: last + 1,
    stopId: stops.map((s) => s.id), stopName: stops.map((s) => s.name),
    stopLon: Int32Array.from(stops, (s) => Math.round(s.lon * 1e6)), stopLat: Int32Array.from(stops, (s) => Math.round(s.lat * 1e6)),
    routeName: routeList.map((r) => r.name), routeType: Uint8Array.from(routeList, (r) => simpleType(r.type)), routeColor: routeList.map((r) => r.color),
    patternRoute: Uint32Array.from(list, (p) => p.route), patternHead: Uint32Array.from(list, (p) => p.head), heads,
    patternStops: list.map((p) => Uint32Array.from(p.stops)),
    tripStart: list.map((p) => Uint32Array.from(p.trips, (t) => t[0])), tripProfile: list.map((p) => Uint32Array.from(p.trips, (t) => t[1])), tripService: list.map((p) => Uint32Array.from(p.trips, (t) => t[2])),
    profiles, services,
  };
}

/** Rozšířené typy linek (např. 900 = tramvaj) na základní 0–11. */
function simpleType(t: number): number {
  if (t < 100) return t;
  if (t < 200) return 2; if (t < 300) return 3; if (t < 400) return 2; if (t < 700) return 1;
  if (t === 800) return 11; if (t < 900) return 3; if (t < 1000) return 0; if (t < 1300) return 4; if (t < 1400) return 6;
  return 3;
}
