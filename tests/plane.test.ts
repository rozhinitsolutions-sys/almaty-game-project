import { beforeAll, describe, expect, it } from 'vitest';
import { CONFIG } from '../src/config';
import { emptyInput } from '../src/sim/car';
import { initPhysics } from '../src/sim/physics';
import { emptyFly, type Plane } from '../src/sim/plane';
import { Simulation } from '../src/sim/simulation';
import { emptyWalk } from '../src/sim/walker';
import type { City } from '../src/world/city';
import { clamp, wrapAngle } from '../src/world/math';
import { loadTestCity } from './helpers/city';
import { Pilot } from './helpers/pilot';

const drive = emptyInput(), walk = emptyWalk(), DT = CONFIG.sim.step;
let city: City;
beforeAll(async () => { await initPhysics(); city = await loadTestCity(true, null, true); });

/** Самолёт в воздухе: место, курс, скорость. */
function hang(p: Plane, x: number, y: number, z: number, yaw: number, v: number): void {
  p.pos.x = p.prev.x = x; p.pos.y = p.prev.y = y; p.pos.z = p.prev.z = z; p.rot.x = p.rot.z = 0; p.rot.y = Math.sin(yaw / 2); p.rot.w = Math.cos(yaw / 2);
  p.vel.x = Math.sin(yaw) * v; p.vel.y = 0; p.vel.z = Math.cos(yaw) * v; p.spin.x = p.spin.y = p.spin.z = 0; p.onGround = false; p.rpm = p.throttle = 0.5;
}
const start = () => city.files.land!.info.airfield.start;
const fresh = () => { const sim = new Simulation(city, 3); sim.stepOut(); expect(sim.toPlane()).toBe(true); return { sim, p: sim.plane!, pilot: new Pilot(sim) }; };

