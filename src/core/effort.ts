import type { Mode } from './routing/graph';

export type Level = 1 | 2 | 3;
export const LEVEL_NAME: Record<Level, string> = { 1: 'Lehká', 2: 'Střední', 3: 'Těžká' };
/** Kolik kilometrů daným způsobem dá stejnou práci jako kilometr chůze po rovině. */
const EASE: Record<Exclude<Mode, 'car'>, number> = { foot: 1, run: 1, bike: 3.5 };
/** Výkonové kilometry: délka po rovině a za každých 100 m stoupání kilometr navíc. */
export const effort = (mode: Mode, meters: number, up: number) => (mode === 'car' ? 0 : meters / 1000 / EASE[mode] + up / 100);
/** Do 8 výkonových km lehká, do 18 střední, víc těžká. Autem obtížnost nedává smysl. */
export const levelOf = (mode: Mode, meters: number, up: number): Level | null => {
  if (mode === 'car') return null;
  const e = effort(mode, meters, up);
  return e < 8 ? 1 : e < 18 ? 2 : 3;
};
/** Na jakou námahu mířit, když si uživatel řekne o okruh dané obtížnosti. */
export const LEVEL_EFFORT: Record<Level, number> = { 1: 5, 2: 12, 3: 22 };
