import { fillGaps, findGaps } from '../src/core/gaps';
import { describe, expect, it } from 'vitest';
import { parseGpx, writeGpx } from '../src/core/gpx';
import { calendarEvent, segmentStarts, splitAt, summarize, trackStats } from '../src/core/stats';

const LAT = 49.2, K = 111320 * Math.cos((LAT * Math.PI) / 180) * 1.0011;
/** Stopa po 5 s zadanou rychlostí; druhý prvek = pauza v sekundách po bodu. */
function track(parts: { v: number; s: number; pause?: number; climb?: number }[]) {
  const c: [number, number, number][] = [[16.6, LAT, 200]], t = [1e12];
  for (const p of parts) {
    for (let i = 0; i < p.s / 5; i++) { const l = c[c.length - 1]; c.push([l[0] + (p.v * 5) / K, LAT, l[2] + ((p.climb ?? 0) * 5) / p.s]); t.push(t[t.length - 1] + 5000); }
    if (p.pause) { const l = c[c.length - 1]; c.push([l[0] + 4 / K, LAT, l[2]]); t.push(t[t.length - 1] + p.pause * 1000); }
  }
  return { c, t };
}
describe('statistiky', () => {
  it('běh s pauzou: vzdálenost, čas v pohybu, tempo, kilometry, nejrychlejší kilometr', () => {
    const { c, t } = track([{ v: 3, s: 600, pause: 300, climb: 50 }, { v: 4, s: 600, climb: -20 }]), s = trackStats(c, t)!;
    expect(s.length).toBeGreaterThan(4170); expect(s.length).toBeLessThan(4240);
    expect(s.total).toBe(1500); expect(s.moving).toBeGreaterThan(1198); expect(s.moving).toBeLessThan(1206); expect(s.paused).toBeGreaterThan(290);
    expect(s.avg).toBeCloseTo(3.5, 1); expect(s.max).toBeCloseTo(4, 1);
    expect(s.splits).toHaveLength(5); expect(s.splits[0].time).toBeCloseTo(333, -1); expect(s.splits[3].time).toBeCloseTo(250, -1);
    expect(s.splits.reduce((a, x) => a + x.time, 0)).toBeCloseTo(s.moving, 3);
    expect(s.best).toHaveLength(1); expect(s.best[0].time).toBeCloseTo(250, -1);
    expect(s.up).toBeGreaterThan(46); expect(s.up).toBeLessThan(51); expect(s.hi).toBeCloseTo(250, 0);
    expect(Math.max(...s.speeds)).toBeLessThan(4.3);
  });
  it('prázdná, krátká nebo rozbitá stopa nespadne', () => {
    expect(trackStats([], [])).toBeNull(); expect(trackStats([[1, 2, null]], [1])).toBeNull();
    expect(trackStats([[1, 2, null], [1, 2, null]], [1, 1])).toBeNull(); expect(trackStats([[1, 2, null], [1.1, 2, null]], [1])).toBeNull();
  });
  it('souhrny po týdnu, měsíci a roce sedí na místní dny', () => {
    const now = new Date(2026, 11, 24, 15).getTime(), at = (m: number, d: number, h = 12) => ({ created: new Date(2026, m, d, h).getTime(), length: 1000, up: 10, duration: 600 });
    const l = [at(11, 21, 0), at(11, 24), at(11, 24), at(11, 20, 23), at(5, 1), { ...at(0, 1), created: new Date(2025, 11, 31, 23, 59).getTime() }];
    const w = summarize(l, 'week', now); expect(w.count).toBe(3); expect(w.bars.map((b) => b.count)).toEqual([1, 0, 0, 2, 0, 0, 0]);
    expect(summarize(l, 'week', now, 1).bars[6].count).toBe(1);
    const m = summarize(l, 'month', now); expect(m.count).toBe(4); expect(m.bars).toHaveLength(31);
    const y = summarize(l, 'year', now); expect(y.count).toBe(5); expect(y.bars[11].length).toBe(4000);
    const a = summarize(l, 'all', now); expect(a.count).toBe(6); expect(a.bars.map((b) => b.label)).toEqual(['2025', '2026']);
    expect(summarize([], 'all', now).length).toBe(0);
  });
  it('událost do kalendáře', () => {
    const e = calendarEvent({ id: 'x', name: 'Děvín, okruh; test', start: Date.UTC(2026, 5, 1, 7), duration: 7200, note: 'a\nb' }, 0);
    expect(e).toContain('DTSTART:20260601T070000Z\r\nDTEND:20260601T090000Z'); expect(e).toContain('SUMMARY:Děvín\\, okruh\\; test'); expect(e).toContain('TRIGGER:-PT1H');
  });
});

