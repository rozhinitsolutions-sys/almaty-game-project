import { beforeAll, describe, expect, it } from 'vitest';
import { CONFIG } from '../src/config';
import { createPhysics, initPhysics } from '../src/sim/physics';
import { Simulation } from '../src/sim/simulation';
import type { City } from '../src/world/city';
import { decode16, decodeIndex, encode16, encodeIndex, packSections, SURF, SURF_COUNT, TILE, unpackSections } from '../src/world/format';
import { blockCount } from '../src/world/city';
import type { TileMesh } from '../src/world/tile';
import { loadTestCity } from './helpers/city';

let city: City;
let tiles: TileMesh[];
beforeAll(async () => {
  await initPhysics();
  city = await loadTestCity();
  await city.ensure(-125, 2250, 9000);
  // Кварталы загружаются вразнобой, а выборки в тестах должны быть одни и те же.
  tiles = [...city.tiles.values()].map((t) => t.mesh).sort((a, b) => a.tz - b.tz || a.tx - b.tx);
}, 60000);

/** Точка внутри треугольников поверхности kind. */
function surfaceHas(t: TileMesh, kind: number, x: number, z: number): boolean {
  const [from, count] = [t.ranges[kind * 2]!, t.ranges[kind * 2 + 1]!];
  const p = t.position;
  for (let i = from; i < from + count; i += 3) {
    const [a, b, c] = [t.index[i]! * 3, t.index[i + 1]! * 3, t.index[i + 2]! * 3];
    const side = (u: number, v: number) => (p[v]! - p[u]!) * (z - p[u + 2]!) - (p[v + 2]! - p[u + 2]!) * (x - p[u]!);
    const [s1, s2, s3] = [side(a, b), side(b, c), side(c, a)];
    if ((s1 > 0 && s2 > 0 && s3 > 0) || (s1 < 0 && s2 < 0 && s3 < 0)) return true;
  }
  return false;
}

