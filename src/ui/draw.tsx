import { levelOf } from '../core/effort';
import { km, mins } from '../app/format';
import { clearPlan, setStop } from '../app/planner';
import * as S from '../app/state';
import { Btn, Sheet } from './bits';
import { levelText } from './level';

/** Kreslení trasy: každé klepnutí do mapy přidá bod a trasa k němu dojde po skutečných cestách. */
export function startDraw() {
  // „Moje poloha“ by se při kreslení hýbala, proto se uloží jako pevný bod.
  const g = S.gps.value;
  S.stops.value = S.stops.value.flatMap((s) => (!s ? [] : s.me ? (g ? [{ lon: g.lon, lat: g.lat, label: 'Start' }] : []) : [s]));
  S.plans.value = []; S.planError.value = null; S.follow.value = 'free'; S.panel.value = 'draw';
}
export const addPoint = (lon: number, lat: number, name: string) => setStop(S.stops.value.length, { lon, lat, label: name || `Bod ${S.stops.value.length + 1}` });

export function DrawSheet() {
  const st = S.stops.value, p = S.plan.value, n = st.length, r = p?.route, first = st[0], last = st[n - 1];
  const closed = n > 2 && first && last && first.lon === last.lon && first.lat === last.lat;
  return (
    <Sheet title="Nakreslit trasu" onClose={() => { clearPlan(); S.panel.value = 'none'; }} foot={<>
      <Btn class="primary" icon="check" disabled={!r} onClick={() => { S.panel.value = 'plan'; }}>Hotovo</Btn>
      <Btn icon="undo" disabled={!n} onClick={() => { S.stops.value = st.slice(0, -1); }}>Zpět</Btn>
    </>}>
      {S.planError.value && n > 1 ? <p class="meta warn">{S.planError.value} Vezmi bod zpět, nebo ho posuň jinam.</p>
        : r && n > 1 ? <p class="drawn"><b>{km(r.length)}</b><span>{mins(r.duration)}</span>{r.hasElevation && <span>↗ {Math.round(r.up)} m</span>}{levelText(levelOf(r.mode, r.length, r.up))}</p>
          : <p class="meta">{!n ? 'Klepni do mapy, kde trasa začíná.' : S.planBusy.value ? 'Hledám cestu…' : 'Klepni, kudy má trasa vést dál.'}</p>}
      {n > 1 && <p class="meta">Každé klepnutí trasu prodlouží. Body jdou přetáhnout prstem.</p>}
      {n > 1 && <div class="row">{!closed && n > 1 && first && <Btn icon="loop" onClick={() => setStop(n, { ...first, label: 'Zpět na start' })}>Uzavřít okruh</Btn>}<Btn icon="trash" onClick={() => { S.stops.value = []; S.plans.value = []; }}>Začít znovu</Btn></div>}
    </Sheet>
  );
}
