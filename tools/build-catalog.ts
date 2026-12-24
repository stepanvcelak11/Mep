/** Z hotových balíčků v public/packs sestaví nabídku index.json pro aplikaci. */
import { openAsBlob, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { CatalogEntry } from '../src/app/state';
import { Pack } from '../src/core/container';

const dir = process.argv[2] ?? 'public/packs';
const groups = new Map((JSON.parse(readFileSync(new URL('../packs/regions.json', import.meta.url), 'utf8')) as { id: string; group: string }[]).map((r, i) => [r.id, { group: r.group, i }]));
const list: CatalogEntry[] = [];
for (const f of readdirSync(dir).filter((x) => x.endsWith('.mep'))) {
  const blob = await openAsBlob(join(dir, f)), { header: h } = await Pack.open(blob);
  list.push({ id: h.id, name: h.name, group: groups.get(h.id)?.group ?? 'Ostatní', url: f, size: blob.size, created: h.created, bbox: h.bbox, kind: h.kind, detail: h.detail, valid: h.valid });
}
list.sort((a, b) => (groups.get(a.id)?.i ?? 999) - (groups.get(b.id)?.i ?? 999));
writeFileSync(join(dir, 'index.json'), JSON.stringify(list));
console.log(list.map((e) => `${e.id.padEnd(16)} ${(e.size / 1e6).toFixed(1).padStart(7)} MB  ${e.name}`).join('\n'), `\ncelkem ${(list.reduce((s, e) => s + e.size, 0) / 1e6).toFixed(0)} MB`);
