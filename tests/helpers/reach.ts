import type { Simulation } from '../../src/sim/simulation';
import type { City } from '../../src/world/city';

/** Куда герой дойдёт от ближайшей дороги: клетки через step, м, с расстоянием пути. Стены, заборы, вода и обрывы не пускают. */
export async function reach(sim: Simulation, x: number, z: number, half = 90, step = 1): Promise<{ has(x: number, z: number): number; cells: [x: number, z: number, d: number][] }> {
  const city = sim.model as City, far = half * 2 + 60, wild = !city.inside(x, z, 20);
  await city.ensure(x, z, far); await city.ensureBlocks(x, z, far);
  for (let i = 0; i < 600; i++) sim.physics.stream(x, z);
  sim.physics.world.step();
  const road = { x: 0, y: 0, z: 0, yaw: 0 }, n = Math.round((half * 2) / step) + 1, x0 = x - half, z0 = z - half, dist = new Int32Array(n * n).fill(-1), ground = new Float32Array(n * n);
  const wet = (px: number, pz: number): boolean => { return city.lakes.surface(px, pz) > city.heightAt(px, pz) - 0.2; };
  const free = (i: number, k: number): boolean => { const px = x0 + i * step, pz = z0 + k * step, y = wild ? city.heightAt(px, pz) : city.topAt(px, pz); ground[k * n + i] = y; return !(sim.air!.roof(px, pz) > y + 1) && sim.walker.fits(px, y, pz, sim.car.body) && !wet(px, pz); };
  city.nearestRoadPose(x, z, 0, road);
  const cells: [number, number, number][] = [], queue: number[] = [], clampI = (v: number): number => Math.max(0, Math.min(n - 1, Math.round(v / step)));
  const s = clampI(road.z - z0) * n + clampI(road.x - x0); free(s % n, (s / n) | 0); dist[s] = 0; queue.push(s);
  for (let q = 0; q < queue.length; q++) {
    const c = queue[q]!, i = c % n, k = (c / n) | 0; cells.push([x0 + i * step, z0 + k * step, dist[c]! * step]);
    for (const [a, b] of [[1, 0], [-1, 0], [0, 1], [0, -1]] as const) {
      const u = i + a, v = k + b, w = v * n + u; if (u < 0 || v < 0 || u >= n || v >= n || dist[w] !== -1) continue;
      if (!free(u, v)) { dist[w] = -2; continue; }
      if (Math.abs(ground[w]! - ground[c]!) > step * 1.1) continue;
      // Стены тонкие: между клетками смотрим лучом на трёх высотах.
      const ax = x0 + i * step, az = z0 + k * step, bx = x0 + u * step, bz = z0 + v * step, g0 = ground[c]!, g1 = ground[w]!;
      if ([0.5, 1, 1.5].some((h) => sim.clearFraction(ax, g0 + h, az, bx, g1 + h, bz) < 1)) continue;
      dist[w] = dist[c]! + 1; queue.push(w);
    }
  }
  return { cells, has: (px, pz) => { const u = Math.round((px - x0) / step), v = Math.round((pz - z0) / step); return u < 0 || v < 0 || u >= n || v >= n ? -1 : Math.max(-1, dist[v * n + u]!) * (dist[v * n + u]! < 0 ? 1 : step); } };
}
