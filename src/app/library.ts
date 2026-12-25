import type { FeatureCollection, Position } from 'geojson';
import { climb, cumulative } from '../core/geo';
import { fillGaps } from '../core/gaps';
import { segmentStarts, splitAt, trackDistance } from '../core/stats';
import { parseTracks, writeGpx } from '../core/gpx';
import type { Plan } from '../core/plan';
import { routeFromCoords } from '../core/plan';
import { dbAll, dbDel, dbPut, uid } from './db';
import { call } from './engine';
import { importPackFile } from './packs';
import { type Item, itemId, items, mode, nav, panel, type Place, points, type SavedPoint, say, settings } from './state';

const COLORS = ['#7a3fb8', '#0b7a75', '#b83f7a', '#4a5fc1', '#8a5a00'];

export async function loadLibrary() {
  items.value = (await dbAll<Item>('items')).sort((a, b) => b.created - a.created);
  points.value = await dbAll<SavedPoint>('points');
}
export async function addItem(i: Omit<Item, 'id' | 'visible' | 'color' | 'created'> & { created?: number; visible?: boolean }) {
  const item: Item = { created: Date.now(), visible: false, ...i, id: uid(), color: COLORS[items.value.length % COLORS.length] };
  await dbPut('items', item); items.value = [item, ...items.value];
  return item;
}
export async function patchItem(id: string, p: Partial<Item>) {
  items.value = items.value.map((i) => (i.id === id ? { ...i, ...p } : i));
  await dbPut('items', items.value.find((i) => i.id === id)!);
}
/** Doplní místa, kde telefon neposílal polohu. Původní záznam zůstane uložený. */
export async function repairTrack(i: Item) {
  const r = await fillGaps(i.coords, i.times!, i.mode, async (a, b) => (await call('route', { points: [[a[0], a[1]], [b[0], b[1]]], mode: i.mode, options: settings.value.options, alternatives: 0 }).catch(() => []))[0]?.route ?? null);
  if (!r.filled) { say('Podle stažené mapy se výpadek doplnit nedá.'); return; }
  await patchItem(i.id, { coords: r.coords, times: r.times, length: r.length, up: r.up ?? i.up, orig: i.orig ?? { coords: i.coords, times: i.times, length: i.length, up: i.up } });
  say(r.left ? `Doplněno ${r.filled} z ${r.filled + r.left}, zbytek mapa nezná` : 'Doplněno podle mapy');
}
export const unrepairTrack = (i: Item) => patchItem(i.id, { ...i.orig, orig: undefined });
export async function removeItem(id: string) { await dbDel('items', id); items.value = items.value.filter((i) => i.id !== id); }
export async function savePoint(p: Omit<SavedPoint, 'id'>) { const s = { ...p, id: uid() }; await dbPut('points', s); points.value = [...points.value, s]; return s; }
/** Domov a práce jsou vždy jen jedny; nové místo nahradí staré. */
export async function setRole(role: 'home' | 'work', at: { lon: number; lat: number }) {
  for (const p of points.value.filter((x) => x.role === role)) await removePoint(p.id);
  return savePoint({ name: role === 'home' ? 'Domov' : 'Práce', lon: at.lon, lat: at.lat, role });
}
export async function removePoint(id: string) { await dbDel('points', id); points.value = points.value.filter((p) => p.id !== id); }

/** `via` = body z plánovače, aby šla trasa později upravit; „Moje poloha“ se uloží jako pevné místo. */
export function savePlan(p: Plan, name: string, via?: Place[], plannedAt?: number) {
  return addItem({ kind: 'route', name, via, plannedAt, mode: p.route.mode, coords: [p.route.coords], length: p.route.length, up: Math.round(p.route.up), duration: p.route.duration });
}

/** Uložená trasa → plán k navigaci; chybějící výšky se doplní z offline modelu. */
export async function itemToPlan(i: Item, reverse = false): Promise<Plan> {
  let c = i.coords.flat();
  if (reverse) c = c.slice().reverse();
  let ele = c.map((p) => p[2]);
  if (ele.some((e) => e === null)) ele = await call('elevations', { coords: c.map((p) => [p[0], p[1]]) });
  const ok = ele.every((e) => e !== null), o = settings.value.options;
  const kmh = { car: 60, bike: o.bikeSpeed, run: 60 / o.runPace, foot: o.walkSpeed }[i.mode];
  return { route: routeFromCoords(c.map((p, k) => [p[0], p[1], ele[k] ?? 0]), i.mode, kmh, ok) };
}

