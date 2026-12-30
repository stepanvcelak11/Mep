import { buildDem } from '../core/dem';
import { boundsOf, distance, type LonLat } from '../core/geo';
import { plansFrom, VALHALLA, valhallaError, valhallaRequest, type VResponse } from '../core/online';
import type { Plan } from '../core/plan';
import type { Mode } from '../core/routing/graph';
import type { RouteOptions } from '../core/routing/profiles';
import { RouteError } from '../core/routing/router';
import type { SearchHit } from '../core/search';
import { fetchTerrarium } from './overpass';

const within = <T>(p: Promise<T>, ms: number) => Promise.race([p, new Promise<null>((r) => setTimeout(() => r(null), ms))]).catch(() => null);

/** Trasa kdekoli na světě ze serveru; výšky se doplní zvlášť, a když to trvá moc dlouho, obejde se to bez nich. */
export async function onlineRoute(points: LonLat[], mode: Mode, o: RouteOptions, alternatives: number): Promise<Plan[]> {
  const b = boundsOf(points), pad = 0.03, area = [b[0] - pad, b[1] - pad, b[2] + pad, b[3] + pad] as typeof b;
  const dem = mode !== 'car' && fetchTerrarium && distance(b[0], b[1], b[2], b[3]) < 60000 ? within(buildDem(area, fetchTerrarium), 6000) : null;
  let j: VResponse;
  try {
    const r = await fetch(VALHALLA, { method: 'POST', body: JSON.stringify(valhallaRequest(points, mode, o, alternatives)), signal: AbortSignal.timeout(20000) });
    j = (await r.json()) as VResponse;
    if (!r.ok) throw valhallaError(j);
  } catch (e) { if (e instanceof RouteError) throw e; throw new RouteError('Server s trasami teď neodpovídá. Zkus to za chvíli, nebo si stáhni mapu.'); }
  return plansFrom(j, mode, await dem).map((p) => ({ ...p, web: true }));
}

interface Photon { features: { geometry: { coordinates: [number, number] }; properties: Record<string, string | undefined> }[] }
const PLACE = new Set(['city', 'town', 'village', 'suburb', 'quarter', 'neighbourhood', 'hamlet', 'isolated_dwelling', 'locality']);
const POI: Record<string, string> = { peak: 'peak', viewpoint: 'viewpoint', station: 'station', halt: 'station', hospital: 'hospital', pharmacy: 'pharmacy', castle: 'castle', restaurant: 'food', cafe: 'food', pub: 'food', fast_food: 'food', supermarket: 'shop', fuel: 'fuel', parking: 'parking' };
export function photonHits(j: Photon, near: LonLat | null): SearchHit[] {
  return j.features.flatMap(({ geometry: { coordinates: [lon, lat] }, properties: p }) => {
    const v = p.osm_value ?? '', house = p.housenumber, name = p.name || [p.street, house].filter(Boolean).join(' ');
    if (!name) return [];
    const kind = p.osm_key === 'place' && PLACE.has(v) ? v : p.osm_key === 'highway' ? 'street' : POI[v] ?? (house ? 'address' : 'locality');
    const context = [...new Set([p.name && p.street && [p.street, house].filter(Boolean).join(' '), p.city ?? p.county ?? p.state, p.country])].filter((x) => x && x !== name).join(', ');
    return [{ name, kind, context, lon, lat, ...(near ? { dist: distance(near[0], near[1], lon, lat) } : {}) }];
  }).filter((h, i, l) => l.findIndex((o) => o.name === h.name && distance(o.lon, o.lat, h.lon, h.lat) < 300) === i);
}
/** Hledání ulic a míst po celém světě (Photon nad daty OSM). Jen když si o něj uživatel řekne. */
export async function onlineSearch(q: string, near: LonLat | null): Promise<SearchHit[]> {
  const u = new URL('https://photon.komoot.io/api/'); u.searchParams.set('q', q); u.searchParams.set('limit', '12');
  // Přibližná poloha stačí na seřazení výsledků.
  if (near) { u.searchParams.set('lon', near[0].toFixed(1)); u.searchParams.set('lat', near[1].toFixed(1)); }
  const ask = async () => { const r = await fetch(u, { signal: AbortSignal.timeout(12000) }).catch(() => null); return r?.ok ? photonHits((await r.json()) as Photon, near) : null; };
  const hits = await ask();
  if (!hits) throw new Error('Hledání na internetu teď neodpovídá. Zkus to za chvíli.');
  // Místní názvy jsou v Evropě nejlepší, ale japonštinu nebo arabštinu tu málokdo přečte: tam radši anglicky.
  if (!hits.some((h) => /[^\p{Script=Latin}\P{L}]/u.test(h.name))) return hits;
  u.searchParams.set('lang', 'en');
  return (await ask()) ?? hits;
}
