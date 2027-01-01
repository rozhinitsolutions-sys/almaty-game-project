import { beforeAll, describe, expect, it } from 'vitest';
import { CONFIG } from '../src/config';
import { initPhysics } from '../src/sim/physics';
import { Simulation } from '../src/sim/simulation';
import { starsFor, type Outcome } from '../src/sim/trials';
import { parseQuests, parseSave, restore, snapshot } from '../src/ui/save';
import type { City } from '../src/world/city';
import { loadTestCity } from './helpers/city';
import { Racer } from './helpers/racer';

const T = CONFIG.trials;
let city: City, sim: Simulation, bot: Racer;
beforeAll(async () => { await initPhysics(); city = await loadTestCity(true, null, true); sim = new Simulation(city, 1); bot = new Racer(sim); sim.onFoot = false; sim.lawless = true; }, 60_000);
const by = (id: string) => sim.trials!.list.find((t) => t.id === id)!;

describe('испытания на улицах', () => {
  it('ворота стоят поперёк настоящих дорог, у зон есть короткий путь, разгон ведёт прямо к воротам', () => {
    const t = sim.trials!, pose = { x: 0, y: 0, z: 0, yaw: 0 };
    expect(new Set(t.list.map((q) => q.id)).size).toBe(t.list.length); expect(t.list.length).toBe(T.places.length);
    for (const q of t.list) {
      const at = T.places[q.i]!.at; expect(Math.hypot(q.gate.x - at[0], q.gate.z - at[1]), q.id).toBeLessThan(40);
      expect(q.goals[0], q.id).toBeLessThan(q.goals[1]); expect(q.goals[1], q.id).toBeLessThan(q.goals[2]);
      if (q.end) { expect(q.length, q.id).toBeGreaterThan(500); expect(q.length, q.id).toBeLessThan(2500); }
      t.line(q, pose); const d = Math.hypot(pose.x - q.gate.x, pose.z - q.gate.z);
      expect(d, q.id).toBeGreaterThan(20); if (q.kind === 'radar') expect(d, q.id).toBeGreaterThan(q.id === 'first' ? 80 : 190);
    }
    // Новичку недалеко: первые ворота на той же улице, по прямой.
    const { spawn } = city, first = t.next(spawn.x, spawn.z)!; expect(Math.hypot(first.gate.x - spawn.x, first.gate.z - spawn.z)).toBeLessThan(200);
  });
  it('радар меряет скорость, седан берёт две звезды, деньги и опыт приходят один раз', async () => {
    const t = by('abylai'), { wallet, driver } = sim; sim.density = 0; sim.career!.take('cab');
    const money = wallet.money, v = await bot.run(t, 70, 'line');
    expect(v!).toBeGreaterThan(t.goals[1]); expect(t.stars).toBe(2); expect(t.best).toBe(v);
    expect(wallet.money - money).toBeGreaterThanOrEqual(T.prize[0]! + T.prize[1]!); expect(driver.xp).toBe(2 * T.xp);
    const had = wallet.money; await bot.run(t, 20, 'line'); expect(t.best).toBe(v); expect(t.stars).toBe(2); expect(wallet.money).toBe(had);
  }, 60_000);
  it('третью звезду радара берёт спорткар', async () => {
    sim.career!.take('sport'); expect(await bot.run(by('nazarbaev'), 70, 'line')).toBeGreaterThan(by('nazarbaev').goals[2]); expect(by('nazarbaev').stars).toBe(3); sim.career!.take('cab');
  }, 60_000);
  it('зону заноса можно проехать до конца, без заноса звезды нет', async () => {
    const t = by('d-arbat'); expect(await bot.run(t, 15, 'line')).toBeLessThan(t.goals[0]); expect(t.stars).toBe(0); expect(sim.trials!.active).toBeNull();
  }, 90_000);
  it('в зоне обгоны впритирку среди настоящего потока приносят звёзды', async () => {
    sim.density = 1; const t = by('p-farabi'), v = await bot.run(t, 20, 'close'); sim.density = 0;
    expect(v!).toBeGreaterThanOrEqual(t.goals[0]); expect(t.stars).toBeGreaterThan(0);
  }, 90_000);
  it('ушёл из зоны — попытка прервана, итога нет', () => {
    const t = sim.trials!, q = by('p-tole'); sim.restart({ x: q.gate.x, y: q.gate.y, z: q.gate.z, yaw: q.gate.yaw }, true);
    t['begin'](q); expect(t.active).toBe(q); sim.car.teleport({ x: q.gate.x + 300, y: q.gate.y, z: q.gate.z + 300, yaw: 0 }); t.step(true);
    expect(t.active).toBeNull(); expect(t.broken).not.toBe(''); expect(t.result as Outcome | null).toBeNull();
  });
  it('навигатор ведёт к следующему испытанию', () => {
    const t = sim.trials!, { spawn } = city; sim.restart(spawn, true);
    const q = t.next(spawn.x, spawn.z)!; expect(q.stars).toBeLessThan(3);
    expect(sim.lead({ id: q.id, title: q.title, x: q.gate.x, z: q.gate.z, yaw: q.gate.yaw })).toBe(true);
    const { route } = sim.guide!; expect(Math.hypot(route.x[route.n - 1]! - q.gate.x, route.z[route.n - 1]! - q.gate.z)).toBeLessThan(15); sim.guide!.stop();
  });
  it('звёзды переживают сохранение, старое сохранение таксиста открывается с деньгами', () => {
    const raw = JSON.stringify(snapshot(sim)), other = new Simulation(city, 2); restore(other, parseSave(raw)!);
    const q = parseQuests(JSON.stringify({ ...sim.quests!.save(), laps: [], trials: sim.trials!.save() }))!; other.trials!.recall(q.trials); expect(other.trials!.stars).toBe(sim.trials!.stars); expect(other.trials!.stars).toBeGreaterThan(3);
    expect(other.wallet.money).toBe(sim.wallet.money); expect(other.driver.level).toBe(sim.driver.level);
    const old = JSON.parse(raw) as Record<string, unknown>; for (const k of ['xp', 'trials']) delete old[k];
    Object.assign(old, { money: 43210, trips: 17, rating: 4.8, best: 900, rides: [{ fare: 900, to: 'Арбат' }] });
    const s = parseSave(JSON.stringify(old)); expect(s).not.toBeNull(); restore(other, s!); expect(other.wallet.money).toBe(43210); expect(other.driver.level).toBe(1);
  });
  it('звёзды считаются по порогам', () => { const t = { goals: [3, 7, 12] as const }; expect([2, 3, 7, 11, 12].map((v) => starsFor(t, v))).toEqual([0, 1, 2, 2, 3]); });
});
