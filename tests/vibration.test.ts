import { expect, it } from 'vitest';
import { both, LESSONS, pattern, type Signal } from '../src/core/vibration';

it('každý vzor k naučení je jiný a končí vibrací', () => {
  const all = LESSONS.map((l) => pattern(l.s, l.exit));
  expect(new Set(all.map(String)).size).toBe(all.length);
  for (const p of all) { expect(p.length % 2).toBe(1); expect(p.every((v) => v >= 100)).toBe(true); }
});
it('strany se nepletou', () => {
  for (const k of ['', 'slight-', 'sharp-']) { expect(pattern(`${k}left` as Signal)).toHaveLength(1); expect(pattern(`${k}right` as Signal)).toHaveLength(3); }
});
it('objezd odťuká číslo výjezdu', () => { expect([1, 3].map((n) => pattern('roundabout', n).slice(2).filter((_, i) => i % 2 === 0).length)).toEqual([1, 3]); });
it('dvě odbočky za sebou dělí zřetelná pauza', () => { const p = both(pattern('left'), pattern('right')); expect(p[1]).toBeGreaterThan(600); expect(p).toHaveLength(5); });
