import { computed, effect, signal } from '@preact/signals';
import { type Cell, cellsFor, headline, outlook, type Outlook, parseForecast, requestUrl, type Spot, spotsOf } from '../core/weather';
import type { Plan } from '../core/plan';
import { departAt, gps, nav, online, plan, planBusy, rec, say, settings } from './state';
import { buzz } from './vibration';
import { speak } from './voice';
import { hm } from './format';

/** Hlídač počasí: s internetem stáhne předpověď podél trasy, bez něj použije naposledy uloženou. */
const KEEP = 12 * 3600000, FRESH = 30 * 60000;
function load(): Record<string, Cell> {
  try { return Object.fromEntries(Object.entries(JSON.parse(localStorage.getItem('mep-wx') ?? '{}') as Record<string, Cell>).filter(([, c]) => Date.now() - c.fetched < KEEP)); } catch { return {}; }
}
const cells = signal<Record<string, Cell>>(load());
export const wxBusy = signal(false);

let failedAt = 0;
async function ensure(spots: Spot[]) {
  const now = Date.now(), want = cellsFor(spots).filter((k) => !cells.peek()[k] || now - cells.peek()[k].fetched > FRESH);
  if (!want.length || !online.peek() || wxBusy.peek() || now - failedAt < 60000) return;
  wxBusy.value = true;
  try {
    // Odchází jen střed čtverce ~5 km, ne přesná poloha ani trasa.
    const r = await fetch(requestUrl(want), { signal: AbortSignal.timeout(12000), credentials: 'omit', referrerPolicy: 'no-referrer' });
    if (!r.ok) throw new Error(String(r.status));
    const next = Object.fromEntries(Object.entries({ ...cells.peek(), ...parseForecast(await r.json(), want, Date.now()) }).filter(([, c]) => Date.now() - c.fetched < KEEP).sort((a, b) => b[1].fetched - a[1].fetched).slice(0, 24));
    cells.value = next;
    try { localStorage.setItem('mep-wx', JSON.stringify(next)); } catch { /* plné úložiště: počasí zůstane jen v paměti */ }
  } catch { failedAt = Date.now(); } finally { wxBusy.value = false; }
}

const on = () => settings.value.weather;
const startAt = computed(() => plan.value?.transit ? plan.value.transit.day + new Date(plan.value.transit.day).getTimezoneOffset() * 60000 + plan.value.transit.journey.dep * 1000 : departAt.value ?? 0);
const planSpots = computed(() => { const p = plan.value; void online.value; return p && on() ? spotsOf(p, startAt.value || Date.now()) : null; });
/** Počasí k právě vybranému návrhu trasy. */
export const planWx = computed<{ o: Outlook; start: number } | null>(() => {
  const s = planSpots.value, o = s && outlook(s, Object.values(cells.value), !plan.value?.transit);
  return s && o ? { o, start: s[0].t } : null;
});
/** Uložená trasa s termínem, otevřená v detailu. */
export const trip = signal<{ plan: Plan; at: number } | null>(null);
const tripSpots = computed(() => (trip.value && on() ? spotsOf(trip.value.plan, trip.value.at) : null));
export const tripWx = computed(() => { const s = tripSpots.value, o = s && outlook(s, Object.values(cells.value)); return s && o ? { o, start: s[0].t } : null; });
effect(() => { const s = tripSpots.value; void online.value; if (s && s[0].t > Date.now() - 3600000 && s[0].t < Date.now() + 7 * 86400000) void ensure(s); });
effect(() => { const s = planSpots.value; if (s && !planBusy.value && !nav.value) { void online.value; void ensure(s); } });

/* Cestou: každých pár minut znovu, ozve se jen kvůli něčemu novému. */
function ahead(): Spot[] | null {
  const n = nav.peek(), f = gps.peek(), now = Date.now();
  if (n && !n.arrived) return spotsOf(n.plan, now, n.along);
  if (!f || !rec.peek() || rec.peek()!.paused) return null;
  return Array.from({ length: 13 }, (_, i) => ({ at: 0, t: now + i * 300000, lon: f.lon, lat: f.lat, dry: false }));
}
export const liveWx = signal<Outlook | null>(null);
let told: { kind: string; from: number } | null = null, timer = 0;
async function check(initial = false) {
  const s = on() ? ahead() : null;
  if (!s) { liveWx.value = null; return; }
  await ensure(s);
  const o = outlook(s, Object.values(cells.peek()), false), now = Date.now();
  liveWx.value = o && o.kind !== 'dry' ? o : null;
  if (!o || o.kind === 'dry') return;
  const worse = !told || (told.kind !== o.kind && o.kind !== 'rain') || Math.abs(told.from - o.from) > 40 * 60000;
  // Při startu už to uživatel viděl v plánu; mluvit až když se to blíží, nebo je to nové.
  if (initial) { told = { kind: o.kind, from: o.from }; if (o.from - now > 5 * 60000) say(`${headline(o, now)} (kolem ${hm(o.from)})`); return; }
  if (worse && o.from - now > 4 * 60000) { told = { kind: o.kind, from: o.from }; const t = `${headline(o, now)}.`; say(t); speak(t); buzz('weather'); }
}
const active = computed(() => on() && ((!!nav.value && !nav.value.arrived) || (!!rec.value && !rec.value.paused)));
effect(() => {
  clearInterval(timer); told = null;
  if (active.value) { setTimeout(() => void check(true), 1500); timer = window.setInterval(() => void check(), 5 * 60000); } else liveWx.value = null;
});
effect(() => { if (online.value && active.peek()) void check(); });
