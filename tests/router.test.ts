import { describe, expect, it } from 'vitest';
import { buildGraph, selectRoads } from '../src/core/builder/graph';
import { distance } from '../src/core/geo';
import { OsmData } from '../src/core/osm';
import { DEFAULT_OPTIONS } from '../src/core/routing/profiles';
import { Graph } from '../src/core/routing/graph';
import { Router } from '../src/core/routing/router';
import { refine, slice } from '../src/core/routing/haul';
import { APART, chain, stitch } from '../src/core/routing/stitch';

/** Mřížka 6×6 ulic po ~111 m; id uzlu = řádek*10+sloupec+1. */
export function grid(tweak?: (d: OsmData) => void) {
  const d = new OsmData();
  const id = (r: number, c: number) => r * 10 + c + 1;
  for (let r = 0; r < 6; r++) for (let c = 0; c < 6; c++) d.addNode(id(r, c), 16.6 + c * 0.0015, 49.2 + r * 0.001);
  for (let r = 0; r < 6; r++) d.ways.push({ id: 100 + r, refs: [0, 1, 2, 3, 4, 5].map((c) => id(r, c)), tags: { highway: 'residential', name: `Vodorovná ${r}` } });
  for (let c = 0; c < 6; c++) d.ways.push({ id: 200 + c, refs: [0, 1, 2, 3, 4, 5].map((r) => id(r, c)), tags: { highway: 'residential', name: `Svislá ${c}` } });
  tweak?.(d);
  const g = new Graph(buildGraph(d, selectRoads(d, 'full'), null));
  return new Router(g, null);
}
const P = (r: number, c: number): [number, number] => [16.6 + c * 0.0015, 49.2 + r * 0.001];
const near = (a: number[], b: number[]) => distance(a[0], a[1], b[0], b[1]);

