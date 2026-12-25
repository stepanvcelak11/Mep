import { type BBox, distance } from '../geo';
import { DAY, type Timetable } from './format';

export interface RideLeg {
  type: 'ride'; line: string; vehicle: number; color: string; head: string;
  fromStop: number; toStop: number; dep: number; arr: number; stops: { stop: number; name: string; lon: number; lat: number; arr: number }[];
}
export interface WalkLeg { type: 'walk'; from: [number, number]; to: [number, number]; toName: string; dep: number; arr: number }
export type Leg = RideLeg | WalkLeg;
/** Časy v sekundách od půlnoci dne dotazu. */
export interface Journey { legs: Leg[]; dep: number; arr: number; transfers: number }

const onFoot = (j: Journey) => j.legs.reduce((s, l) => s + (l.type === 'walk' ? l.arr - l.dep : 0), 0);
export const beats = (a: Journey, b: Journey) => a.dep >= b.dep && a.arr <= b.arr && a.transfers <= b.transfers && onFoot(a) <= onFoot(b) + 60;

export interface Query {
  from: [number, number]; to: [number, number];
  /** Den (UTC půlnoc kalendářního dne) a čas v s od půlnoci. */
  day: number; time: number;
  /** Sekundy chůze ze startu / do cíle pro každou zastávku. */
  access: Float64Array; egress: Float64Array;
  /** Čistě pěší čas, aby se nenabízelo MHD horší než chůze. */
  walkOnly: number;
  maxTransfers?: number;
}

const TRANSFER_RADIUS = 350, TRANSFER_BUFFER = 45, BOARD_SLACK = 30;

/** RAPTOR: v kole k najde nejranější příjezdy s k jízdami. */
export class Transit {
  readonly stopCount: number;
  readonly bbox: BBox;
  /** Který pattern staví na zastávce a na jaké pozici. */
  private at: number[][];
  private walks: { to: number; m: number }[][];
  private cache: { day: number; trips: { start: Int32Array; prof: Uint32Array }[] } | null = null;

  constructor(readonly t: Timetable, private walkSpeed = 5) {
    const n = (this.stopCount = t.stopId.length);
    this.at = Array.from({ length: n }, () => []);
    t.patternStops.forEach((ss, p) => ss.forEach((s, i) => this.at[s].push(p, i)));
    const cell = new Map<string, number[]>(), C = 0.005;
    const b: BBox = [180, 90, -180, -90];
    for (let s = 0; s < n; s++) {
      const [x, y] = this.pos(s), k = `${Math.floor(x / C)},${Math.floor(y / C)}`;
      (cell.get(k) ?? cell.set(k, []).get(k)!).push(s);
      b[0] = Math.min(b[0], x); b[1] = Math.min(b[1], y); b[2] = Math.max(b[2], x); b[3] = Math.max(b[3], y);
    }
    this.bbox = b;
    this.walks = Array.from({ length: n }, (_, s) => {
      const [x, y] = this.pos(s), cx = Math.floor(x / C), cy = Math.floor(y / C), out: { to: number; m: number }[] = [];
      for (let i = -1; i <= 1; i++) for (let j = -1; j <= 1; j++) for (const q of cell.get(`${cx + i},${cy + j}`) ?? []) {
        const m = q === s ? 0 : distance(x, y, ...this.pos(q)) * 1.25; // obcházka oproti vzdušné čáře
        if (q !== s && m < TRANSFER_RADIUS) out.push({ to: q, m });
      }
      return out;
    });
  }

  pos(s: number): [number, number] { return [this.t.stopLon[s] / 1e6, this.t.stopLat[s] / 1e6]; }
  stopPoints() { return Array.from({ length: this.stopCount }, (_, s) => { const [lon, lat] = this.pos(s); return { lon, lat }; }); }
  covers(day: number) { const i = (day - this.t.baseDay) / DAY; return i >= 0 && i < this.t.days; }

