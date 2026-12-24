import { describe, expect, it } from 'vitest';
import { distance } from '../src/core/geo';
import { compassFrom, metersPerDeg, Precise, type PreciseFix, type RawFix, stepDetector } from '../src/core/precise';
import { declination } from '../src/core/wmm';

const LON = 16.608, LAT = 49.195, [KX, KY] = metersPerDeg(LAT);
/** Opakovatelná náhoda. */
function rng(seed: number) {
  const u = () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 2 ** 32; };
  return () => Math.sqrt(-2 * Math.log(u() || 1e-9)) * Math.cos(2 * Math.PI * u());
}
/** Chyba telefonní GPS: pomalu se měnící (odrazy) + rychlý šum. */
function gpsNoise(seed: number, slow: number, fast: number) {
  const n = rng(seed); let x = n() * slow, y = n() * slow; const k = Math.exp(-1 / 25), s = slow * Math.sqrt(1 - k * k);
  return (): [number, number] => { x = x * k + n() * s; y = y * k + n() * s; return [x + n() * fast, y + n() * fast]; };
}
const at = (x: number, y: number, t: number, p: Partial<RawFix> = {}): RawFix => ({ lon: LON + x / KX, lat: LAT + y / KY, acc: 6, speed: null, heading: null, ele: null, time: 1e12 + t * 1000, ...p });
const err = (f: { lon: number; lat: number }, x: number, y: number) => distance(f.lon, f.lat, LON + x / KX, LAT + y / KY);
const rms = (v: number[]) => Math.sqrt(v.reduce((a, b) => a + b * b, 0) / v.length);

