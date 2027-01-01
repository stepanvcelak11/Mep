import { bearing, type LonLat } from '../core/geo';
import { nextRide, type Plan, stopsLeft } from '../core/plan';
import { type Maneuver, THEN } from '../core/routing/maneuvers';
import { matchRoute, timeAt } from '../core/tracker';
import { call } from './engine';
import { near } from './format';
import { askSensors, onFix, startGps } from './gps';
import { calendarDay, canWeb, secondsOfDay } from './planner';
import { dim, type Fix, follow, gps, nav, panel, say, settings } from './state';
import { keepAlong } from '../map/protocol';
import { both, pattern } from '../core/vibration';
import { buzz } from './vibration';
import { sayDistance, speak, unlockVoice } from './voice';

let announced = new Set<string>();
let strikes = 0;
let goal: LonLat[] = [];
let lastReroute = 0;
let started = 0;
/** Úvodní pokyn ještě zní, další ho nesmí utnout. */
const fresh = () => Date.now() - started < 4000;

export function startNav(p: Plan, name: string, via: LonLat[] = []) {
  unlockVoice(); startGps(); askSensors();
  announced = new Set(); strikes = 0; lastReroute = 0; started = Date.now();
  const end = p.route.coords[p.route.coords.length - 1];
  goal = [...via, [end[0], end[1]]];
  nav.value = { plan: p, along: 0, off: 0, offRoute: false, next: p.route.maneuvers[1] ?? p.route.maneuvers[0] ?? null, after: null, toNext: 0, left: p.route.length, eta: Date.now() + p.route.duration * 1000, limit: 0, rerouting: false, arrived: false, name, toward: null };
  panel.value = 'none'; follow.value = 'heading';
  if (canWeb()) void keepAlong(p.route.coords, p.route.mode === 'car', () => nav.value !== null).catch(() => {});
  if (p.route.maneuvers[0]) speak(p.route.maneuvers[0].text, true);
  if (gps.value) update(gps.value);
}
export function stopNav() { buzz([0]); nav.value = null; dim.value = false; follow.value = 'center'; if ('speechSynthesis' in window) speechSynthesis.cancel(); }

function update(f: Fix) {
  const n = nav.value;
  if (!n || n.arrived) return;
  const { route, rides } = n.plan;
  // Bod startu mimo síť: dokud uživatel na trasu nedojde, není to „sejití“.
  // Kdo sedí ve voze, nemůže být už v dalším spoji, i když ten pojede stejnou ulicí zpátky.
  const aboard = rides?.find(([a, b]) => n.along > a + 1 && n.along < b - 25);
  let m = matchRoute(route, f.lon, f.lat, n.along || null, 45, aboard?.[1]);
  if (aboard && aboard[1] - n.along < 150 && (f.speed ?? 0) < 2.2) { const out = matchRoute(route, f.lon, f.lat, n.along, 45); if (out.off < 25 && out.off < m.off - 15) m = out; } // vystoupil kousek před zastávkou
  const riding = !!rides?.some(([a, b]) => m.along >= a - 80 && m.along <= b + 80);
  const limit = Math.max(route.mode === 'car' ? 45 : 35, Math.min(90, f.acc * 1.5));
  const begun = n.along > 0 || m.off < limit;
  if (m.off > limit && !riding && begun && f.acc < 60) strikes++; else strikes = 0;
  const offRoute = strikes >= 3;
  const along = m.off > limit && !riding ? n.along : aboard && m.along <= aboard[1] && n.along - m.along < 150 ? Math.max(m.along, n.along) : Math.max(m.along, 0);

  const idx = route.maneuvers.findIndex((x) => x.at > along + 4 && x.turn !== 'depart');
  const next = idx >= 0 ? route.maneuvers[idx] : route.maneuvers[route.maneuvers.length - 1] ?? null;
  const toNext = next ? Math.max(0, next.at - along) : 0;
  const lim = [...route.limits].reverse().find(([at]) => at <= along)?.[1] ?? 0;
  const left = route.length - along;
  // MHD jede podle řádu, zbytek podle plánu od teď.
  const eta = n.plan.transit && along < (rides?.[rides.length - 1]?.[1] ?? 0)
    ? localMidnight(n.plan.transit.day) + n.plan.transit.journey.arr * 1000 : Date.now() + (route.duration - timeAt(route, along)) * 1000;
  const arrived = left < Math.max(12, Math.min(25, f.acc)) && m.off < limit && along > 0;
  nav.value = { ...n, along, off: m.off, offRoute, next, after: route.maneuvers[idx + 1] ?? null, toNext, left, eta, limit: lim, arrived, toward: m.off > 15 ? bearing(f.lon, f.lat, m.lon, m.lat) : null };
  if (arrived) { speak('Jste v cíli.', true); buzz('arrive'); dim.value = false; return; }
  if (offRoute) { void reroute(f); return; }
  // V MHD se počítají zastávky, metry nikomu nic neřeknou.
  if (next?.stops) { if (riding && toNext > 60 && stopsLeft(route, next, along) === 1 && !announced.has(`${next.index}p`)) { announced.add(`${next.index}p`); announced.add(`${next.at.toFixed(0)}e`); speak(`Příští zastávka ${next.street}. Tam vystupte.`, !fresh()); buzz('soon'); } else if (toNext > 60) return; }
  if (next) announce(next, toNext, f.speed ?? 1.4, along - (route.maneuvers[idx - 1]?.at ?? 0) + toNext, route.maneuvers[idx + 1]);
}
/** Čeká-li cestou další spoj: který, za jak dlouho jede a jestli se stihne. */
export const upcoming = (p: Plan, along: number) => (p.transit ? nextRide(p, along, (Date.now() - localMidnight(p.transit.day)) / 1000) : null);
/** Spoj ujel nebo se nestihne: najít další odsud. */
export function findNext() { if (gps.value) { lastReroute = 0; void reroute(gps.value); } else say('Čekám na polohu z GPS.'); }
const localMidnight = (day: number) => { const d = new Date(day); return new Date(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()).getTime(); };

