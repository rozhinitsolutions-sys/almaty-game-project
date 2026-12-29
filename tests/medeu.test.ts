import { beforeAll, describe, expect, it } from 'vitest';
import { initPhysics } from '../src/sim/physics';
import { Simulation } from '../src/sim/simulation';
import { driveAll } from './helpers/autopilot';
import { loadTestCity } from './helpers/city';
import { gorgeEdges } from './helpers/gorge';

describe('Дорога на Медеу', () => {
  beforeAll(initPhysics);

  it('рельеф сходится на краях и лежит ниже полотна', async () => {
    const city = await loadTestCity(false, null, true), g = city.gorge!, land = city.files.land!;
    let worst = 0, above = -Infinity;
    for (let c = 0; c < g.ids.length; c++) {
      const x0 = g.cornerX(c), z0 = g.cornerZ(c);
      for (const [dx, dz] of [[-1, 0], [1, 0], [0, -1], [0, 1]] as const) {
        const ex = x0 + 25 + dx * 25, ez = z0 + 25 + dz * 25;
        if (g.cellAt(ex + dx, ez + dz) >= 0 || city.inside(ex + dx, ez + dz, -30)) continue;
        for (let t = -25; t <= 25; t += 5) { const x = ex + dz * t, z = ez + dx * t; worst = Math.max(worst, Math.abs(g.heightIn(c, x, z) - land.coarseAt(x, z))); }
      }
    }
    for (const w of g.ways) for (let i = 4; i < w.n; i++) { const o = (w.from + i) * 3, x = g.points[o]!, z = g.points[o + 2]!; above = Math.max(above, land.heightAt(x, z) - g.points[o + 1]!); }
    expect(worst).toBeLessThan(0.08);
    expect(above).toBeLessThan(-0.05);
  }, 60_000);

  it('автопилот доезжает из города до плотины и спускается обратно', async () => {
    const city = await loadTestCity(false, null, true), sim = new Simulation(city);
    const report = await driveAll(sim, gorgeEdges(city).slice(0, 3), 21, async (x, z) => { if (city.inside(x, z, -200)) await city.ensure(x, z, 150); });
    console.log('Медеу:', report.km.toFixed(1), 'км, бед', report.troubles.length, 'глубже всего', report.worstFall.toFixed(2), JSON.stringify(report.troubles));
    expect(report.edges).toBe(3);
    expect(report.troubles).toEqual([]);
  }, 300_000);
});
