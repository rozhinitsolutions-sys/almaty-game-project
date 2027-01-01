import { beforeAll, describe, expect, it } from 'vitest';
import { CONFIG } from '../src/config';
import { type CallInfo, packCall, parseCall } from '../src/sim/calls';
import { initPhysics } from '../src/sim/physics';
import { Simulation } from '../src/sim/simulation';
import type { City } from '../src/world/city';
import { emptySpot, Route } from '../src/world/route';
import { loadTestCity } from './helpers/city';
import { tell } from './helpers/pair';

const C = CONFIG.calls, KINDS = Object.keys(C.kinds).length;
let city: City;
beforeAll(async () => { await initPhysics(); city = await loadTestCity(true, null, true); }, 60000);
const fresh = (seed = 3): Simulation => { const sim = new Simulation(city, seed); sim.career!.begin(); sim.onFoot = false; return sim; };
/** Ставит часы на отрезок и делает шаг. */
const open = (sim: Simulation, slot: number, at = 1): void => { sim.calls!.now = slot * C.every + at; sim.calls!.step(sim, false); };
const stand = (sim: Simulation, x: number, z: number): void => { const c = sim.car.pos; c.x = x; c.z = z; };

describe('вызовы города', () => {
  it('у всех одно и то же в одном месте, до каждого дела есть дорога', () => {
    const a = fresh(1).calls!, sim = fresh(9), b = sim.calls!, router = sim.trials!['router'], p = emptySpot(), q = emptySpot(), route = new Route(), real = (e: { a: number; b: number }) => router.core[e.a] === 1 && router.core[e.b] === 1;
    for (let slot = 2998000; slot < 2998000 + 60; slot++) {
      a.build(slot); b.build(slot);
      expect(b.items).toEqual(a.items); expect(b.base).toEqual(a.base);
      expect(a.items.length, `${a.kind} ${a.area.title}`).toBe(a.plan.items);
      for (const i of a.items) {
        expect(city.inside(i.x, i.z, -20)).toBe(true);
        expect(router.snap(a.base.x, a.base.z, null, p, real) && router.snap(i.x, i.z, null, q, real) && router.find(p, q, route)).toBe(true);
        expect(route.total).toBeLessThan(a.area.r * 3.3);
      }
    }
  });

  it('зовёт вовремя, не мешает миссии, под конец не зовёт', () => {
    const sim = fresh(), q = sim.calls!;
    q.step(sim, false); expect(q.phase).toBe('quiet');
    open(sim, 3000); expect(q.phase).toBe('offer');
    q.refuse(); expect(q.open).toBe(true); q.again(); expect(q.on).toBe(true);
    q.step(sim, true); expect(q.on).toBe(false);
    open(sim, 3001, C.live - C.late + 5); expect(q.phase).toBe('quiet'); expect(q.open).toBe(false);
    open(sim, 3002, C.live + 5); expect(q.slot).toBe(3001);
    open(sim, 3003); q.join(); open(sim, 3003, C.live + 1); expect(q.phase).toBe('over'); expect(q.result!.money).toBe(0);
  });

  it('нашёл, посадил, довёз; пересел или перенёсся — человек остался на месте', () => {
    const sim = fresh(), q = sim.calls!; open(sim, 3000 * KINDS); expect(q.kind).toBe('lost'); q.join();
    const t = q.items[0]!, run = (n: number): void => { for (let i = 0; i < n; i++) q.step(sim, false); };
    expect(q.signal(t.x, t.z)).toBe(0);
    stand(sim, t.x + 6, t.z); run(200); expect(t.found).toBe(true); expect(q.load).toBe(1);
    stand(sim, t.x + 400, t.z); run(2); expect(q.load).toBe(0); expect(t.done).toBe(false);
    stand(sim, t.x + 6, t.z); run(200); expect(q.load).toBe(1);
    for (let k = 0; k <= 200; k++) { stand(sim, t.x + 6 + ((q.base.x - t.x - 6) * k) / 200, t.z + ((q.base.z - t.z) * k) / 200); run(1); }
    run(200); expect(t.done).toBe(true); expect(q.count).toBe(1); expect(q.level).toBe(1);
    const was = sim.wallet.money; open(sim, 3000 * KINDS, C.live + 1);
    expect(q.result).toMatchObject({ level: 1, money: C.pay[0] }); expect(sim.wallet.money - was).toBeGreaterThanOrEqual(C.pay[0]!);
  });

  it('счёт общий: войти можно на ходу, груз не раздваивается, помогшим платят поровну', () => {
    const a = fresh(1), b = fresh(2), slot = 3000 * KINDS + 1; let now = 1000;
    a.calls!.me = 10; b.calls!.me = 20;
    const talk = (): void => { now += 70; tell(a, b, 'a', 10, now); tell(b, a, 'b', 20, now); };
    const run = (n: number): void => { for (let i = 0; i < n; i++) { if (i % 4 === 0) talk(); for (const s of [a, b]) { s.friends.sync(now); s.calls!.step(s, false); } } };
    open(a, slot); a.calls!.join(); expect(a.calls!.kind).toBe('blood');
    const [p, r] = a.calls!.items;
    stand(a, p!.x, p!.z); run(200); expect(a.calls!.load).toBe(1);
    // Второй приходит позже: видит, что первый контейнер уже везут.
    open(b, slot); b.calls!.join(); run(8); expect(b.calls!.items[0]!.by).toBe(10);
    stand(b, p!.x, p!.z); run(200); expect(b.calls!.load).toBe(0);
    // Оба схватили одно: остаётся у вошедшего раньше.
    b.calls!.load = 1; b.calls!.items[0]!.by = 20; run(8); expect([a.calls!.load, b.calls!.load]).toEqual([1, 0]);
    a.calls!.items[0]!.done = true; a.calls!.load = 0; a.calls!.mine = 1; run(8); expect(b.calls!.count).toBe(1);
    // Первый вышел из игры: сделанное им не пропало.
    b.friends.leave(b.friends.list.find((f) => f.on)!); stand(b, r!.x, r!.z); run(200); expect(b.calls!.load).toBe(2); expect(b.calls!.count).toBe(1);
    b.calls!.items[1]!.done = true; b.calls!.load = 0; b.calls!.mine = 1; run(8);
    for (const s of [a, b]) { s.calls!.now = slot * C.every + C.live + 1; s.calls!.step(s, false); }
    expect(b.calls!.result).toMatchObject({ level: 1, done: 2 }); expect(b.calls!.result!.money).toBe(a.calls!.result!.money); expect(a.calls!.result!.money).toBeGreaterThan(C.pay[0]!);
  });

  it('чужие данные проверяются', () => {
    const ok: CallInfo = { slot: 5, found: 3, done: 1, load: 2, mine: 2, aim: 3 };
    expect(parseCall(JSON.parse(JSON.stringify(packCall(ok))))).toEqual(ok);
    for (const bad of [null, 1, 'x', [], [5, 3, 1, 1, 0], [5, -1, 0, 0, 0, 0], [5, 2 ** C.most, 0, 0, 0, 0], [5, 0, 0, 2 ** C.most, 0, 0], [5.5, 0, 0, 0, 0, 0], [5, 0, 0, 0, 1e9, 0], [5, 0, 0, 0, 0, 99], [NaN, 0, 0, 0, 0, 0], ['5', 0, 0, 0, 0, 0]]) expect(parseCall(bad)).toBeNull();
  });
});
