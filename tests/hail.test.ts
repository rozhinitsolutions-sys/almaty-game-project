import { beforeAll, describe, expect, it } from 'vitest';
import { CONFIG } from '../src/config';
import { emptyInput } from '../src/sim/car';
import { CAR, FOOT, type FriendState, packState, parseState } from '../src/sim/friends';
import { CALL, DONE, GO, OFF, packHail, parseHail, parseTake, RIDE } from '../src/sim/hail';
import { initPhysics } from '../src/sim/physics';
import { Simulation } from '../src/sim/simulation';
import { Cabby } from './helpers/cab';
import { loadTestCity } from './helpers/city';

const STEP = CONFIG.sim.step, H = CONFIG.hail, IDLE = emptyInput(), breathe = () => new Promise<void>((r) => setImmediate(r));
const START = { x: -328, z: 2248, yaw: 1.6 }, STADIUM = 3;
beforeAll(initPhysics);

const make = async (money: number): Promise<Simulation> => {
  const m = await loadTestCity(true, null, true), sim = new Simulation(m, 1), at = { x: 0, y: 0, z: 0, yaw: 0 };
  await m.ensure(START.x, START.z, 300); m.nearestRoadPose(START.x, START.z, START.yaw, at); sim.restart(at, true);
  sim.taxi!.purse.money = money; sim.taxi!.open = false;
  return sim;
};
/** Двое в одном городе: сообщения идут с задержкой, часы разные. */
class Pair {
  now = 0; private next = 0; talking = true;
  private readonly post: { at: number; to: Simulation; j: number; s: unknown }[] = [];
  readonly bot: Cabby;
  readonly a: Simulation; readonly b: Simulation;
  /** a — пассажир, b — водитель. */
  constructor(a: Simulation, b: Simulation) { this.a = a; this.b = b; a.friends.me = 1000; b.friends.me = 2000; this.bot = new Cabby(b, 15); }
  private state(sim: Simulation, j: number): unknown {
    const { pos: p, rot: r, vel: v } = sim.car, w = sim.player, foot = sim.mode !== 'car';
    const s: FriendState = { t: this.now + j * 777, j, name: j === 1000 ? 'Аня' : 'Ерлан', woman: false, mode: foot ? FOOT : CAR, car: 'cab', paint: 1, flags: 0, pose: Float32Array.of(p.x, p.y, p.z, r.x, r.y, r.z, r.w, v.x, v.y, v.z, 0, 0), body: Float32Array.of(w.x, w.y, w.z, 0, 0, 0, 0, 0), said: 0, phrase: 0, best: 0, host: sim.mode === 'ride' ? sim.host!.state.j : 0, seat: Math.max(0, sim.pew), hours: 12, rain: 0, race: null, hail: sim.hail!.mine, take: sim.hail!.take };
    return JSON.parse(JSON.stringify(packState(s)));
  }
  async run(seconds: number, until: () => boolean = () => false): Promise<void> {
    const { a, b, post } = this;
    for (let i = 0; i < seconds / STEP && !until(); i++) {
      this.now += STEP * 1000;
      if (this.now >= this.next) { this.next = this.now + 1000 / CONFIG.online.rate; post.push({ at: this.now + 60, to: a, j: 2000, s: this.talking ? this.state(b, 2000) : null }, { at: this.now + 60, to: b, j: 1000, s: this.state(a, 1000) }); }
      while (post.length && post[0]!.at <= this.now) { const m = post.shift()!; if (m.s) m.to.friends.hear(String(m.j), m.s, this.now); }
      a.friends.sync(this.now); b.friends.sync(this.now);
      a.step(IDLE); b.step(b.hail!.driving ? this.bot.drive() : IDLE);
      if (i % 6 === 0) await breathe();
    }
  }
}

