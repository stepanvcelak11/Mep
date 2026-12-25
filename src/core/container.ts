import { gunzipSync, gzipSync } from 'fflate';
import type { BBox } from './geo';

/**
 * Balíček `.mep`: jeden soubor na oblast, který se dá stáhnout, uložit i poslat dál.
 *   "MEP1" | u32 délka hlavičky | JSON hlavička | sekce za sebou
 * Sekce `tiles` (PMTiles) zůstává nekomprimovaná jako celek, aby se z ní dalo číst po kouscích.
 */
/** `full` = vše; `roads` = silnice jednoho státu; `main` = jen hlavní tahy (celá Evropa). */
export type Detail = 'full' | 'roads' | 'main';

export interface PackHeader {
  v: 1;
  id: string;
  name: string;
  kind: 'map' | 'transit';
  detail?: Detail;
  bbox: BBox;
  created: string;
  maxZoom?: number;
  /** Kreslí i domy a čísla popisná (starší balíčky ne). */
  houses?: boolean;
  /** MHD: první a poslední den platnosti (YYYY-MM-DD). */
  valid?: [string, string];
  sections: Record<string, { off: number; len: number; gz: boolean }>;
}

const MAGIC = 0x3150454d; // "MEP1" little-endian

export function writePack(
  meta: Omit<PackHeader, 'v' | 'sections'>,
  sections: { name: string; data: Uint8Array; gz: boolean }[],
): Uint8Array<ArrayBuffer> {
  const table: PackHeader['sections'] = {};
  const bodies = sections.map((s) => (s.gz ? gzipSync(s.data, { level: 9, mtime: 0 }) : s.data));
  let off = 0;
  sections.forEach((s, i) => { table[s.name] = { off, len: bodies[i].length, gz: s.gz }; off += bodies[i].length; });
  const head = new TextEncoder().encode(JSON.stringify({ v: 1, ...meta, sections: table } satisfies PackHeader));
  const out = new Uint8Array(8 + head.length + off);
  const dv = new DataView(out.buffer);
  dv.setUint32(0, MAGIC, true);
  dv.setUint32(4, head.length, true);
  out.set(head, 8);
  let p = 8 + head.length;
  for (const b of bodies) { out.set(b, p); p += b.length; }
  return out;
}

export class Pack {
  private constructor(readonly blob: Blob, readonly header: PackHeader, private base: number) {}

  static async open(blob: Blob): Promise<Pack> {
    const dv = new DataView(await blob.slice(0, 8).arrayBuffer());
    if (dv.byteLength < 8 || dv.getUint32(0, true) !== MAGIC) throw new Error('Soubor není balíček .mep');
    const n = dv.getUint32(4, true);
    if (n > 1e6 || n + 8 > blob.size) throw new Error('Balíček je poškozený');
    const header = JSON.parse(await blob.slice(8, 8 + n).text()) as PackHeader;
    if (header.v !== 1) throw new Error('Balíček je pro novější verzi aplikace');
    const need = 8 + n + Object.values(header.sections).reduce((m, s) => Math.max(m, s.off + s.len), 0);
    if (blob.size < need) throw new Error('Balíček není stažený celý');
    return new Pack(blob, header, 8 + n);
  }

  has(name: string) { return name in this.header.sections; }

  /** Úsek sekce bez načtení celého souboru do paměti. */
  slice(name: string, off = 0, len?: number): Blob {
    const s = this.header.sections[name];
    if (!s) throw new Error(`V balíčku chybí sekce ${name}`);
    const start = this.base + s.off + off;
    return this.blob.slice(start, Math.min(start + (len ?? s.len), this.base + s.off + s.len));
  }

  async read(name: string): Promise<Uint8Array> {
    const raw = new Uint8Array(await this.slice(name).arrayBuffer());
    return this.header.sections[name].gz ? gunzipSync(raw) : raw;
  }
}
