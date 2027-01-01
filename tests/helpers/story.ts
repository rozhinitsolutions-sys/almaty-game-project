import { beforeAll, expect, it } from 'vitest';
import type { CarId } from '../../src/config';
import { MISSIONS } from '../../src/sim/missionPlans';
import { initPhysics } from '../../src/sim/physics';
import { Simulation } from '../../src/sim/simulation';
import type { City } from '../../src/world/city';
import { loadTestCity } from './city';
import { Hero } from './hero';

/** Робот проходит миссии от начала до конца в живом городе. Номер миссии, машина, скорость, м/с. */
export function playAll(rows: readonly (readonly [number, CarId, number])[]): void {
  let city: City;
  beforeAll(async () => { await initPhysics(); city = await loadTestCity(true, null, true); }, 60000);
  for (const [i, car, top] of rows) it(`«${MISSIONS[i]!.title}» проходится`, async () => {
    const sim = new Simulation(city, 3), m = sim.missions!, h = new Hero(sim, top);
    sim.career!.begin(); sim.career!.recall(car, [], false); sim.onFoot = false;
    const ok = await h.play(i, 600, 4), r = m.result;
    expect(ok, h.log.join('\n')).toBe(true);
    console.log(`${MISSIONS[i]!.title}: ${r!.stars}★, ${r!.time.toFixed(0)} с, ударов ${r!.hits}`);
    // Короткие: ни одна не затягивается.
    expect(r!.time).toBeLessThan(480);
    m.close(); expect(sim.busy || sim.theft!.hot !== null || sim.police!.chasing).toBe(sim.theft!.hot !== null || sim.police!.chasing);
  }, 240000);
}
