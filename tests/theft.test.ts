import { beforeAll, describe, expect, it } from 'vitest';
import { CONFIG } from '../src/config';
import { emptyInput } from '../src/sim/car';
import { initPhysics } from '../src/sim/physics';
import { POSE } from '../src/sim/parked';
import { Simulation } from '../src/sim/simulation';
import type { City } from '../src/world/city';
import { KIND_SPECS } from '../src/world/kindSpecs';
import { loadTestCity } from './helpers/city';

let city: City;
beforeAll(async () => { await initPhysics(); city = await loadTestCity(true, null, true); }, 60000);
const still = { ...emptyInput(), handbrake: true }, gas = { ...emptyInput(), throttle: 0.6 };
const run = async (sim: Simulation, sec: number, input = still, done = () => false): Promise<boolean> => {
  for (let n = 0; n < sec * 60; n++) { if (n % 20 === 0) await city.ensure(sim.player.x, sim.player.z, 200); sim.step(input); if (done()) return true; }
  return false;
};
/** Ставит героя к борту машины. */
const beside = (sim: Simulation, x: number, z: number, yaw: number, wide: number) => { const s = wide + 0.6; sim.walker.place(x + Math.cos(yaw) * s, city.heightAt(x, z) + 0.2, z - Math.sin(yaw) * s, yaw); };
async function begin(seed: number): Promise<Simulation> {
  const sim = new Simulation(city, seed);
  sim.career!.begin(); sim.taxi!.setOpen(false); sim.onFoot = true;
  await run(sim, 3);
  return sim;
}
/** Останавливает ближнюю машину потока у светофора и садится в неё. */
async function carjack(sim: Simulation): Promise<number> {
  let kind = -1;
  // У Арбата машин мало: ждём красный на перекрёстке проспекта Назарбаева.
  const { junctions } = city.net!.data, j = junctions.filter((v) => v.green.length > 0).sort((p, q) => Math.hypot(p.x - 333, p.z - 1115) - Math.hypot(q.x - 333, q.z - 1115))[0]!;
  await city.ensure(j.x, j.z, 250); sim.walker.place(j.x + 14, city.heightAt(j.x + 14, j.z + 14) + 0.3, j.z + 14, 0);
  await run(sim, 90, still, () => {
    const c = sim.traffic!.cars.find((v) => v.on && v.v < 0.5 && v.body >= 0 && Math.hypot(v.x - sim.player.x, v.z - sim.player.z) < 75);
    if (!c) return false;
    beside(sim, c.x, c.z, c.yaw, c.wide); kind = c.kind;
    return true;
  });
  expect(kind, 'рядом никто не остановился').toBeGreaterThanOrEqual(0);
  expect(sim.reachable()).toBe('steal'); expect(sim.door()).toBe('steal');
  return sim.theft!.hot!.kind;
}

describe('угон', () => {
  it('машина из потока: водитель убегает, своя остаётся на месте, угнанная едет', async () => {
    for (const seed of [1, 2, 3]) {
      const sim = await begin(seed), { theft, police, car } = sim, x = car.pos.x, z = car.pos.z;
      const kind = await carjack(sim);
      expect(sim.inCar).toBe(true); expect(theft!.event).toBe('jacked'); expect(car.spec).toBe(KIND_SPECS[kind]);
      expect(police!.fine).toBe(CONFIG.theft.fine); expect(police!.chasing || police!.phase === 'calm').toBe(true);
      expect(sim.people!.list.some((p) => p.on && Math.hypot(p.x - car.pos.x, p.z - car.pos.z) < 3), 'водитель не вышел').toBe(true);
      const from = { x: car.pos.x, z: car.pos.z };
      await run(sim, 5, gas);
      expect(Math.hypot(car.pos.x - from.x, car.pos.z - from.z), `номер ${seed}, модель ${kind}`).toBeGreaterThan(6);
      expect(car.upright).toBeGreaterThan(0.8);
      expect(Math.hypot(theft!.spare.pos.x - x, theft!.spare.pos.z - z), 'своя сдвинулась').toBeLessThan(1);
      // Новых заказов в угнанной нет, а пешком R возвращает свою.
      expect(sim.busy).toBe(true);
      await run(sim, 6, still); expect(sim.door()).toBe('out');
      // Отходим: рядом с собой своя машина встала бы на место угнанной.
      sim.walker.place(car.pos.x + 45, city.heightAt(car.pos.x + 45, car.pos.z) + 0.3, car.pos.z, 0);
      sim.recover();
      expect(theft!.hot).toBeNull(); expect(car.spec).toBe(CONFIG.cars.cab);
      expect(sim.parkedCars!.tiles.filter((t) => t.key < 0).length).toBe(1);
    }
  }, 120000);

  it('машина со стоянки: сигнализация, место пустеет, назад в свою', async () => {
    const sim = await begin(4), { theft, parkedCars } = sim, { x, z } = sim.car.pos;
    let best = Infinity, tile = parkedCars!.tiles[0]!, i = 0;
    for (const t of parkedCars!.tiles) for (let k = 0; k < t.n; k++) { const d = Math.hypot(t.pose[k * POSE]! - x, t.pose[k * POSE + 2]! - z); if (d < best && d > 8) { best = d; tile = t; i = k; } }
    const px = tile.pose[i * POSE]!, pz = tile.pose[i * POSE + 2]!;
    beside(sim, px, pz, tile.yaw[i]!, CONFIG.traffic.kinds[tile.kind[i]!]!.width / 2);
    expect(sim.door()).toBe('steal');
    expect(theft!.alarm).toBeGreaterThan(5); expect(tile.gone[i]).toBeGreaterThan(0); expect(parkedCars!.at(px, pz, 0)).toBe(false);
    // Пока машина не завелась, газ не действует.
    await run(sim, 1, gas); expect(sim.car.speed).toBeLessThan(0.6);
    await run(sim, 3, gas); await run(sim, 5, still); sim.door();
    beside(sim, theft!.spare.pos.x, theft!.spare.pos.z, theft!.spare.yaw, 0.87);
    expect(sim.reachable()).toBe('own'); expect(sim.door()).toBe('own');
    expect(theft!.hot).toBeNull(); expect(Math.hypot(sim.car.pos.x - x, sim.car.pos.z - z)).toBeLessThan(1);
    await run(sim, 1); expect(sim.car.upright).toBeGreaterThan(0.95);
  }, 60000);

  it('патруль забирает угнанную и возвращает свою', async () => {
    const sim = await begin(2), { theft, police, taxi } = sim;
    taxi!.purse.money = 20000;
    await carjack(sim);
    expect(await run(sim, 90, still, () => police!.phase === 'stop')).toBe(true);
    const fine = police!.fine;
    police!.pay(); theft!.event = '';
    await run(sim, 1);
    expect(theft!.event).toBe('seized'); expect(theft!.hot).toBeNull(); expect(sim.car.spec).toBe(CONFIG.cars.cab); expect(taxi!.purse.money).toBe(20000 - fine);
  }, 120000);

  it('каждая модель потока едет, тормозит и не переворачивается', async () => {
    const sim = await begin(3);
    sim.onFoot = false;
    for (const spec of KIND_SPECS) {
      sim.recover(); sim.car.fit(spec); sim.recover();
      await run(sim, 1);
      let top = 0; await run(sim, 6, gas, () => { top = Math.max(top, sim.car.speed); return false; });
      expect(top, spec.name).toBeGreaterThan(7); expect(sim.car.upright, spec.name).toBeGreaterThan(0.8);
    }
  }, 90000);
});
