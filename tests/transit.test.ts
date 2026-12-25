import { nextRide, type Plan, stopsLeft } from '../src/core/plan';
import { strToU8, zipSync } from 'fflate';
import { describe, expect, it } from 'vitest';
import { DAY, decodeTimetable, encodeTimetable } from '../src/core/transit/format';
import { csvRow, parseGtfs } from '../src/core/transit/gtfs';
import { beats, type Journey, type RideLeg, Transit } from '../src/core/transit/raptor';

const D = Date.UTC(2026, 0, 5); // pondělí
/** A–B–C tramvaj 1 každých 10 min; D (u C, 100 m) – E autobus 50; noční N přes půlnoc. */
const files = {
  'stops.txt': '\ufeffstop_id,stop_name,stop_lat,stop_lon\r\nA,Alfa,49.2000,16.60\r\nB,"Beta, střed",49.2100,16.60\r\nC,Gama,49.2200,16.60\r\nD,Gama,49.2200,16.6012\r\nE,Epsilon,49.2200,16.65\r\n',
  'routes.txt': 'route_id,route_short_name,route_type,route_color\nr1,1,0,FF0000\nr50,50,3,\nrN,N89,3,\n',
  'trips.txt': ['route_id,service_id,trip_id,trip_headsign', ...Array.from({ length: 30 }, (_, i) => `r1,wd,t${i},Gama`), ...Array.from({ length: 10 }, (_, i) => `r50,wd,b${i},Epsilon`), 'rN,wd,n0,Gama'].join('\n'),
  'calendar.txt': 'service_id,monday,tuesday,wednesday,thursday,friday,saturday,sunday,start_date,end_date\nwd,1,1,1,1,1,0,0,20260101,20261231\n',
  'calendar_dates.txt': 'service_id,date,exception_type\nwd,20260107,2\n',
  'stop_times.txt': ['trip_id,arrival_time,departure_time,stop_id,stop_sequence',
    ...Array.from({ length: 30 }, (_, i) => { const m = 480 + i * 10, h = (x: number) => `${String(Math.floor(x / 60)).padStart(2, '0')}:${String(x % 60).padStart(2, '0')}:00`; return [`t${i},${h(m)},${h(m)},A,1`, `t${i},${h(m + 4)},${h(m + 4)},B,2`, `t${i},${h(m + 8)},${h(m + 8)},C,3`]; }).flat(),
    ...Array.from({ length: 10 }, (_, i) => { const m = 480 + i * 30, h = (x: number) => `${Math.floor(x / 60)}:${String(x % 60).padStart(2, '0')}:00`; return [`b${i},${h(m)},${h(m)},D,1`, `b${i},${h(m + 9)},${h(m + 9)},E,2`]; }).flat(),
    'n0,24:30:00,24:30:00,A,1', 'n0,24:40:00,24:40:00,C,2'].join('\n'),
};
const zip = () => new Blob([zipSync(Object.fromEntries(Object.entries(files).map(([k, v]) => [k, strToU8(v)]))) as Uint8Array<ArrayBuffer>]);
const load = async () => new Transit(decodeTimetable(encodeTimetable(await parseGtfs(zip(), { from: D, maxDays: 14 }))));
const inf = (n: number, set: Record<number, number>) => { const a = new Float64Array(n).fill(Infinity); for (const k in set) a[k] = set[k]; return a; };
const H = 3600;