/** `gapBefore` = jak dlouhý kus vede k pokynu od předchozího. */
function announce({ text, at, turn, exit }: Maneuver, dist: number, speed: number, gapBefore: number, then?: Maneuver) {
  const alight = turn === 'alight', goalAhead = turn === 'arrive';
  const car = nav.value?.plan.route.mode === 'car' || alight;
  const close = Math.max(car ? 45 : 18, speed * 5), early = car ? Math.max(300, speed * 25) : Math.max(60, speed * 22);
  const once = (k: string) => { const id = `${at.toFixed(0)}${k}`; if (announced.has(id)) return false; announced.add(id); return true; };
  // Druhá odbočka v těsném závěsu: říct ji rovnou, na vlastní hlášení by nezbyl čas.
  const gap = then ? then.at - at : Infinity, quick = then && !alight && THEN[then.turn], soon = quick && gap < (car ? Math.max(50, speed * 6) : 20) ? `, pak hned ${quick}` : '';
  let feel = pattern(turn, exit);
  if (soon) { announced.add(`${then!.at.toFixed(0)}e`); if (gap < Math.max(12, speed * 2)) { announced.add(`${then!.at.toFixed(0)}c`); feel = both(feel, pattern(then!.turn, then!.exit)); } }
  // Příjezd hlásí update().
  if (dist <= close) { announced.add(`${at.toFixed(0)}e`); if (!goalAhead && once('c')) { speak(text + soon, !fresh()); buzz(feel); } }
  // Pěšky v centru je odbočka každou chvíli, tam stačí jedno hlášení těsně před ní.
  else if (dist <= early && once('e') && (car || gapBefore > 90)) { speak(goalAhead ? `Za ${sayDistance(dist)} jste v cíli` : `Za ${sayDistance(dist)}: ${text}`); if (!goalAhead) buzz('soon'); }
}

async function reroute(f: Fix) {
  const n = nav.value;
  if (!n || n.rerouting || Date.now() - lastReroute < 12000) return;
  lastReroute = Date.now();
  if (!n.plan.route.maneuvers.some((m) => m.turn === 'depart')) { speak('Jste mimo trasu.', true); buzz('off'); return; } // GPX se nepřepočítává, vede se zpět po něm
  nav.value = { ...n, rerouting: true }; buzz('off');
  try {
    const here: LonLat = [f.lon, f.lat], { options } = settings.value;
    const [p] = n.plan.transit
      ? await call('multimodal', { from: here, to: goal[goal.length - 1], day: calendarDay(Date.now()), time: secondsOfDay(Date.now()), options })
      : await call('route', { points: [here, ...goal.filter((g, i) => i === goal.length - 1 || !passed(n.plan, g, n.along))], mode: n.plan.route.mode, options, alternatives: 0, web: canWeb() });
    if (!nav.value) return;
    announced = new Set(); strikes = 0;
    nav.value = { ...nav.value, plan: p, along: 0, off: 0, offRoute: false, rerouting: false };
    speak('Trasa přepočítána.', true); started = Date.now();
    if (gps.value) update(gps.value);
  } catch (e) { if (nav.value) nav.value = { ...nav.value, rerouting: false }; say((e as Error).message); }
}
const passed = (p: Plan, g: LonLat, along: number) => matchRoute(p.route, g[0], g[1], null, 1e9).along <= along;

onFix(update);
export const offText = (m: number) => `Mimo trasu ${near(m).replace(' ', '\u00a0')}`;
