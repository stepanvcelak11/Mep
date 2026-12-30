import { useEffect, useRef } from 'preact/hooks';
import { askSensors, startGps } from '../app/gps';
import { setStop } from '../app/planner';
import * as S from '../app/state';
import { createMap, getMap, reveal } from '../map/mapview';
import { mapped } from '../app/packs';
import { updateReady } from '../app/update';
import { Icon, Btn } from './bits';
import { NavHud, RecBar } from './hud';
import { addPoint, DrawSheet } from './draw';
import { LookSheet, MapLookSheet } from './look';
import { ItemSheet, NextTrip, StatsSheet } from './trips';
import { LayersSheet, LibrarySheet, LoopSheet, MapsSheet, MenuSheet, ModeBar, pickOnMap, PlanSheet, PointSheet, Search, SettingsSheet } from './sheets';

const SHEETS = { none: null, search: Search, point: PointSheet, plan: PlanSheet, draw: DrawSheet, loop: LoopSheet, menu: MenuSheet, library: LibrarySheet, maps: MapsSheet, settings: SettingsSheet, layers: LayersSheet, look: LookSheet, maplook: MapLookSheet, item: ItemSheet, stats: StatsSheet };

/** Klepnutí kamkoli do mapy rovnou nabídne navigaci; v rozepsané trase doplní chybějící bod. */
function onTap(lon: number, lat: number, name: string, hold: boolean) {
  if (S.nav.value) return;
  const p = { lon, lat, label: name };
  if (S.panel.value === 'draw') { addPoint(lon, lat, name); return; }
  if (pickOnMap.value !== null) { setStop(pickOnMap.value, { ...p, label: name || 'Bod na mapě' }); pickOnMap.value = null; S.panel.value = 'plan'; return; }
  if (S.panel.value === 'plan' && S.stops.value.some((s) => !s)) { setStop(S.stops.value.findIndex((s) => !s), { ...p, label: name || 'Bod na mapě' }); return; }
  if (S.panel.value === 'layers' && !hold) { S.panel.value = 'none'; return; }
  if (hold || name || S.panel.value === 'none' || S.panel.value === 'point') { S.picked.value = p; S.panel.value = 'point'; setTimeout(() => reveal(lon, lat), 60); }
}

export function App() {
  const el = useRef<HTMLDivElement>(null);
  useEffect(() => { createMap(el.current!, onTap); }, []);
  const n = S.nav.value, panel = S.panel.value, Panel = n ? null : SHEETS[panel];
  const noMap = S.packsLoaded.value && !S.packs.value.some((p) => p.header.kind === 'map');
  const locate = () => { startGps(); askSensors(); S.follow.value = S.follow.value === 'center' ? 'heading' : 'center'; if (S.gpsError.value) S.say(S.gpsError.value); else if (!S.gps.value) S.say('Hledám polohu…'); };
  return (
    <>
      <div id="map" ref={el} />
      {!S.dim.value && <div class="fabs">
        {Math.abs(S.view.value.bearing) > 1 && S.follow.value !== 'heading' && <button type="button" class="round" aria-label="Otočit na sever" onClick={() => getMap().easeTo({ bearing: 0, pitch: 0 })}><span style={{ transform: `rotate(${-S.view.value.bearing}deg)`, display: 'grid' }}><Icon n="arrow" /></span></button>}
        {!n && <button type="button" class="round" aria-label="Vrstvy a vzhled mapy" onClick={() => { S.panel.value = panel === 'layers' ? 'none' : 'layers'; }}><Icon n="layers" /></button>}
        {!n && <button type="button" class={`round ${S.follow.value !== 'free' ? 'on' : ''}`} aria-label="Moje poloha" onClick={locate}><Icon n={S.follow.value === 'heading' ? 'arrow' : 'locate'} /></button>}
      </div>}
      {!S.dim.value && <RecBar />}
      {n ? <NavHud /> : Panel ? <Panel /> : (
        <div class="dock">
          {noMap && panel === 'none' && <div class="welcome"><div><strong>{S.online.value && S.settings.value.webMap ? 'Mapa teď jede z internetu' : 'Nejdřív stáhni mapu'}</strong><span>Stáhni si ji, ať navigace a hledání fungují i bez signálu.</span></div><Btn class="primary" onClick={() => { startGps(); S.follow.value = 'center'; S.panel.value = 'maps'; }}>Vybrat oblast</Btn></div>}
          <NextTrip />
          <div class="ask">
            <button type="button" class="field" onClick={() => { S.searchFor.value = -1; S.panel.value = 'search'; }}><Icon n="search" />Kam to bude?</button>
            <button type="button" class="ghost" aria-label="Trasa" onClick={() => { startGps(); planToNothing(); }}><Icon n="route" /></button>
            <button type="button" class="ghost" aria-label="Menu" onClick={() => { S.panel.value = 'menu'; }}><Icon n="menu" /></button>
          </div>
          <ModeBar />
        </div>
      )}
      {S.job.value && panel !== 'maps' && !n && <button type="button" class="jobchip" onClick={() => { S.panel.value = 'maps'; }}>{S.job.value.name}: {S.job.value.label}{S.job.value.fraction !== null && ` ${Math.round(S.job.value.fraction * 100)} %`}</button>}
      {updateReady.value && !n && !S.rec.value && <button type="button" class="jobchip" onClick={() => updateReady.value?.()}>Je tu nová verze. Klepnutím načteš.</button>}
      {!noMap && !n && panel === 'none' && !S.job.value && !S.rec.value && S.online.value && S.settings.value.webMap && S.packsLoaded.value && S.view.value.zoom > 12.5 && !mapped(S.view.value.center) && <button type="button" class="jobchip" onClick={() => { S.panel.value = 'maps'; }}>Tady je mapa z internetu. <u>Stáhnout offline</u></button>}
      {S.toast.value && <div class="toast" role="status">{S.toast.value}</div>}
    </>
  );
}
function planToNothing() { if (!S.stops.value.some(Boolean)) S.stops.value = [{ lon: 0, lat: 0, label: 'Moje poloha', me: true }, null]; S.panel.value = 'plan'; }
