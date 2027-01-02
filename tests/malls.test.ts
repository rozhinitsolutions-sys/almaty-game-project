import { beforeAll, describe, expect, it } from 'vitest';
import { emptyInput } from '../src/sim/car';
import { initPhysics } from '../src/sim/physics';
import { Simulation } from '../src/sim/simulation';
import { FENCE, TILE } from '../src/world/format';
import { BILLBOARDS, METRO, PLANS } from '../src/world/bigPlans';
import type { City } from '../src/world/city';
import { buildAvenues } from '../src/world/avenues';
import { buildCivic } from '../src/world/civic';
import { buildMalls } from '../src/world/malls';
import { SQUARE } from '../src/world/squarePlan';
import { buildTimiryazev } from '../src/world/timiryazev';
import { loadTestCity } from './helpers/city';

let city: City;
beforeAll(async () => { await initPhysics(); city = await loadTestCity(false); }, 60_000);

describe('торговые центры, здания проспектов, метро и щиты', () => {
  const parts = () => { const g = (x: number, z: number) => city.heightAt(x, z); return [...buildMalls(g), ...buildCivic(g), ...buildTimiryazev(g), ...buildAvenues(g)]; };
  it('сетки целые, у каждого здания есть тела', () => {
    const all = parts(), tris = all.reduce((n, p) => n + p.model.idx.length / 3, 0);
    expect(all.length).toBeGreaterThan(80); expect(tris).toBeLessThan(260_000);
    for (const { name, model } of all) { expect(model.pos.every(Number.isFinite), name).toBe(true); expect(model.solids.length, name).toBeGreaterThan(0); for (const q of model.solids) expect(Math.min(q.hx, q.hy, q.hz), name).toBeGreaterThan(0); }
  });
  it('ни одно здание не выступает на проезжую часть', () => {
    // Обочина допускает полметра: контуры упрощены.
    const solids = parts().flatMap((p) => p.model.solids.map((q) => ({ q, name: p.name }))), bad = new Set<string>(), { edges } = city.files.index.graph, degree = new Map<number, number>();
    for (const e of edges) for (const n of [e.a, e.b]) degree.set(n, (degree.get(n) ?? 0) + 1);
    for (const e of edges) for (let i = 2; i < e.line.length; i += 2) {
      const ax = e.line[i - 2]!, az = e.line[i - 1]!, bx = e.line[i]!, bz = e.line[i + 1]!, len = Math.hypot(bx - ax, bz - az), n = Math.ceil(len), mx = (ax + bx) / 2, mz = (az + bz) / 2;
      for (const { q, name } of solids) {
        if (Math.abs(mx - q.x) + Math.abs(mz - q.z) > len + (q.hx + q.hz) * 1.5 + 8) continue;
        const s = Math.sin(q.yaw), c = Math.cos(q.yaw);
        for (let k = 0; k <= n; k++) {
          const dx = ax + ((bx - ax) * k) / n - q.x, dz = az + ((bz - az) * k) / n - q.z, u = Math.max(0, Math.abs(dx * c - dz * s) - q.hx), v = Math.max(0, Math.abs(dx * s + dz * c) - q.hz), d = q.box ? Math.hypot(u, v) : Math.hypot(dx, dz) - q.hx;
          // Въезд на парковку упирается в стену здания: тупик не считается.
          const x = dx + q.x, z = dz + q.z, last = e.line.length - 2, dead = (degree.get(e.a) === 1 && Math.hypot(x - e.line[0]!, z - e.line[1]!) < 6) || (degree.get(e.b) === 1 && Math.hypot(x - e.line[last]!, z - e.line[last + 1]!) < 6);
          if (!dead && e.width / 2 - d > 0.6) bad.add(`${name} ${(dx + q.x).toFixed(0)},${(dz + q.z).toFixed(0)}`);
        }
      }
    }
    expect([...bad]).toEqual([]);
  }, 60_000);
  it('на Тимирязева: ректорат выше 65 м, у музея голубой купол выше крыши, резиденции на месте сквера нет', () => {
    const list = buildTimiryazev((x, z) => city.heightAt(x, z)), top = (name: string) => { const p = list.find((q) => q.name === name)!.model.pos; let h = -1e9; for (let i = 1; i < p.length; i += 3) h = Math.max(h, p[i]!); return h; };
    expect(list.length).toBe(9); expect(top('ректорат КазНУ')).toBeGreaterThan(65); expect(top('Центральный музей')).toBeGreaterThan(25);
    for (const e of city.files.index.graph.edges) for (let i = 0; i < e.line.length; i += 2) expect(Math.hypot(e.line[i]! - SQUARE.x, e.line[i + 1]! - SQUARE.z)).toBeGreaterThan(SQUARE.b);
  });
  it('перед входами и на поле стадиона нет деревьев', () => {
    const { from, xz } = city.files.trees, D = city.files.index.detail, cols = D.x1 - D.x0 + 1, spots = [...Object.values(PLANS).flatMap((p) => p.doors.map((d) => [d[0] + d[2] * 3, d[1] + d[3] * 3, 4] as const)), [-1531, 2607, 60] as const, [SQUARE.x, SQUARE.z, SQUARE.b] as const], near: string[] = [];
    for (let t = 0; t + 1 < from.length; t++) for (let i = from[t]!, x0 = (D.x0 + (t % cols)) * TILE, z0 = (D.z0 + Math.floor(t / cols)) * TILE; i < from[t + 1]!; i++) {
      const x = x0 + xz[i * 2]! / 256, z = z0 + xz[i * 2 + 1]! / 256;
      for (const [a, b, r] of spots) if (Math.hypot(x - a, z - b) < r) near.push(`${x.toFixed(0)},${z.toFixed(0)}`);
    }
    expect(near).toEqual([]);
  });
  it('в торговый центр можно подъехать, но не въехать насквозь', async () => {
    const city = await loadTestCity(false, null, true), sim = new Simulation(city), { car } = sim, [x, z, nx, nz, deep] = PLANS.mega.doors[2]!, d = deep + 14, sx = x + nx * d, sz = z + nz * d, go = emptyInput();
    await city.ensure(sx, sz, 200);
    car.teleport({ x: sx, y: city.heightAt(sx, sz) + 0.6, z: sz, yaw: Math.atan2(-nx, -nz) }); go.throttle = 1;
    for (let i = 0; i < 480; i++) sim.step(go);
    const { x: cx, z: cz } = car.pos; expect((cx - x) * nx + (cz - z) * nz).toBeGreaterThan(0);
  });
  it('у каждой станции есть павильон, щиты стоят далеко друг от друга', () => {
    expect(new Set(METRO.map((m) => m.name)).size).toBe(9); expect(BILLBOARDS.length).toBeGreaterThan(20);
    BILLBOARDS.forEach((a, i) => BILLBOARDS.slice(i + 1).forEach((b) => expect(Math.hypot(a[0] - b[0], a[1] - b[1])).toBeGreaterThan(60)));
  });
  it('у русла Большой Алматинки стоят перила', async () => {
    await city.ensure(-4701, 5106, 60); let rail = 0;
    for (const t of city.tiles.values()) for (let i = 0, f = t.mesh.fences; i < f.length; i += 8) if (f[i + 7] === FENCE.rail && Math.hypot(t.mesh.tx * TILE + 125 + 4701, t.mesh.tz * TILE + 125 - 5106) < 260) rail++;
    expect(rail).toBeGreaterThan(40);
  });
});
