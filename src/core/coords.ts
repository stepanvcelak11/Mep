const ok = (lat: number, lon: number): [number, number] | null => (Number.isFinite(lat) && Number.isFinite(lon) && Math.abs(lat) <= 90 && Math.abs(lon) <= 180 ? [lat, lon] : null);
const D = String.raw`(-?\d{1,3}(?:[.,]\d+)?)`;

/**
 * Souřadnice z textu, který člověk odněkud zkopíroval: „49.195, 16.608“, „49°11'42"N, 16°36'29"E“,
 * `geo:` nebo odkaz z Mapy.com, Google, Apple či OpenStreetMap. Vrací [lat, lon].
 */
export function parseCoords(text: string): [number, number] | null {
  let t = text.trim();
  try { t = decodeURIComponent(t); } catch { /* procento v běžném textu */ }
  const n = (s: string) => parseFloat(s.replace(',', '.'));
  let m = /geo:(-?[\d.]+),(-?[\d.]+)(?:.*?[?&]q=(-?[\d.]+),(-?[\d.]+))?/i.exec(t);
  if (m) return m[3] ? ok(+m[3], +m[4]) : ok(+m[1], +m[2]);
  if (/https?:\/\/|www\./i.test(t)) {
    const q = (k: string) => { const r = new RegExp(`[?&#]${k}=(-?\\d+(?:\\.\\d+)?)(?=[&#\\s]|$)`).exec(t); return r ? +r[1] : NaN; };
    // Google: přesný bod je v !3d…!4d…, zavináč je jen střed výřezu.
    m = /!3d(-?[\d.]+)!4d(-?[\d.]+)/.exec(t) ?? /[?&#](?:q|query|ll|sll|daddr|destination|p)=(?:loc:)?(-?\d+\.\d+),\s*\+?(-?\d+\.\d+)/.exec(t);
    if (m) return ok(+m[1], +m[2]);
    if (Number.isFinite(q('mlat'))) return ok(q('mlat'), q('mlon'));
    if (/mapy\.(cz|com)/i.test(t)) { m = /[?&]source=coor&id=(-?[\d.]+),(-?[\d.]+)/.exec(t); return m ? ok(+m[2], +m[1]) : ok(q('y'), q('x')); }
    m = /@(-?\d+\.\d+),(-?\d+\.\d+)/.exec(t) ?? /#map=[\d.]+\/(-?[\d.]+)\/(-?[\d.]+)/.exec(t);
    return m ? ok(+m[1], +m[2]) : null;
  }
  // Stupně, minuty, vteřiny; světová strana smí být před číslem i za ním.
  const dms = [...t.matchAll(/([NSEW])?\s*(\d{1,3}(?:[.,]\d+)?)\s*°\s*(?:(\d{1,2}(?:[.,]\d+)?)\s*['′’]\s*)?(?:(\d{1,2}(?:[.,]\d+)?)\s*(?:["″”]|''|′′)\s*)?([NSEW](?![a-z]))?/gi)];
  if (dms.length === 2) {
    const before = !!dms[0][1], v = dms.map((x) => { const h = (before ? x[1] : x[5])?.toUpperCase() ?? ''; return { h, v: (n(x[2]) + n(x[3] ?? '0') / 60 + n(x[4] ?? '0') / 3600) * (h === 'S' || h === 'W' ? -1 : 1) }; });
    return /[EW]/.test(v[0].h) ? ok(v[1].v, v[0].v) : ok(v[0].v, v[1].v);
  }
  m = new RegExp(`^\\s*([NS])?\\s*${D}\\s*([NS])?\\s*[,;\\s]\\s*([EW])?\\s*${D}\\s*([EW])?\\s*$`, 'i').exec(t);
  if (!m || !/[.,]\d/.test(m[2]) || !/[.,]\d/.test(m[5])) return null; // „12 34“ může být číslo domu
  const s = (h: string | undefined, bad: string) => (h?.toUpperCase() === bad ? -1 : 1);
  return ok(n(m[2]) * s(m[1] ?? m[3], 'S'), n(m[5]) * s(m[4] ?? m[6], 'W'));
}
