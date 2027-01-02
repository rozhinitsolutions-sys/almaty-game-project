import { beforeAll, describe, expect, it } from 'vitest';
import { CONFIG } from '../src/config';
import { Apples } from '../src/sim/apples';
import { emptyInput } from '../src/sim/car';
import { Driver } from '../src/sim/driver';
import { initPhysics } from '../src/sim/physics';
import { emptyFly } from '../src/sim/plane';
import { Simulation } from '../src/sim/simulation';
import { Wallet } from '../src/sim/wallet';
import { emptyWalk } from '../src/sim/walker';
import { parseQuests } from '../src/ui/save';
import type { City } from '../src/world/city';
import { loadTestCity } from './helpers/city';
import { reach } from './helpers/reach';

const A = CONFIG.apples, L = A.list, DT = CONFIG.sim.step;
let city: City;
beforeAll(async () => { await initPhysics(); city = await loadTestCity(true, null, true); });
const make = () => { const wallet = new Wallet(), driver = new Driver(wallet); return { wallet, apples: new Apples(() => 10, wallet, driver) }; };
const at = (a: Apples, i: number, y = 10, wide = false, dx = 0): void => { for (let k = 0; k < 20; k++) a.step(L[i]!.at[0] + dx, y, L[i]!.at[1], wide); };

describe('золотые яблоки', () => {
  it('тридцать разных тайников, далеко друг от друга, не на проезжей части', () => {
    expect(L.length).toBe(30); expect(new Set(L.map((a) => a.id)).size).toBe(30);
    for (const a of L) {
      for (const b of L) if (a !== b) expect(Math.hypot(a.at[0] - b.at[0], a.at[1] - b.at[1]), `${a.id} и ${b.id}`).toBeGreaterThan(60);
      if (!a.roof) expect(city.onRoad(...a.at), a.id).toBe(false);
    }
  });
  it('берётся вплотную и на своей высоте, один раз, с наградой', () => {
    const { apples, wallet } = make();
    at(apples, 0, 10, false, 4); expect(apples.found.size).toBe(0); expect(apples.news.length).toBe(1);
    at(apples, 0, 40); expect(apples.found.size).toBe(0);
    at(apples, 0); expect(apples.found.size).toBe(1); expect(wallet.money).toBe(A.find);
    at(apples, 0); expect(apples.found.size).toBe(1); expect(wallet.money).toBe(A.find);
    // Из машины дотянуться можно дальше.
    at(apples, 1, 10, true, 4); expect(apples.found.size).toBe(2);
  });
  it('за 10, 20 и 30 доплачивают, все вместе открывают золотую краску', () => {
    const sim = new Simulation(city, 1), apples = sim.apples!, { career } = sim, S = CONFIG.shop;
    sim.wallet.money = 1e6; expect(career!.respray(S.gold)).toBe('poor'); expect(sim.wallet.money).toBe(1e6);
    L.forEach((_, i) => { (apples as unknown as { floor: () => number }).floor = () => 10; at(apples, i); });
    expect(apples.done).toBe(true); expect(sim.wallet.money).toBeGreaterThanOrEqual(1e6 + 30 * A.find + A.sets.reduce((s, q) => s + q[1], 0));
    expect(career!.respray(S.gold)).toBe('ok'); expect(career!.color).toBe(S.paints[S.gold]![1]);
    expect(apples.nearest(0, 0)).toEqual([]);
  });
  it('сохраняется; старое сохранение без яблок читается', () => {
    const a = make().apples, b = make().apples;
    at(a, 3); at(a, 7);
    const old = { set: 1, day: 1, seen: 0, streak: 0, last: 0, count: [0, 0, 0], paid: [false, false, false], spots: [], laps: [] };
    expect(parseQuests(JSON.stringify(old))!.apples).toEqual([]);
    b.recall(parseQuests(JSON.stringify({ ...old, apples: [...a.save(), 'нет такого', 5] }))!.apples);
    expect([...b.found]).toEqual([L[3]!.id, L[7]!.id]); expect(b.nearest(L[3]!.at[0], L[3]!.at[1])[0]!.i).not.toBe(3);
  });
  it('на обе крыши садится вертолёт, и яблоко берётся с посадки', async () => {
    for (const a of L.filter((q) => q.roof)) {
      await city.ensure(a.at[0], a.at[1], 120);
      const sim = new Simulation(city, 2), y = sim.air!.deck(...a.at), spot = (sim.airlift as unknown as { roofAt(x: number, z: number): { y: number } | null }).roofAt(...a.at);
      expect(spot, a.id).not.toBeNull(); expect(y - city.heightAt(...a.at)).toBeGreaterThan(25);
      sim.stepOut(); sim.toHeli(); const h = sim.heli!;
      h.pos.x = a.at[0] + 2; h.pos.y = y + CONFIG.heli.skid + 1; h.pos.z = a.at[1];
      const fly = emptyFly(); fly.lever = -1;
      for (let t = 0; t < 4 && !sim.apples!.found.size; t += DT) sim.step(emptyInput(), emptyWalk(), fly);
      expect(sim.apples!.save(), a.id).toEqual([a.id]);
    }
  });
});

describe('до яблока можно дойти от ближайшей дороги', () => {
  it.each(L.filter((a) => !a.roof).map((a) => [a.id, a.at] as const))('%s', async (_, [x, z]) => {
    const g = await reach(new Simulation(city, 3), x, z, 80);
    expect(g.has(x, z)).toBeGreaterThan(0);
  }, 30000);
});
