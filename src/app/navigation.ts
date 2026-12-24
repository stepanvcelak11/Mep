import { bearing, type LonLat } from '../core/geo';
import type { Plan } from '../core/plan';
import { matchRoute, timeAt } from '../core/tracker';
import { call } from './engine';
import { near } from './format';
import { askSensors, onFix, startGps } from './gps';
import { calendarDay, secondsOfDay } from './planner';
import { dim, type Fix, follow, gps, nav, panel, say, settings } from './state';
import { sayDistance, speak, unlockVoice } from './voice';

let announced = new Set<string>();
let strikes = 0;
let goal: LonLat[] = [];
let lastReroute = 0;

export function startNav(p: Plan, name: string, via: LonLat[] = []) {
  unlockVoice(); startGps(); askSensors();
  announced = new Set(); strikes = 0; lastReroute = 0;
  const end = p.route.coords[p.route.coords.length - 1];
  goal = [...via, [end[0], end[1]]];
  nav.value = { plan: p, along: 0, off: 0, offRoute: false, next: p.route.maneuvers[1] ?? p.route.maneuvers[0] ?? null, after: null, toNext: 0, left: p.route.length, eta: Date.now() + p.route.duration * 1000, limit: 0, rerouting: false, arrived: false, name, toward: null };
  panel.value = 'none'; follow.value = 'heading';
  if (p.route.maneuvers[0]) speak(p.route.maneuvers[0].text, true);
  if (gps.value) update(gps.value);
}
export function stopNav() { nav.value = null; dim.value = false; follow.value = 'center'; if ('speechSynthesis' in window) speechSynthesis.cancel(); }

function update(f: Fix) {
  const n = nav.value;
  if (!n || n.arrived) return;
  const { route, rides } = n.plan;
  // Bod startu mimo síť: dokud uživatel na trasu nedojde, není to „sejití“.
  const m = matchRoute(route, f.lon, f.lat, n.along || null, 45);
  const riding = !!rides?.some(([a, b]) => m.along >= a - 80 && m.along <= b + 80);
  const limit = Math.max(route.mode === 'car' ? 45 : 35, Math.min(90, f.acc * 1.5));
  const begun = n.along > 0 || m.off < limit;
  if (m.off > limit && !riding && begun && f.acc < 60) strikes++; else strikes = 0;
  const offRoute = strikes >= 3;
  const along = m.off > limit && !riding ? n.along : Math.max(m.along, 0);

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
  if (arrived) { speak('Jste v cíli.', true); navigator.vibrate?.([200, 100, 200]); dim.value = false; return; }
  if (offRoute) { void reroute(f); return; }
  if (next) announce(next.text, next.at, toNext, f.speed ?? 1.4, next.turn === 'alight');
}
const localMidnight = (day: number) => { const d = new Date(day); return new Date(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()).getTime(); };

function announce(text: string, at: number, dist: number, speed: number, alight: boolean) {
  const car = nav.value?.plan.route.mode === 'car' || alight;
  const close = Math.max(car ? 45 : 18, speed * 5), early = car ? Math.max(300, speed * 25) : Math.max(60, speed * 22);
  const once = (k: string) => { const id = `${at.toFixed(0)}${k}`; if (announced.has(id)) return false; announced.add(id); return true; };
  if (dist <= close) { announced.add(`${at.toFixed(0)}e`); if (once('c')) { speak(text, true); navigator.vibrate?.(alight ? [300, 100, 300] : 120); } }
  else if (dist <= early && once('e')) speak(`Za ${sayDistance(dist)}: ${text}`);
}

async function reroute(f: Fix) {
  const n = nav.value;
  if (!n || n.rerouting || Date.now() - lastReroute < 12000) return;
  lastReroute = Date.now();
  if (!n.plan.route.maneuvers.some((m) => m.turn === 'depart')) { speak('Jste mimo trasu.', true); navigator.vibrate?.(300); return; } // GPX se nepřepočítává, vede se zpět po něm
  nav.value = { ...n, rerouting: true };
  try {
    const here: LonLat = [f.lon, f.lat], { options } = settings.value;
    const [p] = n.plan.transit
      ? await call('multimodal', { from: here, to: goal[goal.length - 1], day: calendarDay(Date.now()), time: secondsOfDay(Date.now()), options })
      : await call('route', { points: [here, ...goal.filter((g, i) => i === goal.length - 1 || !passed(n.plan, g, n.along))], mode: n.plan.route.mode, options, alternatives: 0 });
    if (!nav.value) return;
    announced = new Set(); strikes = 0;
    nav.value = { ...nav.value, plan: p, along: 0, off: 0, offRoute: false, rerouting: false };
    speak('Trasa přepočítána.', true);
    if (gps.value) update(gps.value);
  } catch (e) { if (nav.value) nav.value = { ...nav.value, rerouting: false }; say((e as Error).message); }
}
const passed = (p: Plan, g: LonLat, along: number) => matchRoute(p.route, g[0], g[1], null, 1e9).along <= along;

onFix(update);
export const offText = (m: number) => `Mimo trasu ${near(m).replace(' ', '\u00a0')}`;
