import { distance } from './geo';
import type { OsmData } from './osm';
import { classifyPlace, displayName, ROAD } from './tags';
import type { RoadWay } from './builder/graph';

export interface SearchHit { name: string; kind: string; context: string; lon: number; lat: number; dist?: number; /** Místo z přehledu měst, mapa okolí stažená není. */ away?: boolean }

/** Sloupcový index: druh, název, obec, poloha; `a` = domovní čísla u ulic. */
interface IndexData {
  k: string[]; n: string[]; c: number[]; x: number[]; y: number[]; cities: string[];
  a: Record<number, { h: string[]; x: number[]; y: number[] }>;
  /** Místní jméno, když se liší od českého (Vídeň → Wien). */
  o?: Record<number, string>;
}

export const fold = (s: string) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();

const PLACE_REACH: Record<string, number> = { city: 9000, town: 4000, village: 2000, suburb: 2500, hamlet: 900 };

export function buildSearch(osm: OsmData, roads: RoadWay[], roadsOnly: boolean): Uint8Array {
  const d: IndexData = { k: [], n: [], c: [], x: [], y: [], cities: [''], a: {}, o: {} };
  const places = osm.nodes.filter((n) => n.tags.place && n.tags.name);
  const local = new Map(places.map((p) => [p.id, p.tags.name]));
  for (const p of places) p.tags = { ...p.tags, name: displayName(p.tags) };
  const anchors = places.filter((n) => PLACE_REACH[n.tags.place]);
  const cityIdx = new Map([['', 0]]);
  const city = (s: string) => { let i = cityIdx.get(s); if (i === undefined) { i = d.cities.push(s) - 1; cityIdx.set(s, i); } return i; };
  const suburbs = new Set(anchors.filter((n) => n.tags.place === 'suburb').map((n) => n.tags.name));
  const towns = anchors.filter((n) => n.tags.place === 'city' || n.tags.place === 'town');
  const nearestCity = (lon: number, lat: number) => {
    let best = '', score = 1.5;
    for (const p of towns) { const s = distance(lon, lat, p.lon, p.lat) / PLACE_REACH[p.tags.place]; if (s < score) { score = s; best = p.tags.name; } }
    return best;
  };
  const cityMemo = new Map<string, string>();
  /** Nejbližší sídlo vážené jeho velikostí. */
  const nearest = (lon: number, lat: number, skip = ''): string => {
    const key = `${Math.round(lon * 200)},${Math.round(lat * 300)}`;
    if (!skip && cityMemo.has(key)) return cityMemo.get(key)!;
    let best = '', score = 4;
    for (const p of anchors) {
      if (p.tags.name === skip || Math.abs(p.lat - lat) > 0.3) continue;
      const s = distance(lon, lat, p.lon, p.lat) / PLACE_REACH[p.tags.place];
      if (s < score) { score = s; best = p.tags.name; }
    }
    // U městské části doplnit i město, aby šlo psát „Kounicova Brno“.
    if (best && !skip && suburbs.has(best)) { const c = nearestCity(lon, lat); if (c && c !== best) best = `${best}, ${c}`; }
    if (!skip) cityMemo.set(key, best);
    return best;
  };
  const add = (k: string, n: string, c: string, x: number, y: number) => { d.k.push(k); d.n.push(n); d.c.push(city(c)); d.x.push(Math.round(x * 1e5)); d.y.push(Math.round(y * 1e5)); return d.k.length - 1; };

  for (const p of places) {
    const i = add(p.tags.place, p.tags.name, ['suburb', 'quarter', 'neighbourhood', 'locality'].includes(p.tags.place) ? nearest(p.lon, p.lat, p.tags.name) : '', p.lon, p.lat), o = local.get(p.id)!;
    if (/\p{Script=Latin}/u.test(o) && fold(o) !== fold(p.tags.name) && PLACE_REACH[p.tags.place]) d.o![i] = o;
  }

  const streets = new Map<string, number>();
  for (const { way, info } of roads) {
    if (!info.name || ROAD[info.cls] > ROAD.pedestrian) continue;
    const i = osm.coords.find(way.refs[way.refs.length >> 1]);
    if (i < 0) continue;
    const lon = osm.coords.lon(i), lat = osm.coords.lat(i), c = nearest(lon, lat);
    const key = `${info.name}|${c}`;
    if (!streets.has(key)) streets.set(key, add('street', info.name, c, lon, lat));
  }

  if (!roadsOnly) {
    const house = (t: Record<string, string>, lon: number, lat: number) => {
      const s = t['addr:street'] ?? t['addr:place'];
      if (!s || !t['addr:housenumber']) return;
      const c = nearest(lon, lat), key = `${s}|${c}`;
      let i = streets.get(key);
      if (i === undefined) { i = add('street', s, c, lon, lat); streets.set(key, i); }
      const a = (d.a[i] ??= { h: [], x: [], y: [] });
      a.h.push(t['addr:housenumber']); a.x.push(Math.round(lon * 1e5) - d.x[i]); a.y.push(Math.round(lat * 1e5) - d.y[i]);
    };
    const seen = new Set<string>();
    const poi = (t: Record<string, string>, lon: number, lat: number) => {
      const k = classifyPlace(t), name = t.name ?? t.brand ?? t.operator ?? '';
      if (!k || k === 'bench' || (!name && !NAMELESS.has(k)) || (k === 'parking' && !t.name)) return;
      const c = nearest(lon, lat);
      if (k === 'stop') { const key = `${t.name}|${c}`; if (seen.has(key)) return; seen.add(key); }
      add(k, k === 'water' || k === 'toilets' ? t.name ?? '' : name, c, lon, lat);
    };
    for (const n of osm.nodes) { house(n.tags, n.lon, n.lat); poi(n.tags, n.lon, n.lat); }
    for (const w of osm.ways) {
      if (!w.tags['addr:housenumber'] && !classifyPlace(w.tags)) continue;
      const i = osm.coords.find(w.refs[0]);
      if (i >= 0) { house(w.tags, osm.coords.lon(i), osm.coords.lat(i)); poi(w.tags, osm.coords.lon(i), osm.coords.lat(i)); }
    }
  }
  return new TextEncoder().encode(JSON.stringify(d));
}

