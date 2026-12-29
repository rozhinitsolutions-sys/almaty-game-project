import { beforeAll, describe, expect, it } from 'vitest';
import { emptyInput } from '../src/sim/car';
import { initPhysics } from '../src/sim/physics';
import { Simulation } from '../src/sim/simulation';
import type { City } from '../src/world/city';
import { onStreet, PARAPET, wet, type RiverData } from '../src/world/rivers';
import { loadTestCity } from './helpers/city';

let city: City;
beforeAll(async () => { await initPhysics(); city = await loadTestCity(false); }, 60_000);
const named = (n: RegExp): RiverData[] => city.files.index.rivers.filter((r) => n.test(r.name));
/** Средняя ширина русла между z0 и z1, м. */
const width = (n: RegExp, z0: number, z1: number): number => { let w = 0, k = 0; for (const { p } of named(n)) for (let i = 0; i < p.length; i += 4) if (p[i + 1]! > z0 && p[i + 1]! < z1) { w += p[i + 2]! * 2; k++; } return w / k; };

describe('Реки и озёра', () => {
  it('ширина русел совпадает с порогами на карте OpenStreetMap', () => {
    // Середины замеров по порогам: Есентай у Абая 15,3 м, южнее Тимирязева 8 м, у Аль-Фараби 13,5 м.
    expect(width(/Есентай/, 2550, 2740)).toBeCloseTo(15.4, 0);
    expect(Math.abs(width(/Есентай/, 3520, 3680) - 7.8)).toBeLessThan(0.8);
    expect(Math.abs(width(/Есентай/, 3960, 4560) - 13.4)).toBeLessThan(0.8);
    expect(Math.abs(width(/Малая Алма/, 1290, 1700) - 6.4)).toBeLessThan(0.7);
    expect(Math.abs(width(/Большая Алма/, 3600, 5200) - 8.8)).toBeLessThan(0.8);
  });
  it('вода нигде не течёт вверх и не выходит из берегов', () => {
    for (const { name, p } of city.files.index.rivers) for (let i = 4; i < p.length; i += 4) {
      expect(p[i + 3]!, name).toBeLessThanOrEqual(p[i - 1]! + 0.011);
      expect(p[i + 3]! + 0.5, name).toBeLessThan(city.terrainAt(p[i]!, p[i + 1]!));
    }
    expect(city.riverParts.reduce((n, q) => n + q.water.index.length, 0)).toBeGreaterThan(20_000);
  });
  it('Сайран ровный, со своими размерами, глубокий посередине, берега выше воды', () => {
    const l = city.lakes.list.find((q) => q.name.includes('Сайран'))!;
    expect(l.x1 - l.x0).toBeGreaterThan(850); expect(l.z1 - l.z0).toBeGreaterThan(1200);
    let area = 0, dry = 0;
    for (let x = l.x0; x < l.x1; x += 10) for (let z = l.z0; z < l.z1; z += 10) if (wet(l, x, z)) { area += 100; if (city.terrainAt(x, z) > l.y) dry += 100; }
    expect(area / 1e4).toBeGreaterThan(40); expect(area / 1e4).toBeLessThan(44); expect(dry / area).toBeLessThan(0.03);
    expect(city.lakes.depth(-6400, 1900)).toBeGreaterThan(5);
    expect(city.lakes.surface(-6900, 1500)).toBeNaN();
  });
  it('машина, которая заехала в озеро, возвращается на дорогу', async () => {
    const sim = new Simulation(city), { car } = sim, l = city.lakes.list.find((q) => q.name.includes('Сайран'))!;
    await city.ensure(-6300, 2000, 200);
    car.teleport({ x: -6300, y: city.terrainAt(-6300, 2000) + 0.5, z: 2000, yaw: 0 });
    let said = false;
    for (let i = 0; i < 400 && !said; i++) { sim.step(emptyInput()); said = sim.soaked; }
    expect(said).toBe(true); expect(wet(l, car.pos.x, car.pos.z)).toBe(false); expect(car.pos.y).toBeGreaterThan(l.y);
  }, 30_000);
  it('на мостах через реки есть ограда, и она не стоит на проезжей части', () => {
    const t0 = performance.now(), off: string[] = []; let fences = 0;
    for (const { name, doors } of city.files.index.rivers) for (let i = 0; i < doors.length; i += 5) {
      const [lx, lz, rx, rz] = doors.slice(i, i + 4) as [number, number, number, number], w = Math.hypot(rx - lx, rz - lz);
      if (w < 0.6 || w > 60) continue;
      if (onStreet(city.files.index.graph.edges, lx, lz, rx, rz)) off.push(`${name} ${lx.toFixed(0)},${lz.toFixed(0)} ширина ${w.toFixed(0)}`); else fences++;
    }
    console.log(`оград ${fences}, без ограды у проезжей части ${off.length}: ${off.join('; ')} (${(performance.now() - t0).toFixed(0)} мс)`);
    expect(fences).toBeGreaterThan(300); expect(off.length).toBeLessThan(12);
    // Ограда стоит на улице: у высокого края моста есть бетон на метр выше земли.
    let tall = 0;
    for (const q of city.riverParts) for (let i = 0; i < q.bed.position.length; i += 3) { const x = q.bed.position[i]! + q.x, z = q.bed.position[i + 2]! + q.z; if (q.bed.position[i + 1]! > city.terrainAt(x, z) + PARAPET.height) tall++; }
    expect(tall).toBeGreaterThan(fences * 4);
  });
  it('машина, упавшая в русло Есентая, стоит на его дне', async () => {
    const sim = new Simulation(city), { car } = sim, { p } = named(/Есентай/).sort((a, b) => b.p.length - a.p.length)[0]!;
    let i = 0;
    for (let k = 0; k < p.length; k += 4) if (Math.abs(p[k + 1]! - 1150) < Math.abs(p[i + 1]! - 1150)) i = k;
    await city.ensure(p[i]!, p[i + 1]!, 200);
    car.teleport({ x: p[i]!, y: p[i + 3]!, z: p[i + 1]!, yaw: Math.atan2(p[i + 4]! - p[i]!, p[i + 5]! - p[i + 1]!) });
    const input = emptyInput(); input.handbrake = true;
    for (let k = 0; k < 240; k++) sim.step(input);
    expect(Math.abs(car.pos.y - car.spec.rideHeight - p[i + 3]!)).toBeLessThan(1.3);
  }, 30_000);
});
