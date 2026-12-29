import { describe, expect, it } from 'vitest';
import { BASE, hz, MUSIC, sample, type Ins } from '../src/audio/music';

describe('радио', () => {
  it('у каждой станции музыка меняется, но остаётся в своём такте и ладу', () => {
    for (const s of MUSIC) {
      const seen = new Set<string>();
      let notes = 0;
      for (let n = 0; n < 192; n++) {
        const bar = s.bar(n);
        notes += bar.length;
        seen.add(JSON.stringify(bar));
        for (const q of bar) { expect(q.t).toBeGreaterThanOrEqual(0); expect(q.t).toBeLessThan(s.beats + 0.2); expect(q.v).toBeGreaterThan(0); expect(q.v).toBeLessThanOrEqual(1); expect(hz(q.p) / hz(BASE[q.ins])).toBeLessThan(6); expect(hz(q.p) / hz(BASE[q.ins])).toBeGreaterThan(0.15); }
        // Один и тот же такт сочиняется одинаково.
        expect(JSON.stringify(s.bar(n))).toBe(JSON.stringify(bar));
      }
      console.log(s.name, 'разных тактов', seen.size, 'из 192, нот в такте', (notes / 192).toFixed(1));
      expect(seen.size).toBeGreaterThan(60);
    }
  });
  it('звуки инструментов звучат и затихают без щелчка', () => {
    for (const ins of Object.keys(BASE) as Ins[]) {
      const d = sample(ins);
      let top = 0, dc = 0;
      for (const v of d) { expect(Number.isFinite(v)).toBe(true); top = Math.max(top, Math.abs(v)); dc += v; }
      expect(top, ins).toBeCloseTo(1, 2); expect(Math.abs(d[d.length - 1]!), ins).toBeLessThan(0.01); expect(Math.abs(dc / d.length), ins).toBeLessThan(0.12);
    }
  });
});
