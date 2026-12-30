import { useState } from 'preact/hooks';
import * as S from '../app/state';
import { MAP_COLORS, MAP_PRESETS, type MapColor, PALETTE, PLAIN_MAP } from '../map/theme';
import { PUCKS, puckSvg } from '../map/puck';
import { Btn, Seg, Sheet, Slider, Switch } from './bits';

const COLORS: [string, string][] = [['#c9302c', 'Červená'], ['#b85a00', 'Oranžová'], ['#e0b000', 'Žlutá'], ['#1e7a4a', 'Zelená'], ['#00808a', 'Tyrkysová'], ['#1f5fbf', 'Modrá'], ['#6a3fb5', 'Fialová'], ['#c2307f', 'Růžová'], ['#2b3338', 'Grafit']];
const dot = S.DEFAULTS.puck, base = S.DEFAULTS.look;
const PRESETS: { name: string; look: Partial<S.Look>; puck: Partial<S.Puck> }[] = [
  { name: 'Mep', look: {}, puck: {} },
  { name: 'Les', look: { accent: '#1e6b43', tint: true }, puck: { shape: 'drop', color: '#c94f1d' } },
  { name: 'Moře', look: { accent: '#00707f', tint: true }, puck: { shape: 'arrow', color: '#1f5fbf' } },
  { name: 'Závod', look: { accent: '#e0b000', corners: 'sharp' }, puck: { shape: 'arrow', color: '#c9302c', edge: '#101614' } },
  { name: 'Grafit', look: { accent: '#2b3338', corners: 'soft' }, puck: { shape: 'ring', color: '#2b3338' } },
  { name: 'Malina', look: { accent: '#c2307f', tint: true }, puck: { shape: 'heart', color: '#c2307f' } },
];

function Swatches({ value, set, label, first }: { value: string; set: (c: string) => void; label: string; first?: [string, string] }) {
  const own = value.startsWith('#') && !COLORS.some(([c]) => c === value);
  return (
    <div class="swatches" role="radiogroup" aria-label={label}>
      {first && <button type="button" role="radio" class="text" aria-checked={value === first[0]} onClick={() => set(first[0])}>{first[1]}</button>}
      {COLORS.map(([c, n]) => <button type="button" role="radio" aria-label={n} aria-checked={value === c} style={{ background: c }} onClick={() => set(c)} />)}
      <label class={`text ${own ? 'on' : ''}`}><input type="color" aria-label={`${label}: vlastní`} value={value.startsWith('#') ? value : '#1f5fbf'} onInput={(e) => set(e.currentTarget.value)} />Vlastní</label>
    </div>
  );
}

/** Zmenší fotku na čtverec 128 px, ať se vejde do nastavení; nikam se neposílá. */
async function photo(file: File) {
  const b = await createImageBitmap(file), s = Math.min(b.width, b.height), c = document.createElement('canvas');
  c.width = c.height = 128;
  c.getContext('2d')!.drawImage(b, (b.width - s) / 2, (b.height - s) / 2, s, s, 0, 0, 128, 128);
  S.setPuck({ shape: 'photo', photo: c.toDataURL('image/jpeg', 0.85) });
}
function pickPhoto() {
  const i = document.createElement('input'); i.type = 'file'; i.accept = 'image/*';
  i.onchange = () => { if (i.files?.[0]) void photo(i.files[0]).catch(() => S.say('Tenhle obrázek se nepodařilo otevřít.')); };
  i.click();
}
const Preview = ({ p, dir = true, accent }: { p: S.Puck; dir?: boolean; accent?: string }) => <span class="puckview" dangerouslySetInnerHTML={{ __html: puckSvg(p, p.color === 'accent' ? accent ?? S.accent.value : p.color, dir) }} />;

