import { beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { CONFIG } from '../src/config';
import type { DriveInput } from '../src/sim/car';
import { initPhysics } from '../src/sim/physics';
import { Simulation } from '../src/sim/simulation';
import { createTestground } from '../src/world/testground';
import type { TestgroundModel } from '../src/world/types';

const DEG = 180 / Math.PI;
let model: TestgroundModel;
let sim: Simulation;

const run = (seconds: number, input: Partial<DriveInput>, each?: (t: number) => void) => {
  for (let i = 0; i < Math.round(seconds * 60); i++) {
    sim.step({ throttle: 0, brake: 0, steer: 0, handbrake: false, ...input });
    each?.(i / 60);
  }
};
const start = (kmh: number, x = 5, z = -90, gear = 1) => {
  sim.car.teleport({ x, y: model.heightAt(x, z), z, yaw: 0 });
  run(0.4, {});
  sim.car.body.setLinvel({ x: 0, y: 0, z: kmh / 3.6 }, true);
  sim.car.drivetrain.gear = gear;
  run(1 / 60, { throttle: 0.5 });
};
const kmh = () => sim.car.speed * 3.6;
const drift = () => Math.abs(sim.car.driftAngle) * DEG;

beforeAll(async () => {
  await initPhysics();
  model = createTestground();
});
beforeEach(() => { sim = new Simulation(model); });

describe('вождение', () => {
  it('стоит на месте без ввода', () => {
    const z = sim.car.pos.z;
    run(5, {});
    expect(Math.abs(sim.car.pos.z - z)).toBeLessThan(0.05);
    expect(sim.car.pos.y).toBeCloseTo(CONFIG.cars.oldSedan.rideHeight, 1);
  });

  it('разгоняется до 60 км/ч за 2,5–4,5 с', () => {
    let t60 = 0;
    run(6, { throttle: 1 }, (t) => { if (!t60 && kmh() > 60) t60 = t; });
    expect(t60).toBeGreaterThan(2.5);
    expect(t60).toBeLessThan(4.5);
  });

  it('тормозит со 100 км/ч за 32–50 м и клюёт носом', () => {
    start(100, 5, -90, 3);
    const z = sim.car.pos.z;
    let pitch = 0;
    for (let i = 0; i < 300 && kmh() > 2; i++) { run(1 / 60, { brake: 1 }); pitch = Math.max(pitch, sim.car.pitch); }
    expect(sim.car.pos.z - z).toBeGreaterThan(32);
    expect(sim.car.pos.z - z).toBeLessThan(50);
    expect(pitch * DEG).toBeGreaterThan(2);
  });

  it.each([60, 90, 120])('без ручника и газа в пол не срывается на %i км/ч', (v) => {
    start(v, 5, -90, v > 80 ? 3 : 1);
    let max = 0;
    run(2, { steer: 1, throttle: 0.35 }, () => { max = Math.max(max, drift()); });
    expect(max).toBeLessThan(14);
  });

  it('ручник срывает зад, газ держит занос, отпущенный руль выравнивает', () => {
    start(80, 5, -90, 2);
    run(0.2, { steer: 1 });
    run(0.35, { steer: 1, handbrake: true });
    run(0.4, { steer: 1, throttle: 1 });
    let min = 90;
    let max = 0;
    run(2, { steer: 1, throttle: 1 }, () => { min = Math.min(min, drift()); max = Math.max(max, drift()); });
    expect(min).toBeGreaterThan(22);
    expect(max).toBeLessThan(55);
    expect(kmh()).toBeGreaterThan(40);
    run(1.6, { throttle: 0.4 });
    expect(drift()).toBeLessThan(5);
  });

  it('влево и вправо ведёт себя одинаково', () => {
    start(70, 0, -90);
    run(1.5, { steer: 1, throttle: 0.5 });
    const left = sim.car.pos.x;
    sim = new Simulation(model);
    start(70, 0, -90);
    run(1.5, { steer: -1, throttle: 0.5 });
    expect(sim.car.pos.x).toBeCloseTo(-left, 0);
    expect(left).toBeGreaterThan(5);
  });

  it('прыгает с трамплина и приземляется на колёса', () => {
    start(80, -44, -40, 2);
    let air = 0;
    run(4, { throttle: 0.5 }, () => { air = Math.max(air, sim.car.airTime); });
    expect(air).toBeGreaterThan(0.4);
    expect(sim.car.upright).toBeGreaterThan(0.97);
  });

  it('удар в препятствие фиксируется и не уносит машину под землю', () => {
    start(110, 5, 40, 3);
    run(4, { throttle: 1 });
    expect(sim.car.impact).toBeGreaterThan(0.6);
    expect(sim.car.pos.y).toBeGreaterThan(-0.5);
  });

  it('на траве медленнее, чем на асфальте', () => {
    run(4, { throttle: 1 });
    const asphalt = kmh();
    sim.car.teleport({ x: -95, y: model.heightAt(-95, -10), z: -10, yaw: Math.PI });
    run(4, { throttle: 1 });
    expect(kmh()).toBeLessThan(asphalt * 0.85);
  });

  it('тормоз включает заднюю после остановки, газ возвращает вперёд', () => {
    run(2, { brake: 1 });
    expect(sim.car.vx).toBeLessThan(-3);
    run(3, { throttle: 1 });
    expect(sim.car.vx).toBeGreaterThan(3);
  });

  it('R ставит на дорогу', () => {
    sim.car.teleport({ x: -250, y: model.heightAt(-250, 100), z: 100, yaw: 0 });
    sim.recover();
    expect(model.asphaltDistance(sim.car.pos.x, sim.car.pos.z)).toBeGreaterThan(3);
  });

  it('10 минут хаотичной езды: без NaN и провалов', () => {
    let seed = 3;
    const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
    for (let i = 0; i < 600; i++) {
      run(1, { throttle: rnd() > 0.2 ? 1 : 0, brake: rnd() > 0.85 ? 1 : 0, steer: rnd() * 2 - 1, handbrake: rnd() > 0.85 });
      const { x, y, z } = sim.car.pos;
      expect(Number.isFinite(x + y + z)).toBe(true);
      expect(y).toBeGreaterThan(model.heightAt(x, z) - 0.6);
      if (sim.car.upright < 0.3) sim.recover();
    }
  }, 60000);
});
