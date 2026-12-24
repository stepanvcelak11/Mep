import { effect } from '@preact/signals';
import { render } from 'preact';
import 'maplibre-gl/dist/maplibre-gl.css';
import './ui/app.css';
import { importFiles, loadLibrary } from './app/library';
import { startGps } from './app/gps';
import './app/navigation';
import './app/weather';
import { loadPacks } from './app/packs';
import { restoreRec } from './app/recorder';
import * as S from './app/state';
import { registerSw } from './app/update';
import { contrast, mix, onColor, readable } from './core/color';
import { getMap } from './map/mapview';
import { App } from './ui/App';

render(<App />, document.getElementById('app')!);

const root = document.documentElement;
effect(() => {
  root.dataset.theme = S.theme.value;
  const t = S.theme.value, a = S.accent.value, { tint, corners, big } = S.settings.value.look, css = (k: string, v: string | null) => root.style.setProperty(k, v);
  const plain = t === 'night' ? '#161b1e' : '#ffffff', bg = tint && t !== 'sun' ? mix(plain, a, 0.07) : plain;
  // Barva, která by s panelem splynula (grafit v noci, bílá ve dne), se posune jen na dohled.
  const fill = contrast(a, bg) < 1.6 ? readable(a, bg, 1.6) : a;
  css('--accent', fill); css('--on', onColor(fill)); css('--bg', bg);
  css('--fill', t === 'sun' ? null : tint ? mix(t === 'night' ? '#22292d' : '#f0f2ee', a, 0.1) : null);
  css('--link', t === 'sun' ? null : readable(a, bg, 4.6));
  css('--r', { round: '1', soft: '.55', sharp: '.15' }[corners]); css('--z', big ? '1.15' : '1');
  document.querySelector('meta[name=theme-color]')?.setAttribute('content', S.dim.value ? '#000000' : bg);
});

// Tlačítko Zpět na Androidu zavírá panely místo celé aplikace.
effect(() => { if (S.panel.value !== 'none' && !history.state?.panel) history.pushState({ panel: true }, ''); });
addEventListener('popstate', () => {
  if (S.nav.value) { history.pushState({ panel: true }, ''); return; }
  if (S.panel.value !== 'none') S.panel.value = 'none';
});

document.addEventListener('dragover', (e) => e.preventDefault());
document.addEventListener('drop', (e) => { e.preventDefault(); if (e.dataTransfer?.files.length) void importFiles(e.dataTransfer.files); });
// Android: otevření GPX rovnou v nainstalované aplikaci.
(window as unknown as { launchQueue?: { setConsumer(f: (p: { files: FileSystemFileHandle[] }) => void): void } }).launchQueue?.setConsumer(async ({ files }) => { if (files.length) void importFiles(await Promise.all(files.map((f) => f.getFile()))); });

/** Sdílený bod: …#p=49.19500,16.60800 */
function openHash() {
  const m = /^#p=(-?[\d.]+),(-?[\d.]+)$/.exec(location.hash);
  if (!m) return;
  history.replaceState(null, '', location.pathname + location.search);
  S.picked.value = { lat: +m[1], lon: +m[2], label: '' }; S.panel.value = 'point';
  getMap().jumpTo({ center: [+m[2], +m[1]], zoom: 15 });
}
addEventListener('hashchange', openHash);
setTimeout(openHash, 0);

void loadPacks(); void loadLibrary(); void restoreRec();
void registerSw().catch(() => {});
// Polohu si říct jen tehdy, když už je povolená; jinak až na klepnutí.
void navigator.permissions?.query({ name: 'geolocation' }).then((p) => { if (p.state === 'granted') startGps(); }).catch(() => {});