const RANK: Record<string, number> = { city: 0, town: 1, village: 2, suburb: 2.5, street: 4, station: 3, stop: 4.5, peak: 3.5, castle: 3.5, hamlet: 4 };
const NAMELESS = new Set(['water', 'toilets', 'shelter', 'spring', 'atm', 'charging', 'pharmacy', 'fuel', 'bikeshop']);
/** Nabídka „Poblízku“ a druhy, které pod ni spadají. */
export const NEARBY: Record<string, { label: string; kinds: string[] }> = {
  water: { label: 'Voda', kinds: ['water', 'spring'] }, toilets: { label: 'WC', kinds: ['toilets'] }, food: { label: 'Jídlo', kinds: ['food'] }, shop: { label: 'Obchod', kinds: ['shop'] },
  pharmacy: { label: 'Lékárna', kinds: ['pharmacy'] }, stop: { label: 'Zastávka', kinds: ['stop', 'station'] }, shelter: { label: 'Přístřešek', kinds: ['shelter'] }, viewpoint: { label: 'Výhled', kinds: ['viewpoint', 'peak', 'castle'] },
  atm: { label: 'Bankomat', kinds: ['atm'] }, bikeshop: { label: 'Servis kol', kinds: ['bikeshop'] }, fuel: { label: 'Benzínka', kinds: ['fuel'] }, charging: { label: 'Nabíječka', kinds: ['charging'] }, parking: { label: 'Parkování', kinds: ['parking'] }, hospital: { label: 'Nemocnice', kinds: ['hospital'] },
};
const POI = new Set(Object.values(NEARBY).flatMap((n) => n.kinds));
/** Bezejmenné užitečné body jdou najít slovem („pítko“). */
export const KIND_LABEL: Record<string, string> = {
  city: 'Město', town: 'Město', village: 'Obec', suburb: 'Městská část', quarter: 'Čtvrť', neighbourhood: 'Čtvrť', hamlet: 'Osada',
  isolated_dwelling: 'Samota', locality: 'Místo', street: 'Ulice', address: 'Adresa', water: 'Pítko', bench: 'Lavička', shelter: 'Přístřešek', toilets: 'WC',
  viewpoint: 'Vyhlídka', peak: 'Vrchol', spring: 'Pramen', fuel: 'Čerpací stanice', charging: 'Nabíječka', parking: 'Parkoviště',
  stop: 'Zastávka', station: 'Nádraží', hospital: 'Nemocnice', pharmacy: 'Lékárna', castle: 'Hrad', food: 'Jídlo a pití', shop: 'Obchod', atm: 'Bankomat', bikeshop: 'Servis kol', saved: 'Uložený bod',
};