export async function share(name: string, data: string, type: string) {
  const file = new File([data], name, { type });
  if (matchMedia('(pointer: coarse)').matches && navigator.canShare?.({ files: [file] })) {
    try { await navigator.share({ files: [file] }); return; } catch (e) { if ((e as Error).name === 'AbortError') return; }
  }
  const a = document.createElement('a'); a.href = URL.createObjectURL(file); a.download = name; a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 20000);
}
const fileName = (s: string) => s.replace(/[\\/:*?"<>|]+/g, ' ').trim().slice(0, 60) || 'trasa';
export const exportItem = (i: Item) => (i.geojson
  ? share(`${fileName(i.name)}.geojson`, JSON.stringify(i.geojson), 'application/geo+json')
  : share(`${fileName(i.name)}.gpx`, writeGpx({ name: i.name, coords: i.coords.flat(), times: i.times, starts: segmentStarts(i.coords) }), 'application/gpx+xml'));
export const exportPlan = (p: Plan, name: string) => share(`${fileName(name)}.gpx`, writeGpx({ name, coords: p.route.hasElevation ? p.route.coords : p.route.coords.map((c) => [c[0], c[1], null]) }), 'application/gpx+xml');

export function backup() {
  return share(`mep-zaloha-${new Date().toISOString().slice(0, 10)}.json`, JSON.stringify({ mep: 1, items: items.value, points: points.value }), 'application/json');
}

/** KMZ = zabalené KML. */
async function unzipKml(f: File): Promise<string> {
  const { unzipSync, strFromU8 } = await import('fflate');
  let files: Record<string, Uint8Array>;
  try { files = unzipSync(new Uint8Array(await f.arrayBuffer()), { filter: (x) => /\.kml$/i.test(x.name) }); } catch { throw new Error('Soubor je poškozený'); }
  const all = Object.values(files);
  if (!all.length) throw new Error('V souboru není žádná trasa');
  return strFromU8(all[0]);
}

/** Jeden vstup pro všechno: GPX, GeoJSON, zálohu, balíček .mep i GTFS zip. */
export async function importFiles(files: Iterable<File>) {
  const added: Item[] = [];
  for (const f of files) try {
    const head = new Uint8Array(await f.slice(0, 4).arrayBuffer()), sig = String.fromCharCode(...head);
    if (sig === 'MEP1' || (sig.startsWith('PK') && !/\.kmz$/i.test(f.name))) { await importPackFile(f); continue; }
    const text = /\.kmz$/i.test(f.name) ? await unzipKml(f) : await f.text(), name = f.name.replace(/\.[^.]+$/, '');
    if (text.trimStart().startsWith('<')) {
      const g = parseTracks(text);
      for (const t of g.tracks) {
        const el = t.coords.map((c) => c[2]).filter((e) => e !== null), cum = trackDistance(t.coords, t.starts);
        const times = t.times.every((x) => x !== null) ? (t.times as number[]) : undefined;
        added.push(await addItem({ kind: t.kind === 'trk' && times ? 'track' : 'route', name: t.name || name, mode: t.mode ?? mode.value, coords: splitAt(t.coords, t.starts), times, length: cum[cum.length - 1], up: Math.round(climb(el).up), duration: times && (times[times.length - 1] - times[0]) / 1000, visible: true }));
      }
      for (const p of g.points) await savePoint(p);
      say(`Importováno: ${[g.tracks.length && `${g.tracks.length}× trasa`, g.points.length && `${g.points.length}× bod`].filter(Boolean).join(', ')}`);
    } else {
      const j = JSON.parse(text) as { mep?: number; items?: Item[]; points?: SavedPoint[]; type?: string };
      if (j.mep === 1) {
        for (const i of j.items ?? []) await dbPut('items', i);
        for (const p of j.points ?? []) await dbPut('points', p);
        await loadLibrary(); say('Záloha obnovena');
      } else if (j.type === 'FeatureCollection' || j.type === 'Feature') {
        const fc = (j.type === 'Feature' ? { type: 'FeatureCollection', features: [j] } : j) as FeatureCollection;
        const lines: Position[][] = fc.features.flatMap((x) => (x.geometry?.type === 'LineString' ? [x.geometry.coordinates] : x.geometry?.type === 'MultiLineString' ? x.geometry.coordinates : []));
        added.push(await addItem({ kind: 'overlay', name, mode: mode.value, coords: lines.map((l) => l.map((p) => [p[0], p[1], p[2] ?? null])), length: lines.reduce((s, l) => s + (cumulative(l).at(-1) ?? 0), 0), up: 0, geojson: fc, visible: true }));
        say(`Vrstva „${name}“ přidána`);
      } else throw new Error('Neznámý formát');
    }
  } catch (e) { say(`${f.name}: ${e instanceof SyntaxError ? 'Neznámý formát souboru' : (e as Error).message}`); }
  // Jednu trasu rovnou ukázat, u víc souborů by se přepínaly pod rukama.
  if (added.length === 1 && added[0].length > 0 && !nav.value) { itemId.value = added[0].id; panel.value = 'item'; }
}
