/** Seznam měst Evropy a obcí Česka, který je vždy součástí aplikace: npm run places -- evropa-hlavni.mep cz-silnice.mep */
import { openAsBlob, writeFileSync } from 'node:fs';
import { Pack } from '../src/core/container';
import { encodePlaces, type PlaceRow } from '../src/core/places';

const rows = new Map<string, PlaceRow>();
for (const f of process.argv.slice(2)) {
  const d = JSON.parse(new TextDecoder().decode(await (await Pack.open(await openAsBlob(f))).read('search'))) as { k: string[]; n: string[]; x: number[]; y: number[]; o?: Record<number, string> };
  d.k.forEach((k, i) => {
    if (k !== 'city' && k !== 'town' && k !== 'village') return;
    const lon = d.x[i] / 1e5, lat = d.y[i] / 1e5, key = `${d.n[i]}|${lon.toFixed(1)}|${lat.toFixed(1)}`;
    if (!rows.has(key)) rows.set(key, { kind: k, name: d.n[i], lon, lat, local: d.o?.[i] });
  });
}
const text = encodePlaces([...rows.values()]);
writeFileSync(new URL('../src/core/places.txt', import.meta.url), text);
console.log(`places.txt: ${rows.size} míst, ${(text.length / 1024).toFixed(0)} kB`);
