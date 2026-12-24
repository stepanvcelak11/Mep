import { expect, it } from 'vitest';
import { buildSea } from '../src/core/builder/sea';
import { OsmData } from '../src/core/osm';

const make = (lines: [number, number][][]) => { const d = new OsmData(); let id = 1; lines.forEach((l, k) => { const refs = l.map(([x, y]) => { const f = [...Array(d.coords.size).keys()].find((i) => d.coords.lon(i) === x && d.coords.lat(i) === y); if (f !== undefined) return f + 1; d.coords.add(id, x, y); return id++; }); d.ways.push({ id: k + 1, refs, tags: { natural: 'coastline' } }); }); return d; };
const ringArea = (r: number[][]) => Math.abs(r.reduce((s, p, i) => { const q = r[(i + 1) % r.length]; return s + p[0] * q[1] - q[0] * p[1]; }, 0) / 2);
const net = (ps: number[][][][]) => ps.reduce((s, p) => s + ringArea(p[0]) - p.slice(1).reduce((t, h) => t + ringArea(h), 0), 0);
const B: [number, number, number, number] = [0, 0, 10, 10];

it('moře vpravo od pobřeží', () => {
  // Linie jde na sever v x=4 (dvě navazující cesty) → moře je na východě, plocha 60.
  expect(net(buildSea(make([[[4, -2], [4, 5]], [[4, 5], [4, 12]]]), B))).toBeCloseTo(60);
  // Na jih → moře na západě, plocha 40.
  expect(net(buildSea(make([[[4, 12], [4, -2]]]), B))).toBeCloseTo(40);
});
it('ostrov uprostřed moře a dva průlivy', () => {
  const island: [number, number][] = [[6, 6], [8, 6], [8, 8], [6, 8], [6, 6]]; // proti směru hodin = pevnina
  expect(net(buildSea(make([island]), B))).toBeCloseTo(96);
  expect(net(buildSea(make([island, [[4, -2], [4, 12]]]), B))).toBeCloseTo(56);
  // Pevnina jen v pruhu x 4–6: moře vlevo i vpravo.
  expect(net(buildSea(make([[[4, 12], [4, -2]], [[6, -2], [6, 12]]]), B))).toBeCloseTo(80);
});
it('vnitrozemí nemá moře', () => expect(buildSea(make([]), B)).toEqual([]));
