import { gunzipSync } from 'node:zlib';
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { BONES, PART, type PeopleMeta } from '../src/world/bones';
import { nichesOf } from '../src/world/carMaps';
import { CAR_SHAPES, lampZ, isOwn } from '../src/world/carShapes';
import { packModels, unpackModels } from '../src/world/models';
import { polygonDistance } from '../src/world/sdf';

const load = <M>(n: string) => { const b = gunzipSync(readFileSync(`public/data/${n}`)); return unpackModels<M>(b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength) as ArrayBuffer); };

describe('модели', () => {
  it('упаковка возвращает те же сетки', () => {
    const position = new Float32Array([0, 0, 0, 1, 0, 0, 0, 2, 0.5]), normal = new Float32Array([0, 0, 1, 0, 1, 0, 1, 0, 0]);
    const { meshes, meta } = unpackModels<{ a: number }>(packModels([{ name: 'm', position, normal, index: new Uint32Array([0, 1, 2]), extra: new Uint8Array([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12]), uv: new Uint16Array([0, 1, 2, 3, 4, 65535]) }], { a: 5 }).slice().buffer as ArrayBuffer);
    const m = meshes.get('m')!;
    expect(meta.a).toBe(5);
    m.position.forEach((v, i) => expect(v).toBeCloseTo(position[i]!, 3));
    expect([...m.uv!]).toEqual([0, 1, 2, 3, 4, 65535]);
    expect([...m.extra!].slice(-1)).toEqual([12]);
  });

  it('люди: рост, кости и детализация в порядке', () => {
    const { meta, meshes } = load<PeopleMeta>('people.bin');
    expect(meta.bodies.length).toBe(15);
    for (const b of meta.bodies) {
      expect(b.height).toBeGreaterThan(1.45); expect(b.height).toBeLessThan(1.85);
      expect(b.joints.length).toBe(BONES.length);
      const y = (k: (typeof BONES)[number]) => b.joints[BONES.indexOf(k)]![1]!;
      expect(y('head')).toBeGreaterThan(y('chest')); expect(y('hips')).toBeGreaterThan(y('kneeL')); expect(y('kneeL')).toBeGreaterThan(y('footL'));
      const tris = [0, 1, 2].map((l) => meshes.get(b.id + l)!.index.length / 3);
      // Герой всегда вблизи и один: ему можно больше.
      expect(tris[0]).toBeLessThan(/^hero/.test(b.id) ? 14000 : 9000); expect(tris[1]).toBeLessThan(2200); expect(tris[2]).toBeLessThan(650);
      const m = meshes.get(`${b.id}0`)!, n = m.position.length / 3;
      expect(m.uv!.length).toBe(n * 2);
      for (let i = 0; i < n; i++) { expect(m.extra![i * 4]).toBeLessThan(BONES.length); expect(m.extra![i * 4 + 3]).toBeLessThanOrEqual(PART.lash); }
      // Ничего не торчит под землёй и над головой.
      let lo = 9, hi = -9; for (let i = 1; i < m.position.length; i += 3) { lo = Math.min(lo, m.position[i]!); hi = Math.max(hi, m.position[i]!); }
      expect(lo).toBeGreaterThan(-0.02); expect(hi).toBeLessThan(b.height + 0.16);
    }
  });

  it('машины: у каждой три детализации и стёкла, размеры настоящие', () => {
    const { meshes } = load('cars.bin');
    for (const c of CAR_SHAPES) {
      for (const k of isOwn(c.id) ? ['0', 'g', 'd'] : ['0', '1', '2', 'g']) expect(meshes.has(c.id + k), c.id + k).toBe(true);
      const p = meshes.get(`${c.id}0`)!.position; let w = 0, l = 0;
      for (let i = 0; i < p.length; i += 3) { w = Math.max(w, Math.abs(p[i]!)); l = Math.max(l, Math.abs(p[i + 2]!)); }
      expect(w * 2).toBeGreaterThan(1.5); expect(w * 2).toBeLessThan(2.5); expect(l * 2).toBeGreaterThan(3.4); expect(l * 2).toBeLessThan(6.5);
    }
  });

  it('кузова: панели вылеплены, детали не торчат из кузова, треугольников в меру', () => {
    const { meshes } = load('cars.bin'), tris = (n: string) => meshes.get(n)!.index.length / 3;
    for (const c of CAR_SHAPES) {
      const own = isOwn(c.id);
      expect(tris(`${c.id}0`), c.id).toBeLessThan(own ? 26000 : 12500); if (!own) { expect(tris(`${c.id}1`), c.id).toBeLessThan(3600); expect(tris(`${c.id}2`), c.id).toBeLessThan(1100); }
      // Номера и выхлоп не висят в воздухе: за крайние точки силуэта выступают на несколько сантиметров.
      const zs = c.side.map((q) => q[0]), p = meshes.get(`${c.id}0`)!.position; let lo = 9, hi = -9;
      const out = c.id === 'classic' ? 0.12 : 0.09; // у классики выносные хромированные бамперы
      for (let i = 2; i < p.length; i += 3) { lo = Math.min(lo, p[i]!); hi = Math.max(hi, p[i]!); }
      expect(hi, c.id).toBeLessThan(Math.max(...zs) + out); expect(lo, c.id).toBeGreaterThan(Math.min(...zs) - out);
      // Свечение фар и фонарей сидит на самой поверхности: сбоку она дальше от края, чем посередине.
      const x = c.tail.reduce((q, v) => q + v[0] / c.tail.length, 0); expect(lampZ(c, x, -1), c.id).toBeLessThan(c.axles[1]); expect(lampZ(c, x, -1)).toBeGreaterThanOrEqual(lampZ(c, 0, -1)); expect(lampZ(c, x, 1)).toBeLessThanOrEqual(lampZ(c, 0, 1));
      const { vent, diffuser } = nichesOf(c);
      if (c.id === 'classic') { expect(vent).toBeNull(); expect(diffuser).toBeNull(); continue; }
      // Ниша бампера сбоку от воздухозаборника и не шире кузова.
      const half = Math.max(...c.plan.map((q) => q[1]));
      if (vent) for (const [x] of vent) { expect(x).toBeGreaterThan(c.intake.length ? Math.max(...c.intake.map((q) => q[0])) : 0.4); expect(x).toBeLessThan(half); }
    }
  });

  it('расстояние до многоугольника: внутри минус, снаружи плюс', () => {
    const sq = [[0, 0], [2, 0], [2, 2], [0, 2]] as const;
    const f = polygonDistance as unknown as (...a: unknown[]) => unknown;
    const d = f(sq);
    const at = (x: number, y: number) => (typeof d === 'function' ? (d as (x: number, y: number) => number)(x, y) : (f(sq, x, y) as number));
    expect(Math.sign(at(1, 1))).not.toBe(Math.sign(at(3, 1)));
    expect(Math.abs(at(3, 1))).toBeCloseTo(1, 5);
  });
});