describe('router', () => {
  it('najde nejkratší cestu v mřížce', () => {
    const [r] = grid().route([P(0, 0), P(5, 5)], 'foot', DEFAULT_OPTIONS);
    const manhattan = near(P(0, 0), P(0, 5)) + near(P(0, 5), P(5, 5));
    expect(Math.abs(r.length - manhattan)).toBeLessThan(3);
    expect(r.duration).toBeCloseTo((r.length * 3.6) / 5, -1);
    expect(near(r.coords[0], P(0, 0))).toBeLessThan(1);
    expect(near(r.coords.at(-1)!, P(5, 5))).toBeLessThan(1);
    expect(r.maneuvers[0].turn).toBe('depart');
    expect(r.maneuvers.at(-1)!.turn).toBe('arrive');
  });
  it('trasa uvnitř jedné hrany', () => {
    const [r] = grid().route([[16.6002, 49.2], [16.6010, 49.2]], 'foot', DEFAULT_OPTIONS);
    expect(r.length).toBeCloseTo(near([16.6002, 49.2], [16.601, 49.2]), 0);
  });
  it('auto respektuje jednosměrku, chodec ne', () => {
    const rt = grid((d) => { d.ways.find((w) => w.id === 100)!.tags.oneway = 'yes'; });
    const back: [number, number][] = [P(0, 3), P(0, 0)];
    const straight = near(P(0, 3), P(0, 0));
    expect(rt.route(back, 'foot', DEFAULT_OPTIONS)[0].length).toBeCloseTo(straight, 0);
    expect(rt.route(back, 'car', DEFAULT_OPTIONS)[0].length).toBeGreaterThan(straight + 200);
  });
  it('trasa z hrubé mapy se na krajích napojí podle podrobné', async () => {
    const rt = grid(), from = P(0, 0), to = P(5, 4), local = async (a: [number, number], b: [number, number]) => rt.route([a, b], 'car', DEFAULT_OPTIONS)[0];
    // Hrubá mapa se chytila o kus vedle, na začátku i na konci.
    const main = rt.route([P(1, 1), P(4, 3)], 'car', DEFAULT_OPTIONS)[0], whole = rt.route([from, to], 'car', DEFAULT_OPTIONS)[0];
    const { route: r, start, end } = await refine(main, from, to, local);
    expect([start, end]).toEqual([true, true]);
    expect(near(r.coords[0], from)).toBeLessThan(3); expect(near(r.coords.at(-1)!, to)).toBeLessThan(3);
    expect(r.duration).toBeLessThan(whole.duration * 1.15);
    expect(r.dist.every((d, i) => !i || d >= r.dist[i - 1]) && r.time.every((t, i) => !i || t >= r.time[i - 1] - 1e-6)).toBe(true);
    expect(r.maneuvers.filter((m) => m.turn === 'arrive' || m.turn === 'depart').map((m) => m.turn)).toEqual(['depart', 'arrive']);
    const none = await refine(main, from, to, async () => null);
    expect(none.route).toBe(main); expect(none.start || none.end).toBe(false);
  });
  it('kousek trasy má vlastní metry i čas', () => {
    const r = grid().route([P(0, 0), P(5, 5)], 'car', DEFAULT_OPTIONS)[0], n = r.coords.length - 1, a = slice(r, 0, 3), b = slice(r, 3, n);
    expect(a.length + b.length).toBeCloseTo(r.length, 3); expect(a.duration + b.duration).toBeCloseTo(r.duration, 3);
    expect(b.dist[0]).toBe(0); expect(b.time[0]).toBe(0); expect(b.maneuvers.at(-1)!.index).toBe(b.coords.length - 1);
  });
  it('start ani cíl se nechytí na jednosměrku, ze které nebo na kterou se nedá dojet', () => {
    // Slepý jednosměrný nájezd hned vedle ulice: do něj se nedá dostat, jen z něj vyjet.
    const rt = grid((d) => { d.addNode(900, 16.6 - 0.002, 49.2 + 0.0002); d.ways.push({ id: 900, refs: [900, 1], tags: { highway: 'residential', oneway: 'yes' } }); });
    const at: [number, number] = [16.6 - 0.0018, 49.2 + 0.00018];
    expect(rt.route([P(5, 5), at], 'car', DEFAULT_OPTIONS)[0].length).toBeGreaterThan(900);
    expect(rt.route([at, P(5, 5)], 'car', DEFAULT_OPTIONS)[0].length).toBeGreaterThan(900);
    expect(near(rt.route([P(5, 5), at], 'foot', DEFAULT_OPTIONS)[0].coords.at(-1)!, at)).toBeLessThan(5); // pěšky klidně
  });
  it('cíl v ulici, kam se smí jen zakázaným odbočením, nahradí nejbližší jinou', () => {
    const rt = grid((d) => {
      d.addNode(900, 16.6 - 0.002, 49.2); d.ways.push({ id: 900, refs: [1, 900], tags: { highway: 'residential' } });
      for (const [i, from] of [100, 200].entries()) d.relations.push({ id: i + 1, tags: { type: 'restriction', restriction: 'no_right_turn' }, members: [{ type: 'w', ref: from, role: 'from' }, { type: 'n', ref: 1, role: 'via' }, { type: 'w', ref: 900, role: 'to' }] });
    });
    const at: [number, number] = [16.6 - 0.0015, 49.2];
    expect(near(rt.route([P(5, 5), at], 'car', DEFAULT_OPTIONS)[0].coords.at(-1)!, P(0, 0))).toBeLessThan(3);
    expect(near(rt.route([P(5, 5), at], 'foot', DEFAULT_OPTIONS)[0].coords.at(-1)!, at)).toBeLessThan(3);
  });
  it('auto respektuje zákaz odbočení', () => {
    // Vodorovná 0 -> Svislá 2 vlevo je zakázaná v uzlu (0,2).
    const ban = (d: OsmData) => d.relations.push({ id: 1, tags: { type: 'restriction', restriction: 'no_left_turn' }, members: [{ type: 'w', ref: 100, role: 'from' }, { type: 'n', ref: 3, role: 'via' }, { type: 'w', ref: 202, role: 'to' }] });
    const pts: [number, number][] = [P(0, 0), P(1, 2)];
    const hits = (rt: Router) => { const c = rt.route(pts, 'car', DEFAULT_OPTIONS)[0].coords; const i = c.findIndex((q) => near(q, P(0, 2)) < 1); return i >= 0 && i + 1 < c.length && near(c[i + 1], P(1, 2)) < 1; };
    const only = (d: OsmData) => { d.ways = d.ways.filter((w) => w.id === 100 || w.id === 202 || w.id === 101 || w.id === 203); };
    expect(hits(grid((d) => only(d)))).toBe(true);
    expect(hits(grid((d) => { only(d); ban(d); }))).toBe(false);
  });
  it('chodec nesmí na dálnici a auto na pěšinu', () => {
    const rt = grid((d) => { d.ways.find((w) => w.id === 100)!.tags = { highway: 'motorway' }; d.ways.find((w) => w.id === 101)!.tags = { highway: 'path' }; });
    const foot = rt.route([P(1, 0), P(1, 5)], 'foot', DEFAULT_OPTIONS)[0];
    expect(foot.coords.every((c) => Math.abs(c[1] - 49.201) < 1e-6)).toBe(true);
    const car = rt.route([P(2, 0), P(2, 5)], 'car', DEFAULT_OPTIONS)[0];
    expect(car.coords.every((c) => Math.abs(c[1] - 49.201) > 1e-6 || [0, 1, 2, 3, 4, 5].some((k) => near(c, P(1, k)) < 1))).toBe(true);
  });
  it('zatáčky mají správnou stranu a pojmenování', () => {
    const rt = grid((d) => { d.ways = d.ways.filter((w) => w.id === 100 || w.id === 203); d.ways.push({ id: 300, refs: [4, 5, 6], tags: { highway: 'residential' } }); });
    const [r] = rt.route([P(0, 0), P(4, 3)], 'foot', DEFAULT_OPTIONS);
    const t = r.maneuvers.find((m) => m.turn === 'left');
    expect(t?.street).toBe('Svislá 3');
  });
  it('okruh se vrátí na start a drží délku', () => {
    const rs = grid().loops(P(2, 2), 1500, 'run', DEFAULT_OPTIONS);
    expect(rs.length).toBeGreaterThan(0);
    for (const r of rs) { expect(near(r.coords[0], r.coords.at(-1)!)).toBeLessThan(2); expect(Math.abs(r.length - 1500)).toBeLessThan(700); }
  });
  it('dosah odpovídá trase', () => {
    const rt = grid();
    const t = rt.reach(P(0, 0), [{ lon: P(3, 2)[0], lat: P(3, 2)[1] }, { lon: P(5, 5)[0], lat: P(5, 5)[1] }], DEFAULT_OPTIONS, 500);
    expect(t[0]).toBeCloseTo(rt.route([P(0, 0), P(3, 2)], 'foot', DEFAULT_OPTIONS)[0].duration, -1);
    expect(t[1]).toBe(Infinity);
  });
});