describe('самолёт', () => {
  it('заходит на полосу, садится и останавливается', () => {
    const { sim, p, pilot } = fresh(), s = start(), sn = Math.sin(s.yaw), cs = Math.cos(s.yaw), field = city.heightAt(s.x, s.z), { fly } = pilot;
    hang(p, s.x - sn * 2600, field + 150, s.z - cs * 2600, s.yaw, 45);
    p.gearDown = true; p.gear = 1; p.flaps = p.flapsAt = 2;
    let hit = 0;
    for (let t = 0; t < 150 && !(p.onGround && p.speed < 0.6); t += DT) {
      const along = (p.pos.x - s.x) * sn + (p.pos.z - s.z) * cs, aside = (p.pos.x - s.x) * cs - (p.pos.z - s.z) * sn;
      if (p.onGround) { fly.lever = -1; fly.pitch = 0; fly.roll = clamp(-aside * 0.05 - wrapAngle(p.yaw - s.yaw) * 2, -1, 1); fly.stop = true; } else {
        // Глиссада к точке в 250 м за торцом, у земли выравнивание.
        const want = field + 1.3 + Math.max(0, 250 - along) * 0.055, sink = p.height < 9 ? -0.5 - p.height * 0.16 : clamp((want - p.pos.y) * 0.25 - 2.2, -5, 1);
        fly.pitch = clamp((sink - p.vel.y) * 0.16, -0.6, 0.7); fly.lever = p.height < 7 ? -1 : clamp((38 - p.speed) * 0.5, -1, 1);
        fly.roll = clamp(-aside * 0.012 - wrapAngle(p.yaw - s.yaw) * 2.2, -0.5, 0.5);
      }
      sim.step(drive, walk, fly);
      if (p.touch > 0) { hit = Math.max(hit, p.touch); p.touch = 0; }
      expect(p.crashed).toBe(false);
    }
    expect(p.onGround).toBe(true); expect(p.speed).toBeLessThan(0.6); expect(hit).toBeGreaterThan(0); expect(hit).toBeLessThan(4);
    expect(Math.abs((p.pos.x - s.x) * cs - (p.pos.z - s.z) * sn)).toBeLessThan(25);
    // На стоянке можно выйти и снова сесть.
    expect(sim.door()).toBe('climbOut'); expect(sim.mode).toBe('foot');
    for (let i = 0; i < 40; i++) sim.step(drive, walk, fly);
    expect(sim.planeDistance()).toBeLessThan(4); expect(sim.door()).toBe('board'); expect(sim.mode).toBe('plane');
  }, 60_000);

  it('старт в небе: без рук летит дальше и ничего не задевает, потом самолёт снова на полосе', () => {
    const { at: [x, z, yaw], above, speed } = CONFIG.start.sky;
    for (const mode of ['arcade', 'simulator'] as const) {
      const sim = new Simulation(city, 3), p = sim.plane!;
      p.mode = mode;
      expect(sim.toSky(x, z, yaw, above, speed)).toBe(true);
      expect(sim.mode).toBe('plane');
      let low = Infinity;
      for (let i = 0; i < 60 * 15; i++) { sim.step(drive, walk, emptyFly()); low = Math.min(low, p.height); }
      expect(p.crashed, mode).toBe(false); expect(low, mode).toBeGreaterThan(150); expect(p.speed, mode).toBeGreaterThan(30);
      expect(sim.toPlane()).toBe(true); expect(p.onGround).toBe(true);
    }
  }, 60_000);

  it('в «Аркаде» сам выравнивается и держит высоту', () => {
    const { sim, p, pilot } = fresh(), { fly } = pilot;
    hang(p, 0, 700, -2000, 0, 65); p.throttle = p.rpm = 0.8; p.gearDown = false; p.gear = 0; p.flaps = p.flapsAt = 0;
    fly.roll = 1; for (let i = 0; i < 90; i++) sim.step(drive, walk, fly);
    expect(Math.abs(p.bank)).toBeGreaterThan(0.6);
    fly.roll = 0; for (let i = 0; i < 180; i++) sim.step(drive, walk, fly);
    expect(Math.abs(p.bank)).toBeLessThan(0.06);
    const y = p.pos.y; for (let i = 0; i < 600; i++) sim.step(drive, walk, fly);
    expect(Math.abs(p.pos.y - y)).toBeLessThan(12);
    // Полный вираж и закрылки: высота почти не меняется.
    fly.yaw = 1; const before = p.pos.y; for (let i = 0; i < 900; i++) sim.step(drive, walk, fly);
    expect(Math.abs(p.bank)).toBeGreaterThan(0.8); expect(Math.abs(p.pos.y - before)).toBeLessThan(25);
    fly.yaw = 0; p.flaps = 2; for (let i = 0; i < 300; i++) sim.step(drive, walk, fly);
    const low = p.pos.y; for (let i = 0; i < 600; i++) sim.step(drive, walk, fly);
    expect(Math.abs(p.pos.y - low)).toBeLessThan(15);
  });

  it('в «Симуляторе» сваливается без скорости и выходит из сваливания', () => {
    const { sim, p, pilot } = fresh(), { fly } = pilot;
    p.mode = 'simulator'; hang(p, 0, 1100, -2000, 0, 40); p.throttle = p.rpm = 0; p.gearDown = false; p.gear = 0; p.flaps = p.flapsAt = 0;
    let stalled = false;
    fly.pitch = 1; for (let i = 0; i < 60 * 12 && !stalled; i++) { sim.step(drive, walk, fly); stalled = p.stalled; }
    expect(stalled).toBe(true);
    fly.pitch = -0.5; fly.lever = 1; for (let i = 0; i < 60 * 5; i++) sim.step(drive, walk, fly);
    fly.pitch = 0.2; for (let i = 0; i < 60 * 4; i++) sim.step(drive, walk, fly);
    expect(p.stalled).toBe(false); expect(p.speed).toBeGreaterThan(38); expect(p.crashed).toBe(false); expect(p.height).toBeGreaterThan(100);
  });

  it('разбивается о дом, R ставит новый на полосу', () => {
    const { sim, p, pilot } = fresh(), { files } = city, h = files.houses;
    // Самый высокий дом подробной карты: летим прямо в него.
    let x = 0, z = 0, top = -1e9;
    for (let t = 0; t < h.from.length - 1; t++) for (let i = h.from[t]!; i < h.from[t + 1]!; i++) { const b = h.read(i, t), r = b.ring0, a = h.ringFrom[r]!, n = h.ringSize[r]!; if (b.top - b.base > top) { top = b.top - b.base; x = z = 0; for (let j = 0; j < n; j++) { x += h.x(b, a + j) / n; z += h.z(b, a + j) / n; } } }
    expect(top).toBeGreaterThan(30);
    hang(p, x, city.heightAt(x, z) + top * 0.7, z - 300, 0, 60); p.throttle = p.rpm = 0.8;
    for (let i = 0; i < 60 * 8 && !p.crashed; i++) sim.step(drive, walk, pilot.fly);
    expect(p.crashed).toBe(true); expect(Math.hypot(p.pos.x - x, p.pos.z - z)).toBeLessThan(120);
    sim.recover();
    expect(p.crashed).toBe(false); expect(Math.hypot(p.pos.x - start().x, p.pos.z - start().z)).toBeLessThan(5); expect(sim.mode).toBe('plane');
  });
});
