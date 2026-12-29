import { beforeAll, describe, expect, it } from 'vitest';
import { CONFIG } from '../src/config';
import { initPhysics } from '../src/sim/physics';
import { Simulation } from '../src/sim/simulation';
import { Weather } from '../src/sim/weather';
import { createTestground } from '../src/world/testground';

const run = (w: Weather, s: number, each?: () => void) => { for (let i = 0; i < s * 60; i++) { w.update(1 / 60); each?.(); } };

describe('погода', () => {
  beforeAll(initPhysics);

  it('начинается сухо, дождь занимает свою долю круга', () => {
    const w = new Weather(); w.mode = 'flow'; w.season = 'autumn';
    let wet = 0, n = 0;
    run(w, 60); expect(w.rain).toBe(0);
    run(w, CONFIG.weather.cycle * 2, () => { n++; if (w.rain > 0.5) wet++; });
    expect(wet / n).toBeGreaterThan(0.25); expect(wet / n).toBeLessThan(0.45);
  });
  it('после дождя асфальт сохнет минутами, а не сразу', () => {
    const w = new Weather(); w.mode = 'rain'; run(w, 40);
    expect(w.wet).toBe(1); expect(w.grip).toBeCloseTo(1 - CONFIG.weather.slip);
    w.mode = 'clear'; run(w, 35);
    expect(w.rain).toBe(0); expect(w.wet).toBeGreaterThan(0.5);
    run(w, 120); expect(w.grip).toBe(1);
  });
  it('зимой дождя нет, даже если он выбран', () => {
    const w = new Weather(); w.season = 'winter'; w.mode = 'rain'; w.settle(); run(w, 40);
    expect(w.rain + w.wet).toBe(0);
  });
  it('на мокром тормозной путь длиннее', () => {
    const stop = (rain: boolean): number => {
      const sim = new Simulation(createTestground()); sim.weather.mode = rain ? 'rain' : 'clear'; sim.weather.settle();
      const go = { throttle: 1, brake: 0, steer: 0, handbrake: false };
      for (let i = 0; i < 1200 && sim.car.speed < 20; i++) sim.step(go);
      const { x, z } = sim.car.pos;
      for (let i = 0; i < 600 && sim.car.speed > 0.5; i++) sim.step({ throttle: 0, brake: 1, steer: 0, handbrake: false });
      return Math.hypot(sim.car.pos.x - x, sim.car.pos.z - z);
    };
    const dry = stop(false), wet = stop(true);
    expect(wet).toBeGreaterThan(dry * 1.12); expect(wet).toBeLessThan(dry * 1.5);
  });
});
