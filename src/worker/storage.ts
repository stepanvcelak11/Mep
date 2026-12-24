import { Pack } from '../core/container';

/**
 * Balíčky v OPFS. Zapisuje se přes SyncAccessHandle, protože to jako jediné umí i starší iOS Safari.
 * Jméno `id~čas.mep` je unikátní, takže aktualizace nikdy nepřepisuje soubor, ze kterého se zrovna čte.
 */
type SyncHandle = { write(b: Uint8Array, o: { at: number }): number; flush(): void; close(): void; truncate(n: number): void };
type FileHandle = FileSystemFileHandle & { createSyncAccessHandle(): Promise<SyncHandle> };

const memory = new Map<string, Blob>(); // nouzově (anonymní okno) jen do zavření aplikace

async function dir(): Promise<FileSystemDirectoryHandle | null> {
  try { return await (await navigator.storage.getDirectory()).getDirectoryHandle('packs', { create: true }); } catch { return null; }
}

export async function listPacks(): Promise<Pack[]> {
  const d = await dir(), newest = new Map<string, { pack: Pack; name: string; at: number }>();
  const names: string[] = [];
  if (d) for await (const n of (d as unknown as { keys(): AsyncIterable<string> }).keys()) names.push(n);
  for (const name of names) {
    const at = +(name.match(/~(\d+)\.mep$/)?.[1] ?? 0);
    try {
      const pack = await Pack.open(await (await d!.getFileHandle(name)).getFile());
      const old = newest.get(pack.header.id);
      if (old && old.at >= at) { await d!.removeEntry(name).catch(() => {}); continue; }
      if (old) await d!.removeEntry(old.name).catch(() => {});
      newest.set(pack.header.id, { pack, name, at });
    } catch {
      // Nedotažené stahování uklidit, ale ne to, které možná právě běží.
      if (Date.now() - at > 6 * 3600e3) await d!.removeEntry(name).catch(() => {});
    }
  }
  const mem = await Promise.all([...memory.values()].map((b) => Pack.open(b)));
  return [...[...newest.values()].map((v) => v.pack), ...mem];
}

export async function savePack(id: string, source: Blob | ReadableStream<Uint8Array>, onBytes?: (n: number) => void): Promise<Pack> {
  const stream = (source instanceof Blob ? source.stream() : source) as ReadableStream<Uint8Array>;
  const d = await dir(), reader = stream.getReader();
  let h: SyncHandle | null = null, name = '', fh: FileHandle | null = null;
  if (d) {
    name = `${id}~${Date.now()}.mep`;
    fh = (await d.getFileHandle(name, { create: true })) as FileHandle;
    try { h = await fh.createSyncAccessHandle(); } catch { await d.removeEntry(name).catch(() => {}); }
  }
  const parts: BlobPart[] = [];
  let at = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      if (h) { if (h.write(value, { at }) !== value.length) throw new DOMException('', 'QuotaExceededError'); } else parts.push(value.slice());
      at += value.length; onBytes?.(at);
    }
    h?.flush(); h?.close();
    const pack = await Pack.open(h ? await fh!.getFile() : new Blob(parts));
    if (pack.header.id !== id) throw new Error('Balíček má jiné ID, než se čekalo');
    if (!h) memory.set(id, new Blob(parts));
    return pack;
  } catch (e) {
    try { h?.close(); } catch { /* už zavřeno */ }
    void reader.cancel().catch(() => {});
    if (d && name) await d.removeEntry(name).catch(() => {});
    if (e instanceof DOMException && e.name === 'QuotaExceededError') throw new Error('V telefonu není dost místa.');
    throw e;
  }
}

export async function removePack(id: string) {
  memory.delete(id);
  const d = await dir();
  if (!d) return;
  const names: string[] = [];
  for await (const n of (d as unknown as { keys(): AsyncIterable<string> }).keys()) if (n.startsWith(`${id}~`)) names.push(n);
  for (const n of names) await d.removeEntry(n);
}
