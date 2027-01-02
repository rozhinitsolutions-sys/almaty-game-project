import * as THREE from 'three';
import { beforeAll, describe, expect, it } from 'vitest';
import { CONFIG } from '../src/config';
import { FreeCamera } from '../src/render/freeCamera';
import { Clock } from '../src/sim/clock';
import { initPhysics } from '../src/sim/physics';
import { Simulation } from '../src/sim/simulation';
import { loadTestCity } from './helpers/city';

const P = CONFIG.photo;
let sim: Simulation;
beforeAll(async () => { await initPhysics(); const city = await loadTestCity(true, null, true); sim = new Simulation(city, 1); for (let i = 0; i < 300; i++) sim.physics.stream(sim.car.pos.x, sim.car.pos.z); sim.physics.world.step(); });
const make = (high = false): FreeCamera => {
  const f = new FreeCamera((a, b, c, d, e, g) => sim.clearFraction(a, b, c, d, e, g), (x, z) => sim.model.heightAt(x, z)), { pos, yaw } = sim.car, eye = new THREE.PerspectiveCamera();
  eye.position.set(pos.x - Math.sin(yaw) * 6, pos.y + 2, pos.z - Math.cos(yaw) * 6); eye.lookAt(pos.x, pos.y + 1, pos.z); eye.updateMatrixWorld();
  f.open(eye as never, { x: pos.x, y: pos.y + 1, z: pos.z }, false, yaw, high); return f;
};

describe('камера режима фото', () => {
  it('начинает там, где была обычная, и смотрит туда же', () => {
    const f = make(), eye = new THREE.PerspectiveCamera(); f.aim(eye as never);
    const d = eye.getWorldDirection(new THREE.Vector3()), to = new THREE.Vector3(sim.car.pos.x, sim.car.pos.y + 1, sim.car.pos.z).sub(f.pos).normalize();
    expect(d.dot(to)).toBeGreaterThan(0.999); expect(eye.fov).toBe(P.fov);
  });
  it('не уходит дальше положенного, под землю и сквозь стены, куда ни лети', () => {
    for (let k = 0; k < 24; k++) {
      const f = make(), yaw = (k / 24) * Math.PI * 2; f.yaw = yaw; f.pitch = ((k % 5) - 2) * 0.3;
      for (let i = 0; i < 400; i++) {
        const a = f.pos.clone(); f.move(0, 1, 0, true, 0, 0, 1 / 30);
        if (a.distanceTo(f.pos) > 1e-4) expect(sim.clearFraction(a.x, a.y, a.z, f.pos.x, f.pos.y, f.pos.z), `луч ${k}, шаг ${i}`).toBe(1);
        expect(f.pos.y).toBeGreaterThan(sim.model.heightAt(f.pos.x, f.pos.z) + 0.2);
      }
      expect(Math.hypot(f.pos.x - sim.car.pos.x, f.pos.y - sim.car.pos.y - 1, f.pos.z - sim.car.pos.z)).toBeLessThan(P.reach[0] + 1);
    }
  });
  it('из салона выходит наружу и смотрит на машину', () => {
    const f = make(), { pos, yaw } = sim.car; f.open(new THREE.PerspectiveCamera() as never, { x: pos.x, y: pos.y + 1, z: pos.z }, true, yaw, false);
    expect(Math.hypot(f.pos.x - pos.x, f.pos.z - pos.z)).toBeGreaterThan(2);
    expect(Math.sin(f.yaw) * (pos.x - f.pos.x) + Math.cos(f.yaw) * (pos.z - f.pos.z)).toBeGreaterThan(0);
  });
  it('приближение в пределах, время ставится сразу', () => {
    const f = make(); f.zoom(100); expect(f.fov).toBe(P.zoom[1]); f.zoom(0.001); expect(f.fov).toBe(P.zoom[0]);
    const c = new Clock(); c.set(25); expect(c.text).toBe('01:00'); expect(c.night).toBe(1); c.set(13); expect(c.night).toBe(0);
  });
});
