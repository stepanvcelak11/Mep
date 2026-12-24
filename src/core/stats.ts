import { climb, distance } from './geo';

type Coord = [number, number, number | null];
export interface TrackStats {
  length: number; total: number; moving: number; paused: number; avg: number; max: number;
  up: number; down: number; lo: number | null; hi: number | null;
  /** Jednotlivé kilometry (u kola a auta delší úseky); poslední může být neúplný. */
  splits: { length: number; time: number; climb: number }[];
  /** Rychlost podél trasy (m/s) po stejně dlouhých kouscích. */
  speeds: number[];
  /** Nejrychlejší souvislý úsek dané délky v sekundách. */
  best: { length: number; time: number }[];
}

/** Indexy, kde po pauze začíná nový kus stopy. */
export const segmentStarts = (segs: unknown[][]) => { const out: number[] = []; let n = 0; for (const s of segs) { if (n) out.push(n); n += s.length; } return out; };
/** Rozdělí stopu zpátky na kusy. */
export const splitAt = <T>(a: T[], starts: number[]): T[][] => [0, ...starts].map((s, i) => a.slice(s, starts[i] ?? a.length));
/** Ujetá vzdálenost v každém bodě; přesun během pauzy se nepočítá. */
export function trackDistance(coords: Coord[], starts: number[] = []): number[] {
  const cut = new Set(starts), d = [0];
  for (let i = 1; i < coords.length; i++) d.push(d[i - 1] + (cut.has(i) ? 0 : distance(coords[i - 1][0], coords[i - 1][1], coords[i][0], coords[i][1])));
  return d;
}

/** Statistiky z nahrané stopy. Stání se nezapočítává: záznam při něm nepřidává body, takže se pozná podle pomalého úseku. */
export function trackStats(coords: Coord[], times: number[], split = 1000, starts: number[] = []): TrackStats | null {
  if (coords.length < 2 || times.length !== coords.length) return null;
  const dist = trackDistance(coords, starts), cut = new Set(starts), length = dist[dist.length - 1], n = coords.length;
  const mov = [0];
  for (let i = 1; i < n; i++) {
    const d = dist[i] - dist[i - 1], dt = Math.max(0, (times[i] - times[i - 1]) / 1000);
    // Pauza je v úseku schovaná: chůzi odpovídá jen čas, za který se vzdálenost dala ujít.
    mov.push(mov[i - 1] + (cut.has(i) ? 0 : dt > 0 && d / dt < 0.4 ? Math.min(dt, d / 1.2) : dt));
  }
  const total = (times[n - 1] - times[0]) / 1000, moving = mov[n - 1];
  if (!(length > 0) || !(moving > 0)) return null;
  const at = (arr: number[]) => { let i = 1; return (d: number) => { while (i < n - 1 && dist[i] < d) i++; while (i > 1 && dist[i - 1] > d) i--; const s = dist[i] - dist[i - 1]; return arr[i - 1] + (s ? Math.max(0, Math.min(1, (d - dist[i - 1]) / s)) : 1) * (arr[i] - arr[i - 1]); }; };
  const time = at(mov), k = Math.max(1, Math.min(60, Math.floor(length / 40)));
  const speeds = Array.from({ length: k }, (_, i) => length / k / Math.max(0.1, time(((i + 1) * length) / k) - time((i * length) / k)));
  let max = 0;
  for (let i = 0, j = 1; j < n; j++) {
    // Okno aspoň 10 s, aby špičku neudělal jeden nepřesný bod.
    while (i + 1 < j && times[j] - times[i + 1] >= 10000) i++;
    const dt = (times[j] - times[i]) / 1000; if (dt >= 10) max = Math.max(max, (dist[j] - dist[i]) / dt);
  }
  const ele = coords.map((c) => c[2]), hasEle = ele.every((e) => e !== null) && n > 2, c = hasEle ? climb(ele as number[]) : { up: 0, down: 0 }, height = hasEle ? at(ele as number[]) : null;
  const splits: TrackStats['splits'] = [];
  for (let d = 0; d < length - 1; d += split) { const e = Math.min(length, d + split); splits.push({ length: e - d, time: time(e) - time(d), climb: height ? height(e) - height(d) : 0 }); }
  const best = [1000, 5000, 10000, 21097.5].filter((L) => L <= length).map((L) => {
    let t = Infinity; const a = at(times), b = at(times);
    for (let i = 0; i < n && dist[i] + L <= length + 0.01; i++) t = Math.min(t, (b(dist[i] + L) - a(dist[i])) / 1000);
    return { length: L, time: t };
  });
  return { length, total, moving, paused: Math.max(0, total - moving), avg: length / moving, max: Math.max(max, length / Math.max(1, total)), up: c.up, down: c.down, lo: hasEle ? Math.min(...(ele as number[])) : null, hi: hasEle ? Math.max(...(ele as number[])) : null, splits, speeds, best };
}

