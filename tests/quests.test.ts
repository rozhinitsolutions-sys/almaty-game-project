import { describe, expect, it } from 'vitest';
import { CONFIG } from '../src/config';
import { Quests, type QuestId } from '../src/sim/quests';
import { parseQuests } from '../src/ui/save';

const Q = CONFIG.quests;
/** Мир из того, что задания читают: машина, кошелёк, заезды и заносы. */
function world() {
  const car = { grounded: true, speed: 20, impact: 0 }, taxi = { purse: { money: 0, trips: 5 }, saved: 0 }, rally = { phase: 'idle', alone: false, medal: 3 }, stunts = { prize: null as { points: number; money: number } | null };
  const q = new Quests(car as never, taxi as never, rally as never, stunts as never);
  const go = (steps: number, x = 1e5, z = 1e5, night = 0): void => { for (let i = 0; i < steps; i++) q.step(true, true, night, x, z); };
  const only = (...ids: QuestId[]): void => { q.today = ids; };
  return { car, taxi, rally, stunts, q, go, only };
}

describe('задания дня', () => {
  it('каждый день три разных, за месяц встречаются все', () => {
    const { q } = world(), all = new Set<string>();
    for (let d = 20800; d < 20830; d++) { q.begin(d); expect(new Set(q.today).size).toBe(3); q.today.forEach((t) => all.add(t)); }
    expect(all.size).toBe(Object.keys(Q.kinds).length);
  });
  it('езда, удар, занос и поездка считаются верно, деньги приходят один раз', () => {
    const { car, taxi, stunts, q, go, only } = world();
    q.begin(100); only('clean', 'drift', 'rides');
    go(60 * 60); expect(q.count[0]).toBeCloseTo(1200, 0);
    car.impact = 5; go(1); car.impact = 0; expect(q.count[0]!).toBeLessThan(1);
    // Награда висит несколько шагов, пока её не прочтёт интерфейс.
    stunts.prize = { points: 700, money: 1 }; go(5); expect(q.count[1]).toBe(700);
    stunts.prize = null; go(1); stunts.prize = { points: 1900, money: 1 }; go(3);
    expect(q.paid).toEqual([false, true, false]); expect(taxi.purse.money).toBe(Q.kinds.drift.pay);
    taxi.purse.trips += 3; go(2); expect(q.paid[2]).toBe(true);
    go(60 * 201); expect(q.finished).toBe(true);
    const sum = Q.kinds.drift.pay + Q.kinds.rides.pay + Q.kinds.clean.pay + Q.all;
    go(600); expect(taxi.purse.money).toBe(sum); expect(q.news.at(-1)).toContain('Все задания');
  });
  it('награда растёт за дни подряд и сбрасывается после пропуска', () => {
    const { q, taxi, go, only, car } = world(); car.speed = 60;
    const day = (d: number): number => { q.begin(d); only('speed', 'road', 'clean'); const was = taxi.purse.money; go(60 * 260); expect(q.finished).toBe(true); return taxi.purse.money - was - Q.kinds.speed.pay - Q.kinds.road.pay - Q.kinds.clean.pay; };
    expect(day(10)).toBe(Q.all); expect(day(11)).toBe(Q.all * 2); expect(day(14)).toBe(Q.all);
  });
  it('место открывается один раз, за весь город отдельная награда', () => {
    const { q, taxi, go } = world(); q.begin(7); q.today = ['night', 'medal', 'rides'];
    for (let k = 0; k < 2; k++) for (const s of Q.spots) go(25, s.at[0] + 10, s.at[1]);
    expect(q.spots.size).toBe(Q.spots.length); expect(taxi.purse.money).toBe(Q.found * Q.spots.length + Q.every);
  });
  it('сохранение возвращается, испорченное отбрасывается', () => {
    const a = world(), b = world(); a.q.begin(55); a.go(300, -60, 29);
    const s = parseQuests(JSON.stringify({ ...a.q.save(), laps: [[200.5, 1], null, ['x', 1]] }))!;
    b.q.recall(s.quests); expect(b.q.today).toEqual(a.q.today); expect([...b.q.spots]).toEqual(['arbat']);
    expect(s.laps[0]).toEqual({ time: 200.5, medal: 1 }); expect(s.laps[2]).toBeNull(); expect(s.laps.length).toBe(CONFIG.rally.courses.length);
    for (const bad of [null, '{', '{}', '{"day":1,"count":[1]}', JSON.stringify({ ...a.q.save(), count: ['a', 0, 0], laps: [] })]) expect(parseQuests(bad)).toBeNull();
  });
});
