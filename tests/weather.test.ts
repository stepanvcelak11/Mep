import { describe, expect, it } from 'vitest';
import { contrast, onColor, readable } from '../src/core/color';
import { routeFromCoords } from '../src/core/plan';
import { cellCenter, cellsFor, cellKey, headline, outlook, parseForecast, requestUrl, spotsOf } from '../src/core/weather';

const T0 = Date.UTC(2026, 5, 1, 10, 0), Q = 900;
/** Hodina chůze na východ od Brna. */
const plan = { route: routeFromCoords(Array.from({ length: 51 }, (_, i) => [16.6 + i * 0.00137, 49.2, 200] as [number, number, number]), 'foot', 5, false) };
const reply = (keys: string[], rain: (q: number) => number, extra: { code?: number; prob?: number | null } = {}) => {
  const time = Array.from({ length: 96 }, (_, i) => T0 / 1000 - 3600 + i * Q), h = Array.from({ length: 24 }, (_, i) => T0 / 1000 - 3600 + i * 3600);
  const one = { minutely_15: { time, precipitation: time.map((_, i) => rain(i - 4)), weather_code: time.map((_, i) => (rain(i - 4) ? extra.code ?? 61 : 1)), temperature_2m: time.map(() => 14.4), wind_gusts_10m: time.map(() => 30) }, hourly: { time: h, precipitation_probability: h.map(() => (extra.prob === undefined ? 80 : extra.prob)) } };
  return Object.values(parseForecast(keys.length === 1 ? one : keys.map(() => one), keys, T0));
};

describe('hlídač počasí', () => {
  const spots = spotsOf(plan, T0), keys = cellsFor(spots);
  it('trasa trvá hodinu, za půl hodiny má pršet', () => {
    expect(spots[spots.length - 1].t - T0).toBeGreaterThan(55 * 60000);
    // Čtvrthodiny končící 10:45 a 11:00 mokré → prší od 10:30.
    const o = outlook(spots, reply(keys, (q) => (q === 3 || q === 4 ? 0.8 : 0)))!;
    expect(o.kind).toBe('rain'); expect(headline(o, T0)).toMatch(/^Za (30|35) min začne pršet$/);
    expect(o.atKm).toBeGreaterThan(2); expect(o.atKm).toBeLessThan(3.2); expect(o.strength).toBe('střední'); expect(o.prob).toBe(80);
    expect(o.better).toBe(T0 + 5 * Q * 1000); // čtvrthodina končící v 11:00 je ještě mokrá
  });
  it('sucho, malá pravděpodobnost, bouřka, chybějící data', () => {
    expect(outlook(spots, reply(keys, () => 0))!.kind).toBe('dry');
    expect(outlook(spots, reply(keys, () => 0.3, { prob: 10 }))!.kind).toBe('dry');
    const s = outlook(spots, reply(keys, (q) => (q >= 2 ? 2 : 0), { code: 95 }))!; expect(s.kind).toBe('storm'); expect(s.better).toBeNull();
    expect(outlook(spots, reply(keys, () => 0.3, { prob: null }))!.kind).toBe('rain');
    expect(outlook(spots, [])).toBeNull();
    expect(outlook(spotsOf(plan, T0 + 5 * 86400000), reply(keys, () => 0))).toBeNull();
  });
  it('déšť během jízdy MHD nevadí, na začátku hlásí hned', () => {
    const cells = reply(keys, () => 1), len = plan.route.length;
    expect(outlook(spotsOf({ ...plan, rides: [[-10, len + 10]] }, T0), cells)!.kind).toBe('dry');
    expect(headline(outlook(spots, cells)!, T0)).toBe('Na začátku cesty prší');
  });
  it('uprostřed cesty počítá jen zbytek', () => {
    const half = spotsOf(plan, T0, plan.route.length / 2);
    expect(half[half.length - 1].t - T0).toBeLessThan(35 * 60000);
  });
  it('dotaz posílá jen středy čtverců a u dlouhé trasy nejvýš 12', () => {
    const long = Array.from({ length: 300 }, (_, i) => ({ at: i, t: T0, lon: 10 + i * 0.05, lat: 50, dry: false }));
    expect(cellsFor(long)).toHaveLength(12);
    const url = requestUrl(['984,332']); expect(url).toContain('latitude=49.2&longitude=16.6&'); expect(cellCenter(cellKey(16.61234, 49.19567))).toEqual([16.6, 49.2]);
  });
});

it('každá zvolená barva má čitelný text', () => {
  for (const c of ['#c9302c', '#e0b000', '#ffffff', '#000000', '#2b3338', '#7a7a7a', '#808080', '#00ff00', '#1f5fbf']) {
    expect(contrast(onColor(c), c)).toBeGreaterThanOrEqual(4.5);
    for (const bg of ['#ffffff', '#161b1e']) expect(contrast(readable(c, bg, 4.6), bg)).toBeGreaterThanOrEqual(4.6);
  }
});