export type Period = 'week' | 'month' | 'year' | 'all';
export interface Done { created: number; length: number; up: number; duration?: number }
export interface Summary { from: number; to: number; label: string; count: number; length: number; up: number; time: number; bars: { label: string; full: string; length: number; count: number }[] }

const day = (y: number, m: number, d: number) => new Date(y, m, d).getTime();
const MONTHS = ['leden', 'únor', 'březen', 'duben', 'květen', 'červen', 'červenec', 'srpen', 'září', 'říjen', 'listopad', 'prosinec'];
/** Součty za období; `back` = o kolik období zpět. Dny se počítají místním časem, takže sedí i při změně času. */
export function summarize(list: Done[], period: Period, now: number, back = 0): Summary {
  const D = new Date(now), y = D.getFullYear(), m = D.getMonth(), edges: number[] = [], names: [string, string][] = [];
  let label: string;
  const dm = (t: number) => { const d = new Date(t); return `${d.getDate()}. ${d.getMonth() + 1}.`; };
  if (period === 'week') {
    const mon = D.getDate() - ((D.getDay() + 6) % 7) - back * 7;
    for (let i = 0; i <= 7; i++) { edges.push(day(y, m, mon + i)); if (i < 7) names.push([['Po', 'Út', 'St', 'Čt', 'Pá', 'So', 'Ne'][i], dm(edges[i])]); }
    label = back === 0 ? 'Tento týden' : back === 1 ? 'Minulý týden' : `${dm(edges[0])} – ${dm(edges[6])}`;
  } else if (period === 'month') {
    const a = new Date(y, m - back, 1), n = new Date(a.getFullYear(), a.getMonth() + 1, 0).getDate();
    for (let i = 0; i <= n; i++) { edges.push(day(a.getFullYear(), a.getMonth(), 1 + i)); if (i < n) names.push([i === 0 || (i + 1) % 5 === 0 ? String(i + 1) : '', dm(edges[i])]); }
    label = `${MONTHS[a.getMonth()]} ${a.getFullYear()}`;
  } else if (period === 'year') {
    for (let i = 0; i <= 12; i++) { edges.push(day(y - back, i, 1)); if (i < 12) names.push([String(i + 1), `${MONTHS[i]} ${y - back}`]); }
    label = String(y - back);
  } else {
    const first = Math.min(y, ...list.map((i) => new Date(i.created).getFullYear()));
    for (let i = first; i <= y + 1; i++) { edges.push(day(i, 0, 1)); if (i <= y) names.push([String(i), String(i)]); }
    label = 'Celkem';
  }
  const from = edges[0], to = edges[edges.length - 1], bars = names.map(([a, b]) => ({ label: a, full: b, length: 0, count: 0 })), sum = { count: 0, length: 0, up: 0, time: 0 };
  for (const i of list) {
    if (i.created < from || i.created >= to) continue;
    const k = edges.findIndex((e) => i.created < e) - 1;
    bars[k].length += i.length; bars[k].count++; sum.count++; sum.length += i.length; sum.up += i.up; sum.time += i.duration ?? 0;
  }
  return { from, to, label, bars, ...sum };
}

/** Událost do kalendáře telefonu s připomínkou hodinu předem – webová aplikace sama budík nastavit nemůže. */
export function calendarEvent(e: { id: string; name: string; start: number; duration: number; note: string }, now = Date.now()): string {
  const t = (ms: number) => new Date(ms).toISOString().replace(/[-:]|\.\d+/g, ''), esc = (s: string) => s.replace(/([\\;,])/g, '\\$1').replace(/\r?\n/g, '\\n');
  return ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Mep//CS', 'BEGIN:VEVENT', `UID:${e.id}@mep`, `DTSTAMP:${t(now)}`, `DTSTART:${t(e.start)}`, `DTEND:${t(e.start + Math.max(900, e.duration) * 1000)}`,
    `SUMMARY:${esc(e.name)}`, `DESCRIPTION:${esc(e.note)}`, 'BEGIN:VALARM', 'ACTION:DISPLAY', `DESCRIPTION:${esc(e.name)}`, 'TRIGGER:-PT1H', 'END:VALARM', 'END:VEVENT', 'END:VCALENDAR', ''].join('\r\n');
}
