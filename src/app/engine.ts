import type { Api } from '../worker/engine';

export type ProgressFn = (label: string, fraction: number | null) => void;
const pending = new Map<number, { ok: (v: unknown) => void; fail: (e: Error) => void; progress?: ProgressFn }>();
let next = 1;

/** Routování a balíčky mají oddělené workery, aby stahování oblasti neblokovalo navigaci. */
function spawn() {
  const w = new Worker(new URL('../worker/engine.ts', import.meta.url), { type: 'module' });
  w.onmessage = (e) => {
    const { id, ok, error, progress } = e.data as { id: number; ok?: unknown; error?: string; progress?: { label: string; fraction: number | null } };
    const p = pending.get(id);
    if (!p) return;
    if (progress) { p.progress?.(progress.label, progress.fraction); return; }
    pending.delete(id);
    if (error !== undefined) p.fail(new Error(error)); else p.ok(ok);
  };
  w.onerror = (e) => { console.error('worker', e.message); };
  return w;
}
const main = spawn(), store = spawn();
const STORE = new Set(['download', 'importFile', 'buildArea', 'remove']);

export async function call<K extends keyof Api>(method: K, arg: Parameters<Api[K]>[0], progress?: ProgressFn): Promise<Awaited<ReturnType<Api[K]>>> {
  const r = await send(STORE.has(method) ? store : main, method, arg, progress);
  // Hlavní worker se o změně balíčků dozví novým výpisem; jeho odpověď se vrací volajícímu.
  return (STORE.has(method) ? send(main, 'list', undefined) : r) as never;
}
function send(w: Worker, method: string, arg: unknown, progress?: ProgressFn): Promise<unknown> {
  return new Promise((ok, fail) => { const id = next++; pending.set(id, { ok, fail, progress }); w.postMessage({ id, method, arg }); });
}
