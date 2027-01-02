import { beforeAll, describe, expect, it } from 'vitest';
import { CONFIG } from '../src/config';
import { emptyInput } from '../src/sim/car';
import { initPhysics, PLATE, SIGNAL, type Post } from '../src/sim/physics';
import { Simulation } from '../src/sim/simulation';
import type { City } from '../src/world/city';
import { INST, TILE } from '../src/world/format';
import { loadTestCity } from './helpers/city';

const DT = CONFIG.sim.step;
let city: City, sim: Simulation;
beforeAll(async () => { await initPhysics(); city = await loadTestCity(true); sim = new Simulation(city); for (let i = 0; i < 90; i++) sim.step(emptyInput()); }, 120_000);
const near = (kind: number): Post | undefined => {
  const { x, z } = sim.car.pos, all: Post[] = [];
  for (let a = -1; a <= 1; a++) for (let b = -1; b <= 1; b++) all.push(...(sim.physics.posts(Math.floor(x / TILE) + a, Math.floor(z / TILE) + b) ?? []));
  return all.filter((p) => p.kind === kind).sort((a, b) => Math.hypot(a.x - x, a.z - z) - Math.hypot(b.x - x, b.z - z))[0];
};
/** Ставит машину в d метрах от предмета и пускает на него со скоростью v. */
const ram = (p: Post, v: number, t = 1.5): number => {
  const d = 4.2, { car } = sim; car.teleport({ x: p.x, y: p.y + 0.5, z: p.z - d, yaw: 0 });
  car.body.setLinvel({ x: 0, y: 0, z: v }, true); let hit = 0; // первые шаги — сам рывок до скорости v
  for (let i = 0; i < t / DT; i++) { sim.step(emptyInput()); if (i > 3) hit = Math.max(hit, car.hit); }
  return hit;
};
describe('столбы при аварии', () => {
  it('предметы улицы известны физике', () => { expect(near(INST.lamp)).toBeDefined(); expect(near(SIGNAL)).toBeDefined(); expect(city.plates.list.length).toBeGreaterThan(40); expect(city.plates.names.length).toBeLessThanOrEqual(190); expect(PLATE).not.toBe(SIGNAL); });
  it('медленно машина упирается в фонарь, быстро — сбивает его и теряет часть хода', () => {
    ram(near(INST.lamp)!, 3); expect(sim.felled.list.length).toBe(0);
    // За некоторыми фонарями стоит ограда или дом: там машина честно упрётся. Чисто должны пройти хотя бы шесть.
    const all = sim.physics.posts(Math.floor(sim.car.pos.x / TILE), Math.floor(sim.car.pos.z / TILE))!.filter((p) => p.kind === INST.lamp).slice(0, 14); let clean = 0;
    for (const p of all) { const hit = ram(p, 15, 1); if (hit > 1 && hit < 6 && sim.car.pos.z > p.z + 4) clean++; }
    expect(clean).toBeGreaterThanOrEqual(6);
    for (let i = 0; i < 300; i++) sim.step(emptyInput());
    for (const f of sim.felled.list) { expect(f.still).toBe(true); expect(f.tilt).toBeGreaterThan(1.4); expect(f.off).toBeLessThan(8); }
  });
  it('вдали от игрока упавшее снова стоит', () => { const n = sim.felled.version; sim.felled.tidy(sim.car.pos.x + 900, sim.car.pos.z); expect(sim.felled.list.length).toBe(0); expect(sim.felled.version).toBeGreaterThan(n); });
});
