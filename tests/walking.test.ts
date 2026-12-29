import { beforeAll, describe, expect, it } from 'vitest';
import { CONFIG } from '../src/config';
import { Clock } from '../src/sim/clock';
import { initPhysics } from '../src/sim/physics';
import { Simulation } from '../src/sim/simulation';
import { emptyWalk } from '../src/sim/walker';
import type { City } from '../src/world/city';
import { loadNet, loadTestCity } from './helpers/city';

const STILL = { throttle: 0, brake: 0, steer: 0, handbrake: false };
let city: City;
beforeAll(async () => { await initPhysics(); city = await loadTestCity(); await city.ensure(city.spawn.x, city.spawn.z, 200); }, 30000);

describe('герой пешком', () => {
  const start = () => { const sim = new Simulation(city); sim.stepOut(); for (let i = 0; i < 60; i++) sim.step(STILL); return sim; };

  it('начинает у своей машины, ходит, бегает и прыгает', () => {
    const sim = start(), { walker } = sim, from = { ...walker.pos }, yaw = city.spawn.yaw;
    expect(sim.onFoot).toBe(true);
    expect(sim.carDistance()).toBeLessThan(CONFIG.walker.reach);
    for (let i = 0; i < 90; i++) sim.step(STILL, { ...emptyWalk(), z: 1, yaw });
    const walk = Math.hypot(walker.pos.x - from.x, walker.pos.z - from.z);
    expect(walk).toBeGreaterThan(1); expect(walker.speed).toBeLessThan(2.4);
    for (let i = 0; i < 60; i++) sim.step(STILL, { ...emptyWalk(), z: 1, run: true, yaw });
    expect(walker.speed).toBeGreaterThan(3);
    const y = walker.pos.y; let top = 0;
    sim.step(STILL, { ...emptyWalk(), jump: true, yaw });
    for (let i = 0; i < 80; i++) { sim.step(STILL); top = Math.max(top, walker.pos.y - y); }
    expect(top).toBeGreaterThan(0.3); expect(top).toBeLessThan(1.6); expect(walker.grounded).toBe(true);
  });

  it('садится, едет, на ходу сначала тормозит и выходит', () => {
    const sim = start();
    expect(sim.door()).toBe('in'); expect(sim.onFoot).toBe(false);
    for (let i = 0; i < 90; i++) sim.step({ ...STILL, throttle: 0.7 });
    expect(sim.car.speed).toBeGreaterThan(3);
    expect(sim.door()).toBe('braking');
    for (let i = 0; i < 420 && !sim.onFoot; i++) sim.step(STILL);
    expect(sim.onFoot).toBe(true); expect(sim.car.speed).toBeLessThan(1.2);
  });

  it('издалека машину не открыть, R подгоняет её к герою', () => {
    const sim = start();
    for (let i = 0; i < 900; i++) sim.step(STILL, { ...emptyWalk(), z: 1, run: true, yaw: city.spawn.yaw });
    expect(sim.door()).toBe('far');
    const far = sim.carDistance();
    sim.recover();
    for (let i = 0; i < 60; i++) sim.step(STILL);
    expect(sim.carDistance()).toBeLessThan(far);
    expect(sim.onFoot).toBe(true);
  });
});

describe('время и светофоры', () => {
  it('солнце днём высоко, ночью под землёй, сутки проходят целиком', () => {
    const c = new Clock();
    c.hours = 13; c.update(0); expect(c.sun.y).toBeGreaterThan(0.5); expect(c.night).toBe(0);
    expect(c.sun.z).toBeGreaterThan(0);
    c.hours = 23; c.update(0); expect(c.sun.y).toBeLessThan(0); expect(c.night).toBe(1);
    c.hours = 8; c.update(0); expect(c.sun.x).toBeGreaterThan(0.5);
    let min = 24, max = 0;
    for (let i = 0; i < 3600 * 2; i++) { c.update(1); min = Math.min(min, c.hours); max = Math.max(max, c.hours); }
    expect(min).toBeLessThan(0.2); expect(max).toBeGreaterThan(23.8);
  });

  it('пересекающиеся направления никогда не получают зелёный вместе', async () => {
    const net = await loadNet();
    let lights = 0;
    net.data.junctions.forEach((j, i) => {
      if (!j.green.length) return;
      lights++;
      let a = 0, b = 0;
      for (let t = 0; t < 200; t++) { const p = net.light(i, 0, t) !== 'red', q = net.light(i, 1, t) !== 'red'; expect(p && q).toBe(false); if (p) a++; if (q) b++; }
      expect(a).toBeGreaterThan(10); expect(b).toBeGreaterThan(5);
    });
    expect(lights).toBeGreaterThan(100);
  });
});
