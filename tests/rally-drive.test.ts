import { beforeAll, describe, expect, it } from 'vitest';
import { CONFIG } from '../src/config';
import { emptyInput } from '../src/sim/car';
import { initPhysics } from '../src/sim/physics';
import { Simulation } from '../src/sim/simulation';
import { Cabby } from './helpers/cab';
import { loadTestCity } from './helpers/city';

const breathe = () => new Promise<void>((r) => setImmediate(r)), C = CONFIG.rally;
beforeAll(initPhysics);

describe('трассы гонок', () => {
  it('на каждой все места решётки на асфальте, и робот доезжает до финиша', async () => {
    const city = await loadTestCity(true, null, true), sim = new Simulation(city, 1), rally = sim.rally!, bot = new Cabby(sim, 21), idle = emptyInput();
    const inner = rally as unknown as { lay(i: number): boolean; slot: number; startAt: number; enter(h: number, n: number): void };
    for (let i = 0; i < C.courses.length; i++) {
      const { title } = C.courses[i]!, pose = { x: 0, y: 0, z: 0, yaw: 0 }, bad: string[] = [];
      expect(inner.lay(i)).toBe(true);
      for (let k = CONFIG.online.most; k >= 0; k--) {
        inner.slot = k; rally.grid(pose);
        if (k === CONFIG.online.most) await city.ensure(pose.x, pose.z, 250);
        sim.restart(pose, true);
        for (let n = 0; n < 40; n++) { sim.step(idle); if (n % 10 === 0) await breathe(); }
        const on = sim.car.wheels.map((w) => w.surface);
        if (on.some((s) => s !== 'asphalt')) bad.push(`${k}: ${on.join()}`);
      }
      expect(bad, title).toEqual([]);
      // Едем одни: старт прямо сейчас.
      inner.enter(1, i + 1); rally.moving = true; rally.arrive();
      sim.friends.sync(1000); inner.startAt = sim.friends.clock; rally.phase = 'count'; rally.count = 0;
      let steps = 0;
      while (rally.on && steps < 60 * 900) { sim.step(bot.drive()); if (++steps % 6 === 0) await breathe(); }
      console.log(`${title}: ${(steps / 60).toFixed(0)} с, назад ${bot.backs}`);
      expect(rally.finish, `${title}: остановился на ${rally.done.toFixed(0)} м ${rally.broken}`).toBeGreaterThan(60);
      expect(bot.backs, title).toBe(0);
    }
  }, 400_000);
});
