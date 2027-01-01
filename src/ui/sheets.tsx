import { signal } from '@preact/signals';
import { useEffect, useRef, useState } from 'preact/hooks';
import type { Plan } from '../core/plan';
import { vehicleName } from '../core/plan';
import type { Mode } from '../core/routing/graph';
import type { Goal } from '../core/routing/profiles';
import { parseCoords } from '../core/coords';
import { KIND_LABEL, NEARBY, type SearchHit } from '../core/search';
import { bboxArea, bboxAround, bboxContains, distance, inBBox } from '../core/geo';
import { dayTime, hm, km, latLon, mb, mins, MODE } from '../app/format';
import { call } from '../app/engine';
import { backup, exportPlan, importFiles, patchItem, removePoint, savePlan, savePoint, setRole } from '../app/library';
import { startNav } from '../app/navigation';
import { buildArea, cellAt, cells, cellsAround, downloadMany, downloadPack, isCell, mapped, neededFor, removeCells, removePack } from '../app/packs';
import { inCzechia } from '../map/protocol';
import { clearPlan, findLoops, ME, planFrom, planTo, resolved, setStop } from '../app/planner';
import { clearStand, corrected, standHere, startGps } from '../app/gps';
import { startDraw } from './draw';
import { levelText } from './level';
import { effort, type Level, LEVEL_NAME, levelOf } from '../core/effort';
import { DuskNote, openItem, whenText } from './trips';
import { WxNote } from './wx';
import { startRec, stopRec } from '../app/recorder';
import * as S from '../app/state';
import { LESSONS, pattern } from '../core/vibration';
import { canVibrate, play } from '../app/vibration';
import { hasCzechVoice, speak } from '../app/voice';
import { LAYER_DEFS, type LayerKey } from '../map/layers';
import { areaBox, areaHalf, fit, getMap, visibleCenter } from '../map/mapview';
import { Btn, Elevation, Icon, Seg, Sheet, Slider, Switch } from './bits';

const ROLES: ['home' | 'work', string][] = [['home', 'Domů'], ['work', 'Do práce']];
const go = (p: S.Panel) => () => { S.panel.value = p; };
const MODES: [Mode, string][] = [['foot', 'Chůze'], ['run', 'Běh'], ['bike', 'Kolo'], ['car', 'Auto']];
export function ModeBar() {
  return <div class="modes" role="radiogroup" aria-label="Způsob pohybu">{MODES.map(([m, t]) => <button type="button" role="radio" aria-checked={S.mode.value === m} onClick={() => S.set({ mode: m })}><Icon n={m} size={22} /><span>{t}</span></button>)}</div>;
}

