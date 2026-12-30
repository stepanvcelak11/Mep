/// <reference lib="webworker" />
import { buildPack } from '../core/builder';
import type { Backdrop } from '../core/builder/tiles';
import { BACKDROP, fromOpenMapTiles, planetTile } from '../map/openmap';
import { type PackHeader, Pack } from '../core/container';
import { Dem } from '../core/dem';
import { type BBox, bboxArea, distance, inBBox, latToTile, lonToTile, type LonLat, splitBBox } from '../core/geo';
import { overpassReader } from '../core/osm';
import { combine, joinRoutes, type Plan, type Segment } from '../core/plan';
import { Graph, type Mode } from '../core/routing/graph';
import type { RouteOptions } from '../core/routing/profiles';
import { type Local, refine } from '../core/routing/haul';
import { type Route, RouteError, Router } from '../core/routing/router';
import { APART, stitch } from '../core/routing/stitch';
import { fold, type SearchHit, SearchIndex } from '../core/search';
import { decodeTimetable } from '../core/transit/format';
import { packTransit } from '../core/transit/pack';
import { Transit } from '../core/transit/raptor';
import { decodePlaces } from '../core/places';
import { fetchOverpass, fetchTerrarium } from './overpass';
import { onlineRoute, onlineSearch } from './online';
import { listPacks, removePack, savePack } from './storage';

export interface PackInfo { header: PackHeader; blob: Blob; size: number }
type Progress = (label: string, fraction: number | null) => void;

let packs: Pack[] = [];
/** Rozbalené části balíčků. Grafy jsou velké, proto se drží jen poslední dva. */
const TOWN = new Set(['city', 'town', 'village', 'hamlet']);
/** Začíná tak název, česky nebo u města i místně (Salcburk, Salzburg)? */
const called = (h: SearchHit, q: string) => fold(h.name).startsWith(q) || (TOWN.has(h.kind) && fold(h.context).startsWith(q));
const routers = new Map<string, Promise<Router>>();
const dems = new Map<string, Promise<Dem | null>>();
const indexes = new Map<string, Promise<SearchIndex>>();
const transits = new Map<string, Promise<Transit>>();
const key = (p: Pack) => `${p.header.id}@${p.header.created}`;

function lazy<T>(m: Map<string, Promise<T>>, p: Pack, make: () => Promise<T>, keep = 8): Promise<T> {
  const k = key(p);
  let v = m.get(k);
  if (v) m.delete(k); else { v = make(); v.catch(() => m.delete(k)); }
  m.set(k, v);
  while (m.size > keep) m.delete(m.keys().next().value!);
  return v;
}
const demOf = (p: Pack) => lazy(dems, p, async () => (p.has('dem') ? Dem.decode(await p.read('dem')) : null));
const routerOf = (p: Pack) => lazy(routers, p, async () => {
  const g = new Graph(await p.read('graph'));
  if (p.header.detail === 'main') g.reach = 40000;
  return new Router(g, await demOf(p));
}, 3);
const indexOf = (p: Pack) => lazy(indexes, p, async () => SearchIndex.decode(await p.read('search')), 10);
/** Města světa a obce Česka jsou v aplikaci vždy, i bez stažené mapy. */
let places: Promise<SearchIndex> | null = null;
const placesOf = () => (places ??= fetch(new URL('../core/places.txt', import.meta.url)).then(async (r) => { if (!r.ok) throw new Error(); return decodePlaces(await r.text()); }).catch((e) => { places = null; throw e; }));
const detailed = (at: LonLat) => covering([at]).some((p) => (p.header.detail ?? 'full') === 'full');
const transitOf = (p: Pack) => lazy(transits, p, async () => new Transit(decodeTimetable(await p.read('timetable'))), 2);

const LEVEL = { full: 0, roads: 1, main: 2 };
const maps = () => packs.filter((p) => p.header.kind === 'map');
const covering = (pts: LonLat[]) => maps().filter((p) => pts.every((q) => inBBox(p.header.bbox, q[0], q[1])))
  .sort((a, b) => LEVEL[a.header.detail ?? 'full'] - LEVEL[b.header.detail ?? 'full'] || bboxArea(a.header.bbox) - bboxArea(b.header.bbox));

