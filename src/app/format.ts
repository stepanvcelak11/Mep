import type { Mode } from '../core/routing/graph';

const n1 = new Intl.NumberFormat('cs', { minimumFractionDigits: 1, maximumFractionDigits: 1 });
export const km = (m: number) => (m < 950 ? `${Math.round(m / 10) * 10} m` : m < 99500 ? `${n1.format(m / 1000)} km` : `${Math.round(m / 1000)} km`);
/** Vzdálenost k odbočce: zaokrouhlená tak, jak se říká nahlas. */
export const near = (m: number) => (m < 100 ? `${Math.max(0, Math.round(m / 10) * 10)} m` : m < 950 ? `${Math.round(m / 50) * 50} m` : km(m));
export const mins = (s: number) => { const m = Math.max(1, Math.round(s / 60)); return m < 60 ? `${m}\u00a0min` : `${Math.floor(m / 60)}\u00a0h ${String(m % 60).padStart(2, '0')}\u00a0min`; };
/** Kratší zápis do navigace: „1:05 h“. */
export const hmin = (s: number) => { const m = Math.max(1, Math.round(s / 60)); return m < 60 ? `${m}\u00a0min` : `${Math.floor(m / 60)}:${String(m % 60).padStart(2, '0')}\u00a0h`; };
export const stopwatch = (s: number) => { const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), q = Math.floor(s % 60), p = (x: number) => String(x).padStart(2, '0'); return h ? `${h}:${p(m)}:${p(q)}` : `${m}:${p(q)}`; };
export const pace = (secPerKm: number) => (Number.isFinite(secPerKm) && secPerKm < 3600 ? `${Math.floor(secPerKm / 60)}:${String(Math.floor(secPerKm % 60)).padStart(2, '0')}` : '–');
export const hm = (ms: number) => new Date(ms).toLocaleTimeString('cs', { hour: '2-digit', minute: '2-digit' });
/** Sekundy od půlnoci (i přes 24 h) → HH:MM. */
export const dayTime = (s: number) => { const m = ((Math.floor(s / 60) % 1440) + 1440) % 1440; return `${Math.floor(m / 60)}:${String(m % 60).padStart(2, '0')}`; };
export const mb = (b: number) => (b < 1e5 ? '< 0,1 MB' : b < 1e7 ? `${n1.format(b / 1e6)} MB` : b < 1e9 ? `${Math.round(b / 1e6)} MB` : `${n1.format(b / 1e9)} GB`);
export const latLon = (lat: number, lon: number) => `${lat.toFixed(5)}, ${lon.toFixed(5)}`;
export const MODE: Record<Mode, { name: string; go: string }> = { car: { name: 'Auto', go: 'Jet' }, foot: { name: 'Chůze', go: 'Jít' }, run: { name: 'Běh', go: 'Běžet' }, bike: { name: 'Kolo', go: 'Jet' } };