const CAR = new Set(['fuel', 'charging', 'parking']);
export function Search() {
  const [q, setQ] = useState(''), [hits, setHits] = useState<SearchHit[]>([]), [busy, setBusy] = useState(false), input = useRef<HTMLInputElement>(null), last = useRef(0);
  useEffect(() => { input.current?.focus(); }, []);
  useEffect(() => {
    const my = ++last.current;
    // Souřadnice i odkaz z jiné mapy jdou vložit přímo.
    const c = parseCoords(q);
    if (c) { const [lat, lon] = c; setHits([{ name: latLon(lat, lon), kind: 'saved', context: /\/\/|geo:/.test(q) ? 'Místo z odkazu' : 'Souřadnice', lon, lat }]); return; }
    if (q.trim().length < 2) { setHits([]); return; }
    setBusy(true);
    const t = setTimeout(async () => {
      try { const r = await call('search', { q, near: S.nearHere() }); if (my === last.current) setHits(r); } catch { /* bez map prázdné */ } finally { if (my === last.current) setBusy(false); }
    }, 90);
    return () => clearTimeout(t);
  }, [q]);
  const target = S.searchFor.value;
  const [web, setWeb] = useState('');
  const onWeb = () => {
    const my = ++last.current; setBusy(true); setWeb(q); input.current?.blur();
    call('webSearch', { q, near: S.nearHere() }).then((r) => { if (my === last.current) { setHits(r); if (!r.length) S.say('Ani na internetu se nic nenašlo.'); } }, (e: Error) => { if (my === last.current) S.say(e.message); }).finally(() => { if (my === last.current) setBusy(false); });
  };
  const [kind, setKind] = useState<string | null>(null);
  const show = (k: string | null) => {
    setKind(k); if (!k) { setHits([]); return; }
    const my = ++last.current; setHits([]); setBusy(true); input.current?.blur();
    void call('nearby', { kinds: NEARBY[k].kinds, at: from }).then((r) => { if (my === last.current) setHits(r); }, () => {}).finally(() => { if (my === last.current) setBusy(false); });
  };
  // Řadí se podle toho, na co se člověk dívá, ale vzdálenost ho zajímá od něj.
  const from = S.gps.value ? ([S.gps.value.lon, S.gps.value.lat] as [number, number]) : S.nearHere();
  const choose = (h: { name: string; lon: number; lat: number }, hit?: SearchHit) => {
    const p = { lon: h.lon, lat: h.lat, label: h.name };
    if (hit) { S.recent.value = [hit, ...S.recent.value.filter((r) => r.lon !== hit.lon)].slice(0, 6); localStorage.setItem('mep-recent', JSON.stringify(S.recent.value)); }
    if (target >= 0) { setStop(target, p); S.panel.value = 'plan'; } else { S.picked.value = p; S.panel.value = 'point'; S.follow.value = 'free'; getMap().flyTo({ center: [p.lon, p.lat], zoom: hit?.away ? 11 : Math.max(15, S.view.value.zoom), duration: 700 }); }
  };
  const fold = q.trim().toLowerCase(), saved = S.points.value.filter((p) => !fold || p.name.toLowerCase().includes(fold));
  const noMaps = S.packsLoaded.value && !S.packs.value.some((p) => p.header.kind === 'map');
  const offer = S.online.value && S.settings.value.webMap && q.trim().length > 2 && web !== q && !parseCoords(q) && !/https?:/.test(q);
  return (
    <div class="search" role="dialog" aria-label="Hledání">
      <form onSubmit={(e) => { e.preventDefault(); if (hits[0]) choose(hits[0], hits[0]); else if (offer) onWeb(); }}>
        <button type="button" class="ghost" aria-label="Zpět" onClick={() => { S.panel.value = target >= 0 ? 'plan' : 'none'; }}><Icon n="back" /></button>
        <input id="q" ref={input} type="search" enterkeyhint="search" autocomplete="off" placeholder={target === 0 ? 'Odkud?' : 'Místo, ulice a číslo, souřadnice'} value={q} onInput={(e) => { setKind(null); setQ(e.currentTarget.value); }} />
      </form>
      {!q && <div class="near" role="group" aria-label="Poblízku">{Object.entries(NEARBY).filter(([k]) => (S.mode.value === 'car' ? !['shelter', 'bikeshop', 'water'].includes(k) : !['fuel', 'charging', 'parking'].includes(k)) && (k !== 'bikeshop' || S.mode.value === 'bike')).sort(([a], [b]) => (S.mode.value === 'car' ? Number(CAR.has(b)) - Number(CAR.has(a)) : 0)).map(([k, n]) => <button type="button" key={k} aria-pressed={kind === k} onClick={() => show(kind === k ? null : k)}><Icon n={ICON[k] ?? k} size={22} />{n.label}</button>)}</div>}
      <ul class="list">
        {target >= 0 && !q && !kind && <li><button type="button" onClick={() => { startGps(); setStop(target, ME); S.panel.value = 'plan'; }}><Icon n="locate" /><span>Moje poloha</span></button></li>}
        {target >= 0 && !q && !kind && <li><button type="button" onClick={() => { S.panel.value = 'plan'; pickOnMap.value = target; S.say('Klepni na místo v mapě'); }}><Icon n="pin" /><span>Vybrat na mapě</span></button></li>}
        {!q && !kind && ROLES.map(([r, t]) => { const p = S.points.value.find((x) => x.role === r); return p ? <li key={r}><button type="button" onClick={() => choose(p)}><Icon n={r} /><span>{t}</span>{S.gps.value && <em>{km(distance(S.gps.value.lon, S.gps.value.lat, p.lon, p.lat))}</em>}</button></li> : null; })}
        {(kind ? [] : saved).filter((p) => q || !p.role).slice(0, 5).map((p) => <li key={p.id}><button type="button" onClick={() => choose(p)}><Icon n="star" /><span>{p.name}<small>Uložený bod</small></span></button></li>)}
        {(q.trim().length < 2 && !kind ? S.recent.value : hits).map((h) => <li key={`${h.name}${h.lon}`}><button type="button" onClick={() => choose(h, h)}><Icon n={ICON[h.kind] ?? 'pin'} /><span>{h.name}<small>{[h.kind !== 'saved' && h.name !== KIND_LABEL[h.kind] && !kind && KIND_LABEL[h.kind], h.context !== h.name && h.context, h.away && 'mapa není stažená'].filter(Boolean).join(', ')}</small></span>{h.dist !== undefined && <em>{km(distance(...from, h.lon, h.lat))}</em>}</button></li>)}
      </ul>
      {offer && !kind && <div class="row"><Btn icon="search" onClick={onWeb}>Hledat „{q.trim()}“ na internetu</Btn></div>}
      {kind && !hits.length && !busy && <div class="empty"><p>{noMaps ? 'Zatím nemáš staženou žádnou mapu.' : `${NEARBY[kind].label}: do 30 km ve stažených podrobných mapách nic není.`}</p>{noMaps && <Btn class="primary" icon="download" onClick={go('maps')}>Stáhnout mapu</Btn>}</div>}
      {q.trim().length > 1 && !hits.length && !busy && !saved.length && (noMaps
        ? <div class="empty"><p>Bez stažené mapy se v telefonu dají najít jen města a obce. Ulice a místa přibydou s mapou.</p><Btn class="primary" icon="download" onClick={go('maps')}>Stáhnout mapu</Btn></div>
        : /https?:/.test(q) ? <div class="empty"><p>V tomhle odkazu souřadnice nejsou. Zkrácené odkazy nejdřív otevři a zkopíruj celou adresu.</p></div>
        : <div class="empty"><p>„{q}“ ve stažených mapách není. Zkus kratší název, nebo stáhni oblast, kde to leží.</p></div>)}
    </div>
  );
}
const ICON: Record<string, string> = { street: 'route', address: 'home', water: 'water', spring: 'spring', shelter: 'shelter', toilets: 'toilets', viewpoint: 'viewpoint', peak: 'peak', fuel: 'fuel', charging: 'charging', parking: 'parking', stop: 'bus', station: 'station', hospital: 'hospital', pharmacy: 'pharmacy', castle: 'castle', food: 'food', shop: 'shop', atm: 'atm', bikeshop: 'bikeshop', saved: 'pin' };
/** Čeká se na klepnutí do mapy pro daný bod trasy. */
export const pickOnMap = signal<number | null>(null);

export function PointSheet() {
  const p = S.picked.value;
  const [info, setInfo] = useState<{ label: string; ele: number | null } | null>(null);
  useEffect(() => { setInfo(null); if (p) void call('describe', { at: [p.lon, p.lat] }).then(setInfo, () => {}); }, [p?.lon, p?.lat]);
  if (!p) return null;
  const saved = S.points.value.find((q) => Math.abs(q.lon - p.lon) < 1e-5 && Math.abs(q.lat - p.lat) < 1e-5);
  const title = p.label || info?.label || 'Bod na mapě', place = { ...p, label: title };
  const me = S.gps.value, known = !S.packsLoaded.value || mapped([p.lon, p.lat]);
  const share = async () => {
    const url = `${location.origin}${location.pathname}#p=${p.lat.toFixed(5)},${p.lon.toFixed(5)}`, text = `${title}\n${latLon(p.lat, p.lon)}`;
    try { if (navigator.share) await navigator.share({ title, text, url }); else { await navigator.clipboard.writeText(`${text}\n${url}`); S.say('Zkopírováno'); } } catch { /* zrušeno */ }
  };
  return (
    <Sheet title={title} foot={<><Btn icon="arrow" class="primary" onClick={() => { startGps(); planTo(place); }}>Navigovat sem</Btn><Btn onClick={() => planFrom(place)}>Odsud</Btn></>}>
      <p class="meta">{[p.label && info?.label !== title && info?.label, me && `${km(distance(me.lon, me.lat, p.lon, p.lat))} vzdušně`, info?.ele != null && `${info.ele} m n. m.`].filter(Boolean).join(' · ')}</p>
      <button type="button" class="coords" onClick={() => { void navigator.clipboard?.writeText(latLon(p.lat, p.lon)).then(() => S.say('Souřadnice zkopírovány')); }}>{latLon(p.lat, p.lon)}<small>klepnutím zkopíruješ</small></button>
      <div class="row">
        {saved ? <Btn icon="trash" onClick={() => void removePoint(saved.id)}>Odebrat z uložených</Btn>
          : <Btn icon="star" onClick={() => { const n = prompt('Název bodu', title); if (n?.trim()) void savePoint({ name: n.trim(), lon: p.lon, lat: p.lat }).then(() => S.say('Bod uložen')); }}>Uložit</Btn>}
        {ROLES.map(([r]) => !S.points.value.some((x) => x.role === r) && <Btn icon={r} onClick={() => void setRole(r, p).then(() => S.say(r === 'home' ? 'Domov uložen. Najdeš ho v hledání.' : 'Práce uložena. Najdeš ji v hledání.'))}>{r === 'home' ? 'Tady bydlím' : 'Tady pracuju'}</Btn>)}
        <Btn icon="share" onClick={() => void share()}>Sdílet</Btn>
        {!known && <Btn icon="download" onClick={() => { areaAt.value = [p.lon, p.lat]; S.panel.value = 'maps'; }}>Stáhnout mapu okolí</Btn>}
        {me && S.settings.value.precise && distance(me.lon, me.lat, p.lon, p.lat) < 60 && <Btn icon="locate" onClick={() => { if (standHere(p.lon, p.lat)) { S.panel.value = 'none'; S.say('Poloha opravena. Platí 10 minut nebo 100 metrů.'); } else S.say('Oprava nejde, GPS je teď příliš nepřesná.'); }}>Tady stojím</Btn>}
      </div>
    </Sheet>
  );
}

