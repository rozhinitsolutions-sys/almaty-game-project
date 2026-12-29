import { beforeAll, describe, expect, it } from 'vitest';
import { initPhysics } from '../src/sim/physics';
import { Simulation } from '../src/sim/simulation';
import { emptyWalk } from '../src/sim/walker';
import type { City } from '../src/world/city';
import { footPart } from '../src/world/footbridges';
import { loadTestCity } from './helpers/city';

const STILL = { throttle: 0, brake: 0, steer: 0, handbrake: true };
let city: City;
beforeAll(async () => { await initPhysics(); city = await loadTestCity(false); }, 60_000);

describe('Надземные переходы', () => {
  it('под пролётом проходит грузовик, лестницы стоят на земле и не круче настоящих', () => {
    const list = city.files.index.foot!;
    expect(list.length).toBeGreaterThan(15);
    for (const { p, span } of list) {
      for (const i of [0, p.length / 3 - 1]) expect(Math.abs(p[i * 3 + 2]! - city.terrainAt(p[i * 3]!, p[i * 3 + 1]!))).toBeLessThan(0.3);
      for (let i = 1; i < p.length / 3; i++) {
        const l = Math.hypot(p[i * 3]! - p[i * 3 - 3]!, p[i * 3 + 1]! - p[i * 3 - 2]!), rise = p[i * 3 + 2]! - p[i * 3 - 1]!;
        expect(Math.abs(rise) / l).toBeLessThan(0.75);
        if (i <= span[0] || i > span[1]) continue;
        for (let t = 0; t <= 1; t += 0.05) expect(p[i * 3 - 1]! + rise * t - city.terrainAt(p[i * 3 - 3]! + (p[i * 3]! - p[i * 3 - 3]!) * t, p[i * 3 - 2]! + (p[i * 3 + 1]! - p[i * 3 - 2]!) * t)).toBeGreaterThan(5.4);
      }
    }
  });

  it('пол, скат и ступени смотрят вверх', () => {
    for (const d of city.files.index.foot!) { const part = footPart(d); for (const m of [part.road, part.ramp!]) for (let i = 1; i < m.normal.length; i += 3) expect(m.normal[i]).toBeGreaterThan(0.7); }
  });

  it('герой поднимается по лестнице, проходит мост и спускается', async () => {
    const sim = new Simulation(city), bad: string[] = [];
    for (const [k, { p, span }] of city.files.index.foot!.entries()) {
      const pts: [number, number][] = [];
      for (let i = 0; i < p.length; i += 3) pts.push([p[i]!, p[i + 1]!]);
      await city.ensure(pts[0]![0], pts[0]![1], 200);
      const [a, b] = [pts[0]!, pts[1]!], l = Math.hypot(b[0] - a[0], b[1] - a[1]), x = a[0] - ((b[0] - a[0]) / l) * 0.8, z = a[1] - ((b[1] - a[1]) / l) * 0.8;
      const pose = city.nearestRoadPose(x, z, 0, { x: 0, y: 0, z: 0, yaw: 0 });
      sim.car.teleport(pose); sim.physics.stream(x, z);
      for (let i = 0; i < 40; i++) sim.physics.stream(x, z);
      if (!sim.onFoot) sim.stepOut();
      sim.walker.place(x, city.terrainAt(x, z) + 0.25, z, 0);
      let i = 1, steps = 0, high = false;
      while (i < pts.length && steps < 60 * 90) {
        const t = pts[i]!, dx = t[0] - sim.walker.pos.x, dz = t[1] - sim.walker.pos.z;
        if (Math.hypot(dx, dz) < 0.7) { if (i === span[1] && Math.abs(sim.walker.pos.y - p[i * 3 + 2]!) < 0.6) high = true; i++; continue; }
        sim.step(STILL, { ...emptyWalk(), z: 1, run: true, yaw: Math.atan2(dx, dz) });
        if (++steps % 60 === 0) await city.ensure(sim.walker.pos.x, sim.walker.pos.z, 200);
      }
      if (i < pts.length || !high) bad.push(`${k} (${pts[span[0]]!.map(Math.round)}): точка ${i} из ${pts.length}, наверху ${high}, высота ${(sim.walker.pos.y - city.terrainAt(sim.walker.pos.x, sim.walker.pos.z)).toFixed(1)}`);
    }
    expect(bad).toEqual([]);
  }, 200_000);
});
