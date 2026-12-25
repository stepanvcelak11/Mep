/** Z hotových balíčků v public/packs sestaví nabídku index.json pro aplikaci. */
import { openAsBlob, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { CatalogEntry } from '../src/app/state';
import { Pack, type PackHeader } from '../src/core/container';

const dir = process.argv[2] ?? 'public/packs';
const groups = new Map((JSON.parse(readFileSync(new URL('../packs/regions.json', import.meta.url), 'utf8')) as { id: string; group: string }[]).map((r, i) => [r.id, { group: r.group, i }]));
const list: CatalogEntry[] = [];
/** Kde v souboru leží dlaždice, aby si je aplikace mohla číst rovnou z webu po kouscích. */
const tilesAt = async (b: Blob, h: PackHeader): Promise<[number, number] | undefined> => { const t = h.sections.tiles; return t && [8 + new DataView(await b.slice(4, 8).arrayBuffer()).getUint32(0, true) + t.off, t.len]; };
for (const f of readdirSync(dir).filter((x) => x.endsWith('.mep'))) {
  const blob = await openAsBlob(join(dir, f)), { header: h } = await Pack.open(blob);
  list.push({ id: h.id, name: h.name, group: groups.get(h.id)?.group ?? (/^cz-[a-z]\d$/.test(h.id) ? 'Česko' : 'Ostatní'), url: f, size: blob.size, created: h.created, bbox: h.bbox, kind: h.kind, detail: h.detail, valid: h.valid, tiles: await tilesAt(blob, h) });
}
list.sort((a, b) => (groups.get(a.id)?.i ?? 999) - (groups.get(b.id)?.i ?? 999) || a.name.localeCompare(b.name, 'cs'));
writeFileSync(join(dir, 'index.json'), JSON.stringify(list));
console.log(list.map((e) => `${e.id.padEnd(16)} ${(e.size / 1e6).toFixed(1).padStart(7)} MB  ${e.name}`).join('\n'), `\ncelkem ${(list.reduce((s, e) => s + e.size, 0) / 1e6).toFixed(0)} MB`);
