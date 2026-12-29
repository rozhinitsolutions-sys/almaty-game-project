import { beforeAll, describe, expect, it } from 'vitest';
import { POSE } from '../src/sim/parked';
import { initPhysics } from '../src/sim/physics';
import { Simulation } from '../src/sim/simulation';
import { loadTestCity } from './helpers/city';

const gas = { throttle: 0.6, brake: 0, steer: 0, handbrake: false }, idle = { throttle: 0, brake: 0, steer: 0, handbrake: true };
describe('припаркованные машины', () => {
  beforeAll(() => initPhysics());

  it('стоят на месте, от удара сдвигаются и не взлетают', async () => {
    const city = await loadTestCity();
    // Тимирязева, Абая, Назарбаева, двор у Тимирязева.
    let hits = 0, worst = 0, drift = 0, count = 0, live = 0;
    for (const [x, z] of [[104, 2954], [220, 2181], [333, 1115], [-520, 3190], [748, 3197]] as const) {
      await city.ensure(x, z, 200);
      const sim = new Simulation(city), parked = sim.parkedCars!, pose = city.nearestRoadPose(x, z, 0, { x: 0, y: 0, z: 0, yaw: 0 });
      sim.car.teleport(pose);
      for (let i = 0; i < 300; i++) sim.step(idle);
      live += parked.active;
      const each = (use: (dx: number, dy: number) => void) => { for (const t of parked.tiles) for (let i = 0; i < t.n; i++) { const o = i * POSE; use(Math.hypot(t.pose[o]! - t.home[o]!, t.pose[o + 2]! - t.home[o + 2]!), t.pose[o + 1]! - city.heightAt(t.pose[o]!, t.pose[o + 2]!)); } };
      each((d) => { drift = Math.max(drift, d); count++; });
      // Таран каждой из ближних машин по очереди.
      const targets = parked.tiles.flatMap((t) => Array.from({ length: t.n }, (_, i) => ({ t, i, o: i * POSE }))).filter(({ t, o }) => Math.hypot(t.pose[o]! - pose.x, t.pose[o + 2]! - pose.z) < 40).slice(0, 6);
      for (const { t, i, o } of targets) {
        if (t.moved[i]) continue;
        // С какой стороны есть разгон, заранее неизвестно: за машиной может быть стена или дерево.
        for (const turn of [0.35, -0.35, Math.PI + 0.35, Math.PI - 0.35]) {
          if (t.moved[i]) break;
          const yaw = t.yaw[i]! + turn, bx = t.pose[o]! - Math.sin(yaw) * 9, bz = t.pose[o + 2]! - Math.cos(yaw) * 9;
          parked.clear(bx, bz, 4);
          sim.car.teleport({ x: bx, y: city.heightAt(bx, bz), z: bz, yaw });
          sim.car.body.setLinvel({ x: Math.sin(yaw) * 14, y: 0, z: Math.cos(yaw) * 14 }, true);
          for (let s = 0; s < 150; s++) { sim.step(gas); each((_, y) => { worst = Math.max(worst, y); }); }
        }
        if (t.moved[i]) hits++;
      }
    }
    console.log(`машин рядом ${count}, с телом ${live}, сползли сами на ${drift.toFixed(3)} м, сдвинуто таранов ${hits}, выше всего подскочила на ${worst.toFixed(2)} м`);
    expect(live).toBeGreaterThan(60);
    expect(drift).toBeLessThan(0.05);
    expect(hits).toBeGreaterThan(8);
    expect(worst).toBeLessThan(1.6);
  }, 60000);
});
