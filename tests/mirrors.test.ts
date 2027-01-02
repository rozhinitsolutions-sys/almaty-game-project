import * as THREE from 'three/webgpu';
import { describe, expect, it } from 'vitest';
import { CONFIG } from '../src/config';
import { fitOf } from '../src/render/cockpit';
import { platesOf } from '../src/render/mirrors';
import { Traffic } from '../src/sim/traffic';
import { CAR_SHAPES } from '../src/world/carShapes';

const M = CONFIG.render.mirrors;
describe('зеркала', () => {
  it('водитель любой машины видит в них дорогу позади, и взгляд не выходит за снятую полосу', () => {
    for (const c of CAR_SHAPES) {
      const { eye } = fitOf(c), plates = platesOf(c, eye, null);
      expect(plates.map((p) => p.side), c.id).toEqual([0, 1, -1]);
      for (const { geometry, centre, normal, side } of plates) {
        const a = geometry.getAttribute('position'), p = new THREE.Vector3(), n = new THREE.Vector3(), seen = (q: THREE.Vector3) => { n.copy(normal); if (side) n.addScaledVector(q.clone().sub(centre), 1 / M.radius); return q.clone().sub(eye).normalize().reflect(n.normalize()); };
        const mid = seen(centre); expect(mid.z, c.id).toBeLessThan(-0.9); expect(Math.sign(Math.round(mid.x * 50)) + 0, `${c.id} ${side}`).toBe(side);
        for (let i = 0; i < a.count; i++) { const d = seen(p.fromBufferAttribute(a, i)); expect(Math.abs(d.x / d.z), `${c.id} ${side} вбок`).toBeLessThan(M.lens[0]!); expect(Math.abs(d.y / d.z), `${c.id} ${side} вверх`).toBeLessThan(M.lens[1]!); }
      }
      // Среднее зеркало висит внутри, за лобовым стеклом.
      const [lo, hi] = c.windshield, { x, y, z } = plates[0]!.centre, glass = hi[0] + ((lo[0] - hi[0]) * (hi[1] - y)) / (hi[1] - lo[1]);
      expect(Math.abs(x), c.id).toBeLessThan(1e-3); expect(z, c.id).toBeLessThan(glass - 0.02); expect(z - eye.z, c.id).toBeGreaterThan(0.15);
    }
  });

  it('машины не появляются и не исчезают там, куда смотрят зеркала', () => {
    const sees = (Traffic.prototype as unknown as { sees(x: number, z: number, e: { x: number; z: number; dx: number; dz: number; back?: boolean }): boolean }).sees, e = { x: 0, z: 0, dx: 0, dz: 1 };
    expect(sees.call({}, 0, 50, e)).toBe(true); expect(sees.call({}, 0, -50, e)).toBe(false);
    expect(sees.call({}, 0, -50, { ...e, back: true })).toBe(true); expect(sees.call({}, 50, 0, { ...e, back: true })).toBe(false);
  });
});
