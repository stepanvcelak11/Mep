import { writePack } from '../container';
import type { BBox } from '../geo';
import { DAY, encodeTimetable } from './format';
import { parseGtfs } from './gtfs';
import { Transit } from './raptor';

/** GTFS zip → balíček `.mep` s jízdním řádem. Stejné pro Node i mobil. */
export async function packTransit(zip: Blob, o: { id: string; name: string; bbox?: BBox; onProgress?: (f: number) => void }) {
  const now = new Date();
  // O den zpět kvůli nočním spojům, které začaly včera.
  const from = Date.UTC(now.getFullYear(), now.getMonth(), now.getDate()) - DAY;
  const t = await parseGtfs(zip, { bbox: o.bbox, from, maxDays: 70, onProgress: o.onProgress });
  const iso = (d: number) => new Date(d).toISOString().slice(0, 10);
  const data = writePack(
    { id: o.id, name: o.name, kind: 'transit', bbox: new Transit(t).bbox, created: now.toISOString(), valid: [iso(t.baseDay), iso(t.baseDay + (t.days - 1) * DAY)] },
    [{ name: 'timetable', data: encodeTimetable(t), gz: true }],
  );
  return { data, stats: `${t.stopId.length} zastávek, ${t.tripStart.reduce((s, x) => s + x.length, 0)} spojů` };
}
