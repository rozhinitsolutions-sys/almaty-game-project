import { beforeAll, describe, expect, it } from 'vitest';
import { CONFIG } from '../src/config';
import { emptyInput } from '../src/sim/car';
import { initPhysics } from '../src/sim/physics';
import { emptyFly, type FlyInput } from '../src/sim/plane';
import { Simulation } from '../src/sim/simulation';
import { emptyWalk } from '../src/sim/walker';
import type { City } from '../src/world/city';
import { wrapAngle } from '../src/world/math';
import { loadTestCity } from './helpers/city';
import { steer } from './helpers/hover';

const drive = emptyInput(), walk = emptyWalk(), DT = CONFIG.sim.step, C = CONFIG.heli;
let city: City;
beforeAll(async () => { await initPhysics(); city = await loadTestCity(true, null, true); });

const board = () => { const sim = new Simulation(city, 5); sim.stepOut(); expect(sim.toHeli()).toBe(true); return { sim, h: sim.heli!, fly: emptyFly() }; };
const run = (sim: Simulation, fly: FlyInput, seconds: number, each?: (t: number) => void) => { for (let t = 0; t < seconds; t += DT) { each?.(t); sim.step(drive, walk, fly); } };
/** Подогнать тайлы: в тесте нет кадров, между которыми они грузятся. */
const load = async (x: number, z: number) => { await city.ensure(x, z, 200); };