describe('MHD', () => {
  it('CSV s uvozovkami', () => expect(csvRow('a,"b, ""c""",')).toEqual(['a', 'b, "c"', '']));
  it('přímé spojení a odchod co nejpozději', async () => {
    const t = await load();
    const [j] = t.journeys({ from: [16.6, 49.199], to: [16.6, 49.221], day: D, time: 8 * H + 60, access: inf(5, { 0: 120 }), egress: inf(5, { 2: 60 }), walkOnly: 3000 });
    const ride = j.legs[1] as RideLeg;
    expect(ride.line).toBe('1'); expect(ride.dep).toBe(8 * H + 600); expect(ride.stops.map((s) => s.name)).toEqual(['Alfa', 'Beta, střed', 'Gama']);
    expect(j.dep).toBe(ride.dep - 150); expect(j.arr).toBe(8 * H + 18 * 60 + 60); expect(j.transfers).toBe(0);
  });
  it('přestup s krátkou chůzí mezi zastávkami', async () => {
    const t = await load();
    const [j] = t.journeys({ from: [16.6, 49.199], to: [16.65, 49.221], day: D, time: 8 * H, access: inf(5, { 0: 60 }), egress: inf(5, { 4: 30 }), walkOnly: 9000 });
    expect(j.legs.map((l) => l.type)).toEqual(['walk', 'ride', 'walk', 'ride', 'walk']);
    expect((j.legs[3] as RideLeg).line).toBe('50'); expect(j.transfers).toBe(1);
    for (let i = 1; i < j.legs.length; i++) expect(j.legs[i].dep).toBeGreaterThanOrEqual(j.legs[i - 1].arr - 1);
  });
  it('pozná spojení, které je ve všem horší', () => {
    const j = (dep: number, arr: number, walk: number, transfers = 0) => ({ dep, arr, transfers, legs: [{ type: 'walk', dep, arr: dep + walk }] }) as unknown as Journey;
    expect(beats(j(420, 3000, 600), j(0, 3000, 1100))).toBe(true);
    expect(beats(j(420, 3000, 1100), j(0, 3000, 600))).toBe(false); // víc chůze
    expect(beats(j(420, 3100, 600), j(0, 3000, 600))).toBe(false); // pozdější příjezd
    expect(beats(j(420, 3000, 600, 1), j(0, 3000, 600))).toBe(false); // přestup navíc
  });
  it('nenabídne MHD, když je chůze rychlejší', async () => {
    const t = await load();
    expect(t.journeys({ from: [16.6, 49.2], to: [16.6, 49.21], day: D, time: 8 * H, access: inf(5, { 0: 60 }), egress: inf(5, { 1: 60 }), walkOnly: 240 })).toEqual([]);
  });
  it('víkend, výjimka v kalendáři a noční spoj po půlnoci', async () => {
    const t = await load();
    const q = { from: [16.6, 49.2] as [number, number], to: [16.6, 49.22] as [number, number], time: 8 * H, access: inf(5, { 0: 30 }), egress: inf(5, { 2: 30 }), walkOnly: 3000 };
    expect(t.journeys({ ...q, day: D + 5 * DAY })).toEqual([]);
    expect(t.journeys({ ...q, day: D + 2 * DAY })).toEqual([]);
    const night = t.journeys({ ...q, day: D + DAY, time: 600 });
    expect((night[0].legs[1] as RideLeg).line).toBe('N89'); expect(night[0].legs[1].dep).toBe(1800);
  });
});

describe('počítání zastávek za jízdy', () => {
  it('odečítá, jakmile vůz zastávku přejede', () => {
    const r = { dist: [0, 100, 600, 1100, 1600] }, m = { turn: 'alight', at: 1600, index: 4, text: '', street: 'Cíl', stops: 3 } as const;
    expect([100, 590, 640, 1100, 1140, 1590].map((a) => stopsLeft(r, m, a))).toEqual([3, 3, 2, 2, 1, 1]);
  });
});

describe('stihnu to?', () => {
  const p = { rides: [[280, 5000], [5100, 8000]], transit: { segments: [{ type: 'walk' }, { type: 'ride', leg: { dep: 1000 } }, { type: 'walk' }, { type: 'ride', leg: { dep: 2000 } }] } } as unknown as Plan;
  it('počítá čas na zastávku', () => {
    expect(nextRide(p, 0, 700)!.slack).toBeCloseTo(300 - 255 / 1.4);
    expect(nextRide(p, 0, 950)!.slack).toBeLessThan(0);
    expect(nextRide(p, 280, 1100)).toMatchObject({ wait: -100, slack: -100 }); // stojí na zastávce, řád už minul
  });
  it('za jízdy nic, po výstupu další spoj, na konci nic', () => {
    expect(nextRide(p, 2000, 1500)).toBeNull(); expect(nextRide(p, 5010, 1500)!.leg.dep).toBe(2000); expect(nextRide(p, 7990, 2500)).toBeNull();
    expect(nextRide({} as Plan, 0, 0)).toBeNull();
  });
});
