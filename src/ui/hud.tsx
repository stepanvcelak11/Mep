import { useEffect, useRef, useState } from 'preact/hooks';
import { stopsLeft, vehicleName } from '../core/plan';
import { dayTime, hm, hmin, km, near, pace, stopwatch } from '../app/format';
import { routeFromCoords } from '../core/plan';
import { call } from '../app/engine';
import { findNext, offText, startNav, stopNav, upcoming } from '../app/navigation';
import { pauseRec, stopRec } from '../app/recorder';
import * as S from '../app/state';
import { Btn, Icon, TurnIcon } from './bits';
import { WxChip } from './wx';

const side = (b: number) => ['sever', 'severovýchod', 'východ', 'jihovýchod', 'jih', 'jihozápad', 'západ', 'severozápad'][Math.round((((b % 360) + 360) % 360) / 45) % 8];

export function NavHud() {
  const n = S.nav.value;
  const s = S.settings.value;
  useEffect(() => {
    if (!s.autoDim || S.dim.value || !n || n.arrived) return;
    let t = window.setTimeout(() => { S.dim.value = true; }, 30000);
    const wake = () => { clearTimeout(t); t = window.setTimeout(() => { S.dim.value = true; }, 30000); };
    addEventListener('pointerdown', wake);
    return () => { clearTimeout(t); removeEventListener('pointerdown', wake); };
  }, [s.autoDim, S.dim.value, !!n, n?.arrived]);
  // V kapse se displeje dotkne leccos: jedno klepnutí proto černou obrazovku neodemkne. Klávesnice a odečítač (detail 0) ano.
  const tapped = useRef(0);
  if (!n) return null;
  const f = S.gps.value, kmh = Math.round((f?.speed ?? 0) * 3.6), car = n.plan.route.mode === 'car', run = n.plan.route.mode === 'run';
  const over = car && n.limit > 0 && kmh > n.limit + 3;
  const ride = n.plan.transit && n.next?.turn === 'alight' ? n.plan.transit.segments.find((x) => x.type === 'ride' && n.next!.text.includes(x.leg.stops[x.leg.stops.length - 1].name)) : null;
  const left = n.next?.stops && n.toNext > 60 ? stopsLeft(n.plan.route, n.next, n.along) : 0;
  const soon = upcoming(n.plan, n.along);
  const top = n.arrived ? <><TurnIcon t="arrive" /><div><strong>Jste v cíli</strong><span>{n.name}</span></div></>
    : n.offRoute || n.off > 45 && n.along > 0 && !ride ? <>{n.toward !== null && !n.rerouting ? <span class="turn" style={{ transform: `rotate(${n.toward - (f?.heading ?? S.view.value.bearing)}deg)` }}><Icon n="arrow" size={48} /></span> : <Icon n="refresh" size={44} />}<div><strong>{offText(n.off)}</strong><span>{n.rerouting ? 'Počítám novou trasu…' : n.toward !== null ? `Trasa je na ${side(n.toward)}` : 'Vrať se na čáru'}</span></div></>
      : soon && left ? <><TurnIcon t="board" /><div><strong>Linka {soon.leg.line}</strong><span>směr {soon.leg.head}</span><small>{soon.leg.stops[0].name}</small></div></>
      : n.next && <><TurnIcon t={n.next.turn} /><div><strong>{left ? (left === 1 ? 'Příští zastávka' : `${left} ${left < 5 ? 'zastávky' : 'zastávek'}`) : near(n.toNext)}</strong><span>{n.next.turn === 'arrive' ? 'Cíl' : [n.next.exit && `${n.next.exit}. výjezd`, n.next.street].filter(Boolean).join(' · ') || n.next.text}</span>{!left && n.after && n.after.turn !== 'arrive' && n.after.at - n.next.at < (car ? 250 : 60) && <small>pak {n.after.text[0].toLowerCase() + n.after.text.slice(1)}</small>}</div></>;
  if (S.dim.value) {
    return (
      <button type="button" class={`dim ${over ? 'over' : ''}`} onClick={(e) => { const now = Date.now(); if (!e.detail || now - tapped.current < 500) S.dim.value = false; tapped.current = now; }}>
        <div class="cue">{top}</div>
        <p>{km(n.left)} · příjezd {hm(n.eta)}</p><small>Dvojím klepnutím zpět na mapu</small>
      </button>
    );
  }
  return (
    <>
      <div class={`cue ${n.offRoute ? 'alert' : ''}`} role="status">{top}</div>
      {!ride && !soon && <WxChip />}
      {soon && !n.arrived && !n.offRoute && (soon.slack < -45
        ? <button type="button" class="chip late" disabled={n.rerouting} onClick={findNext}>{n.rerouting ? 'Hledám další spoj…' : <>{soon.wait < 0 ? `Odjezd ${soon.leg.line} byl v ${dayTime(soon.leg.dep)}` : `${vehicleName(soon.leg.vehicle)} ${soon.leg.line}: nejspíš nestihneš`}. <u>Najít další</u></>}</button>
        : <div class="chip">{vehicleName(soon.leg.vehicle)} {soon.leg.line} {soon.wait < 45 ? 'jede teď' : soon.wait < 3600 ? `jede za ${Math.round(soon.wait / 60)} min` : `jede v ${dayTime(soon.leg.dep)}`}</div>)}
      {ride?.type === 'ride' && !soon && <div class="chip">{vehicleName(ride.leg.vehicle)} {ride.leg.line} → {ride.leg.head}</div>}
      <div class="dash">
        <div class="nums">
          <div><b>{hm(n.eta)}</b><small>příjezd</small></div>
          <div><b>{hmin(Math.max(0, (n.eta - S.clock.value) / 1000))}</b><small>{km(n.left)}</small></div>
          <div class={over ? 'over' : ''}><b>{run ? pace(f?.speed ? 1000 / f.speed : Infinity) : kmh}</b><small>{run ? 'min/km' : car && n.limit ? `z ${n.limit} km/h` : 'km/h'}</small></div>
        </div>
        <div class="row">
          <button type="button" class="round" aria-label={s.voice ? 'Vypnout hlas' : 'Zapnout hlas'} onClick={() => S.set({ voice: !s.voice })}><Icon n={s.voice ? 'sound' : 'mute'} /></button>
          <button type="button" class="round" aria-label="Úsporný režim s černou obrazovkou" onClick={() => { S.dim.value = true; }}><Icon n="moon" /></button>
          {S.follow.value === 'free' && <Btn icon="arrow" onClick={() => { S.follow.value = 'heading'; }}>Vycentrovat</Btn>}
          <Btn class="end" onClick={stopNav}>{n.arrived ? 'Hotovo' : 'Ukončit'}</Btn>
        </div>
      </div>
    </>
  );
}

