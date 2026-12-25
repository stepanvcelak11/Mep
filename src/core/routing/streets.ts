import { ROAD } from '../tags';

/** Podstatná jména ženského rodu, kterými názvy začínají nebo končí: [na kterou, po které]. */
const FEM: Record<string, [string, string]> = {
  třída: ['třídu', 'třídě'], stezka: ['stezku', 'stezce'], cyklostezka: ['cyklostezku', 'cyklostezce'], naučná: ['naučnou', 'naučné'], cesta: ['cestu', 'cestě'],
  lávka: ['lávku', 'lávce'], alej: ['alej', 'aleji'], silnice: ['silnici', 'silnici'], dálnice: ['dálnici', 'dálnici'],
};
const NEUTER = /^(náměstí|nám\.|nábřeží|nábř\.)$/i, PASS = /^(trh|most|tunel|podchod|podjezd|okruh|bulvár)$/i;
const cap = (like: string, w: string) => like[0] === like[0].toUpperCase() ? w[0].toUpperCase() + w.slice(1) : w;

/** Přídavné jméno v názvu ulice: Pekařská → Pekařskou / Pekařské, Husova → Husovu / Husově. */
function adjective(w: string, po: boolean): string | null {
  if (/^\p{L}{3,}á$/u.test(w)) return w.slice(0, -1) + (po ? 'é' : 'ou');
  if (/^\p{L}{2,}ova$/u.test(w)) return w.slice(0, -1) + (po ? 'ě' : 'u');
  if (/^\p{Lu}\p{L}+[nčv]í$/u.test(w)) return w; // Údolní, Lesní, Skaličí
  return null;
}

function feminine(words: string[], po: boolean): string | null {
  const i = po ? 1 : 0, first = FEM[words[0].toLowerCase()], last = FEM[words[words.length - 1].toLowerCase()];
  if (first) {
    // „Naučná stezka Bobrava“ i „Cyklostezka Brno – Vídeň“: ohýbá se jen začátek.
    const second = words[1] && FEM[words[1].toLowerCase()];
    return [cap(words[0], first[i]), ...(second ? [second[i], ...words.slice(2)] : words.slice(1))].join(' ');
  }
  if (last) return [...words.slice(0, -1).map((w) => adjective(w, po) ?? w), last[i]].join(' ');
  return null;
}

/**
 * Název za pokynem česky: „na Pekařskou“, „po Husově“, „do ulice Cejl“, „na silnici 42“.
 * `raw` je název z grafu („číslo\tjméno“), `po` = jet po ní, jinak odbočit na ni.
 */
export function streetPhrase(raw: string, cls: number, po = false): string {
  const [refs, full] = raw.includes('\t') ? raw.split('\t') : ['', raw];
  const ref = refs.split(';')[0].trim(), name = full.split(',')[0].trim();
  // Dálnice a hlavní tahy mají na cedulích číslo, ne jméno.
  if (ref && (!name || cls <= ROAD.trunk)) return /^\d/.test(ref) ? `${po ? 'po' : 'na'} silnici ${ref}` : `${po ? 'po' : 'na'} ${ref}`;
  if (!name) return '';
  const w = name.split(/\s+/), prep = po ? 'po' : 'na';
  if (w.some((x) => NEUTER.test(x))) {
    if (!po || NEUTER.test(w[0])) return `${prep} ${name}`;
    return `po ${w.map((x, i) => (i === w.length - 1 ? x : /ovo$/.test(x) ? x.slice(0, -1) + 'ě' : /é$/.test(x) ? x + 'm' : x)).join(' ')}`;
  }
  const fem = feminine(w, po) ?? (w.length === 1 ? adjective(name, po) : null);
  if (fem) return `${prep} ${fem}`;
  if (PASS.test(w[w.length - 1]) || PASS.test(w[0])) return `${po ? 'přes' : 'na'} ${name}`;
  if (/^\d/.test(name)) return `${prep} silnici ${name}`;
  // Pěšiny a trasy nejsou ulice.
  if (cls >= ROAD.track && cls !== ROAD.pedestrian) return `${po ? 'po trase' : 'na trasu'} ${name}`;
  return `${po ? 'ulicí' : 'do ulice'} ${name}`;
}
