/* Service worker: aplikace se uloží celá při instalaci a pak běží jen z telefonu.
   Mapové balíčky sem nepatří, ty spravuje aplikace v OPFS. */
const CACHE = 'mep-__VERSION__';
const FILES = [/*__FILES__*/];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(FILES.map((f) => new Request(f, { cache: 'reload' })))));
});
self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys().then((ks) => Promise.all(ks.filter((k) => k.startsWith('mep-') && k !== CACHE).map((k) => caches.delete(k)))).then(() => self.clients.claim()));
});
// Novou verzi zapíná až uživatel, aby se aplikace nepřenačetla uprostřed navigace.
self.addEventListener('message', (e) => { if (e.data === 'activate') self.skipWaiting(); });

self.addEventListener('fetch', (e) => {
  const u = new URL(e.request.url), scope = new URL(self.registration.scope);
  if (e.request.method !== 'GET' || u.origin !== scope.origin || !u.pathname.startsWith(scope.pathname) || u.pathname.startsWith(`${scope.pathname}packs/`)) return;
  e.respondWith((async () => {
    const c = await caches.open(CACHE);
    const hit = await c.match(e.request.mode === 'navigate' ? './' : e.request, { ignoreSearch: true, ignoreVary: true });
    return hit ?? fetch(e.request);
  })());
});
