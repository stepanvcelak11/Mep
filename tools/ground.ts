import { readFileSync } from 'node:fs';
import type { Feature, FeatureCollection, MultiPolygon, Polygon, Position } from 'geojson';
import { feature } from 'topojson-client';
import type { GeometryCollection, Topology } from 'topojson-specification';
import { type BBox, bboxIntersects, boundsOf } from '../src/core/geo';

/** Státy z Natural Earth, jen polygony zasahující do výřezu. */
export function countries(scale: '10m' | '50m', bbox: BBox): Feature<MultiPolygon, { id: string }>[] {
  const t = JSON.parse(readFileSync(new URL(`../node_modules/world-atlas/countries-${scale}.json`, import.meta.url), 'utf8')) as Topology<{ countries: GeometryCollection }>;
  const fc = feature(t, t.objects.countries) as FeatureCollection<Polygon | MultiPolygon>;
  return fc.features.flatMap((f) => {
    const polys: Position[][][] = f.geometry.type === 'Polygon' ? [f.geometry.coordinates] : f.geometry.coordinates;
    const coordinates = polys.filter((p) => bboxIntersects(boundsOf(p[0]), bbox));
    return coordinates.length ? [{ type: 'Feature' as const, properties: { id: String(f.id) }, geometry: { type: 'MultiPolygon' as const, coordinates } }] : [];
  });
}

export function groundFeatures(bbox: BBox): Feature[] {
  return countries('10m', bbox).flatMap((f) => f.geometry.coordinates.map((coordinates) => ({ type: 'Feature' as const, geometry: { type: 'Polygon' as const, coordinates }, properties: { _z: 5, b: 1 } })));
}
