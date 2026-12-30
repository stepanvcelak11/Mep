import { computed, effect, signal, untracked } from '@preact/signals';
import type { Feature, FeatureCollection } from 'geojson';
import { type GeoJSONSource, type LayerSpecification, Map as GlMap, Marker, setWorkerUrl } from 'maplibre-gl';
import workerUrl from 'maplibre-gl/dist/maplibre-gl-worker.mjs?url';
import { type BBox, bboxAround, boundsOf, destination } from '../core/geo';
import { readable } from '../core/color';
import { compass } from '../app/gps';
import { cuts } from '../app/recorder';
import { KIND_LABEL } from '../core/search';
import { splitAt } from '../core/stats';
import { reload, webMap } from '../app/packs';
import { accent, dim, follow, gps, itemId, items, job, layers, mode, nav, packs, panel, picked, plan, planIndex, plans, points, puckColor, rec, settings, stops, theme, view } from '../app/state';
import { setStop } from '../app/planner';
import { addIcons, GLYPH } from './icons';
import { puckSvg } from './puck';
import { registerProtocols } from './protocol';
import { buildStyle, LEVELS } from './style';

let map: GlMap;
/** Místo na výškovém profilu pod prstem. */
export const scrub = signal<[number, number] | null>(null);
/** Náhled čtverce, který se má stáhnout (polovina strany v m). */
export const areaHalf = signal<number | null>(null);
export const areaBox = computed<BBox | null>(() => (areaHalf.value && map ? bboxAround(...(view.value, visibleCenter()), areaHalf.value) : null));
const PAD = () => (innerWidth >= 800 ? { left: 440, right: 80, top: 60, bottom: 60 } : { left: 44, right: 64, top: 70, bottom: Math.round(innerHeight * 0.62) });
/** Střed té části mapy, kterou nezakrývá panel. */
export function visibleCenter(): [number, number] {
  const p = PAD(), c = map.unproject([(p.left + innerWidth - p.right) / 2, (p.top + innerHeight - p.bottom) / 2]);
  return [c.lng, c.lat];
}

setWorkerUrl(new URL(workerUrl, document.baseURI).href);
registerProtocols();
export const getMap = () => map;

const fc = (features: Feature[]): FeatureCollection => ({ type: 'FeatureCollection', features });
const line = (coordinates: number[][], properties = {}): Feature => ({ type: 'Feature', properties, geometry: { type: 'LineString', coordinates } });
const data: Record<string, FeatureCollection> = { route: fc([]), items: fc([]), rec: fc([]), acc: fc([]), area: fc([]) };
function push(id: string, d: FeatureCollection) { data[id] = d; (map?.getSource(id) as GeoJSONSource | undefined)?.setData(d); }

