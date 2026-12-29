import { expect, it } from 'vitest';
import { initPhysics } from '../src/sim/physics';
import { Simulation } from '../src/sim/simulation';
import type { GraphEdge } from '../src/world/format';
import { driveAll } from './helpers/autopilot';
import { loadTestCity } from './helpers/city';

/** Края подробной карты: там стоит ограждение, упереться в него правильно. */
const EDGE = { x0: -7000, z0: -750, x1: 3250, z1: 6750, near: 60 };

it('обычный седан проезжает все крутые улицы Кок-Тобе и предгорий', async () => {
  await initPhysics();
  const city = await loadTestCity(), sim = new Simulation(city);
  const steep = (e: GraphEdge): boolean => {
    for (let i = 2; i < e.line.length; i += 2) {
      const ax = e.line[i - 2]!, az = e.line[i - 1]!, dx = e.line[i]! - ax, dz = e.line[i + 1]! - az, l = Math.hypot(dx, dz), n = Math.ceil(l / 4), at = (k: number) => city.heightAt(ax + (dx * k) / n, az + (dz * k) / n);
      for (let k = 1; k <= n; k++) if (Math.abs(at(k) - at(k - 1)) / (l / n) > 0.14) return true;
    }
    return false;
  };
  // Улица за ограждением подробной карты для машины недоступна: игра возвращает на дорогу внутри.
  const inside = (e: GraphEdge): boolean => { for (let i = 0; i < e.line.length; i += 2) if (e.line[i]! < EDGE.x0 || e.line[i]! > EDGE.x1 || e.line[i + 1]! < EDGE.z0 || e.line[i + 1]! > EDGE.z1) return false; return true; };
  const r = await driveAll(sim, city.edges.filter((e) => steep(e) && inside(e)), 8, (x, z) => city.ensure(x, z, 200));
  const inner = r.troubles.filter((t) => t.x > EDGE.x0 + EDGE.near && t.x < EDGE.x1 - EDGE.near && t.z > EDGE.z0 + EDGE.near && t.z < EDGE.z1 - EDGE.near);
  console.log(`склоны: ${r.edges} участков, ${r.km.toFixed(1)} км, у края карты ${r.troubles.length - inner.length}, внутри ${inner.length}`);
  expect(r.km).toBeGreaterThan(15); expect(r.worstFall).toBeLessThan(0.3);
  expect(inner).toEqual([]);
}, 400000);
