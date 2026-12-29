import { beforeAll, describe, expect, it } from 'vitest';
import { emptyInput } from '../src/sim/car';
import { initPhysics } from '../src/sim/physics';
import { Simulation } from '../src/sim/simulation';
import type { City } from '../src/world/city';
import type { Deck } from '../src/world/decks';
import { loadTestCity } from './helpers/city';

let city: City;
beforeAll(async () => { await initPhysics(); city = await loadTestCity(false); }, 60_000);
const at = (d: Deck, s: number) => { const o = { x: 0, z: 0, y: 0, tx: 0, tz: 1 }; d.point(s, o); return o; };

/** Ведёт машину по точкам и следит, чтобы она оставалась на своём этаже. */
async function follow(sim: Simulation, pts: { x: number; y: number; z: number }[], pace: number): Promise<{ off: number; left: number; seconds: number }> {
  const { car } = sim, input = emptyInput(), a = pts[0]!, b = pts[3]!;
  await city.ensure(a.x, a.z, 200);
  car.teleport({ x: a.x, y: a.y, z: a.z, yaw: Math.atan2(b.x - a.x, b.z - a.z) });
  let i = 0, off = 0, steps = 0;
  const most = (pts.length / pace) * 60 * 3 + 600, d = (k: number) => Math.hypot(pts[k]!.x - car.pos.x, pts[k]!.z - car.pos.z);
  while (i < pts.length - 4 && steps < most) {
    while (i < pts.length - 1 && d(i + 1) <= d(i)) i++;
    const t = pts[Math.min(pts.length - 1, i + Math.round(4 + car.speed * 0.5))]!;
    let turn = Math.atan2(t.x - car.pos.x, t.z - car.pos.z) - car.yaw;
    turn = Math.atan2(Math.sin(turn), Math.cos(turn));
    input.steer = Math.max(-1, Math.min(1, turn * 2.6)); input.throttle = car.vx < pace ? Math.min(1, (pace - car.vx) * 0.5 + 0.1) : 0; input.brake = car.vx > pace + 2 ? 0.4 : 0;
    sim.step(input);
    if (++steps % 60 === 0) await city.ensure(car.pos.x, car.pos.z, 200);
    if (steps > 40) off = Math.max(off, Math.abs(car.pos.y - car.spec.rideHeight - pts[i]!.y));
  }
  return { off, left: pts.length - 4 - i, seconds: steps / 60 };
}