it('oblast stažená po dílech nemá zdvojené prvky', async () => {
  const { overpassReader } = await import('../src/core/osm'), { splitBBox } = await import('../src/core/geo');
  const n = (id: number) => ({ type: 'node' as const, id, lat: 49, lon: 16 + id / 1000, tags: { amenity: 'bench' } }), w = { type: 'way' as const, id: 9, nodes: [1, 2], tags: { highway: 'path' } };
  const r = overpassReader(); r.add({ elements: [n(1), n(2), w] }); r.add({ elements: [n(2), n(3), w] });
  expect(r.data.nodes).toHaveLength(3); expect(r.data.ways).toHaveLength(1); expect(r.data.line(r.data.ways[0])).toHaveLength(2);
  expect(splitBBox([0, 0, 4, 2], 2)).toEqual([[0, 0, 2, 1], [2, 0, 4, 1], [0, 1, 2, 2], [2, 1, 4, 2]]);
});

it('pauza s přejezdem jinam nepřidá kilometry a přežije GPX', () => {
  const a = track([{ v: 3, s: 600 }]), b = track([{ v: 3, s: 600 }]);
  const c = [...a.c, ...b.c.map((p) => [p[0] + 0.5, p[1], p[2]] as [number, number, number])], t = [...a.t, ...b.t.map((x) => x + 2400000)], starts = [a.c.length];
  const s = trackStats(c, t, 1000, starts)!;
  expect(s.length).toBeGreaterThan(3550); expect(s.length).toBeLessThan(3650); expect(s.moving).toBeCloseTo(1200, -1); expect(s.max).toBeLessThan(3.3); expect(s.paused).toBeGreaterThan(1700);
  expect(segmentStarts(splitAt(c, starts))).toEqual(starts);
  const g = parseGpx(writeGpx({ name: 'x', coords: c, times: t, starts })).tracks[0];
  expect(g.starts).toEqual(starts); expect(g.coords).toHaveLength(c.length);
});

describe('výpadky GPS', () => {
  type C = [number, number, number | null];
  const a: C = [16.6, 49.2, 200], b: C = [16.601, 49.2, 200], c: C = [16.606, 49.2, 210], d: C = [16.607, 49.2, 210];
  const segs = [[a, b, c, d]], times = [0, 60000, 660000, 720000];
  const way = (len: number) => ({ coords: [[16.601, 49.2, 200], [16.603, 49.201, 230], [16.606, 49.2, 210]] as [number, number, number][], time: [0, 100, 200], length: len, hasElevation: true });
  it('najde dlouhou mezeru, pauzu ne', () => {
    expect(findGaps(segs, times).map((g) => g.time)).toEqual([600]);
    expect(findGaps([[a, b], [c, d]], times)).toEqual([]);
  });
  it('doplní uvěřitelnou cestu a rozpočítá čas', async () => {
    const r = await fillGaps(segs, times, 'foot', async () => way(430));
    expect(r.filled).toBe(1); expect(r.coords[0]).toHaveLength(5); expect(r.times).toEqual([0, 60000, 360000, 660000, 720000]);
    expect(r.length).toBeGreaterThan(520); expect(r.up).toBe(30);
  });
  it('nesmyslnou zajížďku ani chybějící cestu nedoplní', async () => {
    for (const w of [way(5000), null]) { const r = await fillGaps(segs, times, 'foot', async () => w); expect([r.filled, r.left]).toEqual([0, 1]); expect(r.coords).toEqual(segs); expect(r.times).toEqual(times); }
  });
});
