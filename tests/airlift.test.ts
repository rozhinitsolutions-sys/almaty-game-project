import { beforeAll, describe, expect, it } from 'vitest';
import { CONFIG } from '../src/config';
import { emptyInput } from '../src/sim/car';
import { initPhysics } from '../src/sim/physics';
import { emptyFly, type FlyInput } from '../src/sim/plane';
import { Simulation } from '../src/sim/simulation';
import { emptyWalk } from '../src/sim/walker';
import type { City } from '../src/world/city';
import { loadTestCity } from './helpers/city';
import { steer } from './helpers/hover';

const drive = emptyInput(), walk = emptyWalk(), DT = CONFIG.sim.step, A = CONFIG.airlift, H = CONFIG.heli;
let city: City;
beforeAll(async () => { await initPhysics(); city = await loadTestCity(true, null, true); });
const board = (seed: number) => { const sim = new Simulation(city, seed); sim.stepOut(); sim.toHeli(); return { sim, h: sim.heli!, lift: sim.airlift!, fly: emptyFly() }; };
const run = (sim: Simulation, fly: FlyInput, seconds: number, until?: () => boolean) => { let t = 0; for (; t < seconds && !until?.(); t += DT) sim.step(drive, walk, fly); return t; };

describe('рейсы на крыши', () => {
  it('робот берёт три рейса подряд, успевает к сроку, садится на метку и получает деньги', async () => {
    const { sim, h, lift, fly } = board(3), purse = sim.taxi!.purse;
    for (let n = 1; n <= 3; n++) {
      run(sim, fly, 40, () => lift.phase === 'offer');
      expect(lift.phase).toBe('offer');
      const { to, metres, limit, pay } = lift.haul!, before = purse.money;
      expect(metres).toBeGreaterThan(A.range[0] * 0.9); expect(pay).toBeGreaterThan(A.pay); expect(to.tall).toBeGreaterThan(A.tall - 1);
      expect(lift.accept()).toBe(true);
      await city.ensure(to.x, to.z, 200);
      const cruise = Math.max(to.y, h.pos.y) + 45;
      const t1 = run(sim, fly, 60, () => { steer(h, fly, h.pos.x, h.pos.z, cruise); return h.pos.y > cruise - 6; });
      const t2 = run(sim, fly, 200, () => { const d = steer(h, fly, to.x, to.z, cruise); return d < 2 && h.speed < 1.5; });
      const t3 = run(sim, fly, 60, () => { steer(h, fly, to.x, to.z, to.y); fly.lever = -1; return h.onGround; });
      console.log(`рейс ${n}: ${metres | 0} м, высота ${to.y | 0}, срок ${limit}, подъём ${t1 | 0}, путь ${t2 | 0}, спуск ${t3 | 0}`, Math.hypot(h.pos.x - to.x, h.pos.z - to.z).toFixed(2));
      expect(h.crashed).toBe(false); expect(lift.on, `рейс ${n}: ${lift.broken}`).toBe(true);
      expect(Math.abs(h.pos.y - H.skid - to.y)).toBeLessThan(0.3);
      Object.assign(fly, emptyFly());
      run(sim, fly, 6, () => lift.result !== null);
      expect(lift.result).not.toBeNull(); expect(lift.result!.late, `срок ${limit} с, осталось ${lift.left.toFixed(0)}`).toBe(false);
      expect(purse.money - before).toBe(lift.result!.pay); expect(lift.done).toBe(n);
      h.touch = 0; lift.result = null;
    }
  }, 60000);

  it('авария отменяет рейс без оплаты, следующий заказ приходит на площадке', () => {
    const { sim, h, lift, fly } = board(4), purse = sim.taxi!.purse, money = purse.money;
    run(sim, fly, 40, () => lift.phase === 'offer'); lift.accept();
    h.crash(); run(sim, fly, 0.1);
    expect(lift.on).toBe(false); expect(lift.broken).not.toBe(''); expect(purse.money).toBe(money);
    sim.recover(); run(sim, fly, 40, () => lift.phase === 'offer'); expect(lift.phase).toBe('offer');
  });

  it('каждая предложенная крыша ровная, широкая и не занята соседями', () => {
    const { sim, lift } = board(5), air = sim.air!, seen = new Set<string>();
    let found = 0, tries = 0;
    while (found < 25 && tries < 60000) {
      tries++;
      const r = lift.roofAt(-1800 + ((tries * 97.3) % 4800), -600 + ((tries * 61.7) % 7000));
      if (!r) continue;
      found++; seen.add(`${Math.round(r.x)} ${Math.round(r.z)}`);
      for (let i = 0; i < 16; i++) { const a = (i / 16) * Math.PI * 2; expect(Math.abs(air.deck(r.x + Math.sin(a) * 4.4, r.z + Math.cos(a) * 4.4) - r.y)).toBeLessThan(0.15); }
      expect(r.title).toMatch(/^Крыша/);
    }
    console.log(`крыш ${found} за ${tries} попыток, разных ${seen.size}`);
    expect(found).toBe(25); expect(seen.size).toBeGreaterThan(20);
  });
});
