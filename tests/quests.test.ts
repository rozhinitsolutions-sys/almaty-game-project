import { describe, expect, it } from 'vitest';
import { CONFIG } from '../src/config';
import { Quests, type QuestId } from '../src/sim/quests';
import { parseQuests } from '../src/ui/save';

const Q = CONFIG.quests;
/** Мир из того, что задания читают: машина, кошелёк, заезды и заносы. */
function world() {
  const car = { grounded: true, speed: 20, hit: 0 }, wallet = { money: 0, saved: 0, earn(n: number) { this.money += n; } }, rally = { phase: 'idle', alone: false, medal: 3 }, stunts = { passed: 0, prize: null as { total: number; drift: number; passes: number; money: number } | null }, trials = { stars: 4 };
  const q = new Quests(car as never, wallet as never, rally as never, stunts as never, trials as never);
  const go = (steps: number, x = 1e5, z = 1e5, night = 0): void => { for (let i = 0; i < steps; i++) q.step(true, true, night, x, z); };
  const only = (...ids: QuestId[]): void => { q.today = ids; };
  return { car, wallet, trials, rally, stunts, q, go, only };
}

describe('задания дня', () => {
  it('каждый день три разных, за месяц встречаются все', () => {
    const { q } = world(), all = new Set<string>();
    for (let d = 20800; d < 20830; d++) { q.begin(d); expect(new Set(q.today).size).toBe(3); q.today.forEach((t) => all.add(t)); }
    expect(all.size).toBe(Object.keys(Q.kinds).length);
  });
  it('езда, удар, занос, обгоны и звёзды считаются верно, деньги приходят один раз', () => {
    const { car, wallet, trials, stunts, q, go, only } = world();
    q.begin(100); only('clean', 'drift', 'stars'); q.sync();
    go(60 * 60); expect(q.count[0]).toBeCloseTo(1200, 0);
    car.hit = 5; go(1); car.hit = 0; expect(q.count[0]!).toBeLessThan(1);
    // Награда висит несколько шагов, пока её не прочтёт интерфейс.
    stunts.prize = { total: 900, drift: 700, passes: 0, money: 1 }; go(5); expect(q.count[1]).toBe(700);
    stunts.prize = null; go(1); stunts.prize = { total: 5000, drift: 1900, passes: 2, money: 1 }; go(3);
    expect(q.paid).toEqual([false, true, false]); expect(wallet.money).toBe(Q.kinds.drift.pay);
    trials.stars += Q.kinds.stars.goal; go(2); expect(q.paid[2]).toBe(true);
    go(60 * 201); expect(q.finished).toBe(true);
    const sum = Q.kinds.drift.pay + Q.kinds.stars.pay + Q.kinds.clean.pay + Q.all;
    go(600); expect(wallet.money).toBe(sum); expect(q.news.at(-1)).toContain('Все задания');
  });
  it('обгоны копятся по одному, а большая серия нужна за один раз', () => {
    const { stunts, q, go, only } = world(); q.begin(5); only('pass', 'series', 'visit');
    stunts.passed = 1; go(Q.kinds.pass.goal - 1); expect(q.paid[0]).toBe(false); go(1); expect(q.paid[0]).toBe(true); stunts.passed = 0;
    const most = Q.kinds.series.goal, prize = (total: number): void => { stunts.prize = { total, drift: 0, passes: 0, money: 1 }; go(3); stunts.prize = null; go(1); };
    prize(most - 1); prize(most - 1); expect(q.paid[1]).toBe(false); prize(most); expect(q.paid[1]).toBe(true);
  });
  it('награда растёт за дни подряд и сбрасывается после пропуска', () => {
    const { q, wallet, go, only, car } = world(); car.speed = 60;
    const day = (d: number): number => { q.begin(d); only('speed', 'road', 'clean'); const was = wallet.money; go(60 * 260); expect(q.finished).toBe(true); return wallet.money - was - Q.kinds.speed.pay - Q.kinds.road.pay - Q.kinds.clean.pay; };
    expect(day(10)).toBe(Q.all); expect(day(11)).toBe(Q.all * 2); expect(day(14)).toBe(Q.all);
  });
  it('место открывается один раз, за весь город отдельная награда', () => {
    const { q, wallet, go } = world(); q.begin(7); q.today = ['night', 'medal', 'stars']; q.sync();
    for (let k = 0; k < 2; k++) for (const s of Q.spots) go(25, s.at[0] + 10, s.at[1]);
    expect(q.spots.size).toBe(Q.spots.length); expect(wallet.money).toBe(Q.found * Q.spots.length + Q.every);
  });
  it('сохранение возвращается, испорченное отбрасывается', () => {
    const a = world(), b = world(); a.q.begin(55); a.go(300, -60, 29);
    const s = parseQuests(JSON.stringify({ ...a.q.save(), laps: [[200.5, 1], null, ['x', 1]] }))!;
    b.q.recall(s.quests); expect(b.q.today).toEqual(a.q.today); expect([...b.q.spots]).toEqual(['arbat']);
    expect(s.laps[0]).toEqual({ time: 200.5, medal: 1 }); expect(s.laps[2]).toBeNull(); expect(s.laps.length).toBe(CONFIG.rally.courses.length);
    for (const bad of [null, '{', '{}', '{"day":1,"count":[1]}', JSON.stringify({ ...a.q.save(), count: ['a', 0, 0], laps: [] })]) expect(parseQuests(bad)).toBeNull();
  });
});