function PlanCard({ p, i }: { p: Plan; i: number }) {
  const { route: r, transit: t } = p, on = S.planIndex.value === i;
  const lines = t?.segments.flatMap((s) => (s.type === 'ride' ? [s.leg] : [])) ?? [];
  const foot = t?.segments.reduce((a, s) => a + (s.type === 'walk' ? s.route.length : 0), 0) ?? 0;
  const surf = r.surfaces, soft = r.length ? Math.round(((surf.gravel + surf.ground) / r.length) * 100) : 0;
  return (
    <button type="button" class="card" role="radio" aria-checked={on} onClick={() => { S.planIndex.value = i; fit(p.route.coords); }}>
      <strong>{mins(r.duration)}</strong>
      {t ? <span class="lines">{lines.map((l) => <b style={{ background: /^[0-9a-f]{6}$/i.test(l.color) && !/^f{6}$/i.test(l.color) ? `#${l.color}` : undefined }}>{l.line}</b>)}</span> : <span>{km(r.length)}</span>}
      <small>{t ? <>{dayTime(t.journey.dep)}–{dayTime(t.journey.arr)}<br />pěšky {km(foot)}</> : <>{S.mode.value === 'foot' && S.plans.value.some((q) => q.transit) ? 'jen pěšky' : r.hasElevation ? `↗ ${Math.round(r.up)} m` : ''}{!t && r.hasElevation && levelText(levelOf(r.mode, r.length, r.up))}{r.mode !== 'car' && soft > 10 ? <><br />{soft} % mimo asfalt</> : null}</>}</small>
    </button>
  );
}

function TransitSteps({ p }: { p: Plan }) {
  return (
    <ol class="steps">
      {p.transit!.segments.map((s) => s.type === 'walk'
        ? <li class="walk"><time>{dayTime(s.dep)}</time><span>Pěšky {km(s.route.length)}{s.toName && ` na ${s.toName}`}<small>{mins(s.arr - s.dep)}</small></span></li>
        : <li class="ride"><time>{dayTime(s.leg.dep)}<br />{dayTime(s.leg.arr)}</time><span><b>{vehicleName(s.leg.vehicle)} {s.leg.line}</b> směr {s.leg.head}<small>{s.leg.stops[0].name} → {s.leg.stops[s.leg.stops.length - 1].name}, zastávek: {s.leg.stops.length - 1}</small></span></li>)}
    </ol>
  );
}

function PlanActions({ name }: { name: string }) {
  const p = S.plan.value;
  if (!p) return null;
  const start = () => startNav(p, name, (resolved() ?? []).slice(1, -1));
  const save = async () => {
    const pts = resolved(), via = S.panel.value === 'plan' && pts ? S.stops.value.map((s, i) => ({ lon: pts[i][0], lat: pts[i][1], label: s!.me ? 'Start' : s!.label })) : undefined;
    const it = await savePlan(p, name.replace(/^Moje poloha – /, ''), via, S.departAt.value ?? undefined);
    S.libTab.value = 'route'; S.itemId.value = it.id; S.panel.value = 'item'; S.say('Uloženo do Moje trasy');
  };
  return <><Btn icon="arrow" class="primary" onClick={start}>{MODE[p.route.mode].go}</Btn><Btn icon="star" aria-label="Uložit trasu" onClick={() => void save()} /><Btn icon="share" onClick={() => void exportPlan(p, name)}>GPX</Btn></>;
}

