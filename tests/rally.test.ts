import { beforeAll, describe, expect, it } from 'vitest';
import { CONFIG } from '../src/config';
import { emptyInput } from '../src/sim/car';
import { CAR, type FriendState, packState } from '../src/sim/friends';
import { initPhysics } from '../src/sim/physics';
import { OUT, parseRally } from '../src/sim/rally';
import { Simulation } from '../src/sim/simulation';
import { Cabby } from './helpers/cab';
import { loadTestCity } from './helpers/city';

const STEP = CONFIG.sim.step, breathe = () => new Promise<void>((r) => setImmediate(r)), C = CONFIG.rally;
beforeAll(initPhysics);

/** Игрок со своими часами. */
class Player {
  readonly sim: Simulation; readonly j: number; readonly skew: number; readonly name: string; readonly bot: Cabby;
  constructor(sim: Simulation, j: number, skew: number, name: string, top: number) { this.sim = sim; this.j = j; this.skew = skew; this.name = name; sim.rally!.me = j; this.bot = new Cabby(sim, top); }
  state(now: number): unknown {
    const { car } = this.sim, { pos: p, rot: r, vel: v } = car;
    const s: FriendState = { t: now + this.skew, j: this.j, name: this.name, woman: false, mode: CAR, car: 'cab', paint: 1, flags: 0, pose: Float32Array.of(p.x, p.y, p.z, r.x, r.y, r.z, r.w, v.x, v.y, v.z, 0, 0), body: new Float32Array(8), said: 0, phrase: 0, best: 0, host: 0, seat: 0, hours: 12, rain: 0, race: this.sim.rally!.wire };
    return JSON.parse(JSON.stringify(packState(s)));
  }
}
/** Общий мир из нескольких игроков: сообщения идут с разной задержкой, часы у всех свои. */
class World {
  now = 0; private next = 0;
  private readonly post: { at: number; to: Player; from: Player; s: unknown }[] = [];
  readonly players: Player[];
  readonly gone = new Set<Player>();
  each: ((now: number) => void) | null = null;
  constructor(...players: Player[]) { this.players = players; }
  async run(seconds: number, until: () => boolean = () => false): Promise<void> {
    for (let i = 0; i < seconds / STEP && !until(); i++) {
      this.now += STEP * 1000;
      if (this.now >= this.next) { this.next = this.now + 1000 / CONFIG.online.rate; for (const from of this.players) if (!this.gone.has(from)) { const s = from.state(this.now); for (const to of this.players) if (to !== from) this.post.push({ at: this.now + 60 + ((i * 7) % 5) * 9, to, from, s }); } }
      while (this.post.length && this.post[0]!.at <= this.now) { const m = this.post.shift()!; if (!this.gone.has(m.from)) m.to.sim.friends.hear(m.from.name, m.s, this.now + m.to.skew); }
      for (const p of this.players) {
        const { sim } = p, rally = sim.rally!;
        sim.friends.sync(this.now + p.skew);
        if (rally.travel) { rally.travel = false; rally.moving = true; const pose = { x: 0, y: 0, z: 0, yaw: 0 }; rally.grid(pose); await (sim.model as Awaited<ReturnType<typeof loadTestCity>>).ensure(pose.x, pose.z, 200); sim.restart(pose, true); sim.traffic?.clear(pose.x, pose.z, 5000); rally.arrive(); }
        sim.step(rally.racing ? p.bot.drive() : FLOOR);
      }
      this.each?.(this.now);
      if (i % 6 === 0) await breathe();
    }
  }
}
/** До старта жмут газ: машина всё равно должна стоять. */
const FLOOR = { ...emptyInput(), throttle: 1 };

