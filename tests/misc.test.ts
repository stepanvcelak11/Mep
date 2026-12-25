import { VectorTile } from '@mapbox/vector-tile';
import { fromVectorTileJs } from '@maplibre/vt-pbf';
import { PbfReader } from 'pbf';
import { fromOpenMapTiles, translate } from '../src/map/openmap';
import { grid } from '../tools/grid';
import { distance, inBBox } from '../src/core/geo';
import { readFileSync } from 'node:fs';
import { decodePlaces, encodePlaces } from '../src/core/places';
import { ROAD } from '../src/core/tags';
import { streetPhrase } from '../src/core/routing/streets';
import { OsmData } from '../src/core/osm';
import { buildSearch, SearchIndex } from '../src/core/search';
import { describe, expect, it } from 'vitest';
import { modeOf, parseGpx, parseTracks, writeGpx } from '../src/core/gpx';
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

describe('pokyny česky', () => {
  it('skloňuje názvy ulic', () => {
    const on = (n: string, cls: number = ROAD.residential) => [streetPhrase(n, cls), streetPhrase(n, cls, true)];
    expect(on('Pekařská')).toEqual(['na Pekařskou', 'po Pekařské']);
    expect(on('Husova')).toEqual(['na Husovu', 'po Husově']);
    expect(on('Údolní')).toEqual(['na Údolní', 'po Údolní']);
    expect(on('Cejl')).toEqual(['do ulice Cejl', 'ulicí Cejl']);
    expect(on('U Nemocnice')).toEqual(['do ulice U Nemocnice', 'ulicí U Nemocnice']);
    expect(on('Dominikánské náměstí')).toEqual(['na Dominikánské náměstí', 'po Dominikánském náměstí']);
    expect(on('Mendlovo náměstí')[1]).toBe('po Mendlově náměstí');
    expect(on('náměstí Svobody')).toEqual(['na náměstí Svobody', 'po náměstí Svobody']);
    expect(on('Vinohradská třída')).toEqual(['na Vinohradskou třídu', 'po Vinohradské třídě']);
    expect(on('třída Kpt. Jaroše')).toEqual(['na třídu Kpt. Jaroše', 'po třídě Kpt. Jaroše']);
    expect(on('Zelný trh')).toEqual(['na Zelný trh', 'přes Zelný trh']);
    expect(on('Naučná stezka Bobrava', ROAD.path)).toEqual(['na Naučnou stezku Bobrava', 'po Naučné stezce Bobrava']);
    expect(on('Singletrail Jelenice', ROAD.path)[0]).toBe('na trasu Singletrail Jelenice');
    expect(on('Städtle')[0]).toBe('do ulice Städtle');
  });
  it('na hlavních tazích říká číslo', () => {
    expect(streetPhrase('42\tVMO Brno, MÚK Svitavská radiála', ROAD.trunk, true)).toBe('po silnici 42');
    expect(streetPhrase('D1\tBrněnská', ROAD.motorway)).toBe('na D1');
    expect(streetPhrase('373\tJedovnická', ROAD.secondary)).toBe('na Jedovnickou');
    expect(streetPhrase('602;523\t', ROAD.secondary)).toBe('na silnici 602');
  });
});

describe('přehled měst v aplikaci', () => {
  it('kódování zachová polohu na 100 m', () => {
    const rows = [{ kind: 'village' as const, name: 'Lhota', lon: 15.1234, lat: 49.9876 }, { kind: 'city' as const, name: 'Vídeň', lon: 16.3725, lat: 48.2083 }, { kind: 'city' as const, name: 'Reykjavík', lon: -21.9422, lat: 64.146 }];
    const ix = decodePlaces(encodePlaces(rows));
    for (const r of rows) { const h = ix.find(r.name, null)[0]; expect([h.name, h.kind]).toEqual([r.name, r.kind]); expect(distance(h.lon, h.lat, r.lon, r.lat)).toBeLessThan(80); }
  });
  it('zahraniční město najde i pod místním jménem', () => {
    const ix = decodePlaces(encodePlaces([{ kind: 'city', name: 'Vídeň', lon: 16.37, lat: 48.21, local: 'Wien' }, { kind: 'town', name: 'Wieniawa', lon: 20.8, lat: 51.4 }]));
    expect(ix.find('wien', null)[0]).toMatchObject({ name: 'Vídeň', context: 'Wien' });
    expect(ix.find('viden', null)[0]).toMatchObject({ name: 'Vídeň', context: '' });
  });
  it('najde bez diakritiky česká i evropská města', () => {
    const ix = decodePlaces(readFileSync(new URL('../src/core/places.txt', import.meta.url), 'utf8'));
    const at = (q: string) => { const h = ix.find(q, [16.6, 49.2])[0]; return [h?.name, Math.round(h?.lon), Math.round(h?.lat)]; };
    expect(at('trebic')).toEqual(['Třebíč', 16, 49]); expect(at('pariz')).toEqual(['Paříž', 2, 49]); expect(at('viden')).toEqual(['Vídeň', 16, 48]);
  });
});