async function withRouter<T>(pts: LonLat[], mode: Mode, fn: (r: Router, p: Pack) => T): Promise<T> {
  const all = covering(pts), usable = all.filter((p) => (mode === 'car' ? p.header.detail !== 'main' : p.header.detail === 'full'));
  if (!usable.length) {
    if (all.length) throw new RouteError('Pro toto místo máš jen silniční mapu. Stáhni si podrobnou oblast.');
    const each = pts.every((q) => covering([q]).length);
    throw new RouteError(each ? APART : 'Pro toto místo nemáš staženou mapu.');
  }
  let err: unknown;
  for (const p of usable) try { return fn(await routerOf(p), p); } catch (e) { if (!(e instanceof RouteError)) throw e; err ??= e; }
  throw err;
}

const transitFor = (pts: LonLat[]) => packs.filter((p) => p.header.kind === 'transit' && pts.every((q) => { const b = p.header.bbox; return inBBox([b[0] - 0.02, b[1] - 0.015, b[2] + 0.02, b[3] + 0.015], q[0], q[1]); }))
  .sort((a, b) => bboxArea(a.header.bbox) - bboxArea(b.header.bbox));

/** Místní trasy v mapách podrobnějších než `level`; výsledky se pamatují, varianty hlavní trasy mívají stejný začátek. */
function localIn(level: 'roads' | 'main', o: RouteOptions): Local {
  const known = new Map<string, Promise<Route | null>>();
  return (a, b) => {
    const k = [...a, ...b].join(), old = known.get(k);
    if (old) return old;
    const v = (async () => {
      for (const p of covering([a, b])) if (LEVEL[p.header.detail ?? 'full'] < LEVEL[level]) try { return (await routerOf(p)).route([a, b], 'car', o)[0]; } catch (e) { if (!(e instanceof RouteError)) throw e; }
      return null;
    })();
    known.set(k, v);
    return v;
  };
}

/**
 * Dálková trasa autem: místními silnicemi na nejbližší hlavní tah, po něm přes hranice a u cíle zase místními.
 */
async function longHaul(pts: LonLat[], main: Pack, o: RouteOptions): Promise<Plan> {
  const r = await routerOf(main), local = localIn('main', o), out: Route[] = [];
  const missing = new Set<string>();
  const hook = (p: LonLat, which: string): LonLat => {
    const s = r.g.snap(p[0], p[1], 'car');
    if (!s) throw new RouteError(`${which} není v dosahu žádná hlavní silnice.`);
    return [s.lon, s.lat];
  };
  const air = (a: LonLat, b: LonLat, which: string) => {
    const d = distance(a[0], a[1], b[0], b[1]);
    if (d < 30) return null;
    missing.add(which);
    return straight(a, b, (d * 1.4) / 11);
  };
  for (let i = 1; i < pts.length; i++) {
    const p = pts[i - 1], q = pts[i], names = [i === 1 ? 'U startu' : `U bodu ${i}`, i === pts.length - 1 ? 'U cíle' : `U bodu ${i + 1}`];
    const a = hook(p, names[0]), b = hook(q, names[1]);
    const fine = await refine(r.route([a, b], 'car', o)[0], p, q, local);
    out.push(...[fine.start ? null : air(p, a, names[0]), fine.route, fine.end ? null : air(b, q, names[1])].filter((x) => x !== null));
  }
  return { route: joinRoutes(out), notice: missing.size ? `${[...missing].join(' a ').replace(' a U', ' a u')} chybí podrobná mapa, úsek k hlavní silnici je jen vzdušnou čarou.` : undefined };
}

const full = () => maps().filter((p) => (p.header.detail ?? 'full') === 'full');
const away = (p: Pack, [x, y]: LonLat) => { const b = p.header.bbox; return distance(x, y, Math.min(b[2], Math.max(b[0], x)), Math.min(b[3], Math.max(b[1], y))); };
const closest = (at: LonLat, n: number) => full().sort((p, q) => away(p, at) - away(q, at)).slice(0, n);
/**
 * Kde hledat: celé Česko má přes 80 dílů a jejich rejstříky by se do paměti telefonu nevešly.
 * Stačí díly kolem uživatele a kolem měst, která v dotazu zmínil („Dlouhá Praha“).
 */