describe('гонка с друзьями', () => {
  it('чужой мусор вместо гонки отбрасывается', () => {
    expect(parseRally([5, 1, 0, 2, 0, 0, 0], [[7, -3]])!.list).toEqual([[7, -3]]);
    for (const x of [null, 'x', [1], [5, 1, 99, 2, 0, 0, 0], [5, 1, 0.5, 2, 0, 0, 0], [5, 1, 0, 9, 0, 0, 0], [5, 1, 0, 2, null, 0, 0], [NaN, 1, 0, 2, 0, 0, 0]]) expect(parseRally(x, null)).toBeNull();
    expect(parseRally([5, 1, 0, 2, 0, 0, 0], [['a', 1], [1], 3, [4, 5]])!.list).toEqual([[4, 5]]);
  });

  it('трассы прокладываются, повороты и места на решётке в порядке', async () => {
    const sim = new Simulation(await loadTestCity(true, null, true), 1), rally = sim.rally!;
    const lay = (rally as unknown as { lay(i: number): boolean }).lay.bind(rally), pose = { x: 0, y: 0, z: 0, yaw: 0 };
    C.courses.forEach((c, i) => {
      expect(lay(i), c.title).toBe(true);
      const sharp = rally.route.steps.filter((s) => s.at > C.line && s.at < rally.length + C.line);
      console.log(`${c.title}: ${(rally.length / 1000).toFixed(2)} км, повороты ${sharp.map((s) => `${Math.round(s.at)} м ${s.name}`).join(', ') || 'нет'}`);
      expect(rally.route.back).toBe(false); expect(rally.length).toBeGreaterThan(3000); expect(rally.length).toBeLessThan(7000);
      for (const s of sharp) expect(Math.abs(s.turn), `разворот на ${c.title}`).toBeLessThan(2.6);
      for (let k = 0; k < 8; k++) { (rally as unknown as { slot: number }).slot = k; rally.grid(pose); const s = { edge: -1, s: 0, dir: 1 as const, off: 0 }; sim.guide!['router'].snap(pose.x, pose.z, pose.yaw, s); expect(s.off, `${c.title}, место ${k}`).toBeLessThan(sim.guide!['router'].edges[s.edge]!.width / 2); }
    });
  }, 60_000);

  it('двое собираются, стартуют в один миг и доезжают до финиша', async () => {
    const make = async () => new Simulation(await loadTestCity(true, null, true), 1);
    const a = new Player(await make(), 1000, 0, 'Аня', 19), b = new Player(await make(), 2000, 7_654_321, 'Ерлан', 14), world = new World(a, b), ra = a.sim.rally!, rb = b.sim.rally!;
    await world.run(2);
    expect(ra.invite(2)).toBe(true);
    await world.run(1);
    expect(rb.call!.state.name).toBe('Аня'); expect(ra.answers()[0]!.say).toBe('думает');
    expect(rb.join(rb.call!)).toBe(true);
    await world.run(10, () => ra.phase === 'count' && rb.phase === 'count' && rb.count < 2);
    expect(ra.phase).toBe('count');
    const from = { ...b.sim.car.pos }, gap = Math.hypot(from.x - a.sim.car.pos.x, from.z - a.sim.car.pos.z);
    expect(gap).toBeGreaterThan(3); expect(gap).toBeLessThan(6);
    let sa = 0, sb = 0;
    world.each = (now) => { if (!sa && ra.racing) { sa = now; expect(Math.hypot(a.sim.car.pos.x - ra.line.x, a.sim.car.pos.z - ra.line.z)).toBeLessThan(8); } if (!sb && rb.racing) { sb = now; expect(Math.hypot(b.sim.car.pos.x - from.x, b.sim.car.pos.z - from.z)).toBeLessThan(0.3); } };
    await world.run(6);
    console.log(`старт разошёлся на ${Math.abs(sa - sb).toFixed(0)} мс`);
    expect(sa).toBeGreaterThan(0); expect(Math.abs(sa - sb)).toBeLessThan(60);
    expect(a.sim.traffic!.cars.filter((c) => c.on).length).toBe(0);
    await world.run(60);
    expect(ra.place).toBe(1); expect(rb.place).toBe(2); expect(rb.field).toBe(2); expect(rb.rival!.state.name).toBe('Аня'); expect(rb.gap).toBeGreaterThan(20);
    await world.run(420, () => ra.phase === 'done' && rb.phase === 'done');
    await world.run(3);
    const ta = ra.table(), tb = rb.table();
    console.log(ta.map((r) => `${r.me ? 'я' : r.name} ${r.time.toFixed(1)}`).join(', '), '|', a.bot.backs, b.bot.backs, ...a.bot.trouble, ...b.bot.trouble);
    expect(ra.prize).toBe(C.prize[0]); expect(rb.finish).toBeGreaterThan(ra.finish); expect(rb.prize).toBe(0);
    expect(ta.map((r) => r.me)).toEqual([true, false]); expect(tb.map((r) => r.me)).toEqual([false, true]);
    expect(ta[1]!.time).toBeCloseTo(rb.finish, 1); expect(a.sim.taxi!.purse.money).toBe(C.prize[0]);
    // Реванш, но хозяин уходит из игры.
    expect(rb.invite(0)).toBe(true); await world.run(1); expect(ra.join(ra.call!)).toBe(true); await world.run(0.5);
    world.gone.add(b); a.sim.friends.leave(a.sim.friends.list[0]!); await world.run(0.5);
    expect(ra.phase).toBe('idle'); expect(ra.broken).toBe('Гонку отменили'); expect(ra.wire!.phase).toBe(OUT);
  }, 300_000);
});
