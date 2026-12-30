import { VectorTile, type VectorTileLayer } from '@mapbox/vector-tile';
import { fromVectorTileJs, type VectorTileLayerLike } from '@maplibre/vt-pbf';
import { addProtocol } from 'maplibre-gl';
import { PbfReader } from 'pbf';
import { PMTiles } from 'pmtiles';
import { type Detail, Pack } from '../core/container';
import { type BBox, bboxContains, bboxIntersects, latToTile, lonToTile, tileBBox } from '../core/geo';
import type { CatalogEntry } from '../app/state';
import cesko from './cesko.json';
import { fromOpenMapTiles, planetTile } from './openmap';
import type { PackInfo } from '../worker/engine';

interface Source { detail: Detail; bbox: BBox; pm: PMTiles; houses: boolean; web: boolean }
let local: Source[] = [], web: Source[] = [], own = new Set<string>(), entries: CatalogEntry[] = [], allowed = true;

/** Napojí nainstalované balíčky na mapu; čte se po kouscích přímo ze souboru. */
export async function setTilePacks(list: PackInfo[]) {
  const maps = list.filter((p) => p.header.kind === 'map');
  local = await Promise.all(maps.map(async (i) => {
    const pack = await Pack.open(i.blob);
    const key = `${i.header.id}@${i.header.created}`;
    return { detail: i.header.detail ?? 'full', bbox: i.header.bbox, houses: !!i.header.houses, web: false, pm: new PMTiles({ getKey: () => key, getBytes: async (o, l) => ({ data: await pack.slice('tiles', o, l).arrayBuffer() }) }) };
  }));
  own = new Set(maps.map((p) => `${p.header.id}@${p.header.created}`));
  joinWeb();
}

/** Co v telefonu není, čte se s internetem rovnou z balíčků na webu: jen dlaždice, na které se uživatel dívá. */
export function setWebPacks(list: CatalogEntry[], on: boolean) { entries = list; allowed = on; joinWeb(); }
function joinWeb() {
  const key = (e: CatalogEntry) => `${e.id}@${e.created}`, old = new Map(web.map((s) => [s.pm.source.getKey(), s]));
  web = !allowed ? [] : entries.filter((e) => e.kind === 'map' && e.tiles && !own.has(key(e))).map((e) => old.get(key(e)) ?? {
    detail: (e.detail ?? 'full') as Detail, bbox: e.bbox, houses: true, web: true, pm: new PMTiles({
      getKey: () => key(e),
      getBytes: async (o, l, signal) => {
        const from = e.tiles![0] + o, to = Math.min(from + l, e.tiles![0] + e.tiles![1]) - 1;
        const r = await fetch(`${e.url}?v=${Date.parse(e.created)}`, { headers: { range: `bytes=${from}-${to}` }, signal });
        // 200 = server poslal celý soubor; ten sem nepatří.
        if (r.status !== 206) { void r.body?.cancel(); throw new Error(`Mapa z webu: ${r.status}`); }
        return { data: await r.arrayBuffer() };
      },
    }),
  });
}

const RING = cesko as number[];
/** Leží bod v Česku? Hranice je zjednodušená, stačí na výběr zdroje. */
export function inCzechia(lon: number, lat: number) {
  const x = lon * 1000, y = lat * 1000; let r = false;
  for (let i = 0, j = RING.length - 2; i < RING.length; j = i, i += 2) if (RING[i + 1] > y !== RING[j + 1] > y && x < ((RING[j] - RING[i]) * (y - RING[i + 1])) / (RING[j + 1] - RING[i + 1]) + RING[i]) r = !r;
  return r;
}
const domestic = (b: BBox) => [[b[0], b[1]], [b[2], b[1]], [b[0], b[3]], [b[2], b[3]], [(b[0] + b[2]) / 2, (b[1] + b[3]) / 2]].every(([x, y]) => inCzechia(x, y));

const abroad = async (z: number, x: number, y: number, signal?: AbortSignal) => fromOpenMapTiles(await planetTile(z, x, y, signal));

/** Už prohlédnuté dlaždice z webu zůstanou chvíli v telefonu, takže se neplatí dvakrát a něco je vidět i bez signálu. */
const SEEN = 'dlazdice-1', FRESH = 14 * 864e5, KEEP = 5000;
let writes = 0;
async function seen(path: string, load: () => Promise<Uint8Array>): Promise<Uint8Array> {
  const c = await globalThis.caches?.open(SEEN).catch(() => null), url = `https://dlazdice.invalid/${path}`, hit = await c?.match(url).catch(() => undefined);
  const old = hit && (async () => new Uint8Array(await hit.arrayBuffer()));
  if (old && (!navigator.onLine || Date.now() - Number(hit.headers.get('x-kdy')) < FRESH)) return old();
  if (!navigator.onLine) throw new Error('offline');
  try {
    const d = await load();
    void c?.put(url, new Response(d.slice(), { headers: { 'x-kdy': `${Date.now()}` } })).then(async () => { if (++writes % 200 === 0) { const ks = await c.keys(); for (const k of ks.slice(0, Math.max(0, ks.length - KEEP))) await c.delete(k); } }).catch(() => {});
    return d;
  } catch (e) { if (old && (e as Error).name !== 'AbortError') return old(); throw e; }
}

const read = async (list: Source[], z: number, x: number, y: number, signal?: AbortSignal) => {
  const hits = await Promise.all(list.map((s) => s.pm.getZxy(z, x, y, signal)));
  const data = hits.flatMap((h) => (h?.data.byteLength ? [new Uint8Array(h.data)] : []));
  return data.length ? mergeTiles(data) : new Uint8Array(0);
};
/** Něco se bez internetu nenačetlo; po připojení má smysl mapu obnovit. */
export let missed = false;
export const forgetMissed = () => { missed = false; };

