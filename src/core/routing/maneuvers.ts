import { angleDiff, bearing, type LonLat } from '../geo';
import { F, ROAD } from '../tags';
import type { Graph, Mode } from './graph';
import { streetPhrase } from './streets';

export type Turn = 'depart' | 'straight' | 'slight-left' | 'slight-right' | 'left' | 'right' | 'sharp-left' | 'sharp-right' | 'uturn' | 'roundabout' | 'exit' | 'arrive' | 'board' | 'alight';

export interface Maneuver { turn: Turn; at: number; index: number; text: string; street: string; exit?: number; /** Výstup z MHD: kolikátá zastávka od nástupu to je. */ stops?: number }

export interface Step { d: number; /** index prvního bodu */ start: number; /** metr trasy */ at: number }

export const TEXT: Record<Turn, string> = {
  depart: 'Vyrazte', straight: 'Pokračujte rovně', 'slight-left': 'Držte se vlevo', 'slight-right': 'Držte se vpravo', left: 'Odbočte vlevo', right: 'Odbočte vpravo',
  'sharp-left': 'Odbočte ostře vlevo', 'sharp-right': 'Odbočte ostře vpravo', uturn: 'Otočte se', roundabout: 'Na kruhovém objezdu', exit: 'Sjeďte', arrive: 'Jste v cíli',
  board: 'Nastupte', alight: 'Vystupte',
};

/** Druhý pokyn hned za prvním: „Odbočte vpravo, pak hned vlevo“. */
export const THEN: Partial<Record<Turn, string>> = {
  'slight-left': 'mírně vlevo', 'slight-right': 'mírně vpravo', left: 'vlevo', right: 'vpravo', 'sharp-left': 'ostře vlevo', 'sharp-right': 'ostře vpravo', roundabout: 'na kruhový objezd', exit: 'sjeďte',
};

/** „R\tJméno“ → čitelný název; pro auto s číslem silnice. */
export function streetName(raw: string, mode: Mode): string {
  const [ref, name] = raw.includes('\t') ? raw.split('\t') : ['', raw];
  return mode === 'car' ? [name, ref].filter(Boolean).join(' · ') : name || ref;
}

function classify(a: number): Turn {
  const m = Math.abs(a), side = a < 0 ? 'left' : 'right';
  if (m < 25) return 'straight';
  if (m < 50) return `slight-${side}`;
  if (m < 125) return side;
  if (m < 170) return `sharp-${side}`;
  return 'uturn';
}

export function buildManeuvers(g: Graph, steps: Step[], coords: [number, number, number][], dist: number[], mode: Mode, points: LonLat[]): Maneuver[] {
  const out: Maneuver[] = [];
  if (!steps.length) return out;
  let current = '';
  const nm = (s: Step) => streetName(g.names[g.name[s.d >> 1]], mode);
  const add = (turn: Turn, s: Step, street: string, extra = '', exit?: number) => {
    const where = street && streetPhrase(g.names[g.name[s.d >> 1]], g.flags[s.d >> 1] & F.CLASS, turn === 'straight' || turn === 'depart');
    // Na náměstích a v zatáčkách ulice pokračuje: jméno už zaznělo.
    const text = !where || street === current ? TEXT[turn] + extra : `${TEXT[turn]}${extra} ${where}`;
    current = street;
    out.push({ turn, at: s.at, index: s.start, text, street, exit });
  };
  /** Azimut kousek před/za bodem – ignoruje drobné zuby v geometrii. */
  const look = (i: number, dir: 1 | -1) => {
    let j = i;
    while (j + dir >= 0 && j + dir < coords.length && Math.abs(dist[j] - dist[i]) < 15) j += dir;
    return dir > 0 ? bearing(coords[i][0], coords[i][1], coords[j][0], coords[j][1]) : bearing(coords[j][0], coords[j][1], coords[i][0], coords[i][1]);
  };

  add('depart', steps[0], nm(steps[0]));
  if (!out[0].street) out[0].text = `Vyrazte na ${compass(look(0, 1))}`;
  for (let i = 1; i < steps.length; i++) {
    const p = steps[i - 1], s = steps[i];
    const pf = g.flags[p.d >> 1], f = g.flags[s.d >> 1];
    if (f & F.ROUNDABOUT && mode !== 'foot' && mode !== 'run') {
      if (pf & F.ROUNDABOUT) continue;
      // Spočítat výjezdy, dokud trasa z kruháku nevyjede.
      let exit = 0, j = i;
      for (; j < steps.length && g.flags[steps[j].d >> 1] & F.ROUNDABOUT; j++) {
        const v = g.head(steps[j].d);
        for (let a = g.adjOff[v]; a < g.adjOff[v + 1]; a++) if (!(g.flags[g.adj[a] >> 1] & F.ROUNDABOUT) && g.allowed(g.adj[a], mode)) { exit++; break; }
      }
      if (j < steps.length) { const st = nm(steps[j]); add('roundabout', s, st, ` ${exit}. výjezd`, exit); i = j; }
      continue;
    }
    if ((f & F.CLASS) === ROAD.ferry && (pf & F.CLASS) !== ROAD.ferry) { out.push({ turn: 'board', at: s.at, index: s.start, text: `Najeďte na trajekt ${nm(s)}`.trim(), street: nm(s) || 'Trajekt' }); continue; }
    if (p.d >> 1 === s.d >> 1) { if (p.d !== s.d) add('uturn', s, ''); continue; }
    const v = g.tail(s.d);
    let options = 0, straighter = false;
    const a = angleDiff(look(s.start, -1), look(s.start, 1)), turn = classify(a);
    for (let k = g.adjOff[v]; k < g.adjOff[v + 1]; k++) {
      const o = g.adj[k];
      if (o >> 1 === p.d >> 1 || o === s.d || !g.allowed(o, mode)) continue;
      const cls = g.flags[o >> 1] & F.CLASS;
      if (mode === 'car' && cls === ROAD.service && (f & F.CLASS) < ROAD.service) continue;
      options++;
      const c = g.coords(o);
      if (Math.abs(angleDiff(look(s.start, -1), bearing(c[0][0], c[0][1], c[1][0], c[1][1]))) < 30) straighter = true;
    }
    if (!options) continue;
    if (mode === 'car' && f & F.LINK && !(pf & F.LINK) && (pf & F.CLASS) <= ROAD.trunk) { add('exit', s, nm(s)); continue; }
    const phrase = (x: Step) => streetPhrase(g.names[g.name[x.d >> 1]], g.flags[x.d >> 1] & F.CLASS, true);
    const same = nm(s) !== '' && (nm(p) === nm(s) || phrase(p) === phrase(s));
    if (turn === 'straight') { if (mode === 'car' && !same && nm(s) && nm(p) && straighter) add('straight', s, nm(s)); continue; }
    if (turn.startsWith('slight') && !straighter) continue;
    if (out.length && s.at - out[out.length - 1].at < 8 && out.length > 1) out.pop(); // dvojité kličky na křižovatce sloučit
    add(turn, s, nm(s));
  }
  const end = coords.length - 1;
  out.push({ turn: 'arrive', at: dist[end], index: end, text: TEXT.arrive, street: '' });
  void points;
  return out;
}

export function compass(b: number): string {
  return ['sever', 'severovýchod', 'východ', 'jihovýchod', 'jih', 'jihozápad', 'západ', 'severozápad'][Math.round(b / 45) % 8];
}