  /** Spoje jedoucí v daný den + noční spoje z předchozího dne (časy > 24 h). */
  private active(day: number) {
    if (this.cache?.day === day) return this.cache.trips;
    const { t } = this, i = Math.round((day - t.baseDay) / DAY);
    const runs = (sv: number, d: number) => d >= 0 && d < t.days && (t.services[sv][d >> 3] >> (d & 7)) & 1;
    const trips = t.patternStops.map((_, p) => {
      const list: [number, number][] = [];
      for (let k = 0; k < t.tripStart[p].length; k++) {
        const s = t.tripStart[p][k], pf = t.tripProfile[p][k], sv = t.tripService[p][k];
        if (runs(sv, i)) list.push([s, pf]);
        if (s + t.profiles[pf][t.profiles[pf].length - 1] > 86400 && runs(sv, i - 1)) list.push([s - 86400, pf]);
        if (s < 14400 && runs(sv, i + 1)) list.push([s + 86400, pf]); // dotazy těsně před půlnocí
      }
      list.sort((a, b) => a[0] - b[0]);
      return { start: Int32Array.from(list, (l) => l[0]), prof: Uint32Array.from(list, (l) => l[1]) };
    });
    this.cache = { day, trips };
    return trips;
  }

  /** Nejrychlejší spojení od času `time`; vrací Pareto (příjezd × počet přestupů). */
  plan(q: Query): Journey[] {
    const { t } = this, trips = this.active(q.day), n = this.stopCount, rounds = (q.maxTransfers ?? 4) + 1;
    type Label = { kind: 'access' } | { kind: 'ride'; p: number; trip: number; from: number; to: number } | { kind: 'walk'; from: number; sec: number };
    const best = new Float64Array(n).fill(Infinity);
    let prev = new Float64Array(n).fill(Infinity);
    const labels: (Label | undefined)[][] = [new Array(n)];
    const arrival: Float64Array[] = [];
    let marked = new Set<number>();
    for (let s = 0; s < n; s++) if (q.access[s] < Infinity) { prev[s] = best[s] = q.time + q.access[s]; labels[0][s] = { kind: 'access' }; marked.add(s); }
    arrival.push(prev.slice());
    let goal = q.time + q.walkOnly;
    const ends: { round: number; stop: number; arr: number }[] = [];
    const speed = this.walkSpeed / 3.6;

    for (let k = 1; k <= rounds && marked.size; k++) {
      const queue = new Map<number, number>();
      for (const s of marked) { const a = this.at[s]; for (let i = 0; i < a.length; i += 2) { const o = queue.get(a[i]); if (o === undefined || a[i + 1] < o) queue.set(a[i], a[i + 1]); } }
      marked = new Set();
      const cur = prev.slice(), lab: (Label | undefined)[] = new Array(n);
      for (const [p, first] of queue) {
        const ss = t.patternStops[p], { start, prof } = trips[p];
        let trip = -1, from = -1;
        for (let i = first; i < ss.length; i++) {
          const s = ss[i];
          if (trip >= 0) {
            const a = start[trip] + t.profiles[prof[trip]][i * 2];
            if (a < best[s] && a < goal) { cur[s] = best[s] = a; lab[s] = { kind: 'ride', p, trip, from, to: i }; marked.add(s); }
          }
          const ready = prev[s] + (k > 1 && labels[k - 1][s]?.kind === 'ride' ? TRANSFER_BUFFER : BOARD_SLACK);
          if (ready < Infinity && (trip < 0 || ready <= start[trip] + t.profiles[prof[trip]][i * 2 + 1])) {
            // Nejdřívější spoj, který se dá stihnout.
            let lo = 0, hi = trip < 0 ? start.length : trip;
            while (lo < hi) { const m = (lo + hi) >> 1; if (start[m] + t.profiles[prof[m]][i * 2 + 1] >= ready) hi = m; else lo = m + 1; }
            if (lo < start.length && lo !== trip) { trip = lo; from = i; }
          }
        }
      }
      for (const s of [...marked]) for (const w of this.walks[s]) {
        if (lab[s]?.kind !== 'ride') continue;
        const sec = w.m / speed + TRANSFER_BUFFER, a = cur[s] + sec;
        if (a < best[w.to] && a < goal) { cur[w.to] = best[w.to] = a; lab[w.to] = { kind: 'walk', from: s, sec }; marked.add(w.to); }
      }
      labels.push(lab); arrival.push(cur);
      let end = -1;
      for (const s of marked) if (lab[s]?.kind === 'ride' && cur[s] + q.egress[s] < goal) { goal = cur[s] + q.egress[s]; end = s; }
      if (end >= 0) ends.push({ round: k, stop: end, arr: goal });
      prev = cur;
    }

    return ends.map(({ round, stop, arr }) => {
      const legs: Leg[] = [{ type: 'walk', from: this.pos(stop), to: q.to, toName: '', dep: arr - q.egress[stop], arr }];
      let s = stop, k = round;
      while (k > 0) {
        // Label mohl vzniknout v některém z dřívějších kol.
        while (k > 0 && !labels[k][s]) k--;
        const l = labels[k][s];
        if (!l || l.kind === 'access') break;
        if (l.kind === 'walk') { legs.push({ type: 'walk', from: this.pos(l.from), to: this.pos(s), toName: t.stopName[s], dep: arrival[k][l.from], arr: arrival[k][l.from] + l.sec }); s = l.from; continue; }
        const ss = t.patternStops[l.p], { start, prof } = trips[l.p], pr = t.profiles[prof[l.trip]], r = t.patternRoute[l.p];
        const stops = Array.from(ss.subarray(l.from, l.to + 1), (x, i) => { const [lon, lat] = this.pos(x); return { stop: x, name: t.stopName[x], lon, lat, arr: start[l.trip] + pr[(l.from + i) * 2] }; });
        legs.push({
          type: 'ride', line: t.routeName[r], vehicle: t.routeType[r], color: t.routeColor[r], head: t.heads[t.patternHead[l.p]],
          fromStop: ss[l.from], toStop: s, dep: start[l.trip] + pr[l.from * 2 + 1], arr: start[l.trip] + pr[l.to * 2], stops,
        });
        s = ss[l.from]; k--;
      }
      const ride = legs[legs.length - 1] as RideLeg;
      // Vyrazit co nejpozději: čekat doma, ne na zastávce.
      const dep = ride.dep - q.access[s] - BOARD_SLACK;
      legs.push({ type: 'walk', from: q.from, to: this.pos(s), toName: t.stopName[s], dep, arr: dep + q.access[s] });
      legs.reverse();
      return { legs, dep, arr, transfers: legs.filter((x) => x.type === 'ride').length - 1 };
    });
  }

  /** Několik po sobě jdoucích dobrých spojení. */
  journeys(q: Query, count = 4): Journey[] {
    const out: Journey[] = [];
    let time = q.time;
    for (let i = 0; i < 8 && out.length < count; i++) {
      const js = this.plan({ ...q, time });
      if (!js.length) break;
      // Přestup navíc se musí vyplatit aspoň 4 minutami.
      const j = js.reduce((a, b) => (b.arr + b.transfers * 240 < a.arr + a.transfers * 240 ? b : a));
      if (!out.some((o) => o.dep === j.dep && o.arr === j.arr)) {
        // Pozdější odchod, stejný příjezd a ne víc chůze ani přestupů: to dřívější nemá smysl nabízet.
        for (let k = out.length - 1; k >= 0; k--) if (beats(j, out[k])) out.splice(k, 1);
        out.push(j);
      }
      time = Math.max(time + 60, j.dep + 60);
      if (time > q.time + 3 * 3600) break;
    }
    return out;
  }
}