async function searchable(q: string, near: LonLat | null): Promise<Pack[]> {
  const f = full();
  if (f.length <= 6) return maps();
  const x = await placesOf().catch(() => null), words = fold(q).split(/[\s,]+/).filter((w) => w.length > 2 && !/\d/.test(w)), at: LonLat[] = near ? [near] : [];
  for (const w of [q, ...words]) for (const h of x?.find(w, near, 2) ?? []) if (called(h, fold(w.trim()))) at.push([h.lon, h.lat]);
  const pick = new Set(near ? closest(near, 4) : []);
  for (const p of at) { const c = covering([p]).find((m) => f.includes(m)); if (c && pick.size < 7) pick.add(c); }
  return [...pick, ...maps().filter((p) => !f.includes(p))];
}

/** Krajina, voda a domy vybrané oblasti z hotových dlaždic. Po osmi najednou, ať to server ani telefon nezahltí. */
async function landscape(b: BBox, onProgress: (f: number) => void): Promise<Backdrop> {
  const todo: [number, number, number][] = [], tiles = new Map<string, Uint8Array>();
  for (let z = 8; z <= 14; z++) for (let x = Math.floor(lonToTile(b[0], z)); x <= Math.floor(lonToTile(b[2], z)); x++) for (let y = Math.floor(latToTile(b[3], z)); y <= Math.floor(latToTile(b[1], z)); y++) todo.push([z, x, y]);
  let at = 0, done = 0;
  await Promise.all(Array.from({ length: 8 }, async () => {
    for (let t = todo[at++]; t; t = todo[at++]) {
      for (let i = 0; ; i++) try { const d = fromOpenMapTiles(await planetTile(...t), BACKDROP); if (d.length) tiles.set(t.join('/'), d); break; } catch (e) { if (i === 3) { at = todo.length; throw e; } await new Promise((r) => setTimeout(r, 1000 * 2 ** i)); }
      onProgress(++done / todo.length);
    }
  }));
  return { layers: BACKDROP, tiles };
}

const infos = (): PackInfo[] => packs.map((p) => ({ header: p.header, blob: p.blob, size: p.blob.size }));
const refresh = async () => { packs = await listPacks(); return infos(); };
const slug = (s: string) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 40) || 'oblast';

/** Leží všechny body v jedné mapě, která na tenhle způsob pohybu stačí? */
const withMap = (pts: LonLat[], mode: Mode) => covering(pts).some((p) => (mode === 'car' ? p.header.detail !== 'main' : (p.header.detail ?? 'full') === 'full'));
async function localRoute(a: { points: LonLat[]; mode: Mode; options: RouteOptions; alternatives: number }): Promise<Plan[]> {
  try {
    const { routes, level } = await withRouter(a.points, a.mode, (r, p) => ({ routes: r.route(a.points, a.mode, a.options, a.alternatives), level: p.header.detail }));
    if (level !== 'roads') return routes.map((route) => ({ route }));
    // Mapa silnic nezná každou ulici. Kde je podrobná mapa, začít a skončit podle ní.
    const local = localIn('roads', a.options), out: Plan[] = [];
    for (const x of routes) out.push({ route: (await refine(x, a.points[0], a.points[a.points.length - 1], local)).route });
    return a.options.goal === 'short' ? out.sort((x, y) => x.route.length - y.route.length) : out.sort((x, y) => x.route.duration - y.route.duration);
  } catch (e) {
    const areas = maps().filter((p) => (a.mode === 'car' ? p.header.detail !== 'main' : p.header.detail === 'full'));
    if (e instanceof RouteError && a.points.every((q) => areas.some((p) => inBBox(p.header.bbox, q[0], q[1])))) try {
      return [{ route: await stitch(areas.map((p) => ({ bbox: p.header.bbox, load: () => routerOf(p) })), a.points, a.mode, a.options) }];
    } catch (e2) { if (!(e2 instanceof RouteError)) throw e2; }
    const main = a.mode === 'car' && e instanceof RouteError ? covering(a.points).find((p) => p.header.detail === 'main') : undefined;
    if (!main) throw e;
    return [await longHaul(a.points, main, a.options)];
  }
}