export function PlanSheet() {
  const st = S.stops.value, p = S.plan.value, foot = S.mode.value === 'foot', o = S.settings.value.options, tr = S.transitState.value;
  const [more, setMore] = useState(false), [when, setWhen] = useState(!!S.departAt.value);
  const goal: Goal = S.mode.value === 'car' && o.goal !== 'short' ? 'best' : o.goal ?? 'best';
  const labels = ['Odkud', 'Kam'], end = st[st.length - 1];
  const missing = S.planError.value && /mapu|oblast/.test(S.planError.value);
  const at = missing ? resolved() : null, need = at && neededFor(at, S.mode.value === 'car');
  const local = (ms: number) => { const d = new Date(ms - new Date(ms).getTimezoneOffset() * 60000); return d.toISOString().slice(0, 16); };
  return (
    <Sheet title="Trasa" onClose={() => { clearPlan(); S.panel.value = 'none'; }} foot={p ? <PlanActions name={end ? `${st[0]?.label ?? ''} – ${end.label}` : 'Trasa'} /> : undefined}>
      <div class="stops">
        {st.map((s, i) => st.length > 6 && i > 0 && i < st.length - 1 ? (i === 1 ? <div class="stop" key="via"><i /><button type="button" onClick={startDraw}>Přes {st.length - 2} bodů v mapě</button></div> : null) : (
          <div class="stop" key={i}>
            <i class={i === 0 ? 'a' : i === st.length - 1 ? 'b' : ''} />
            <button type="button" class={s ? '' : 'none'} onClick={() => { S.searchFor.value = i; S.panel.value = 'search'; }}>{s?.label ?? (i === 0 ? labels[0] : i === st.length - 1 ? labels[1] : 'Přes')}</button>
            {st.length > 2 && <button type="button" class="ghost" aria-label="Odebrat bod" onClick={() => { S.stops.value = st.filter((_, k) => k !== i); }}><Icon n="close" size={18} /></button>}
          </div>
        ))}
        <div class="stoptools">
          <button type="button" class="ghost" aria-label="Prohodit směr" onClick={() => { S.stops.value = [...st].reverse(); }}><Icon n="swap" size={20} /></button>
          <button type="button" class="ghost" aria-label="Přidat bod po cestě" onClick={() => { const n = [...st]; n.splice(st.length - 1, 0, null); S.stops.value = n; S.searchFor.value = n.length - 2; S.panel.value = 'search'; }}><Icon n="plus" size={20} /></button>
        </div>
      </div>
      <ModeBar />
      <Seg label="Jaká má trasa být" value={goal} options={S.mode.value === 'car' ? [['best', 'Nejrychlejší'], ['short', 'Nejkratší']] : [['best', 'Vyvážená'], ['short', 'Nejkratší'], ['easy', 'Nejlehčí'], ['hard', 'Kopce']]} set={(v) => S.setOption({ goal: v })} />
      {S.planBusy.value && !p && <div class="busy" role="status">Hledám trasu…</div>}
      {S.planError.value && <div class="empty"><p>{S.planError.value}</p>{missing && (need && S.online.value ? <Btn class="primary" icon="download" disabled={!!S.job.value} onClick={() => void downloadMany(need, 'Mapa pro trasu')}>{S.job.value ? `${S.job.value.label} ${Math.round((S.job.value.fraction ?? 0) * 100)} %` : `Stáhnout mapu pro trasu (${mb(need.reduce((a, e) => a + e.size, 0))})`}</Btn> : <Btn icon="download" onClick={go('maps')}>Offline mapy</Btn>)}</div>}
      {p && <>
        <WxNote bad />
        <div class={`cards ${S.planBusy.value ? 'stale' : ''}`} role="radiogroup" aria-label="Návrhy tras">{S.plans.value.map((q, i) => <PlanCard key={i} p={q} i={i} />)}</div>
        {p.notice && <p class="note">{p.notice}</p>}
        {p.web && <WebNote />}
        <WxNote bad={false} />
        <DuskNote route={p.route} at={S.departAt.value ?? S.clock.value} />
        {p.transit ? <TransitSteps p={p} /> : <Elevation route={p.route} />}
        {S.gps.value && !p.transit && <p class="meta">Příjezd kolem {hm(S.clock.value + p.route.duration * 1000)}</p>}
      </>}
      {foot && st.length === 2 && tr !== 'none' && <div class="transit">
        <Switch label="Zahrnout MHD" on={S.settings.value.withTransit && tr === 'ok'} disabled={tr !== 'ok'} set={(v) => S.set({ withTransit: v })}
          hint={tr === 'ok' ? 'když je rychlejší než jít pěšky' : 'jízdní řád pro tento den už neplatí'} />
        {tr === 'ok' && S.settings.value.withTransit && !when && <button type="button" class="link" onClick={() => setWhen(true)}>Odchod: {S.departAt.value ? hm(S.departAt.value) : 'teď'}</button>}
        {tr === 'ok' && S.settings.value.withTransit && when && <label class="when"><span>Odchod</span>
          <input type="datetime-local" value={local(S.departAt.value ?? S.clock.value)} onChange={(e) => { const v = Date.parse(e.currentTarget.value); S.departAt.value = Number.isFinite(v) ? v : null; }} />
          <button type="button" class="link" onClick={() => { S.departAt.value = null; setWhen(false); }}>Teď</button></label>}
        {tr !== 'ok' && <button type="button" class="link" onClick={go('maps')}>Nahrát jízdní řády</button>}
      </div>}
      <div class="links"><button type="button" class="link" onClick={startDraw}>{st.filter(Boolean).length > 1 ? 'Upravit klepáním do mapy' : 'Nakreslit klepáním do mapy'}</button><button type="button" class="link" aria-expanded={more} onClick={() => setMore(!more)}>{more ? 'Skrýt předvolby' : 'Předvolby trasy'}</button>{foot && tr === 'none' && st.length === 2 && <button type="button" class="link" onClick={go('maps')}>Přidat MHD</button>}</div>
      {more && <Prefs />}
      {!p && !S.planBusy.value && !S.planError.value && <p class="meta">Cíl vybereš hledáním, nebo klepnutím do mapy.</p>}
      {o.preferLit && S.mode.value !== 'car' && <p class="meta">Dávám přednost osvětleným ulicím.</p>}
    </Sheet>
  );
}

/** Trasu spočítal server. Vést podle ní jde i bez signálu, ale nová se bez mapy nenajde. */
function WebNote() {
  const at = resolved(), need = at && neededFor(at, S.mode.value === 'car'), end = S.stops.value[S.stops.value.length - 1];
  return <div class="note"><p>Trasa je z internetu, mapu tu staženou nemáš. Bez signálu tě navede dál, jen se nepřepočítá, když sejdeš.</p>
    {need ? <Btn icon="download" disabled={!!S.job.value} onClick={() => void downloadMany(need, 'Mapa pro trasu')}>{S.job.value ? `${S.job.value.label} ${Math.round((S.job.value.fraction ?? 0) * 100)} %` : `Stáhnout mapu pro trasu (${mb(need.reduce((a, e) => a + e.size, 0))})`}</Btn>
      : end && <button type="button" class="link" onClick={() => { areaAt.value = end.me && S.gps.value ? [S.gps.value.lon, S.gps.value.lat] : [end.lon, end.lat]; S.panel.value = 'maps'; }}>Stáhnout mapu cíle</button>}</div>;
}

function Prefs() {
  const o = S.settings.value.options, m = S.mode.value, f = S.setOption;
  return m === 'car'
    ? <><Switch label="Vyhnout se dálnicím" on={o.avoidMotorways} set={(v) => f({ avoidMotorways: v })} /><Switch label="Vyhnout se mýtu" on={o.avoidTolls} set={(v) => f({ avoidTolls: v })} /></>
    : <><Switch label="Měkký povrch" hint="lesní a polní cesty místo asfaltu" on={o.preferSoft} set={(v) => f({ preferSoft: v })} /><Switch label="Po tmě osvětlenou cestou" on={o.preferLit} set={(v) => f({ preferLit: v })} />{m !== 'bike' && <Switch label="Bez schodů" on={o.avoidStairs} set={(v) => f({ avoidStairs: v })} />}</>;
}

