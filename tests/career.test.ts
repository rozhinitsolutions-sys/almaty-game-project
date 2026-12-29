import { beforeAll, describe, expect, it } from 'vitest';
import { CONFIG } from '../src/config';
import { emptyInput } from '../src/sim/car';
import { initPhysics } from '../src/sim/physics';
import { Simulation } from '../src/sim/simulation';
import type { City } from '../src/world/city';
import { SHOP } from '../src/world/landmarks';
import { loadTestCity } from './helpers/city';

const S = CONFIG.shop;
let sim: Simulation;
const input = emptyInput();
beforeAll(async () => { await initPhysics(); sim = new Simulation(await loadTestCity(true, null, true)); sim.onFoot = false; sim.taxi!.setOpen(false); }, 60000);
const run = (sec: number) => { for (let i = 0; i < sec * 60; i++) sim.step(input); };
const put = async (x: number, z: number, yaw: number) => { await (sim.model as City).ensure(x, z, 200); sim.physics.stream(x, z); sim.car.teleport({ x, z, yaw, y: sim.model.heightAt(x, z) }); run(0.5); };

describe('автосалон, лицензия и навигатор', () => {
  it('машины меняются на месте бесплатно, покраска и лицензия за деньги', async () => {
    const { career, taxi, car } = sim, { purse } = taxi!;
    expect(sim.atShop()).toBe(false);
    await put(SHOP.stop.x, SHOP.stop.z, 1.57);
    expect(sim.atShop()).toBe(true);
    expect(career!.respray(3)).toBe('poor'); expect(career!.learn()).toBe('poor'); expect(car.spec.name).toBe('Тулпар-1500');
    purse.money = S.paint + S.licence;
    expect(career!.take('offroad')).toBe('ok'); expect(car.spec.name).toBe('Аркар 4×4'); expect(purse.money).toBe(S.paint + S.licence);
    run(1);
    expect(Math.hypot(car.pos.x - SHOP.stop.x, car.pos.z - SHOP.stop.z)).toBeLessThan(0.6); expect(car.upright).toBeGreaterThan(0.99);
    expect(career!.take('sport')).toBe('ok'); expect(career!.respray(3)).toBe('ok'); expect(career!.respray(3)).toBe('have'); expect(career!.learn()).toBe('ok');
    expect(purse.money).toBe(0); expect(career!.licence).toBe(true); expect(career!.color).toBe(S.paints[3]![1]);
    // На свою машину пересаживаются бесплатно.
    expect(career!.take('oldSedan')).toBe('ok'); expect(car.spec.name).toBe('Тулпар-1500');
    run(1); expect(car.upright).toBeGreaterThan(0.99);
  }, 30000);

  it('навигатор находит дорогу до каждого места', async () => {
    const { guide } = sim;
    await put(0, 0, 1.6);
    for (const p of guide!.places) {
      expect(sim.lead(p), p.title).toBe(true);
      const { route } = guide!;
      expect(route.total, p.title).toBeGreaterThan(200); expect(Math.hypot(route.x[route.n - 1]! - p.x, route.z[route.n - 1]! - p.z), p.title).toBeLessThan(130);
      console.log(p.title, (route.total / 1000).toFixed(1), 'км');
    }
    guide!.stop();
  }, 30000);
});
