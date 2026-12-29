import { beforeAll, describe, expect, it } from 'vitest';
import { CONFIG } from '../src/config';
import { emptyInput } from '../src/sim/car';
import { initPhysics } from '../src/sim/physics';
import { Simulation } from '../src/sim/simulation';
import { emptyWalk } from '../src/sim/walker';
import { emptyRide } from '../src/world/coaster';
import { WHEEL } from '../src/world/parkPlan';
import type { City } from '../src/world/city';
import { loadTestCity } from './helpers/city';

const breathe = () => new Promise<void>((r) => setImmediate(r));
beforeAll(initPhysics);

/** Герой стоит у посадки, машина далеко. */
async function visit(x: number, y: number, z: number): Promise<{ sim: Simulation; city: City; walk: ReturnType<typeof emptyWalk>; step: (n: number) => Promise<void> }> {
  const city = await loadTestCity(true, null, true), sim = new Simulation(city, 1), walk = emptyWalk(), drive = emptyInput();
  let k = 0;
  const step = async (n: number) => { for (let i = 0; i < n; i++) { sim.step(drive, walk); if (++k % 6 === 0) await breathe(); } };
  sim.car.teleport({ x: 2655, z: 3180, y: city.heightAt(2655, 3180), yaw: 0 }); sim.stepOut();
  sim.walker.place(x, y + 0.3, z, 0); await step(90);
  return { sim, city, walk, step };
}

describe('парк на Кок-Тобе', () => {
  it('рельсы замкнуты, лежат над землёй и не пересекаются', async () => {
    const city = await loadTestCity(false, null, true), t = city.landmarks!.park.track, { p, n } = t;
    expect(t.length).toBeGreaterThan(1000);
    let low = 9, high = 0, steep = 0;
    for (let i = 0; i < n; i++) {
      const g = p[i * 3 + 1]! - city.heightAt(p[i * 3]!, p[i * 3 + 2]!), j = (i + 1) % n;
      low = Math.min(low, g); high = Math.max(high, g); steep = Math.max(steep, Math.abs(p[j * 3 + 1]! - p[i * 3 + 1]!));
      for (let k = i + 14; k < n; k++) if (n - k + i > 14 && Math.hypot(p[i * 3]! - p[k * 3]!, p[i * 3 + 2]! - p[k * 3 + 2]!) < 1.5) expect(Math.abs(p[i * 3 + 1]! - p[k * 3 + 1]!)).toBeGreaterThan(2);
    }
    expect(low).toBeGreaterThan(0.6); expect(high).toBeLessThan(14); expect(steep).toBeLessThan(0.95);
  });

  it('площадь ровная: у фонтана, колеса и лавок нет обрывов', async () => {
    const city = await loadTestCity(false, null, true);
    let least = 1e9, most = -1e9;
    for (let x = 2676; x <= 2716; x += 5) for (let z = 3090; z <= 3165; z += 5) { const h = city.heightAt(x, z); least = Math.min(least, h); most = Math.max(most, h); }
    expect(most - least).toBeLessThan(6);
  });

  it('герой проезжает полный круг на горках и выходит на станции', async () => {
    const t = (await loadTestCity(false, null, true)).landmarks!.park.track, o = t.at(0, emptyRide());
    const { sim, walk, step } = await visit(o.x + 2.6, o.y - CONFIG.park.deck, o.z + 0.6), fair = sim.fair!;
    expect(sim.walker.grounded).toBe(true); expect(fair.near(sim.walker.pos)).toBe('coaster'); expect(sim.door()).toBe('board');
    walk.z = 1;
    let jolt = 0, last = fair.v, top = 0;
    for (let i = 0; sim.mode === 'cabin' && i < 60 * 400; i++) { await step(1); if (fair.on) { jolt = Math.max(jolt, Math.abs(fair.v - last)); last = fair.v; top = fair.top; } if (fair.climbing && !fair.fast) sim.door(); }
    expect(sim.mode).toBe('foot'); expect(fair.done).toBe('coaster');
    expect(top).toBeGreaterThan(11); expect(top).toBeLessThan(18); expect(jolt).toBeLessThan(0.35);
    walk.z = 0; await step(60);
    expect(sim.walker.grounded).toBe(true); expect(Math.hypot(sim.walker.pos.x - o.x, sim.walker.pos.z - o.z)).toBeLessThan(5);
    // Со станции можно уйти пешком наверх, к площади.
    for (const [x, z] of [[2672, 3056], [2680, 3122]] as const) { const p = sim.walker.pos; let was = 1e9; for (let i = 0; i < 90 && Math.hypot(p.x - x, p.z - z) > 3; i++) { const d = Math.hypot(p.x - x, p.z - z), stuck = was - d < 0.4; was = stuck ? 1e9 : d; /* Дерево обходим. */ Object.assign(walk, { z: 1, yaw: Math.atan2(x - p.x, z - p.z) + (stuck ? (i % 4 < 2 ? 1.3 : -1.3) : 0) }); await step(60); } expect(Math.hypot(p.x - x, p.z - z), `${x}, ${z}: ${p.x | 0}, ${p.z | 0}`).toBeLessThan(5); }
  }, 120_000);

  it('колесо обозрения поднимает и возвращает героя', async () => {
    const w = (await loadTestCity(false, null, true)).landmarks!.park.wheel, { sim, step } = await visit(WHEEL.x + Math.sin(WHEEL.yaw) * 3.2, w.floor, WHEEL.z + Math.cos(WHEEL.yaw) * 3.2), fair = sim.fair!;
    expect(fair.near(sim.walker.pos)).toBe('wheel'); expect(sim.door()).toBe('queue');
    await step(60 * 12); expect(sim.mode).toBe('cabin'); sim.door();
    let top = 0;
    for (let i = 0; sim.mode === 'cabin' && i < 60 * 60; i++) { await step(1); top = Math.max(top, fair.pose.y); }
    expect(top - w.floor).toBeGreaterThan(28); expect(sim.mode).toBe('foot'); await step(60);
    expect(sim.walker.grounded).toBe(true); expect(Math.abs(sim.walker.pos.y - w.floor)).toBeLessThan(0.3);
  }, 90_000);
});