/** Číslo popisné i orientační: „65“ najde „156/65“. */
const hasHouse = (all: string[], num: string) => { const exact = all.findIndex((h) => h.toLowerCase() === num); return exact >= 0 ? exact : all.findIndex((h) => h.toLowerCase().split('/').includes(num)); };

/** Počet překlepů včetně prohozených písmen; nad `max` vrací víc než `max`. */
export function editDistance(a: string, b: string, max: number): number {
  let before: number[] = [], prev = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    const row = [i]; let low = i;
    for (let j = 1; j <= b.length; j++) {
      let v = Math.min(prev[j] + 1, row[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) v = Math.min(v, before[j - 2] + 1);
      row.push(v); if (v < low) low = v;
    }
    if (low > max) return max + 1;
    before = prev; prev = row;
  }
  return prev[b.length];
}

export class SearchIndex {
  private folded: string[];
  private cityFolded: string[];
  private other: Map<number, string>;
  private labels: Record<string, string>;
  constructor(private d: IndexData) {
    this.folded = d.n.map((n, i) => fold(n || KIND_LABEL[d.k[i]] || ''));
    this.cityFolded = d.cities.map(fold);
    this.other = new Map(Object.entries(d.o ?? {}).map(([i, n]) => [+i, fold(n)]));
    this.labels = Object.fromEntries(Object.entries(KIND_LABEL).filter(([k]) => POI.has(k)).map(([k, v]) => [k, ` ${fold(v)}`]));
  }
  static decode(buf: Uint8Array) { return new SearchIndex(JSON.parse(new TextDecoder().decode(buf)) as IndexData); }

