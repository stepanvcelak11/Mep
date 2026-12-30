/** Živá kontrola služeb, na kterých závisí aplikace v telefonu: mapa okolí (Overpass), výšky a počasí. */
import { VectorTile } from '@mapbox/vector-tile';
import { PbfReader } from 'pbf';
import { fromOpenMapTiles } from '../src/map/openmap';
import { bboxAround, distance, latToTile, lonToTile } from '../src/core/geo';
import { buildPack } from '../src/core/builder';
import { fromOverpass } from '../src/core/osm';
import { cellKey, parseForecast, requestUrl } from '../src/core/weather';
import { parseGtfs } from '../src/core/transit/gtfs';
import { type RideLeg, Transit } from '../src/core/transit/raptor';
import { fetchOverpass } from '../src/worker/overpass';
import { onlineSearch } from '../src/worker/online';
import { plansFrom, VALHALLA, valhallaRequest, type VResponse } from '../src/core/online';
import { DEFAULT_OPTIONS } from '../src/core/routing/profiles';

// Overpass odmítá klienty, kteří se nepředstaví; prohlížeč to dělá sám.
const plain = globalThis.fetch;
globalThis.fetch = (u, o) => plain(u, { ...o, headers: { 'User-Agent': 'map-source-check/1.0', Accept: '*/*', ...o?.headers } });

