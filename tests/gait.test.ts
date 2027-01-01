import { gunzipSync } from 'node:zlib';
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { emptyStance, pose, poseMatrices as M } from '../src/render/pose';
import type { PeopleMeta } from '../src/world/bones';
import { stepOf } from '../src/world/gait';
import { unpackModels } from '../src/world/models';
import { whitewashed } from '../src/world/treeShapes';

const buf = gunzipSync(readFileSync('public/data/people.bin'));
const { meta } = unpackModels<PeopleMeta>(buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength) as ArrayBuffer);
const N = 60, H = 0.01, s = emptyStance();

/** Сколько метров за шаг точка опоры проскальзывает по земле. */
function slide(body: PeopleMeta['bodies'][number], v: number): number {
  const J = body.joints, k = 1.78 / body.height;
  const at = (a: number, z: number, r: number) => { const j = J[a]!, o = a * 12; return M[o + r * 4]! * j[0]! + M[o + r * 4 + 2]! * (j[2]! + z) + M[o + r * 4 + 3]!; };
  const put = (g: number) => { s.speed = v; s.gait = g; pose(s, J, k); };
  let sum = 0;
  for (let i = 0; i < N; i++) {
    const g = (i / N) * Math.PI; put(g);
    let foot = 15, end = 0, low = 1e9;
    for (const a of [15, 16]) for (const z of [-0.055, 0.17]) { const y = at(a, z, 1); if (y < low) { low = y; foot = a; end = z; } }
    // На бегу между шагами обе ноги в воздухе.
    if (low > 0.012) continue;
    const z = at(foot, end, 2); put(g + H);
    sum += Math.abs(((z - at(foot, end, 2)) / H) * Math.PI - stepOf(v)) / N;
  }
  return sum;
}

describe('походка', () => {
  it('опорная стопа героя стоит на земле, а не скользит', () => {
    for (const v of [0.9, 1.2, 1.75, 2.1]) expect(slide(meta.bodies[0]!, v), `${v} м/с`).toBeLessThan(0.05);
    for (const v of [3.4, 5.4]) expect(slide(meta.bodies[0]!, v), `${v} м/с`).toBeLessThan(0.09);
  });
  it('стоящий переносит вес с ноги на ногу, а стопы остаются на месте', () => {
    const J = meta.bodies[0]!.joints, st = emptyStance(); st.seed = 0.4;
    const point = (b: number, r: number) => { const j = J[b]!, o = b * 12; return M[o + r * 4]! * j[0]! + M[o + r * 4 + 1]! * 0 + M[o + r * 4 + 2]! * j[2]! + M[o + r * 4 + 3]!; };
    const span = (f: () => number) => { let lo = 1e9, hi = -1e9; for (let t = 0; t < 60; t += 0.25) { st.time = t; pose(st, J, 1); const v = f(); lo = Math.min(lo, v); hi = Math.max(hi, v); } return hi - lo; };
    for (const foot of [15, 16]) { expect(span(() => point(foot, 0))).toBeLessThan(0.02); expect(span(() => point(foot, 2))).toBeLessThan(0.02); expect(span(() => point(foot, 1))).toBeLessThan(0.012); }
    expect(span(() => point(0, 0))).toBeGreaterThan(0.03);
  });
  it('в позе покоя руки опущены, плечи не шире и не выше человеческих', () => {
    for (const b of meta.bodies) {
      const arm = b.joints[5]!, elbow = b.joints[7]!, neck = b.joints[3]!;
      expect(Math.atan2(elbow[0]! - arm[0]!, arm[1]! - elbow[1]!), b.id).toBeLessThan(0.2);
      expect((arm[0]! * 2) / b.height, b.id).toBeLessThan(0.235);
      expect(arm[1]!, b.id).toBeLessThan(neck[1]!);
    }
  });
  it('длина шага растёт без скачков', () => {
    for (let v = 0; v < 6; v += 0.05) { const d = stepOf(v + 0.05) - stepOf(v); expect(d).toBeGreaterThanOrEqual(0); expect(d).toBeLessThan(0.05); }
  });
});

it('побелены не все деревья и целыми кварталами', () => {
  let n = 0, all = 0;
  for (let x = -6000; x < 3000; x += 90) for (let z = 0; z < 7000; z += 90) { all++; if (whitewashed(x, z)) n++; }
  expect(n / all).toBeGreaterThan(0.2); expect(n / all).toBeLessThan(0.9);
  expect(whitewashed(12, 20)).toBe(whitewashed(14, 23));
});
