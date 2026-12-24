import type { Tags } from './osm';

/** Třídy cest. Číslo se ukládá do grafu, název do dlaždic. */
export const ROAD = {
  motorway: 1, trunk: 2, primary: 3, secondary: 4, tertiary: 5, unclassified: 6, residential: 7, living_street: 8,
  service: 9, track: 10, cycleway: 11, footway: 12, path: 13, steps: 14, pedestrian: 15, bridleway: 16, ferry: 17,
} as const;
export type RoadName = keyof typeof ROAD;

export const enum Surface { Unknown = 0, Paved = 1, Gravel = 2, Ground = 3 }

/** Bitové pole hrany v routovacím grafu. */
export const F = {
  CLASS: 31, LINK: 1 << 5, SURF_SHIFT: 6, SURF: 3 << 6,
  CAR_F: 1 << 8, CAR_B: 1 << 9, FOOT: 1 << 10, BIKE_F: 1 << 11, BIKE_B: 1 << 12,
  LIT: 1 << 13, ROUNDABOUT: 1 << 14, DEST: 1 << 15, TOLL: 1 << 16, BIKE_NET: 1 << 17, HIKE_NET: 1 << 18,
} as const;

export interface RoadInfo { cls: RoadName; flags: number; speed: number; name: string; ref: string; surface: Surface }

const YES = new Set(['yes', 'designated', 'permissive', 'official', 'destination', 'customers']);
const NO = new Set(['no', 'private', 'agricultural', 'forestry', 'agricultural;forestry', 'delivery', 'military', 'use_sidepath', 'dismount', 'permit']);
const PAVED = /^(paved|asphalt|concrete|paving_stones|sett|cobblestone|unhewn_cobblestone|metal|wood|chipseal|bricks?)/;
const GRAVEL = /^(gravel|fine_gravel|compacted|pebblestone|unpaved|rock)/;
const GROUND = /^(ground|dirt|earth|grass|mud|sand|woodchips|grass_paver)/;

export function surfaceOf(t: Tags, cls: RoadName): Surface {
  const s = t.surface;
  if (s) { if (PAVED.test(s)) return Surface.Paved; if (GRAVEL.test(s)) return Surface.Gravel; if (GROUND.test(s)) return Surface.Ground; }
  if (t.tracktype === 'grade1') return Surface.Paved;
  if (t.tracktype === 'grade2') return Surface.Gravel;
  if (t.tracktype) return Surface.Ground;
  const c = ROAD[cls];
  if (c <= ROAD.living_street || cls === 'cycleway' || cls === 'pedestrian') return Surface.Paved;
  return Surface.Unknown;
}

export function parseSpeed(v: string | undefined): number {
  if (!v) return 0;
  const m = /^(\d+)\s*(mph)?/.exec(v);
  if (m) return Math.min(250, Math.round(+m[1] * (m[2] ? 1.609 : 1)));
  if (/urban|living/.test(v)) return /living/.test(v) ? 20 : 50;
  if (/rural/.test(v)) return 90;
  if (/motorway/.test(v)) return 130;
  return 0;
}

/** Rozhodne, kdo smí po cestě jet nebo jít. `null` = do grafu nepatří. */
export function classifyRoad(t: Tags): RoadInfo | null {
  let h = t.highway;
  if (!h && t.route === 'ferry') h = 'ferry';
  if (!h || t.area === 'yes') return null;
  const link = h.endsWith('_link');
  if (link) h = h.slice(0, -5);
  if (h === 'road') h = 'unclassified';
  if (h === 'busway') h = 'service';
  if (!(h in ROAD)) return null;
  const cls = h as RoadName;
  const c = ROAD[cls];

  const blocked = NO.has(t.access ?? '');
  /** Nejkonkrétnější značka vyhrává nad obecným `access`. */
  const allow = (def: boolean, ...keys: string[]) => {
    for (const k of keys) { const v = t[k]; if (v === undefined) continue; if (YES.has(v)) return true; if (NO.has(v)) return false; }
    return blocked ? false : def;
  };

  const car = allow((c <= ROAD.service || cls === 'ferry') && t.highway !== 'busway', 'motorcar', 'motor_vehicle', 'vehicle');
  const motorroad = t.motorroad === 'yes' || cls === 'motorway';
  const foot = allow(!motorroad && !(cls === 'trunk' && t.oneway === 'yes'), 'foot');
  const bike = allow(!motorroad && !['footway', 'steps', 'pedestrian', 'bridleway'].includes(cls), 'bicycle', 'vehicle');

  const round = t.junction === 'roundabout' || t.junction === 'circular';
  const rev = t.oneway === '-1' || t.oneway === 'reverse';
  const one = rev || t.oneway === 'yes' || t.oneway === '1' || t.oneway === 'true' || (t.oneway !== 'no' && (round || cls === 'motorway'));
  const bikeContra = t['oneway:bicycle'] === 'no' || /^opposite/.test(t.cycleway ?? '');

  let flags: number = c;
  if (link) flags |= F.LINK;
  const surface = surfaceOf(t, cls);
  flags |= surface << F.SURF_SHIFT;
  if (car) flags |= one ? (rev ? F.CAR_B : F.CAR_F) : F.CAR_F | F.CAR_B;
  if (foot) flags |= F.FOOT;
  if (bike) flags |= one && !bikeContra && c <= ROAD.cycleway ? (rev ? F.BIKE_B : F.BIKE_F) : F.BIKE_F | F.BIKE_B;
  if (t.lit === 'yes' || t.lit === '24/7' || t.lit === 'automatic') flags |= F.LIT;
  if (round) flags |= F.ROUNDABOUT;
  if ([t.access, t.vehicle, t.motor_vehicle, t.motorcar].some((v) => v === 'destination' || v === 'customers')) flags |= F.DEST;
  if (t.toll === 'yes') flags |= F.TOLL;
  if (t.bicycle === 'designated' || cls === 'cycleway') flags |= F.BIKE_NET;

  const speed = parseSpeed(t.maxspeed) || (cls === 'living_street' ? 20 : 0);
  return { cls, flags, speed, name: t.name ?? '', ref: t.ref ?? '', surface };
}