/** Lišta záznamu; ukazuje se i během navigace. */
export function RecBar() {
  const r = S.rec.value;
  const [now, setNow] = useState(Date.now()), [open, setOpen] = useState(false);
  useEffect(() => { if (!r) return; const t = setInterval(() => setNow(Date.now()), 1000); return () => clearInterval(t); }, [!!r]);
  if (!r) return null;
  const last = r.points[r.points.length - 1];
  const back = async (trace: boolean) => {
    setOpen(false);
    if (trace) {
      const c = r.points.map((p) => p.c).reverse(), ele = c.every((p) => p[2] !== null), o = S.settings.value.options, m = S.mode.value;
      startNav({ route: routeFromCoords(c.map((p) => [p[0], p[1], p[2] ?? 0]), m, { car: 60, bike: o.bikeSpeed, run: 60 / o.runPace, foot: o.walkSpeed }[m], ele) }, 'Zpět po stopě');
    } else try {
      const f = S.gps.value ?? { lon: last.c[0], lat: last.c[1] }, s = r.points[0].c;
      const [p] = await call('route', { points: [[f.lon, f.lat], [s[0], s[1]]], mode: S.mode.value, options: S.settings.value.options, alternatives: 0 });
      startNav(p, 'Zpět na start');
    } catch (e) { S.say((e as Error).message); }
  };
  return (
    <div class={`recbar ${r.paused ? 'paused' : ''}`}>
      <button type="button" class="recmain" aria-expanded={open} onClick={() => setOpen(!open)}>
        <i /><b>{km(r.length)}</b><span>{stopwatch(Math.max(0, now - r.started) / 1000)}</span><span>{S.mode.value === 'foot' || S.mode.value === 'run' ? `${pace(r.length > 50 ? r.moving / (r.length / 1000) : Infinity)} /km` : `↗ ${Math.round(r.up)} m`}</span>
      </button>
      {open && <dl class="tiles">
        <div><dt>V pohybu</dt><dd>{stopwatch(r.moving)}</dd></div><div><dt>Průměr</dt><dd>{r.moving > 10 ? ((r.length / r.moving) * 3.6).toFixed(1).replace('.', ',') : '–'} km/h</dd></div><div><dt>Nastoupáno</dt><dd>{Math.round(r.up)} m</dd></div>
      </dl>}
      {open && <div class="row">
        <Btn icon={r.paused ? 'play' : 'pause'} onClick={pauseRec}>{r.paused ? 'Pokračovat' : 'Pauza'}</Btn>
        <Btn icon="stop" class="end" onClick={() => void stopRec()}>Uložit</Btn>
        {r.length > 100 && !S.nav.value && <><Btn icon="back" onClick={() => void back(true)}>Zpět po stopě</Btn><Btn icon="home" onClick={() => void back(false)}>Nejkratší zpět</Btn></>}
      </div>}
    </div>
  );
}
