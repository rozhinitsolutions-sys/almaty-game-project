import { beforeAll, describe, expect, it } from 'vitest';
import { CONFIG, type CarSpec } from '../src/config';
import { Helm } from '../src/render/helm';
import { initPhysics } from '../src/sim/physics';
import { Simulation } from '../src/sim/simulation';
import { createTestground } from '../src/world/testground';

beforeAll(async () => { await initPhysics(); });
function road(spec: CarSpec, kmh: number) {
  const model = createTestground(), sim = new Simulation(model), { car } = sim; car.fit(spec);
  const run = (s: number, steer: number, each?: () => void) => { for (let i = 0; i < Math.round(s * 60); i++) { sim.step({ throttle: car.vx * 3.6 < kmh ? 0.5 : 0, brake: 0, steer, handbrake: false }); each?.(); } };
  car.teleport({ x: 5, y: model.heightAt(5, -90), z: -90, yaw: 0 }); run(0.3, 0); car.body.setLinvel({ x: 0, y: 0, z: kmh / 3.6 }, true); car.drivetrain.gear = 3; run(0.2, 0);
  return { car, run };
}
describe('руль', () => {
  it('отпустили на скорости: машина выпрямляется и не виляет в другую сторону', () => {
    for (const spec of Object.values(CONFIG.cars)) for (const kmh of [60, 90, 130]) {
      const { car, run } = road(spec, kmh); let back = 0, top = 0;
      run(1, 1, () => { top = Math.max(top, car.yawRate); }); run(1, 0, () => { back = Math.min(back, car.yawRate); });
      expect(back, `${spec.name} ${kmh}`).toBeGreaterThan(-0.06 * top - 0.01); expect(car.yawRate).toBeLessThan(0.03);
    }
  }, 30000);
  it('колёса трогаются плавно, без рывка в первый же кадр', () => {
    const { car, run } = road(CONFIG.cars.cab, 60); let was = car.steerAngle, jump = 0, first = -1;
    run(1, 1, () => { const d = Math.abs(car.steerAngle - was); if (first < 0) first = d; jump = Math.max(jump, d); was = car.steerAngle; });
    expect(first).toBeLessThan(jump * 0.5);
  });
});
describe('руки на руле', () => {
  it('кисть едет вместе с ободом, на большом угле перехватывает, в воздухе не больше одной', () => {
    const h = new Helm(), [l, r] = h.hands;
    for (let i = 0; i < 30; i++) h.update(0.1, 1 / 60);
    expect(h.turn).toBeGreaterThan(0.3); expect(l.at - 1.38).toBeCloseTo(h.turn, 1); expect(r.at + 1.38).toBeCloseTo(h.turn, 1);
    let swaps = 0;
    for (let i = 0; i < 240; i++) { const was = [l.t, r.t]; h.update(i < 120 ? 0.6 : -0.6, 1 / 60); for (const [k, q] of [l, r].entries()) { if (q.t < 1 && was[k] === 1) swaps++; const a = q.at * q.side; expect(a).toBeGreaterThan(0); expect(a).toBeLessThan(2.6); } expect(l.t < 1 && r.t < 1).toBe(false); }
    expect(swaps).toBeGreaterThan(3);
    for (let i = 0; i < 120; i++) h.update(0, 1 / 60);
    expect(Math.abs(h.turn)).toBeLessThan(0.01); expect(l.at).toBeCloseTo(1.38, 0); expect(r.at).toBeCloseTo(-1.38, 0);
  });
});
