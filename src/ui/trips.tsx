import { useEffect, useMemo, useState } from 'preact/hooks';
import { findGaps } from '../core/gaps';
import type { Plan } from '../core/plan';
import type { Mode } from '../core/routing/graph';
import { calendarEvent, type Period, segmentStarts, summarize, trackDistance, trackStats } from '../core/stats';
import { hm, km, mins, MODE, pace, stopwatch } from '../app/format';
import { exportItem, itemToPlan, patchItem, removeItem, repairTrack, share, unrepairTrack } from '../app/library';
import { startNav } from '../app/navigation';
import { LEVEL_NAME, levelOf } from '../core/effort';
import * as S from '../app/state';
import { duskOn } from '../core/tracker';
import type { Route } from '../core/routing/router';
import { trip } from '../app/weather';
import { fit, scrub } from '../map/mapview';
import { Btn, Elevation, Icon, Seg, Sheet } from './bits';
import { WxTrip } from './wx';

const kmh = (ms: number) => `${(ms * 3.6).toLocaleString('cs', { maximumFractionDigits: 1, minimumFractionDigits: 1 })} km/h`;
/** V běhu tempo, jinak rychlost – tak, jak se to říká. */
const rate = (ms: number, m: Mode) => (m === 'run' ? `${pace(1000 / ms)} /km` : kmh(ms));
export const whenText = (ms: number, now = Date.now()) => {
  const d = new Date(ms), days = Math.round((new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime() - new Date(new Date(now).setHours(0, 0, 0, 0)).getTime()) / 86400000);
  return `${days === 0 ? 'dnes' : days === 1 ? 'zítra' : days === -1 ? 'včera' : d.toLocaleDateString('cs', { weekday: 'short', day: 'numeric', month: 'numeric' })} ${hm(ms)}`;
};
export const openItem = (id: string) => { S.itemId.value = id; S.panel.value = 'item'; };

const Tiles = ({ list }: { list: [string, string][] }) => <dl class="tiles">{list.map(([k, v]) => <div key={k}><dt>{k}</dt><dd>{v}</dd></div>)}</dl>;

/** Rychlost podél trasy; prst nebo myš ukáže hodnotu i místo na mapě. */
function SpeedChart({ speeds, length, mode, avg, coords, starts }: { speeds: number[]; length: number; mode: Mode; avg: number; coords: [number, number, number | null][]; starts: number[] }) {
  const [at, setAt] = useState<number | null>(null), W = 340, H = 72, n = speeds.length;
  const dist = useMemo(() => trackDistance(coords, starts), [coords]);
  if (n < 5) return null;
  const top = Math.max(...speeds) * 1.05, x = (i: number) => ((i + 0.5) / n) * W, y = (v: number) => H - (v / top) * (H - 4);
  const move = (e: PointerEvent) => {
    const r = (e.currentTarget as Element).getBoundingClientRect(), i = Math.max(0, Math.min(n - 1, Math.floor(((e.clientX - r.left) / r.width) * n)));
    setAt(i); const j = dist.findIndex((d) => d >= ((i + 0.5) / n) * length); scrub.value = [coords[Math.max(0, j)][0], coords[Math.max(0, j)][1]];
  };
  const end = () => { setAt(null); scrub.value = null; };
  return (
    <figure class="ele">
      <figcaption>{at === null ? <><span>{mode === 'run' ? 'Tempo' : 'Rychlost'} po trase</span><span>čárkovaně průměr {rate(avg, mode)}</span></> : <><span>{rate(speeds[at], mode)}</span><span>{km(((at + 0.5) / n) * length)}</span></>}</figcaption>
      <svg viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" role="img" aria-label={`Rychlost po trase, průměr ${rate(avg, mode)}`} onPointerDown={move} onPointerMove={(e) => { if (e.buttons || e.pointerType === 'mouse') move(e); }} onPointerUp={end} onPointerLeave={end} onPointerCancel={end}>
        <line class="avg" x1="0" x2={W} y1={y(avg)} y2={y(avg)} />
        <path class="line" d={speeds.map((v, i) => `${i ? 'L' : 'M'}${x(i).toFixed(1)} ${y(v).toFixed(1)}`).join('')} />
        {at !== null && <line x1={x(at)} x2={x(at)} y1="0" y2={H} />}
      </svg>
    </figure>
  );
}

/** Upozorní, když tě cestou pěšky, během nebo na kole zastihne tma. */
export function DuskNote({ route, at }: { route: Route; at: number }) {
  const d = route.mode === 'car' ? null : duskOn(route, at);
  return d ? <p class="wx dusk"><Icon n="moon" size={24} /><span>Setmí se v {hm(d.time)}, to budeš {d.along < 500 ? 'na začátku' : `na ${km(d.along)}`}. Vezmi si světlo.</span></p> : null;
}

