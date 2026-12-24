import { existsSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { PMTiles } from 'pmtiles';
import { VectorTile } from '@mapbox/vector-tile';
import { PbfReader } from 'pbf';
import { Pack } from '../src/core/container';
import { Dem } from '../src/core/dem';
import { latToTile, lonToTile } from '../src/core/geo';
import { Graph } from '../src/core/routing/graph';
import * as profiles from '../src/core/routing/profiles';
import { Router } from '../src/core/routing/router';
import { SearchIndex } from '../src/core/search';

const path = 'public/packs/li.mep';
const O = profiles.DEFAULT_OPTIONS;
const vaduz: [number, number] = [9.5209, 47.141], balzers: [number, number] = [9.5025, 47.0670], schaan: [number, number] = [9.5095, 47.165];

/** Kontrola na skutečných datech; bez balíčku se přeskočí (npm run pack …). */
describe.skipIf(!existsSync(path))('skutečná oblast', async () => {
  if (!existsSync(path)) return;
  const pack = await Pack.open(new Blob([readFileSync(path)]));
  const dem = Dem.decode(await pack.read('dem'));
  const g = new Graph(await pack.read('graph'));
  const router = new Router(g, dem);

  it('trasy všech režimů', () => {
    for (const mode of ['car', 'foot', 'run', 'bike'] as const) {
      const t = performance.now();
      const rs = router.route([vaduz, balzers], mode, O, 2);
      console.log(mode, (performance.now() - t).toFixed(0) + 'ms', rs.map((r) => `${(r.length / 1000).toFixed(2)}km ${(r.duration / 60).toFixed(0)}min +${r.up.toFixed(0)}`).join(' | '), rs[0].maneuvers.length);
      expect(rs[0].length).toBeGreaterThan(8000); expect(rs[0].length).toBeLessThan(13000);
    }
    const car = router.route([schaan, balzers], 'car', O)[0];
    console.log(car.maneuvers.map((m) => `${(m.at / 1000).toFixed(2)} ${m.text}`).join('\n'));
  });
  it('A* dává stejně dobrou trasu jako Dijkstra', () => {
    let seed = 7; const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
    const orig = profiles.makeProfile;
    for (const mode of ['car', 'foot', 'bike'] as const) {
      const p = orig(g, mode, O);
      for (let e = 0; e < g.edgeCount; e++) for (const d of [e * 2, e * 2 + 1]) if (g.allowed(d, mode)) expect(p.cost(d)).toBeGreaterThanOrEqual((g.len[e] / 10) * p.minCost * 0.999);
      for (let i = 0; i < 25; i++) {
        const a: [number, number] = [9.49 + rnd() * 0.05, 47.06 + rnd() * 0.15], b: [number, number] = [9.49 + rnd() * 0.05, 47.06 + rnd() * 0.15];
        const s = g.snap(...a, mode), t = g.snap(...b, mode);
        if (!s || !t) continue;
        const cost = (min: number) => { const q = { ...p, minCost: min }; const ps = (router as any).search(s, t, q) as { d: number; from: number; to: number }[]; return ps.reduce((c, x, k) => c + p.cost(x.d) * (x.to - x.from) + (k && p.turnCost ? (router as any).turn(ps[k - 1].d, x.d) : 0), 0); };
        expect(cost(p.minCost)).toBeCloseTo(cost(0), 1);
      }
    }
  });
  it('okruhy', () => {
    const t = performance.now(), rs = router.loops(vaduz, 8000, 'run', O);
    console.log('okruh', (performance.now() - t).toFixed(0) + 'ms', rs.map((r) => (r.length / 1000).toFixed(2)));
    expect(Math.abs(rs[0].length - 8000)).toBeLessThan(1200);
  });
  it('výšky odpovídají realitě', () => { expect(dem.at(...vaduz)).toBeGreaterThan(440); expect(dem.at(...vaduz)).toBeLessThan(520); });
  it('hledání', async () => {
    const s = SearchIndex.decode(await pack.read('search'));
    expect(s.find('vaduz', vaduz)[0]).toMatchObject({ name: 'Vaduz' });
    console.log(s.find('landstrasse 1', vaduz, 3), s.describe(...vaduz));
  });
  it('dlaždice se dají číst', async () => {
    const pm = new PMTiles({ getKey: () => 'x', getBytes: async (o, l) => ({ data: await pack.slice('tiles', o, l).arrayBuffer() }) });
    for (const z of [8, 11, 14]) {
      const t = await pm.getZxy(z, Math.floor(lonToTile(vaduz[0], z)), Math.floor(latToTile(vaduz[1], z)));
      const vt = new VectorTile(new PbfReader(new Uint8Array(t!.data)));
      console.log(z, t!.data.byteLength, Object.fromEntries(Object.values(vt.layers).map((l) => [l.name, l.length])));
      expect(vt.layers.road.length).toBeGreaterThan(0);
    }
  });
});