let bad = 0;
async function check(name: string, f: () => Promise<string>) {
  const t = Date.now();
  try { console.log(`OK    ${name}: ${await f()} (${((Date.now() - t) / 1000).toFixed(1)} s)`); } catch (e) { bad++; console.log(`::error::${name}: ${(e as Error).message}`); }
}
await check('Stáhnout okolí (Brno, 8 km)', async () => {
  const bbox = bboxAround(16.608, 49.195, 4000); let bytes = 0;
  const json = await fetchOverpass(bbox, (n) => { bytes = n; }, undefined, true);
  const pack = await buildPack(fromOverpass(json as never), { id: 'test', name: 'Test', bbox, detail: 'full', fetchTerrarium: null, onProgress: () => {} } as never);
  if (pack.byteLength < 300000) throw new Error(`Mapa je podezřele malá: ${pack.byteLength} B`);
  return `staženo ${(bytes / 1e6).toFixed(1)} MB, mapa ${(pack.byteLength / 1e6).toFixed(1)} MB`;
});
for (const [place, lon, lat] of [['vesnice Sankt Gilgen', 13.364, 47.767], ['Paříž', 2.3522, 48.8566], ['Tokio', 139.7006, 35.6896], ['Nairobi', 36.8219, -1.2921]] as const) await check(`Podrobná mapa online (${place})`, async () => {
  const j = await fetch('https://tiles.openfreemap.org/planet', { headers: { Origin: 'https://example.org' } });
  if (!j.ok || !j.headers.get('access-control-allow-origin')) throw new Error(`HTTP ${j.status}, CORS ${j.headers.get('access-control-allow-origin')}`);
  const x = Math.floor(lonToTile(lon, 14)), y = Math.floor(latToTile(lat, 14)), url = ((await j.json()) as { tiles: string[] }).tiles[0].replace('{z}', '14').replace('{x}', `${x}`).replace('{y}', `${y}`);
  const r = await fetch(url, { headers: { Origin: 'https://example.org' } });
  if (!r.ok || !r.headers.get('access-control-allow-origin')) throw new Error(`HTTP ${r.status}, CORS ${r.headers.get('access-control-allow-origin')}`);
  const raw = new Uint8Array(await r.arrayBuffer()), l = new VectorTile(new PbfReader(fromOpenMapTiles(raw))).layers;
  const got = Object.entries(l).map(([k, v]) => `${k} ${v.length}`).join(', '), names = Array.from({ length: l.road?.length ?? 0 }, (_, i) => l.road.feature(i).properties.n).filter(Boolean).slice(0, 3);
  // Domy v ulici bývají slité do jednoho prvku, proto se počítají obrysy.
  const houses = Array.from({ length: l.building?.length ?? 0 }, (_, i) => l.building.feature(i).loadGeometry().length).reduce((a, b) => a + b, 0);
  if (!(houses > 20) || !(l.road?.length > 20) || !names.length) throw new Error(`Chybí domy nebo ulice: ${got}`);
  return `${(raw.length / 1e3).toFixed(0)} kB, ${houses} domů: ${got}; ${names.join(', ')}`;
});
for (const [name, mode, pts] of [['Tokio pěšky', 'foot', [[139.7006, 35.6896], [139.7454, 35.6586]]], ['Sydney autem', 'car', [[151.2093, -33.8688], [150.3120, -33.7125]]], ['New York na kole', 'bike', [[-73.9857, 40.7484], [-73.9690, 40.7850]]]] as const) await check(`Trasa z internetu (${name})`, async () => {
  const r = await fetch(VALHALLA, { method: 'POST', headers: { Origin: 'https://example.org' }, body: JSON.stringify(valhallaRequest(pts.map((p) => [p[0], p[1]] as [number, number]), mode, DEFAULT_OPTIONS, 2)) }), j = (await r.json()) as VResponse;
  if (!r.ok) throw new Error(`HTTP ${r.status}: ${JSON.stringify(j).slice(0, 300)}`);
  if (!r.headers.get('access-control-allow-origin')) throw new Error('Chybí CORS');
  const plans = plansFrom(j, mode, null), q = plans[0].route, air = distance(...(pts[0] as unknown as [number, number]), ...(pts[1] as unknown as [number, number]));
  if (q.length < air || q.length > air * 2.5 || q.maneuvers.length < 4 || q.time.some((t, i) => t === undefined || (i && t < q.time[i - 1] - 0.01))) throw new Error(`Podezřelá trasa: ${q.length} m, ${q.maneuvers.length} pokynů`);
  return `${plans.length}× ${(q.length / 1000).toFixed(1)} km, ${Math.round(q.duration / 60)} min; ${q.maneuvers.slice(0, 5).map((m) => `${Math.round(m.at)} m ${m.text}`).join(' | ')}; druhy ${[...new Set(j.trip!.legs.flatMap((l) => l.maneuvers.map((m) => m.type)))].join(',')}`;
});
await check('Hledání na internetu (Photon)', async () => {
  const r = await fetch('https://photon.komoot.io/api/?q=Shibuya%20Station&limit=5&lon=139.7&lat=35.7', { headers: { Origin: 'https://example.org' } });
  if (!r.ok || !r.headers.get('access-control-allow-origin')) throw new Error(`HTTP ${r.status}, CORS ${r.headers.get('access-control-allow-origin')}`);
  const h = await onlineSearch('Shibuya Station', [139.7, 35.7]);
  if (!h.length || h[0].dist! > 20000) throw new Error(JSON.stringify(h).slice(0, 200));
  if (!h.some((x) => /[a-z]/i.test(x.name))) throw new Error('Názvy nejsou latinkou');
  return h.map((x) => `${x.name} (${x.kind}, ${x.context})`).join('; ');
});
await check('Výšky (AWS)', async () => { const r = await fetch('https://s3.amazonaws.com/elevation-tiles-prod/terrarium/12/2236/1405.png', { headers: { Origin: 'https://example.org' } }); if (!r.ok || !r.headers.get('access-control-allow-origin')) throw new Error(`HTTP ${r.status}, CORS ${r.headers.get('access-control-allow-origin')}`); return `${(await r.arrayBuffer()).byteLength} B`; });
await check('Počasí (Open-Meteo)', async () => {
  const keys = [cellKey(16.608, 49.195), cellKey(24.94, 60.17), cellKey(-8.6, 41.15)], r = await fetch(requestUrl(keys), { headers: { Origin: 'https://example.org' } });
  if (!r.ok) throw new Error(`HTTP ${r.status}: ${(await r.text()).slice(0, 200)}`);
  if (!r.headers.get('access-control-allow-origin')) throw new Error('Chybí CORS');
  const c = Object.values(parseForecast(await r.json(), keys, Date.now()));
  if (c.length !== 3 || c.some((x) => x.t[x.t.length - 1] < Date.now() + 5 * 86400000)) throw new Error('Neúplná předpověď');
  return c.map((x) => { const i = x.t.findIndex((t) => t > Date.now()); return `${x.temp[i]} °C, ${x.rain[i]} mm, ${x.prob[i]} %`; }).join(' | ');
});
/** Skutečné spojení mezi dvěma místy zítra v poledne. */
const transit = (city: string, url: string, from: [number, number], to: [number, number]) => check(`Jízdní řád ${city}`, async () => {
  const r = await fetch(url); if (!r.ok) throw new Error(`HTTP ${r.status}`);
  const today = Math.floor(Date.now() / 86400000) * 86400000, tt = await parseGtfs(await r.blob(), { from: today, maxDays: 14, bbox: [Math.min(from[0], to[0]) - 0.15, Math.min(from[1], to[1]) - 0.1, Math.max(from[0], to[0]) + 0.15, Math.max(from[1], to[1]) + 0.1] });
  const t = new Transit(tt), near = (p: [number, number]) => Float64Array.from({ length: tt.stopId.length }, (_, i) => { const d = distance(p[0], p[1], tt.stopLon[i] / 1e6, tt.stopLat[i] / 1e6); return d < 700 ? d : Infinity; });
  const t0 = Date.now(), js = t.journeys({ from, to, day: today + 86400000, time: 12 * 3600, access: near(from), egress: near(to), walkOnly: 1e5 });
  if (!js.length) throw new Error('Žádné spojení');
  const hm = (s: number) => `${Math.floor(s / 3600)}:${String(Math.floor(s / 60) % 60).padStart(2, '0')}`;
  return `${tt.stopId.length} zastávek, dotaz ${Date.now() - t0} ms: ${js.map((j) => `${hm(j.dep)}–${hm(j.arr)} ${j.legs.filter((l): l is RideLeg => l.type === 'ride').map((l) => `${l.line} (${l.stops[0].name} → ${l.stops[l.stops.length - 1].name})`).join(', ')}`).join(' / ')}`;
});
await transit('Brno', 'https://kordis-jmk.cz/gtfs/gtfs.zip', [16.6127, 49.1908], [16.5815, 49.2278]);
await transit('Praha', 'https://data.pid.cz/PID_GTFS.zip', [14.4353, 50.0830], [14.3915, 50.1003]);
process.exit(bad ? 1 : 0);
