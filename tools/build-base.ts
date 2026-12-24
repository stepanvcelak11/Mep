/** Přehledová mapa Evropy, která je vždy součástí aplikace (npm run base). */
import { writeFileSync } from 'node:fs';
import type { Feature, Position } from 'geojson';
import { boundsOf } from '../src/core/geo';
import { countries } from './ground';

const EUROPE: [number, number, number, number] = [-32, 32, 52, 73];
const CS: Record<string, string> = {
  '008': 'Albánie', '020': 'Andorra', '040': 'Rakousko', '112': 'Bělorusko', '056': 'Belgie', '070': 'Bosna a Hercegovina', '100': 'Bulharsko', '191': 'Chorvatsko', '196': 'Kypr', '203': 'Česko', '208': 'Dánsko', '233': 'Estonsko', '246': 'Finsko', '250': 'Francie', '276': 'Německo', '300': 'Řecko', '348': 'Maďarsko', '352': 'Island', '372': 'Irsko', '380': 'Itálie', '428': 'Lotyšsko', '438': 'Lichtenštejnsko', '440': 'Litva', '442': 'Lucembursko', '470': 'Malta', '498': 'Moldavsko', '499': 'Černá Hora', '528': 'Nizozemsko', '807': 'Severní Makedonie', '578': 'Norsko', '616': 'Polsko', '620': 'Portugalsko', '642': 'Rumunsko', '688': 'Srbsko', '703': 'Slovensko', '705': 'Slovinsko', '724': 'Španělsko', '752': 'Švédsko', '756': 'Švýcarsko', '792': 'Turecko', '804': 'Ukrajina', '826': 'Spojené království',
};
const round = (p: Position) => p.slice(0, 2).map((v) => Math.round(v * 1000) / 1000);
const out: Feature[] = [];
for (const f of countries('50m', EUROPE)) {
  const rings = f.geometry.coordinates.map((p) => p.map((r) => r.map(round)));
  out.push({ type: 'Feature', properties: { k: 'land' }, geometry: { type: 'MultiPolygon', coordinates: rings } });
  const n = CS[f.properties.id];
  if (!n) continue;
  // Popisek doprostřed největšího kusu státu.
  const big = rings.map((p) => boundsOf(p[0])).sort((a, b) => (b[2] - b[0]) * (b[3] - b[1]) - (a[2] - a[0]) * (a[3] - a[1]))[0];
  out.push({ type: 'Feature', properties: { k: 'name', n, s: Math.round((big[2] - big[0]) * (big[3] - big[1])) }, geometry: { type: 'Point', coordinates: round([(big[0] + big[2]) / 2, (big[1] + big[3]) / 2]) } });
}
const json = JSON.stringify({ type: 'FeatureCollection', features: out });
writeFileSync(new URL('../public/europe.json', import.meta.url), json);
console.log(`europe.json ${(json.length / 1024).toFixed(0)} kB`);
