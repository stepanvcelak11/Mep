import type { ExpressionSpecification as Ex, LayerSpecification, StyleSpecification } from 'maplibre-gl';
import type { Detail } from '../core/container';
import type { Mode } from '../core/routing/graph';
import { mix, readable } from '../core/color';
import { type LayerKey, type LayerState, POI_GROUP } from './layers';
import { type MapLook, PALETTE, type Palette, PLAIN_MAP, type ThemeName, withColors } from './theme';

/** Každá úroveň podrobnosti je vlastní zdroj, aby se dala zvětšovat nad své nejvyšší přiblížení. */
export const LEVELS: { id: Detail; maxzoom: number }[] = [{ id: 'main', maxzoom: 10 }, { id: 'roads', maxzoom: 12 }, { id: 'full', maxzoom: 14 }];

const REG = ['Regular'], MED = ['Medium'], ITA = ['Italic'];
const is = (key: string, ...v: string[]): Ex => ['in', ['get', key], ['literal', v]];
const zoom = (...s: (number | Ex)[]): Ex => ['interpolate', ['exponential', 1.5], ['zoom'], ...s] as Ex;
const linear = (...s: number[]): Ex => ['interpolate', ['linear'], ['zoom'], ...s] as unknown as Ex;

/** Zvětší výstupy výrazu závislého na přiblížení; samotný `zoom` se do násobení zabalit nesmí. */
function scaled(e: number | unknown[], f: number): unknown {
  if (typeof e === 'number') return e * f;
  return e.map((v, i) => (i < 4 || i % 2 ? v : typeof v === 'number' ? v * f : ['*', v, f]));
}

/** Podle třídy silnice: hodnota pro dálnici, I., II., III. třídu a zbytek. */
const byClass = (mw: number, tr: number, pr: number, se: number, te: number, rest: number): Ex =>
  ['*', ['case', ['==', ['get', 'ln'], 1], 0.65, 1], ['match', ['get', 'k'], 'motorway', mw, 'trunk', tr, 'primary', pr, 'secondary', se, 'tertiary', te, rest]];

export interface StyleInput { theme: ThemeName; mode: Mode; layers: LayerState; levels: Detail[]; /** hlavní barva; bez ní mají cesty barvy podle druhu */ accent?: string; /** barvu si uživatel vybral sám */ custom?: boolean; /** vlastní barvy a velikosti mapy */ look?: MapLook; /** mění se s balíčky, aby se dlaždice načetly znovu */ version: string }

export function buildStyle(i: StyleInput): StyleSpecification {
  const p = withColors(PALETTE[i.theme], i.theme, i.look?.colors ?? {});
  const sources: StyleSpecification['sources'] = { base: { type: 'geojson', data: new URL('world.json', document.baseURI).href } };
  const layers: LayerSpecification[] = [
    { id: 'sea', type: 'background', paint: { 'background-color': p.sea } },
    { id: 'base-land', type: 'fill', source: 'base', filter: ['==', ['get', 'k'], 'land'], paint: { 'fill-color': p.base, 'fill-antialias': false } },
    { id: 'base-border', type: 'line', source: 'base', filter: ['==', ['get', 'k'], 'land'], paint: { 'line-color': p.border, 'line-width': linear(3, 0.4, 8, 1.2), 'line-opacity': 0.7 } },
    { id: 'base-name', type: 'symbol', source: 'base', maxzoom: 7, filter: ['==', ['get', 'k'], 'name'], layout: { 'text-field': ['get', 'n'], 'text-font': MED, 'text-size': linear(3, 10, 6, 16), 'symbol-sort-key': ['-', 0, ['get', 's']] as Ex, 'text-letter-spacing': 0.04 }, paint: { 'text-color': p.textSoft, 'text-halo-color': p.halo, 'text-halo-width': 1.2 } },
  ];
  for (const { id, maxzoom } of LEVELS) {
    if (!i.levels.includes(id)) continue;
    sources[id] = { type: 'vector', tiles: [`mep://${id}/{z}/{x}/{y}?${i.version}`], minzoom: 5, maxzoom, attribution: id === i.levels[0] ? '© OpenStreetMap, OpenMapTiles, OpenFreeMap' : undefined };
    layers.push(...level(id, p, i));
  }
  const big = i.look?.text ?? 1;
  if (big !== 1) for (const l of layers) if (l.type === 'symbol' && l.layout?.['text-size']) l.layout['text-size'] = scaled(l.layout['text-size'] as never, big) as never;
  return { version: 8, glyphs: 'mepfont://{fontstack}/{range}', sources, layers };
}

