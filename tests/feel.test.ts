import { beforeAll, describe, expect, it } from 'vitest';
import { CONFIG, type CarSpec } from '../src/config';
import type { DriveInput } from '../src/sim/car';
import { initPhysics } from '../src/sim/physics';
import { Simulation } from '../src/sim/simulation';
import { createTestground } from '../src/world/testground';
import type { TestgroundModel } from '../src/world/types';

const DEG = 180 / Math.PI;
let model: TestgroundModel;
beforeAll(async () => { await initPhysics(); model = createTestground(); });

function track(spec: CarSpec, x = 5, z = -90) {
  const sim = new Simulation(model), { car } = sim;
  car.fit(spec);
  const run = (s: number, input: Partial<DriveInput>, each?: (t: number) => void) => { for (let i = 0; i < Math.round(s * 60); i++) { sim.step({ throttle: 0, brake: 0, steer: 0, handbrake: false, ...input }); each?.(i / 60); } };
  const start = (kmh: number, gear = 2) => { car.teleport({ x, y: model.heightAt(x, z), z, yaw: 0 }); run(0.5, {}); car.body.setLinvel({ x: 0, y: 0, z: kmh / 3.6 }, true); car.drivetrain.gear = gear; run(1 / 60, { throttle: 0.5 }); };
  return { car, run, start };
}
/** Резкий объезд с клавиш на скорости: насколько машину заносит. */
function swerve(spec: CarSpec, kmh: number): { drift: number; jerk: number } {
  const { car, run, start } = track(spec);
  start(kmh, 3);
  let drift = 0, jerk = 0, was = car.yawRate;
  const look = () => { drift = Math.max(drift, Math.abs(car.driftAngle)); jerk = Math.max(jerk, Math.abs(car.yawRate - was) * 60); was = car.yawRate; };
  run(0.45, { steer: 1, throttle: 0.5 }, look); run(0.6, { steer: -1, throttle: 0.5 }, look); run(0.8, { throttle: 0.5 }, look);
  return { drift: drift * DEG, jerk };
}

describe('ощущение веса', () => {
  it('объезд на 110 км/ч мягче, чем с мгновенным рулём, и без разворота', () => {
    const calm = CONFIG.driving.calm as { loss: number }, loss = calm.loss;
    for (const spec of Object.values(CONFIG.cars)) {
      const now = swerve(spec, 110);
      calm.loss = 0; const before = swerve(spec, 110); calm.loss = loss;
      console.log(spec.name, `рывок ${before.jerk.toFixed(1)} → ${now.jerk.toFixed(1)} рад/с², занос ${before.drift.toFixed(1)} → ${now.drift.toFixed(1)}°`);
      expect(now.jerk).toBeLessThan(before.jerk); expect(now.drift).toBeLessThan(16);
    }
  });
  it('газ и тормоз нарастают, а не включаются', () => {
    const { car, run, start } = track(CONFIG.cars.cab);
    start(0, 0); run(1, {});
    run(0.05, { throttle: 1 }); expect(car.throttle).toBeLessThan(0.4);
    run(0.3, { throttle: 1 }); expect(car.throttle).toBe(1);
    run(0.2, {}); expect(car.throttle).toBe(0);
  });
  it('на траве трясёт, на асфальте нет, а колёса чувствуют нагрузку', () => {
    const shake = (x: number, z: number) => {
      const { car, run } = track(CONFIG.cars.oldSedan);
      car.teleport({ x, y: model.heightAt(x, z), z, yaw: 0 }); run(1, {});
      let sum = 0, n = 0, v = car.vel.y;
      run(3, { throttle: 0.5 }, (t) => { if (t > 1.5) { sum += Math.abs(car.vel.y - v) * 60; n++; } v = car.vel.y; });
      return { shake: sum / n, load: car.wheels.reduce((a, w) => a + w.load, 0) / 4, on: car.wheels[0]!.surface };
    };
    const road = shake(5, -90), lawn = shake(-95, -10);
    expect(lawn.on).toBe('grass');
    console.log(`тряска: ${road.on} ${road.shake.toFixed(2)}, трава ${lawn.shake.toFixed(2)} м/с²`);
    expect(lawn.shake).toBeGreaterThan(road.shake * 2); expect(road.load).toBeGreaterThan(0.85); expect(road.load).toBeLessThan(1.15);
  });
});
