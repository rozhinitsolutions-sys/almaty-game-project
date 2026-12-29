import { expect, it } from 'vitest';
import { rasterize } from '../src/render/grass';
import { SURF, TILE } from '../src/world/format';
import { loadTestCity } from './helpers/city';

it('трава растёт только на газоне и земле, а не на дороге и плитке', async () => {
  const city = await loadTestCity();
  for (const [x, z] of [[-120, 20], [104, 2954], [748, 3197]] as const) {
    await city.ensure(x, z, 60);
    const [tx, tz] = [Math.floor(x / TILE), Math.floor(z / TILE)], t = city.tiles.get((city.constructor as typeof import('../src/world/city').City).key(tx, tz))!.mesh, mask = rasterize(t), side = Math.sqrt(mask.length);
    // Площадь по маске сходится с площадью треугольников.
    const area = (surf: number): number => { let s = 0; const from = t.ranges[surf * 2]!, to = from + t.ranges[surf * 2 + 1]!, p = t.position; for (let i = from; i < to; i += 3) { const [a, b, c] = [t.index[i]! * 3, t.index[i + 1]! * 3, t.index[i + 2]! * 3]; s += Math.abs((p[b]! - p[a]!) * (p[c + 2]! - p[a + 2]!) - (p[c]! - p[a]!) * (p[b + 2]! - p[a + 2]!)) / 2; } return s; };
    const cell = (TILE / side) ** 2, of = (v: number): number => mask.reduce((s, m) => s + (m === v ? cell : 0), 0), whole = TILE * TILE;
    expect(Math.abs(of(2) - area(SURF.grass)) / whole).toBeLessThan(0.01);
    expect(Math.abs(of(1) - area(SURF.ground)) / whole).toBeLessThan(0.01);
    expect(of(0)).toBeGreaterThan(whole * 0.1);
  }
}, 30000);
