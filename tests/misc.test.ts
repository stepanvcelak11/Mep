import { OsmData } from '../src/core/osm';
import { buildSearch, SearchIndex } from '../src/core/search';
import { describe, expect, it } from 'vitest';
import { parseGpx, writeGpx } from '../src/core/gpx';
import { joinRoutes, routeFromCoords } from '../src/core/plan';
import { duskOn, matchRoute, sunTimes, timeAt } from '../src/core/tracker';
import { classifyRoad, F } from '../src/core/tags';

describe('GPX', () => {
  it('zápis a čtení se shodují', () => {
    const g = parseGpx(writeGpx({ name: 'Špilberk & <okolí>', coords: [[16.6, 49.19, 280], [16.601, 49.191, 285.5]], times: [1e12, 1e12 + 5000], points: [{ name: 'Pítko "U Lva"', lon: 16.5, lat: 49.1 }] }));
    expect(g.tracks[0]).toEqual({ name: 'Špilberk & <okolí>', kind: 'trk', coords: [[16.6, 49.19, 280], [16.601, 49.191, 285.5]], times: [1e12, 1e12 + 5000], starts: [] });
    expect(g.points).toEqual([{ name: 'Pítko "U Lva"', lon: 16.5, lat: 49.1 }]);
  });
  it('cizí formáty: CDATA, samouzavírací body, prohozené atributy', () => {
    const g = parseGpx('<gpx><rte><name><![CDATA[A & B]]></name><rtept lon="1" lat="2"/><rtept lon="1.1" lat=\'2.1\'></rtept></rte></gpx>');
    expect(g.tracks[0]).toMatchObject({ name: 'A & B', kind: 'rte', coords: [[1, 2, null], [1.1, 2.1, null]] });
    expect(() => parseGpx('<html/>')).toThrow();
  });
});

describe('sledování trasy', () => {
  const line = (pts: [number, number][]) => routeFromCoords(pts.map(([x, y]) => [x, y, 0]), 'foot', 5, false);
  it('tam a zpět po stejné cestě nepřeskočí', () => {
    const r = line([[16.6, 49.2], [16.62, 49.2], [16.6, 49.2]]);
    const a = matchRoute(r, 16.605, 49.2, null); expect(a.along).toBeLessThan(r.length / 2);
    const b = matchRoute(r, 16.61, 49.2, r.length * 0.75); expect(b.along).toBeCloseTo(r.length * 0.75, -1);
  });
  it('okruh začíná na začátku', () => { const r = line([[16.6, 49.2], [16.61, 49.2], [16.61, 49.21], [16.6, 49.2]]); expect(matchRoute(r, 16.6, 49.2, null).along).toBe(0); });
  it('pozná sejití z trasy', () => { const r = line([[16.6, 49.2], [16.62, 49.2]]); expect(matchRoute(r, 16.605, 49.202, 300).off).toBeGreaterThan(200); });
  it('čas a navázání tras', () => {
    const r = joinRoutes([line([[16.6, 49.2], [16.61, 49.2]]), line([[16.61, 49.2], [16.62, 49.2]])]);
    expect(r.maneuvers.length).toBe(1); expect(r.maneuvers[0].at).toBeCloseTo(r.length); expect(timeAt(r, r.length / 2)).toBeCloseTo(r.duration / 2, 0);
  });
});
it('slunce v Brně 21. 6.', () => {
  const s = sunTimes(Date.UTC(2026, 5, 21, 12), 16.6, 49.2)!;
  expect(new Date(s.rise).toISOString().slice(11, 15)).toBe('02:4'); expect(new Date(s.set).toISOString().slice(11, 14)).toBe('19:');
});
it('přístup na cesty', () => {
  const f = (t: Record<string, string>) => classifyRoad(t)!.flags;
  expect(f({ highway: 'track' }) & (F.CAR_F | F.CAR_B)).toBe(0);
  expect(f({ highway: 'residential', oneway: 'yes', 'oneway:bicycle': 'no' }) & (F.CAR_B | F.BIKE_B)).toBe(F.BIKE_B);
  expect(f({ highway: 'service', access: 'private' }) & (F.CAR_F | F.FOOT)).toBe(0);
  expect(f({ highway: 'footway', bicycle: 'yes' }) & F.BIKE_F).toBe(F.BIKE_F);
  expect(f({ highway: 'service', access: 'no', foot: 'yes' }) & F.FOOT).toBe(F.FOOT);
  expect(f({ route: 'ferry', motor_vehicle: 'yes' }) & F.CAR_B).toBe(F.CAR_B);
});

it('soumrak cestou', () => {
  const noon = Date.UTC(2026, 11, 24, 12), r = { coords: [[16.6, 49.2, 0], [16.7, 49.2, 0]] as [number, number, number][], dist: [0, 10000], time: [0, 7200], duration: 7200 };
  const long = { ...r, dist: [0, 5000, 10000], time: [0, 9000, 18000], duration: 18000 };
  expect(duskOn(r, noon)).toBeNull(); // hotovo za světla
  const d = duskOn(long, noon)!; expect(d.along).toBe(10000); expect(new Date(d.time).getUTCHours()).toBe(15);
  expect(duskOn(long, noon + 8 * 3600000)).toBeNull(); // vyráží už potmě
});

it('poblízku: nejbližší místa daného druhu a hledání podle druhu', () => {
  const d = new OsmData(); let id = 1;
  const add = (dx: number, tags: Record<string, string>) => d.addNode(id++, 16.6 + dx, 49.2, tags);
  add(0, { place: 'town', name: 'Ves' }); add(0.02, { amenity: 'pharmacy', name: 'U Anděla' }); add(0.01, { amenity: 'pharmacy' }); add(0.005, { amenity: 'restaurant', name: 'Na Růžku' }); add(0.001, { amenity: 'cafe' }); add(0.003, { shop: 'bakery', name: 'Pekárna' }); add(0.9, { amenity: 'pharmacy', name: 'Daleko' }); add(0.001, { shop: 'shoes', name: 'Boty' });
  const s = SearchIndex.decode(buildSearch(d, [], false));
  expect(s.nearby(['pharmacy'], [16.6, 49.2]).map((h) => h.name)).toEqual(['Lékárna', 'U Anděla']);
  expect(s.nearby(['food'], [16.6, 49.2]).map((h) => h.name)).toEqual(['Na Růžku']);
  expect(s.nearby(['shop'], [16.6, 49.2])).toHaveLength(1);
  expect(s.find('lékárna', [16.6, 49.2]).map((h) => h.name)).toContain('U Anděla');
  expect(s.find('lékárna ves', [16.6, 49.2])).toHaveLength(2);
});
