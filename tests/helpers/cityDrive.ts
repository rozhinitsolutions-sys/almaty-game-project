import { expect } from 'vitest';
import { initPhysics } from '../../src/sim/physics';
import { Simulation } from '../../src/sim/simulation';
import type { GraphEdge } from '../../src/world/format';
import { driveAll } from './autopilot';
import { loadTestCity } from './city';

/** Квартал проезжается целиком, вместе с дворами: без провалов, невидимых стен и мест, где застревают. */
export async function driveCore(title: string, speed: number, pick: (e: GraphEdge) => boolean, half = 500): Promise<void> {
  await initPhysics();
  const city = await loadTestCity();
  const sim = new Simulation(city);
  const edges = city.edges.filter((e) => (half === Infinity || e.line.every((v) => Math.abs(v) < half)) && pick(e));
  const r = await driveAll(sim, edges, speed, (x, z) => city.ensure(x, z, 150));
  console.log(`${title}: ${r.edges} участков, ${r.km.toFixed(1)} км, проблем ${r.troubles.length}`);
  expect(r.troubles).toEqual([]);
  expect(r.worstFall).toBeLessThan(0.3);
  expect(r.edges).toBe(edges.length);
}

/** Дворы и заезды в прямоугольнике карты. */
export const driveYards = (title: string, x0: number, z0: number, x1: number, z1: number): Promise<void> =>
  driveCore(title, 6, (e) => { if (e.rank !== 4) return false; for (let i = 0; i < e.line.length; i += 2) if (e.line[i]! <= x0 || e.line[i]! >= x1 || e.line[i + 1]! <= z0 || e.line[i + 1]! >= z1) return false; return true; }, Infinity);
