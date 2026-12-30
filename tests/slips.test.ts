import { expect, it } from 'vitest';
import { initPhysics } from '../src/sim/physics';
import { Simulation } from '../src/sim/simulation';
import { driveAll } from './helpers/autopilot';
import { loadTestCity } from './helpers/city';

/** Съезды, которые идут вплотную к насыпи: Тимирязева с двух концов, Восточная объездная, Емцова. */
const SPOTS: [string, number, number][] = [['Тимирязева, запад', -600, 3310], ['Тимирязева, восток', -412, 3212], ['Восточная объездная', 1700, 3637], ['Емцова', -6764, -1]];
it('съезды у насыпей без уступов: седан проезжает их все', async () => {
  await initPhysics();
  const city = await loadTestCity();
  for (const [name, x, z] of SPOTS) {
    const sim = new Simulation(city);
    await city.ensure(x, z, 250);
    const near = city.edges.filter((e) => { for (let i = 0; i < e.line.length; i += 2) if (Math.hypot(e.line[i]! - x, e.line[i + 1]! - z) < 40) return true; return false; });
    expect(near.length).toBeGreaterThan(1);
    let km = 0;
    // Каждый участок отдельно: проверяем полотно, а не разворот робота на перекрёстке.
    for (const e of near) { const r = await driveAll(sim, [e], 10, (px, pz) => city.ensure(px, pz, 200)); km += r.km; expect(r.troubles, name).toEqual([]); expect(r.worstFall).toBeLessThan(0.3); }
    console.log(`${name}: ${near.length} участков, ${km.toFixed(2)} км`);
  }
}, 120_000);
