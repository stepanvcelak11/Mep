export type ThemeName = 'day' | 'night' | 'sun';

export interface Palette {
  sea: string; base: string; ground: string; forest: string; grass: string; park: string; urban: string; industry: string; rock: string; wetland: string;
  building: string; buildingEdge: string;
  water: string; stream: string; contour: string; contourText: string; border: string;
  casing: string; road: string; motorway: string; trunk: string; primary: string; secondary: string; pathRoad: string;
  track: string; path: string; cycle: string; rail: string;
  text: string; textSoft: string; halo: string; waterText: string;
}

export const PALETTE: Record<ThemeName, Palette> = {
  day: {
    sea: '#b5d3e2', base: '#eceee8', ground: '#f3f4ee', forest: '#cfe0c6', grass: '#e4ecd6', park: '#d3e8c8', urban: '#e9e7e3', industry: '#e3e1e4', rock: '#deddd8', wetland: '#d6e6df', building: '#d3cdc4', buildingEdge: '#aba398',
    water: '#a5cbdf', stream: '#7fb2cd', contour: '#b98f62', contourText: '#8a6235', border: '#9aa09a',
    casing: '#b9bdb8', road: '#ffffff', motorway: '#e88b45', trunk: '#eda55c', primary: '#f3c56d', secondary: '#f8e39b', pathRoad: '#ffffff',
    track: '#8c6239', path: '#a3482a', cycle: '#2f7d5b', rail: '#8d9299',
    text: '#1c2622', textSoft: '#55605a', halo: '#fbfbf8', waterText: '#2c6684',
  },
  night: {
    sea: '#0a1218', base: '#12171a', ground: '#14191b', forest: '#17231c', grass: '#182019', park: '#19281e', urban: '#1b1f22', industry: '#1d2024', rock: '#202325', wetland: '#16221f', building: '#2a3034', buildingEdge: '#434c52',
    water: '#0f2836', stream: '#1c4358', contour: '#4b3d2c', contourText: '#8d7250', border: '#4a5350',
    casing: '#0b0e10', road: '#3b4348', motorway: '#a8602a', trunk: '#94602f', primary: '#80652f', secondary: '#655c37', pathRoad: '#343b40',
    track: '#9a7650', path: '#c07a58', cycle: '#4c9f7b', rail: '#4d555c',
    text: '#dfe5e1', textSoft: '#98a39d', halo: '#0d1113', waterText: '#6fa3bf',
  },
  // Přímé slunce: bílá, černá a pár sytých barev. Žádné pastely, které na displeji zmizí.
  sun: {
    sea: '#8ec9f0', base: '#ffffff', ground: '#ffffff', forest: '#c3e6b0', grass: '#ffffff', park: '#d8f0cb', urban: '#f0f0f0', industry: '#f0f0f0', rock: '#ffffff', wetland: '#ffffff', building: '#c9c9c9', buildingEdge: '#555555',
    water: '#6fb8ea', stream: '#0a6db5', contour: '#c58a4a', contourText: '#6b3d00', border: '#000000',
    casing: '#000000', road: '#ffffff', motorway: '#ff7a00', trunk: '#ff9a2e', primary: '#ffc400', secondary: '#ffe867', pathRoad: '#ffffff',
    track: '#5c2e00', path: '#b00000', cycle: '#00663a', rail: '#444444',
    text: '#000000', textSoft: '#000000', halo: '#ffffff', waterText: '#00427a',
  },
};
