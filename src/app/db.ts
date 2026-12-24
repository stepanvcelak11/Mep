/** Malá obálka nad IndexedDB pro uživatelská data (body, trasy, rozdělaný záznam). */
type Store = 'items' | 'points' | 'rec';
let open: Promise<IDBDatabase> | null = null;
const db = () => (open ??= new Promise((ok, no) => {
  const r = indexedDB.open('mep', 1);
  r.onupgradeneeded = () => { for (const s of ['items', 'points', 'rec']) r.result.createObjectStore(s, { keyPath: 'id' }); };
  r.onsuccess = () => ok(r.result); r.onerror = () => no(r.error);
}));
async function tx<T>(s: Store, mode: IDBTransactionMode, f: (o: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  const t = (await db()).transaction(s, mode), r = f(t.objectStore(s));
  return new Promise((ok, no) => { t.oncomplete = () => ok(r.result); t.onerror = t.onabort = () => no(t.error); });
}
export const dbAll = <T>(s: Store) => tx(s, 'readonly', (o) => o.getAll() as IDBRequest<T[]>);
export const dbPut = (s: Store, v: { id: string }) => tx(s, 'readwrite', (o) => o.put(v));
export const dbDel = (s: Store, id: string) => tx(s, 'readwrite', (o) => o.delete(id));
export const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
