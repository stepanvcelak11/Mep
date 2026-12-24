import type { BBox } from '../core/geo';
import { call, type ProgressFn } from './engine';
import { catalog, type CatalogEntry, job, packs, packsLoaded, say } from './state';
import { setTilePacks } from '../map/protocol';
import type { PackInfo } from '../worker/engine';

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
export const buildArea = (name: string, bbox: BBox) => run('area', name, (p) => call('buildArea', { name, bbox }, p), `${name}: připraveno offline`);
export const importPackFile = (f: File) => run('file', f.name, (p) => call('importFile', { file: f, name: f.name }, p), `${f.name}: nahráno`);
export const removePack = async (id: string) => { try { await apply(await call('remove', { id })); } catch (e) { say((e as Error).message); } };