function overlays(color: string, me: string, dark: boolean, wide: number): LayerSpecification[] {
  const round = { 'line-cap': 'round', 'line-join': 'round' } as const, edge = dark ? '#0b0e10' : '#ffffff';
  const w = (k: number) => ['interpolate', ['linear'], ['zoom'], 8, 3.5 * k * wide, 14, 6 * k * wide, 18, 10 * k * wide] as never;
  const kind = (k: string) => ['==', ['get', 'k'], k] as never;
  return [
    { id: 'area-fill', type: 'fill', source: 'area', paint: { 'fill-color': color, 'fill-opacity': 0.08 } },
    { id: 'area-line', type: 'line', source: 'area', paint: { 'line-color': color, 'line-width': 2, 'line-dasharray': [3, 2] } },
    { id: 'items-fill', type: 'fill', source: 'items', filter: ['==', ['geometry-type'], 'Polygon'], paint: { 'fill-color': ['get', 'color'], 'fill-opacity': 0.15 } },
    { id: 'items-line', type: 'line', source: 'items', filter: ['!=', ['geometry-type'], 'Point'], layout: round, paint: { 'line-color': ['get', 'color'], 'line-width': 3.5, 'line-opacity': 0.85 } },
    { id: 'alt', type: 'line', source: 'route', filter: kind('alt'), layout: round, paint: { 'line-color': dark ? '#7b858c' : '#7d868c', 'line-width': w(0.9), 'line-opacity': 0.75 } },
    { id: 'route-case', type: 'line', source: 'route', filter: ['in', ['get', 'k'], ['literal', ['main', 'ride']]], layout: round, paint: { 'line-color': edge, 'line-width': w(1.7) } },
    { id: 'route', type: 'line', source: 'route', filter: kind('main'), layout: round, paint: { 'line-color': color, 'line-width': w(1) } },
    { id: 'ride', type: 'line', source: 'route', filter: kind('ride'), layout: round, paint: { 'line-color': dark ? '#4f9be0' : '#0f5fa6', 'line-width': w(1.1) } },
    { id: 'done', type: 'line', source: 'route', filter: kind('done'), layout: round, paint: { 'line-color': dark ? '#5a646b' : '#9aa3a8', 'line-width': w(1) } },
    { id: 'rec', type: 'line', source: 'rec', layout: round, paint: { 'line-color': dark ? '#d58be0' : '#8b2f9b', 'line-width': 4 } },
    { id: 'items-point', type: 'circle', source: 'items', filter: ['==', ['geometry-type'], 'Point'], paint: { 'circle-radius': 6, 'circle-color': ['get', 'color'], 'circle-stroke-width': 2, 'circle-stroke-color': '#fff' } },
    { id: 'items-label', type: 'symbol', source: 'items', filter: ['all', ['==', ['geometry-type'], 'Point'], ['has', 'name']], layout: { 'text-field': ['get', 'name'], 'text-font': ['Medium'], 'text-size': 12, 'text-offset': [0, 0.8], 'text-anchor': 'top' }, paint: { 'text-color': dark ? '#eee' : '#111', 'text-halo-color': edge, 'text-halo-width': 1.5 } },
    { id: 'acc', type: 'fill', source: 'acc', paint: { 'fill-color': me, 'fill-opacity': 0.12 } },
  ];
}

