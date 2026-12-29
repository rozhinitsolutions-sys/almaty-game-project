import { beforeAll, describe, expect, it } from 'vitest';
import { CONFIG } from '../src/config';
import { askMore, fairPrice, line, makeClient, startHaggle, starsFor, tenge, tipFor, trait, type Client } from '../src/sim/clients';
import { initPhysics } from '../src/sim/physics';
import { Simulation } from '../src/sim/simulation';
import { emptyPurse } from '../src/sim/taxi';
import { onPlan } from '../src/ui/minimap';
import { parseSave, restore, snapshot } from '../src/ui/save';
import type { City } from '../src/world/city';
import { makeRandom, wrapAngle } from '../src/world/math';
import { Places } from '../src/world/places';
import { Route, wayOf } from '../src/world/route';
import { loadTestCity } from './helpers/city';

const STILL = { throttle: 0, brake: 0, steer: 0, handbrake: true }, STEP = 1 / 60;
const who = (o: Partial<Client> = {}): Client => ({ ...makeClient(7), generosity: 0.5, patience: 0.7, hurry: 0.4, care: 0.5, ...o });
let city: City;
beforeAll(async () => { await initPhysics(); city = await loadTestCity(true); await city.ensure(city.spawn.x, city.spawn.z, 300); }, 30000);

describe('торг', () => {
  /** Просит каждый раз, пока не договорятся или пассажир не уйдёт. */
  const press = (c: Client, seed: number, times: number) => {
    const rnd = makeRandom(seed), h = startHaggle(c, 2000, 0, 4.6, rnd), first = h.offer;
    let end = 'counter';
    for (let k = 0; k < times && end !== 'deal' && end !== 'gone'; k++) { const was = h.offer; end = askMore(h, rnd); expect(h.offer).toBeGreaterThanOrEqual(was); }
    return { h, first, end };
  };
  const many = (c: Client, times: number) => Array.from({ length: 300 }, (_, i) => press(c, i + 1, times));

  it('цена не выше предела пассажира и кратна 50', () => {
    for (let s = 1; s < 300; s++) {
      const { h, first } = press(makeClient(s), s, 6);
      expect(h.offer).toBeLessThanOrEqual(h.max); expect(first).toBeLessThanOrEqual(h.max);
      expect(h.offer % CONFIG.taxi.round).toBe(0); expect(h.ask).toBeGreaterThan(first);
    }
  });
  it('торговаться выгодно, но жадность отпугивает', () => {
    const all = (times: number) => Array.from({ length: 1500 }, (_, i) => press(makeClient(i), i + 1, times));
    // Сколько в среднем получит водитель: ушедший не платит ничего.
    const mean = (a: ReturnType<typeof all>) => a.reduce((s, r) => s + (r.end === 'gone' ? 0 : r.h.offer / r.first), 0) / a.length, gone = (a: ReturnType<typeof all>) => a.filter((r) => r.end === 'gone').length / a.length;
    const one = all(1), six = all(6);
    expect(mean(one)).toBeGreaterThan(1.05); expect(gone(one)).toBeLessThan(0.1);
    expect(gone(six)).toBeGreaterThan(gone(one) * 3); expect(mean(six)).toBeLessThan(mean(one));
  });
  it('щедрые платят больше, нетерпеливые уходят раньше', () => {
    const mean = (c: Client) => many(c, 3).reduce((s, r) => s + r.h.max, 0) / 300, gone = (c: Client) => many(c, 3).filter((r) => r.end === 'gone').length;
    expect(mean(who({ generosity: 0.9 }))).toBeGreaterThan(mean(who({ generosity: 0.1 })) * 1.2);
    expect(gone(who({ patience: 0.25 }))).toBeGreaterThan(gone(who({ patience: 0.95 })));
  });
  it('характеры у людей разные, один номер даёт одного человека', () => {
    expect(makeClient(42)).toEqual(makeClient(42));
    const all = Array.from({ length: 200 }, (_, i) => makeClient(i));
    expect(new Set(all.map((c) => c.name)).size).toBeGreaterThan(30); expect(new Set(all.map(trait)).size).toBeGreaterThan(5);
  });
  it('в репликах подставлены место и цена', () => {
    for (let s = 0; s < 200; s++) { const c = makeClient(s), t = line('call', c, makeRandom(s + 1), 'Дворца Республики', 1300); expect(t).toContain('Дворца Республики'); expect(t).toContain(tenge(1300)); expect(t).not.toMatch(/[{}]/); }
  });
  it('чаевые только за аккуратную и быструю езду', () => {
    const c = who({ generosity: 0.9 });
    expect(tipFor(c, 2000, 1, 0.9)).toBeGreaterThan(tipFor(c, 2000, 1, 1.3)); expect(tipFor(c, 2000, 1, 1.3)).toBeGreaterThan(tipFor(c, 2000, 0.7, 1.3));
    expect(tipFor(c, 2000, 0.4, 0.9)).toBe(0);
    expect(starsFor(c, 1, 1)).toBe(5); expect(starsFor(c, 0.1, 2.5)).toBe(1);
    expect(fairPrice(3000, 1)).toBeGreaterThan(fairPrice(3000, 0)); expect(fairPrice(100, 0)).toBe(CONFIG.taxi.least);
  });
});

