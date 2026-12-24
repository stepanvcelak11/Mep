/** npm run transit -- --in gtfs.zip --id brno-mhd --name "IDS JMK" [--bbox …] [--out public/packs] */
import { mkdirSync, openAsBlob, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import { packTransit } from '../src/core/transit/pack';
import type { BBox } from '../src/core/geo';

const { values: a } = parseArgs({ options: { in: { type: 'string' }, id: { type: 'string' }, name: { type: 'string' }, bbox: { type: 'string' }, out: { type: 'string', default: 'public/packs' } } });
if (!a.in || !a.id) { console.error('Chybí --in nebo --id'); process.exit(1); }
const t0 = Date.now();
const { data, stats } = await packTransit(await openAsBlob(a.in), { id: a.id, name: a.name ?? a.id, bbox: a.bbox?.split(',').map(Number) as BBox | undefined });
mkdirSync(a.out, { recursive: true });
writeFileSync(join(a.out, `${a.id}.mep`), data);
console.log(`${a.id}: ${stats}, ${(data.length / 1e6).toFixed(1)} MB za ${((Date.now() - t0) / 1000).toFixed(1)} s`);
