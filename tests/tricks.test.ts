import { beforeAll, describe, expect, it } from 'vitest';
import { CONFIG } from '../src/config';
import { emptyInput } from '../src/sim/car';
import { initPhysics } from '../src/sim/physics';
import { Simulation } from '../src/sim/simulation';
import { stockTune, tuned } from '../src/sim/tuning';
import { parseSave, restore, snapshot } from '../src/ui/save';
import { gameLink, rivalOf } from '../src/ui/share';
import { loadTestCity } from './helpers/city';

const breathe = () => new Promise<void>((r) => setImmediate(r));
beforeAll(initPhysics);
/** Машина на прямом участке Абая, без движения вокруг. */
async function ready() {
  const city = await loadTestCity(true, { x: -328, y: 0, z: 2248, yaw: 1.6 }), sim = new Simulation(city, 1), input = emptyInput();
  sim.density = 0; if (sim.onFoot) { sim.walker.leave(); sim.mode = 'car'; }
  let k = 0;
  const step = async (n: number) => { for (let i = 0; i < n; i++) { sim.step(input); if (++k % 6 === 0) await breathe(); } };
  await step(60);
  return { city, sim, input, step };
}

describe('возможности машины', () => {
  it('мотор ускоряет, а без доработок машина прежняя', async () => {
    const stock = CONFIG.cars.cab;
    expect(tuned(stock, stockTune())).toBe(stock);
    const { sim, input, step } = await ready(), run = async () => { sim.restart({ x: -328, y: sim.model.heightAt(-328, 2248), z: 2248, yaw: sim.car.yaw }); sim.walker.leave(); sim.mode = 'car'; await step(30); input.throttle = 1; await step(300); const v = sim.car.vx; input.throttle = 0; return v; };
    const before = await run();
    sim.taxi!.purse.money = 200_000;
    for (let i = 0; i < 3; i++) expect(sim.career!.upgrade('engine')).toBe('ok');
    expect(sim.career!.upgrade('engine')).toBe('have');
    expect(await run()).toBeGreaterThan(before * 1.06);
  }, 60_000);

  it('закись даёт рывок, пустеет и наполняется', async () => {
    const { sim, input, step } = await ready(), s = sim.stunts!;
    input.throttle = 1; input.boost = true; await step(30); expect(s.burning).toBe(false);
    sim.taxi!.purse.money = 50_000; expect(sim.career!.upgrade('nitro')).toBe('ok');
    await step(40); expect(s.burning).toBe(true); const v = sim.car.vx; await step(60); expect(sim.car.vx).toBeGreaterThan(v + 4);
    await step(120); expect(s.burning).toBe(false); expect(s.gas).toBeLessThan(0.2);
    input.boost = false; input.throttle = 0; input.brake = 0; await step(600); expect(s.gas).toBeGreaterThan(0.2);
  }, 60_000);

  it('занос приносит деньги, а удар их отнимает', async () => {
    const { sim, step } = await ready(), s = sim.stunts!, { purse } = sim.taxi!, slide = (n: number) => { for (let i = 0; i < n; i++) s.step(false, 0, true, true); };
    const fake = { grounded: true, driftAngle: 0.6, vx: 14, speed: 15, impact: 0, throttle: 1, reversing: false, push: 0 };
    Object.assign(s, { car: fake });
    const had = purse.money; slide(180); expect(s.chain).toBeGreaterThan(60);
    fake.driftAngle = 0; slide(70); expect(s.prize?.money).toBeGreaterThan(100); expect(purse.money).toBe(had + s.prize!.money);
    fake.driftAngle = 0.6; slide(180); fake.impact = 5; slide(1); expect(s.chain).toBe(0); expect(s.broken).toBe(true); expect(purse.money).toBe(had + s.prize!.money);
    void step;
  }, 60_000);

  it('от гудка пешеход уходит с дороги', async () => {
    const { sim } = await ready(), people = sim.people!, p = people.list[0]!;
    Object.assign(p, { on: true, x: 0, z: 8, state: 0, held: false, seat: false });
    const before = people.scared; people.hear(0, 0, 0, 1);
    expect(people.scared).toBeGreaterThan(before); expect(Math.abs(p.vx)).toBeGreaterThan(1);
  }, 60_000);

  it('доработки сохраняются, старое сохранение читается', async () => {
    const { sim, city } = await ready();
    sim.taxi!.purse.money = 100_000; sim.career!.upgrade('tires'); sim.career!.upgrade('nitro');
    const raw = JSON.parse(JSON.stringify(snapshot(sim))) as Record<string, unknown>, other = new Simulation(city, 2);
    restore(other, parseSave(JSON.stringify(raw))!);
    expect(other.career!.tune).toEqual(sim.career!.tune); expect(other.car.spec.tire.frontGrip).toBeCloseTo(sim.car.spec.tire.frontGrip);
    delete raw.tune; expect(parseSave(JSON.stringify(raw))!.tune).toEqual([]);
  }, 60_000);

  it('с каждого места старта можно поехать', async () => {
    const city = await loadTestCity(false, null, true);
    for (const p of CONFIG.start.places) {
      if (!p.at) continue;
      const o = city.nearestRoadPose(p.at[0], p.at[1], p.at[2], { x: 0, y: 0, z: 0, yaw: 0 });
      expect(Math.hypot(o.x - p.at[0], o.z - p.at[1]), p.title).toBeLessThan(40);
    }
  }, 60_000);

  it('ссылка-вызов хранит время и не верит мусору', () => {
    expect(rivalOf('?race=83.4')).toBe(83.4); expect(rivalOf('?race=abc')).toBe(0); expect(rivalOf('?race=1')).toBe(0); expect(rivalOf('')).toBe(0);
    Object.assign(globalThis, { location: { href: 'https://example.com/game/?test&x=1#a' } });
    expect(gameLink()).toBe('https://example.com/game/'); expect(gameLink(83.42)).toBe('https://example.com/game/?race=83.4');
  });
});
