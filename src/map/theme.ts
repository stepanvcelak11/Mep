import { isHex, mix, readable } from '../core/color';

export type ThemeName = 'day' | 'night' | 'sun';

export interface Palette {
  sea: string; base: string; ground: string; forest: string; grass: string; park: string; urban: string; industry: string; rock: string; wetland: string;
  building: string; buildingEdge: string;
  water: string; stream: string; contour: string; contourText: string; border: string;
  casing: string; road: string; motorway: string; trunk: string; primary: string; secondary: string; pathRoad: string;
  track: string; path: string; cycle: string; rail: string;
  text: string; textSoft: string; halo: string; waterText: string;
}

/** Barvy mapy, které si může uživatel změnit. */
export const MAP_COLORS = { ground: 'Podklad', forest: 'Les', grass: 'Louky a pole', water: 'Voda', building: 'Domy', road: 'Ulice', main: 'Hlavní silnice', path: 'Pěšiny', cycle: 'Cyklostezky', text: 'Popisky' } as const;
export type MapColor = keyof typeof MAP_COLORS;
export interface MapLook { colors: Partial<Record<MapColor, string>>; /** násobek tloušťky cest a velikosti popisků */ ways: number; text: number }
export const PLAIN_MAP: MapLook = { colors: {}, ways: 1, text: 1 };
export const MAP_PRESETS: { name: string; colors: MapLook['colors'] }[] = [
  { name: 'Mep', colors: {} },
  { name: 'Turistická', colors: { ground: '#fbf8e8', forest: '#b7d7a2', grass: '#e6f0c4', water: '#86bfe4', building: '#c9a98a', path: '#6f4a28', cycle: '#8a3f9b' } },
  { name: 'Papírová', colors: { ground: '#f6efdf', forest: '#d3dab2', grass: '#eae6c6', water: '#a9c9cf', building: '#cdb798', road: '#fffaf0', main: '#e2b673', path: '#8a6a45', text: '#43382a' } },
  { name: 'Šedá', colors: { ground: '#f5f5f4', forest: '#e2e7e1', grass: '#eeefec', water: '#c9d6de', building: '#d5d5d4', road: '#ffffff', main: '#c4c8cb', path: '#7a7f82', cycle: '#5d7a86', text: '#33383b' } },
  { name: 'Sytá', colors: { ground: '#fffdf4', forest: '#9ccc7c', grass: '#d8eeb0', water: '#5cade6', building: '#dfae84', main: '#ffb02e', path: '#80461b', cycle: '#00855a' } },
];

export const PALETTE: Record<ThemeName, Palette> = {
  day: {
    sea: '#b5d3e2', base: '#eceee8', ground: '#f3f4ee', forest: '#cfe0c6', grass: '#e4ecd6', park: '#d3e8c8', urban: '#e9e7e3', industry: '#e3e1e4', rock: '#deddd8', wetland: '#d6e6df', building: '#d3cdc4', buildingEdge: '#aba398',
    water: '#a5cbdf', stream: '#7fb2cd', contour: '#b98f62', contourText: '#8a6235', border: '#9aa09a',
    casing: '#b9bdb8', road: '#ffffff', motorway: '#e88b45', trunk: '#eda55c', primary: '#f3c56d', secondary: '#f8e39b', pathRoad: '#ffffff',
    track: '#8c6239', path: '#8a6242', cycle: '#2f7d5b', rail: '#8d9299',
    text: '#1c2622', textSoft: '#55605a', halo: '#fbfbf8', waterText: '#2c6684',
  },
  night: {
    sea: '#0a1218', base: '#12171a', ground: '#14191b', forest: '#17231c', grass: '#182019', park: '#19281e', urban: '#1b1f22', industry: '#1d2024', rock: '#202325', wetland: '#16221f', building: '#2a3034', buildingEdge: '#434c52',
    water: '#0f2836', stream: '#1c4358', contour: '#4b3d2c', contourText: '#8d7250', border: '#4a5350',
    casing: '#0b0e10', road: '#3b4348', motorway: '#a8602a', trunk: '#94602f', primary: '#80652f', secondary: '#655c37', pathRoad: '#343b40',
    track: '#9a7650', path: '#a88763', cycle: '#4c9f7b', rail: '#4d555c',
    text: '#dfe5e1', textSoft: '#98a39d', halo: '#0d1113', waterText: '#6fa3bf',
  },
  // Přímé slunce: bílá, černá a pár sytých barev. Žádné pastely, které na displeji zmizí.
  sun: {
    sea: '#8ec9f0', base: '#ffffff', ground: '#ffffff', forest: '#c3e6b0', grass: '#ffffff', park: '#d8f0cb', urban: '#f0f0f0', industry: '#f0f0f0', rock: '#ffffff', wetland: '#ffffff', building: '#c9c9c9', buildingEdge: '#555555',
    water: '#6fb8ea', stream: '#0a6db5', contour: '#c58a4a', contourText: '#6b3d00', border: '#000000',
    casing: '#000000', road: '#ffffff', motorway: '#ff7a00', trunk: '#ff9a2e', primary: '#ffc400', secondary: '#ffe867', pathRoad: '#ffffff',
    track: '#5c2e00', path: '#6b3a00', cycle: '#00663a', rail: '#444444',
    text: '#000000', textSoft: '#000000', halo: '#ffffff', waterText: '#00427a',
  },
};

/** Vlastní barvy do palety. V noci jen jemně, ať mapa neoslní; na slunci vůbec, tam jde o čitelnost. */
export function withColors(p: Palette, theme: ThemeName, colors: MapLook['colors']): Palette {
  if (theme === 'sun' || !Object.keys(colors).length) return p;
  const night = theme === 'night', out = { ...p };
  const put = (key: MapColor, fields: (keyof Palette)[], dim: number) => { const c = colors[key]; if (isHex(c)) for (const f of fields) out[f] = night ? mix(p[f], c, dim) : c; };
  put('ground', ['ground', 'base'], 0.05); put('forest', ['forest'], 0.12); put('grass', ['grass', 'wetland'], 0.08); put('water', ['water', 'sea'], 0.18);
  put('building', ['building'], 0.2); put('road', ['road', 'pathRoad'], 0.2); put('main', ['motorway', 'trunk', 'primary', 'secondary'], 0.35);
  put('path', ['path', 'track'], 0.5); put('cycle', ['cycle'], 0.5);
  if (night) return out;
  if (isHex(colors.forest)) out.park = mix(colors.forest, out.ground, 0.25);
  if (isHex(colors.water)) out.stream = mix(colors.water, '#0b3a55', 0.3);
  if (isHex(colors.water)) out.waterText = readable(colors.water, p.halo, 4.5);
  if (isHex(colors.building)) out.buildingEdge = mix(colors.building, '#000000', 0.2);
  if (isHex(colors.main)) { out.trunk = mix(colors.main, '#ffffff', 0.15); out.primary = mix(colors.main, '#ffffff', 0.35); out.secondary = mix(colors.main, '#ffffff', 0.6); }
  if (isHex(colors.ground)) out.urban = mix(colors.ground, '#8a8178', 0.1);
  if (isHex(colors.text)) { out.text = readable(colors.text, p.halo, 4.5); out.textSoft = readable(mix(colors.text, '#ffffff', 0.25), p.halo, 4.5); }
  return out;
}
