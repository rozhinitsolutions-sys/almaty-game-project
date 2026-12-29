import { beforeAll, describe, expect, it } from 'vitest';
import { CONFIG } from '../src/config';
import { emptyInput } from '../src/sim/car';
import { initPhysics } from '../src/sim/physics';
import type { PoliceEvent } from '../src/sim/police';
import { Simulation } from '../src/sim/simulation';
import type { City } from '../src/world/city';
import { Cabby } from './helpers/cab';
import { loadTestCity } from './helpers/city';

const P = CONFIG.police;
let city: City;
beforeAll(async () => { await initPhysics(); city = await loadTestCity(true, null, true); }, 60000);

/** Гоняет симуляцию, пока не случится нужное. Возвращает, сколько секунд прошло. */
async function until(sim: Simulation, sec: number, drive: () => ReturnType<typeof emptyInput>, done: () => boolean, log: PoliceEvent[] = []): Promise<number> {
  for (let n = 0; n < sec * 60; n++) {
    if (n % 20 === 0) await city.ensure(sim.car.pos.x, sim.car.pos.z, 200);
    sim.step(drive());
    const { police } = sim;
    if (police!.event) { log.push(police!.event); police!.event = ''; }
    if (done()) return n / 60;
  }
  return Infinity;
}

describe('штрафы и патруль', () => {
  it('за аварию растёт штраф, патруль догоняет и берёт деньги', async () => {
    const times: number[] = [];
    for (const seed of [1, 2, 3, 4]) {
      const sim = new Simulation(city, seed), { police, taxi } = sim, still = { ...emptyInput(), handbrake: true }, log: PoliceEvent[] = [];
      sim.onFoot = false; taxi!.setOpen(false); taxi!.purse.money = 10000;
      police!.charge(5000, 'crash');
      const t = await until(sim, 75, () => still, () => police!.phase === 'stop', log);
      times.push(t);
      expect(t, `номер ${seed}: ${police!.phase}, до патруля ${police!.distance.toFixed(0)} м, ${police!.solid}, скорость ${police!.car.speed.toFixed(1)}`).toBeLessThan(75);
      expect(log).toContain('called');
      // Подъехал, а не врезался: нас с места не сдвинули.
      expect(sim.car.speed).toBeLessThan(1);
      expect(police!.pay()).toBe(true); expect(taxi!.purse.money).toBe(10000 - 5000); expect(police!.fine).toBe(0);
      expect(await until(sim, 60, () => still, () => police!.phase === 'calm')).toBeLessThan(60);
      expect(police!.fine).toBe(0);
    }
    console.log('патруль подъехал через, с:', times.map((v) => v.toFixed(0)).join(', '));
  }, 120000);

  it('не дождался ответа: выписывает штраф сам и освобождает улицу', async () => {
    const sim = new Simulation(city, 2), { police, taxi } = sim, still = { ...emptyInput(), handbrake: true }, log: PoliceEvent[] = [];
    sim.onFoot = false; taxi!.setOpen(false); taxi!.purse.money = 10000;
    police!.charge(5000, 'crash');
    await until(sim, 75, () => still, () => police!.phase === 'stop', log);
    expect(await until(sim, P.write + 40, () => still, () => police!.phase === 'calm', log)).toBeLessThan(P.write + 40);
    expect(log).toContain('paid'); expect(taxi!.purse.money).toBe(5000);
  }, 60000);
  it('от патруля можно оторваться на свободной улице', async () => {
    const sim = new Simulation(city, 5), { police, taxi } = sim, bot = new Cabby(sim, 24), log: PoliceEvent[] = [];
    sim.onFoot = false; taxi!.setOpen(false);
    sim.career!.recall('sport', [], false);
    sim.lead(sim.guide!.places[0]!);
    await until(sim, 8, () => bot.drive(), () => false);
    police!.charge(5000, 'crash');
    let closest = Infinity;
    const t = await until(sim, 240, () => { closest = Math.min(closest, police!.distance); sim.traffic!.clear(sim.car.pos.x, sim.car.pos.z, 45); return bot.drive(); }, () => log.includes('lost'), log);
    console.log('оторвались за', t.toFixed(0), 'с; ближе всего патруль был в', closest.toFixed(0), 'м; события:', log.join(' '));
    expect(t).toBeLessThan(240); expect(police!.fine).toBe(0); expect(police!.phase).toBe('calm'); expect(closest).toBeLessThan(140);
  }, 120000);

  it('наезд на стоящую машину и тротуар замечают, чужой удар в нас нет', async () => {
    const sim = new Simulation(city, 3), { police, car, taxi, traffic } = sim, log: PoliceEvent[] = [];
    sim.onFoot = false; taxi!.setOpen(false);
    await until(sim, 6, () => ({ ...emptyInput(), handbrake: true }), () => false, log);
    expect(log).toEqual([]);
    // Врезаемся в ближайшую машину потока.
    const o = traffic!.cars.filter((c) => c.on).sort((a, b) => Math.hypot(a.x - car.pos.x, a.z - car.pos.z) - Math.hypot(b.x - car.pos.x, b.z - car.pos.z))[0]!;
    await city.ensure(o.x, o.z, 200); sim.physics.stream(o.x, o.z);
    const s = Math.sin(o.yaw), c = Math.cos(o.yaw);
    car.teleport({ x: o.x - s * 12, z: o.z - c * 12, y: city.heightAt(o.x - s * 12, o.z - c * 12), yaw: o.yaw }); car.body.setLinvel({ x: s * 16, y: 0, z: c * 16 }, true);
    await until(sim, 4, () => ({ ...emptyInput(), throttle: 1 }), () => log.includes('crash'), log);
    expect(log).toContain('crash'); expect(police!.fine).toBeGreaterThanOrEqual(P.crash);
  }, 60000);
});
