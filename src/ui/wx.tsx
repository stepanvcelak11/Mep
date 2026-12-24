import { headline, nounOf, type Outlook } from '../core/weather';
import { hm, km } from '../app/format';
import * as S from '../app/state';
import { liveWx, planWx, trip, tripWx, wxBusy } from '../app/weather';
import { Icon } from './bits';

/** Počasí k vybrané trase. Varování patří nad návrhy, sucho stačí jedním řádkem pod nimi. */
export function WxNote({ bad }: { bad: boolean }) {
  const w = planWx.value;
  if (!S.settings.value.weather || !S.plan.value || bad !== (!!w && w.o.kind !== 'dry')) return null;
  if (!w) return wxBusy.value ? <p class="meta">Zjišťuji počasí na trase…</p> : <p class="meta">{S.online.value ? 'Předpověď pro tuhle trasu teď není.' : 'Počasí nevím, telefon je offline.'}</p>;
  return <Report {...w} />;
}
/** Počasí v den naplánované cesty. */
export function WxTrip() {
  const w = tripWx.value, t = trip.value;
  if (!S.settings.value.weather || !t || t.at < Date.now() - 3600000) return null;
  if (w) return <Report {...w} />;
  return <p class="meta">{wxBusy.value ? 'Zjišťuji počasí…' : t.at > Date.now() + 6.5 * 86400000 ? 'Předpověď bude týden předem.' : S.online.value ? 'Předpověď teď není.' : 'Počasí nevím, telefon je offline.'}</p>;
}

function Report({ o, start }: { o: Outlook; start: number }) {
  const temp = o.tmin === o.tmax ? `${o.tmin} °C` : `${o.tmin} až ${o.tmax} °C`;
  const old = Date.now() - o.age > 60 * 60000 ? `Předpověď z ${hm(o.age)}.` : '', wind = o.gust >= 50 ? `, nárazy větru ${o.gust} km/h` : '';
  if (o.kind === 'dry') return <div class="wx"><Icon n="dry" /><p>{headline(o, start)}, {temp}{wind}.{old && <small>{old}</small>}</p></div>;
  const span = o.to - o.from < 6 * 60000 ? `kolem ${hm(o.from)}` : `${hm(o.from)}–${hm(o.to)}`;
  return (
    <div class="wx bad" role="status"><Icon n={o.kind} /><div>
      <strong>{headline(o, start)}</strong>
      <small>{nounOf(o)} {span}, od {km(o.atKm * 1000)} trasy, pravděpodobnost {o.prob} %. {temp}{wind}. {old}</small>
      {o.better !== null && <small>V suchu to vyjde s odchodem v {hm(o.better)}.</small>}
    </div></div>
  );
}

/** Cestou jen krátce, a jen když se něco blíží. */
export function WxChip() {
  const o = liveWx.value;
  if (!o || S.clock.value > o.to + 900000) return null;
  return <div class="chip wxchip"><Icon n={o.kind} size={20} />{o.from - S.clock.value < 300000 ? { rain: 'prší', snow: 'sněží', storm: 'bouřka', ice: 'ledovka', dry: '' }[o.kind] : `${{ rain: 'déšť', snow: 'sníh', storm: 'bouřka', ice: 'ledovka', dry: '' }[o.kind]} v ${hm(o.from)}`}</div>;
}
