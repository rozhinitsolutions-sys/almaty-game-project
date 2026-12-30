import { beforeAll, describe, expect, it } from 'vitest';
import { CONFIG } from '../../src/config';
import { emptyInput } from '../../src/sim/car';
import { initPhysics } from '../../src/sim/physics';
import { Simulation } from '../../src/sim/simulation';
import { Cabby } from './cab';
import { loadTestCity } from './city';

const breathe = () => new Promise<void>((r) => setImmediate(r)), C = CONFIG.rally;
/** Робот проезжает трассы с номерами из part: набор поделён на файлы, чтобы они шли одновременно. */
export function driveCourses(part: (i: number) => boolean): void {
beforeAll(initPhysics);

describe('трассы гонок', () => {
  it('на каждой все места решётки на асфальте, и робот доезжает до финиша', async () => {
    const city = await loadTestCity(true, null, true), sim = new Simulation(city, 1), rally = sim.rally!, bot = new Cabby(sim, 21), idle = emptyInput();
    const inner = rally as unknown as { lay(i: number): boolean; slot: number };
    for (let i = 0; i < C.courses.length; i++) {
      if (!part(i)) continue;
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
      // Едем одни, на время: тот же заезд, что в меню.
      rally.phase = 'idle'; expect(rally.solo(i)).toBe(true); expect(rally.shared).toBeNull();
      rally.travel = false; rally.moving = true; rally.grid(pose); sim.restart(pose, true); rally.arrive();
      let steps = 0;
      while (rally.on && steps < 60 * 900) { sim.step(bot.drive()); if (++steps % 6 === 0) await breathe(); }
      console.log(`${title}: ${(rally.length / 1000).toFixed(1)} км, ${rally.finish.toFixed(0)} с, назад ${bot.backs}, золото ${rally.par(0).toFixed(0)}, бронза ${rally.par(2).toFixed(0)}`);
      expect(rally.finish, `${title}: остановился на ${rally.done.toFixed(0)} м ${rally.broken}`).toBeGreaterThan(60);
      expect(bot.backs, title).toBe(0); bot.backs = 0;
      for (let k = 0; k < 60 * (C.settle + 1); k++) sim.step(idle);
      expect(rally.records[i]!.time, title).toBeCloseTo(rally.finish, 3);
    }
  }, 400_000);
});
}