export function ItemSheet() {
  const i = S.items.value.find((x) => x.id === S.itemId.value), [p, setP] = useState<Plan | null>(null);
  useEffect(() => { if (i) fit(i.coords.flat() as never); }, [i?.id]);
  useEffect(() => { setP(null); if (i && i.kind !== 'overlay') void itemToPlan(i).then(setP, () => {}); }, [i?.id, i?.coords]);
  const planned = i?.plannedAt ?? null;
  useEffect(() => { trip.value = p && planned ? { plan: p, at: planned } : null; return () => { trip.value = null; }; }, [p, planned]);
  const st = useMemo(() => (i?.times ? trackStats(i.coords.flat(), i.times, { foot: 1000, run: 1000, bike: 5000, car: 10000 }[i.mode], segmentStarts(i.coords)) : null), [i?.id, i?.mode, i?.coords]);
  const gaps = useMemo(() => (i?.times ? findGaps(i.coords, i.times) : []), [i?.coords]), [busy, setBusy] = useState(false);
  if (!i) return null;
  const back = () => { S.panel.value = 'library'; }, flat = i.coords.flat(), track = i.kind === 'track';
  const local = (ms: number) => new Date(ms - new Date(ms).getTimezoneOffset() * 60000).toISOString().slice(0, 16);
  const dflt = () => { const d = new Date(); d.setDate(d.getDate() + 1); d.setHours(9, 0, 0, 0); return d.getTime(); };
  const setPlan = (t: number | null) => void patchItem(i.id, { plannedAt: t ?? undefined });
  const edit = () => { S.set({ mode: i.mode }); S.plans.value = []; S.stops.value = i.via!; S.departAt.value = planned && planned > Date.now() ? planned : null; S.panel.value = 'plan'; };
  const toCalendar = () => void share(`${i.name.replace(/[\\/:*?"<>|]+/g, ' ')}.ics`, calendarEvent({ id: i.id, name: i.name, start: planned!, duration: p?.route.duration ?? 3600, note: `${MODE[i.mode].name}, ${km(i.length)}${i.up ? `, stoupání ${i.up} m` : ''}` }), 'text/calendar');
  return (
    <Sheet title={i.name} back={back} foot={<>
      {p && <Btn icon="arrow" class="primary" onClick={() => startNav(p, i.name)}>{track ? 'Vést znovu' : MODE[i.mode].go}</Btn>}
      <Btn icon="share" onClick={() => void exportItem(i)}>{i.geojson ? 'GeoJSON' : 'GPX'}</Btn>
      <Btn icon="trash" aria-label="Smazat" onClick={() => { if (confirm(`Smazat „${i.name}“?`)) { back(); void removeItem(i.id); } }} /></>}>
      <p class="meta">{MODE[i.mode].name}{track ? ` · ${new Date(i.created).toLocaleDateString('cs', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' })} ${hm(i.times?.[0] ?? i.created)}` : ''}</p>
      {st ? <Tiles list={[['Vzdálenost', km(st.length)], ['Čas v pohybu', stopwatch(st.moving)], [i.mode === 'run' ? 'Průměrné tempo' : 'Průměr', rate(st.avg, i.mode)], [i.mode === 'run' ? 'Nejvyšší tempo' : 'Nejvíc', rate(st.max, i.mode)], ['Nastoupáno', `${Math.round(i.up)} m`], ['Zastávky', st.paused < 60 ? 'žádné' : mins(st.paused)]]} />
        : <Tiles list={[['Vzdálenost', km(i.length)], ...(p || i.duration ? [['Zabere', mins(p?.route.duration ?? i.duration!)] as [string, string]] : []), ...(i.up ? [['Stoupání', `${i.up} m`] as [string, string]] : []), ...(levelOf(i.mode, i.length, i.up) ? [['Obtížnost', LEVEL_NAME[levelOf(i.mode, i.length, i.up)!]] as [string, string]] : [])]} />}

      {gaps.length > 0 && <div class="note"><p>{gaps.length === 1 ? 'Jednou telefon' : `${gaps.length}× telefon`} přestal posílat polohu, celkem na {mins(gaps.reduce((t, g) => t + g.time, 0))}. V mapě je tam rovná čára.</p>
        <button type="button" class="link" disabled={busy} onClick={() => { setBusy(true); void repairTrack(i).finally(() => setBusy(false)); }}>{busy ? 'Hledám cestu…' : 'Doplnit podle mapy'}</button></div>}
      {i.orig && <p class="meta">Část trasy je doplněná podle mapy. <button type="button" class="link" onClick={() => void unrepairTrack(i)}>Vrátit původní záznam</button></p>}

      {i.kind === 'route' && <>
        <h3>Naplánovat</h3>
        {planned ? <>
          <label class="when"><span>Vyrazím</span><input type="datetime-local" value={local(planned)} onChange={(e) => { const v = Date.parse(e.currentTarget.value); if (Number.isFinite(v)) setPlan(v); }} /></label>
          <WxTrip />
          {p && <DuskNote route={p.route} at={planned} />}
          <div class="row"><Btn icon="cal" onClick={toCalendar}>Připomenout v kalendáři</Btn><Btn onClick={() => setPlan(null)}>Zrušit termín</Btn></div>
        </> : <div class="row"><Btn icon="cal" onClick={() => setPlan(dflt())}>Vybrat den a čas</Btn></div>}
      </>}

      {p && <Elevation route={p.route} />}
      {st && <SpeedChart speeds={st.speeds} length={st.length} mode={i.mode} avg={st.avg} coords={flat} starts={segmentStarts(i.coords)} />}
      {st && st.splits.length > 1 && <details class="splits"><summary>Po úsecích</summary><table>
        <thead><tr><th>Úsek</th><th>Čas</th><th>{i.mode === 'run' ? 'Tempo' : 'Rychlost'}</th><th>Výška</th></tr></thead>
        <tbody>{st.splits.map((s, k) => <tr key={k}><td>{s.length > 999 ? `${k + 1}. (${km(s.length)})` : km(s.length)}</td><td>{stopwatch(s.time)}</td><td>{rate(s.length / s.time, i.mode)}</td><td>{s.climb > 0 ? '+' : s.climb < -0.5 ? '−' : ''}{Math.abs(Math.round(s.climb))} m</td></tr>)}</tbody></table></details>}

      <div class="row">
        {i.via && <Btn icon="route" onClick={edit}>Upravit trasu</Btn>}
        {i.kind !== 'overlay' && <Btn icon="swap" onClick={() => void itemToPlan(i, true).then((q) => startNav(q, i.name))}>Opačným směrem</Btn>}
        <Btn onClick={() => { const n = prompt('Název', i.name); if (n?.trim()) void patchItem(i.id, { name: n.trim() }); }}>Přejmenovat</Btn>
        {track && <Btn onClick={() => { const all = Object.keys(MODE) as Mode[]; void patchItem(i.id, { mode: all[(all.indexOf(i.mode) + 1) % all.length] }); }}><Icon n={i.mode} size={20} />Změnit na {MODE[(Object.keys(MODE) as Mode[])[((Object.keys(MODE) as Mode[]).indexOf(i.mode) + 1) % 4]].name.toLowerCase()}</Btn>}
      </div>
    </Sheet>
  );
}

