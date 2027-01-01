import type { Turn } from './routing/maneuvers';

/** Co se dá poznat hmatem. Rozhoduje počet a délka, ne síla: tu webová aplikace řídit nemůže. */
export type Signal = Turn | 'soon' | 'off' | 'weather';

const SHORT = 130, LONG = 550, GAP = 220;
const beats = (...ms: number[]) => ms.flatMap((v, i) => (i ? [GAP, v] : [v]));
const times = (n: number, ms: number) => beats(...Array<number>(n).fill(ms));
const LEFT = times(1, LONG), RIGHT = times(2, LONG);

/** Vzor pro navigator.vibrate: střídavě vibrace a pauza v milisekundách. */
export function pattern(s: Signal, exit = 1): number[] {
  switch (s) {
    case 'left': case 'slight-left': case 'sharp-left': return LEFT;
    case 'right': case 'slight-right': case 'sharp-right': case 'exit': return RIGHT;
    case 'uturn': return times(3, LONG);
    case 'straight': case 'depart': return times(2, SHORT);
    // Dlouhé úvodní zavrnění a pak tolik ťuknutí, kolikátý je výjezd.
    case 'roundabout': return [1100, 450, ...times(Math.max(1, Math.min(8, exit)), SHORT)];
    case 'board': case 'alight': return times(4, SHORT);
    case 'arrive': return beats(SHORT, SHORT, LONG);
    case 'off': return beats(LONG, SHORT, LONG, SHORT);
    case 'weather': return Array<number>(9).fill(60);
    case 'soon': return times(1, SHORT);
  }
}
/** Dva pokyny těsně za sebou: druhý až po zřetelné pauze. */
export const both = (a: number[], b: number[]) => [...a, 900, ...b];

/** K vyzkoušení v Nastavení, aby se daly vzory naučit předem. */
export const LESSONS: { s: Signal; exit?: number; name: string; how: string }[] = [
  { s: 'soon', name: 'Blíží se odbočka', how: '1 krátké' },
  { s: 'left', name: 'Vlevo', how: '1 dlouhé' },
  { s: 'right', name: 'Vpravo', how: '2 dlouhá' },
  { s: 'straight', name: 'Rovně', how: '2 krátká' },
  { s: 'uturn', name: 'Otočit se', how: '3 dlouhá' },
  { s: 'off', name: 'Mimo trasu', how: 'dlouhé, krátké, dlouhé, krátké' },
  { s: 'arrive', name: 'V cíli', how: '2 krátká a dlouhé' },
  { s: 'roundabout', exit: 2, name: 'Kruhový objezd, 2. výjezd', how: 'hodně dlouhé, pak počet výjezdu' },
  { s: 'alight', name: 'Nastoupit nebo vystoupit', how: '4 krátká' },
];
