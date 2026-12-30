import { F, ROAD, Surface } from '../tags';
import type { Graph, Mode } from './graph';

/** Co má trasa splnit: vyvážená, co nejkratší, co nejmíň do kopce, nebo naopak přes kopce. */
export type Goal = 'best' | 'short' | 'easy' | 'hard';
export interface RouteOptions {
  goal?: Goal;
  /** Pěší tempo km/h, běžecké tempo min/km, rychlost kola po rovině km/h. */
  walkSpeed: number; runPace: number; bikeSpeed: number;
  avoidMotorways: boolean; avoidTolls: boolean;
  /** Po tmě: dává přednost osvětleným ulicím. */
  preferLit: boolean;
  /** Měkký povrch: lesní a polní cesty místo asfaltu. */
  preferSoft: boolean;
  avoidStairs: boolean;
}

export const DEFAULT_OPTIONS: RouteOptions = {
  goal: 'best', walkSpeed: 5, runPace: 6, bikeSpeed: 18, avoidMotorways: false, avoidTolls: false, preferLit: false, preferSoft: false, avoidStairs: false,
};

export interface Profile {
  mode: Mode;
  /** Skutečný čas průchodu směrovou hranou (s). */
  time(d: number): number;
  /** Čas vynásobený tím, jak moc cesta (ne)vyhovuje – podle něj se hledá. */
  cost(d: number): number;
  /** Dolní odhad ceny na metr pro A*. Nesmí být vyšší než skutečná. */
  minCost: number;
  turnCost: boolean;
}

/*                    –  mot  trk  pri  sec  ter  unc  res  liv  srv  trk  cyc  ftw  pth  stp  ped  bri */
const CAR_SPEED =    [0, 122, 95,  72,  64,  58,  44,  30,  12,  14,  12,  10,  10,  10,  1,   10,  10,  22];
const FOOT_FACTOR =  [1, 9,   4,   2.2, 1.7, 1.3, 1.1, 1.0, 0.95, 1.0, 0.95, 1.0, 0.9, 0.9, 1.1, 0.9, 1.0, 1];
const BIKE_FACTOR =  [1, 9,   5,   2.4, 1.6, 1.15, 1.0, 1.0, 1.0, 1.05, 1.05, 0.8, 1.3, 1.3, 6,  1.2, 1.4, 1];

/** Trajekt: sekundy na metr (22 km/h). Cena drží odhad A* v mezích. */
const FERRY = 3.6 / 22;

export function makeProfile(g: Graph, mode: Mode, o: RouteOptions): Profile {
  const p = balanced(g, mode, o), { len, up, down, flags } = g;
  if (o.goal === 'short') {
    // Metry místo času; jen kudy se nemá, tam se platí dál.
    const unit = mode === 'car' ? 3.6 / 40 : 1;
    return { ...p, minCost: unit, cost: (d) => {
      const f = flags[d >> 1], c = f & F.CLASS;
      const k = mode === 'car' ? (f & F.DEST ? 4 : 1) * (c >= ROAD.track && c !== ROAD.ferry ? 3 : 1) * (o.avoidMotorways && c === ROAD.motorway ? 6 : 1) * (o.avoidTolls && f & F.TOLL ? 6 : 1)
        : (c <= ROAD.trunk ? 4 : c === ROAD.primary ? 1.6 : 1) * (c === ROAD.steps && (mode === 'bike' || o.avoidStairs) ? 6 : 1);
      return (len[d >> 1] / 10) * unit * k;
    } };
  }
  if (mode === 'car' || !o.goal || o.goal === 'best') return p;
  const climbOf = (d: number) => (d & 1 ? down[d >> 1] : up[d >> 1]), per = mode === 'bike' ? 18 : 24;
  // Každý metr nahoru jako dalších ~30 m cesty; schody až když není zbytí.
  if (o.goal === 'easy') return { ...p, cost: (d) => { const c = flags[d >> 1] & F.CLASS; return p.cost(d) * (c === ROAD.steps ? 3 : 1) + climbOf(d) * per; } };
  // Přes kopce: svah cestu zlevní, nejvýš na polovinu.
  return { ...p, minCost: p.minCost / 2, cost: (d) => p.cost(d) / (1 + Math.min(1, ((up[d >> 1] + down[d >> 1]) / Math.max(5, len[d >> 1] / 10)) * 10)) };
}

