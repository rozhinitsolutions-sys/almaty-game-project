import { describe, expect, it } from 'vitest';
import { buildTowers } from '../src/world/towers';

describe('башни у Аль-Фараби и Достык', () => {
  const parts = buildTowers(() => 0), of = (n: string) => parts.filter((p) => p.name === n);
  const top = (n: string) => Math.max(...of(n).flatMap((p) => p.model.pos.filter((_, i) => i % 3 === 1)));

  it('высоты как в данных OpenStreetMap: Есентай около 161 м, остальные ниже', () => {
    expect(top('Есентай')).toBeGreaterThan(155); expect(top('Есентай')).toBeLessThan(180);
    expect(top('башни у Аль-Фараби')).toBeGreaterThan(65); expect(top('башни у Аль-Фараби')).toBeLessThan(100);
  });
  it('каждую башню можно задеть: у всех есть тела, числа конечные', () => {
    for (const { name, model } of parts) { expect(model.solids.length, name).toBeGreaterThan(0); expect(model.pos.every(Number.isFinite), name).toBe(true); for (const s of model.solids) expect(Math.min(s.hx, s.hy, s.hz), name).toBeGreaterThan(0); }
  });
  it('указатели стоят над дорогой, под ними проходит автобус', () => {
    expect(of('указатель')).toHaveLength(6);
    for (const { model } of of('указатель')) { expect(model.signs).toHaveLength(2); for (const s of model.signs) expect(s.y - s.h / 2).toBeGreaterThan(5); }
  });
});
