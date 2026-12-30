import type { ComponentChildren, ComponentProps } from 'preact';
import { useRef, useState } from 'preact/hooks';
import type { Mode } from '../core/routing/graph';
import type { Turn } from '../core/routing/maneuvers';
import type { Route } from '../core/routing/router';
import { panel } from '../app/state';
import { km } from '../app/format';
import { GLYPH, scrub } from '../map/mapview';

const PATHS: Record<string, string> = {
  search: 'M11 4a7 7 0 1 0 0 14 7 7 0 0 0 0-14zM16 16l5 5', menu: 'M4 7h16M4 12h16M4 17h16', close: 'M6 6l12 12M18 6L6 18', back: 'M15 5l-7 7 7 7',
  layers: 'M12 4l9 5-9 5-9-5zM3 14l9 5 9-5', locate: 'M12 7a5 5 0 1 0 0 10 5 5 0 0 0 0-10zM12 2v3M12 19v3M2 12h3M19 12h3', arrow: 'M12 3l7 17-7-4-7 4z',
  undo: 'M8 5L4 9l4 4M4 9h10a5 5 0 0 1 0 10h-4', loop: 'M12 4a8 8 0 1 0 8 8M12 4l4-3M12 4l4 3', rec: 'M12 6a6 6 0 1 0 0 12 6 6 0 0 0 0-12z', swap: 'M7 4v16M7 20l-3-3M7 20l3-3M17 20V4M17 4l-3 3M17 4l3 3',
  plus: 'M12 5v14M5 12h14', share: 'M12 15V4M8 7l4-4 4 4M5 12v8h14v-8', star: 'M12 4l2.5 5.2 5.7.8-4.1 4 1 5.7L12 17l-5.1 2.7 1-5.7-4.1-4 5.7-.8z',
  trash: 'M5 7h14M10 7V4h4v3M7 7l1 13h8l1-13', download: 'M12 4v11M8 11l4 4 4-4M5 20h14', upload: 'M12 16V5M8 9l4-4 4 4M5 20h14', gear: 'M4 7h9M17 7h3M4 17h3M11 17h9M15 5v4M9 15v4',
  map: 'M9 4L3 6v14l6-2 6 2 6-2V4l-6 2zM9 4v14M15 6v14', route: 'M6 19a2 2 0 1 0 0-.01M18 5a2 2 0 1 0 0-.01M8 19h7a3.5 3.5 0 0 0 0-7H9a3.5 3.5 0 0 1 0-7h7', eye: GLYPH.viewpoint,
  sound: 'M4 10v4h4l5 4V6l-5 4zM17 9a4 4 0 0 1 0 6', mute: 'M4 10v4h4l5 4V6l-5 4zM17 10l4 4M21 10l-4 4', moon: 'M20 14A8 8 0 1 1 10 4a6.5 6.5 0 0 0 10 10z', pause: 'M9 5v14M15 5v14', stop: 'M7 7h10v10H7z',
  car: 'M4 16v-4l2-5h12l2 5v4zM4 12h16M7 16v2M17 16v2', foot: 'M13 4.5v.01M12 8l-2 5 3 3 1 5M10 13l-2 8M12 8l3 3 3 1M12 8l-4 2-1 3', run: 'M15 4.5v.01M13 8l-3 5 4 2-1 6M10 13l-2 4H4M13 8l3 3h3M13 8L8 8 6 11',
  bike: 'M6 13a4 4 0 1 0 .01 0M18 13a4 4 0 1 0 .01 0M6 17l4-8h6l2 8M10 9l4 7M15 6h2', bus: GLYPH.stop, home: 'M4 11l8-7 8 7M6 10v10h12V10', food: 'M7 3v7a2 2 0 0 0 4 0V3M9 12v9M17 3c-2 1-3 4-3 8h3zM17 11v10', shop: 'M5 9h14l-1.5 10h-11zM9 9l2-5M15 9l-2-5', atm: 'M3 7h18v10H3zM12 9.5a2.5 2.5 0 1 0 0 5 2.5 2.5 0 0 0 0-5z', bikeshop: 'M14 6a4 4 0 0 0-5 5l-6 6 3 3 6-6a4 4 0 0 0 5-5l-2.5 2.5L12 9z', work: 'M4 8h16v11H4zM9 8V5h6v3M4 13h16', check: 'M5 12l5 5 9-10', pin: 'M12 21s7-6.5 7-12a7 7 0 0 0-14 0c0 5.5 7 12 7 12zM12 11.5a2.5 2.5 0 1 0 0-5 2.5 2.5 0 0 0 0 5z', play: 'M8 5l11 7-11 7z', cal: 'M5 6h14v14H5zM5 10h14M9 3v4M15 3v4', chart: 'M5 20v-7M12 20V5M19 20v-10', rain: 'M7 14a4 4 0 0 1 .5-8 5.5 5.5 0 0 1 10.300 1.500A3.300 3.300 0 0 1 17 14zM8 17l-1 3M12 17l-1 3M16 17l-1 3', dry: 'M12 8a4 4 0 1 0 0 8 4 4 0 0 0 0-8zM12 2v2M12 20v2M2 12h2M20 12h2M5 5l1.400 1.400M17.600 17.600L19 19M19 5l-1.400 1.400M6.400 17.600L5 19', storm: 'M7 14a4 4 0 0 1 .5-8 5.5 5.5 0 0 1 10.300 1.500A3.300 3.300 0 0 1 17 14M13 11l-3 5h4l-3 5', snow: 'M12 3v18M4.200 7.500l15.600 9M19.800 7.500l-15.600 9', ice: 'M12 3v18M4.200 7.500l15.600 9M19.800 7.500l-15.600 9', refresh: 'M20 11a8 8 0 1 0-2 6M20 4v7h-7',
};
export function Icon({ n, size = 24 }: { n: string; size?: number }) {
  return <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d={PATHS[n] ?? GLYPH[n]} /></svg>;
}

