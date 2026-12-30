import { SearchIndex } from './search';

export interface PlaceRow { kind: 'city' | 'town' | 'village'; name: string; lon: number; lat: number; local?: string }
const KINDS = ['city', 'town', 'village'] as const;

/** Řádek = název a rozdíl polohy od předchozího v tisícinách stupně (asi 100 m); druhy odděluje prázdný řádek. */
export function encodePlaces(rows: PlaceRow[]): string {
  return KINDS.map((k) => {
    let x = 0, y = 0;
    return rows.filter((r) => r.kind === k).sort((a, b) => Math.floor(a.lat * 2) - Math.floor(b.lat * 2) || a.lon - b.lon).map((r) => {
      const nx = Math.round(r.lon * 1000), ny = Math.round(r.lat * 1000), s = `${r.name.replace(/\s+/g, ' ')}\t${nx - x}\t${ny - y}${r.local ? `\t${r.local.replace(/\s+/g, ' ')}` : ''}`;
      x = nx; y = ny; return s;
    }).join('\n');
  }).join('\n\n');
}

export function readPlaces(text: string): PlaceRow[] {
  return text.split('\n\n').flatMap((part, i) => {
    let x = 0, y = 0;
    return part.split('\n').flatMap((line): PlaceRow[] => {
      const [name, dx, dy, local] = line.split('\t');
      if (!dy) return [];
      x += +dx; y += +dy;
      return [{ kind: KINDS[i], name, lon: x / 1000, lat: y / 1000, local: local || undefined }];
    });
  });
}

export function decodePlaces(text: string): SearchIndex {
  const d = { k: [] as string[], n: [] as string[], c: [] as number[], x: [] as number[], y: [] as number[], cities: [''], a: {}, o: {} as Record<number, string> };
  text.split('\n\n').forEach((part, i) => {
    let x = 0, y = 0;
    for (const line of part.split('\n')) {
      const [n, dx, dy, local] = line.split('\t');
      if (!dy) continue;
      if (local) d.o[d.k.length] = local;
      x += +dx; y += +dy; d.k.push(KINDS[i]); d.n.push(n); d.c.push(0); d.x.push(x * 100); d.y.push(y * 100);
    }
  });
  return new SearchIndex(d);
}
