import { ByteReader, ByteWriter } from '../bytes';

/**
 * Jízdní řád v paměti. Spoje se stejným pořadím zastávek tvoří `pattern`;
 * spoje se stejnými jízdními dobami sdílejí `profile`, takže na spoj stačí pár bajtů.
 */
export interface Timetable {
  /** První den platnosti (UTC půlnoc) a počet dní. */
  baseDay: number; days: number;
  stopId: string[]; stopName: string[]; stopLon: Int32Array; stopLat: Int32Array;
  routeName: string[]; routeType: Uint8Array; routeColor: string[];
  patternRoute: Uint32Array; patternHead: Uint32Array; heads: string[];
  patternStops: Uint32Array[];
  /** Pro každý pattern spoje seřazené podle odjezdu z první zastávky. */
  tripStart: Uint32Array[]; tripProfile: Uint32Array[]; tripService: Uint32Array[];
  /** Relativní časy v s: [příjezd0, odjezd0, příjezd1, …]. */
  profiles: Uint32Array[];
  /** Bitové mapy dnů. */
  services: Uint8Array[];
}

export const DAY = 86400000;
export const TT_VERSION = 1;

export function encodeTimetable(t: Timetable): Uint8Array {
  const w = new ByteWriter();
  w.varint(TT_VERSION); w.varint(t.baseDay / DAY); w.varint(t.days);
  w.strs(t.stopId); w.strs(t.stopName); w.deltas(t.stopLon); w.deltas(t.stopLat);
  w.strs(t.routeName); w.arr(t.routeType); w.strs(t.routeColor);
  w.arr(t.patternRoute); w.arr(t.patternHead); w.strs(t.heads);
  t.patternStops.forEach((s, i) => { w.deltas(s); w.deltas(t.tripStart[i]); w.arr(t.tripProfile[i]); w.arr(t.tripService[i]); });
  w.varint(t.profiles.length); for (const p of t.profiles) w.deltas(p);
  w.varint(t.services.length); for (const s of t.services) w.arr(s);
  return w.done();
}

export function decodeTimetable(buf: Uint8Array): Timetable {
  const r = new ByteReader(buf);
  if (r.varint() !== TT_VERSION) throw new Error('Jízdní řád je z jiné verze aplikace, nahraj ho znovu');
  const baseDay = r.varint() * DAY, days = r.varint();
  const t: Timetable = {
    baseDay, days, stopId: r.strs(), stopName: r.strs(), stopLon: r.deltas(Int32Array), stopLat: r.deltas(Int32Array),
    routeName: r.strs(), routeType: r.arr(Uint8Array), routeColor: r.strs(),
    patternRoute: r.arr(Uint32Array), patternHead: r.arr(Uint32Array), heads: r.strs(),
    patternStops: [], tripStart: [], tripProfile: [], tripService: [], profiles: [], services: [],
  };
  for (let i = 0; i < t.patternRoute.length; i++) {
    t.patternStops.push(r.deltas(Uint32Array)); t.tripStart.push(r.deltas(Uint32Array)); t.tripProfile.push(r.arr(Uint32Array)); t.tripService.push(r.arr(Uint32Array));
  }
  for (let n = r.varint(); n--;) t.profiles.push(r.deltas(Uint32Array));
  for (let n = r.varint(); n--;) t.services.push(r.arr(Uint8Array));
  return t;
}