export async function tile(detail: Detail, z: number, x: number, y: number, signal?: AbortSignal): Promise<Uint8Array> {
  const box = tileBBox(z, x, y), hit = (s: Source) => s.detail === detail && bboxIntersects(s.bbox, box), covers = (s: Source) => bboxContains(s.bbox, box);
  const here = local.filter(hit), whole = here.find((s) => s.houses && covers(s)) ?? (detail === 'full' ? undefined : here.find(covers));
  if (whole && (detail !== 'full' || domestic(box) || !czechOnly(whole))) return read([whole], z, x, y);
  if (!allowed) return read(here, z, x, y);
  const there = web.filter(hit);
  try {
    if (detail !== 'full') return there.length ? await seen(`${detail}/${z}/${x}/${y}`, () => read([there.find(covers) ?? there].flat(), z, x, y, signal)) : await read(here, z, x, y);
    // Přehled Evropy mají vlastní silniční mapy, zbytek světa ho bere z internetu taky.
    if ((z < 8 && bboxIntersects(EUROPE, box)) || (z < 11 && here.length)) return await read(here, z, x, y);
    if (z > 10 && domestic(box)) {
      const one = there.find(covers), many = [...here.filter((s) => s.houses), ...there];
      if (one || many.length) return await seen(`full/${z}/${x}/${y}`, () => read(one ? [one] : many, z, x, y, signal));
    }
    return await seen(`evropa/${z}/${x}/${y}`, () => abroad(z, x, y, signal));
  } catch (e) {
    if ((e as Error).name === 'AbortError') throw e;
    missed = true;
    return read(here, z, x, y);
  }
}
const EUROPE: BBox = [-25, 34, 45, 71.5];

/** Před cestou si připraví dlaždice podél trasy, aby mapa při navigaci nezmizela, když vypadne signál. */
export async function keepAlong(coords: number[][], car: boolean, wanted: () => boolean) {
  const todo = new Set<string>(), max = car ? 600 : 400, side = car ? [0] : [-1, 0, 1];
  let px = NaN, py = NaN;
  for (const [lon, lat] of coords) {
    const x = lonToTile(lon, 14), y = latToTile(lat, 14), n = Number.isNaN(px) ? 1 : Math.max(1, Math.ceil(Math.hypot(x - px, y - py) * 2));
    for (let k = 1; k <= n; k++) { const tx = Math.floor(n === 1 ? x : px + ((x - px) * k) / n), ty = Math.floor(n === 1 ? y : py + ((y - py) * k) / n); for (const a of side) for (const b of side) todo.add(`14/${tx + a}/${ty + b}`); todo.add(`12/${tx >> 2}/${ty >> 2}`); }
    px = x; py = y;
    if (todo.size > max) break;
  }
  const list = [...todo].slice(0, max);
  await Promise.all(Array.from({ length: 4 }, async () => { for (let t = list.shift(); t && wanted() && navigator.onLine; t = list.shift()) { const [z, x, y] = t.split('/').map(Number); await tile('full', z, x, y).catch(() => {}); } }));
}
/** Český díl končí na hranici; vlastní stažený čtverec má data všude. */
const czechOnly = (s: Source) => /^cz-/.test(s.pm.source.getKey());

/** Dlaždice na hranici více oblastí se složí z obou. */
export function mergeTiles(tiles: Uint8Array[]): Uint8Array {
  if (tiles.length === 1) return tiles[0];
  const groups = new Map<string, VectorTileLayer[]>();
  for (const t of tiles) for (const l of Object.values(new VectorTile(new PbfReader(t)).layers)) (groups.get(l.name) ?? groups.set(l.name, []).get(l.name)!).push(l);
  const layers: Record<string, VectorTileLayerLike> = {};
  for (const [name, ls] of groups) {
    const at = ls.flatMap((l) => Array.from({ length: l.length }, (_, i) => [l, i] as const));
    layers[name] = { name, version: 2, extent: ls[0].extent, length: at.length, feature: (i: number) => at[i][0].feature(at[i][1]) as never };
  }
  return fromVectorTileJs({ layers });
}

export function registerProtocols() {
  addProtocol('mep', async ({ url }, abort) => {
    const [, detail, z, x, y] = /^mep:\/\/(\w+)\/(\d+)\/(\d+)\/(\d+)\?/.exec(url) ?? [];
    try { return { data: (await tile(detail as Detail, +z, +x, +y, abort.signal)).slice().buffer }; }
    catch (e) { if (!abort.signal.aborted) console.info((e as Error).message); return { data: new ArrayBuffer(0) }; }
  });

  // Písma: přibalené rozsahy pokrývají latinku, řečtinu a cyrilici. Zbytek (vietnamština, thajština…) mapa po chybě dokreslí písmem telefonu.
  addProtocol('mepfont', async ({ url }) => {
    const [, font, range] = /^mepfont:\/\/([^/]+)\/([\d-]+)$/.exec(url) ?? [];
    if (!['0-255', '256-511', '512-767', '768-1023', '1024-1279', '8192-8447'].includes(range)) throw new Error(`Písmo ${range} nakreslí telefon`);
    const r = await fetch(new URL(`fonts/${decodeURIComponent(font)}-${range}.pbf`, document.baseURI));
    return { data: r.ok ? await r.arrayBuffer() : new ArrayBuffer(0) };
  });
}