describe('вертолёт', () => {
  it('раскручивает винт, взлетает и сам висит на месте, когда клавиши отпущены', () => {
    const { sim, h, fly } = board(), y0 = h.pos.y;
    expect(h.onGround).toBe(true); expect(Math.abs(h.height)).toBeLessThan(0.4);
    fly.lever = 1; run(sim, fly, 1.5);
    // Пока винт не раскручен, тяги нет.
    expect(h.pos.y - y0).toBeLessThan(0.2);
    run(sim, fly, 5); expect(h.pos.y - y0).toBeGreaterThan(20); expect(h.vel.y).toBeGreaterThan(7);
    fly.lever = 0; run(sim, fly, 3); const { x, y, z } = h.pos;
    run(sim, fly, 10);
    expect(Math.hypot(h.pos.x - x, h.pos.z - z)).toBeLessThan(1); expect(Math.abs(h.pos.y - y)).toBeLessThan(0.5); expect(h.crashed).toBe(false);
  });

  it('летит вперёд быстрее 200 км/ч, поворачивает креном и останавливается пробелом', () => {
    const { sim, h, fly } = board();
    fly.lever = 1; run(sim, fly, 16); fly.lever = 0; fly.pitch = -1; run(sim, fly, 26);
    expect(h.speed * 3.6).toBeGreaterThan(200); expect(h.speed * 3.6).toBeLessThan(270);
    const yaw = h.yaw; fly.roll = 1; run(sim, fly, 3);
    // Крен влево ведёт влево: курс растёт.
    expect(wrapAngle(h.yaw - yaw)).toBeGreaterThan(0.3);
    fly.roll = fly.pitch = 0; fly.stop = true; run(sim, fly, 22);
    expect(h.speed).toBeLessThan(2); expect(h.crashed).toBe(false);
  }, 30000);

  it('садится на плоскую крышу, лётчик выходит и стоит на ней, потом улетает', async () => {
    const { sim, h, fly } = board(), air = sim.air!, start = city.start;
    // Ближайшая большая плоская крыша не ниже 12 м.
    let best = { d: 1e9, x: 0, z: 0, y: 0 };
    for (let x = start.x - 260; x < start.x + 260; x += 6) for (let z = start.z - 260; z < start.z + 260; z += 6) {
      const y = air.deck(x, z), d = Math.hypot(x - start.x, z - start.z);
      if (d >= best.d || y - city.heightAt(x, z) < 12) continue;
      let ok = true;
      for (let a = 0; a < 12 && ok; a++) for (const r of [3, 6]) if (Math.abs(air.roof(x + Math.sin(a * 0.5236) * r, z + Math.cos(a * 0.5236) * r) - y) > 0.6) ok = false;
      if (ok) best = { d, x, z, y };
    }
    expect(best.d).toBeLessThan(260);
    await load(best.x, best.z);
    fly.lever = 1; run(sim, fly, 9);
    run(sim, fly, 60, () => steer(h, fly, best.x, best.z, best.y + 25));
    expect(Math.hypot(h.pos.x - best.x, h.pos.z - best.z)).toBeLessThan(2);
    let touch = 0;
    run(sim, fly, 25, () => { if (h.onGround) Object.assign(fly, emptyFly()); else { steer(h, fly, best.x, best.z, 0); fly.lever = -1; } touch = Math.max(touch, h.touch); });
    expect(h.crashed).toBe(false); expect(h.onGround).toBe(true); expect(touch).toBeGreaterThan(0); expect(touch).toBeLessThan(4);
    expect(Math.abs(h.pos.y - C.skid - best.y)).toBeLessThan(0.1);
    expect(sim.door()).toBe('climbOut'); expect(sim.mode).toBe('foot');
    run(sim, fly, 3);
    expect(Math.abs(sim.walker.pos.y - best.y)).toBeLessThan(0.15); expect(sim.walker.grounded).toBe(true);
    expect(sim.door()).toBe('board'); expect(sim.mode).toBe('heli');
    fly.lever = 1; run(sim, fly, 9); expect(h.pos.y).toBeGreaterThan(best.y + 15);
  }, 60_000);

  it('в стену на скорости разбивается, а тихо задев её винтом, отскакивает', () => {
    const { h, sim } = board(), air = sim.air!, start = city.start;
    // Стена к северу от площадки: идём, пока не встретим дом выше 12 м.
    let wall: [number, number] | null = null;
    for (let a = 0; a < 6.28 && !wall; a += 0.1) for (let r = 30; r < 200; r += 1) {
      const x = C.pad.x + Math.sin(a) * r, z = C.pad.z + Math.cos(a) * r;
      if (air.roof(x, z) > city.heightAt(x, z) + 14) { wall = [a, r]; break; }
      if (air.tree(x, z) > -1e8 || air.roof(x, z) > -1e8) break;
    }
    expect(wall).not.toBeNull(); expect(start).toBeDefined();
    const [a, r] = wall!, sn = Math.sin(a), cs = Math.cos(a), put = (v: number, back: number) => { h.place(C.pad.x + sn * (r - back), C.pad.z + cs * (r - back), a); h.pos.y += 8; h.rpm = 1; h.running = true; h.onGround = false; h.vel.x = sn * v; h.vel.z = cs * v; };
    put(4, 7); let hit = 0; const still = emptyFly();
    for (let i = 0; i < 240; i++) { h.step(still, DT); hit = Math.max(hit, h.hit); }
    expect(hit).toBeGreaterThan(0); expect(h.crashed).toBe(false); expect(h.damage).toBeGreaterThan(0);
    put(30, 20);
    for (let i = 0; i < 90; i++) h.step(still, DT);
    expect(h.crashed).toBe(true);
    // Выбраться из обломков можно, а новая машина ждёт на площадке.
    for (let i = 0; i < 200; i++) sim.step(drive, walk, still);
    expect(sim.door()).toBe('climbOut'); expect(sim.toHeli()).toBe(true); expect(h.crashed).toBe(false); expect(h.damage).toBe(0);
  });

  it('с высоты прыгают с парашютом, а пустой вертолёт снижается сам', () => {
    const { sim, h, fly } = board();
    fly.lever = 1; run(sim, fly, 5); expect(sim.door()).toBe('low'); run(sim, fly, 25);
    expect(sim.door()).toBe('jump'); expect(sim.mode).toBe('fall');
    const y = h.pos.y; let fast = 0; run(sim, fly, 8, () => { fast = Math.max(fast, sim.chute!.speed); }); expect(h.pos.y).toBeLessThan(y - 20);
    expect(fast).toBeGreaterThan(15);
  });

  it('севший на улицу вертолёт поток объезжает или ждёт, насквозь не едет', () => {
    const { sim, h, fly } = board(), at = { x: 0, z: 0, tx: 0, tz: 1 };
    for (const p of city.net!.paths) { if (p.len < 90) continue; p.at(p.len * 0.6, at); if (Math.hypot(at.x - C.pad.x, at.z - C.pad.z) < 260) break; }
    h.place(at.x, at.z, Math.atan2(at.tx, at.tz)); sim.traffic!.clear(at.x, at.z, 9);
    sim.mode = 'heli';
    let near = 1e9;
    run(sim, fly, 40, () => { for (const c of sim.traffic!.cars) if (c.on) near = Math.min(near, Math.hypot(c.x - h.pos.x, c.z - h.pos.z)); });
    expect(near).toBeGreaterThan(2.2);
  }, 30_000);

  it('у края карты сам поворачивает домой', () => {
    const { sim, h, fly } = board(), { info } = city.files.land!;
    h.pos.x = h.prev.x = info.x1 - 600; h.pos.z = h.prev.z = 0; h.pos.y = h.prev.y = city.heightAt(h.pos.x, 0) + 400; h.yaw = Math.PI / 2; h.rpm = 1; h.onGround = false; h.vel.x = 55;
    fly.pitch = -1; run(sim, fly, 40);
    expect(h.pos.x).toBeLessThan(info.x1 - 300); expect(h.vel.x).toBeLessThan(0); expect(h.crashed).toBe(false);
  });
});