export function LoopSheet() {
  const [seed, setSeed] = useState(0), [more, setMore] = useState(false);
  const p = S.plan.value, s = S.settings.value, L = s.loopKm, max = S.mode.value === 'bike' ? 80 : 30;
  const run = (k: number) => {
    setSeed(k);
    const g = S.gps.value, at = g ? ([g.lon, g.lat] as [number, number]) : S.view.value.center;
    void findLoops(at, k);
  };
  useEffect(() => { startGps(); S.plans.value = []; S.planError.value = null; }, []);
  return (
    <Sheet title="Okruh na míru" onClose={() => { clearPlan(); S.panel.value = 'none'; }} foot={p ? <PlanActions name={`Okruh ${km(p.route.length)}`} /> : <Btn class="primary" icon="loop" disabled={S.planBusy.value} onClick={() => run(0)}>{S.planBusy.value ? 'Hledám…' : 'Najít okruhy'}</Btn>}>
      <p class="meta">Okruhy, které končí, kde začínají, a co nejmíň opakují stejnou cestu. Start: {S.gps.value ? 'tvoje poloha' : 'střed mapy'}.</p>
      <Seg label="Podle čeho hledat" value={s.loopBy} options={[['length', 'Délka'], ['time', 'Čas'], ['effort', 'Obtížnost']]} set={(v) => S.set({ loopBy: v })} />
      {s.loopBy === 'length' ? <Slider label="Délka" value={Math.min(L, max)} min={1} max={max} step={max > 40 ? 1 : 0.5} show={`${Math.min(L, max).toLocaleString('cs')} km`} set={(v) => S.set({ loopKm: v })} />
        : s.loopBy === 'time' ? <Slider label="Kolik máš času" value={s.loopMin} min={15} max={360} step={15} show={mins(s.loopMin * 60)} set={(v) => S.set({ loopMin: v })} />
          : <><Seg label="Obtížnost" value={s.loopLevel} options={[[1, 'Lehká'], [2, 'Střední'], [3, 'Těžká']]} set={(v: Level) => S.set({ loopLevel: v })} /><p class="meta">Počítá se délka i stoupání: 100 m do kopce dá stejnou práci jako kilometr {S.mode.value === 'bike' ? 'chůze' : 'po rovině'}.</p></>}
      <Seg label="Terén" value={s.loopGoal} options={[['best', 'Jakýkoli'], ['easy', 'Po rovině'], ['hard', 'Do kopců']]} set={(v) => S.set({ loopGoal: v as Goal })} />
      {S.planError.value && <div class="empty"><p>{S.planError.value}</p>{/mapu|oblast/.test(S.planError.value) && <Btn icon="download" onClick={go('maps')}>Stáhnout mapu</Btn>}</div>}
      {p && <><WxNote bad /><div class="cards" role="radiogroup" aria-label="Návrhy okruhů">{S.plans.value.map((q, i) => <PlanCard key={i} p={q} i={i} />)}</div><WxNote bad={false} /><Elevation route={p.route} /><Btn icon="refresh" disabled={S.planBusy.value} onClick={() => run(seed + 1)}>Jiné návrhy</Btn></>}
      <div><button type="button" class="link" aria-expanded={more} onClick={() => setMore(!more)}>{more ? 'Skrýt předvolby' : 'Předvolby trasy'}</button></div>
      {more && <Prefs />}
    </Sheet>
  );
}

const pickFiles = () => { const i = document.createElement('input'); i.type = 'file'; i.multiple = true; i.onchange = () => { if (i.files) void importFiles(i.files); }; i.click(); };

export function MenuSheet() {
  const r = S.rec.value;
  const item = (icon: string, title: string, sub: string, f: () => void) => <li><button type="button" onClick={f}><Icon n={icon} /><span>{title}<small>{sub}</small></span></button></li>;
  return (
    <Sheet title="Mep">
      <ul class="list">
        {item('route', 'Naplánovat trasu', 'Body po cestě, výškový profil, GPX', () => { S.stops.value = [ME, null]; startGps(); S.panel.value = 'plan'; })}
        {item('pin', 'Nakreslit trasu', 'Klepáním do mapy, bod po bodu', () => { clearPlan(); S.stops.value = []; startDraw(); })}
        {item('loop', 'Okruh na míru', 'Podle délky, času nebo obtížnosti', go('loop'))}
        {r ? item('stop', 'Ukončit záznam', 'Uloží se do Moje trasy', () => { void stopRec(); S.panel.value = 'none'; }) : item('rec', 'Zaznamenat trasu', 'Stopař: kudy, jak daleko a jak rychle jdeš', () => { startRec(); S.panel.value = 'none'; })}
        {item('star', 'Moje trasy', 'Plány na příště, nahrané cesty, body', go('library'))}
        {item('chart', 'Statistiky', 'Kilometry, čas, převýšení a rekordy', go('stats'))}
        {item('download', 'Offline mapy a jízdní řády', S.packs.value.length ? `Staženo: ${mb(S.packs.value.reduce((s, p) => s + p.size, 0))}` : 'Zatím nic staženého', go('maps'))}
        {item('upload', 'Nahrát soubor', 'GPX, KML, TCX, GeoJSON, mapa .mep, GTFS .zip', () => { S.panel.value = 'none'; pickFiles(); })}
        {item('eye', 'Vzhled', 'Barvy, tvary a ukazatel polohy', go('look'))}
        {item('gear', 'Nastavení', 'Tempo, hlas, poloha, počasí', go('settings'))}
      </ul>
    </Sheet>
  );
}