describe('Развязки в два этажа', () => {
  it('полотна пологие, лежат на земле в концах и расходятся с улицей на высоту грузовика', () => {
    expect(city.decks.list.length).toBeGreaterThan(9);
    const names = new Set(city.decks.list.map((d) => d.data.name)); for (const n of [/Аль-Фараби/, /Сейфуллина/, /Восточная объездная/]) expect([...names].some((q) => n.test(q))).toBe(true);
    for (const d of city.decks.list) {
      const { p } = d.data;
      for (let i = 3; i < p.length; i += 3) expect(Math.abs(p[i + 2]! - p[i - 1]!) / Math.hypot(p[i]! - p[i - 3]!, p[i + 1]! - p[i - 2]!)).toBeLessThan(0.14);
      for (const [a, b] of d.data.free) for (let s = a; s <= b; s += 2) { const o = at(d, s); expect(Math.abs(o.y - city.terrainAt(o.x, o.z))).toBeGreaterThan(5); }
    }
  });

  it('высота зависит от этажа, с которого смотрят', () => {
    let spans = 0;
    for (const d of city.decks.list) for (const [a, b] of d.data.free) {
      const o = at(d, (a + b) / 2), g = city.terrainAt(o.x, o.z);
      expect(city.heightAt(o.x, o.z)).toBeCloseTo(g, 3);
      expect(city.heightAt(o.x, o.z, g + 0.5)).toBeCloseTo(g, 3);
      expect(Math.abs(city.heightAt(o.x, o.z, o.y + 0.5) - o.y)).toBeLessThan(0.15);
      spans++;
    }
    expect(spans).toBeGreaterThan(9);
  });

  it('асфальт и разметка смотрят вверх, без вывернутых граней', () => {
    for (const p of city.deckParts) for (const m of [p.road, p.paint]) for (let i = 0; i < m.index.length; i += 3) {
      const [a, b, c] = [m.index[i]! * 3, m.index[i + 1]! * 3, m.index[i + 2]! * 3], v = m.position;
      expect((v[b + 2]! - v[a + 2]!) * (v[c]! - v[a]!) - (v[b]! - v[a]!) * (v[c + 2]! - v[a + 2]!)).toBeGreaterThanOrEqual(-1e-4);
    }
  });

  it('робот проезжает каждое полотно на своём этаже', async () => {
    const sim = new Simulation(city), bad: string[] = [];
    for (const [i, d] of city.decks.list.entries()) {
      const pts = Array.from({ length: Math.floor(d.length) - 2 }, (_, s) => at(d, s + 1)), r = await follow(sim, pts, 14);
      if (r.left > 0 || r.off > 0.5) bad.push(`${i} ${d.data.name}: до конца ${r.left} м, отклонение ${r.off.toFixed(2)}, ${r.seconds.toFixed(0)} с`);
    }
    expect(bad).toEqual([]);
  }, 200_000);

  it('соседние улицы и съезды проезжаются: над тоннелями и под мостами по земле, у въездов без обрывов', async () => {
    const sim = new Simulation(city), bad: string[] = [];
    let n = 0;
    for (const e of city.edges) {
      if (e.rank >= 4 || city.decks.follows(e.line)) continue;
      const pts: { x: number; y: number; z: number }[] = [];
      let split = false, y = NaN;
      for (let i = 2; i < e.line.length; i += 2) { const ax = e.line[i - 2]!, az = e.line[i - 1]!, dx = e.line[i]! - ax, dz = e.line[i + 1]! - az, l = Math.hypot(dx, dz); for (let s = 0; s < l; s++) { const x = ax + (dx * s) / l, z = az + (dz * s) / l; split ||= city.decks.close(x, z, 1); y = y === y ? city.heightAt(x, z, y) : city.decks.along(x, z, dx / l, dz / l, city.terrainAt(x, z)); pts.push({ x, z, y }); } }
      while (pts.length && !city.inside(pts[pts.length - 1]!.x, pts[pts.length - 1]!.z, 20)) pts.pop(); // у края подробной карты стоит ограждение
      if (!split || pts.length < 12) continue;
      n++;
      const r = await follow(sim, pts, 9);
      if (r.left > 0 || r.off > 0.6) bad.push(`${e.name || 'съезд'} (${pts[0]!.x.toFixed(0)}, ${pts[0]!.z.toFixed(0)}) ${pts.length} м: осталось ${r.left}, отклонение ${r.off.toFixed(2)}`);
    }
    expect(n).toBeGreaterThan(8);
    expect(bad).toEqual([]);
  }, 200_000);

  it('поток едет и в тоннеле, и над ним, этажи друг другу не мешают', async () => {
    const live = await loadTestCity(true), sim = new Simulation(live, 3), traffic = sim.traffic!, d = live.decks.list.find((q) => /Аль-Фараби/.test(q.data.name) && q.data.free.length)!, mid = at(d, (d.data.free[0]![0] + d.data.free[0]![1]) / 2);
    await live.ensure(mid.x, mid.z, 250);
    // Игрок стоит на земле над тоннелем в стороне от полос.
    const pose = live.nearestRoadPose(mid.x + 60, mid.z + 60, 0, { x: 0, y: 0, z: 0, yaw: 0 });
    sim.car.teleport(pose); sim.physics.stream(mid.x, mid.z);
    let low = 0, high = 0, wrong = 0;
    const input = { ...emptyInput(), handbrake: true };
    for (let i = 0; i < 60 * 90; i++) {
      sim.step(input);
      if (i % 30) continue;
      for (const c of traffic.cars) {
        if (!c.on || !live.decks.split(c.x, c.z)) continue;
        const g = live.terrainAt(c.x, c.z), deck = live.decks.aligned(c.x, c.z, Math.sin(c.yaw), Math.cos(c.yaw));
        if (Math.abs(c.y - g) > 3) low++; else high++;
        if (deck && Math.abs(c.y - g) < 3) wrong++;
      }
    }
    expect(low).toBeGreaterThan(10); expect(high).toBeGreaterThan(10); expect(wrong).toBeLessThan((low + high) * 0.03);
  }, 200_000);
});