describe('zpřesnění polohy', () => {
  it('chůze: menší chyba a mnohem klidnější stopa než syrová GPS', () => {
    let rawAll = 0, outAll = 0, rawLen = 0, outLen = 0, trueLen = 0;
    for (let s = 1; s <= 20; s++) {
      const p = new Precise(), noise = gpsNoise(s, 2, 2.5), n = rng(s + 99), raw: number[] = [], out: number[] = [];
      let x = 0, y = 0, pr: RawFix | null = null, po: PreciseFix | null = null;
      for (let t = 0; t < 180; t++) {
        const h = t < 60 ? 90 : t < 120 ? 0 : 90; x += 1.4 * Math.sin(h * Math.PI / 180); y += 1.4 * Math.cos(h * Math.PI / 180); trueLen += 1.4;
        const [ex, ey] = noise(), f = at(x + ex, y + ey, t, { speed: Math.max(0, 1.4 + n() * 0.2), heading: (h + n() * 12 + 360) % 360 }), g = p.fix(f, false)!;
        raw.push(err(f, x, y)); out.push(err(g, x, y));
        if (pr && po) { rawLen += distance(pr.lon, pr.lat, f.lon, f.lat); outLen += distance(po.lon, po.lat, g.lon, g.lat); }
        pr = f; po = g;
      }
      rawAll += rms(raw); outAll += rms(out);
    }
    expect(outAll).toBeLessThan(rawAll * 0.85);
    expect(rawLen).toBeGreaterThan(trueLen * 1.8);
    expect(outLen).toBeLessThan(trueLen * 1.12);
  });

  it('stání: průměr je přesnější a značka netančí', () => {
    let rawAll = 0, outAll = 0;
    for (let s = 1; s <= 20; s++) {
      const p = new Precise(), noise = gpsNoise(s, 2, 2.5), raw: number[] = []; let g!: PreciseFix;
      for (let t = 0; t < 180; t++) { const [ex, ey] = noise(), f = at(ex, ey, t, { speed: 0 }); raw.push(err(f, 0, 0)); g = p.fix(f, false)!; }
      expect(g.how).toBe('average'); expect(g.acc).toBeGreaterThan(2); // neslibuje centimetry
      rawAll += rms(raw); outAll += err(g, 0, 0);
    }
    expect(outAll).toBeLessThan(rawAll * 0.5);
  });

  it('odskok u budovy: podle kroků se pokračuje rovně, trvalou změnu přijme', () => {
    const p = new Precise(); let g!: PreciseFix;
    for (let t = 0; t < 20; t++) { p.step(90, 1e12 + t * 1000); p.step(90, 1e12 + t * 1000 + 500); g = p.fix(at(t * 1.5, 0, t, { speed: 1.4, heading: 90 }), false)!; }
    for (let t = 20; t < 23; t++) { p.step(90, 1e12 + t * 1000); p.step(90, 1e12 + t * 1000 + 500); g = p.fix(at(t * 1.5, 30, t, { speed: 1.4, heading: 90, acc: 8 }), false)!; expect(g.how).toBe('steps'); expect(err(g, t * 1.5, 0)).toBeLessThan(5); }
    for (let t = 23; t < 27; t++) { p.motion(1e12 + t * 1000); g = p.fix(at(34, 30, t, { acc: 8 }), false)!; }
    expect(err(g, 34, 30)).toBeLessThan(4);
  });

  it('auto: nezaostává, nepadne na odskok a tunel nevadí', () => {
    const p = new Precise(), noise = gpsNoise(3, 1.5, 1.5); let g!: PreciseFix, x = 0;
    for (let t = 0; t < 60; t++) { x += 25; const [ex, ey] = noise(); g = p.fix(at(x + ex, ey, t, { speed: 25, heading: 90 }), true)!; if (t > 5) expect(err(g, x, 0)).toBeLessThan(9); }
    x += 25; g = p.fix(at(x, 120, 60, { speed: 25, heading: 90 }), true)!; expect(err(g, x, 0)).toBeLessThan(12);
    g = p.fix(at(x + 1500, 0, 120, { speed: 25, heading: 90 }), true)!; expect(err(g, x + 1500, 0)).toBeLessThan(1);
  });

  it('pravoúhlá zatáčka auta a dálnice přes přepočet počátku', () => {
    const p = new Precise(); let g!: PreciseFix, x = 0, y = 0;
    for (let t = 0; t < 400; t++) { const v = t < 285 ? 30 : Math.max(8, 30 - (t - 285) * 2); if (t < 300) x += v; else y += v; g = p.fix(at(x, y, t, { speed: v, heading: t < 300 ? 90 : 0 }), true)!; if (t > 3) expect(err(g, x, y)).toBeLessThan(12); }
    expect(g.heading! < 5 || g.heading! > 355).toBe(true);
  });

  it('pomalý pohyb hlášený jako nula se nezasekne', () => {
    const p = new Precise(); let g!: PreciseFix;
    for (let t = 0; t < 120; t++) g = p.fix(at(t * 0.7, 0, t, { speed: 0 }), false)!;
    expect(err(g, 119 * 0.7, 0)).toBeLessThan(12);
  });

  it('hrubá síťová poloha se zahodí jen dokud je dobrá čerstvá', () => {
    const p = new Precise(); p.fix(at(0, 0, 0), false);
    expect(p.fix(at(300, 0, 2, { acc: 200 }), false)).toBeNull();
    expect(p.fix(at(300, 0, 60, { acc: 200 }), false)).not.toBeNull();
  });

  it('oprava z mapy: posune polohu, jde opakovat a sama vyprší', () => {
    const p = new Precise();
    for (let t = 0; t < 10; t++) p.fix(at(8, 0, t, { speed: 0 }), false);
    expect(p.correct(LON, LAT)).toBe(true);
    let g!: PreciseFix;
    for (let t = 10; t < 20; t++) g = p.fix(at(8, 0, t, { speed: 0 }), false)!;
    expect(err(g, 0, 0)).toBeLessThan(0.1);
    expect(p.correct(LON, LAT + 2 / KY)).toBe(true);
    g = p.fix(at(8, 0, 21, { speed: 0 }), false)!; expect(err(g, 0, 2)).toBeLessThan(0.1);
    expect(p.correct(LON + 500 / KX, LAT)).toBe(false);
    g = p.fix(at(8, 0, 700, { speed: 0 }), false)!; expect(p.corrected).toBe(false); expect(err(g, 8, 0)).toBeLessThan(0.1);
  });
});

describe('kompas a kroky', () => {
  it('deklinace sedí na kontrolní hodnoty WMM2025 (NOAA)', () => {
    const d = new Date(Date.UTC(2025, 0, 1));
    expect(declination(0, 80, d)).toBeCloseTo(1.28, 1);
    expect(declination(120, 0, d)).toBeCloseTo(-0.16, 1);
    expect(declination(240, -80, d)).toBeCloseTo(68.78, 1);
    expect(declination(16.6, 49.2, d)).toBeGreaterThan(4.5); expect(declination(16.6, 49.2, d)).toBeLessThan(6.5);
  });
  it('azimut naležato, svisle i na šířku', () => {
    const near = (a: number, b: number) => expect(Math.abs(((a - b + 540) % 360) - 180)).toBeLessThan(0.01);
    for (const h of [0, 45, 90, 200, 315]) for (const beta of [0, 30, 60, 90]) near(compassFrom(360 - h, beta, 0), h);
    near(compassFrom(0, 0, 0, 90), 90);
  });
  it('počítá kroky, ne klid', () => {
    const d = stepDetector(); let n = 0;
    for (let t = 0; t < 10000; t += 20) if (d(0, 0, 9.81 + 2.5 * Math.sin((2 * Math.PI * t) / 550), t)) n++;
    expect(n).toBeGreaterThan(15); expect(n).toBeLessThan(21);
    const q = stepDetector(); let m = 0;
    for (let t = 0; t < 10000; t += 20) if (q(0.05, 0, 9.8, t)) m++;
    expect(m).toBe(0);
  });
});
