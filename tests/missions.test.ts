import { beforeAll, describe, expect, it } from 'vitest';
import { CONFIG } from '../src/config';
import { emptyInput } from '../src/sim/car';
import { FAILED, GO, packMission, parseMission } from '../src/sim/missions';
import { MISSIONS } from '../src/sim/missionPlans';
import { initPhysics } from '../src/sim/physics';
import { Simulation } from '../src/sim/simulation';
import { parseQuests } from '../src/ui/save';
import type { City } from '../src/world/city';
import { emptySpot, Route } from '../src/world/route';
import { loadTestCity } from './helpers/city';
import { Hero } from './helpers/hero';

const M = CONFIG.missions;
let city: City;
beforeAll(async () => { await initPhysics(); city = await loadTestCity(true, null, true); }, 60000);
const fresh = (seed = 3): Simulation => { const sim = new Simulation(city, seed); sim.career!.begin(); sim.onFoot = false; return sim; };

describe('сюжет', () => {
  it('все места стоят на улицах, до каждой цели есть дорога, сроки посильные', () => {
    const sim = fresh(), { missions } = sim, router = sim.trials!['router'], a = emptySpot(), b = emptySpot(), route = new Route(), real = (e: { a: number; b: number }) => router.core[e.a] === 1 && router.core[e.b] === 1;
    expect(new Set(MISSIONS.map((m) => m.id)).size).toBe(MISSIONS.length);
    for (const m of missions!.list) {
      let at = m.start;
      expect(Math.hypot(at.x - m.plan.at[0], at.z - m.plan.at[1]), m.plan.title).toBeLessThan(60);
      m.plan.steps.forEach((s, k) => {
        expect(s.text.length, s.text).toBeLessThan(60);
        for (const [who, text] of s.say ?? []) { expect(who.length).toBeGreaterThan(2); expect(text.length, text).toBeLessThan(110); }
        if (s.chain) expect(k, 'у связанного шага должно быть начало').toBeGreaterThan(0);
        const to = m.marks[k];
        if (!to) return;
        if (s.do !== 'fly' && s.do !== 'land') {
          expect(router.snap(at.x, at.z, null, a, real) && router.snap(to.x, to.z, null, b, real) && router.find(a, b, route), `${m.plan.title}, шаг ${k + 1}`).toBe(true);
          expect(route.total).toBeGreaterThan(200); expect(route.total).toBeLessThan(9000);
          if (s.pace) expect(s.pace * 3.6, 'средняя скорость выше разумной').toBeLessThan(52);
        }
        at = to;
      });
    }
  });

  it('открыто сразу несколько миссий, трудную можно отложить', () => {
    const m = fresh().missions!;
    expect(m.list.filter((q) => m.open(q.i)).length).toBe(M.ahead);
    m.recall({ apples: [2, 150], timur: [1, 130] });
    expect(m.passed).toBe(2); expect(m.stars).toBe(3); expect(m.open(4)).toBe(true); expect(m.open(5)).toBe(false); expect(m.next!.plan.id).toBe('air');
    expect(m.save()).toEqual({ apples: [2, 150], timur: [1, 130] });
    const raw = (missions: unknown) => JSON.stringify({ day: 1, seen: 0, streak: 0, last: 0, count: [0, 0, 0], paid: [false, false, false], spots: [], laps: [], missions });
    expect(parseQuests(raw({ apples: [2, 150], air: 'x', king: [9, 1] }))!.missions).toEqual({ apples: [2, 150] });
    expect(parseQuests(raw(undefined))!.missions).toEqual({});
  });

  it('деньги платят один раз, звёзды добирают, повтор стоит дешевле', () => {
    const sim = fresh(), m = sim.missions!, pay = MISSIONS[0]!.pay, win = (hits: number, time: number): number => { m.begin(0, { x: 0, z: 0 }, true); m.travel = null; m.moving = false; m.hits = hits; m.time = time; m['win'](); const { money } = m.result!; m.close(); return money; };
    expect(win(99, 999)).toBe(pay); expect(m.list[0]!.stars).toBe(1);
    expect(win(0, 100)).toBe(pay * M.star * 2); expect(m.list[0]!.stars).toBe(3); expect(m.list[0]!.best).toBe(100);
    expect(win(0, 120)).toBe(pay * M.repeat); expect(m.list[0]!.best).toBe(100);
  });

  it('сорвалась: повтор с отметки, потом легче, потом шаг можно пропустить', async () => {
    const sim = fresh(), m = sim.missions!, h = new Hero(sim, 20);
    m.begin(1, { x: 9999, z: 9999 }, true); expect(m.travel).not.toBeNull(); expect(m.running).toBe(false);
    await h.travel(); expect(m.running).toBe(true);
    const limit = m.left;
    for (let k = 1; k <= M.skip; k++) {
      m.left = 0.001; sim.step({ ...emptyInput(), handbrake: true });
      expect(m.phase).toBe('fail'); expect(m.why).toBe('Время вышло'); expect(m.skippable).toBe(k >= M.skip);
      // Пока висит вопрос, игра не стоит, но и не засчитывает ничего.
      const t = m.time; sim.step(emptyInput()); expect(m.time).toBe(t);
      if (k < M.skip) { m.again(false); await h.travel(); }
    }
    expect(m.fails).toBe(M.skip);
    m.again(false); await h.travel(); expect(m.left).toBeGreaterThan(limit * 1.1); expect(m.left).toBeLessThanOrEqual(limit * (1 + M.most) + 1);
    m.left = 0.001; sim.step(emptyInput()); m.skip(); expect(m.step).toBe(1); expect(m.phase).toBe('run');
    // Ушли в город: миссия не держит.
    sim.restart(); expect(m.phase).toBe('idle'); expect(sim.busy).toBe(false); expect(m.rival.on).toBe(false);
  }, 30000);

  it('хрупкий груз теряет от ударов, но не от кочек', async () => {
    const sim = fresh(), m = sim.missions!, h = new Hero(sim, 20);
    m.begin(0, { x: 9999, z: 9999 }, true); await h.travel(); m['enter'](1);
    for (let n = 0; n < 60 * 12; n++) await h.tick(n);
    const was = m.cargo, hits = m.hits; expect(was).toBeGreaterThan(0.9 - hits * 0.3);
    sim.car['expected'].x = sim.car.vel.x + 8; const { hit } = sim.car; Object.assign(sim.car, { hit: 8 }); m['bump'] = 0; m.after(sim); Object.assign(sim.car, { hit });
    expect(m.cargo).toBeLessThan(was - 0.3); expect(m.hits).toBe(hits + 1);
  }, 30000);

  it('соперник едет сам: рядом настоящей машиной, вдали по пути, и не ползёт', async () => {
    const sim = fresh(), m = sim.missions!, h = new Hero(sim, 20), { rival } = m;
    m.begin(2, { x: 9999, z: 9999 }, true); await h.travel();
    expect(m.held).toBe(true); const x = sim.car.pos.x;
    for (let n = 0; n < 60 * 2.5; n++) { await h.tick(n); } expect(Math.abs(sim.car.pos.x - x)).toBeLessThan(1); expect(rival.solid).toBe(true);
    const from = rival.left; let solid = 0, n = 0;
    for (; n < 60 * 40; n++) { h.input.throttle = 0; sim.step({ ...emptyInput(), handbrake: true }); if (n % 30 === 0) await city.ensure(rival.pos.x, rival.pos.z, 120); if (rival.solid) solid++; }
    expect(from - rival.left).toBeGreaterThan(40 * 11); expect(solid).toBeGreaterThan(60); expect(solid).toBeLessThan(60 * 30);
  }, 40000);
});