describe('soubory z jiných aplikací', () => {
  it('KML: čára, záznam s časem i bod', () => {
    const g = parseTracks(`<?xml version="1.0"?><kml xmlns="http://www.opengis.net/kml/2.2"><Document><name>Mapa</name>
      <Placemark><name>Výlet &amp; zpět</name><LineString><coordinates>16.6,49.2,300 16.61,49.21,310
      16.62,49.22</coordinates></LineString></Placemark>
      <Placemark><name>Chata</name><Point><coordinates>16.5,49.1,0</coordinates></Point></Placemark>
      <Placemark><gx:Track><when>2026-05-01T08:00:00Z</when><when>2026-05-01T08:01:00Z</when><gx:coord>16 49 200</gx:coord><gx:coord>16.001 49 201</gx:coord></gx:Track></Placemark></Document></kml>`);
    expect(g.tracks[0]).toMatchObject({ name: 'Výlet & zpět', coords: [[16.6, 49.2, 300], [16.61, 49.21, 310], [16.62, 49.22, null]] });
    expect(g.tracks[1].times).toEqual([Date.UTC(2026, 4, 1, 8), Date.UTC(2026, 4, 1, 8, 1)]);
    expect(g.points).toEqual([{ name: 'Chata', lon: 16.5, lat: 49.1 }]);
  });
  it('TCX z hodinek přeskočí body bez polohy', () => {
    const p = (la: string, t: string) => `<Trackpoint><Time>${t}</Time>${la && `<Position><LatitudeDegrees>${la}</LatitudeDegrees><LongitudeDegrees>16.6</LongitudeDegrees></Position>`}<AltitudeMeters>250.5</AltitudeMeters></Trackpoint>`;
    const g = parseTracks(`<TrainingCenterDatabase xmlns="x"><Activities><Activity Sport="Running"><Lap><Track>${p('49.2', '2026-05-01T08:00:00Z')}${p('', '2026-05-01T08:00:30Z')}${p('49.201', '2026-05-01T08:01:00Z')}</Track></Lap></Activity></Activities></TrainingCenterDatabase>`);
    expect(g.tracks[0]).toMatchObject({ mode: 'run', coords: [[16.6, 49.2, 250.5], [16.6, 49.201, 250.5]] });
  });
  it('pozná druh pohybu', () => { expect(['running', 'cycling', 'hiking', 'Biking', 'other', 'driving'].map(modeOf)).toEqual(['run', 'bike', 'foot', 'bike', undefined, 'car']); });
  it('GPX s typem', () => { expect(parseTracks('<gpx><trk><name>a</name><type>cycling</type><trkseg><trkpt lat="1" lon="2"/><trkpt lat="1.1" lon="2"/></trkseg></trk></gpx>').tracks[0].mode).toBe('bike'); });
  it('nesmysl odmítne', () => { expect(() => parseTracks('<html/>')).toThrow(); expect(() => parseTracks('<kml><Document/></kml>')).toThrow(); });
});
describe('překlepy v hledání', () => {
  it('odpustí jedno až dvě písmena', () => {
    const ix = decodePlaces(readFileSync(new URL('../src/core/places.txt', import.meta.url), 'utf8')), f = (q: string) => ix.fuzzy(q, [16.6, 49.2])[0]?.name;
    expect(f('olomuoc')).toBe('Olomouc'); expect(f('salzburg')).toBe('Salcburk'); expect(f('xyzqwv')).toBeUndefined(); expect(f('ab')).toBeUndefined();
  });
});

describe('mapa Evropy z internetu', () => {
  it('přeloží prvky OpenMapTiles do vrstev našeho stylu', () => {
    expect(translate('transportation', { class: 'minor' })).toEqual(['road', { k: 'residential' }]);
    expect(translate('transportation', { class: 'path', subclass: 'steps' })).toEqual(['road', { k: 'steps' }]);
    expect(translate('transportation', { class: 'path', subclass: 'platform' })).toBeNull();
    expect(translate('transportation', { class: 'primary', ramp: 1, brunnel: 'tunnel', oneway: -1 })).toEqual(['road', { k: 'primary', ln: 1, tn: 1, ow: -1 }]);
    expect(translate('transportation_name', { class: 'minor', name: 'Hauptstraße', ref: 'x' })).toEqual(['road', { k: 'name', n: 'Hauptstraße' }]);
    expect(translate('place', { class: 'city', name: 'Wien', 'name:cs': 'Vídeň', rank: 2 })).toEqual(['place', { k: 'city', n: 'Vídeň', rank: 1, pop: 98 }]);
    expect(translate('housenumber', { housenumber: '12' })).toEqual(['house', { n: '12' }]);
    expect(translate('boundary', {})).toBeNull();
  });
  it('dlaždice má podklad a geometrii v původních souřadnicích', () => {
    const src = fromVectorTileJs({ layers: { building: { name: 'building', version: 2, extent: 4096, length: 1, feature: () => ({ id: undefined, type: 3, extent: 4096, properties: {}, loadGeometry: () => [[{ x: 10, y: 10 }, { x: 60, y: 10 }, { x: 60, y: 60 }, { x: 10, y: 10 }]] }) as never } } });
    const l = new VectorTile(new PbfReader(fromOpenMapTiles(src))).layers;
    expect(Object.keys(l).sort()).toEqual(['building', 'ground']);
    expect(l.building.feature(0).loadGeometry()[0][1]).toMatchObject({ x: 60, y: 10 });
  });
});
describe('díly Česka', () => {
  it('pokrývají každou obec a sousední se překrývají', async () => {
    const g = grid(), x = decodePlaces(readFileSync('src/core/places.txt', 'utf8'));
    for (const q of ['Třebíč', 'Aš', 'Znojmo', 'Jablunkov', 'Varnsdorf', 'Vyšší Brod', 'Telč', 'Mikulov']) { const h = x.find(q, [15.5, 49.8], 1)[0]; expect(g.some((c) => inBBox(c.bbox, h.lon, h.lat)), q).toBe(true); }
    const a = g.find((c) => c.id === 'cz-g4')!, b = g.find((c) => c.id === 'cz-h4')!;
    expect(a.bbox[2] - b.bbox[0]).toBeCloseTo(0.024, 3);
  });
});