const TURN: Record<string, string> = {
  straight: 'M12 21V4M6 10l6-6 6 6', right: 'M6 21v-8a4 4 0 0 1 4-4h9M14 4l5 5-5 5', 'slight-right': 'M8 21v-7l8-8M9 5h8v8', 'sharp-right': 'M6 21V5l11 11M17 7v9H8',
  uturn: 'M17 21V9a5 5 0 0 0-10 0v8M3 13l4 4 4-4', arrive: 'M6 21V4M6 4h12l-3 4 3 4H6', board: GLYPH.stop, alight: 'M4 4h8v16H4zM12 12h9M17 8l4 4-4 4', roundabout: 'M12 21v-5M12 16a5 5 0 1 1 5-5M17 11h4M18 7l4 4-4 4',
};
export function TurnIcon({ t, size = 56 }: { t: Turn; size?: number }) {
  const flip = t.endsWith('left'), key = t === 'exit' ? 'slight-right' : t === 'depart' ? 'straight' : flip ? t.replace('left', 'right') : t;
  return (
    <span class="turn" style={{ width: size, height: size }}>
      <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" style={flip ? { transform: 'scaleX(-1)' } : undefined}><path d={TURN[key]} /></svg>
      
    </span>
  );
}

export function Btn({ icon, children, ...p }: { icon?: string; children?: ComponentChildren } & ComponentProps<'button'>) {
  return <button type="button" {...p}>{icon && <Icon n={icon} size={20} />}{children}</button>;
}

/** Spodní panel; tažením za úchyt dolů se sbalí, dalším tažením zavře. */
export function Sheet({ title, onClose, back, children, foot }: { title: string; onClose?: () => void; back?: () => void; children: ComponentChildren; foot?: ComponentChildren }) {
  const [small, setSmall] = useState(false), ref = useRef<HTMLElement>(null), y0 = useRef<number | null>(null);
  const close = onClose ?? (() => { panel.value = 'none'; });
  return (
    <section class={`sheet ${small ? 'small' : ''}`} ref={ref} aria-label={title}>
      <header
        onPointerDown={(e) => { if ((e.target as Element).closest('button')) return; y0.current = e.clientY; e.currentTarget.setPointerCapture(e.pointerId); }}
        onPointerMove={(e) => { if (y0.current !== null) ref.current!.style.transform = `translateY(${Math.max(0, e.clientY - y0.current)}px)`; }}
        onPointerUp={(e) => {
          if (y0.current === null) return;
          const d = e.clientY - y0.current; y0.current = null; ref.current!.style.transform = '';
          if (d > 60) { if (small) close(); else setSmall(true); } else if (d < -20 || Math.abs(d) < 6) setSmall(false);
        }}
        onPointerCancel={() => { y0.current = null; ref.current!.style.transform = ''; }}>
        {back && <button type="button" class="ghost" aria-label="Zpět" onClick={back}><Icon n="back" /></button>}
        <h2>{title}</h2>
        <button type="button" class="ghost" aria-label="Zavřít" onClick={close}><Icon n="close" /></button>
      </header>
      <div class="body">{children}</div>
      {foot && <footer>{foot}</footer>}
    </section>
  );
}

