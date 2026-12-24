export interface GpxTrack { name: string; kind: 'trk' | 'rte'; coords: [number, number, number | null][]; times: (number | null)[]; /** Indexy, kde začíná další <trkseg>. */ starts: number[] }
export interface GpxPoint { name: string; lon: number; lat: number }
export interface Gpx { tracks: GpxTrack[]; points: GpxPoint[] }

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&apos;' })[c]!);
const unesc = (s: string) => s.replace(/^\s*<!\[CDATA\[([\s\S]*?)\]\]>\s*$/, '$1').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'")
  .replace(/&#(x?)([0-9a-f]+);/gi, (_, x, n) => String.fromCodePoint(parseInt(n, x ? 16 : 10))).replace(/&amp;/g, '&').trim();
const child = (x: string, tag: string) => { const m = new RegExp(`<(?:\\w+:)?${tag}(?:\\s[^>]*)?>([\\s\\S]*?)</(?:\\w+:)?${tag}>`).exec(x); return m ? unesc(m[1]) : ''; };

/** Tolerantní čtení GPX 1.0/1.1 (funguje i ve workeru, bez DOM). */
export function parseGpx(xml: string): Gpx {
  if (!/<(\w+:)?gpx[\s>]/.test(xml)) throw new Error('Soubor není GPX');
  const each = (src: string, tag: string) => [...src.matchAll(new RegExp(`<(?:\\w+:)?${tag}(\\s[^>]*?)?(?:/>|>([\\s\\S]*?)</(?:\\w+:)?${tag}>)`, 'g'))].map((m) => ({ attrs: m[1] ?? '', body: m[2] ?? '' }));
  const pos = (attrs: string) => { const g = (k: string) => parseFloat(new RegExp(`\\b${k}\\s*=\\s*["']([^"']+)`).exec(attrs)?.[1] ?? ''); return [g('lon'), g('lat')] as const; };
  const out: Gpx = { tracks: [], points: [] };
  for (const [tag, pt] of [['trk', 'trkpt'], ['rte', 'rtept']] as const) for (const t of each(xml, tag)) {
    const tr: GpxTrack = { name: child(t.body.split(/<(?:\w+:)?(?:trkseg|rtept)/)[0], 'name'), kind: tag, coords: [], times: [], starts: [] };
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