export function LibrarySheet() {
  const [by, setBy] = useState<'new' | 'length' | 'time' | 'effort'>('new'), lvl = (i: S.Item) => levelOf(i.mode, i.length, i.up);
  const its = S.items.value, pts = S.points.value, tab = S.libTab.value, now = S.clock.value;
  const other = its.filter((i) => i.kind === 'overlay'), soon = (i: S.Item) => (i.plannedAt && i.plannedAt > now - 7200000 ? i.plannedAt : Infinity);
  const list = tab === 'other' ? other : its.filter((i) => i.kind === tab).sort((x, y) => (by === 'length' ? x.length - y.length : by === 'time' ? (x.duration ?? 0) - (y.duration ?? 0) : by === 'effort' ? effort(x.mode, x.length, x.up) - effort(y.mode, y.length, y.up) : soon(x) === soon(y) ? y.created - x.created : soon(x) - soon(y)));
  const empty = { route: 'Tady budou trasy na příště. Naplánuj si trasu a ulož ji hvězdičkou, nebo nahraj GPX.', track: 'Tady budou nahrané cesty se statistikami. Zapni záznam a vyraz.', other: 'Tady budou uložené body a vlastní vrstvy.' }[tab];
  return (
    <Sheet title="Moje trasy" back={go('menu')} foot={<><Btn icon="upload" onClick={pickFiles}>Nahrát</Btn>{(its.length || pts.length) ? <Btn icon="share" aria-label="Záloha" onClick={() => void backup()} /> : null}{tab === 'track' && list.length > 0 && <Btn icon="chart" onClick={go('stats')}>Statistiky</Btn>}</>}>
      <Seg label="Co ukázat" value={tab} options={[['route', 'Na příště'], ['track', 'Nahrané'], ['other', 'Body a vrstvy']]} set={(v) => { S.libTab.value = v; }} />
      {tab !== 'other' && list.length > 2 && <Seg label="Řadit podle" value={by} options={[['new', 'Nejnovější'], ['length', 'Délka'], ['time', 'Čas'], ['effort', 'Obtížnost']]} set={setBy} />}
      {!list.length && (tab !== 'other' || !pts.length) && <div class="empty"><p>{empty}</p>{tab === 'route' && <Btn icon="route" onClick={() => { S.stops.value = [ME, null]; startGps(); S.panel.value = 'plan'; }}>Naplánovat trasu</Btn>}</div>}
      <ul class="list">
        {list.map((i) => (
          <li key={i.id}>
            <button type="button" onClick={() => openItem(i.id)}>
              <Icon n={i.kind === 'overlay' ? 'layers' : i.mode} /><span>{i.name}<small>{[soon(i) < Infinity ? whenText(i.plannedAt!, now) : '', km(i.length), i.duration ? mins(i.duration) : '', i.up ? `↗ ${i.up} m` : '', i.kind !== 'overlay' && lvl(i) ? LEVEL_NAME[lvl(i)!] : ''].filter(Boolean).join(' · ')}</small></span>
            </button>
            <button type="button" class="ghost" aria-pressed={i.visible} aria-label={i.visible ? 'Skrýt na mapě' : 'Ukázat na mapě'} onClick={() => { void patchItem(i.id, { visible: !i.visible }); if (!i.visible) fit(i.coords.flat() as never); }}><Icon n="eye" size={20} /></button>
          </li>
        ))}
        {tab === 'other' && pts.map((p) => <li key={p.id}><button type="button" onClick={() => { S.picked.value = { lon: p.lon, lat: p.lat, label: p.name }; S.panel.value = 'point'; S.follow.value = 'free'; getMap().flyTo({ center: [p.lon, p.lat], zoom: 15 }); }}><Icon n={p.role ?? 'pin'} /><span>{p.name}<small>{latLon(p.lat, p.lon)}</small></span></button></li>)}
      </ul>
    </Sheet>
  );
}

