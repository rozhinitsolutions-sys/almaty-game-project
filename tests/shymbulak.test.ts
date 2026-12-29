import { beforeAll, describe, expect, it } from 'vitest';
import { CONFIG } from '../src/config';
import { emptyInput } from '../src/sim/car';
import { initPhysics } from '../src/sim/physics';
import { Simulation } from '../src/sim/simulation';
import { emptyWalk } from '../src/sim/walker';
import { driveAll } from './helpers/autopilot';
import { loadTestCity } from './helpers/city';
import { gorgeEdges } from './helpers/gorge';

const breathe = () => new Promise<void>((r) => setImmediate(r));
beforeAll(initPhysics);

describe('Шымбулак', () => {
  it('автопилот поднимается от плотины до верхней стоянки и спускается', async () => {
    const city = await loadTestCity(false, null, true), sim = new Simulation(city);
    const report = await driveAll(sim, gorgeEdges(city).slice(3), 14, async () => {});
    expect(report.km).toBeGreaterThan(4.5);
    expect(report.troubles).toEqual([]);
  }, 300_000);

  it('навигатор ведёт из города до самого верха', async () => {
    const city = await loadTestCity(true, null, true), sim = new Simulation(city, 1), guide = sim.guide!;
    for (const id of ['shymbulak', 'gondola']) expect(guide.lead(guide.places.find((p) => p.id === id)!)).toBe(true);
    guide.lead(guide.places.find((p) => p.id === 'shymbulak')!);
    expect(guide.route.total).toBeGreaterThan(17000); expect(guide.route.total).toBeLessThan(28000);
  }, 60_000);

  for (const n of [1, 2]) it(`канатка ${n === 1 ? 'Медеу — Шымбулак' : 'на 2850 метров'} довозит целым`, async () => {
    const city = await loadTestCity(true, null, true), sim = new Simulation(city, 1), drive = emptyInput(), walk = emptyWalk(), { walker } = sim, way = city.landmarks!.ways[n]!, { low, high } = way.spec;
    let steps = 0;
    const step = async () => { sim.step(drive, walk); if (++steps % 6 === 0) await breathe(); };
    sim.car.teleport({ x: low.x + 60, z: low.z, y: city.heightAt(low.x + 60, low.z), yaw: 0 }); sim.stepOut();
    walker.place(low.x + way.dx * 5.5, way.decks[0] + 0.3, low.z + way.dz * 5.5, 0);
    for (let i = 0; i < 60; i++) await step();
    expect(walker.grounded).toBe(true); expect(sim.cable!.way.spec.name).toBe(way.spec.name); expect(sim.door()).toBe('queue');
    for (let i = 0; sim.mode === 'foot' && i < 60 * 60; i++) await step();
    expect(sim.mode).toBe('cabin'); sim.door();
    let least = Infinity;
    const p = sim.cable!.pose;
    for (let i = 0; sim.mode === 'cabin' && i < 60 * 400; i++) { await step(); if (sim.mode === 'cabin' && sim.cable!.share > 0.03 && sim.cable!.share < 0.97) { const h = Math.min(p.y - sim.air!.roof(p.x, p.z), p.y - city.heightAt(p.x, p.z)); least = Math.min(least, h); } }
    expect(sim.mode).toBe('foot'); expect(least).toBeGreaterThan(2);
    for (let i = 0; i < 60; i++) await step();
    expect(walker.grounded).toBe(true); expect(Math.hypot(walker.pos.x - high.x, walker.pos.z - high.z)).toBeLessThan(CONFIG.cable.reach);
    // По ступеням на землю.
    walk.yaw = Math.atan2(-way.dx, -way.dz); walk.z = 1;
    for (let i = 0; i < 60 * 9; i++) await step();
    expect(walker.grounded).toBe(true); expect(Math.abs(walker.pos.y - city.heightAt(walker.pos.x, walker.pos.z))).toBeLessThan(0.4);
  }, 200_000);
});
