import { beforeAll, expect, it } from 'vitest';
import { CONFIG } from '../src/config';
import { emptyInput } from '../src/sim/car';
import { initPhysics } from '../src/sim/physics';
import { Simulation } from '../src/sim/simulation';
import { emptyWalk } from '../src/sim/walker';
import { loadTestCity } from './helpers/city';
import { Pilot } from './helpers/pilot';

const breathe = () => new Promise<void>((r) => setImmediate(r));

beforeAll(initPhysics);

/** Критерий этапа 5: взлёт, полёт над центром, прыжок и посадка в машину без загрузки. */
it('взлетает, летит над центром, прыгает и садится в свою машину', async () => {
  const city = await loadTestCity(true, null, true), sim = new Simulation(city, 3), drive = emptyInput(), walk = emptyWalk(), pilot = new Pilot(sim), plane = sim.plane!, chute = sim.chute!;
  sim.stepOut();
  expect(sim.toPlane()).toBe(true); expect(sim.mode).toBe('plane'); expect(plane.onGround).toBe(true);
  let waits = 0, time = 0;
  const step = async () => { sim.step(drive, walk, pilot.fly); time += CONFIG.sim.step; if (sim.waiting) waits++; if (Math.round(time * 60) % 6 === 0) await breathe(); };
  while (plane.height < 150 && time < 90) { pilot.takeoff(); await step(); expect(plane.crashed).toBe(false); }
  expect(plane.height).toBeGreaterThan(149);
  const wheelsUp = time;
  while (pilot.toward(0, 1500, 750) > 500 && time < 420) await step();
  expect(plane.crashed).toBe(false); expect(Math.hypot(plane.pos.x, plane.pos.z - 1500)).toBeLessThan(520);
  // Прыжок: самолёт летит дальше сам.
  expect(sim.door()).toBe('jump'); expect(sim.mode).toBe('fall'); expect(sim.ghost).toBe(true);
  const from = chute.pos.y;
  for (let i = 0; i < 360; i++) await step();
  expect(from - chute.pos.y).toBeGreaterThan(120); expect(chute.vel.y).toBeLessThan(-35);
  expect(sim.door()).toBe('chute');
  for (let i = 0; i < 180; i++) await step();
  expect(chute.vel.y).toBeGreaterThan(-9);
  while (sim.mode === 'fall' && time < 900) { walk.z = chute.height < 12 ? -1 : 0; await step(); }
  expect(sim.mode).toBe('foot'); expect(sim.walker.down).toBeLessThanOrEqual(0);
  walk.z = 0;
  for (let i = 0; i < 90; i++) await step();
  expect(sim.walker.grounded).toBe(true); expect(Math.abs(sim.walker.pos.y - city.heightAt(sim.walker.pos.x, sim.walker.pos.z))).toBeLessThan(0.6);
  // Машина уже рядом: подходим и садимся.
  const away = sim.carDistance();
  expect(away).toBeLessThan(150);
  // Упёрся (например, в припаркованную машину): обходит то слева, то справа, каждый раз шире.
  let still = 0, turns = 0;
  for (let i = 0; i < 60 * 90 && sim.carDistance() > 1.6; i++) {
    const { walker, car } = sim, was = walker.pos.x + walker.pos.z;
    walk.yaw = Math.atan2(car.pos.x - walker.pos.x, car.pos.z - walker.pos.z) + (still > 0 ? (turns % 2 ? 1.5 : -1.5) : 0); walk.z = 1; walk.run = true; walk.jump = i % 90 === 0;
    await step();
    still = Math.abs(walker.pos.x + walker.pos.z - was) < 0.005 && still <= 0 ? 30 + 20 * ++turns : still - 1;
  }
  expect(sim.door()).toBe('in'); expect(sim.inCar).toBe(true);
  drive.throttle = 1;
  for (let i = 0; i < 100; i++) await step();
  expect(sim.car.speed).toBeGreaterThan(5);
  expect(waits).toBe(0);
  console.log(`взлёт ${wheelsUp.toFixed(0)} с, всего ${time.toFixed(0)} с, до машины было ${away.toFixed(0)} м`);
}, 180_000);