/** Týdenní cíl v kilometrech, zvlášť pro každý pohyb. */
function Goal({ m, done, now }: { m: Mode | 'all'; done: number; now: boolean }) {
  const goals = S.settings.value.goals, g = goals[m];
  const edit = () => {
    const v = prompt('Kolik kilometrů týdně? Nula cíl zruší.', String(g ?? (m === 'bike' ? 50 : 20)))?.trim().replace(',', '.');
    if (!v) return;
    if (!Number.isFinite(+v) || +v < 0) { S.say('Zadej číslo, třeba 20.'); return; }
    S.set({ goals: { ...goals, [m]: Math.min(5000, +v) || undefined } });
  };
  if (!g) return <button type="button" class="link" onClick={edit}>Nastavit týdenní cíl</button>;
  const left = g * 1000 - done, daysLeft = 7 - ((new Date(S.clock.value).getDay() + 6) % 7);
  return (
    <button type="button" class="goal" onClick={edit} aria-label={`Týdenní cíl ${g} km, hotovo ${km(done)}. Upravit.`}>
      <span><b>{left <= 0 ? 'Cíl splněn' : `Do cíle ${km(left)}`}</b><small>{left > 0 && now && daysLeft > 1 ? `${km(left / daysLeft)} denně` : `z ${g.toLocaleString('cs')} km`}</small></span>
      <i><i style={{ width: `${Math.min(100, (done / (g * 1000)) * 100)}%` }} /></i>
    </button>
  );
}