const api = {
  list: () => refresh(),

  async download(a: { url: string; id: string; size: number }, say: Progress) {
    say('Stahuji', 0);
    const r = await fetch(a.url).catch(() => { throw new Error('Stažení selhalo. Jsi online?'); });
    if (!r.ok || !r.body) throw new Error(`Stažení selhalo (${r.status}).`);
    await savePack(a.id, r.body, (n) => say('Stahuji', Math.min(1, n / a.size)));
    return refresh();
  },

  /** Soubor z telefonu: hotový balíček, nebo zip s GTFS. */
  async importFile(a: { file: Blob; name: string }, say: Progress) {
    const magic = new Uint8Array(await a.file.slice(0, 4).arrayBuffer());
    if (magic[0] === 0x50 && magic[1] === 0x4b) {
      const name = a.name.replace(/\.zip$/i, '');
      say('Zpracovávám jízdní řády', 0);
      const { data } = await packTransit(a.file, { id: `mhd-${slug(name)}`, name: `MHD ${name}`, onProgress: (f) => say('Zpracovávám jízdní řády', f) });
      await savePack(`mhd-${slug(name)}`, new Blob([data]));
    } else {
      const p = await Pack.open(a.file);
      await savePack(p.header.id, a.file, (n) => say('Ukládám', n / a.file.size));
    }
    return refresh();
  },

  /** Vyrobí oblast přímo v telefonu z živých dat OpenStreetMap. */
  async buildArea(a: { name: string; bbox: BBox }, say: Progress) {
    say('Čekám na data OSM', null);
    // Město 8 × 8 km má přes 50 MB. Větší oblast po čtvrtinách, ať se odpověď vejde do paměti telefonu.
    const backdrop = await landscape(a.bbox, (f) => say('Stahuji mapu', f)).catch((e) => { console.info((e as Error).message); return undefined; });
    const parts = splitBBox(a.bbox, Math.min(5, Math.ceil(Math.sqrt(bboxArea(a.bbox) / 0.02)))), reader = overpassReader();
    let done = 0;
    for (const [i, b] of parts.entries()) {
      const label = parts.length > 1 ? `Stahuji OSM ${i + 1}/${parts.length}` : 'Stahuji OSM';
      let size = 0;
      const json = await fetchOverpass(b, (n) => { size = n; say(`${label} (${((done + n) / 1e6).toFixed(0)} MB)`, null); }, (sec) => say(`Server je přetížený, zkusím to znovu za ${sec} s`, null), !!backdrop);
      done += size; reader.add(json as never);
    }
    const osm = reader.data;
    const id = `moje-${slug(a.name)}`;
    const data = await buildPack(osm, { id, name: a.name, bbox: a.bbox, detail: 'full', backdrop, fetchTerrarium, onProgress: say });
    await savePack(id, new Blob([data]));
    return refresh();
  },

  async remove(a: { id: string }) {
    await removePack(a.id);
    return refresh();
  },

  /** Nejdřív z map v telefonu; kde chybí a je internet (`web`), spočítá trasu server. */
  async route(a: { points: LonLat[]; mode: Mode; options: RouteOptions; alternatives: number; web?: boolean }): Promise<Plan[]> {
    try {
      const own = await localRoute(a);
      // Dálková trasa s kusem vzdušnou čarou: server ji umí celou po silnicích.
      return a.web && own[0].notice ? await onlineRoute(a.points, a.mode, a.options, a.alternatives).catch(() => own) : own;
    } catch (e) {
      if (!a.web || !(e instanceof RouteError)) throw e;
      // Když mapa v telefonu je celá a cesta v ní nevede, je to skutečná odpověď.
      if (withMap(a.points, a.mode)) throw e;
      return await onlineRoute(a.points, a.mode, a.options, a.alternatives);
    }
  },
  webSearch: (a: { q: string; near: LonLat | null }) => onlineSearch(a.q, a.near),

  async loops(a: { start: LonLat; target: number; by: 'length' | 'time' | 'effort'; mode: Mode; options: RouteOptions; seed: number }): Promise<Plan[]> {
    return (await withRouter([a.start], a.mode, (r) => r.loops(a.start, a.target, a.mode, a.options, a.seed, a.by))).map((route) => ({ route }));
  },

  /** Je pro tyto body nahraný jízdní řád platný v daný den? */
  async transitStatus(a: { points: LonLat[]; day: number }): Promise<'none' | 'expired' | 'ok'> {
    const c = transitFor(a.points);
    if (!c.length) return 'none';
    const iso = new Date(a.day).toISOString().slice(0, 10);
    return c.some((p) => iso >= p.header.valid![0] && iso <= p.header.valid![1]) ? 'ok' : 'expired';
  },

  /**
   * Chůze + MHD. Vrátí spojení, která jsou rychlejší než dojít pěšky, a vždy i čistě pěší trasu.
   */
  async multimodal(a: { from: LonLat; to: LonLat; day: number; time: number; options: RouteOptions }): Promise<Plan[]> {
    const walk = (p: LonLat, q: LonLat) => withRouter([p, q], 'foot', (r) => r.route([p, q], 'foot', a.options)[0]);
    let onFoot: Route | null = null, failed: unknown = null;
    try { onFoot = await walk(a.from, a.to); } catch (e) { failed = e; }
    const iso = new Date(a.day).toISOString().slice(0, 10);
    const pack = transitFor([a.from, a.to]).find((p) => iso >= p.header.valid![0] && iso <= p.header.valid![1]);
    const plans: Plan[] = [];
    if (pack) {
      const t = await transitOf(pack), stops = t.stopPoints(), LIMIT = 1500;
      const reach = (p: LonLat) => withRouter([p], 'foot', (r) => r.reach(p, stops, a.options, LIMIT));
      const [access, egress] = [await reach(a.from), await reach(a.to)];
      const js = t.journeys({ from: a.from, to: a.to, day: a.day, time: a.time, access, egress, walkOnly: onFoot?.duration ?? 6 * 3600 });
      for (const j of js) {
        const segs: Segment[] = [];
        for (const l of j.legs) {
          if (l.type === 'ride') { segs.push({ type: 'ride', leg: l }); continue; }
          if (distance(l.from[0], l.from[1], l.to[0], l.to[1]) < 15) continue;
          const r = await walk(l.from, l.to).catch(() => straight(l.from, l.to, l.arr - l.dep));
          segs.push({ type: 'walk', route: r, toName: l.toName, dep: l.dep, arr: l.arr });
        }
        plans.push(combine(j, segs, a.day));
      }
    }
    if (onFoot) plans.push({ route: onFoot });
    if (!plans.length) throw failed ?? new RouteError('Spojení se nepodařilo najít.');
    return plans;
  },

  async search(a: { q: string; near: LonLat | null }): Promise<SearchHit[]> {
    const near = await searchable(a.q, a.near), all = await Promise.all(near.map(async (p) => (await indexOf(p)).find(a.q, a.near)));
    const seen = new Set<string>(), out: SearchHit[] = [];
    // Překrývající se balíčky vracejí totéž místo dvakrát.
    for (let i = 0; i < 12; i++) for (const l of all) {
      const h = l[i]; if (!h) continue;
      const k = `${h.name}|${h.lon.toFixed(2)}|${h.lat.toFixed(2)}`;
      if (!seen.has(k)) { seen.add(k); out.push(h); }
    }
    const far = (await placesOf().then((x) => x.find(a.q, a.near, 8), () => [])).filter((h) => !detailed([h.lon, h.lat]));
    const extra = far.filter((h) => !out.some((o) => o.name === h.name && distance(o.lon, o.lat, h.lon, h.lat) < 5000)).slice(0, 5).map((h) => ({ ...h, away: true }));
    for (const o of out) if (far.some((h) => o.name === h.name && distance(o.lon, o.lat, h.lon, h.lat) < 5000)) o.away = true;
    if (!out.length && !extra.length) {
      const alike = (await Promise.all(near.map(async (p) => (await indexOf(p)).fuzzy(a.q, a.near)))).flat(), towns = (await placesOf().then((x) => x.fuzzy(a.q, a.near), () => [])).map((h) => ({ ...h, away: !detailed([h.lon, h.lat]) }));
      return [...towns, ...alike].filter((h, i, l) => l.findIndex((o) => o.name === h.name && distance(o.lon, o.lat, h.lon, h.lat) < 5000) === i).slice(0, 8);
    }
    // „Salzburg“ je u nás Salcburk: když tak nic nezačíná, nabídnout i města, která se píšou podobně.
    const q = fold(a.q.trim()), alike = [...out, ...extra].some((h) => called(h, q)) ? [] : (await placesOf().then((x) => x.fuzzy(a.q, a.near, 2), () => [])).filter((h) => h.kind !== 'village').map((h) => ({ ...h, away: !detailed([h.lon, h.lat]) }));
    // Přesně napsané město patří nahoru, i když se podle něj jmenuje spousta ulic.
    const exact = extra.filter((h) => fold(h.name) === q || (TOWN.has(h.kind) && fold(h.context) === q)), rest = extra.filter((h) => !exact.includes(h));
    return [...alike, ...out.slice(0, 2), ...exact, ...out.slice(2, 15 - exact.length), ...rest].slice(0, 15);
  },

  /** Jen města a obce, pro výběr oblasti ke stažení. */
  async towns(a: { q: string; near: LonLat | null }): Promise<SearchHit[]> { const x = await placesOf(), r = x.find(a.q, a.near, 6); const q = fold(a.q.trim()), same = (h: SearchHit) => fold(h.name) === q || fold(h.context) === q; return r.some((h) => called(h, q)) ? [...r.filter(same), ...r.filter((h) => !same(h))] : [...x.fuzzy(a.q, a.near, 3), ...r].filter((h, i, l) => l.findIndex((o) => o.name === h.name && distance(o.lon, o.lat, h.lon, h.lat) < 5000) === i).slice(0, 6); },

  async nearby(a: { kinds: string[]; at: LonLat }): Promise<SearchHit[]> {
    const all = (await Promise.all(closest(a.at, 5).filter((p) => away(p, a.at) < 30000).map(async (p) => (await indexOf(p)).nearby(a.kinds, a.at)))).flat().sort((x, y) => x.dist! - y.dist!);
    // Překrývající se oblasti obsahují totéž místo dvakrát.
    return all.filter((h, i) => !all.slice(0, i).some((o) => o.name === h.name && distance(o.lon, o.lat, h.lon, h.lat) < 15)).slice(0, 15);
  },

  async describe(a: { at: LonLat }): Promise<{ label: string; ele: number | null }> {
    const p = covering([a.at])[0];
    if (!p) return { label: await placesOf().then((x) => x.describe(a.at[0], a.at[1]), () => ''), ele: null };
    const e = (await demOf(p))?.at(a.at[0], a.at[1]) ?? NaN;
    return { label: (await indexOf(p)).describe(a.at[0], a.at[1]), ele: Number.isFinite(e) ? Math.round(e) : null };
  },

  /** Doplní výšky bodům, kterým chybí (GPX bez <ele>). */
  async elevations(a: { coords: LonLat[] }): Promise<(number | null)[]> {
    const p = covering(a.coords)[0], d = p ? await demOf(p) : null;
    return a.coords.map((c) => { const e = d?.at(c[0], c[1]) ?? NaN; return Number.isFinite(e) ? e : null; });
  },
};

