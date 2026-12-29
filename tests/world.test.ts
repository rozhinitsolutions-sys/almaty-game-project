import { describe, expect, it } from 'vitest';
import { Drivetrain } from '../src/sim/engine';
import { CONFIG } from '../src/config';
import { gripCurve } from '../src/sim/tires';
import { createTestground } from '../src/world/testground';

const m = createTestground();

describe('модель мира', () => {
  it('высота между вершинами лежит на треугольнике сетки', () => {
    const { vertices: v, cells: n } = m.terrain;
    const o = (50 * (n + 1) + 60) * 3;
    expect(m.heightAt(v[o]!, v[o + 2]!)).toBeCloseTo(v[o + 1]!, 4);
    const mid = m.heightAt(v[o]! + 1.6, v[o + 2]!);
    expect(mid).toBeCloseTo((v[o + 1]! + v[o + 4]!) / 2, 3);
  });
  it('кольцо замкнуто и целиком асфальтовое', () => {
    const s = m.roads[0]!.samples;
    const a = s[0]!;
    const b = s[s.length - 1]!;
    expect(Math.hypot(a.x - b.x, a.z - b.z)).toBeLessThan(2.5);
    for (const p of s) expect(m.surfaceAt(p.x, p.z)).toBe('asphalt');
  });
  it('на дорогах нет деревьев и ограждений', () => {
    for (const t of m.trees) expect(m.asphaltDistance(t.x, t.z)).toBeLessThan(-5);
    for (const b of m.barriers) if (b.z < 98) expect(m.asphaltDistance(b.x, b.z)).toBeLessThan(-1);
  });
  it('подъёмы на кольце плавные', () => {
    const s = m.roads[0]!.samples;
    for (let i = 5; i < s.length; i++) {
      const slope = (m.heightAt(s[i]!.x, s[i]!.z) - m.heightAt(s[i - 5]!.x, s[i - 5]!.z)) / 10;
      expect(Math.abs(slope)).toBeLessThan(0.2);
    }
  });
});

describe('шины и двигатель', () => {
  it('сцепление растёт до пика и спадает в скольжении', () => {
    const { frontStiffness: b, shape: c } = CONFIG.cars.oldSedan.tire;
    expect(gripCurve(0, b, c)).toBe(0);
    expect(gripCurve(0.23, b, c)).toBeGreaterThan(0.98);
    expect(gripCurve(1.2, b, c)).toBeLessThan(0.93);
    expect(gripCurve(-0.1, b, c)).toBeCloseTo(-gripCurve(0.1, b, c));
  });
  it('на отсечке тяги нет', () => {
    expect(Drivetrain.torqueCurve(6400, 6400)).toBe(0);
    expect(Drivetrain.torqueCurve(4000, 6400)).toBeGreaterThan(0.95);
  });
});