  find(query: string, near: [number, number] | null, limit = 12): SearchHit[] {
    const tokens = fold(query).split(/[\s,]+/).filter(Boolean);
    if (!tokens.length) return [];
    const { d } = this;
    // „Kounicova 12“ – číslo na konci je domovní číslo, ne součást názvu.
    const num = tokens.length > 1 && /^\d+[a-z]?(\/\d+[a-z]?)?$/.test(tokens[tokens.length - 1]) ? tokens[tokens.length - 1] : '';
    const words = num ? tokens.filter((t) => t !== num) : tokens;
    const found: { i: number; s: number }[] = [];
    for (let i = 0; i < this.folded.length; i++) {
      let f = this.folded[i];
      const o = this.other.get(i);
      if (o && words.every((t) => o.includes(t)) && !words.every((t) => f.includes(t))) f = o;
      let s = 0, ok = true;
      for (const t of words) {
        const at = f.indexOf(t);
        if (at === 0) s -= f.length === t.length ? 3 : 2;
        else if (at > 0 && /[\s\-.(]/.test(f[at - 1])) s -= 1;
        else if (` ${this.cityFolded[d.c[i]]}`.includes(` ${t}`)) s -= 0.5;
        else if (t.length > 2 && this.labels[d.k[i]]?.includes(` ${t}`)) s -= 1; // „lékárna“ najde i „U Anděla“
        else if (at < 0 || t.length < 3) { ok = false; break; }
      }
      if (!ok) continue;
      s += RANK[d.k[i]] ?? 5;
      if (num && d.a[i]) s -= hasHouse(d.a[i].h, num) >= 0 ? 6 : 1;
      if (near) s += Math.log2(1 + distance(near[0], near[1], d.x[i] / 1e5, d.y[i] / 1e5) / 1000) * 0.6;
      found.push({ i, s });
    }
    found.sort((a, b) => a.s - b.s);
    const out: SearchHit[] = [];
    for (const { i } of found) {
      const lon = d.x[i] / 1e5, lat = d.y[i] / 1e5, context = d.cities[d.c[i]];
      const a = num ? d.a[i] : undefined;
      const j = a ? hasHouse(a.h, num) : -1;
      if (a && j >= 0) out.push({ name: `${d.n[i]} ${a.h[j]}`, kind: 'address', context, lon: lon + a.x[j] / 1e5, lat: lat + a.y[j] / 1e5 });
      else out.push({ name: d.n[i] || KIND_LABEL[d.k[i]], kind: d.k[i], context: this.other.has(i) && words.some((t) => !this.folded[i].includes(t)) ? d.o![i] : context, lon, lat });
      if (out.length >= limit) break;
    }
    if (near) for (const h of out) h.dist = distance(near[0], near[1], h.lon, h.lat);
    return out;
  }

  /** Záchrana při překlepu („Olomuoc“, „Salzburg“ místo Salcburk): názvy lišící se nejvýš o dvě písmena. */
  fuzzy(query: string, near: [number, number] | null, limit = 5): SearchHit[] {
    const q = fold(query.trim()), { d } = this;
    if (q.length < 4) return [];
    const max = q.length < 7 ? 1 : 2, found: { i: number; s: number }[] = [];
    for (let i = 0; i < this.folded.length; i++) {
      const f = this.folded[i];
      if (Math.abs(f.length - q.length) > max || !(d.k[i] in PLACE_REACH || d.k[i] === 'street')) continue;
      const e = editDistance(q, f, max);
      if (e <= max) found.push({ i, s: e * 1.5 + (RANK[d.k[i]] ?? 5) + (near ? Math.log2(1 + distance(near[0], near[1], d.x[i] / 1e5, d.y[i] / 1e5) / 1000) * 0.6 : 0) });
    }
    return found.sort((a, b) => a.s - b.s).slice(0, limit).map(({ i }) => { const lon = d.x[i] / 1e5, lat = d.y[i] / 1e5; return { name: d.n[i], kind: d.k[i], context: d.cities[d.c[i]], lon, lat, ...(near ? { dist: distance(near[0], near[1], lon, lat) } : {}) }; });
  }

  /** Nejbližší místa daného druhu, do 30 km. */
  nearby(kinds: string[], at: [number, number], limit = 15): SearchHit[] {
    const { d } = this, want = new Set(kinds), out: SearchHit[] = [];
    for (let i = 0; i < d.k.length; i++) {
      if (!want.has(d.k[i])) continue;
      const lon = d.x[i] / 1e5, lat = d.y[i] / 1e5, dist = distance(at[0], at[1], lon, lat);
      if (dist < 30000) out.push({ name: d.n[i] || KIND_LABEL[d.k[i]], kind: d.k[i], context: d.cities[d.c[i]], lon, lat, dist });
    }
    return out.sort((a, b) => a.dist! - b.dist!).slice(0, limit);
  }

  /** Nejbližší pojmenovaná ulice nebo sídlo – pro popis bodu na mapě. */
  describe(lon: number, lat: number): string {
    let best = '', bd = 3000;
    const { d } = this;
    for (let i = 0; i < d.k.length; i++) {
      const a = d.a[i];
      if (Math.abs(d.x[i] / 1e5 - lon) > 0.05 || Math.abs(d.y[i] / 1e5 - lat) > 0.04) continue;
      const isPlace = d.k[i] in PLACE_REACH;
      if (a) for (let j = 0; j < a.h.length; j++) {
        const m = distance(lon, lat, (d.x[i] + a.x[j]) / 1e5, (d.y[i] + a.y[j]) / 1e5);
        if (m < 60 && m < bd) { bd = m; best = `${d.n[i]} ${a.h[j]}, ${d.cities[d.c[i]]}`; }
      }
      if (isPlace) { const m = 100 + distance(lon, lat, d.x[i] / 1e5, d.y[i] / 1e5); if (m < bd) { bd = m; best = d.n[i]; } }
    }
    return best.replace(/, $/, '');
  }
}
