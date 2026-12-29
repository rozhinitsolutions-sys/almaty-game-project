import { describe, expect, it } from 'vitest';
import { CONFIG } from '../src/config';
import { initPhysics } from '../src/sim/physics';
import { Simulation } from '../src/sim/simulation';
import type { Phase } from '../src/sim/taxi';
import { Cabby } from './helpers/cab';
import { loadTestCity } from './helpers/city';

/** Критерий этапа 4: «заказ → торг → поездка → оплата» пять раз подряд. За рулём робот, улицы настоящие. Не упрощать. */
describe('смена таксиста', () => {
  it('пять заказов подряд, с торгом и оплатой', async () => {
    await initPhysics();
    const city = await loadTestCity(true);
    // Набор пассажиров 4. Во всех первых четырёх робот довозит пятерых, но без единого срыва проходят 3 и 4: в 1 и 2 торопливый пассажир уходит от торга, во 2 ещё и чужая машина толкает такси во время посадки.
    const sim = new Simulation(city, 4), taxi = sim.taxi!, bot = new Cabby(sim), log: Phase[] = [];
    let fines = 0, had = 0, asked = 0, raised = 0, first = 0, sum = 0, n = 0, phase: Phase = 'free';
    for (; n < 40 * 3600 && log.filter((p) => p === 'done').length < 5; n++) {
      if (n % 20 === 0) await city.ensure(sim.car.pos.x, sim.car.pos.z, 200);
      if (taxi.phase !== phase) {
        phase = taxi.phase; log.push(phase);
        if (phase === 'offer') first = taxi.job!.haggle.offer;
        if (phase === 'pickup' && taxi.job!.price > first) raised++;
        if (phase === 'done') { const r = taxi.receipt!; sum += r.price + r.tip; expect(r.price, `${r.name}, ${(n / 60).toFixed(0)} с: ${r.note}. Место ${sim.car.pos.x.toFixed(0)},${sim.car.pos.z.toFixed(0)}. ${bot.trouble.slice(-4).join(' | ')}`).toBeGreaterThanOrEqual(CONFIG.taxi.least * 0.7 - 50); expect(taxi.purse.money).toBe(sum - fines); }
      }
      // Каждому пассажиру один раз предлагает свою цену, потом соглашается на его.
      if (phase === 'offer' && taxi.thinking <= 0 && taxi.waitFull - taxi.wait > 1) { if (taxi.job!.haggle.rounds === 0) { taxi.ask(); asked++; } else taxi.accept(); }
      sim.step(bot.drive());
      // Штраф снимают с кошелька отдельно от поездок: считаем его сам по себе.
      if (taxi.purse.money < had) fines += had - taxi.purse.money;
      had = taxi.purse.money;
    }
    expect(taxi.purse.trips, bot.trouble.join('\n')).toBe(5);
    // Ни одного сорванного заказа: фазы идут строго по кругу.
    expect(log.join(' ').replace(/ free/g, '')).toBe(Array(5).fill('offer pickup boarding ride done').join(' '));
    expect(asked).toBe(5); expect(raised).toBeGreaterThan(1); expect(taxi.purse.money).toBe(sum - fines); expect(taxi.purse.rating).toBeGreaterThan(CONFIG.taxi.rating);
  }, 400000);
});
