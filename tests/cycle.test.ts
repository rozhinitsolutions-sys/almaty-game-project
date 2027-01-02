import { beforeAll, describe, expect, it } from 'vitest';
import { CONFIG } from '../src/config';
import { BICYCLE, Cycle, SCOOTER, type CycleKind } from '../src/sim/cycle';
import { packState, parseState } from '../src/sim/friends';
import { initPhysics } from '../src/sim/physics';
import { Simulation } from '../src/sim/simulation';
import { emptyWalk } from '../src/sim/walker';
import type { City } from '../src/world/city';
import { loadTestCity } from './helpers/city';

const STILL = { throttle: 0, brake: 0, steer: 0, handbrake: false }, DT = CONFIG.sim.step;
const ride = (kind: CycleKind, slope: number, run: boolean, seconds: number, v = 0): Cycle => {
  const c = new Cycle(); c.start(kind); c.v = v;
  for (let i = 0; i < seconds * 60; i++) c.step({ ...emptyWalk(), z: 1, run }, slope, false, true, DT);
  return c;
};

describe('два колеса', () => {
  it('велосипед едет как настоящий: по ровному около 25–30, в гору медленно, с горы быстро', () => {
    const flat = ride(BICYCLE, 0, false, 40).v * 3.6, sprint = ride(BICYCLE, 0, true, 40).v * 3.6, up = ride(BICYCLE, 0.06, false, 40).v * 3.6, down = ride(BICYCLE, -0.05, false, 40).v * 3.6;
    expect(flat).toBeGreaterThan(22); expect(flat).toBeLessThan(34);
    expect(sprint).toBeGreaterThan(flat + 6); expect(sprint).toBeLessThan(52);
    expect(up).toBeGreaterThan(8); expect(up).toBeLessThan(20);
    expect(down).toBeGreaterThan(38); expect(down).toBeLessThan(75);
  });
  it('самокат держит 25 км/ч и не разгоняется с горы', () => {
    for (const slope of [0, -0.05]) { const v = ride(SCOOTER, slope, true, 30).v * 3.6; expect(v).toBeGreaterThan(22); expect(v).toBeLessThan(27.5); }
    expect(ride(SCOOTER, 0.06, false, 30).v * 3.6).toBeGreaterThan(10);
  });
  it('тормозит за разумный путь, стоит на склоне и наклоняется в поворот', () => {
    const c = new Cycle(); c.start(BICYCLE); c.v = 7; let s = 0;
    for (let i = 0; i < 240 && c.v > 0.1; i++) { c.step({ ...emptyWalk(), z: -1 }, 0, false, true, DT); s += c.v * DT; }
    expect(s).toBeGreaterThan(3); expect(s).toBeLessThan(8);
    const q = new Cycle(); q.start(BICYCLE);
    for (let i = 0; i < 120; i++) q.step(emptyWalk(), -0.06, false, true, DT);
    expect(Math.abs(q.v)).toBeLessThan(0.05);
    const t = new Cycle(); t.start(BICYCLE); t.v = 6; let yaw = 0;
    for (let i = 0; i < 90; i++) { t.step({ ...emptyWalk(), x: -1, z: 0.5 }, 0, false, true, DT); yaw += t.turn; }
    expect(yaw).toBeGreaterThan(0.5); expect(t.lean).toBeGreaterThan(0.2); expect(t.lean).toBeLessThan(0.62);
  });
});

describe('велосипед в городе', () => {
  let city: City;
  beforeAll(async () => { await initPhysics(); city = await loadTestCity(); await city.ensure(city.spawn.x, city.spawn.z, 200); }, 30000);
  const start = () => { const sim = new Simulation(city); sim.stepOut(); for (let i = 0; i < 60; i++) sim.step(STILL); return sim; };

  it('сел, поехал, слез: велосипед стоит рядом, и его берут снова', () => {
    const sim = start(), w = sim.walker, from = { ...w.pos };
    expect(sim.mount(BICYCLE)).toBe(true); w.yaw = city.spawn.yaw;
    let top = 0;
    for (let i = 0; i < 240; i++) { sim.step(STILL, { ...emptyWalk(), z: 1, yaw: 0 }); top = Math.max(top, w.cycle.v); }
    expect(Math.hypot(w.pos.x - from.x, w.pos.z - from.z)).toBeGreaterThan(8); expect(top).toBeGreaterThan(3.5);
    for (let i = 0; i < 180; i++) sim.step(STILL, { ...emptyWalk(), z: w.cycle.v > 0.1 ? -1 : 0, yaw: 0 });
    expect(sim.door()).toBe('off'); expect(w.mount).toBe(0); expect(sim.cycle.kind).toBe(BICYCLE);
    for (let i = 0; i < 30; i++) sim.step(STILL);
    expect(sim.cycleNear()).toBe(BICYCLE); expect(sim.door()).toBe('cycle'); expect(w.mount).toBe(BICYCLE); expect(sim.cycle.kind).toBe(0);
  });
  it('удар на скорости роняет седока, велосипед лежит рядом', () => {
    const sim = start(), w = sim.walker;
    sim.mount(BICYCLE); w.cycle.v = 7; w.tumble(w.yaw, 4);
    for (let i = 0; i < 10; i++) sim.step(STILL);
    expect(w.mount).toBe(0); expect(w.down).toBeGreaterThan(0); expect(sim.cycle.lying).toBe(true);
    for (let i = 0; i < 240; i++) sim.step(STILL);
    expect(w.down).toBeLessThanOrEqual(0);
  });
  it('друг видит, на чём мы едем, а чужие числа проверяются', () => {
    const base = { t: 1, j: 1, name: 'А', woman: false, mode: 1, car: 'cab' as const, paint: 1, flags: 0, pose: new Float32Array([0, 0, 0, 0, 0, 0, 1, 0, 0, 0, 0, 0]), body: new Float32Array(8), said: 0, phrase: 0, best: 0, host: 0, seat: 0, hours: 1, rain: 0, race: null, ride: 2 };
    const raw = packState(base);
    expect(parseState(raw)!.ride).toBe(2); expect(parseState({ ...raw, z: 77 })!.ride).toBe(2); expect(parseState({ ...raw, z: 'x' })!.ride).toBe(0);
  });
});