export function createMap(el: HTMLElement, onTap: (lon: number, lat: number, name: string, hold: boolean) => void) {
  const saved = JSON.parse(localStorage.getItem('mep-view') ?? 'null') as { center: [number, number]; zoom: number } | null;
  const levels = computed(() => LEVELS.map((l) => l.id).filter((id) => webMap.value || packs.value.some((p) => p.header.kind === 'map' && (p.header.detail ?? 'full') === id)));
  const version = computed(() => packs.value.map((p) => p.header.created).join().replace(/\D/g, '').slice(-24) + `-${reload.value}`);
  const compose = () => {
    const s = buildStyle({ theme: theme.value, mode: mode.value, layers: layers.value, levels: levels.value, version: version.value, accent: settings.value.look.ways ? accent.value : undefined, custom: settings.value.look.accent !== 'mode', look: settings.value.mapLook });
    for (const [id, d] of Object.entries(data)) s.sources[id] = { type: 'geojson', data: d };
    s.layers.push(...overlays(readable(accent.value, theme.value === 'night' ? '#14191b' : '#f3f4ee', 2.2), puckColor.value, theme.value === 'night', theme.value === 'sun' ? 1.3 : 1));
    return s;
  };
  map = new GlMap({
    container: el, style: untracked(compose), center: saved?.center ?? [15.3, 49.8], zoom: saved?.zoom ?? 5.5,
    minZoom: 1.5, maxZoom: 18.5, attributionControl: { compact: true }, pixelRatio: Math.min(devicePixelRatio, 2.5), // víc už oko nepozná, baterie ano
    fadeDuration: 100, rollEnabled: false,
  });
  map.touchPitch.disable();
  if (import.meta.env.DEV || new URLSearchParams(location.search).has('test')) (window as unknown as { map: GlMap }).map = map;

  map.on('style.load', () => addIcons(map, theme.peek() === 'sun'));
  let first = true;
  effect(() => { const s = compose(); if (first) { first = false; return; } map.setStyle(s, { diff: true }); addIcons(map, theme.peek() === 'sun'); });

  const report = () => { const c = map.getCenter(); view.value = { center: [c.lng, c.lat], zoom: map.getZoom(), bearing: map.getBearing() }; };
  report();
  map.on('move', () => { if (areaHalf.peek()) report(); });
  map.on('moveend', () => { report(); localStorage.setItem('mep-view', JSON.stringify(view.peek())); });
  map.on('dragstart', () => { follow.value = 'free'; });
  map.on('rotate', () => { view.value = { ...view.peek(), bearing: map.getBearing() }; });

  // Klepnutí a podržení. Podržení je vlastní, protože iOS žádnou událost neposílá.
  // Mapa světa se do stran opakuje; souřadnice musí zůstat v rozsahu.
  const tapped = (at: { wrap(): { lng: number; lat: number } }, name: string, held: boolean) => { const { lng, lat } = at.wrap(); onTap(lng, lat, name, held); };
  let hold = 0, held = false, tap = 0, tapAt: { x: number; y: number } | null = null;
  // Klepnutí chvilku počká, jestli z něj nebude dvojité, kterým se mapa přibližuje.
  const untap = () => { clearTimeout(tap); tapAt = null; };
  const cancel = () => { clearTimeout(hold); };
  const nameAt = (p: { x: number; y: number }) => {
    const r = map.queryRenderedFeatures([[p.x - 14, p.y - 14], [p.x + 14, p.y + 14]], { layers: map.getStyle().layers.filter((l) => /-(poi|poi-top|place|place-small)$|^items-point$/.test(l.id)).map((l) => l.id) });
    const f = r.find((q) => q.geometry.type === 'Point');
    if (!f) return null;
    const [lon, lat] = (f.geometry as GeoJSON.Point).coordinates;
    return { lon, lat, name: String(f.properties.n ?? f.properties.name ?? ''), kind: String(f.properties.k ?? '') };
  };
  map.on('touchstart', (e) => { cancel(); held = false; if (e.points.length === 1) hold = window.setTimeout(() => { held = true; navigator.vibrate?.(20); tapped(e.lngLat, '', true); }, 500); });
  for (const ev of ['dragstart', 'zoomstart', 'dblclick'] as const) map.on(ev, untap);
  for (const ev of ['touchend', 'touchmove', 'touchcancel', 'dragstart', 'zoomstart'] as const) map.on(ev, cancel);
  map.on('contextmenu', (e) => { if (!held) { held = true; tapped(e.lngLat, '', true); setTimeout(() => { held = false; }, 400); } });
  map.on('click', (e) => {
    if (held) { held = false; return; }
    const alt = map.getLayer('alt') ? map.queryRenderedFeatures([[e.point.x - 10, e.point.y - 10], [e.point.x + 10, e.point.y + 10]], { layers: ['alt'] })[0] : undefined;
    if (alt && !nav.value) { planIndex.value = alt.properties.i as number; return; }
    const f = nameAt(e.point);
    if (f) onTap(f.lon, f.lat, f.name || KIND_LABEL[f.kind] || 'Bod na mapě', false); else {
      const again = tapAt && Math.hypot(tapAt.x - e.point.x, tapAt.y - e.point.y) < 40;
      untap();
      if (again) return;
      tapAt = e.point; tap = window.setTimeout(() => { tapAt = null; tapped(e.lngLat, '', false); }, 280);
    }
  });

  bindData();
  bindMarkers();
  // Úsporný režim: černá obrazovka, mapa se vůbec nevykresluje.
  effect(() => { el.style.display = dim.value ? 'none' : ''; if (!dim.value) requestAnimationFrame(() => map.resize()); });
  return map;
}

/** Posune mapu, jen když bod zakrývá otevřený panel. */
export function reveal(lon: number, lat: number) {
  const s = document.querySelector('.sheet')?.getBoundingClientRect(), p = map.project([lon, lat]);
  if (!s || p.x > s.right || p.y < s.top - 24) return;
  follow.value = 'free';
  if (innerWidth >= 800) map.panBy([p.x - s.right - 60, 0], { duration: 300 }); else map.panBy([0, p.y - s.top + 70], { duration: 300 });
}

export function fit(coords: number[][], animate = true) {
  if (!coords.length) return;
  const b = boundsOf(coords);
  map.fitBounds([[b[0], b[1]], [b[2], b[3]]], { padding: PAD(), maxZoom: 16, bearing: 0, pitch: 0, duration: animate ? 600 : 0 });
}

