import { computed, effect, signal } from '@preact/signals';
import { isHex } from '../core/color';
import type { BBox, LonLat } from '../core/geo';
import type { Plan } from '../core/plan';
import type { Mode } from '../core/routing/graph';
import { DEFAULT_OPTIONS, type Goal, type RouteOptions } from '../core/routing/profiles';
import type { Maneuver } from '../core/routing/maneuvers';
import type { SearchHit } from '../core/search';
import { sunTimes } from '../core/tracker';
import { type LayerOverrides, layersFor } from '../map/layers';
import { type MapLook, PLAIN_MAP, type ThemeName } from '../map/theme';
import type { Level } from '../core/effort';
import type { PackInfo } from '../worker/engine';

export const MODE_COLOR: Record<Mode, string> = { car: '#1f5fbf', foot: '#c9302c', run: '#b85a00', bike: '#1e7a4a' };
export interface Look { accent: string; corners: 'round' | 'soft' | 'sharp'; tint: boolean; big: boolean; /** cesty pro zvolený režim kreslit hlavní barvou */ ways: boolean }
export interface Puck { shape: 'dot' | 'arrow' | 'drop' | 'ring' | 'car' | 'diamond' | 'star' | 'heart' | 'emoji' | 'photo'; color: string; edge: string; size: number; pulse: boolean; emoji: string; photo: string }
export interface Settings {
  mode: Mode; theme: 'auto' | ThemeName; overrides: LayerOverrides; options: RouteOptions;
  /** Načítat nestažené části mapy z internetu. */
  webMap: boolean;
  voice: boolean; vibrate: boolean; autoDim: boolean; withTransit: boolean; loopKm: number;
  /** Okruh: podle čeho ho hledat, kolik minut, jak těžký a jaký terén. */
  loopBy: 'length' | 'time' | 'effort'; loopMin: number; loopLevel: Level; loopGoal: Goal;
  mapLook: MapLook;
  look: Look; puck: Puck; precise: boolean; weather: boolean; goals: Partial<Record<Mode | 'all', number>>;
}
export const DEFAULTS: Settings = { mode: 'foot', theme: 'auto', overrides: {}, options: DEFAULT_OPTIONS, webMap: true, voice: true, vibrate: true, autoDim: false, withTransit: true, loopKm: 5, loopBy: 'length', loopMin: 60, loopLevel: 1, loopGoal: 'best', mapLook: PLAIN_MAP,
  look: { accent: 'mode', corners: 'round', tint: false, big: false, ways: true }, puck: { shape: 'dot', color: '#1a73d9', edge: '#ffffff', size: 1, pulse: false, emoji: '🙂', photo: '' }, precise: true, weather: true, goals: {} };
function load(): Settings {
  try { const s = JSON.parse(localStorage.getItem('mep') ?? '{}') as Partial<Settings>; return { ...DEFAULTS, ...s, options: { ...DEFAULT_OPTIONS, ...s.options }, look: { ...DEFAULTS.look, ...s.look }, puck: { ...DEFAULTS.puck, ...s.puck }, mapLook: { ...PLAIN_MAP, ...s.mapLook } }; } catch { return DEFAULTS; }
}
export const settings = signal<Settings>(load());
effect(() => { localStorage.setItem('mep', JSON.stringify(settings.value)); });
export const set = (p: Partial<Settings>) => { settings.value = { ...settings.value, ...p }; };
export const setOption = (p: Partial<RouteOptions>) => set({ options: { ...settings.value.options, ...p } });
export const setLook = (p: Partial<Look>) => set({ look: { ...settings.value.look, ...p } });
export const setMapLook = (p: Partial<MapLook>) => set({ mapLook: { ...settings.value.mapLook, ...p } });
export const setPuck = (p: Partial<Puck>) => set({ puck: { ...settings.value.puck, ...p } });
export const mode = computed(() => settings.value.mode);
export const layers = computed(() => layersFor(mode.value, settings.value.overrides));

/** Hlavní barva: podle způsobu pohybu, nebo ta, kterou si uživatel vybral. */
export const accent = computed(() => (isHex(settings.value.look.accent) ? settings.value.look.accent : MODE_COLOR[mode.value]));
export const puckColor = computed(() => (isHex(settings.value.puck.color) ? settings.value.puck.color : accent.value));

export interface Fix { lon: number; lat: number; acc: number; speed: number | null; heading: number | null; ele: number | null; time: number; how?: 'move' | 'average' | 'steps'; n?: number }
export const gps = signal<Fix | null>(null);
export const gpsError = signal<string | null>(null);

