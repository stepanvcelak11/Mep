import { batch, effect, signal } from '@preact/signals';
import { bearing, distance } from '../core/geo';
import { compassFrom, Precise, type RawFix, stepDetector } from '../core/precise';
import { declination } from '../core/wmm';
import { type Fix, gps, gpsError, mode, nav, rec, settings } from './state';

const wanted = () => !!nav.value || (!!rec.value && !rec.value.paused);
const vehicle = () => mode.value === 'car' || mode.value === 'bike';

/* Kompas a kroky */
/** Azimut, kam telefon míří (vůči zeměpisnému severu); null = kompas nemluví. */
export const compass = signal<number | null>(null);
const filter = new Precise();
let isStep = stepDetector(), smooth: number | null = null, shownAt = 0, seenAt = 0, decl = 0, declAt: [number, number] | null = null;

function onOrientation(e: DeviceOrientationEvent) {
  const ios = (e as { webkitCompassHeading?: number }).webkitCompassHeading, angle = screen.orientation?.angle ?? 0;
  let h: number;
  // iOS hlásí směr už k zeměpisnému severu (ověřeno v QTRIGu), Android k magnetickému.
  if (typeof ios === 'number' && ios >= 0) h = ios + angle;
  else if (e.absolute && e.alpha !== null) h = compassFrom(e.alpha, e.beta ?? 0, e.gamma ?? 0, angle) + decl;
  else return;
  const now = performance.now();
  smooth = smooth === null || now - seenAt > 2000 ? h : smooth + 0.2 * (((h - smooth + 540) % 360) - 180);
  smooth = (smooth + 360) % 360; seenAt = now;
  if (now - shownAt > 120 && (compass.value === null || Math.abs(((smooth - compass.value + 540) % 360) - 180) > 2)) { shownAt = now; compass.value = smooth; }
}
function onMotion(e: DeviceMotionEvent) {
  const a = e.accelerationIncludingGravity;
  if (!a || a.x === null) return;
  const t = Date.now();
  if (isStep(a.x, a.y ?? 0, a.z ?? 0, t)) filter.step(smooth !== null && performance.now() - seenAt < 2000 ? smooth : null, t); else filter.motion(t);
}
let sensing = false;
function sensors(on: boolean) {
  if (on === sensing) return;
  sensing = on;
  const f = on ? 'addEventListener' : 'removeEventListener';
  window[f]('ondeviceorientationabsolute' in window ? 'deviceorientationabsolute' : 'deviceorientation', onOrientation as EventListener);
  window[f]('devicemotion', onMotion as EventListener);
  if (!on) { compass.value = null; smooth = null; isStep = stepDetector(); }
}
/** iPhone pustí kompas a kroky jen po souhlasu, o který jde požádat pouze při klepnutí. */
let asked = false;
export function askSensors() {
  if (asked || !settings.value.precise || mode.value === 'car') return;
  asked = true;
  type Ask = { requestPermission?: () => Promise<string> };
  for (const E of ['DeviceOrientationEvent', 'DeviceMotionEvent'] as const) void ((window as never)[E] as Ask | undefined)?.requestPermission?.().catch(() => { asked = false; });
}

/* Poloha */
let watch: number | null = null, base: RawFix | null = null, coarse = false;
const listeners = new Set<(f: Fix) => void>();
export const onFix = (f: (x: Fix) => void) => { listeners.add(f); };
/** Platí oprava „Tady stojím“. */
export const corrected = signal(false);

export function startGps() {
  if (watch !== null) return;
  if (!('geolocation' in navigator)) { gpsError.value = 'Telefon neposkytuje polohu.'; return; }
  watch = navigator.geolocation.watchPosition(({ coords: c, timestamp }) => {
    gpsError.value = null;
    // Některé telefony vracejí čas od startu nebo starou hodnotu; filtr potřebuje rostoucí čas.
    const time = Math.abs(timestamp - Date.now()) < 3600000 ? timestamp : Date.now();
    const raw: RawFix = { lon: c.longitude, lat: c.latitude, acc: c.accuracy, speed: c.speed, heading: c.heading !== null && Number.isFinite(c.heading) ? c.heading : null, ele: c.altitude, time };
    if (!declAt || distance(declAt[0], declAt[1], raw.lon, raw.lat) > 50000) { decl = declination(raw.lon, raw.lat); declAt = [raw.lon, raw.lat]; }
    const out = settings.value.precise ? filter.fix(raw, vehicle()) : plain(raw);
    if (!out) return;
    const slow = (out.speed ?? 0) < 2.2, look = compass.value !== null && performance.now() - seenAt < 3000 ? compass.value : null;
    // Pomalu nebo na místě ví směr jen kompas, za jízdy je spolehlivější směr pohybu.
    const heading = mode.value !== 'car' && slow && look !== null ? look : out.heading ?? gps.value?.heading ?? null;
    const fix: Fix = { ...out, heading };
    coarse = raw.acc > 50;
    // Najednou, ať se mapa po každém fixu nepřekresluje dvakrát.
    batch(() => { corrected.value = settings.value.precise && filter.corrected; gps.value = fix; listeners.forEach((f) => f(fix)); });
  }, (e) => {
    gpsError.value = e.code === 1 ? 'Poloha je zakázaná. Povol ji pro tuto stránku v nastavení telefonu.' : 'Čekám na signál GPS…';
    if (e.code === 1) stopGps();
  }, { enableHighAccuracy: true, maximumAge: 1000, timeout: 30000 });
}
export function stopGps() { if (watch !== null) navigator.geolocation.clearWatch(watch); watch = null; sensors(false); }
effect(() => { void gps.value; sensors(watch !== null && settings.value.precise && mode.value !== 'car'); });
effect(() => { void settings.value.precise; filter.reset(); base = null; });

/** Bez zpřesnění: poloha tak, jak ji dá telefon, jen s dopočtenou rychlostí a směrem. */
function plain(f: RawFix): Fix {
  let { heading, speed } = f;
  if (base) {
    const d = distance(base.lon, base.lat, f.lon, f.lat), dt = (f.time - base.time) / 1000, far = d > Math.max(6, f.acc * 0.4);
    if (speed === null && dt > 0.5) speed = d > f.acc * 0.3 ? d / dt : 0;
    if (heading === null && far) heading = bearing(base.lon, base.lat, f.lon, f.lat);
    if (far || dt > 20) base = null;
  }
  base ??= f;
  return { ...f, speed, heading: (speed ?? 0) < 0.4 ? null : heading };
}

/** „Tady stojím“: do 60 m od GPS, platí 10 minut nebo 100 m. */
export function standHere(lon: number, lat: number): boolean {
  const ok = !coarse && filter.correct(lon, lat);
  if (ok && gps.value) { corrected.value = true; gps.value = { ...gps.value, lon, lat }; }
  return ok;
}
export function clearStand() { filter.clearCorrection(); corrected.value = false; }

/** Displej nesmí zhasnout při navigaci a záznamu, jinak telefon přestane posílat polohu. */
let lock: WakeLockSentinel | null = null;
async function keepAwake(on: boolean) {
  try {
    if (on && !lock && document.visibilityState === 'visible') { lock = await navigator.wakeLock.request('screen'); lock.addEventListener('release', () => { lock = null; }); }
    if (!on && lock) { await lock.release(); lock = null; }
  } catch { /* prohlížeč bez podpory */ }
}
effect(() => { void keepAwake(wanted()); });
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible') { startGps(); void keepAwake(wanted()); }
  // Na pozadí bez navigace GPS vypnout – šetří baterii.
  else if (!wanted()) stopGps();
});
