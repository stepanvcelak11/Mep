/** Geometrie na kouli. Souřadnice vždy v pořadí [lon, lat] (jako GeoJSON). */
export type LonLat = [number, number];
/** [minLon, minLat, maxLon, maxLat] */
export type BBox = [number, number, number, number];

const R = 6371008.8;
const RAD = Math.PI / 180;

export function distance(aLon: number, aLat: number, bLon: number, bLat: number): number {
  const dLat = (bLat - aLat) * RAD;
  const dLon = (bLon - aLon) * RAD;
  const s = Math.sin(dLat / 2) ** 2 + Math.cos(aLat * RAD) * Math.cos(bLat * RAD) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(s)));
}

/** Azimut 0–360° (0 = sever). */
export function bearing(aLon: number, aLat: number, bLon: number, bLat: number): number {
  const dLon = (bLon - aLon) * RAD;
  const y = Math.sin(dLon) * Math.cos(bLat * RAD);
  const x = Math.cos(aLat * RAD) * Math.sin(bLat * RAD) - Math.sin(aLat * RAD) * Math.cos(bLat * RAD) * Math.cos(dLon);
  return (Math.atan2(y, x) / RAD + 360) % 360;
}

/** Rozdíl azimutů v rozsahu -180..180 (kladné = doprava). */
export function angleDiff(from: number, to: number): number {
  return ((((to - from) % 360) + 540) % 360) - 180;
}

export function destination(lon: number, lat: number, brng: number, dist: number): LonLat {
  const d = dist / R;
  const la = lat * RAD;
  const b = brng * RAD;
  const la2 = Math.asin(Math.sin(la) * Math.cos(d) + Math.cos(la) * Math.sin(d) * Math.cos(b));
  const lo2 = lon * RAD + Math.atan2(Math.sin(b) * Math.sin(d) * Math.cos(la), Math.cos(d) - Math.sin(la) * Math.sin(la2));
  return [lo2 / RAD, la2 / RAD];
}

/** Nejbližší bod úsečky AB k bodu P (rovinná aproximace, na krátké vzdálenosti přesná). */
export function projectToSegment(
  pLon: number, pLat: number, aLon: number, aLat: number, bLon: number, bLat: number,
): { t: number; dist: number; lon: number; lat: number } {
  const kx = Math.cos(pLat * RAD) * RAD * R;
  const ky = RAD * R;
  const ax = (aLon - pLon) * kx, ay = (aLat - pLat) * ky;
  const dx = (bLon - aLon) * kx, dy = (bLat - aLat) * ky;
  const len2 = dx * dx + dy * dy;
  const t = len2 === 0 ? 0 : Math.max(0, Math.min(1, -(ax * dx + ay * dy) / len2));
  return { t, dist: Math.hypot(ax + t * dx, ay + t * dy), lon: aLon + t * (bLon - aLon), lat: aLat + t * (bLat - aLat) };
}

export function lonToTile(lon: number, z: number): number {
  return ((lon + 180) / 360) * 2 ** z;
}
export function latToTile(lat: number, z: number): number {
  const s = Math.sin(lat * RAD);
  return (0.5 - Math.log((1 + s) / (1 - s)) / (4 * Math.PI)) * 2 ** z;
}
export function tileToLon(x: number, z: number): number {
  return (x / 2 ** z) * 360 - 180;
}
export function tileToLat(y: number, z: number): number {
  return Math.atan(Math.sinh(Math.PI * (1 - (2 * y) / 2 ** z))) / RAD;
}
export function tileBBox(z: number, x: number, y: number): BBox {
  return [tileToLon(x, z), tileToLat(y + 1, z), tileToLon(x + 1, z), tileToLat(y, z)];
}

export const inBBox = (b: BBox, lon: number, lat: number) => lon >= b[0] && lon <= b[2] && lat >= b[1] && lat <= b[3];
export const bboxIntersects = (a: BBox, b: BBox) => a[0] <= b[2] && a[2] >= b[0] && a[1] <= b[3] && a[3] >= b[1];
export const bboxContains = (a: BBox, b: BBox) => a[0] <= b[0] && a[1] <= b[1] && a[2] >= b[2] && a[3] >= b[3];
export const bboxArea = (b: BBox) => (b[2] - b[0]) * (b[3] - b[1]);

/** Čtverec okolo středu; `half` je polovina strany v metrech. */
export function bboxAround(lon: number, lat: number, half: number): BBox {
  const dLat = half / (R * RAD);
  const dLon = dLat / Math.cos(lat * RAD);
  return [lon - dLon, lat - dLat, lon + dLon, lat + dLat];
}

export function boundsOf(coords: readonly (readonly number[])[]): BBox {
  const b: BBox = [Infinity, Infinity, -Infinity, -Infinity];
  for (const [x, y] of coords) {
    if (x < b[0]) b[0] = x;
    if (y < b[1]) b[1] = y;
    if (x > b[2]) b[2] = x;
    if (y > b[3]) b[3] = y;
  }
  return b;
}

/** Kumulativní vzdálenosti podél lomené čáry. */
export function cumulative(coords: readonly (readonly number[])[]): number[] {
  const out = [0];
  for (let i = 1; i < coords.length; i++) {
    out.push(out[i - 1] + distance(coords[i - 1][0], coords[i - 1][1], coords[i][0], coords[i][1]));
  }
  return out;
}

/** Stoupání a klesání s hysterezí – drobný šum výškových dat se nepočítá. */
export function climb(eles: ArrayLike<number>, threshold = 3): { up: number; down: number } {
  let up = 0, down = 0;
  if (eles.length === 0) return { up, down };
  let ref = eles[0];
  for (let i = 1; i < eles.length; i++) {
    const d = eles[i] - ref;
    if (d >= threshold) { up += d; ref = eles[i]; }
    else if (d <= -threshold) { down -= d; ref = eles[i]; }
  }
  return { up, down };
}

/** Rozdělí obdélník na n × n dílů. */
export function splitBBox(b: BBox, n: number): BBox[] {
  const w = (b[2] - b[0]) / n, h = (b[3] - b[1]) / n;
  return Array.from({ length: n * n }, (_, i) => { const x = i % n, y = Math.floor(i / n); return [b[0] + x * w, b[1] + y * h, b[0] + (x + 1) * w, b[1] + (y + 1) * h]; });
}