export const clock = signal(Date.now());
setInterval(() => { clock.value = Date.now(); }, 30000);
/** „Auto“ = den a noc podle skutečného východu slunce v místě uživatele. */
export const theme = computed<ThemeName>(() => {
  const t = settings.value.theme;
  if (t !== 'auto') return t;
  const at = gps.value ?? { lon: 15.5, lat: 49.8 }, s = sunTimes(clock.value, Math.round(at.lon), Math.round(at.lat));
  return !s || (clock.value > s.rise && clock.value < s.set) ? 'day' : 'night';
});

export type Panel = 'none' | 'search' | 'point' | 'plan' | 'draw' | 'loop' | 'menu' | 'library' | 'maps' | 'settings' | 'layers' | 'look' | 'maplook' | 'item' | 'stats';
export const panel = signal<Panel>('none');
export const toast = signal<string | null>(null);
let toastTimer = 0;
export function say(t: string) { toast.value = t; clearTimeout(toastTimer); toastTimer = window.setTimeout(() => { toast.value = null; }, 4500); }

export interface Place { lon: number; lat: number; label: string; me?: boolean }
export const picked = signal<(Place & { ele?: number | null; savedId?: string }) | null>(null);
/** Co se stane po výběru místa v hledání: index bodu trasy, nebo -1 = jen ukázat. */
export const searchFor = signal<number>(-1);
export const recent = signal<SearchHit[]>(JSON.parse(localStorage.getItem('mep-recent') ?? '[]'));

export const stops = signal<(Place | null)[]>([null, null]);
export const departAt = signal<number | null>(null);
export const plans = signal<Plan[]>([]);
export const planIndex = signal(0);
export const planBusy = signal(false);
export const planError = signal<string | null>(null);
export const transitState = signal<'none' | 'expired' | 'ok'>('none');
export const plan = computed<Plan | null>(() => plans.value[planIndex.value] ?? null);

export interface NavState {
  plan: Plan; along: number; off: number; offRoute: boolean; next: Maneuver | null; after: Maneuver | null; toNext: number;
  left: number; eta: number; limit: number; rerouting: boolean; arrived: boolean; name: string;
  /** Azimut k nejbližšímu bodu trasy, když se nepřepočítává. */
  toward: number | null;
}
export const nav = signal<NavState | null>(null);
export const dim = signal(false);
export const follow = signal<'free' | 'center' | 'heading'>('free');

/** `cut` = první bod po pauze, spojnice k předchozímu se nepočítá. */
export interface RecPoint { c: [number, number, number | null]; t: number; cut?: boolean }
export interface Recording { id: string; started: number; points: RecPoint[]; length: number; up: number; paused: boolean; moving: number }
export const rec = signal<Recording | null>(null);

export interface Item { id: string; kind: 'track' | 'route' | 'overlay'; name: string; created: number; visible: boolean; color: string; mode: Mode; coords: [number, number, number | null][][]; times?: number[]; /** záznam před doplněním výpadků */ orig?: Pick<Item, 'coords' | 'times' | 'length' | 'up'>; plannedAt?: number; via?: Place[]; length: number; up: number; duration?: number; geojson?: GeoJSON.FeatureCollection }
export interface SavedPoint { id: string; name: string; lon: number; lat: number; role?: 'home' | 'work' }
export const items = signal<Item[]>([]);
/** Položka otevřená v detailu. */
export const itemId = signal<string | null>(null);
export const libTab = signal<'route' | 'track' | 'other'>('route');
export const points = signal<SavedPoint[]>([]);

export interface CatalogEntry { id: string; name: string; group: string; url: string; size: number; created: string; bbox: BBox; kind: 'map' | 'transit'; detail?: string; valid?: [string, string]; /** kde v souboru leží dlaždice: začátek a délka */ tiles?: [number, number] }
export const packs = signal<PackInfo[]>([]);
export const packsLoaded = signal(false);
export const catalog = signal<CatalogEntry[]>([]);
export const job = signal<{ id: string; name: string; label: string; fraction: number | null } | null>(null);
export const online = signal(navigator.onLine);
addEventListener('online', () => { online.value = true; });
addEventListener('offline', () => { online.value = false; });

/** Střed mapy – pro řazení výsledků hledání a návrh stahované oblasti. */
export const view = signal<{ center: LonLat; zoom: number; bearing: number }>({ center: [15.3, 49.8], zoom: 6, bearing: 0 });
export const nearHere = (): LonLat => (view.value.zoom > 9 || !gps.value ? view.value.center : [gps.value.lon, gps.value.lat]);
