import type { Mode } from '../core/routing/graph';

/** Přepínatelné vrstvy. Výchozí stav určuje režim, uživatel ho může přebít. */
export const LAYER_DEFS = {
  paths: { label: 'Cesty a pěšiny', modes: ['foot', 'run', 'bike'] },
  trails: { label: 'Turistické značky', modes: ['foot', 'run'] },
  contours: { label: 'Vrstevnice', modes: ['foot', 'run', 'bike'] },
  water: { label: 'Pítka a prameny', modes: ['foot', 'run', 'bike'] },
  rest: { label: 'Lavičky', modes: ['foot'] },
  shelter: { label: 'Přístřešky', modes: ['foot', 'run', 'bike'] },
  toilets: { label: 'WC', modes: ['foot', 'run'] },
  views: { label: 'Vrcholy a vyhlídky', modes: ['foot', 'run', 'bike'] },
  transit: { label: 'Zastávky MHD', modes: ['foot'] },
  limits: { label: 'Rychlostní limity', modes: ['car'] },
  fuel: { label: 'Čerpací a nabíjecí stanice', modes: ['car'] },
  parking: { label: 'Parkoviště', modes: ['car'] },
  buildings: { label: 'Domy', modes: ['foot', 'run', 'bike', 'car'] },
  numbers: { label: 'Čísla popisná', modes: ['foot', 'run', 'bike', 'car'] },
  health: { label: 'Nemocnice a lékárny', modes: [] },
} as const satisfies Record<string, { label: string; modes: readonly Mode[] }>;

export type LayerKey = keyof typeof LAYER_DEFS;
export type LayerState = Record<LayerKey, boolean>;
export type LayerOverrides = Partial<Record<Mode, Partial<LayerState>>>;

export const POI_GROUP: Partial<Record<LayerKey, string[]>> = {
  water: ['water', 'spring'], rest: ['bench'], shelter: ['shelter'], toilets: ['toilets'], views: ['peak', 'viewpoint', 'castle'],
  transit: ['stop', 'station'], fuel: ['fuel', 'charging'], parking: ['parking'], health: ['hospital', 'pharmacy'],
};

export function layersFor(mode: Mode, overrides: LayerOverrides): LayerState {
  const o = overrides[mode] ?? {};
  return Object.fromEntries((Object.keys(LAYER_DEFS) as LayerKey[]).map((k) => [k, o[k] ?? (LAYER_DEFS[k].modes as readonly Mode[]).includes(mode)])) as LayerState;
}