function straight(from: LonLat, to: LonLat, sec: number): Route {
  const l = distance(from[0], from[1], to[0], to[1]);
  return { mode: 'foot', coords: [[...from, 0], [...to, 0]], dist: [0, l], time: [0, sec], length: l, duration: sec, up: 0, down: 0, maneuvers: [], limits: [], hasElevation: false, surfaces: { paved: 0, gravel: 0, ground: 0, unknown: l } };
}

export type Api = { [K in keyof typeof api]: (...a: Parameters<(typeof api)[K]>) => Promise<Awaited<ReturnType<(typeof api)[K]>>> };

// Po jednom: vyhledávací pole routeru jsou sdílená a úložiště nesnese souběh.
let queue: Promise<unknown> = Promise.resolve();
const PARALLEL = new Set(['search', 'webSearch', 'nearby', 'describe', 'elevations', 'transitStatus']);
self.onmessage = (ev: MessageEvent<{ id: number; method: keyof typeof api; arg: never }>) => {
  const { id, method, arg } = ev.data;
  let last = 0;
  const say: Progress = (label, fraction) => { const n = Date.now(); if (n - last < 100 && fraction !== 0) return; last = n; self.postMessage({ id, progress: { label, fraction } }); };
  const go = async () => {
    try { self.postMessage({ id, ok: await (api[method] as (a: never, s: Progress) => unknown)(arg, say) }); }
    catch (e) { self.postMessage({ id, error: e instanceof Error ? e.message : String(e) }); }
  };
  if (PARALLEL.has(method)) void go(); else queue = queue.then(go);
};
