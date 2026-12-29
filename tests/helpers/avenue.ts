import { expect } from 'vitest';
import { initPhysics } from '../../src/sim/physics';
import { Simulation } from '../../src/sim/simulation';
import { TILE, type GraphEdge } from '../../src/world/format';
import { driveAll } from './autopilot';
import { loadTestCity } from './city';

/** Проспект проезжается целиком, в обе стороны. */
export async function driveAvenue(title: string, name: RegExp): Promise<void> {
  await initPhysics();
  const city = await loadTestCity(), sim = new Simulation(city), d = city.files.index.detail;
  // За краем подробной карты игра возвращает машину назад, поэтому улица обрезается по границе, где стоят блоки.
  const inside = (x: number, z: number) => Math.min(x - d.x0 * TILE, (d.x1 + 1) * TILE - x, z - d.z0 * TILE, (d.z1 + 1) * TILE - z) > 35;
  const edges: GraphEdge[] = [];
  for (const e of city.edges) {
    if (!name.test(e.name ?? '')) continue;
    let run: number[] = [], best: number[] = [];
    for (let i = 0; i < e.line.length; i += 2) {
      if (inside(e.line[i]!, e.line[i + 1]!)) run.push(e.line[i]!, e.line[i + 1]!); else run = [];
      if (run.length > best.length) best = [...run];
    }
    if (best.length >= 4) edges.push({ ...e, line: best as unknown as GraphEdge['line'] });
  }
  const r = await driveAll(sim, edges, 15, (x, z) => city.ensure(x, z, 150));
  console.log(`${title}: ${r.edges} участков, ${r.km.toFixed(1)} км, проблем ${r.troubles.length}`);
  expect(r.km).toBeGreaterThan(2);
  expect(r.troubles).toEqual([]);
  expect(r.worstFall).toBeLessThan(0.3);
}
