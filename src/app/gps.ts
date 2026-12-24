import { effect } from '@preact/signals';
import { bearing, distance } from '../core/geo';
import { type Fix, gps, gpsError, nav, rec } from './state';

let watch: number | null = null;
let base: Fix | null = null;
const listeners = new Set<(f: Fix) => void>();
export const onFix = (f: (x: Fix) => void) => { listeners.add(f); };

export function startGps() {
  if (watch !== null) return;
  if (!('geolocation' in navigator)) { gpsError.value = 'Telefon neposkytuje polohu.'; return; }
  watch = navigator.geolocation.watchPosition(({ coords: c, timestamp }) => {
    gpsError.value = null;
    let { heading, speed } = c;
    // Ne každý telefon hlásí směr a rychlost – dopočítat z posledního vzdálenějšího bodu.
    if (base) {
      const d = distance(base.lon, base.lat, c.longitude, c.latitude), dt = (timestamp - base.time) / 1000;
      if (speed === null && dt > 0.5) speed = d > c.accuracy * 0.3 ? d / dt : 0;
      if ((heading === null || Number.isNaN(heading)) && d > Math.max(6, c.accuracy * 0.4)) heading = bearing(base.lon, base.lat, c.longitude, c.latitude);
      if (d > Math.max(6, c.accuracy * 0.4) || dt > 20) base = null;
    }
    const still = (speed ?? 0) < 0.4;
    const fix: Fix = { lon: c.longitude, lat: c.latitude, acc: c.accuracy, speed, heading: heading !== null && !Number.isNaN(heading) && !still ? heading : (gps.value?.heading ?? null), ele: c.altitude, time: timestamp };
    base ??= fix;
    gps.value = fix;
    listeners.forEach((f) => f(fix));
  }, (e) => {
    gpsError.value = e.code === 1 ? 'Poloha je zakázaná. Povol ji pro tuto stránku v nastavení telefonu.' : 'Čekám na signál GPS…';
    if (e.code === 1) stopGps();
  }, { enableHighAccuracy: true, maximumAge: 1000, timeout: 30000 });
}
export function stopGps() { if (watch !== null) navigator.geolocation.clearWatch(watch); watch = null; }

/** Displej nesmí zhasnout při navigaci a záznamu, jinak telefon přestane posílat polohu. */
let lock: WakeLockSentinel | null = null;
async function keepAwake(on: boolean) {
  try {
    if (on && !lock && document.visibilityState === 'visible') { lock = await navigator.wakeLock.request('screen'); lock.addEventListener('release', () => { lock = null; }); }
    if (!on && lock) { await lock.release(); lock = null; }
  } catch { /* prohlížeč bez podpory */ }
}
const wanted = () => !!nav.value || (!!rec.value && !rec.value.paused);
effect(() => { void keepAwake(wanted()); });
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible') { startGps(); void keepAwake(wanted()); }
  // Na pozadí bez navigace GPS vypnout – šetří baterii.
  else if (!wanted()) stopGps();
});