describe('trasa přes dvě stažené oblasti', () => {
  const W: [number, number, number, number] = [16.599, 49.199, 16.6047, 49.206], E: typeof W = [16.6028, 49.199, 16.609, 49.206], area = (bbox: typeof W) => ({ bbox, load: async () => grid() });
  it('naváže na společné cestě a nikde neskočí', async () => {
    const r = await stitch([area(W), area(E)], [P(0, 0), P(4, 5)], 'foot', DEFAULT_OPTIONS), whole = grid().route([P(0, 0), P(4, 5)], 'foot', DEFAULT_OPTIONS)[0];
    expect(Math.abs(r.length - whole.length)).toBeLessThan(5);
    expect(r.maneuvers.filter((m) => m.turn === 'arrive')).toHaveLength(1); expect(r.maneuvers.filter((m) => m.turn === 'depart')).toHaveLength(1);
    for (let i = 1; i < r.time.length; i++) expect(r.time[i]).toBeGreaterThanOrEqual(r.time[i - 1]);
  });
  it('oblasti bez překryvu odmítne srozumitelně, řetěz najde nejkratší', async () => {
    const far: typeof W = [16.7, 49.199, 16.8, 49.206];
    expect(chain([{ bbox: W }, { bbox: far }], P(0, 0), [16.75, 49.2])).toBeNull();
    await expect(stitch([area(W), area(far)], [P(0, 0), [16.75, 49.2]], 'foot', DEFAULT_OPTIONS)).rejects.toThrow(APART);
    expect(chain([{ bbox: W }, { bbox: E }, { bbox: [16.6085, 49.199, 16.71, 49.206] }, { bbox: far }], P(0, 0), [16.75, 49.2])).toEqual([0, 1, 2, 3]);
  });
});