describe('карта и маршрут', { timeout: 30000 }, () => {
  const s = { x: 0, z: 0 }, t = { x: 0, z: 0 }, p = { right: 0, up: 0 };
  it('горы на плане там же, куда зовёт «выше»', () => {
    expect(wayOf(0, 1)).toBe('выше'); expect(wayOf(0, -1)).toBe('ниже'); expect(wayOf(1, 0)).toBe('');
    // Едем к горам: они впереди. На восток (+X): справа. На запад: слева.
    onPlan(0, 1, 0, p); expect(p.up).toBeCloseTo(1); expect(p.right).toBeCloseTo(0);
    onPlan(0, 1, Math.PI / 2, p); expect(p.right).toBeCloseTo(1);
    onPlan(0, 1, -Math.PI / 2, p); expect(p.right).toBeCloseTo(-1);
    // Право машины: (−cos, sin).
    for (const yaw of [0.4, 2, -1.3]) { onPlan(-Math.cos(yaw), Math.sin(yaw), yaw, p); expect(p.right).toBeCloseTo(1); onPlan(Math.sin(yaw), Math.cos(yaw), yaw, p); expect(p.up).toBeCloseTo(1); }
  });

  it('путь непрерывный, идёт по улицам и не против одностороннего движения', () => {
    const places = new Places(city, city.net!), { router } = places, rnd = makeRandom(3), route = new Route(), segs: number[] = [];
    // Все отрезки улиц в разрешённую сторону.
    for (const { line: l, oneway } of router.edges) for (let i = 2; i < l.length; i += 2) { const q = [l[i - 2]!, l[i - 1]!, l[i]!, l[i + 1]!] as const; segs.push(...q); if (!oneway) segs.push(q[2], q[3], q[0], q[1]); }
    const all = Float32Array.from(segs), eq = (a: number, b: number) => Math.abs(a - b) < 0.06; // точки ближе 5 см маршрут склеивает
    const allowed = (x0: number, z0: number, x1: number, z1: number) => { for (let i = 0; i < all.length; i += 4) if (eq(all[i]!, x0) && eq(all[i + 1]!, z0) && eq(all[i + 2]!, x1) && eq(all[i + 3]!, z1)) return true; return false; };
    let found = 0;
    for (let k = 0; k < 260; k++) {
      const a = places.random(rnd, -60 + rnd() * 800, 300 + rnd() * 3000, 0, 900), b = places.random(rnd, -60 + rnd() * 800, 300 + rnd() * 3000, 0, 900);
      if (!a || !b || !router.find(a, b, route)) continue;
      found++;
      route.at(0, s); expect(Math.hypot(s.x - a.x, s.z - a.z)).toBeLessThan(14); route.at(route.total, t); expect(Math.hypot(t.x - b.x, t.z - b.z)).toBeLessThan(14);
      expect(route.total).toBeGreaterThan(Math.hypot(t.x - s.x, t.z - s.z) - 1); expect(route.par).toBeGreaterThan(route.total / 16);
      // Первый и последний отрезки неполные, остальные целиком взяты из улиц, и только в разрешённую сторону.
      // Короче 30 см — не улица, а стык на перекрёстке: концы улиц там сходятся с такой точностью.
      for (let i = 2; i < route.n - 1; i++) if (Math.hypot(route.x[i]! - route.x[i - 1]!, route.z[i]! - route.z[i - 1]!) > 0.3) expect(allowed(route.x[i - 1]!, route.z[i - 1]!, route.x[i]!, route.z[i]!), `${route.x[i]} ${route.z[i]}`).toBe(true);
      for (const st of route.steps) { route.at(st.at - 9, s); route.at(st.at - 2, t); const h = Math.atan2(t.x - s.x, t.z - s.z); route.at(st.at + 2, s); route.at(st.at + 9, t); if (Math.abs(st.turn) < 2.2 && Math.abs(st.turn) > 0.9) expect(Math.sign(wrapAngle(Math.atan2(t.x - s.x, t.z - s.z) - h))).toBe(Math.sign(st.turn)); }
    }
    expect(found).toBeGreaterThan(30);
  });
  it('известные места стоят у своих улиц, у остальных понятный адрес', () => {
    const places = new Places(city, city.net!), rnd = makeRandom(9);
    let known = 0;
    for (let i = 0; i < places.landmarks; i++) { const f = places.famous(i); if (f) { known++; expect(f.title.length).toBeGreaterThan(2); } }
    expect(known).toBeGreaterThan(24);
    for (let k = 0; k < 200; k++) { const r = places.random(rnd, 200, 1500, 0, 2500); if (r) { expect(r.title).not.toMatch(/undefined|улица|проспект/); expect(r.of).toBeTruthy(); } }
  });
});

