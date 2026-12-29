import { beforeAll, describe, expect, it } from 'vitest';
import { CONFIG } from '../src/config';
import { emptyInput } from '../src/sim/car';
import { initPhysics } from '../src/sim/physics';
import { Simulation } from '../src/sim/simulation';
import { emptyWalk } from '../src/sim/walker';
import { CABLE } from '../src/world/cableway';
import { VIEW } from '../src/world/landmarks';
import { loadTestCity } from './helpers/city';

const breathe = () => new Promise<void>((r) => setImmediate(r));
beforeAll(initPhysics);

describe('канатка на Кок-Тобе', () => {
  it('поднимает героя наверх, со смотровой он прыгает и садится живым', { timeout: 200000 }, async () => {
    const city = await loadTestCity(true, null, true), sim = new Simulation(city, 1), drive = emptyInput(), walk = emptyWalk(), { walker } = sim, way = city.landmarks!.way;
    let time = 0;
    const step = async () => { sim.step(drive, walk); time += CONFIG.sim.step; if (Math.round(time * 60) % 6 === 0) await breathe(); };
    /** Идёт к точке, упёршись — подпрыгивает. */
    const go = async (x: number, z: number, near: number, limit = 40) => {
      const t = time;
      while (Math.hypot(x - walker.pos.x, z - walker.pos.z) > near && time - t < limit && sim.mode === 'foot') { walk.yaw = Math.atan2(x - walker.pos.x, z - walker.pos.z); walk.z = 1; await step(); }
      walk.z = 0; walk.run = false;
      return Math.hypot(x - walker.pos.x, z - walker.pos.z);
    };
    // Машину ставим у нижней станции, подходим к ступеням сбоку и поднимаемся на платформу.
    const lx = way.dx, lz = way.dz, side = (u: number, v: number, k = 0): [number, number] => { const s = k ? -1 : 1, at = k ? CABLE.high : CABLE.low; return [at.x + lx * s * v + lz * s * u, at.z + lz * s * v - lx * s * u]; };
    const [ax, az] = side(18, 8.9);
    const [cx, cz] = side(40, 8);
    sim.car.teleport({ x: cx, z: cz, y: city.heightAt(cx, cz), yaw: 0 });
    for (let i = 0; i < 60; i++) await step();
    sim.stepOut(); walker.place(ax, city.heightAt(ax, az) + 0.3, az, 0);
    for (let i = 0; i < 60; i++) await step();
    expect(await go(...side(6, 8.6), 0.8)).toBeLessThan(1); expect(await go(...side(5.6, 5.5), 0.8)).toBeLessThan(1);
    expect(sim.cable!.station(walker.pos)).toBe(0);
    expect(sim.door()).toBe('queue');
    let waited = 0;
    while (sim.mode === 'foot' && waited < 60) { await step(); waited += CONFIG.sim.step; }
    expect(sim.mode).toBe('cabin');
    // Кабинка не проходит сквозь землю и дома, поездка не прыгает.
    let low = Infinity, jump = 0, top = -Infinity;
    const start = time, p = sim.cable!.pose;
    let was = { ...p };
    for (let i = 0; sim.mode === 'cabin' && i < 60 * 320; i++) {
      if (i === 1200) expect(sim.door()).toBe('hurry');
      await step();
      if (sim.mode !== 'cabin') break;
      if (sim.cable!.share > 0.03 && sim.cable!.share < 0.97) low = Math.min(low, p.y - sim.air!.roof(p.x, p.z), p.y - city.heightAt(p.x, p.z));
      jump = Math.max(jump, Math.hypot(p.x - was.x, p.y - was.y, p.z - was.z)); top = Math.max(top, p.y); was = { ...p };
    }
    const ride = time - start;
    expect(sim.mode).toBe('foot'); expect(low).toBeGreaterThan(2.2); expect(jump).toBeLessThan(1); expect(sim.arrived).toBe(1);
    for (let i = 0; i < 60; i++) await step();
    expect(sim.cable!.station(walker.pos)).toBe(1); expect(walker.grounded).toBe(true);
    // Со станции по ступеням на смотровую, оттуда на помост.
    const s = Math.sin(VIEW.jump), c = Math.cos(VIEW.jump), pad = (v: number): [number, number] => [VIEW.x + s * v, VIEW.z + c * v];
    await go(...side(-5.2, 9.5, 1), 0.7); expect(await go(...side(-5.2, 24, 1), 1)).toBeLessThan(1.1);
    const steps = pad(-VIEW.r - 4);
    expect(await go(...steps, 2)).toBeLessThan(2.1); expect(await go(...pad(-8), 1.5)).toBeLessThan(1.6); expect(await go(...pad(VIEW.r + 4), 1.2)).toBeLessThan(1.3);
    expect(sim.atEdge()).toBe(true); expect(sim.door()).toBe('soar'); expect(sim.mode).toBe('fall');
    const from = time, x0 = walker.pos.x, z0 = walker.pos.z, { chute } = sim;
    while (sim.mode === 'fall' && time - from < 500) { walk.z = chute!.height < 12 ? -1 : 0; await step(); }
    expect(sim.mode).toBe('foot'); expect(walker.down).toBeLessThanOrEqual(0);
    console.log(`кабинка подошла за ${waited.toFixed(0)} с, ехали ${ride.toFixed(0)} с, наименьшая высота над землёй и крышами ${low.toFixed(1)} м, летел ${(time - from).toFixed(0)} с, ${Math.hypot(walker.pos.x - x0, walker.pos.z - z0).toFixed(0)} м`);
  });
});
