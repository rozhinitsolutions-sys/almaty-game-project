import { describe, expect, it } from 'vitest';
import { CONFIG } from '../src/config';
import { fitOf } from '../src/render/cockpit';
import { emptyStance, pose, poseMatrices } from '../src/render/pose';
import { BONES } from '../src/world/bones';
import { CAR_SHAPES } from '../src/world/carShapes';
import { cleanWear, STEP, wardrobe } from '../src/world/wardrobe';

describe('салон и одежда', () => {
  it('глаза водителя под крышей и выше панели, руль перед ними на длину руки', () => {
    for (const c of CAR_SHAPES) {
      const { eye, wheel, belt } = fitOf(c), roof = Math.max(...c.side.map((p) => p[1]));
      expect(eye.y, c.id).toBeLessThan(roof - 0.1); expect(eye.y, c.id).toBeGreaterThan(belt + 0.1);
      expect(wheel.z - eye.z, c.id).toBeGreaterThan(0.3); expect(wheel.z - eye.z, c.id).toBeLessThan(0.6);
    }
  });
  it('кисти достают до руля, длина рук не меняется', () => {
    // Простой скелет: только плечо, локоть и кисть важны.
    const J = Array.from({ length: BONES.length }, () => [0, 0, 0]); J[1] = [0, 0.15, 0]; J[2] = [0, 0.3, 0]; J[3] = [0, 0.5, 0]; J[4] = [0, 0.6, 0];
    for (const [s, a, e, h] of [[1, 5, 7, 9], [-1, 6, 8, 10]] as const) { J[a] = [s * 0.18, 0.45, 0]; J[e] = [s * 0.36, 0.24, 0]; J[h] = [s * 0.52, 0.05, 0]; }
    const s = emptyStance(); s.seat = Float32Array.of(1, 0, 0, 0, 0, 1, 0, 1, 0, 0, 1, 0); s.grip = Float32Array.of(0.17, 1.4, 0.42, -0.17, 1.4, 0.42); s.headless = true;
    pose(s, J, 1);
    const at = (b: number, j: readonly number[]) => [0, 1, 2].map((r) => poseMatrices[b * 12 + r * 4]! * j[0]! + poseMatrices[b * 12 + r * 4 + 1]! * j[1]! + poseMatrices[b * 12 + r * 4 + 2]! * j[2]! + poseMatrices[b * 12 + r * 4 + 3]!), far = (a: number[], b: ArrayLike<number>, o = 0) => Math.hypot(a[0]! - b[o]!, a[1]! - b[o + 1]!, a[2]! - b[o + 2]!);
    expect(far(at(7, J[9]!), s.grip, 0)).toBeLessThan(0.01); expect(far(at(8, J[10]!), s.grip, 3)).toBeLessThan(0.01);
    expect(far(at(7, J[7]!), at(7, J[9]!))).toBeCloseTo(Math.hypot(0.16, 0.19), 3);
    for (const b of [3, 4]) expect(far(at(b, [0, 0.6, 0]), at(b, [0.1, 0.9, 0.2])), 'голова сжата в точку').toBeLessThan(1e-6);
  });
  it('любой номер одежды из сохранения или сети даёт существующий комплект', () => {
    for (const id of Object.keys(CONFIG.heroes) as (keyof typeof CONFIG.heroes)[]) {
      wardrobe(id).forEach((w, i) => { expect(w.colours.length).toBeLessThanOrEqual(STEP); w.colours.forEach((_, k) => expect(cleanWear(id, i * STEP + k)).toBe(i * STEP + k)); });
      for (const bad of [-1, 1.5, 7, 999, NaN, '3', null, {}]) expect(cleanWear(id, bad)).toBe(0);
    }
  });
});
