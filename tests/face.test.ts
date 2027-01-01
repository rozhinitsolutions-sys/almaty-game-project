import { readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { blink, emptyStance, pose, poseMatrices as M } from '../src/render/pose';
import { BONES, PART, type PeopleMeta } from '../src/world/bones';
import { unpackModels } from '../src/world/models';

const raw = gunzipSync(readFileSync('public/data/people.bin')), { meta, meshes } = unpackModels(raw.buffer.slice(raw.byteOffset, raw.byteOffset + raw.byteLength) as ArrayBuffer) as { meta: PeopleMeta; meshes: Map<string, { position: Float32Array; extra?: Uint8Array }> };
const LIDS = BONES.indexOf('lids'), EYE = BONES.indexOf('eyeL');
/** Средняя высота края века над серединой глаза в позе. */
const heights = (body: number, time: number) => {
  const b = meta.bodies[body]!, m = meshes.get(`${b.id}0`)!, e = m.extra!, st = emptyStance(); st.seed = 0.4; st.time = time; pose(st, b.joints, 1);
  const at = (i: number, r: number) => { const q = [e[i * 4]!, e[i * 4 + 1]!], w = e[i * 4 + 2]! / 255; let s = 0; q.forEach((k, n) => { const o = k * 12 + r * 4; s += (n ? 1 - w : w) * (M[o]! * m.position[i * 3]! + M[o + 1]! * m.position[i * 3 + 1]! + M[o + 2]! * m.position[i * 3 + 2]! + M[o + 3]!); }); return s; };
  const j = b.joints[EYE]!, o = EYE * 12 + 4, mid = M[o]! * j[0]! + M[o + 1]! * j[1]! + M[o + 2]! * j[2]! + M[o + 3]!;
  let sum = 0, n = 0;
  for (let i = 0; i < e.length / 4; i++) if (e[i * 4] === LIDS && e[i * 4 + 2]! > 190 && e[i * 4 + 3] === PART.skin && m.position[i * 3]! > 0) { sum += at(i, 1) - mid; n++; }
  return { edge: sum / n, n };
};

describe('лицо', () => {
  it('моргает раз в несколько секунд и ненадолго', () => {
    for (const seed of [0, 0.37, 0.4, 0.91]) {
      let shut = 0, times = 0, was = 0;
      for (let t = 0; t < 120; t += 1 / 60) { const b = blink(t, seed); expect(b).toBeGreaterThanOrEqual(0); expect(b).toBeLessThanOrEqual(1); if (b > 0.5) shut++; if (b > 0.5 && was <= 0.5) times++; was = b; }
      expect(times).toBeGreaterThan(24); expect(times).toBeLessThan(60); expect(shut / 7200).toBeLessThan(0.08);
    }
  });
  it('веко закрывает глаз у всех тел и открытым его не закрывает', () => {
    let closed = 0; while (blink(closed, 0.4) < 1) closed += 0.01;
    let open = 0; while (blink(open, 0.4) > 0) open += 0.01;
    meta.bodies.forEach((_, i) => {
      const up = heights(i, open), down = heights(i, closed);
      expect(up.n).toBeGreaterThan(5);
      expect(up.edge).toBeGreaterThan(0.001); expect(down.edge).toBeLessThan(-0.001); expect(up.edge - down.edge).toBeGreaterThan(0.004);
    });
  });
  it('глаза остаются в глазницах, рот без разговора закрыт', () => {
    const b = meta.bodies[0]!, st = emptyStance(), jaw = BONES.indexOf('jaw') * 12, head = BONES.indexOf('head') * 12;
    for (let t = 0; t < 30; t += 0.1) {
      st.time = t; st.look = Math.sin(t); pose(st, b.joints, 1);
      // Ось глаза против оси головы: не больше 30 градусов.
      let c = 0; for (let r = 0; r < 3; r++) c += M[EYE * 12 + r * 4 + 2]! * M[head + r * 4 + 2]!;
      expect(c).toBeGreaterThan(Math.cos(0.52));
      for (let k = 0; k < 12; k++) expect(M[jaw + k]).toBeCloseTo(M[head + k]!, 5);
    }
  });
});
