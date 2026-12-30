import { effect } from '@preact/signals';
import type { LonLat } from '../core/geo';
import { LEVEL_EFFORT } from '../core/effort';
import type { Plan } from '../core/plan';
import { call } from './engine';
import { online } from './state';
import { departAt, gps, mode, type Place, packs, panel, planBusy, planError, planIndex, plans, set, settings, stops, transitState } from './state';

export const calendarDay = (ms: number) => { const d = new Date(ms); return Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()); };
export const secondsOfDay = (ms: number) => { const d = new Date(ms); return d.getHours() * 3600 + d.getMinutes() * 60 + d.getSeconds(); };

/** Skutečné souřadnice bodů; „Moje poloha“ se vyhodnotí až teď. */
export function resolved(): LonLat[] | null {
  const out: LonLat[] = [];
  for (const s of stops.value) {
    if (!s) return null;
    if (s.me) { if (!gps.value) return null; out.push([gps.value.lon, gps.value.lat]); } else out.push([s.lon, s.lat]);
  }
  return out.length > 1 ? out : null;
}

/** Smí trasu spočítat server, když mapa v telefonu není? */
export const canWeb = () => online.value && settings.value.webMap;

let token = 0;
export async function compute() {
  const pts = resolved(), my = ++token;
  if (!pts) { plans.value = []; planBusy.value = false; planError.value = stops.value.some((s) => s?.me) && !gps.value ? 'Čekám na polohu z GPS…' : null; return; }
  planBusy.value = true; planError.value = null;
  const { options } = settings.value, m = mode.value, at = departAt.value ?? Date.now();
  try {
    const state = m === 'foot' ? await call('transitStatus', { points: pts, day: calendarDay(at) }) : 'none';
    if (my !== token) return;
    transitState.value = state;
    const draw = panel.peek() === 'draw', res: Plan[] = m === 'foot' && settings.value.withTransit && state === 'ok' && pts.length === 2
      ? await call('multimodal', { from: pts[0], to: pts[1], day: calendarDay(at), time: secondsOfDay(at), options }).catch((e) => { if (!canWeb()) throw e; return call('route', { points: pts, mode: m, options, alternatives: 2, web: true }); })
      : await call('route', { points: pts, mode: m, options, alternatives: pts.length === 2 && !draw ? 2 : 0, web: canWeb() });
    if (my !== token) return;
    plans.value = res; planIndex.value = 0;
  } catch (e) { if (my === token) { plans.value = []; planError.value = (e as Error).message; } }
  finally { if (my === token) planBusy.value = false; }
}

// Přepočítat při změně bodů, režimu, voleb nebo balíčků (poloha sama přepočet nespouští).
let timer = 0;
let waiting = false;
effect(() => {
  void stops.value; void mode.value; void settings.value.options; void settings.value.withTransit; void departAt.value; void packs.value;
  if (panel.value !== 'plan' && panel.value !== 'draw') return;
  clearTimeout(timer); timer = window.setTimeout(() => void compute(), panel.peek() === 'draw' ? 250 : 120);
});
effect(() => { const g = !!gps.value; if (g && !waiting && panel.peek() === 'plan' && !plans.peek().length) void compute(); waiting = g; });

export const ME: Place = { lon: 0, lat: 0, label: 'Moje poloha', me: true };
export function planTo(p: Place) { stops.value = [stops.value[0] ?? ME, p]; plans.value = []; panel.value = 'plan'; }
export function planFrom(p: Place) { stops.value = [p, stops.value[1] ?? null]; plans.value = []; panel.value = 'plan'; }
export function setStop(i: number, p: Place | null) { const s = [...stops.value]; s[i] = p; stops.value = s; }
export function clearPlan() { token++; stops.value = [null, null]; plans.value = []; planError.value = null; planBusy.value = false; departAt.value = null; }

export async function findLoops(start: LonLat, seed: number) {
  const my = ++token;
  planBusy.value = true; planError.value = null; plans.value = [];
  try {
    const m = mode.value === 'car' ? 'run' : mode.value;
    if (m !== mode.value) set({ mode: m });
    const s = settings.value, target = { length: s.loopKm * 1000, time: s.loopMin * 60, effort: LEVEL_EFFORT[s.loopLevel] }[s.loopBy];
    const res = await call('loops', { start, target, by: s.loopBy, mode: m, options: { ...s.options, goal: s.loopGoal }, seed });
    if (my === token) { plans.value = res; planIndex.value = 0; }
  } catch (e) { if (my === token) planError.value = (e as Error).message; }
  finally { if (my === token) planBusy.value = false; }
}