describe('карта', () => {
  it('двоичный формат читается обратно без потерь', () => {
    const src = { a: Uint8Array.of(1, 2, 3), bb: Float32Array.of(1.5, -2), c: new Uint32Array(0), d: Uint16Array.of(65535) };
    expect(unpackSections(packSections(src).buffer)).toEqual(src);
    expect(() => unpackSections(new ArrayBuffer(16))).toThrow('Повреждён');
    const xz = Uint16Array.of(0, 64000, 12, 63999, 64000, 0, 7, 7);
    expect(decode16(encode16(xz, 2), 2, new Uint16Array(8))).toEqual(xz);
    const h = Int16Array.of(-32768, 32767, 0, -1);
    expect(decode16(encode16(h, 1), 1, new Int16Array(4))).toEqual(h);
    const index = [0, 1, 2, 2, 1, 3, 0, 3, 4];
    expect([...decodeIndex(encodeIndex(index), 9)]).toEqual(index);
  });

  it('карта доходит от Арбата до Аль-Фараби', () => {
    const names = new Set(city.edges.map((e) => e.name));
    for (const street of ['Абая', 'Тимирязева', 'Аль-Фараби', 'Сатпаева', 'Достык', 'Назарбаева']) expect([...names].some((n) => n.includes(street)), street).toBe(true);
    expect(tiles.length).toBe(41 * 34);
  });

  it('земля покрывает каждый тайл целиком: без дыр и наложений, лицом вверх', () => {
    let flipped = 0, worst = 0;
    for (const t of tiles) {
      let area = 0;
      for (let i = 0; i < t.ranges[SURF_COUNT * 2]!; i += 3) {
        const [a, b, c] = [t.index[i]! * 3, t.index[i + 1]! * 3, t.index[i + 2]! * 3];
        const p = t.position;
        const s = ((p[b + 2]! - p[a + 2]!) * (p[c]! - p[a]!) - (p[b]! - p[a]!) * (p[c + 2]! - p[a + 2]!)) / 2;
        if (s <= 0) flipped++;
        area += s;
      }
      // Под въездами развязок земли нет: там лежит полотно. Дыра должна быть ровно по нему.
      const { decks } = city, q = { s: 0, lat: 0, tx: 0, tz: 1, y: 0 }, x0 = t.tx * TILE, z0 = t.tz * TILE, here = decks.list.filter((d) => d.x1 > x0 && d.x0 < x0 + TILE && d.z1 > z0 && d.z0 < z0 + TILE);
      let hole = 0;
      if (here.length) for (let x = x0 + 0.5; x < x0 + TILE; x++) for (let z = z0 + 0.5; z < z0 + TILE; z++) if (here.some((d) => d.spot(x, z, q, 0.15) && !d.free(q.s))) hole++;
      worst = Math.max(worst, Math.abs(area + hole - TILE * TILE) - hole * 0.03);
    }
    expect(flipped).toBe(0);
    expect(worst).toBeLessThan(TILE * TILE * 0.001);
  }, 30000);

  it('не меньше 95% узлов графа дорог связаны между собой', () => {
    const { nodes, edges } = city.files.index.graph;
    const next = new Map<number, number[]>();
    for (const e of edges) { (next.get(e.a) ?? next.set(e.a, []).get(e.a)!).push(e.b); (next.get(e.b) ?? next.set(e.b, []).get(e.b)!).push(e.a); }
    const seen = new Set<number>();
    let big = 0;
    for (const n of next.keys()) {
      if (seen.has(n)) continue;
      const before = seen.size;
      const stack = [n];
      seen.add(n);
      while (stack.length) for (const m of next.get(stack.pop()!)!) if (!seen.has(m)) { seen.add(m); stack.push(m); }
      big = Math.max(big, seen.size - before);
    }
    expect(big / (nodes.length / 2)).toBeGreaterThan(0.95);
  });

  it('деревья не стоят на проезжей части и в арыке', () => {
    const { from, xz } = city.files.trees;
    let bad = 0, seen = 0;
    // Каждое двенадцатое дерево: их почти сто тысяч.
    for (const t of tiles) { const at = city.detailTile(t.tx, t.tz); for (let i = from[at]!; i < from[at + 1]!; i += 12) {
      const [x, z] = [xz[i * 2]! / 256, xz[i * 2 + 1]! / 256];
      seen++;
      if (surfaceHas(t, SURF.road, x, z) || surfaceHas(t, SURF.ditch, x, z) || surfaceHas(t, SURF.river, x, z)) bad++;
    } }
    expect(seen).toBeGreaterThan(6000);
    expect(bad).toBe(0);
  }, 40000);

  it('город поднимается к горам, на улицах нет ступенек', () => {
    expect(city.heightAt(0, 5000) - city.heightAt(0, -700)).toBeGreaterThan(150);
    // Город — как прежде. На склонах Кок-Тобе и в предгорьях круче: их отдельно проезжает tests/drive-hills.test.ts.
    let steep = 0, broken = 0, hill = 0;
    const lake = city.lakes.list.find((l) => l.name.includes('Сайран'))!;
    // Полотна мостов и тоннелей проверяет tests/decks.test.ts.
    for (const e of city.edges) if (!city.decks.follows(e.line)) for (let i = 2; i < e.line.length; i += 2) {
      const [ax, az, bx, bz] = [e.line[i - 2]!, e.line[i - 1]!, e.line[i]!, e.line[i + 1]!];
      const n = Math.ceil(Math.hypot(bx - ax, bz - az) / 4);
      let last = 0;
      for (let k = 1; k <= n; k++) {
        const at = (q: number) => city.terrainAt(ax + ((bx - ax) * q) / n, az + ((bz - az) * q) / n);
        const slope = (at(k) - at(k - 1)) / (Math.hypot(bx - ax, bz - az) / n);
        hill = Math.max(hill, Math.abs(slope));
        // Котловина Сайрана — бывший карьер: проезды спускаются к воде круто.
        const pit = ax < lake.x1 + 90 && ax > lake.x0 - 90 && az < lake.z1 + 90 && az > lake.z0 - 90, flat = !pit && Math.max(ax, bx) < 1750 && Math.max(az, bz) < 5250;
        if (flat) steep = Math.max(steep, Math.abs(slope));
        if (flat && k > 1) broken = Math.max(broken, Math.abs(slope - last));
        last = slope;
      }
    }
    expect(steep).toBeLessThan(0.14);
    expect(broken).toBeLessThan(0.05);
    expect(hill).toBeLessThan(0.4);
  });

  it('дома строятся во всех кварталах, стены стоят лицом наружу', async () => {
    const H = city.files.houses, n = blockCount(H), own = await loadTestCity();
    expect(H.total).toBeGreaterThan(25000);
    let vertices = 0, inward = 0, walls = 0;
    await own.ensureBlocks(-1500, 2000, 9000);
    expect(own.blocks.length).toBe(n);
    for (const b of own.blocks) {
      vertices += b.position.length / 3;
      for (let i = 0; i < b.index.length; i += 21) {
        const k = i - (i % 3), [p, q, r] = [b.index[k]!, b.index[k + 1]!, b.index[k + 2]!], at = (v: number, c: number) => b.position[v * 3 + c]!;
        const e = [0, 1, 2].map((c) => at(q, c) - at(p, c)), f = [0, 1, 2].map((c) => at(r, c) - at(p, c));
        const cross = [e[1]! * f[2]! - e[2]! * f[1]!, e[2]! * f[0]! - e[0]! * f[2]!, e[0]! * f[1]! - e[1]! * f[0]!];
        walls++;
        if (cross[0]! * b.normal[p * 4]! + cross[1]! * b.normal[p * 4 + 1]! + cross[2]! * b.normal[p * 4 + 2]! < 0) inward++;
      }
    }
    console.log(`дома: ${H.total}, вершин ${(vertices / 1e6).toFixed(2)} млн`);
    expect(inward / walls).toBeLessThan(0.001);
    // Все дома карты сразу: на запад она доходит до Сайрана, на юг за Розыбакиева.
    expect(vertices).toBeLessThan(3.7e6);
  }, 40000);

  it('дальние тайлы выгружаются, столкновения есть только рядом', async () => {
    const own = await loadTestCity();
    const sim = new Simulation(own);
    const drive = { throttle: 0, brake: 0, steer: 0, handbrake: false };
    for (const [x, z] of [[-600, -600], [600, 600], [-1200, 4300], [1500, 3700]] as const) {
      await own.ensure(x, z, 160);
      sim.car.teleport({ x, z, y: own.heightAt(x, z), yaw: 0 });
      for (let i = 0; i < 40; i++) sim.step(drive);
      for (const t of own.tiles.values()) expect(t.distance).toBeLessThanOrEqual(CONFIG.city.unload);
      expect(sim.physics.colliderTiles).toBeLessThanOrEqual(9);
      expect(sim.car.pos.y).toBeGreaterThan(own.heightAt(sim.car.pos.x, sim.car.pos.z) - 0.2);
    }
  }, 20000);

  it('колесо в арыке: машина теряет скорость или застревает, R возвращает', async () => {
    const sim = new Simulation(city);
    const wet = tiles.filter((q) => q.ranges[SURF.ditch * 2 + 1]! > 60);
    let slow = 0, tried = 0;
    // Тридцать разных канав по всему городу: отдельная точка может оказаться у самого выезда.
    for (let n = 0; n < 30; n++) {
      const t = wet[Math.floor((n * wet.length) / 30)]!;
      const i = t.ranges[SURF.ditch * 2]! + Math.floor((t.ranges[SURF.ditch * 2 + 1]! / 3) * ((n * 0.618) % 1)) * 3;
      const mid = (k: number) => (t.position[t.index[i]! * 3 + k]! + t.position[t.index[i + 1]! * 3 + k]! + t.position[t.index[i + 2]! * 3 + k]!) / 3;
      const [x, z] = [mid(0) + t.tx * TILE, mid(2) + t.tz * TILE];
      if (city.topAt(x, z) - mid(1) < 0.4) continue;
      tried++;
      await city.ensure(x, z, 160);
      sim.car.teleport({ x, z, y: city.heightAt(x, z), yaw: 0 });
      for (let s = 0; s < 240; s++) sim.step({ throttle: 1, brake: 0, steer: 0, handbrake: false });
      if (sim.car.speed < 9) slow++;
      // Во дворе впереди может быть стена или чужая машина: тогда выезжаем задним ходом.
      const leave = (throttle: number, brake: number) => { sim.recover(); for (let s = 0; s < 120; s++) sim.step({ throttle, brake, steer: 0, handbrake: false }); return sim.car.speed; };
      if (leave(0.6, 0) <= 5) expect(leave(0, 0.6), `R у ${x.toFixed(0)}, ${z.toFixed(0)}`).toBeGreaterThan(3);
    }
    console.log(`арык: застряли или потеряли скорость ${slow} из ${tried}`);
    expect(tried).toBeGreaterThanOrEqual(20);
    expect(slow / tried).toBeGreaterThanOrEqual(0.6);
  }, 60000);
});

