import { VectorTile, type VectorTileLayer } from '@mapbox/vector-tile';
import { fromVectorTileJs, type VectorTileLayerLike } from '@maplibre/vt-pbf';
import { addProtocol } from 'maplibre-gl';
import { PbfReader } from 'pbf';
import { PMTiles } from 'pmtiles';
import { type Detail, Pack } from '../core/container';
import { bboxIntersects, tileBBox } from '../core/geo';
import type { PackInfo } from '../worker/engine';

let sources: { detail: Detail; bbox: [number, number, number, number]; pm: PMTiles }[] = [];

/** Napojí nainstalované balíčky na mapu; čte se po kouscích přímo ze souboru. */
export async function setTilePacks(list: PackInfo[]) {
  sources = await Promise.all(list.filter((p) => p.header.kind === 'map').map(async (i) => {
    const pack = await Pack.open(i.blob);
    const key = `${i.header.id}@${i.header.created}`;
    return { detail: i.header.detail ?? 'full', bbox: i.header.bbox, pm: new PMTiles({ getKey: () => key, getBytes: async (o, l) => ({ data: await pack.slice('tiles', o, l).arrayBuffer() }) }) };
  }));
}

/** Dlaždice na hranici více oblastí se složí z obou. */
export function mergeTiles(tiles: Uint8Array[]): Uint8Array {
  if (tiles.length === 1) return tiles[0];
  const groups = new Map<string, VectorTileLayer[]>();
  for (const t of tiles) for (const l of Object.values(new VectorTile(new PbfReader(t)).layers)) (groups.get(l.name) ?? groups.set(l.name, []).get(l.name)!).push(l);
  const layers: Record<string, VectorTileLayerLike> = {};
  for (const [name, ls] of groups) {
    const at = ls.flatMap((l) => Array.from({ length: l.length }, (_, i) => [l, i] as const));
    layers[name] = { name, version: 2, extent: ls[0].extent, length: at.length, feature: (i: number) => at[i][0].feature(at[i][1]) as never };
  }
  return fromVectorTileJs({ layers });
}

export function registerProtocols() {
  addProtocol('mep', async ({ url }) => {
    const [, detail, z, x, y] = /^mep:\/\/(\w+)\/(\d+)\/(\d+)\/(\d+)\?/.exec(url) ?? [];
    const box = tileBBox(+z, +x, +y);
    const hits = await Promise.all(sources.filter((s) => s.detail === detail && bboxIntersects(s.bbox, box)).map((s) => s.pm.getZxy(+z, +x, +y)));
    const data = hits.flatMap((h) => (h?.data.byteLength ? [new Uint8Array(h.data)] : []));
    return { data: data.length ? mergeTiles(data).slice().buffer : new ArrayBuffer(0) };
  });

  // Písma: přibalené rozsahy pokrývají latinku, řečtinu a cyrilici, zbytek se tiše vynechá.
  addProtocol('mepfont', async ({ url }) => {
    const [, font, range] = /^mepfont:\/\/([^/]+)\/([\d-]+)$/.exec(url) ?? [];
    if (!['0-255', '256-511', '512-767', '768-1023', '1024-1279', '8192-8447'].includes(range)) return { data: new ArrayBuffer(0) };
    const r = await fetch(new URL(`fonts/${decodeURIComponent(font)}-${range}.pbf`, document.baseURI));
    return { data: r.ok ? await r.arrayBuffer() : new ArrayBuffer(0) };
  });
}