function bindData() {
  let drawn: object | null = null, drawnAt = 0;
  effect(() => {
    const n = nav.value;
    if (!n) drawn = null;
    if (n) {
      // Zhasnutá mapa ani pár metrů postupu za překreslení nestojí.
      if (dim.value || (drawn === n.plan && Math.abs(n.along - drawnAt) < 3)) return;
      drawn = n.plan; drawnAt = n.along;
      const { route: r, rides } = n.plan, out: Feature[] = [], split = (a: number, b: number) => r.coords.filter((_, i) => r.dist[i] >= a - 0.01 && r.dist[i] <= b + 0.01);
      const here = pointAt(r.coords, r.dist, n.along);
      out.push(line([...split(0, n.along), here], { k: 'done' }), line([here, ...split(n.along, Infinity)], { k: 'main' }));
      for (const [a, b] of rides ?? []) if (b > n.along) out.push(line(split(Math.max(a, n.along), b), { k: 'ride' }));
      push('route', fc(out.filter((f) => (f.geometry as GeoJSON.LineString).coordinates.length > 1)));
      return;
    }
    if (!['plan', 'loop', 'draw'].includes(panel.value)) { push('route', fc([])); return; }
    const out = plans.value.flatMap((p, i) => (i === planIndex.value ? [] : [line(p.route.coords, { k: 'alt', i })]));
    const p = plan.value;
    if (p) {
      out.push(line(p.route.coords, { k: 'main' }));
      for (const [a, b] of p.rides ?? []) out.push(line(p.route.coords.filter((_, i) => p.route.dist[i] >= a - 0.01 && p.route.dist[i] <= b + 0.01), { k: 'ride' }));
    }
    push('route', fc(out));
  });
  effect(() => { const ps = plans.value; if (ps.length && !nav.peek() && panel.peek() !== 'draw') fit(ps.flatMap((p) => p.route.coords)); });
  effect(() => {
    push('items', fc([
      ...items.value.filter((i) => i.visible || (panel.value === 'item' && itemId.value === i.id)).flatMap((i) => (i.geojson ? i.geojson.features.map((f) => ({ ...f, properties: { ...f.properties, color: i.color } })) : i.coords.filter((c) => c.length > 1).map((c) => line(c.map((p) => [p[0], p[1]]), { color: i.color })))),
      ...points.value.map((p): Feature => ({ type: 'Feature', properties: { name: p.name, color: '#8b2f9b' }, geometry: { type: 'Point', coordinates: [p.lon, p.lat] } })),
    ]));
  });
  effect(() => { const r = rec.value; push('rec', fc(r ? splitAt(r.points.map((p) => [p.c[0], p.c[1]]), cuts(r)).filter((s) => s.length > 1).map((s) => line(s)) : [])); });
  effect(() => {
    const b = panel.value === 'maps' && !job.value ? areaBox.value : null;
    push('area', fc(b ? [{ type: 'Feature', properties: {}, geometry: { type: 'Polygon', coordinates: [[[b[0], b[1]], [b[2], b[1]], [b[2], b[3]], [b[0], b[3]], [b[0], b[1]]]] } }] : []));
  });
}

function pointAt(c: [number, number, number][], dist: number[], at: number): number[] {
  let i = 1; while (i < dist.length - 1 && dist[i] < at) i++;
  const s = dist[i] - dist[i - 1], t = s ? Math.max(0, Math.min(1, (at - dist[i - 1]) / s)) : 0;
  return [c[i - 1][0] + (c[i][0] - c[i - 1][0]) * t, c[i - 1][1] + (c[i][1] - c[i - 1][1]) * t];
}

function el(cls: string, html = '') { const d = document.createElement('div'); d.className = cls; d.innerHTML = html; return d; }