function level(src: Detail, p: Palette, { mode, layers: on, theme, accent, custom, look = PLAIN_MAP }: StyleInput): LayerSpecification[] {
  const car = mode === 'car', sun = theme === 'sun';
  const out: LayerSpecification[] = [];
  // Každý režim má svou barvu: pěšky svítí pěšiny, na kole cyklostezky, v autě dálnice. Ostatní cesty ustoupí.
  const own = accent && readable(accent, p.ground, sun ? 4.5 : 3), quiet = (c: string) => (own && !sun ? mix(c, p.ground, 0.4) : c), walk = mode === 'foot' || mode === 'run', bike = mode === 'bike';
  // Pěšiny jsou klidně hnědé: červená nebo oranžová čárkovaná čára se na mapě čte jako uzávěrka. Chodníky ustoupí ještě víc.
  const mine = sun ? {} : look.colors, trail = own && custom && !mine.path ? mix(own, p.ground, sun ? 0 : 0.25) : p.path;
  const c = {
    foot: own && walk ? trail : quiet(p.path), side: own && walk ? (sun ? trail : mix(trail, p.ground, 0.35)) : quiet(p.track), track: own && bike ? own : own && walk ? trail : quiet(p.track), cycle: own && bike && !mine.cycle ? own : quiet(p.cycle),
    // Dálnice jen do odstínu: plnou barvou se kreslí naplánovaná trasa a musí na nich být vidět.
    motorway: own && car && !mine.main ? mix(own, p.ground, 0.35) : p.motorway, trunk: own && car && !mine.main ? mix(own, p.ground, 0.55) : p.trunk,
  };
  const add = (l: Record<string, unknown> & { id: string; type: string; 'source-layer': string }) => out.push({ source: src, ...l, id: `${src}-${l.id}` } as LayerSpecification);
  const major = is('k', 'motorway', 'trunk', 'primary', 'secondary', 'tertiary');
  const street = is('k', 'unclassified', 'residential', 'living_street', 'service', 'pedestrian');

  add({ id: 'ground', type: 'fill', 'source-layer': 'ground', paint: { 'fill-color': p.ground, 'fill-antialias': false } });
  if (src === 'main') add({ id: 'border', type: 'line', 'source-layer': 'ground', paint: { 'line-color': p.border, 'line-width': 1 } });
  add({ id: 'land', type: 'fill', 'source-layer': 'land', paint: {
    'fill-color': ['match', ['get', 'k'], 'forest', p.forest, 'grass', p.grass, 'park', p.park, 'urban', p.urban, 'industry', p.industry, 'rock', p.rock, 'wetland', p.wetland, p.ground],
    'fill-antialias': false, 'fill-opacity': car ? 0.6 : 1 } });
  add({ id: 'waterway', type: 'line', 'source-layer': 'waterway', paint: { 'line-color': p.stream, 'line-width': zoom(9, ['match', ['get', 'k'], 'river', 0.8, 0.3], 14, ['match', ['get', 'k'], 'river', 2.4, 1], 17, ['match', ['get', 'k'], 'river', 7, 2.6]) } });
  add({ id: 'water', type: 'fill', 'source-layer': 'water', paint: { 'fill-color': p.water } });
  if (on.contours) add({ id: 'contour', type: 'line', 'source-layer': 'contour', minzoom: 12, paint: { 'line-color': p.contour, 'line-width': ['match', ['get', 'm'], 1, sun ? 1.3 : 1, sun ? 0.7 : 0.5], 'line-opacity': linear(12, 0.4, 14, 0.75) } });

  if (on.buildings) add({ id: 'building', type: 'fill', 'source-layer': 'building', minzoom: 13.5, paint: { 'fill-color': p.building, 'fill-outline-color': p.buildingEdge, 'fill-opacity': linear(13.5, 0, 14.5, 1) } });

  // Trajekty a železnice
  add({ id: 'ferry', type: 'line', 'source-layer': 'road', filter: is('k', 'ferry'), paint: { 'line-color': p.waterText, 'line-width': 1.2, 'line-dasharray': [4, 3] } });
  add({ id: 'rail', type: 'line', 'source-layer': 'rail', paint: { 'line-color': p.rail, 'line-width': zoom(9, 0.5, 14, ['match', ['get', 'k'], 'rail', 1.6, 0.8], 17, ['match', ['get', 'k'], 'rail', 3, 1.6]), 'line-opacity': car ? 0.6 : 1 } });

  // Silnice: v autě široké a barevné, pěšky tlumené, ať vyniknou cesty.
  const w = (z: number) => {
    const s = (car ? 1 : 0.72) * look.ways;
    if (z === 6) return byClass(1.2 * s, 1 * s, 0.6 * s, 0.4, 0.3, 0.2);
    if (z === 10) return byClass(3.4 * s, 2.8 * s, 2.2 * s, 1.5 * s, 1.1 * s, 0.6);
    if (z === 14) return byClass(8 * s, 7 * s, 6.5 * s, 5.5 * s, 4.6 * s, 3 * s);
    return byClass(24 * s, 22 * s, 20 * s, 18 * s, 16 * s, 13 * s);
  };
  const width = (extra: number): Ex => zoom(6, ['+', w(6), extra * 0.4], 10, ['+', w(10), extra * 0.8], 14, ['+', w(14), extra], 18, ['+', w(18), extra * 1.4]);
  const color: Ex = car
    ? ['match', ['get', 'k'], 'motorway', c.motorway, 'trunk', c.trunk, 'primary', p.primary, 'secondary', p.secondary, p.road]
    : ['match', ['get', 'k'], ['motorway', 'trunk'], p.primary, 'primary', p.secondary, p.pathRoad];
  const notTunnel: Ex = ['!=', ['get', 'tn'], 1];
  const lineLayout = { 'line-cap': 'round', 'line-join': 'round', 'line-sort-key': ['match', ['get', 'k'], 'motorway', 9, 'trunk', 8, 'primary', 7, 'secondary', 6, 'tertiary', 5, 1] };
  add({ id: 'tunnel', type: 'line', 'source-layer': 'road', filter: ['all', ['any', major, street], ['==', ['get', 'tn'], 1]], paint: { 'line-color': p.casing, 'line-width': width(1), 'line-opacity': 0.35 } });
  add({ id: 'street-case', type: 'line', 'source-layer': 'road', minzoom: 12, filter: ['all', street, notTunnel], layout: lineLayout, paint: { 'line-color': p.casing, 'line-width': width(sun ? 2 : 1.2) } });
  add({ id: 'major-case', type: 'line', 'source-layer': 'road', filter: ['all', major, notTunnel], layout: lineLayout, paint: { 'line-color': p.casing, 'line-width': width(sun ? 2.4 : 1.6) } });
  add({ id: 'street', type: 'line', 'source-layer': 'road', filter: ['all', street, notTunnel], layout: lineLayout, paint: { 'line-color': ['step', ['zoom'], theme === 'night' ? p.road : p.casing, 12, p.road], 'line-width': width(0) } });
  add({ id: 'major', type: 'line', 'source-layer': 'road', filter: ['all', major, notTunnel], layout: lineLayout, paint: { 'line-color': color, 'line-width': width(0) } });

  if (on.paths) {
    const k = (sun ? 1.5 : 1) * look.ways;
    add({ id: 'track', type: 'line', 'source-layer': 'road', minzoom: 11, filter: is('k', 'track'), layout: { 'line-cap': 'butt' }, paint: { 'line-color': c.track, 'line-width': zoom(11, 0.5 * k, 14, 1.5 * k, 18, 4 * k), 'line-dasharray': [6, 1.5] } });
    add({ id: 'foot', type: 'line', 'source-layer': 'road', minzoom: 12, filter: is('k', 'path', 'footway', 'bridleway'), paint: { 'line-color': ['match', ['get', 'k'], 'footway', c.side, c.foot], 'line-width': zoom(12, 0.6 * k, 14, 1.2 * k, 18, 2.4 * k), 'line-dasharray': [3, 1.6],
      // Městské chodníky lemují každou ulici. Dokud není mapa hodně zblízka, mají být jen naznačené.
      'line-opacity': sun ? 1 : zoom(13, ['match', ['get', 'k'], 'footway', 0.3, 1], 15, ['match', ['get', 'k'], 'footway', 0.45, 1], 17, 1) } });
    add({ id: 'steps', type: 'line', 'source-layer': 'road', minzoom: 15, filter: is('k', 'steps'), paint: { 'line-color': c.foot, 'line-width': zoom(14, 2, 18, 7), 'line-dasharray': [0.5, 0.4] } });
    add({ id: 'cycle', type: 'line', 'source-layer': 'road', minzoom: 11, filter: is('k', 'cycleway'), paint: { 'line-color': c.cycle, 'line-width': zoom(11, 0.8 * k, 14, (mode === 'bike' ? 2.6 : 1.5) * k, 18, 4 * k) } });
  }
  if (on.trails) add({ id: 'trail', type: 'line', 'source-layer': 'trail', minzoom: 11, layout: { 'line-join': 'round' }, paint: {
    'line-color': ['match', ['get', 'c'], 'red', '#d3222a', 'blue', '#1763c0', 'green', '#138a42', '#e5b800'], 'line-opacity': sun ? 1 : 0.8,
    'line-width': zoom(11, 1.2, 14, 2.6, 18, 5), 'line-offset': zoom(11, ['*', ['get', 'o'], 1.6], 14, ['+', 3.4, ['*', ['get', 'o'], 3]], 18, ['+', 9, ['*', ['get', 'o'], 5.5]]) } });

  // Popisky
  const halo = { 'text-halo-color': p.halo, 'text-halo-width': sun ? 2 : 1.4 };
  if (car) add({ id: 'oneway', type: 'symbol', 'source-layer': 'road', minzoom: 15, filter: ['has', 'ow'], layout: { 'symbol-placement': 'line', 'symbol-spacing': 130, 'icon-image': 'oneway', 'icon-rotate': ['match', ['get', 'ow'], -1, 180, 0], 'icon-rotation-alignment': 'map', 'icon-size': 0.9, 'icon-padding': 0 } });
  if (on.contours) add({ id: 'contour-text', type: 'symbol', 'source-layer': 'contour', minzoom: 13.5, filter: ['==', ['get', 'm'], 1], layout: { 'symbol-placement': 'line', 'text-field': ['to-string', ['get', 'e']], 'text-font': REG, 'text-size': 10, 'symbol-spacing': 350 }, paint: { 'text-color': p.contourText, ...halo } });
  add({ id: 'road-name', type: 'symbol', 'source-layer': 'road', minzoom: 13.5, filter: ['all', ['has', 'n'], ['!=', ['get', 'k'], 'ferry']], layout: { 'symbol-placement': 'line', 'text-field': ['get', 'n'], 'text-font': REG, 'text-size': linear(13, 10, 18, sun ? 16 : 14), 'symbol-spacing': 300, 'text-max-angle': 35 }, paint: { 'text-color': p.text, ...halo } });
  add({ id: 'road-ref', type: 'symbol', 'source-layer': 'road', minzoom: car ? 7 : 11, filter: ['all', ['has', 'r'], is('k', 'motorway', 'trunk', 'primary', 'secondary', 'name'), ['!=', ['get', 'ln'], 1]], layout: { 'symbol-placement': 'line', 'text-field': ['get', 'r'], 'text-font': MED, 'text-size': 11, 'symbol-spacing': 280, 'text-rotation-alignment': 'viewport' }, paint: { 'text-color': p.text, 'text-halo-color': theme === 'night' ? '#3a2a16' : '#ffe9b8', 'text-halo-width': 2.5 } });
  if (on.limits) add({ id: 'limit', type: 'symbol', 'source-layer': 'road', minzoom: 14.5, filter: ['has', 'sp'], layout: { 'symbol-placement': 'line-center', 'icon-image': 'limit', 'icon-size': 0.95, 'icon-rotation-alignment': 'viewport', 'text-rotation-alignment': 'viewport', 'text-field': ['to-string', ['get', 'sp']], 'text-font': MED, 'text-size': 10, 'icon-padding': 30 }, paint: { 'text-color': '#111' } });

  const kinds = (Object.keys(POI_GROUP) as LayerKey[]).filter((k) => on[k]).flatMap((k) => POI_GROUP[k]!);
  if (kinds.length) {
    const early = ['peak', 'station', 'castle', 'hospital', 'viewpoint'];
    const poi = (id: string, minzoom: number, ks: string[]) => { if (ks.length) add({ id, type: 'symbol', 'source-layer': 'poi', minzoom, filter: is('k', ...ks), layout: {
      'icon-image': ['concat', 'poi-', ['get', 'k']], 'icon-size': linear(12, 0.65, 16, sun ? 1.1 : 0.9), 'icon-padding': 1, 'text-optional': true,
      'text-field': ['step', ['zoom'], '', 14, ['case', ['>', ['coalesce', ['get', 'e'], 0], 0], ['concat', ['coalesce', ['get', 'n'], ''], '\n', ['to-string', ['get', 'e']], ' m'], ['coalesce', ['get', 'n'], '']]],
      'text-font': REG, 'text-size': 11, 'text-anchor': 'top', 'text-offset': [0, 0.9], 'text-max-width': 8 }, paint: { 'text-color': p.text, ...halo } }); };
    poi('poi-small', 16, kinds.filter((k) => k === 'bench')); // pod ostatními, ať jim neberou místo
    poi('poi', 14.5, kinds.filter((k) => k !== 'bench' && !early.includes(k)));
    poi('poi-top', 12, kinds.filter((k) => early.includes(k)));
  }
  if (on.numbers) add({ id: 'house', type: 'symbol', 'source-layer': 'house', minzoom: 16.5, layout: { 'text-field': ['get', 'n'], 'text-font': REG, 'text-size': linear(16, 9, 18.5, sun ? 14 : 12), 'text-padding': 1 }, paint: { 'text-color': p.textSoft, ...halo } });
  add({ id: 'water-name', type: 'symbol', 'source-layer': 'water', minzoom: 12, filter: ['has', 'n'], layout: { 'text-field': ['get', 'n'], 'text-font': ITA, 'text-size': 11, 'text-max-width': 6 }, paint: { 'text-color': p.waterText, ...halo } });
  add({ id: 'river-name', type: 'symbol', 'source-layer': 'waterway', minzoom: 12, filter: ['has', 'n'], layout: { 'symbol-placement': 'line', 'text-field': ['get', 'n'], 'text-font': ITA, 'text-size': 11, 'symbol-spacing': 400 }, paint: { 'text-color': p.waterText, ...halo } });
  add({ id: 'place-small', type: 'symbol', 'source-layer': 'place', minzoom: 10, maxzoom: 17, filter: ['>=', ['get', 'rank'], 4], layout: { 'text-field': ['get', 'n'], 'text-font': REG, 'text-size': linear(10, 10, 15, 14), 'symbol-sort-key': ['get', 'rank'], 'text-max-width': 7 }, paint: { 'text-color': p.textSoft, ...halo } });
  add({ id: 'place', type: 'symbol', 'source-layer': 'place', maxzoom: 15, filter: ['<', ['get', 'rank'], 4], layout: {
    'text-field': ['get', 'n'], 'text-font': MED, 'text-max-width': 7, 'symbol-sort-key': ['-', ['*', ['get', 'rank'], 100000], ['get', 'pop']],
    'text-size': zoom(5, ['match', ['get', 'rank'], 1, 11, 9], 10, ['match', ['get', 'rank'], 1, 18, 2, 14, 11], 14, ['match', ['get', 'rank'], 1, 24, 2, 19, 15]) }, paint: { 'text-color': p.text, ...halo } });
  return out;
}