describe('сохранение', { timeout: 30000 }, () => {
  it('старое сохранение один раз пересаживает на новый седан и ничего не теряет', () => {
    const old = parseSave('{"money":48200,"trips":12,"rating":4.8,"best":3100,"x":333,"z":1115,"yaw":0,"hours":21.2,"cars":["oldSedan","offroad"],"car":"offroad","paints":[],"licence":true,"fine":0}')!;
    expect(old).toMatchObject({ money: 48200, trips: 12, car: 'cab', licence: true }); expect(old.cars).toContain('offroad');
    const next = parseSave(JSON.stringify({ ...old, cars: [...old.cars, 'cab'], car: 'offroad' }))!; expect(next.car).toBe('offroad');
  });
  it('переживает запись и чтение, испорченное отбрасывает', () => {
    const a = new Simulation(city, 1);
    Object.assign(a.taxi!.purse, { money: 12350, trips: 7, rating: 4.8123, best: 2100 }); a.clock.hours = 21.5;
    const raw = JSON.stringify(snapshot(a)), back = parseSave(raw)!, b = new Simulation(city, 2);
    restore(b, back);
    expect(b.taxi!.purse).toMatchObject({ money: 12350, trips: 7, best: 2100 }); expect(b.taxi!.purse.rating).toBeCloseTo(4.812, 2); expect(b.clock.hours).toBe(21.5);
    expect(Math.hypot(back.x - a.car.pos.x, back.z - a.car.pos.z)).toBeLessThan(0.2);
    for (const bad of [null, '', '{', '[]', 'null', '5', JSON.stringify({ ...back, money: -5 }), JSON.stringify({ ...back, x: 'a' }), JSON.stringify({ ...back, rating: null }), JSON.stringify({ money: 5 })]) expect(parseSave(bad)).toBeNull();
  });
  it('игра начинается там, где остановились: на дороге', async () => {
    const at = { x: 427, y: 0, z: 2104, yaw: 0.09 }, again = await loadTestCity(true, at);
    expect(Math.hypot(again.start.x - at.x, again.start.z - at.z)).toBeLessThan(30);
    await again.ensure(again.start.x, again.start.z, 200);
    const sim = new Simulation(again, 1);
    for (let i = 0; i < 60; i++) sim.step(STILL);
    expect(sim.car.wheels.every((w) => w.surface === 'asphalt')).toBe(true);
  });
});

describe('заказ', { timeout: 30000 }, () => {
  const begin = (seed = 1) => { const sim = new Simulation(city, seed); return { sim, taxi: sim.taxi! }; };
  const until = (sim: Simulation, f: () => boolean, sec: number) => { for (let i = 0; i < sec / STEP && !f(); i++) sim.step(STILL); return f(); };

  it('первый заказ приходит за несколько секунд, пассажир рядом', () => {
    for (const seed of [1, 2, 3]) {
      const { sim, taxi } = begin(seed);
      expect(until(sim, () => taxi.phase === 'offer', 12)).toBe(true);
      expect(taxi.job!.reach).toBeLessThan(1000); expect(taxi.chime).toBe('ring');
    }
  });
  it('без ответа заказ уходит, отказ не портит оценку, отмена портит', () => {
    const { sim, taxi } = begin();
    until(sim, () => taxi.phase === 'offer', 12);
    const { rating } = taxi.purse;
    expect(until(sim, () => taxi.phase === 'free', CONFIG.taxi.answer + 2)).toBe(true);
    until(sim, () => taxi.phase === 'offer', 40); expect(taxi.refuse()).toBe(true);
    expect(taxi.phase).toBe('free'); expect(taxi.purse.rating).toBe(rating);
    until(sim, () => taxi.phase === 'offer', 60); expect(taxi.accept()).toBe(true); expect(taxi.phase).toBe('pickup');
    expect(taxi.refuse()).toBe(true); expect(taxi.purse.rating).toBeLessThan(rating); expect(taxi.purse.money).toBe(0);
  });
  it('в режиме прогулки заказов нет, пешком тоже', () => {
    const { sim, taxi } = begin();
    taxi.setOpen(false);
    expect(until(sim, () => taxi.phase !== 'free', 20)).toBe(false);
    const other = new Simulation(city, 1);
    other.stepOut();
    for (let i = 0; i < 20 * 60; i++) other.step(STILL);
    expect(other.taxi!.phase).toBe('free');
  });
  it('«Начать с нуля» обнуляет заработок', () => {
    const { taxi } = begin();
    Object.assign(taxi.purse, { money: 500, trips: 2 });
    taxi.reset(false); expect(taxi.purse.money).toBe(500);
    taxi.reset(true); expect(taxi.purse).toEqual(emptyPurse());
  });
  it('пассажир занимает своё место в толпе и возвращает его', () => {
    const { sim } = begin(), { people } = sim, all = CONFIG.people.clients, got = Array.from({ length: all }, (_, i) => people!.hire(i, 0, 0, 0, 0));
    expect(got.every((p) => p !== null)).toBe(true); expect(people!.hire(9, 0, 0, 0, 0)).toBeNull();
    people!.clear(0, 0, 50); expect(got.every((p) => p!.on)).toBe(true);
    people!.release(got[0]!, -1); expect(people!.hire(9, 0, 0, 0, 0)).toBe(got[0]);
  });
});