function bindMarkers() {
  const puckEl = el('puck'), puck = new Marker({ element: puckEl, rotationAlignment: 'map', pitchAlignment: 'map' });
  let shown = false, faded = 0, turn = 0;
  const hasDir = computed(() => gps.value?.heading != null || compass.value !== null || panel.value === 'look');
  // Tvar se mění jen s nastavením, poloha a směr každou vteřinu.
  effect(() => {
    const p = settings.value.puck;
    puckEl.innerHTML = (p.pulse ? '<i></i>' : '') + puckSvg(p, puckColor.value, hasDir.value);
    puckEl.style.setProperty('--s', String(p.size)); puckEl.style.setProperty('--c', puckColor.value);
  });
  const upright = () => puckEl.style.setProperty('--up', `${map.getBearing() - turn}deg`);
  map.on('rotate', upright);
  /** Při navigaci patří značka na trasu, pokud je GPS jen pár metrů vedle. */
  const place = (): { lon: number; lat: number; heading: number | null } | null => {
    const f = gps.value, n = nav.value;
    if (!f) return null;
    if (settings.value.precise && n && !n.offRoute && !n.arrived && n.along > 0 && n.off < Math.max(12, Math.min(25, f.acc))) {
      const { coords, dist } = n.plan.route, [lon, lat] = pointAt(coords, dist, n.along);
      return { lon, lat, heading: f.heading };
    }
    return f;
  };
  effect(() => {
    const f = place();
    if (!f) return;
    // Kompas točí značkou plynule i mezi fixy, za jízdy platí směr pohybu.
    const live = mode.value !== 'car' && (gps.value!.speed ?? 0) < 2.2 ? compass.value : null;
    turn = live ?? f.heading ?? 0;
    puck.setLngLat([f.lon, f.lat]).setRotation(turn); upright();
    if (!shown) { puck.addTo(map); shown = true; }
  });
  effect(() => {
    const f = gps.value;
    if (!f) return;
    // Bez nového fixu poloha stárne; zešedne, ať se nevydává za živou.
    clearTimeout(faded); puckEl.classList.remove('old'); faded = window.setTimeout(() => puckEl.classList.add('old'), 20000);
    if (dim.value || (f.acc <= 15 && !data.acc.features.length)) return;
    push('acc', fc(f.acc > 15 ? [{ type: 'Feature', properties: {}, geometry: { type: 'Polygon', coordinates: [Array.from({ length: 41 }, (_, i) => destination(f.lon, f.lat, i * 9, f.acc))] } }] : []));
  });
  let last = '';
  effect(() => {
    const f = place(), g = gps.value, how = follow.value;
    if (!f || !g || how === 'free' || dim.value) { last = ''; return; }
    const n = nav.peek(), up = how === 'heading';
    // Když se poloha pohnula o míň než asi metr a směr o pár stupňů, mapu nepřekreslovat. Při stání to šetří baterii.
    const now = `${how}${!!n}${f.lon.toFixed(5)},${f.lat.toFixed(5)},${up && f.heading !== null ? Math.round(f.heading / 3) : ''},${(g.speed ?? 0) > 22}`;
    if (now === last) return;
    last = now;
    map.easeTo({
      center: [f.lon, f.lat], bearing: up && f.heading !== null ? f.heading : up ? map.getBearing() : 0, duration: 900, easing: (t) => t,
      zoom: n ? (n.plan.route.mode === 'car' ? ((g.speed ?? 0) > 22 ? 14.5 : 16) : 16.8) : Math.max(map.getZoom(), 14.5), pitch: n && n.plan.route.mode === 'car' ? 45 : 0,
      padding: up ? { top: innerHeight * 0.35, bottom: 0, left: 0, right: 0 } : { top: 0, bottom: 0, left: 0, right: 0 },
    });
  });

  let marks: Marker[] = [];
  effect(() => {
    marks.forEach((m) => m.remove()); marks = [];
    if ((panel.value !== 'plan' && panel.value !== 'draw') || nav.value) return;
    stops.value.forEach((s, i, all) => {
      if (!s || s.me) return;
      const e = el(`pin ${i === 0 ? 'start' : i === all.length - 1 ? 'end' : 'via'}`, panel.value === 'draw' ? String(i + 1) : i === 0 || i === all.length - 1 ? '' : String(i));
      const m = new Marker({ element: e, draggable: true, anchor: 'center' }).setLngLat([s.lon, s.lat]).addTo(map);
      m.on('dragend', () => { const p = m.getLngLat(); setStop(i, { lon: p.lng, lat: p.lat, label: 'Bod na mapě' }); });
      marks.push(m);
    });
  });
  const single = (cls: string) => new Marker({ element: el(cls), anchor: 'center' });
  const pick = single('pin end'), dot = single('scrub');
  effect(() => { const p = panel.value === 'point' ? picked.value : null; if (p) pick.setLngLat([p.lon, p.lat]).addTo(map); else pick.remove(); });
  effect(() => { const p = scrub.value; if (p) dot.setLngLat(p).addTo(map); else dot.remove(); });
}
export { GLYPH };
