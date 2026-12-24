/**
 * npm run pack -- --in oblast.osm.pbf --id brno --name "Brno a okolí" --bbox 16.4,49.1,16.8,49.3 [--detail full|roads|main] [--no-dem] [--extracted] [--out public/packs]
 * --extracted: vstup už je výřez z `osmium extract` (nechá celé lesy a vodní plochy přes okraj)
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import { PNG } from 'pngjs';
import { buildPack } from '../src/core/builder';
import type { FetchTerrarium } from '../src/core/dem';
import type { BBox } from '../src/core/geo';
import type { Detail } from '../src/core/container';
import { groundFeatures } from './ground';
import { readPbf } from './pbf';

const { values: a } = parseArgs({ options: {
  in: { type: 'string' }, id: { type: 'string' }, name: { type: 'string' }, bbox: { type: 'string' },
  detail: { type: 'string', default: 'full' }, 'no-dem': { type: 'boolean' }, extracted: { type: 'boolean' }, out: { type: 'string', default: 'public/packs' },
} });
if (!a.in || !a.id || !a.bbox) { console.error('Chybí --in, --id nebo --bbox'); process.exit(1); }
const bbox = a.bbox.split(',').map(Number) as BBox;
if (bbox.length !== 4 || !bbox.every(Number.isFinite)) { console.error('--bbox má tvar minLon,minLat,maxLon,maxLat'); process.exit(1); }

const fetchTerrarium: FetchTerrarium = async (z, x, y) => {
  for (let i = 0; ; i++) {
    try {
      const r = await fetch(`https://s3.amazonaws.com/elevation-tiles-prod/terrarium/${z}/${x}/${y}.png`);
      if (r.status === 404) return null;
      if (!r.ok) throw new Error(`Výšky ${r.status}`);
      return { data: PNG.sync.read(Buffer.from(await r.arrayBuffer())).data, channels: 4 };
    } catch (e) { if (i === 3) throw e; await new Promise((s) => setTimeout(s, 1000 * 2 ** i)); }
  }
};

const detail = a.detail as Detail;
const t0 = Date.now();
const osm = await readPbf(a.in, detail === 'main' || a.extracted ? undefined : bbox);
console.log(`${a.id}: ${osm.coords.size} uzlů, ${osm.ways.length} cest, ${osm.relations.length} relací (${Date.now() - t0} ms)`);
let last = '';
const out = await buildPack(osm, {
  id: a.id, name: a.name ?? a.id, bbox, detail, ground: detail === 'main' ? groundFeatures(bbox) : undefined,
  fetchTerrarium: a['no-dem'] || detail === 'main' ? null : fetchTerrarium,
  onProgress: (l) => { if (l !== last) { last = l; console.log(`  ${l}… (${Date.now() - t0} ms)`); } },
});
mkdirSync(a.out, { recursive: true });
writeFileSync(join(a.out, `${a.id}.mep`), out);
console.log(`  hotovo: ${(out.length / 1e6).toFixed(1)} MB za ${((Date.now() - t0) / 1000).toFixed(1)} s`);