export function Switch({ label, hint, on, set, disabled }: { label: string; hint?: string; on: boolean; set: (v: boolean) => void; disabled?: boolean }) {
  return (
    <label class="switch">
      <span>{label}{hint && <small>{hint}</small>}</span>
      <input type="checkbox" role="switch" checked={on} disabled={disabled} onChange={(e) => set(e.currentTarget.checked)} />
    </label>
  );
}

export function Seg<T extends string | number>({ value, options, set, label }: { value: T; options: [T, string][]; set: (v: T) => void; label: string }) {
  return <div class="seg" role="radiogroup" aria-label={label}>{options.map(([v, t]) => <button type="button" role="radio" aria-checked={v === value} onClick={() => set(v)}>{t}</button>)}</div>;
}

export function Slider({ label, value, min, max, step, show, set }: { label: string; value: number; min: number; max: number; step: number; show: string; set: (v: number) => void }) {
  return <label class="slider"><span>{label}<b>{show}</b></span><input type="range" min={min} max={max} step={step} value={value} onInput={(e) => set(+e.currentTarget.value)} /></label>;
}

export const ModeIcon = ({ m, size }: { m: Mode; size?: number }) => <Icon n={m} size={size} />;

/** Výškový profil; tažením prstu se ukáže místo na mapě. */
export function Elevation({ route }: { route: Route }) {
  const [at, setAt] = useState<number | null>(null);
  const W = 340, H = 84, T = 8, n = route.coords.length;
  if (!route.hasElevation || n < 3 || route.length < 200) return null;
  const e = route.coords.map((c) => c[2]);
  let lo = Math.min(...e), hi = Math.max(...e);
  const flat = hi - lo < 40; // rovina nemá vypadat jako hory
  const min = flat ? (lo + hi) / 2 - 20 : lo, span = flat ? 40 : hi - lo;
  const x = (d: number) => (d / route.length) * W, y = (v: number) => T + (1 - (v - min) / span) * (H - T);
  const step = Math.max(1, Math.floor(n / 500));
  const pts = route.coords.map((c, i) => [x(route.dist[i]), y(c[2]), i]).filter(([, , i]) => i % step === 0 || i === n - 1);
  const d = pts.map(([a, b], i) => `${i ? 'L' : 'M'}${a.toFixed(1)} ${b.toFixed(1)}`).join('');
  lo = Math.round(lo); hi = Math.round(hi);
  const move = (ev: PointerEvent) => {
    const r = (ev.currentTarget as Element).getBoundingClientRect(), m = Math.max(0, Math.min(1, (ev.clientX - r.left) / r.width)) * route.length;
    let i = route.dist.findIndex((q) => q >= m); if (i < 0) i = n - 1;
    setAt(i); scrub.value = [route.coords[i][0], route.coords[i][1]];
  };
  const end = () => { setAt(null); scrub.value = null; };
  return (
    <figure class="ele">
      <figcaption>{at === null ? <><span>{lo}–{hi} m n. m.</span><span>↗ {Math.round(route.up)} m &nbsp; ↘ {Math.round(route.down)} m</span></> : <><span>{Math.round(e[at])} m n. m.</span><span>{km(route.dist[at])}</span></>}</figcaption>
      <svg viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" role="img" aria-label={`Výškový profil, stoupání ${Math.round(route.up)} m, klesání ${Math.round(route.down)} m`} onPointerDown={move} onPointerMove={(ev) => { if (ev.buttons || ev.pointerType === 'mouse') move(ev); }} onPointerUp={end} onPointerLeave={end} onPointerCancel={end}>
        <path class="area" d={`${d}L${W} ${H}L0 ${H}Z`} /><path class="line" d={d} />
        {at !== null && <line x1={x(route.dist[at])} x2={x(route.dist[at])} y1="0" y2={H} />}
      </svg>
    </figure>
  );
}
