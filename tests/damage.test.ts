import { beforeAll, describe, expect, it } from 'vitest';
import { CONFIG, type CarId } from '../src/config';
import { renderEngine } from '../src/audio/synth';
import { Car, emptyInput } from '../src/sim/car';
import { Career } from '../src/sim/career';
import { packDents, packState, parseState, unpackDents } from '../src/sim/friends';
import { createPhysics, initPhysics, type PhysicsWorld, RAPIER } from '../src/sim/physics';
import { Wallet } from '../src/sim/wallet';
import { parseSave } from '../src/ui/save';
import { createTestground } from '../src/world/testground';

beforeAll(initPhysics);
const STEP = CONFIG.sim.step;
function make(id: CarId): { car: Car; world: PhysicsWorld; go: (sec: number, t?: number, steer?: number) => void } {
  const model = createTestground(), world = createPhysics(model), car = new Car(world, { x: 5, y: model.heightAt(5, -90), z: -90, yaw: 0 }, CONFIG.cars[id]), input = emptyInput();
  return { car, world, go: (sec, t = 0, steer = 0) => { input.throttle = t; input.steer = steer; for (let i = 0; i < sec / STEP; i++) { car.update(input, STEP); world.world.step(); car.afterStep(); } } };
}
/** Разгоняет машину в бетонную стену впереди. */
function crash(id: CarId, v: number, frail = true): Car {
  const { car, world, go } = make(id); car.frail = frail; go(0.5);
  world.world.createCollider(RAPIER.ColliderDesc.cuboid(6, 3, 0.5).setTranslation(car.pos.x, car.pos.y + 1, car.pos.z + 9));
  car.body.setLinvel({ x: 0, y: 0, z: v }, true); go(1.4);
  return car;
}

describe('поломки', () => {
  it('лобовой удар мнёт перед, чем быстрее, тем сильнее; лёгкое касание не оставляет следа', () => {
    const soft = crash('cab', 2), town = crash('cab', 10), hard = crash('cab', 24);
    expect(soft.wear).toBe(0);
    expect(town.dents[0]).toBeGreaterThan(0.25); expect(town.dents[0]).toBeLessThan(0.7); expect(town.dents[1]).toBe(0);
    expect(hard.dents[0]).toBeGreaterThan(town.dents[0]! + 0.2);
    expect(hard.health).toBeLessThan(0.85); expect(hard.health).toBeGreaterThan(1 - CONFIG.damage.weak[1]! - 0.001);
    expect(crash('cab', 24, false).wear).toBe(0);
  });
  it('разбитый мотор слабее, но машина доезжает сама', () => {
    const a = make('cab'), b = make('cab'); b.car.frail = true; b.car.dents.fill(1);
    a.go(6, 1); b.go(6, 1);
    expect(b.car.vx).toBeLessThan(a.car.vx * 0.75); expect(b.car.vx).toBeGreaterThan(6);
  });
  it('битый бок уводит в свою сторону, руль это пересиливает', () => {
    const { car, go } = make('cab'); car.frail = true; car.dents[2] = 1; go(4, 0.6);
    const drift = car.yaw; expect(Math.abs(drift)).toBeGreaterThan(0.05);
    go(3, 0.5, -Math.sign(drift)); expect(Math.sign(car.yawRate)).toBe(-Math.sign(drift));
  });
  it('ремонт по битости, без денег берут, сколько есть; у каждой машины свои вмятины', () => {
    const { car } = make('oldSedan'), purse = new Wallet(), career = new Career(purse, car);
    purse.money = 20000; expect(career.repair()).toBe('have');
    car.dents.fill(1); expect(career.wear).toBe(1); expect(career.bill()).toBe(CONFIG.damage.price); expect(career.bill(CONFIG.damage.shop)).toBe(CONFIG.damage.price * CONFIG.damage.shop);
    career.take('volt'); expect(car.wear).toBe(0); career.take('oldSedan'); expect(car.wear).toBe(1);
    purse.money = 700; expect(career.repair()).toBe('ok'); expect(purse.money).toBe(0); expect(car.wear).toBe(0);
  });
  it('вмятины переживают сохранение и доходят до друзей', () => {
    const save = { money: 1, x: 0, z: 0, yaw: 0, hours: 9, cars: ['cab'], car: 'cab', hurt: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0.5, 2, 'x', 1] };
    expect(parseSave(JSON.stringify(save))!.hurt!.slice(12)).toEqual([0.5, 0, 0, 1]);
    const out = new Float32Array(4); unpackDents(packDents([1, 0, 0.5, 0.2]), out); expect(out[0]).toBe(1); expect(out[1]).toBe(0); expect(out[2]).toBeCloseTo(0.5, 0); expect(out[3]).toBeCloseTo(0.2, 1);
    const raw = packState({ t: 1, j: 1, name: 'А', woman: false, mode: 0, car: 'volt', paint: 1, flags: 0, hurt: 9050, pose: Float32Array.from([0, 0, 0, 0, 0, 0, 1, 0, 0, 0, 0, 0]), body: new Float32Array(8), said: 0, phrase: 0, best: 0, host: 0, seat: 0, hours: 1, rain: 0, race: null });
    expect(parseState(raw)!.hurt).toBe(9050); expect(parseState({ ...raw, y: 'зло' })!.hurt).toBe(0);
  });
});

describe('новые машины', () => {
  const to100 = (id: CarId): number => { const { car, go } = make(id); go(0.3); let t = 0; while (car.vx < 27.8 && t < 13) { go(STEP, 1); t += STEP; } return t; };
  it('разгон у каждой свой: лифтбек резвее делового седана, кроссовер между ними и обычным', () => {
    const t = Object.fromEntries((['cab', 'falcon', 'breeze', 'volt'] as const).map((id) => [id, to100(id)])); console.log(t);
    expect(t.volt).toBeLessThan(6.5); expect(t.volt).toBeGreaterThan(3.5); expect(t.falcon).toBeLessThan(t.cab!); expect(t.breeze).toBeLessThan(9.5);
  }, 20000);
  it('электромотор: одна передача, тяга сразу, сам притормаживает, звук без разрыва', () => {
    const { car, go } = make('volt'); go(0.3); go(0.5, 1); expect(car.vx).toBeGreaterThan(1.5); go(4, 1); expect(car.drivetrain.gear).toBe(0);
    const v = car.vx; go(1.5); expect(car.vx).toBeLessThan(v - 1.5); expect(car.vx).toBeGreaterThan(0);
    const b = renderEngine(CONFIG.cars.volt.look.voice, 6000, 1, 24000); let jump = 0; for (let i = 1; i < b.length; i++) jump = Math.max(jump, Math.abs(b[i]! - b[i - 1]!));
    expect(Math.abs(b[0]! - b[b.length - 1]!)).toBeLessThan(jump + 0.02); for (const x of b) expect(Number.isFinite(x)).toBe(true);
  });
});