describe('такси для друзей', () => {
  it('чужой мусор вместо заказа отбрасывается', () => {
    const good = packHail({ n: 1, phase: CALL, place: 2, x: 5, z: 6, metres: 1200, price: 900, tip: 0, driver: 0, no: 0 });
    expect(parseHail(good)!.price).toBe(900);
    good.forEach((_, i) => { for (const bad of [null, 'x', 1e15, NaN, -1e9]) { const v: unknown[] = [...good]; v[i] = bad; expect(parseHail(v), `${i} ${String(bad)}`).toBeNull(); } });
    for (const v of [null, 5, {}, [1], [...good, 1]]) expect(parseHail(v)).toBeNull();
    for (const v of [null, [1, 2, 3], [0, 1, 500, 1], [5, 1.5, 500, 1], [5, 1, 1e9, 1], ['5', 1, 500, 1]]) expect(parseTake(v)).toBeNull();
    expect(parseTake([5, 1, 500, 1])).toEqual({ client: 5, n: 1, price: 500, on: true });
    expect(parseState({ v: 1, t: 1, m: 0, c: 'cab', k: [0, 0, 0, 0, 0, 0, 1, 0, 0, 0, 0, 0], o: 'x', g: [] })!.hail).toBeNull();
  });

  it('до всех мест из списка есть дорога, цена растёт с расстоянием', async () => {
    const sim = await make(1e6), hail = sim.hail!, seen: string[] = [];
    H.places.forEach((p, i) => { expect(hail.order(i, START.x, START.z), p.title).toBe(true); const m = hail.mine!; seen.push(`${p.title} ${(m.metres / 1000).toFixed(1)} км ${m.price} ₸, до места ${Math.hypot(m.x - p.at[0], m.z - p.at[1]).toFixed(0)} м`); expect(Math.hypot(m.x - p.at[0], m.z - p.at[1]), p.title).toBeLessThan(120); expect(m.price).toBeGreaterThanOrEqual(CONFIG.taxi.least); expect(m.price).toBeLessThan(H.most); });
    hail.order(3, -60, 29); seen.push(`с Арбата ${hail.mine!.metres.toFixed(0)}`); expect(hail.mine!.metres).toBeLessThan(6000);
    console.log(seen.join('\n'));
    expect(hail.fare(9000)).toBeGreaterThan(hail.fare(2000));
  }, 60_000);

  it('торг, отказ, отмена и поездка до места с оплатой и чаевыми', async () => {
    const a = await make(5000), b = await make(100), w = new Pair(a, b), ha = a.hail!, hb = b.hail!;
    await w.run(1); expect(a.door()).toBe('out'); await w.run(1);
    // Отмена до ответа.
    expect(ha.order(STADIUM, a.player.x, a.player.z)).toBe(true); await w.run(0.5);
    expect(hb.call!.state.name).toBe('Аня'); ha.cancel(); await w.run(0.5); expect(hb.call).toBeNull(); expect(ha.mine!.phase).toBe(OFF);
    // Водитель просит больше, пассажир отказывает: этому водителю заказ больше не предлагают.
    ha.order(STADIUM, a.player.x, a.player.z); await w.run(0.5);
    const price = ha.mine!.price; hb.accept(hb.call!, hb.more(price)); await w.run(0.5);
    expect(ha.bidder!.state.name).toBe('Ерлан'); expect(ha.mine!.phase).toBe(CALL); ha.decline(); await w.run(0.5);
    expect(hb.duty).toBe(''); expect(hb.news).toBe('declined'); expect(hb.call).toBeNull(); ha.cancel();
    // Соглашается на прибавку, но водитель передумал: заказ снова открыт.
    ha.order(STADIUM, a.player.x, a.player.z); await w.run(0.5); hb.accept(hb.call!, hb.more(price)); await w.run(0.5);
    expect(ha.agree()).toBe(true); await w.run(0.5); expect(hb.duty).toBe('fetch'); expect(ha.mine!.price).toBe(hb.more(price)); expect(b.busy).toBe(true);
    hb.quit(); await w.run(0.5); expect(ha.mine!.phase).toBe(CALL); expect(ha.news).toBe('lost'); ha.cancel(); await w.run(0.5);
    // Обычная поездка. Пассажир отошёл, навигатор ведёт к нему.
    const p = { x: 0, y: 0, z: 0, yaw: 0 }; (a.model as Awaited<ReturnType<typeof loadTestCity>>).nearestRoadPose(START.x - 220, START.z + 10, -1.6, p); a.walker.place(p.x, p.y + 0.2, p.z, 0); await w.run(0.5);
    ha.order(STADIUM, a.player.x, a.player.z); await w.run(0.5); const deal = ha.mine!.price;
    hb.accept(hb.call!, deal); await w.run(3); expect(ha.mine!.phase).toBe(GO); expect(b.guide!.goal!.title).toContain('Аня');
    const near = (): number => Math.hypot(b.car.pos.x - a.player.x, b.car.pos.z - a.player.z);
    await w.run(120, () => near() < 32 && b.car.speed < 0.5); console.log(`подъехал на ${near().toFixed(0)} м`); expect(near()).toBeLessThan(32);
    expect(a.ride(a.friends.list[0]!)).toBe(true); await w.run(1.5);
    expect(ha.mine!.phase).toBe(RIDE); expect(hb.duty).toBe('ride'); expect(b.guide!.goal!.title).toBe(H.places[STADIUM]!.title);
    const from = w.now; await w.run(300, () => ha.mine!.phase === DONE); await w.run(1);
    console.log(`ехали ${((w.now - from) / 1000).toFixed(0)} с, цена ${deal}, назад ${w.bot.backs}`);
    expect(ha.mine!.phase).toBe(DONE); expect(ha.mine!.price).toBe(deal); expect(a.taxi!.purse.money).toBe(5000 - deal); expect(b.taxi!.purse.money).toBe(100 + deal); expect(hb.duty).toBe(''); expect(b.busy).toBe(false);
    const tip = ha.tip(); expect(tip).toBeGreaterThan(0); await w.run(1);
    expect(b.taxi!.purse.money).toBe(100 + deal + tip); expect(a.taxi!.purse.money).toBe(5000 - deal - tip); await w.run(1); expect(b.taxi!.purse.money).toBe(100 + deal + tip);
    expect(a.door()).toBe('out');
  }, 300_000);

  it('вышел раньше — платит за часть, нет денег — едет бесплатно, водитель пропал — ищем другого', async () => {
    const a = await make(4000), b = await make(0), w = new Pair(a, b), ha = a.hail!, hb = b.hail!, far = 4;
    await w.run(1); a.door(); await w.run(0.5);
    const go = async (): Promise<number> => { expect(ha.order(far, a.player.x, a.player.z)).toBe(true); await w.run(0.5); hb.accept(hb.call!, ha.mine!.price); await w.run(0.5); expect(a.ride(a.friends.list[0]!)).toBe(true); await w.run(1); expect(ha.mine!.phase).toBe(RIDE); return ha.mine!.price; };
    const price = await go(); await w.run(60, () => Math.hypot(b.car.pos.x - START.x, b.car.pos.z - START.z) > 350);
    const stop = { ...emptyInput(), handbrake: true }; w.bot.drive = () => stop; await w.run(5);
    expect(a.door()).toBe('out'); await w.run(1);
    console.log(`из ${price} заплачено ${ha.mine!.price}`);
    expect(ha.news).toBe('early'); expect(ha.mine!.price).toBeGreaterThan(0); expect(ha.mine!.price).toBeLessThan(price * 0.6); expect(b.taxi!.purse.money).toBe(ha.mine!.price); expect(ha.thanks).toBe(false);
    const had = b.taxi!.purse.money; a.taxi!.purse.money = 0; expect(await go()).toBe(0); expect(a.door()).toBe('out'); await w.run(1); expect(b.taxi!.purse.money).toBe(had); expect(a.taxi!.purse.money).toBe(0);
    ha.order(far, a.player.x, a.player.z); await w.run(0.5); hb.accept(hb.call!, 0); await w.run(0.5); expect(ha.mine!.phase).toBe(GO);
    w.talking = false; await w.run(CONFIG.online.away + 1); expect(ha.mine!.phase).toBe(CALL); expect(ha.news).toBe('lost');
  }, 300_000);
});
