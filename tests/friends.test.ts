import { beforeAll, describe, expect, it } from 'vitest';
import { CONFIG } from '../src/config';
import { CAR, cleanName, FOOT, type FriendState, packState, parseState } from '../src/sim/friends';
import { emptyInput } from '../src/sim/car';
import { initPhysics } from '../src/sim/physics';
import { Simulation } from '../src/sim/simulation';
import { createTestground } from '../src/world/testground';

const STEP = CONFIG.sim.step, idle = emptyInput(), O = CONFIG.online;
const state = (over: Partial<FriendState> = {}): FriendState => ({ t: 1000, j: 5, name: 'Аня', woman: true, mode: CAR, car: 'sport', paint: 0x336699, flags: 0, pose: Float32Array.of(10, 1, 20, 0, 0, 0, 1, 0, 0, 0, 0, 0), body: new Float32Array(8), said: 0, phrase: 0, best: 0, hours: 12, rain: 0, race: null, ...over });
/** Как по сети: через JSON. */
const wire = (s: FriendState): unknown => JSON.parse(JSON.stringify(packState(s)));

describe('друзья по сети', () => {
  beforeAll(initPhysics);

  it('состояние доходит без потерь, а чужой мусор отбрасывается', () => {
    const s = parseState(wire(state({ mode: FOOT, body: Float32Array.of(1.25, 2, 3, 0.5, 4, 1.5, 0, 0) })))!;
    expect(s.name).toBe('Аня'); expect(s.car).toBe('sport'); expect(s.pose[2]).toBe(20); expect(s.body[0]).toBe(1.25);
    const good = wire(state()) as Record<string, unknown>;
    for (const bad of [null, 5, 'x', [], {}, { ...good, v: 2 }, { ...good, k: [1, 2] }, { ...good, k: Array(12).fill('1') }, { ...good, k: [1e9, ...Array(11).fill(0)] }, { ...good, k: Array(12).fill(0) }, { ...good, c: 'constructor' }, { ...good, c: 99 }, { ...good, m: 1.5 }, { ...good, m: 1 }, { ...good, t: null }]) expect(parseState(bad), JSON.stringify(bad)).toBeNull();
    const odd = parseState({ ...good, q: 1e9, f: -4, p: 'red', r: 7, n: { a: 1 } })!;
    expect(odd.phrase).toBeLessThan(O.phrases.length); expect(odd.flags).toBe(0); expect(odd.rain).toBe(1); expect(odd.name).toBe('');
    expect(cleanName('  Очень\n\u202eдлинное   имя для игры ')).toBe('Очень длинное им');
    expect(JSON.stringify(good).length).toBeLessThan(700);
  });

  it('машина друга едет плавно, хотя сообщения приходят рывками', () => {
    const sim = new Simulation(createTestground()), f = sim.friends, V = 25;
    let now = 50000, seed = 1;
    const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647, line: { at: number; s: unknown }[] = [];
    let next = 0, last = NaN, worst = 0, steps = 0, lag = 0;
    for (let i = 0; i < 60 * 12; i++) {
      now += STEP * 1000;
      if (now >= next) { next = now + 1000 / O.rate; const t = now - 7000; line.push({ at: now + 30 + rnd() * 70, s: wire(state({ t, pose: Float32Array.of(0, 1, (now - 50000) * V / 1000, 0, 0, 0, 1, 0, 0, V, 0, 0) })) }); }
      for (const m of line) if (m.at <= now && m.s) { f.hear('a', m.s, now); m.s = null; }
      f.sync(now); f.step(0, 0, { x: 500, y: 0, z: 0 });
      const c = f.list[0]!;
      if (!c.on || i < 120) { last = c.on ? c.car.pos.z : NaN; continue; }
      const v = (c.car.pos.z - last) / STEP; last = c.car.pos.z;
      worst = Math.max(worst, Math.abs(v - V)); steps++; lag = (now - 50000) * V / 1000 - c.car.pos.z;
    }
    console.log(`отклонение скорости до ${worst.toFixed(2)} м/с, отстаёт на ${lag.toFixed(1)} м`);
    expect(steps).toBeGreaterThan(500); expect(worst).toBeLessThan(4); expect(lag).toBeLessThan(6.5);
  });

  it('в машину друга можно въехать, но появившийся вплотную не толкает', () => {
    const sim = new Simulation(createTestground()), { car, friends: f } = sim;
    for (let i = 0; i < 60; i++) sim.step(idle);
    const at = { ...car.pos }, yaw = car.yaw, s = Math.sin(yaw), c = Math.cos(yaw), q = [0, Math.sin(yaw / 2), 0, Math.cos(yaw / 2)] as const;
    let now = 1000;
    const put = (d: number, v: number, steps: number): void => { for (let i = 0; i < steps; i++) { now += STEP * 1000; if (i % 4 === 0) f.hear('b', wire(state({ t: now, car: 'cab', pose: Float32Array.of(at.x + s * (d + v * i * STEP), at.y, at.z + c * (d + v * i * STEP), ...q, s * v, 0, c * v, 0, 0) })), now); f.sync(now); sim.step(idle); } };
    put(1, 0, 90);
    expect(Math.hypot(car.pos.x - at.x, car.pos.z - at.z)).toBeLessThan(0.3);
    // Отъехал, развернулся и ударил на 36 км/ч.
    put(14, 0, 60); expect(f.list[0]!.ghost).toBe(false);
    const before = { ...car.pos };
    put(14, -10, 90);
    const moved = Math.hypot(car.pos.x - before.x, car.pos.z - before.z);
    console.log(`удар сдвинул на ${moved.toFixed(1)} м`);
    expect(moved).toBeGreaterThan(0.5); expect(moved).toBeLessThan(25); expect(car.pos.y - before.y).toBeLessThan(1);
    now += 9000; f.sync(now); expect(f.list[0]!.away).toBe(true);
    f.leave(f.list[0]!); expect(f.count).toBe(0); expect(f.news.map((n) => n.came)).toEqual([true, false]);
  });

  it('общее время у того, кто вошёл раньше, а лишним места нет', () => {
    const f = new Simulation(createTestground()).friends;
    for (let i = 0; i < O.most + 3; i++) f.hear(`p${i}`, wire(state({ j: 100 - i, hours: i })), 1000);
    expect(f.count).toBe(O.most);
    expect(f.leader(1000)!.hours).toBe(O.most - 1); expect(f.leader(1)).toBeNull();
  });
});