/** Шаг физики не пересчитывает тела города (`createPhysics`), поэтому обёртка обязана знать о каждом теле сама. */
describe('учёт тел физики', () => {
  it('совпадает с настоящим набором после подгрузки, выгрузки и шагов', () => {
    const p = createPhysics(city), colliders = p.world.colliders as unknown as { raw: { len(): number; contains(h: number): boolean } };
    for (const [x, z] of [[169, 3794], [420, 3794], [900, 4200], [333, 1115]] as const) {
      for (let i = 0; i < 90; i++) { p.stream(x, z); p.world.step(); }
      const all = p.world.colliders.getAll();
      expect(all.length).toBeGreaterThan(500);
      expect(all.length).toBe(colliders.raw.len());
      expect(all.every((c) => colliders.raw.contains(c.handle))).toBe(true);
    }
  }, 60000);
});

describe('дома', () => {
  it('ни одна часть не висит над крышей под ней', () => {
    const H = city.files.houses, parts: { x0: number; x1: number; z0: number; z1: number; bottom: number; top: number }[] = [], hanging: string[] = [];
    for (let tz = -3; tz < 27; tz++) for (let tx = -8; tx < 13; tx++) {
      const t = H.tile(tx, tz);
      for (let i = H.from[t]!; i < H.from[t + 1]!; i++) {
        const h = H.read(i, t), a = H.ringFrom[h.ring0]!, b = { x0: Infinity, x1: -Infinity, z0: Infinity, z1: -Infinity, bottom: h.bottom, top: h.top };
        for (let p = a; p < a + H.ringSize[h.ring0]!; p++) { b.x0 = Math.min(b.x0, H.x(h, p)); b.x1 = Math.max(b.x1, H.x(h, p)); b.z0 = Math.min(b.z0, H.z(h, p)); b.z1 = Math.max(b.z1, H.z(h, p)); }
        parts.push(b);
      }
    }
    expect(parts.length).toBeGreaterThan(20000);
    for (const p of parts) {
      const x = (p.x0 + p.x1) / 2, z = (p.z0 + p.z1) / 2;
      // Навесы на столбах ниже пяти метров висят по праву.
      if (p.bottom - city.heightAt(x, z) < 5) continue;
      // Верх арки опирается на стены по сторонам, поэтому хватает касания.
      if (!parts.some((q) => q !== p && q.x0 < p.x1 + 0.5 && q.x1 > p.x0 - 0.5 && q.z0 < p.z1 + 0.5 && q.z1 > p.z0 - 0.5 && q.bottom < p.bottom - 0.5 && q.top > p.bottom - 0.5)) hanging.push(`${x.toFixed(0)}, ${z.toFixed(0)}`);
    }
    expect(hanging).toEqual([]);
  }, 60000);
});
