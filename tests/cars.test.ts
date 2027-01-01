import { beforeAll, describe, expect, it } from 'vitest';
import { CONFIG, type CarSpec } from '../src/config';
import type { DriveInput } from '../src/sim/car';
import { initPhysics } from '../src/sim/physics';
import { Simulation } from '../src/sim/simulation';
import { createTestground } from '../src/world/testground';
import type { TestgroundModel } from '../src/world/types';

const DEG = 180 / Math.PI, { oldSedan, offroad, sport, cab } = CONFIG.cars;
let model: TestgroundModel;
beforeAll(async () => { await initPhysics(); model = createTestground(); });

/** Прогон одной машины по площадке: разгон, торможение, змейка, занос, трава. */
function drive(spec: CarSpec) {
  const sim = new Simulation(model), { car } = sim;
  car.fit(spec);
  const run = (s: number, input: Partial<DriveInput>, each?: (t: number) => void) => { for (let i = 0; i < Math.round(s * 60); i++) { sim.step({ throttle: 0, brake: 0, steer: 0, handbrake: false, ...input }); each?.(i / 60); } };
  const start = (kmh: number, x = 5, z = -90, gear = 1) => { car.teleport({ x, y: model.heightAt(x, z), z, yaw: 0 }); run(0.5, {}); car.body.setLinvel({ x: 0, y: 0, z: kmh / 3.6 }, true); car.drivetrain.gear = gear; run(1 / 60, { throttle: 0.5 }); };
  start(0); run(2, {});
  const height = car.pos.y - model.heightAt(car.pos.x, car.pos.z);
  let hundred = 0, sixty = 0;
  run(9, { throttle: 1 }, (t) => { if (!sixty && car.speed > 60 / 3.6) sixty = t; if (!hundred && car.speed > 100 / 3.6) hundred = t; });
  start(100, 5, -90, 2);
  const z = car.pos.z;
  for (let i = 0; i < 400 && car.speed > 0.5; i++) run(1 / 60, { brake: 1 });
  const stop = car.pos.z - z;
  start(80, 5, -90, 2);
  let lean = 0, up = 1, angle = 0;
  for (let i = 0; i < 6; i++) run(0.7, { throttle: 0.4, steer: i % 2 ? -1 : 1 }, () => { lean = Math.max(lean, Math.abs(car.roll)); up = Math.min(up, car.upright); });
  start(65, 5, -90, 1); run(0.2, { steer: 1 }); run(0.35, { steer: 1, handbrake: true });
  for (let i = 0; i < 150; i++) { run(1 / 60, { throttle: 1, steer: 0.7 }); angle = Math.max(angle, Math.abs(car.driftAngle)); }
  // Дольше нельзя: на скорости машина доезжает до ограждения площадки.
  run(1.6, { throttle: 0.1 });
  return { height, sixty, hundred, stop, lean: lean * DEG, up, angle: angle * DEG, after: Math.abs(car.driftAngle) * DEG };
}

describe('три машины', () => {
  it('у каждой свой характер, и все послушны', () => {
    const list = [oldSedan, offroad, sport, cab].map((s) => ({ s, r: drive(s) }));
    for (const { s, r } of list) console.log(s.name, `0–60 за ${r.sixty.toFixed(1)} с, 0–100 за ${r.hundred.toFixed(1)} с, стоп со 100 за ${r.stop.toFixed(0)} м, крен ${r.lean.toFixed(1)}°, занос до ${r.angle.toFixed(0)}°, после ${r.after.toFixed(0)}°`);
    for (const { s, r } of list) { expect(r.height).toBeCloseTo(s.rideHeight, 1); expect(r.up).toBeGreaterThan(0.85); expect(r.angle).toBeLessThan(75); expect(r.after).toBeLessThan(12); }
    const [old, big, fast, taxi] = list.map((q) => q.r);
    expect(fast!.hundred).toBeLessThan(5.5); expect(fast!.hundred).toBeLessThan(old!.hundred - 2);
    expect(big!.lean).toBeGreaterThan(old!.lean); expect(fast!.lean).toBeLessThan(old!.lean);
    // Седан таксиста спокойнее старого: почти не идёт в занос, но до сотни не дольше настоящего (около 12 с).
    expect(taxi!.angle).toBeLessThan(old!.angle); expect(taxi!.hundred || 99).toBeLessThan(12.5);
    expect(big!.stop).toBeGreaterThan(fast!.stop + 6);
  });
});