/** Název sídla česky, jinak místně; u nelatinkových písem anglicky, aby se dal přečíst. */
export function displayName(t: Tags): string {
  return t['name:cs'] || (t.name && /[\u0370-\u1fff]/.test(t.name) ? t['name:en'] || t.int_name || t.name : t.name) || '';
}

export type LandKind = 'forest' | 'grass' | 'park' | 'urban' | 'industry' | 'farm' | 'rock' | 'wetland';

export function classifyLand(t: Tags): LandKind | 'water' | null {
  if (t.natural === 'water' || t.waterway === 'riverbank' || t.landuse === 'reservoir' || t.landuse === 'basin') return 'water';
  if (t.landuse === 'forest' || t.natural === 'wood') return 'forest';
  if (t.leisure === 'park' || t.leisure === 'garden' && t.access !== 'private') return 'park';
  if (['meadow', 'grass', 'orchard', 'vineyard', 'cemetery', 'recreation_ground', 'village_green'].includes(t.landuse ?? '')) return 'grass';
  if (['grassland', 'scrub', 'heath'].includes(t.natural ?? '') || t.leisure === 'pitch' || t.leisure === 'golf_course') return 'grass';
  if (t.landuse === 'residential') return 'urban';
  if (['industrial', 'commercial', 'retail', 'quarry', 'railway', 'garages'].includes(t.landuse ?? '')) return 'industry';
  if (t.natural === 'bare_rock' || t.natural === 'scree' || t.natural === 'glacier') return 'rock';
  if (t.natural === 'wetland') return 'wetland';
  return null;
}

export type PoiKind = 'water' | 'bench' | 'shelter' | 'toilets' | 'viewpoint' | 'peak' | 'spring' | 'fuel' | 'charging' | 'parking' | 'stop' | 'station' | 'hospital' | 'pharmacy' | 'castle';

export function classifyPoi(t: Tags): PoiKind | null {
  switch (t.amenity) {
    case 'drinking_water': return 'water';
    case 'bench': return 'bench';
    case 'shelter': return t.shelter_type === 'public_transport' ? null : 'shelter';
    case 'toilets': return t.access === 'private' ? null : 'toilets';
    case 'fuel': return 'fuel';
    case 'charging_station': return 'charging';
    case 'parking': return t.access === 'private' || t.access === 'no' ? null : 'parking';
    case 'hospital': return 'hospital';
    case 'pharmacy': return 'pharmacy';
  }
  if (t.natural === 'peak') return 'peak';
  if (t.natural === 'spring') return 'spring';
  if (t.tourism === 'viewpoint') return 'viewpoint';
  if (t.tourism === 'wilderness_hut' || t.tourism === 'alpine_hut') return 'shelter';
  if (t.historic === 'castle' || t.historic === 'ruins') return 'castle';
  if (t.railway === 'station' || t.railway === 'halt') return 'station';
  if (t.highway === 'bus_stop' || t.railway === 'tram_stop') return 'stop';
  return null;
}

/** Místa jen pro hledání; do mapy by se jich vešlo moc. */
export function classifyPlace(t: Tags): PoiKind | 'food' | 'shop' | 'atm' | 'bikeshop' | null {
  const p = classifyPoi(t);
  if (p) return p;
  if (/^(restaurant|cafe|pub|fast_food|bar|biergarten|ice_cream)$/.test(t.amenity ?? '')) return 'food';
  if (t.amenity === 'atm') return 'atm';
  if (/^(supermarket|convenience|bakery)$/.test(t.shop ?? '')) return 'shop';
  return t.shop === 'bicycle' || t.amenity === 'bicycle_repair_station' ? 'bikeshop' : null;
}

/** Barva české turistické značky z relace (KČT nebo osmc:symbol). */
export function trailColor(t: Tags): 'red' | 'blue' | 'green' | 'yellow' | null {
  for (const c of ['red', 'blue', 'green', 'yellow'] as const) if (t[`kct_${c}`] || t.colour === c) return c;
  const m = /^(red|blue|green|yellow)\b/.exec(t['osmc:symbol'] ?? '') ?? /:(red|blue|green|yellow)_/.exec(t['osmc:symbol'] ?? '');
  return (m?.[1] as 'red') ?? null;
}
