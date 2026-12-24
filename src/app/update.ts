import { signal } from '@preact/signals';

/** Nastaví se, když je stažená nová verze a stačí ji aktivovat. */
export const updateReady = signal<(() => void) | null>(null);

export async function registerSw() {
  if (!('serviceWorker' in navigator) || import.meta.env.DEV) return;
  const had = !!navigator.serviceWorker.controller;
  const r = await navigator.serviceWorker.register('sw.js');
  const offer = (w: ServiceWorker | null) => { if (w && had) updateReady.value = () => w.postMessage('activate'); };
  offer(r.waiting);
  r.addEventListener('updatefound', () => { const w = r.installing; w?.addEventListener('statechange', () => { if (w.state === 'installed') offer(w); }); });
  navigator.serviceWorker.addEventListener('controllerchange', () => { if (had) location.reload(); });
}
