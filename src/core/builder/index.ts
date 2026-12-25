import type { Feature } from 'geojson';
import { type Detail, writePack } from '../container';
import { buildDem, type Dem, type FetchTerrarium } from '../dem';
import type { BBox } from '../geo';
import type { OsmData } from '../osm';
import { buildSearch } from '../search';
import { buildGraph, selectRoads, SIMPLIFY } from './graph';
import { type Backdrop, buildTiles, collectFeatures } from './tiles';

export interface BuildOptions {
  id: string; name: string; bbox: BBox; detail: Detail;
  /** Pevnina a hranice; bez nich se podbarví celý obdélník. */
  ground?: Feature[];
  /** Hotové vrstvy krajiny a domů; naše data je pak nekreslí podruhé. */
  backdrop?: Backdrop;
  fetchTerrarium: FetchTerrarium | null;
  onProgress?: (label: string, fraction: number) => void;
}

/** OSM data → hotový balíček `.mep`. Běží stejně v Node i ve workeru v mobilu. */
export async function buildPack(osm: OsmData, o: BuildOptions): Promise<Uint8Array<ArrayBuffer>> {
  const say = o.onProgress ?? (() => {});
  const roadsOnly = o.detail !== 'full';
  let dem: Dem | null = null;
  if (o.fetchTerrarium) {
    say('Výškový model', 0);
    dem = await buildDem(o.bbox, o.fetchTerrarium, (f) => say('Výškový model', f));
  }
  say('Síť cest', 0);
  const roads = selectRoads(osm, o.detail);
  if (!roads.length) throw new Error('V oblasti nejsou žádné cesty');
  const graph = buildGraph(osm, roads, dem, SIMPLIFY[o.detail]);
  say('Hledání', 0);
  const search = buildSearch(osm, roads, roadsOnly);
  say('Mapa', 0);
  const maxZoom = { full: 14, roads: 12, main: 10 }[o.detail];
  const tiles = buildTiles(collectFeatures(osm, roads, dem, o.detail, o.bbox, o.ground), o.bbox, maxZoom, (f) => say('Mapa', f), o.backdrop);
  say('Balení', 0);
  return writePack(
    { id: o.id, name: o.name, kind: 'map', detail: o.detail, bbox: o.bbox, created: new Date().toISOString(), maxZoom, ...(roadsOnly ? {} : { houses: true }) },
    [
      { name: 'tiles', data: tiles, gz: false },
      { name: 'graph', data: graph, gz: true },
      ...(dem ? [{ name: 'dem', data: dem.encode(), gz: true }] : []),
      { name: 'search', data: search, gz: true },
    ],
  );
}
