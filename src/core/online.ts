import type { Dem } from './dem';
import { climb, cumulative, type LonLat } from './geo';
import type { Plan } from './plan';
import type { Mode } from './routing/graph';
import { compass, type Maneuver, TEXT, type Turn } from './routing/maneuvers';
import type { RouteOptions } from './routing/profiles';
import { type Route, RouteError } from './routing/router';
import { streetPhrase } from './routing/streets';
import { bearing } from './geo';
import { ROAD } from './tags';

/** Trasa z veřejného serveru Valhalla (FOSSGIS) pro místa, kde v telefonu mapa není. */
export const VALHALLA = 'https://valhalla1.openstreetmap.de/route';

export function valhallaRequest(points: LonLat[], mode: Mode, o: RouteOptions, alternatives: number) {
  const hills = o.goal === 'easy' ? 0 : o.goal === 'hard' ? 1 : 0.5, shortest = o.goal === 'short';
  const costing = { car: 'auto', bike: 'bicycle', foot: 'pedestrian', run: 'pedestrian' }[mode];
  const options = mode === 'car' ? { shortest, use_highways: o.avoidMotorways ? 0 : 1, use_tolls: o.avoidTolls ? 0 : 0.5 }
    : mode === 'bike' ? { shortest, bicycle_type: 'Hybrid', cycling_speed: o.bikeSpeed, use_hills: hills, use_roads: 0.3, avoid_bad_surfaces: o.preferSoft ? 0 : 0.3 }
      : { shortest, walking_speed: mode === 'run' ? Math.min(25, 60 / o.runPace) : o.walkSpeed, use_hills: hills, use_lit: o.preferLit ? 1 : 0, ...(o.avoidStairs || o.goal === 'easy' ? { step_penalty: 600 } : {}) };
  return { locations: points.map(([lon, lat]) => ({ lon, lat, type: 'break' })), costing, costing_options: { [costing]: options }, alternates: points.length === 2 ? alternatives : 0, units: 'kilometers', language: 'en-US', directions_type: 'maneuvers' };
}

interface VManeuver { type: number; time: number; begin_shape_index: number; end_shape_index: number; street_names?: string[]; begin_street_names?: string[]; roundabout_exit_count?: number }
interface VTrip { legs: { shape: string; maneuvers: VManeuver[] }[] }
export interface VResponse { trip?: VTrip; alternates?: { trip: VTrip }[]; error_code?: number; error?: string }

/** Google polyline se šesti desetinnými místy → [lon, lat]. */
export function decodeShape(s: string): LonLat[] {
  const out: LonLat[] = []; let i = 0, lat = 0, lon = 0;
  const next = () => { let r = 0, shift = 0, b: number; do { b = s.charCodeAt(i++) - 63; r |= (b & 31) << shift; shift += 5; } while (b >= 32); return r & 1 ? ~(r >> 1) : r >> 1; };
  while (i < s.length) { lat += next(); lon += next(); out.push([lon / 1e6, lat / 1e6]); }
  return out;
}

/** Druhy pokynů Valhally, které má smysl říkat. Ostatní (rovně, změna názvu, připojení) jen ruší. */
const TURN: Record<number, Turn> = {
  9: 'slight-right', 10: 'right', 11: 'sharp-right', 12: 'uturn', 13: 'uturn', 14: 'sharp-left', 15: 'left', 16: 'slight-left',
  18: 'slight-right', 19: 'slight-left', 20: 'exit', 21: 'exit', 22: 'straight', 23: 'slight-right', 24: 'slight-left', 26: 'roundabout', 28: 'board',
};

const NICE: Record<number, string> = {
  154: 'Na takovou vzdálenost server trasu nepočítá. Zkus auto, nebo přidej body po cestě blíž k sobě.', 171: 'U startu nebo u cíle není žádná vhodná cesta.', 442: 'Mezi body nevede žádná průchozí cesta.',
};
export const valhallaError = (j: VResponse) => new RouteError(NICE[j.error_code ?? 0] ?? 'Trasu z internetu se nepodařilo spočítat. Zkus to za chvíli.');

export function plansFrom(j: VResponse, mode: Mode, dem: Pick<Dem, 'at'> | null): Plan[] {
  if (!j.trip?.legs?.length) throw valhallaError(j);
  return [j.trip, ...(j.alternates ?? []).map((a) => a.trip)].map((t) => ({ route: tripRoute(t, mode, dem) }));
}

function tripRoute(t: VTrip, mode: Mode, dem: Pick<Dem, 'at'> | null): Route {
  const line: LonLat[] = [], time: number[] = [], raw: { m: VManeuver; at: number; leg: number }[] = [];
  let clock = 0;
  t.legs.forEach((l, leg) => {
    const pts = decodeShape(l.shape), base = Math.max(0, line.length - 1), cum = cumulative(pts);
    pts.forEach((p, i) => { if (!i && line.length) return; line.push(p); time.push(clock); });
    for (const m of l.maneuvers) {
      raw.push({ m, at: base + m.begin_shape_index, leg });
      const from = cum[m.begin_shape_index], span = cum[m.end_shape_index] - from;
      for (let i = m.begin_shape_index + 1; i <= m.end_shape_index; i++) time[base + i] = clock + (span ? ((cum[i] - from) / span) * m.time : m.time);
      clock += m.time;
    }
  });
  const ele = dem ? line.map((p) => dem.at(p[0], p[1])) : [], ok = ele.length > 0 && ele.every(Number.isFinite);
  const coords = line.map((p, i) => [p[0], p[1], ok ? Math.round(ele[i] * 10) / 10 : 0] as [number, number, number]), dist = cumulative(coords), end = coords.length - 1;
  const c = ok ? climb(ele) : { up: 0, down: 0 }, maneuvers: Maneuver[] = [];
  let current = '';
  raw.forEach(({ m, at, leg }, i) => {
    const first = i === 0, turn: Turn | undefined = first ? 'depart' : TURN[m.type];
    if (!turn || (turn === 'straight' && mode !== 'car') || (turn === 'roundabout' && mode !== 'car' && mode !== 'bike') || (leg && m.type <= 3)) return;
    // Na kruháku zajímá, kam se z něj vyjíždí: to nese až následující pokyn.
    const names = (turn === 'roundabout' ? raw[i + 1]?.m : m) ?? m, all = names.begin_street_names ?? names.street_names ?? [], street = all[0] ?? '', ref = /^[A-Z]{0,3}[ -]?\d+[A-Za-z]?$/.test(street);
    const where = street && street !== current ? streetPhrase(ref ? `${street}\t` : street, ROAD.residential, turn === 'straight' || first) : '';
    const far = Math.min(end, at + 3), text = turn === 'board' ? 'Najeďte na trajekt' : first && !where && end ? `Vyrazte na ${compass(bearing(coords[at][0], coords[at][1], coords[far][0], coords[far][1]))}`
      : `${TEXT[turn]}${turn === 'roundabout' && m.roundabout_exit_count ? ` ${m.roundabout_exit_count}. výjezd` : ''}${where ? ` ${where}` : ''}`;
    current = street;
    maneuvers.push({ turn, at: dist[at], index: at, text, street, ...(turn === 'roundabout' ? { exit: m.roundabout_exit_count } : {}) });
  });
  maneuvers.push({ turn: 'arrive', at: dist[end], index: end, text: TEXT.arrive, street: '' });
  return { mode, coords, dist, time, length: dist[end], duration: clock, up: c.up, down: c.down, maneuvers, limits: [], hasElevation: ok, surfaces: { paved: 0, gravel: 0, ground: 0, unknown: dist[end] } };
}
