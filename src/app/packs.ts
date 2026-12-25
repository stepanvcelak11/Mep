import { computed, effect, signal } from '@preact/signals';
import { type BBox, bboxArea, distance, inBBox, type LonLat } from '../core/geo';
import { call, type ProgressFn } from './engine';
import { catalog, type CatalogEntry, job, online, packs, packsLoaded, say, settings } from './state';
import { forgetMissed, missed, setTilePacks, setWebPacks } from '../map/protocol';
import type { PackInfo } from '../worker/engine';

/** Smí se nestažená mapa brát z internetu? */
export const webMap = computed(() => settings.value.webMap);
/** Zvýšením se dlaždice načtou znovu. */
export const reload = signal(0);
effect(() => { setWebPacks(catalog.value, webMap.value); reload.value = reload.peek() + 1; });
effect(() => { if (online.value && missed) { forgetMissed(); reload.value = reload.peek() + 1; } });

const CELL = /^cz-[a-z]\d$/;
export const isCell = (id: string) => CELL.test(id);
/** Podrobné díly Česka z nabídky. */
export const cells = computed(() => catalog.value.filter((e) => isCell(e.id)));
export const cellAt = ([lon, lat]: LonLat) => cells.value.filter((e) => inBBox(e.bbox, lon, lat)).sort((a, b) => edge(b.bbox, lon, lat) - edge(a.bbox, lon, lat))[0];
/** Jak hluboko uvnitř dílu bod leží; díly se překrývají a u kraje je lepší ten druhý. */
const edge = (b: BBox, x: number, y: number) => Math.min(x - b[0], b[2] - x, y - b[1], b[3] - y);
/** Je tu podrobná mapa v telefonu? */
export const mapped = (at: LonLat) => packs.value.some((p) => p.header.kind === 'map' && (p.header.detail ?? 'full') === 'full' && inBBox(p.header.bbox, at[0], at[1]));
const missing = (e: CatalogEntry) => { const p = packs.value.find((q) => q.header.id === e.id); return !p || p.header.created < e.created; };
/** Díly do `radius` metrů, které v telefonu nejsou nebo jsou starší. */
export const cellsAround = (at: LonLat, radius: number) => cells.value.filter((e) => missing(e) && distance(at[0], at[1], Math.min(e.bbox[2], Math.max(e.bbox[0], at[0])), Math.min(e.bbox[3], Math.max(e.bbox[1], at[1]))) <= radius);
/** Co chybí, aby šla spočítat trasa přes tyto body: díly po cestě, autem jen u bodů a k tomu silnice. `null` = připravené mapy na to nestačí. */
export function neededFor(pts: LonLat[], car: boolean): CatalogEntry[] | null {
  const out = new Map<string, CatalogEntry>(), at: LonLat[] = [...pts];
  if (!car) for (let i = 1; i < pts.length; i++) { const [a, b] = [pts[i - 1], pts[i]], n = Math.ceil(distance(a[0], a[1], b[0], b[1]) / 2000); for (let k = 1; k < n; k++) at.push([a[0] + ((b[0] - a[0]) * k) / n, a[1] + ((b[1] - a[1]) * k) / n]); }
  let home = true;
  for (const p of at) {
    const e = cellAt(p);
    if (e) { if (missing(e)) out.set(e.id, e); } else if (!mapped(p)) { if (!car) return null; home = false; }
  }
  if (car) { const roads = catalog.value.find((e) => e.detail === (home ? 'roads' : 'main')); if (roads && missing(roads)) out.set(roads.id, roads); }
  return out.size ? [...out.values()].sort((a, b) => bboxArea(b.bbox) - bboxArea(a.bbox)) : null;
}

async function apply(p: PackInfo[]) {
  await setTilePacks(p);
  packs.value = p.sort((a, b) => a.header.name.localeCompare(b.header.name, 'cs')); packsLoaded.value = true;
}
export async function loadPacks() {
  try { await apply(await call('list', undefined)); } catch (e) { packsLoaded.value = true; say((e as Error).message); }
  void loadCatalog();
}

/** Nabídka připravených balíčků leží vedle aplikace; bez internetu se použije poslední známá. */
async function loadCatalog() {
  const base = new URL('packs/', document.baseURI);
  try {
    const r = await fetch(new URL('index.json', base), { cache: 'no-cache' });
    if (r.ok && r.headers.get('content-type')?.includes('json')) {
      const list = ((await r.json()) as CatalogEntry[]).map((e) => ({ ...e, url: new URL(e.url, base).href }));
      catalog.value = list; localStorage.setItem('mep-catalog', JSON.stringify(list)); return;
    }
  } catch { /* offline */ }
  catalog.value = JSON.parse(localStorage.getItem('mep-catalog') ?? '[]');
}

async function run(id: string, name: string, f: (p: ProgressFn) => Promise<PackInfo[]>, done: string) {
  if (job.value) { say('Počkej, až doběhne předchozí stahování'); return; }
  job.value = { id, name, label: 'Připravuji', fraction: null };
  let lock: WakeLockSentinel | null = null;
  try {
    // Bez trvalého úložiště může systém mapy při nedostatku místa smazat.
    void navigator.storage?.persist?.();
    lock = (await navigator.wakeLock?.request('screen').catch(() => null)) ?? null;
    await apply(await f((label, fraction) => { job.value = { id, name, label, fraction }; }));
    say(done);
  } catch (e) { say((e as Error).message); }
  finally { job.value = null; void lock?.release(); }
}
export const downloadPack = (e: CatalogEntry) => run(e.id, e.name, (p) => call('download', { url: e.url, id: e.id, size: e.size }, p), `${e.name}: připraveno offline`);
/** Víc balíčků za sebou; co se stáhlo, zůstane i po přerušení. */
export const downloadMany = (es: CatalogEntry[], name: string) => run('cesko', name, async (p) => {
  const total = es.reduce((s, e) => s + e.size, 0); let done = 0, last: PackInfo[] = [];
  for (const [i, e] of es.entries()) {
    last = await call('download', { url: e.url, id: e.id, size: e.size }, (_, f) => p(es.length > 1 ? `Stahuji ${i + 1}/${es.length}` : 'Stahuji', (done + (f ?? 0) * e.size) / total));
    done += e.size; if (i % 5 === 4) await apply(last);
  }
  return last;
}, `${name}: připraveno offline`);
export const removeCells = async () => { try { for (const p of packs.value.filter((q) => isCell(q.header.id))) await call('remove', { id: p.header.id }); await apply(await call('list', undefined)); } catch (e) { say((e as Error).message); } };
export const buildArea = (name: string, bbox: BBox) => run('area', name, (p) => call('buildArea', { name, bbox }, p), `${name}: připraveno offline`);
export const importPackFile = (f: File) => run('file', f.name, (p) => call('importFile', { file: f, name: f.name }, p), `${f.name}: nahráno`);
export const removePack = async (id: string) => { try { await apply(await call('remove', { id })); } catch (e) { say((e as Error).message); } };