export function LookSheet() {
  const { look, puck, theme } = S.settings.value, [own, setOwn] = useState(puck.emoji);
  return (
    <Sheet title="Vzhled" back={() => { S.panel.value = 'menu'; }}>
      <div class="presets">{PRESETS.map((q) => {
        const l = { ...base, ...q.look }, k = { ...dot, ...q.puck }, c = l.accent === 'mode' ? S.MODE_COLOR[S.mode.value] : l.accent;
        return <button type="button" key={q.name} onClick={() => S.set({ look: { ...l, big: look.big }, puck: { ...k, photo: puck.photo, emoji: puck.emoji } })}><span style={{ background: `linear-gradient(${c} 0 34%, transparent 34%)`, borderRadius: { round: '16px', soft: '9px', sharp: '3px' }[l.corners] }}><Preview p={k} accent={c} /></span>{q.name}</button>;
      })}</div>

      <h3>Moje poloha</h3>
      <div class="shapes" role="radiogroup" aria-label="Tvar ukazatele">{PUCKS.map(([s, n]) => (
        <button type="button" role="radio" aria-checked={puck.shape === s} key={s} onClick={() => (s === 'photo' && (!puck.photo || puck.shape === 'photo') ? pickPhoto() : S.setPuck({ shape: s }))}><Preview p={{ ...puck, shape: s }} />{n}</button>
      ))}</div>
      {puck.shape === 'emoji' && <label class="when"><span>Emoji</span><input type="text" value={own} maxLength={12} onInput={(e) => { setOwn(e.currentTarget.value); const g = [...new Intl.Segmenter('cs').segment(e.currentTarget.value.trim())].pop()?.segment; if (g) S.setPuck({ emoji: g }); }} /></label>}
      {puck.shape !== 'emoji' && <><Swatches label="Barva ukazatele" value={puck.color} set={(c) => S.setPuck({ color: c })} first={['accent', 'Jako aplikace']} />
        <Seg label="Obrys ukazatele" value={puck.edge} options={[['#ffffff', 'Bílý obrys'], ['#101614', 'Černý obrys']]} set={(edge) => S.setPuck({ edge })} /></>}
      <Slider label="Velikost" value={puck.size} min={0.7} max={2} step={0.1} show={`${Math.round(puck.size * 100)} %`} set={(size) => S.setPuck({ size })} />
      <Switch label="Pulzování" hint="ukazatel snáz najdeš, bere trochu baterie" on={puck.pulse} set={(pulse) => S.setPuck({ pulse })} />

      <h3>Aplikace</h3>
      <Swatches label="Barva aplikace" value={look.accent} set={(c) => S.setLook({ accent: c })} first={['mode', 'Podle pohybu']} />
      <Seg label="Tvar panelů" value={look.corners} options={[['round', 'Kulaté'], ['soft', 'Mírné'], ['sharp', 'Hranaté']]} set={(corners) => S.setLook({ corners })} />
      <Seg label="Den a noc" value={theme} options={[['auto', 'Auto'], ['day', 'Den'], ['night', 'Noc'], ['sun', 'Slunce']]} set={(t) => S.set({ theme: t })} />
      <Switch label="Zvýraznit cesty pro režim" hint="pěšiny pro chůzi, cyklostezky pro kolo, dálnice pro auto" on={look.ways} set={(ways) => S.setLook({ ways })} />
      <Switch label="Podbarvit panely" hint="jemný nádech zvolené barvy" on={look.tint} set={(tint) => S.setLook({ tint })} />
      <Switch label="Větší písmo" on={look.big} set={(big) => S.setLook({ big })} />
      <div class="row"><Btn icon="refresh" onClick={() => { S.set({ look: base, puck: dot }); setOwn(dot.emoji); }}>Vrátit původní vzhled</Btn></div>
    </Sheet>
  );
}

/** Barvy a velikosti samotné mapy. Panel je nízký, aby bylo hned vidět, co změna udělala. */
export function MapLookSheet() {
  const m = S.settings.value.mapLook, t = S.theme.value, day = PALETTE.day;
  const base: Record<MapColor, string> = { ground: day.ground, forest: day.forest, grass: day.grass, water: day.water, building: day.building, road: day.road, main: day.primary, path: day.path, cycle: day.cycle, text: day.text };
  const same = (c: typeof m.colors) => JSON.stringify(Object.entries(c).sort()) === JSON.stringify(Object.entries(m.colors).sort());
  return (
    <Sheet title="Barvy mapy" back={() => { S.panel.value = 'layers'; }}>
      <div class="presets maps" role="radiogroup" aria-label="Styl mapy">{MAP_PRESETS.map((q) => { const c = { ...base, ...q.colors }; return (
        <button type="button" role="radio" aria-checked={same(q.colors)} key={q.name} onClick={() => S.setMapLook({ colors: q.colors })}>
          <svg viewBox="0 0 64 48" aria-hidden="true"><rect width="64" height="48" fill={c.ground} /><path d="M0 0h30L18 26 0 30z" fill={c.forest} /><path d="M64 30v18H34z" fill={c.water} /><path d="M40 8h10v8H40zM40 19h7v6h-7z" fill={c.building} /><path d="M0 40L64 14" stroke={c.main} stroke-width="5" /><path d="M8 4c10 12 12 22 22 40" stroke={c.path} stroke-width="2" stroke-dasharray="4 2" fill="none" /></svg>{q.name}</button>); })}</div>
      {t !== 'day' && <p class="meta">{t === 'night' ? 'Teď je noční vzhled, barvy se v něm projeví jen jemně.' : 'Vzhled na slunce má pevné barvy, ať je mapa čitelná.'} <button type="button" class="link" onClick={() => S.set({ theme: 'day' })}>Přepnout na den</button></p>}
      <div class="colors">{(Object.keys(MAP_COLORS) as MapColor[]).map((k) => <label key={k}><input type="color" value={m.colors[k] ?? base[k]} onInput={(e) => S.setMapLook({ colors: { ...S.settings.value.mapLook.colors, [k]: e.currentTarget.value } })} />{MAP_COLORS[k]}</label>)}</div>
      <Slider label="Tloušťka cest" value={m.ways} min={0.6} max={2} step={0.1} show={`${Math.round(m.ways * 100)} %`} set={(ways) => S.setMapLook({ ways })} />
      <Slider label="Velikost popisků" value={m.text} min={0.8} max={1.8} step={0.1} show={`${Math.round(m.text * 100)} %`} set={(text) => S.setMapLook({ text })} />
      <Switch label="Zvýraznit cesty pro režim" hint="pěšiny pro chůzi, cyklostezky pro kolo, dálnice pro auto" on={S.settings.value.look.ways} set={(ways) => S.setLook({ ways })} />
      <div class="row"><Btn icon="refresh" onClick={() => S.set({ mapLook: PLAIN_MAP })}>Vrátit původní mapu</Btn></div>
    </Sheet>
  );
}