export function StatsSheet() {
  const [period, setPeriod] = useState<Period>('week'), [back, setBack] = useState(0), [m, setM] = useState<Mode | 'all'>('all'), [bar, setBar] = useState<number | null>(null);
  const tracks = S.items.value.filter((i) => i.kind === 'track'), mine = tracks.filter((i) => m === 'all' || i.mode === m);
  const s = summarize(mine, period, S.clock.value, back), top = Math.max(1, ...s.bars.map((b) => b.length));
  const longest = mine.reduce<S.Item | null>((a, i) => (!a || i.length > a.length ? i : a), null), highest = mine.reduce<S.Item | null>((a, i) => (i.up > (a?.up ?? 20) ? i : a), null);
  const best = useMemo(() => {
    const out = new Map<number, { time: number; item: S.Item }>();
    if (m === 'run') for (const i of mine) for (const b of (i.times && trackStats(i.coords.flat(), i.times, 1000, segmentStarts(i.coords))?.best) || []) if (b.time < (out.get(b.length)?.time ?? Infinity)) out.set(b.length, { time: b.time, item: i });
    return [...out].sort((a, b) => a[0] - b[0]);
  }, [m, S.items.value]);
  const rec = (name: string, val: string, i: S.Item) => <li key={name}><button type="button" onClick={() => openItem(i.id)}><Icon n={i.mode} /><span>{name}<small>{i.name}</small></span><b>{val}</b></button></li>;
  return (
    <Sheet title="Statistiky" back={() => { S.panel.value = 'menu'; }}>
      {!tracks.length ? <div class="empty"><p>Statistiky se počítají z nahraných tras. Zapni záznam a vyraz, nebo nahraj GPX z hodinek.</p></div> : <>
        <Seg label="Pohyb" value={m} options={[['all', 'Vše'], ['foot', 'Chůze'], ['run', 'Běh'], ['bike', 'Kolo'], ['car', 'Auto']]} set={(v) => { setM(v); setBar(null); }} />
        <Seg label="Období" value={period} options={[['week', 'Týden'], ['month', 'Měsíc'], ['year', 'Rok'], ['all', 'Celkem']]} set={(v) => { setPeriod(v); setBack(0); setBar(null); }} />
        <div class="period">
          {period !== 'all' && <button type="button" class="ghost" aria-label="Předchozí období" onClick={() => { setBack(back + 1); setBar(null); }}><Icon n="back" /></button>}
          <strong>{bar === null ? s.label : s.bars[bar].full}</strong>
          {period !== 'all' && <button type="button" class="ghost next" aria-label="Další období" disabled={!back} onClick={() => { setBack(back - 1); setBar(null); }}><Icon n="back" /></button>}
        </div>
        <p class="hero">{km(bar === null ? s.length : s.bars[bar].length)}</p>
        <div class="bars" role="group" aria-label={`Vzdálenost, ${s.label}`} onPointerLeave={(e) => { if (e.pointerType === 'mouse') setBar(null); }}>
          {s.bars.map((b, i) => <button type="button" key={i} aria-label={`${b.full}: ${km(b.length)}`} aria-pressed={bar === i} onPointerEnter={(e) => { if (e.pointerType === 'mouse') setBar(i); }} onClick={(e) => setBar(bar === i && (e as unknown as PointerEvent).pointerType !== 'mouse' ? null : i)}><i style={{ height: `${b.length ? Math.max(3, Math.round((b.length / top) * 126)) : 0}px` }} /><small>{b.label}</small></button>)}
        </div>
        {period === 'week' && <Goal m={m} done={s.length} now={back === 0} />}
        <Tiles list={[['Cest', String(s.count)], ['V pohybu', s.time ? mins(s.time) : '0 min'], ['Nastoupáno', `${Math.round(s.up).toLocaleString('cs')} m`]]} />
        {longest && <><h3>Rekordy{m === 'all' ? '' : `: ${MODE[m].name.toLowerCase()}`}</h3>
          <ul class="list">{rec('Nejdelší', km(longest.length), longest)}{highest && rec('Nejvíc nastoupáno', `${highest.up} m`, highest)}
            {best.map(([L, b]) => rec(L > 21000 ? 'Půlmaraton' : `${L / 1000} km`, stopwatch(b.time), b.item))}</ul></>}
      </>}
    </Sheet>
  );
}

/** Nejbližší naplánovaná cesta na úvodní obrazovce, dnešní a zítřejší, zmizí dvě hodiny po termínu. */
export function NextTrip() {
  const now = S.clock.value, end = new Date(now).setHours(48, 0, 0, 0);
  const i = S.items.value.filter((x) => x.plannedAt && x.plannedAt > now - 7200000 && x.plannedAt < end).sort((a, b) => a.plannedAt! - b.plannedAt!)[0];
  return i ? <button type="button" class="nexttrip" onClick={() => openItem(i.id)}><Icon n={i.mode} size={22} /><span><b>{i.name}</b><small>{whenText(i.plannedAt!, now)} · {km(i.length)}</small></span></button> : null;
}
