/** Přehledová mapa světa, která je vždy součástí aplikace (npm run base). */
import { writeFileSync } from 'node:fs';
import type { Feature, Position } from 'geojson';
import { bboxIntersects, boundsOf } from '../src/core/geo';
import { countries } from './ground';

/** Evropa zblízka přesněji; jinde stačí zhruba kilometr, od přiblížení 5 ji překryje podrobná mapa. */
const EUROPE: [number, number, number, number] = [-32, 32, 52, 73];
const regions = new Intl.DisplayNames('cs', { type: 'region' });
const CS: Record<string, string> = {
  '008': 'Albánie', '020': 'Andorra', '040': 'Rakousko', '112': 'Bělorusko', '056': 'Belgie', '070': 'Bosna a Hercegovina', '100': 'Bulharsko', '191': 'Chorvatsko', '196': 'Kypr', '203': 'Česko', '208': 'Dánsko', '233': 'Estonsko', '246': 'Finsko', '250': 'Francie', '276': 'Německo', '300': 'Řecko', '348': 'Maďarsko', '352': 'Island', '372': 'Irsko', '380': 'Itálie', '428': 'Lotyšsko', '438': 'Lichtenštejnsko', '440': 'Litva', '442': 'Lucembursko', '470': 'Malta', '498': 'Moldavsko', '499': 'Černá Hora', '528': 'Nizozemsko', '807': 'Severní Makedonie', '578': 'Norsko', '616': 'Polsko', '620': 'Portugalsko', '642': 'Rumunsko', '688': 'Srbsko', '703': 'Slovensko', '705': 'Slovinsko', '724': 'Španělsko', '752': 'Švédsko', '756': 'Švýcarsko', '792': 'Turecko', '804': 'Ukrajina', '826': 'Spojené království',
};
const round = (p: Position) => p.slice(0, 2).map((v) => Math.round(v * 1000) / 1000);
const rough = (r: Position[]) => { const q = r.map((p) => p.slice(0, 2).map((v) => Math.round(v * 100) / 100)); let last = q[0]; const few = q.filter((p, i) => { const keep = !i || i === q.length - 1 || Math.hypot(p[0] - last[0], p[1] - last[1]) > 0.03; if (keep) last = p; return keep; }); return few.length > 3 ? few : q; };
const out: Feature[] = [];
/** Čukotka a Fidži leží přes 180. poledník: obrys se nechá pokračovat za něj, jinak by přes celou mapu vedl pruh. */
const unwrap = (r: Position[]) => { let add = 0; return r.map((p, i) => { if (i && Math.abs(p[0] - r[i - 1][0]) > 180) add += p[0] < r[i - 1][0] ? 360 : -360; return [p[0] + add, p[1]]; }); };
/** Antarktida obíhá celou zeměkouli, tam se nic neposouvá. */
const polar = (r: Position[]) => r.some((p) => p[1] < -85);
for (const f of countries('50m', [-180, -90, 180, 90])) {
  f.geometry.coordinates = f.geometry.coordinates.map((p) => (polar(p[0]) ? p : p.map(unwrap)));
  const rings = f.geometry.coordinates.map((p) => (bboxIntersects(boundsOf(p[0]), EUROPE) ? p.map((r) => r.map(round)) : p.map(rough).filter((r) => r.length > 3))).filter((p) => p.length);
  out.push({ type: 'Feature', properties: { k: 'land' }, geometry: { type: 'MultiPolygon', coordinates: rings } });
  const code = /^\d+$/.test(f.properties.id) ? new Intl.Locale(`und-${f.properties.id.padStart(3, '0')}`).region : undefined;
  const n = CS[f.properties.id] ?? (code && /^[A-Z]{2}$/.test(code) && code !== 'AQ' ? regions.of(code) : undefined);
  if (!n) continue;
  // Popisek doprostřed největšího kusu státu.
  const big = rings.map((p) => boundsOf(p[0])).sort((a, b) => (b[2] - b[0]) * (b[3] - b[1]) - (a[2] - a[0]) * (a[3] - a[1]))[0];
  out.push({ type: 'Feature', properties: { k: 'name', n, s: Math.round((big[2] - big[0]) * (big[3] - big[1])) }, geometry: { type: 'Point', coordinates: round([(big[0] + big[2]) / 2, (big[1] + big[3]) / 2]) } });
}
const json = JSON.stringify({ type: 'FeatureCollection', features: out });
writeFileSync(new URL('../public/world.json', import.meta.url), json);
console.log(`world.json ${(json.length / 1024).toFixed(0)} kB`);
