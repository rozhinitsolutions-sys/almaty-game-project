import { expect, it } from 'vitest';
import { initPhysics } from '../src/sim/physics';
import { Simulation } from '../src/sim/simulation';
import type { GraphEdge } from '../src/world/format';
import { driveAll } from './helpers/autopilot';
import { loadTestCity } from './helpers/city';

/** Полоса, добавленная на юг: раньше Розыбакиева и Аль-Фараби обрывались у торгового центра на z 6750. */
const STRIP = { x0: -6900, x1: 3150, z0: 6700, z1: 7690 };

it('Розыбакиева, Аль-Фараби и соседние улицы не обрываются у торгового центра, седан проезжает их до края', async () => {
  await initPhysics();
  const city = await loadTestCity(), sim = new Simulation(city);
  const inside = (e: GraphEdge): boolean => { for (let i = 0; i < e.line.length; i += 2) { const x = e.line[i]!, z = e.line[i + 1]!; if (x < STRIP.x0 || x > STRIP.x1 || z < STRIP.z0 || z > STRIP.z1) return false; } return true; };
  const south = (name: RegExp): number => Math.max(...city.edges.filter((e) => name.test(e.name ?? '')).flatMap((e) => e.line.filter((_, i) => i % 2 === 1)));
  expect(south(/Розыбакиева/)).toBeGreaterThan(7400);
  expect(south(/Аль-Фараби/)).toBeGreaterThan(7400);
  const edges = city.edges.filter((e) => inside(e) && !!e.name);
  const r = await driveAll(sim, edges, 8, (x, z) => city.ensure(x, z, 200));
  console.log(`юг: ${r.edges} участков, ${r.km.toFixed(1)} км, помех ${r.troubles.length}`, JSON.stringify(r.troubles.slice(0, 12)));
  expect(r.km).toBeGreaterThan(15); expect(r.worstFall).toBeLessThan(0.3);
  expect(r.troubles).toEqual([]);
}, 400000);