const frame = (at: [number, number], half: number) => { const b = bboxAround(...at, half); fit([[b[0], b[1]], [b[2], b[3]]]); };
const SIZES: [number, string][] = [[4000, '8 km'], [7500, '15 km'], [12500, '25 km'], [20000, '40 km']];
/** Kolem čeho nabídnout stažení, když sem člověk přišel z konkrétního místa. */
const areaAt = signal<[number, number] | null>(null);
/** Najde město i bez jediné stažené mapy a posune na něj čtverec. */
/** Podrobné Česko po dílech: tady, okolí, nebo rovnou všechno. */
const AROUND: [number, string][] = [[0, 'Tady'], [40000, 'Okolí 40 km'], [1e7, 'Celé Česko']];
function CzechMaps({ here }: { here: [number, number] }) {
  const [radius, setRadius] = useState(0);
  const cell = cellAt(here), size = (es: S.CatalogEntry[]) => es.reduce((a, e) => a + e.size, 0);
  // Silnice celé země patří ke všemu: bez nich by autem nešlo vyjet z dílu a mapa by při oddálení zmizela.
  const roads = S.catalog.value.find((e) => e.id === 'cz-silnice' && !S.packs.value.some((p) => p.header.id === e.id));
  const list = radius === 0 ? (cell ? cellsAround(here, 1).filter((e) => e.id === cell.id) : []) : cellsAround(here, radius);
  const all = list.length && roads ? [roads, ...list] : list, name = radius === 0 ? `${cell?.name} a okolí` : radius > 1e6 ? 'Celé Česko' : `Okolí: ${cell?.name}`;
  return <>
    <h3>Podrobné Česko</h3>
    <p class="meta">Každá vesnice, ulice, dům i pěšina, hledání a trasy bez internetu.</p>
    <TownFind pick={(at) => { S.follow.value = 'free'; frame(at, 15000); }} />
    <Seg label="Kolik stáhnout" value={radius} options={AROUND} set={setRadius} />
    <div class="row"><Btn class="primary" icon="download" disabled={!!S.job.value || !S.online.value || !all.length} onClick={() => void downloadMany(all, name)}>{!S.online.value ? 'Jsi offline' : all.length ? `Stáhnout ${name} (${mb(size(all))})` : 'Tohle už v telefonu máš'}</Btn></div>
    {roads && all.length > 0 && <p class="meta">Včetně silnic celého Česka ({mb(roads.size)}), stáhnou se jen jednou.</p>}
    {radius > 1e6 && all.length > 0 && <p class="meta">Stahuj na Wi-Fi. Když to přerušíš, hotové díly zůstanou a příště se pokračuje.</p>}
  </>;
}
function TownFind({ pick }: { pick: (at: [number, number]) => void }) {
  const [q, setQ] = useState(''), [hits, setHits] = useState<SearchHit[]>([]), [done, setDone] = useState(false);
  useEffect(() => {
    let on = true;
    if (done || q.trim().length < 2) { setHits([]); return; }
    void call('towns', { q, near: S.nearHere() }).then((r) => { if (on) setHits(r); }, () => {});
    return () => { on = false; };
  }, [q, done]);
  const go = (h?: SearchHit) => { if (h) { (document.activeElement as HTMLElement | null)?.blur(); setQ(h.name); setDone(true); pick([h.lon, h.lat]); } };
  return <form class="town" onSubmit={(e) => { e.preventDefault(); go(hits[0]); }}>
    <input type="search" enterkeyhint="search" autocomplete="off" aria-label="Najít město nebo obec" placeholder="Město nebo obec" value={q} onInput={(e) => { setDone(false); setQ(e.currentTarget.value); }} />
    {hits.length > 0 && <ul class="list">{hits.map((h) => <li key={`${h.name}${h.lon}`}><button type="button" onClick={() => go(h)}><Icon n="pin" /><span>{h.name}</span>{S.gps.value && h.dist !== undefined && <em>{km(h.dist)}</em>}</button></li>)}</ul>}
  </form>;
}
export function MapsSheet() {
  const [space, setSpace] = useState<{ usage?: number; quota?: number } | null>(null), [group, setGroup] = useState<string | null | undefined>();
  useEffect(() => { void navigator.storage?.estimate?.().then(setSpace); }, [S.packs.value]);
  // Ukázat celý čtverec kolem uživatele; bez polohy kolem středu mapy.
  const located = !!S.gps.value;
  useEffect(() => {
    const want = areaAt.value;
    if (want) { S.follow.value = 'free'; frame(want, areaHalf.value ?? 7500); return; }
    const g = S.gps.value, at = g ? ([g.lon, g.lat] as [number, number]) : S.view.value.center;
    if (!g && S.view.value.zoom < 9) return;
    S.follow.value = 'free'; frame(at, areaHalf.value ?? 7500);
  }, [located]);
  const [parts, setParts] = useState(false), [custom, setCustom] = useState(false), mine = S.packs.value.filter((p) => isCell(p.header.id)), home = !!cells.value.length && inCzechia(...(S.view.value, visibleCenter())), square = custom || !home;
  // Čtverec se ukazuje, jen když se z něj opravdu bude stahovat.
  useEffect(() => { areaHalf.value = square ? areaHalf.value ?? 7500 : null; }, [square]);
  useEffect(() => () => { areaHalf.value = null; areaAt.value = null; }, []);
  const have = new Map(S.packs.value.map((p) => [p.header.id, p])), job = S.job.value, here = (S.view.value, visibleCenter());
  const cat = S.catalog.value.filter((e) => !isCell(e.id)), today = new Date().toISOString().slice(0, 10);
  const rows = (es: S.CatalogEntry[]) => es.map((e) => {
    const p = have.get(e.id), old = p && p.header.created < e.created;
    return <li key={e.id}><button type="button" disabled={!!job || (!!p && !old)} onClick={() => void downloadPack(e)}><Icon n={p && !old ? 'check' : 'download'} /><span>{e.name}<small>{[mb(e.size), old ? 'novější verze' : p ? 'staženo' : e.detail === 'main' ? 'routování autem přes hranice' : e.detail === 'roads' ? 'silnice pro auto' : ''].filter(Boolean).join(' · ')}</small></span></button></li>;
  });
  const near = cat.filter((e) => inBBox(e.bbox, ...here) && e.detail !== 'main').sort((a, b) => bboxArea(a.bbox) - bboxArea(b.bbox)), groups = [...new Set(cat.map((e) => e.group))];
  // Bez polohy není co doporučit, tak ať je aspoň něco vidět hned.
  const open = group === undefined && !near.length ? groups[0] : group;
  const box = areaBox.value;
  const covered = box && S.packs.value.some((p) => p.header.kind === 'map' && (p.header.detail ?? 'full') === 'full' && bboxContains(p.header.bbox, box));
  return (
    <Sheet title="Offline mapy" back={go('menu')} foot={job
      ? <div class="job" role="status"><span>{job.name}: {job.label}{job.fraction !== null && ` ${Math.round(job.fraction * 100)} %`}</span><progress value={job.fraction ?? undefined} max={1} /><small>Nech aplikaci otevřenou.</small></div> : undefined}>
      <h3>V telefonu</h3>
      {!S.packs.value.length ? <p class="meta">Zatím nic, mapa se bere z internetu. Stáhni si, co chceš mít i bez signálu.</p> : <ul class="list">
        {mine.length > 0 && <li><button type="button" aria-expanded={parts} onClick={() => setParts(!parts)}><Icon n="map" /><span>Podrobné Česko<small>{mine.length} z {Math.max(mine.length, cells.value.length)} dílů · {mb(mine.reduce((a, p) => a + p.size, 0))}</small></span></button>
          <button type="button" class="ghost" aria-label="Smazat podrobné Česko" disabled={!!job} onClick={() => { if (confirm('Smazat všechny podrobné díly Česka z telefonu?')) void removeCells(); }}><Icon n="trash" size={20} /></button></li>}
        {S.packs.value.filter((p) => parts || !isCell(p.header.id)).map((p) => { const h = p.header, dead = h.valid && h.valid[1] < today; return (
          <li key={h.id}><button type="button" onClick={() => fit([[h.bbox[0], h.bbox[1]], [h.bbox[2], h.bbox[3]]])}><Icon n={h.kind === 'transit' ? 'bus' : 'map'} /><span>{h.name}<small class={dead ? 'warn' : ''}>{mb(p.size)} · {h.valid ? `${dead ? 'neplatí od' : 'platí do'} ${new Date(h.valid[1]).toLocaleDateString('cs')}` : `data z ${new Date(h.created).toLocaleDateString('cs')}${(h.detail ?? 'full') === 'full' && !h.houses ? ' · starší mapa bez domů, stáhni znovu' : ''}`}</small></span></button>
            <button type="button" class="ghost" aria-label={`Smazat ${h.name}`} disabled={!!job} onClick={() => { if (confirm(`Smazat „${h.name}“ z telefonu?`)) void removePack(h.id); }}><Icon n="trash" size={20} /></button></li>); })}
      </ul>}
      {space?.quota && <p class="meta">Aplikace zabírá {mb(space.usage ?? 0)}, k dispozici má {mb(space.quota - (space.usage ?? 0))}.</p>}

      {home && <CzechMaps here={here} />}
      {!home && <h3>Stáhnout okolí</h3>}
      {home && <button type="button" class="link" aria-expanded={custom} onClick={() => setCustom(!custom)}>Vlastní výřez mapy</button>}
      {square && <>
      <p class="meta">Kdekoli na světě, včetně domů a pěšin. Napiš město, nebo posuň mapu tak, aby čtverec obsahoval, co potřebuješ. Mapu si telefon vyrobí sám z OpenStreetMap, trvá to jednotky minut, 40 km i déle.</p>
      {!home && <TownFind pick={(at) => { areaAt.value = at; S.follow.value = 'free'; frame(at, areaHalf.value ?? 7500); }} />}
      <Seg label="Velikost oblasti" value={areaHalf.value ?? 7500} options={SIZES} set={(v) => { areaHalf.value = v; frame(here, v); }} />
      <div class="row"><Btn class="primary" icon="download" disabled={!!job || !S.online.value} onClick={async () => {
        if (!box) return;
        const guess = (await call('describe', { at: here }).catch(() => null))?.label.split(',').pop()?.trim() || '';
        const n = prompt('Jak se má oblast jmenovat?', guess); if (n?.trim()) void buildArea(n.trim(), box);
      }}>{S.online.value ? 'Stáhnout tento čtverec' : 'Jsi offline'}</Btn></div>
      {covered && <p class="meta">Tohle místo už v telefonu máš.</p>}</>}

      {cat.length > 0 && <><h3>Silnice a MHD</h3>
        {near.length > 0 && <ul class="list">{rows(near)}</ul>}
        {groups.map((g) => <div key={g}><button type="button" class="link" aria-expanded={open === g} onClick={() => setGroup(open === g ? null : g)}>{g} ({cat.filter((e) => e.group === g).length})</button>{open === g && <ul class="list">{rows(cat.filter((e) => e.group === g))}</ul>}</div>)}</>}
      <h3>Ze souboru</h3>
      <p class="meta">Mapa <b>.mep</b> od kamaráda nebo jízdní řády jako <b>GTFS .zip</b>.</p>
      <div class="row"><Btn icon="upload" disabled={!!job} onClick={pickFiles}>Vybrat soubor</Btn></div>
    </Sheet>
  );
}

