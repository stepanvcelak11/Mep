/**
 * Síť podrobných dílů Česka: npx tsx tools/grid.ts → JSON [{ id, col, bbox }].
 * Díly se kousek překrývají, aby na sebe trasy navazovaly.
 */
import { writeFileSync } from 'node:fs';
import type { Position } from 'geojson';
import { type BBox, inBBox } from '../src/core/geo';
import { countries } from './ground';

export const CZ: BBox = [12.05, 48.5, 18.9, 51.1];
const DX = 0.5, DY = 0.325, OX = 0.012, OY = 0.008;

export function inside([x, y]: Position, ring: Position[]) {
  let r = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [a, b] = ring[i], [c, d] = ring[j];
    if (b > y !== d > y && x < ((c - a) * (y - b)) / (d - b) + a) r = !r;
  }
  return r;
}
export const czech = () => countries('10m', CZ).find((c) => c.properties.id === '203')!.geometry.coordinates;

export function grid(): { id: string; col: number; bbox: BBox }[] {
  const ring = czech()[0][0], out = [];
  const r = (v: number) => Math.round(v * 1e4) / 1e4;
  for (let i = 0; CZ[0] + i * DX < CZ[2]; i++) for (let j = 0; CZ[1] + j * DY < CZ[3]; j++) {
    const x = CZ[0] + i * DX, y = CZ[1] + j * DY, core: BBox = [x, y, x + DX, y + DY];
    const N = 12, hit = Array.from({ length: (N + 1) ** 2 }, (_, k): Position => [x + ((k % (N + 1)) / N) * DX, y + (Math.floor(k / (N + 1)) / N) * DY]).some((p) => inside(p, ring)) || ring.some((p) => inBBox(core, p[0], p[1]));
    if (hit) out.push({ id: `cz-${String.fromCharCode(97 + i)}${j + 1}`, col: i, bbox: [r(x - OX), r(y - OY), r(x + DX + OX), r(y + DY + OY)] as BBox });
  }
  return out;
}

if (process.argv[1]?.endsWith('grid.ts')) {
  const g = grid();
  if (process.argv[2] === 'border') {
    // Hranice pro aplikaci: kde končí české díly, bere se detail odjinud.
    const line = czech()[0][0].filter((_, i) => i % 2 === 0).map(([x, y]) => [Math.round(x * 1000), Math.round(y * 1000)]);
    writeFileSync('src/map/cesko.json', JSON.stringify(line.flat()));
    console.log(`src/map/cesko.json: ${line.length} bodů`);
  } else console.log(JSON.stringify(g));
}
