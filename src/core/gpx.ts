import type { Mode } from './routing/graph';

export interface GpxTrack { name: string; /** Pohyb podle souboru, když ho uvádí. */ mode?: Mode; kind: 'trk' | 'rte'; coords: [number, number, number | null][]; times: (number | null)[]; /** Indexy, kde začíná další <trkseg>. */ starts: number[] }
export interface GpxPoint { name: string; lon: number; lat: number }
export interface Gpx { tracks: GpxTrack[]; points: GpxPoint[] }

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&apos;' })[c]!);
const unesc = (s: string) => s.replace(/^\s*<!\[CDATA\[([\s\S]*?)\]\]>\s*$/, '$1').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'")
  .replace(/&#(x?)([0-9a-f]+);/gi, (_, x, n) => String.fromCodePoint(parseInt(n, x ? 16 : 10))).replace(/&amp;/g, '&').trim();
const child = (x: string, tag: string) => { const m = new RegExp(`<(?:\\w+:)?${tag}(?:\\s[^>]*)?>([\\s\\S]*?)</(?:\\w+:)?${tag}>`).exec(x); return m ? unesc(m[1]) : ''; };

/** Běh, kolo, chůze nebo auto podle toho, jak je pojmenovávají hodinky a jiné aplikace. */
export function modeOf(type: string): Mode | undefined {
  if (/run|jog|běh/i.test(type)) return 'run';
  if (/bik|cycl|ride|mtb|kolo/i.test(type)) return 'bike';
  if (/walk|hik|trek|foot|chůze|turist/i.test(type)) return 'foot';
  if (/driv|car\b|auto\b/i.test(type)) return 'car';
}

/** Trasy z GPX, KML (Google, Mapy) i TCX (hodinky). */
export function parseTracks(xml: string): Gpx {
  return /<(\w+:)?kml[\s>]/.test(xml) ? parseKml(xml) : /<(\w+:)?TrainingCenterDatabase[\s>]/.test(xml) ? parseTcx(xml) : parseGpx(xml);
}
const blocks = (src: string, tag: string) => [...src.matchAll(new RegExp(`<(?:\\w+:)?${tag}(?:\\s[^>]*)?>([\\s\\S]*?)</(?:\\w+:)?${tag}>`, 'g'))].map((m) => m[1]);
const inWorld = (lon: number, lat: number) => Math.abs(lon) <= 180 && Math.abs(lat) <= 90;
const orNull = (v: number) => (Number.isFinite(v) ? v : null);

function parseKml(xml: string): Gpx {
  const out: Gpx = { tracks: [], points: [] };
  const list = (s: string) => s.trim().split(/\s+/).map((c) => c.split(',').map(Number)).filter(([x, y]) => inWorld(x, y)).map(([x, y, z]) => [x, y, z ? z : null] as [number, number, number | null]);
  for (const pm of blocks(xml, 'Placemark')) {
    const name = child(pm.split(/<(?:\w+:)?(?:LineString|Point|Track|MultiGeometry|Polygon)/)[0], 'name');
    const t: GpxTrack = { name, kind: 'trk', coords: [], times: [], starts: [] };
    const push = (cs: GpxTrack['coords'], ts?: (number | null)[]) => { if (!cs.length) return; if (t.coords.length) t.starts.push(t.coords.length); t.coords.push(...cs); t.times.push(...(ts ?? cs.map(() => null))); };
    for (const l of blocks(pm, 'LineString')) push(list(child(l, 'coordinates')));
    for (const l of blocks(pm, 'Track')) {
      const cs = blocks(l, 'coord').map((c) => c.trim().split(/\s+/).map(Number)), ts = blocks(l, 'when').map((w) => orNull(Date.parse(w)));
      if (cs.every(([x, y]) => inWorld(x, y))) push(cs.map(([x, y, z]) => [x, y, orNull(z)]), ts.length === cs.length ? ts : undefined);
    }
    if (t.coords.length > 1) out.tracks.push(t);
    for (const p of blocks(pm, 'Point')) { const c = list(child(p, 'coordinates'))[0]; if (c) out.points.push({ name: name || 'Bod', lon: c[0], lat: c[1] }); }
  }
  if (!out.tracks.length && !out.points.length) throw new Error('V KML nejsou žádné trasy ani body');
  return out;
}

function parseTcx(xml: string): Gpx {
  const out: Gpx = { tracks: [], points: [] };
  for (const tag of ['Activity', 'Course']) for (const m of xml.matchAll(new RegExp(`<${tag}(\\s[^>]*)?>([\\s\\S]*?)</${tag}>`, 'g'))) {
    const t: GpxTrack = { name: tag === 'Course' ? child(m[2], 'Name') : '', kind: 'trk', mode: modeOf(m[1] ?? ''), coords: [], times: [], starts: [] };
    for (const p of blocks(m[2], 'Trackpoint')) {
      const lat = parseFloat(child(p, 'LatitudeDegrees')), lon = parseFloat(child(p, 'LongitudeDegrees'));
      if (!Number.isFinite(lat) || !Number.isFinite(lon)) continue;
      t.coords.push([lon, lat, orNull(parseFloat(child(p, 'AltitudeMeters')))]); t.times.push(orNull(Date.parse(child(p, 'Time'))));
    }
    if (t.coords.length > 1) out.tracks.push(t);
  }
  if (!out.tracks.length) throw new Error('V TCX není žádná trasa s polohou');
  return out;
}

/** Tolerantní čtení GPX 1.0/1.1 (funguje i ve workeru, bez DOM). */
export function parseGpx(xml: string): Gpx {
  if (!/<(\w+:)?gpx[\s>]/.test(xml)) throw new Error('Soubor není GPX');
  const each = (src: string, tag: string) => [...src.matchAll(new RegExp(`<(?:\\w+:)?${tag}(\\s[^>]*?)?(?:/>|>([\\s\\S]*?)</(?:\\w+:)?${tag}>)`, 'g'))].map((m) => ({ attrs: m[1] ?? '', body: m[2] ?? '' }));
  const pos = (attrs: string) => { const g = (k: string) => parseFloat(new RegExp(`\\b${k}\\s*=\\s*["']([^"']+)`).exec(attrs)?.[1] ?? ''); return [g('lon'), g('lat')] as const; };
  const out: Gpx = { tracks: [], points: [] };
  for (const [tag, pt] of [['trk', 'trkpt'], ['rte', 'rtept']] as const) for (const t of each(xml, tag)) {
    const tr: GpxTrack = { name: child(t.body.split(/<(?:\w+:)?(?:trkseg|rtept)/)[0], 'name'), mode: modeOf(child(t.body.split(/<(?:\w+:)?(?:trkseg|rtept)/)[0], 'type')), kind: tag, coords: [], times: [], starts: [] };
    const segs = tag === 'trk' ? each(t.body, 'trkseg').map((s) => s.body) : [t.body];
    for (const seg of segs.length ? segs : [t.body]) { if (tr.coords.length && tr.starts[tr.starts.length - 1] !== tr.coords.length) tr.starts.push(tr.coords.length); for (const p of each(seg, pt)) {
      const [lon, lat] = pos(p.attrs);
      if (!Number.isFinite(lon) || !Number.isFinite(lat)) continue;
      const e = parseFloat(child(p.body, 'ele')), time = Date.parse(child(p.body, 'time'));
      tr.coords.push([lon, lat, Number.isFinite(e) ? e : null]); tr.times.push(Number.isFinite(time) ? time : null);
    } }
    tr.starts = tr.starts.filter((s) => s < tr.coords.length);
    if (tr.coords.length > 1) out.tracks.push(tr);
  }
  for (const w of each(xml, 'wpt')) { const [lon, lat] = pos(w.attrs); if (Number.isFinite(lon) && Number.isFinite(lat)) out.points.push({ name: child(w.body, 'name') || 'Bod', lon, lat }); }
  if (!out.tracks.length && !out.points.length) throw new Error('V GPX nejsou žádné trasy ani body');
  return out;
}

export function writeGpx(g: { name: string; coords?: (readonly [number, number, (number | null)?])[]; times?: (number | null)[]; starts?: number[]; points?: GpxPoint[] }): string {
  const f = (v: number) => v.toFixed(6);
  const pts = (g.points ?? []).map((p) => `  <wpt lat="${f(p.lat)}" lon="${f(p.lon)}"><name>${esc(p.name)}</name></wpt>`);
  const trk = (g.coords ?? []).map((c, i) => {
    const t = g.times?.[i];
    return `${g.starts?.includes(i) ? '  </trkseg><trkseg>\n' : ''}    <trkpt lat="${f(c[1])}" lon="${f(c[0])}">${c[2] != null ? `<ele>${c[2].toFixed(1)}</ele>` : ''}${t ? `<time>${new Date(t).toISOString()}</time>` : ''}</trkpt>`;
  });
  return ['<?xml version="1.0" encoding="UTF-8"?>', '<gpx version="1.1" creator="Mep" xmlns="http://www.topografix.com/GPX/1/1">', ...pts,
    ...(trk.length ? [`  <trk><name>${esc(g.name)}</name><trkseg>`, ...trk, '  </trkseg></trk>'] : []), '</gpx>', ''].join('\n');
}
