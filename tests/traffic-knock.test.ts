import { describe, expect, it } from 'vitest';
import { initPhysics } from '../src/sim/physics';
import { Simulation } from '../src/sim/simulation';
import { DRIVE, type Vehicle } from '../src/sim/traffic';
import { loadTestCity } from './helpers/city';

const STILL = { throttle: 0, brake: 0, steer: 0, handbrake: true };

describe('после удара', () => {
  it('машина, которую толкнули на перекрёстке, доезжает его сама, а не запирает навсегда', async () => {
    await initPhysics();
    const city = await loadTestCity(true), sim = new Simulation(city, 5), { traffic } = sim, at = { x: 325, z: 1020, yaw: 0.09 };
    await city.ensure(at.x, at.z, 300);
    sim.car.teleport({ ...at, y: city.heightAt(at.x, at.z) });
    Object.assign(sim.eye, { x: at.x, z: at.z }); traffic!.fill(sim.eye, 14);
    const lanes = traffic!.net.laneTotal, used = new Set<number>(), took: number[] = [];
    let c: Vehicle | undefined, x = 0, z = 0, since = 0;
    for (let i = 0; i < 60 * 260 && took.length < 10; i++) {
      sim.step(STILL);
      if (!c) {
        c = traffic!.cars.find((v) => v.on && v.mode === DRIVE && v.body >= 0 && v.path >= lanes && v.s > 3 && v.s < traffic!.net.paths[v.path]!.len - 3 && !used.has(v.id) && Math.hypot(v.x - at.x, v.z - at.z) < 110);
        if (!c) continue;
        used.add(c.id); if (!sim.bodies!.shove(c, Math.sin(c.yaw) * 2.5 + 0.8, Math.cos(c.yaw) * 2.5 - 0.6)) { c = undefined; continue; } x = c.x; z = c.z; since = i;
      } else if (!c.on || Math.hypot(c.x - x, c.z - z) > 18) { took.push((i - since) / 60); c = undefined; }
      else if (i - since > 60 * 75) { took.push(75); c = undefined; }
    }
    expect(took.length).toBeGreaterThan(7);
    // Одна-две могут застрять в чужом заторе, но не все подряд.
    expect(took.filter((t) => t >= 75).length, took.map((t) => t.toFixed(0)).join(' ')).toBeLessThan(2);
  }, 120000);
});

describe('задетая машина между рядами', () => {
  it('встаёт в полосу, если сосед стоит и ждёт её: иначе оба запирают улицу навсегда', async () => {
    await initPhysics();
    const city = await loadTestCity(true), sim = new Simulation(city, 3), traffic = sim.traffic!, at = { x: 333, z: 1115 };
    await city.ensure(at.x, at.z, 300); Object.assign(sim.eye, at); traffic.fill(sim.eye, 0);
    for (let i = 0; i < 120; i++) sim.step(STILL);
    const free = (v: Vehicle) => v.on && v.mode === DRIVE && v.path < traffic.net.laneTotal && v.s > 12 && v.s < traffic.net.paths[v.path]!.len - 14, b = traffic.cars.find(free)!, c = traffic.cars.find((v) => v.on && v !== b && v.mode === DRIVE)!;
    for (const v of traffic.cars) if (v.on && v !== b && v !== c && Math.hypot(v.x - b.x, v.z - b.z) < 30) traffic.remove(v);
    traffic.knock(c); b.v = 0; b.lat = b.latTo = 0; const s = Math.sin(b.yaw), k = Math.cos(b.yaw), d = b.half + c.half - 1;
    c.x = b.x + s * d + k * 1.6; c.z = b.z + k * d - s * 1.6; c.yaw = b.yaw;
    c.loose = 1; expect(traffic.rejoin(c)).toBe(false);
    c.loose = 20; expect(traffic.rejoin(c)).toBe(true); expect(c.path).toBe(b.path);
  }, 60000);
});

describe('лёгкое касание', () => {
  it('чужая машина потом отъезжает плавно и не отбрасывает игрока', async () => {
    await initPhysics();
    const city = await loadTestCity(true), sim = new Simulation(city, 3), { traffic, car } = sim, at = { x: 333, z: 1115 }, kicks: number[] = [];
    await city.ensure(at.x, at.z, 300);
    Object.assign(sim.eye, at); traffic!.fill(sim.eye, 0);
    sim.car.teleport({ ...at, yaw: 0.09, y: city.heightAt(at.x, at.z) });
    for (let i = 0; i < 30; i++) sim.step(STILL);
    for (let k = 0; k < 40 && kicks.length < 10; k++) {
      for (let i = 0; i < 120; i++) sim.step(STILL);
      const c = traffic!.cars.find((v) => v.on && v.mode === DRIVE && v.body >= 0 && v.path < traffic!.net.laneTotal && Math.hypot(v.x - at.x, v.z - at.z) < 110);
      if (!c) continue;
      // Встаём вплотную справа и чуть задеваем.
      const side = c.wide + car.spec.halfSize.x + 0.06, x = c.x - Math.cos(c.yaw) * side, z = c.z + Math.sin(c.yaw) * side;
      for (const v of traffic!.cars) if (v.on && v !== c && Math.hypot(v.x - x, v.z - z) < 7) traffic!.remove(v);
      car.teleport({ x, z, yaw: c.yaw, y: city.heightAt(x, z) });
      if (!sim.bodies!.shove(c, -Math.cos(c.yaw) * 0.8, Math.sin(c.yaw) * 0.8)) continue;
      let worst = 0, was = 0;
      for (let i = 0; i < 60 * 6; i++) { sim.step(STILL); if (i > 90) worst = Math.max(worst, Math.abs(car.speed - was)); was = car.speed; if (i > 60 && c.mode === DRIVE && Math.hypot(c.x - x, c.z - z) > 7) break; }
      kicks.push(worst);
      traffic!.clear(car.pos.x, car.pos.z, 9);
    }
    expect(kicks.length).toBeGreaterThan(5);
    expect(Math.max(...kicks), kicks.map((v) => v.toFixed(1)).join(' ')).toBeLessThan(1.2);
  }, 60000);
});