describe('миссия вместе', () => {
  const info = { host: 500, n: 1, plan: 1, tries: 0, step: 0, phase: GO, left: 90, rival: null };
  it('чужие данные проверяются', () => {
    const w = packMission({ ...info, rival: [1200.123, 22.22, -5, 6, 1.23456] });
    expect(parseMission(w.i, w.o)).toEqual({ ...info, rival: [1200.1, 22.2, -5, 6, 1.235] });
    for (const bad of [null, [], [500, 1, 99, 0, 0, 1, 1], [500, 1, 1, 0, 7, 1, 1], [500, 1, 1, 0, 0, 9, 1], [NaN, 1, 1, 0, 0, 1, 1], ['500', 1, 1, 0, 0, 1, 1], [500, 1.5, 1, 0, 0, 1, 1]]) expect(parseMission(bad, null)).toBeNull();
    expect(parseMission(w.i, [1, 2, 3])!.rival).toBeNull(); expect(parseMission(w.i, [1, 1e9, 0, 0, 0])!.rival).toBeNull();
    expect(JSON.stringify(w).length).toBeLessThan(120);
  });
  it('друг присоединяется, идёт за хозяином, повторяет и заканчивает вместе с ним', () => {
    const A = fresh(3), B = fresh(4), a = A.missions!, b = B.missions!; a.me = 500; b.me = 900;
    const wire = (from: Simulation, to: Simulation, j: number): void => { const f = to.friends.list[0]!, s = from.missions!.shared; Object.assign(f, { on: true, away: false, heard: f.heard + 1 }); f.state = { ...(f.state ?? {}), j, name: 'Друг', mode: 0, mission: s ? parseMission(...((w) => [w.i, w.o] as const)(packMission(s))) : null } as never; f.at.x = from.car.pos.x; f.at.z = from.car.pos.z; };
    const arrive = (s: Simulation): void => { s.missions!.travel = null; s.missions!.arrive(); };
    a.begin(1, { x: 9e3, z: 9e3 }, true); arrive(A); wire(A, B, 500);
    expect(b.call).toBe(B.friends.list[0]); expect(b.join(b.call!)).toBe(true); expect(b.lead).toBe(false); arrive(B);
    wire(B, A, 900); expect(a.party()).toBe(1);
    // Шаг сделал помощник: он засчитан обоим.
    b['done'](); expect(b.step).toBe(1); wire(B, A, 900); a.after(A); expect(a.step).toBe(1);
    // Сорвалось у хозяина: помощник ждёт и начинает снова вместе с ним.
    a['fail']('Время вышло'); expect(a.shared!.phase).toBe(FAILED); wire(A, B, 500); b.after(B); expect(b.phase).toBe('fail'); b.again(false); expect(b.phase).toBe('fail');
    a.again(false); arrive(A); wire(A, B, 500); b.after(B); expect(b.phase).toBe('run'); expect(b.travel).not.toBeNull(); arrive(B);
    a['win'](); wire(A, B, 500); b.after(B); expect(b.phase).toBe('won'); expect(b.result!.together).toBe(true); expect(b.list[1]!.stars).toBeGreaterThan(0); expect(B.wallet.money).toBeGreaterThan(MISSIONS[1]!.pay);
  });
  it('хозяин вышел из города: помощник свободен', () => {
    const B = fresh(5), b = B.missions!, f = B.friends.list[0]!; b.me = 900;
    Object.assign(f, { on: true, away: false }); f.state = { j: 500, name: 'Друг', mode: 0, mission: info } as never;
    expect(b.join(f)).toBe(true); b.travel = null; b.arrive(); Object.assign(f, { on: false }); b.after(B);
    expect(b.phase).toBe('idle'); expect(b.broken).toContain('вышел');
  });
});