function balanced(g: Graph, mode: Mode, o: RouteOptions): Profile {
  const { flags, len, up, down, speed } = g;

  if (mode === 'car') {
    let top = 122;
    for (let i = 0; i < speed.length; i++) if (speed[i] * 0.92 > top) top = speed[i] * 0.92;
    const time = (d: number) => {
      const e = d >> 1, f = flags[e], c = f & F.CLASS;
      let v = CAR_SPEED[c];
      if (f & F.LINK) v = Math.min(v, 50);
      const lim = speed[e];
      if (lim) v = Math.min(c <= ROAD.tertiary ? lim * 0.92 : v, lim * 0.92);
      if (f & F.ROUNDABOUT) v = Math.min(v, 28);
      return (len[e] / 10) * 3.6 / v;
    };
    return {
      mode, time, turnCost: true, minCost: 3.6 / top,
      cost: (d) => {
        const f = flags[d >> 1], c = f & F.CLASS;
        let k = 1;
        if (f & F.DEST) k *= 4;
        if (c === ROAD.service) k *= 1.5;
        if (c >= ROAD.track && c !== ROAD.ferry) k *= 3;
        if (o.avoidMotorways && c === ROAD.motorway) k *= 6;
        if (o.avoidTolls && f & F.TOLL) k *= 6;
        return time(d) * k;
      },
    };
  }

  if (mode === 'bike') {
    const time = (d: number) => {
      const e = d >> 1, f = flags[e], c = f & F.CLASS, s = (f & F.SURF) >> F.SURF_SHIFT;
      if (c === ROAD.ferry) return (len[e] / 10) * FERRY;
      let v = o.bikeSpeed;
      if (s === Surface.Gravel) v *= 0.78; else if (s === Surface.Ground || (s === Surface.Unknown && c >= ROAD.track)) v *= 0.6;
      if (c === ROAD.steps) v = 2; else if (c === ROAD.footway || c === ROAD.pedestrian) v = Math.min(v, 10);
      const climb = d & 1 ? down[e] : up[e];
      return (len[e] / 10) * 3.6 / v + climb * 6;
    };
    return {
      mode, time, turnCost: false, minCost: (3.6 / o.bikeSpeed) * 0.64,
      cost: (d) => {
        const f = flags[d >> 1], s = (f & F.SURF) >> F.SURF_SHIFT;
        if ((f & F.CLASS) === ROAD.ferry) return (len[d >> 1] / 10) * (3.6 / o.bikeSpeed);
        let k = BIKE_FACTOR[f & F.CLASS];
        if (f & F.BIKE_NET) k *= 0.8;
        if (o.preferSoft) k *= s === Surface.Paved ? 1.4 : 1;
        if (o.preferLit && !(f & F.LIT)) k *= 1.7;
        return time(d) * k;
      },
    };
  }

  const run = mode === 'run';
  const base = run ? (o.runPace * 60) / 1000 : 3.6 / o.walkSpeed;
  // Převýšení: chůze dle Naismitha (600 m/h), běh ~2,9 s na metr výšky.
  const perUp = run ? 2.9 * (o.runPace / 6) : 6 * (5 / o.walkSpeed), perDown = run ? 0.3 : 1;
  const time = (d: number) => {
    const e = d >> 1, f = flags[e], c = f & F.CLASS;
    if (c === ROAD.ferry) return (len[e] / 10) * FERRY;
    const u = d & 1 ? down[e] : up[e], w = d & 1 ? up[e] : down[e];
    return (len[e] / 10) * base * (c === ROAD.steps ? 1.6 : 1) + u * perUp + w * perDown;
  };
  return {
    mode, time, turnCost: false, minCost: base * 0.52,
    cost: (d) => {
      const f = flags[d >> 1], c = f & F.CLASS, s = (f & F.SURF) >> F.SURF_SHIFT;
      if (c === ROAD.ferry) return (len[d >> 1] / 10) * base;
      let k = FOOT_FACTOR[c];
      if (f & F.HIKE_NET) k *= 0.85;
      if (run && c >= ROAD.secondary && c <= ROAD.tertiary) k *= 1.2;
      const soft = s !== Surface.Paved && c >= ROAD.track;
      if (o.preferSoft || run) k *= soft ? (o.preferSoft ? 0.72 : 0.9) : o.preferSoft ? 1.35 : 1;
      if (o.preferLit && !(f & F.LIT)) k *= 1.8;
      if (o.avoidStairs && c === ROAD.steps) k *= 8;
      return time(d) * k;
    },
  };
}
