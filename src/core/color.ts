/** Barvy vzhledu: ať si uživatel vybere cokoli, text musí zůstat čitelný. */
type Rgb = [number, number, number];
export const isHex = (c: unknown): c is string => typeof c === 'string' && /^#[0-9a-f]{6}$/i.test(c);
const rgb = (h: string): Rgb => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16)) as Rgb;
const hex = (c: number[]) => `#${c.map((v) => Math.round(Math.max(0, Math.min(255, v))).toString(16).padStart(2, '0')).join('')}`;
export function luminance(h: string): number {
  const [r, g, b] = rgb(h).map((v) => { const s = v / 255; return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4; });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}
export const contrast = (a: string, b: string) => { const [x, y] = [luminance(a), luminance(b)]; return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05); };
export const mix = (a: string, b: string, t: number) => { const x = rgb(a), y = rgb(b); return hex(x.map((v, i) => v + (y[i] - v) * t)); };
/** Černý, nebo bílý text na barvě; bílá má při dostatečném kontrastu přednost. */
export const onColor = (bg: string) => (contrast(bg, '#ffffff') >= 4.5 ? '#ffffff' : contrast(bg, '#101614') >= 4.5 ? '#101614' : '#000000');
/** Posune barvu k černé nebo bílé jen tak daleko, aby byla na pozadí vidět. */
export function readable(c: string, bg: string, min: number): string {
  const to = luminance(bg) > 0.18 ? '#000000' : '#ffffff';
  for (let t = 0; t < 1; t += 0.05) { const m = mix(c, to, t); if (contrast(m, bg) >= min) return m; }
  return to;
}