export function LayersSheet() {
  const s = S.settings.value, m = S.mode.value, st = S.layers.value;
  const set = (k: LayerKey, v: boolean) => S.set({ overrides: { ...s.overrides, [m]: { ...s.overrides[m], [k]: v } } });
  return (
    <Sheet title={`Mapa: ${MODE[m].name}`}>
      <Seg label="Vzhled" value={s.theme} options={[['auto', 'Auto'], ['day', 'Den'], ['night', 'Noc'], ['sun', 'Slunce']]} set={(t) => S.set({ theme: t })} />
      <p class="meta">{{ auto: 'Přepíná se podle východu a západu slunce.', day: 'Běžné denní světlo.', night: 'Tlumené barvy, neoslní a šetří baterii.', sun: 'Nejvyšší kontrast na přímém slunci.' }[s.theme]}</p>
      <button type="button" class="link" onClick={go('maplook')}>Upravit barvy mapy</button> <button type="button" class="link" onClick={go('look')}>Ukazatel polohy a aplikace</button>
      {(Object.keys(LAYER_DEFS) as LayerKey[]).map((k) => <Switch key={k} label={LAYER_DEFS[k].label} on={st[k]} set={(v) => set(k, v)} />)}
      {s.overrides[m] && Object.keys(s.overrides[m]!).length > 0 && <button type="button" class="link" onClick={() => S.set({ overrides: { ...s.overrides, [m]: {} } })}>Vrátit výchozí pro {MODE[m].name.toLowerCase()}</button>}
    </Sheet>
  );
}

function GpsStatus() {
  const f = S.gps.value;
  if (!f) return <p class="meta">Poloha teď není zapnutá.</p>;
  return (
    <>
      <p class="meta">Teď ±{f.acc < 10 ? f.acc.toFixed(1).replace('.', ',') : Math.round(f.acc)} m{f.how === 'average' ? `, průměr z ${f.n} měření` : f.how === 'steps' ? ', dopočet podle kroků' : ''}. {corrected.value ? 'Platí tvoje oprava z mapy.' : 'Je značka vedle? Podrž prst na mapě tam, kde opravdu stojíš, a dej „Tady stojím“.'}</p>
      {corrected.value && <button type="button" class="link" onClick={clearStand}>Zrušit opravu polohy</button>}
    </>
  );
}

export function SettingsSheet() {
  const s = S.settings.value, o = s.options, p = (v: number) => `${Math.floor(v)}:${String(Math.round((v % 1) * 60)).padStart(2, '0')} min/km`;
  return (
    <Sheet title="Nastavení" back={go('menu')}>
      <h3>Moje tempo</h3>
      <Slider label="Chůze" value={o.walkSpeed} min={3} max={7} step={0.5} show={`${o.walkSpeed.toLocaleString('cs')} km/h`} set={(v) => S.setOption({ walkSpeed: v })} />
      <Slider label="Běh" value={o.runPace} min={3.5} max={9} step={0.25} show={p(o.runPace)} set={(v) => S.setOption({ runPace: v })} />
      <Slider label="Kolo po rovině" value={o.bikeSpeed} min={12} max={32} step={1} show={`${o.bikeSpeed} km/h`} set={(v) => S.setOption({ bikeSpeed: v })} />
      <h3>Navigace</h3>
      <Switch label="Hlasové pokyny" hint={hasCzechVoice() ? 'česky, bez internetu' : 'v telefonu chybí český hlas, přidáš ho v nastavení systému'} on={s.voice} set={(v) => { S.set({ voice: v }); if (v) speak('Hlas zapnut.'); }} />
      <Switch label="Navigace vibrací" hint={canVibrate ? 'směr poznáš hmatem, i když je hlas vypnutý' : 'tohle zařízení webovým aplikacím vibrovat nedovolí (platí pro všechny iPhony)'} on={s.vibrate && canVibrate} disabled={!canVibrate} set={(v) => { S.set({ vibrate: v }); if (v) play(pattern('soon')); }} />
      {canVibrate && s.vibrate && <details class="lessons"><summary>Vyzkoušet a naučit se vibrace</summary>
        <ul class="list">{LESSONS.map((l) => <li key={l.s}><button type="button" onClick={() => play(pattern(l.s, l.exit))}><span>{l.name}<small>{l.how}</small></span></button></li>)}</ul>
        <p class="meta">V kapse zapni v navigaci měsíček. Displej zčerná, ale zůstane svítit. Kdybys ho zamkl, vibrace i navigace se zastaví.</p></details>}
      <Switch label="Mapa z internetu" hint="kde nemáš staženou mapu, načte se online i s trasou (OpenFreeMap a Valhalla dostanou zobrazené místo a body trasy)" on={s.webMap} set={(v) => S.set({ webMap: v })} />
      <Switch label="Automaticky ztmavit" hint="po 30 s navigace zůstane jen pokyn na černé, výrazně šetří baterii" on={s.autoDim} set={(v) => S.set({ autoDim: v })} />
      <Switch label="Hlídat počasí na trase" hint="jen s internetem; odesílá se přibližné místo trasy (na 5 km)" on={s.weather} set={(v) => S.set({ weather: v })} />
      <h3>Poloha</h3>
      <Switch label="Zpřesňovat polohu" hint="hlídá skoky GPS, na místě průměruje, směr bere i z kompasu" on={s.precise} set={(v) => S.set({ precise: v })} />
      <GpsStatus />
      <h3>Data</h3>
      <p class="meta">Trasy, body i poloha zůstávají jen v tomhle telefonu, proto si občas udělej zálohu.</p>
      <div class="row"><Btn icon="share" onClick={() => void backup()}>Zálohovat</Btn><Btn icon="upload" onClick={pickFiles}>Obnovit</Btn></div>
      <p class="meta">Mapa © přispěvatelé OpenStreetMap (ODbL). Výšky: AWS Terrain Tiles (SRTM, EU-DEM a další). Přehled světa: Natural Earth. Města: GeoNames (CC BY 4.0). Trasy z internetu: Valhalla (FOSSGIS). Hledání na internetu: Photon (komoot). Počasí: Open-Meteo.com (CC BY 4.0).</p>
    </Sheet>
  );
}
