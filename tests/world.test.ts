import { describe, expect, it, vi } from 'vitest';
import { effort, levelOf } from '../src/core/effort';
import { distance, type LonLat } from '../src/core/geo';
import { decodeShape, plansFrom, valhallaRequest, type VResponse } from '../src/core/online';
import { DEFAULT_OPTIONS } from '../src/core/routing/profiles';
import { type LayerState, LAYER_DEFS } from '../src/map/layers';
import { PALETTE, withColors } from '../src/map/theme';
import { onlineSearch, photonHits } from '../src/worker/online';
import { grid } from './router.test';

const encode = (pts: LonLat[]) => {
  let la = 0, lo = 0;
  const one = (v: number) => { let n = v < 0 ? ~(v << 1) : v << 1, s = ''; while (n >= 32) { s += String.fromCharCode((32 | (n & 31)) + 63); n >>= 5; } return s + String.fromCharCode(n + 63); };
  return pts.map(([x, y]) => { const X = Math.round(x * 1e6), Y = Math.round(y * 1e6), s = one(Y - la) + one(X - lo); la = Y; lo = X; return s; }).join('');
};
const A: LonLat[] = [[151.2, -33.86], [151.2, -33.861], [151.201, -33.861]], B: LonLat[] = [[151.201, -33.861], [151.203, -33.861]];
const m = (type: number, time: number, a: number, b: number, more = {}) => ({ type, time, begin_shape_index: a, end_shape_index: b, ...more });
const answer: VResponse = { trip: { legs: [
  { shape: encode(A), maneuvers: [m(1, 60, 0, 1, { street_names: ['George Street'] }), m(15, 40, 1, 2, { street_names: ['A4'] }), m(4, 0, 2, 2)] },
  { shape: encode(B), maneuvers: [m(1, 30, 0, 1), m(4, 0, 1, 1)] }] } };

describe('trasa z internetu', () => {
  it('rozbalí čáru i na jižní polokouli', () => { expect(decodeShape(encode(A))).toEqual(A); });
  it('složí úseky do jedné trasy s pokyny a časy', () => {
    const [{ route: r }] = plansFrom(answer, 'car', null);
    expect(r.coords.length).toBe(4);
    expect(r.duration).toBe(130);
    expect(r.time).toEqual([0, 60, 100, 130]);
    expect(r.length).toBeCloseTo(distance(...A[0], ...A[1]) + distance(...A[1], ...B[1]), 0);
    expect(r.maneuvers.map((x) => x.turn)).toEqual(['depart', 'left', 'arrive']);
    expect(r.maneuvers[1].text).toBe('Odbočte vlevo na A4');
    expect(r.maneuvers[1].at).toBeCloseTo(r.dist[1], 3);
  });
  it('chybu serveru řekne česky', () => { expect(() => plansFrom({ error_code: 442 }, 'foot', null)).toThrow(/nevede/); });
  it('přenese volby uživatele', () => {
    const q = valhallaRequest(A, 'bike', { ...DEFAULT_OPTIONS, goal: 'easy' }, 2);
    expect(q.costing_options.bicycle).toMatchObject({ use_hills: 0, cycling_speed: 18 });
    expect(q.alternates).toBe(0);
  });
  it('nečitelné písmo vymění za anglické názvy, české nechá', async () => {
    const seen: string[] = [], names: Record<string, string> = { jp: '渋谷駅', cz: 'Říčany' };
    vi.stubGlobal('fetch', async (u: URL) => { seen.push(u.search); const en = u.searchParams.get('lang') === 'en'; return { ok: true, json: async () => ({ features: [{ geometry: { coordinates: [1, 1] }, properties: { name: en ? 'Shibuya Station' : names[u.searchParams.get('q')!] } }] }) }; });
    expect((await onlineSearch('jp', null))[0].name).toBe('Shibuya Station');
    expect((await onlineSearch('cz', null))[0].name).toBe('Říčany');
    expect(seen.length).toBe(3);
    vi.unstubAllGlobals();
  });
  it('výsledky hledání přeloží a neopakuje', () => {
    const f = (name: string | undefined, lon: number, p = {}) => ({ geometry: { coordinates: [lon, 35.6] as [number, number] }, properties: { name, country: 'Japonsko', ...p } });
    const h = photonHits({ features: [f('Shibuya', 139.7, { osm_key: 'railway', osm_value: 'station' }), f('Shibuya', 139.7005), f(undefined, 139.8, { street: 'Dogenzaka', housenumber: '2' }), f(undefined, 1)] }, null);
    expect(h.map((x) => [x.name, x.kind])).toEqual([['Shibuya', 'station'], ['Dogenzaka 2', 'address']]);
  });
});

describe('délka, čas a obtížnost', () => {
  it('stoupání se počítá jako kilometry navíc', () => {
    expect(effort('foot', 10000, 500)).toBe(15);
    expect([levelOf('foot', 5000, 50), levelOf('foot', 12000, 200), levelOf('foot', 15000, 900), levelOf('car', 9e5, 0)]).toEqual([1, 2, 3, null]);
    expect(levelOf('bike', 25000, 50)).toBe(1);
  });
  const P = (r: number, c: number): LonLat => [16.6 + c * 0.0015, 49.2 + r * 0.001];
  it('nejkratší trasa není delší než vyvážená', () => {
    const rt = grid((d) => { d.ways.push({ id: 900, refs: [1, 56], tags: { highway: 'secondary' } }); }), go = (goal: 'best' | 'short') => rt.route([P(0, 0), P(5, 5)], 'foot', { ...DEFAULT_OPTIONS, goal })[0].length;
    expect(go('short')).toBeLessThan(go('best') - 50);
  });
  it('okruh podle času se do něj vejde', () => {
    const r = grid().loops(P(2, 2), 900, 'foot', DEFAULT_OPTIONS, 0, 'time');
    expect(r[0].duration).toBeGreaterThan(600); expect(r[0].duration).toBeLessThan(1200);
  });
});

describe('vlastní barvy mapy', () => {
  it('na slunci drží kontrast, v noci jen přibarví, ve dne platí přesně', () => {
    const c = { forest: '#00ff00', text: '#ffff00' };
    expect(withColors(PALETTE.sun, 'sun', c)).toBe(PALETTE.sun);
    expect(withColors(PALETTE.day, 'day', c).forest).toBe('#00ff00');
    expect(withColors(PALETTE.day, 'day', c).text).not.toBe('#ffff00');
    const n = withColors(PALETTE.night, 'night', c).forest;
    expect(n).not.toBe('#00ff00'); expect(n).not.toBe(PALETTE.night.forest);
  });
  it('styl je platný i s jinou velikostí popisků', async () => {
    Object.assign(globalThis, { document: { baseURI: 'http://x/' } });
    const { buildStyle } = await import('../src/map/style'), { validateStyleMin } = await import('@maplibre/maplibre-gl-style-spec');
    const layers = Object.fromEntries(Object.keys(LAYER_DEFS).map((k) => [k, true])) as LayerState;
    for (const theme of ['day', 'night', 'sun'] as const) expect(validateStyleMin(buildStyle({ theme, mode: 'bike', layers, levels: ['main', 'roads', 'full'], version: '1', accent: '#1e7a4a', look: { colors: { path: '#123456' }, ways: 1.5, text: 1.4 } }))).toEqual([]);
  });
});
