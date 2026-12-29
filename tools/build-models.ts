// Готовит модели машин и людей: node tools/build-models.ts [cars|people]
// Кузова строятся по силуэтам из src/world/carShapes.ts, люди — из базовой сетки MakeHuman (CC0).
import { writeFileSync } from 'node:fs';
import { gzipSync } from 'node:zlib';
import { CAR_SHAPES, type CarShape } from '../src/world/carShapes.ts';
import { simplify, surfaceNets } from './mesh.ts';
import { packModels, type PackedMesh } from '../src/world/models.ts';
import { glassOf } from '../src/world/carMaps.ts';
import { polygonDistance, rasterize, roundCorners, type P2 } from '../src/world/sdf.ts';
import { Assembly, cabin, classicTrim, driver, trims, wells } from './car-parts.ts';

/** Расстояние до контура, заранее посчитанное на сетке 4 мм: кузов опрашивает его миллионы раз. */
function raster(p: readonly P2[]): (x: number, y: number) => number {
  const h = 0.004, pad = 0.3, x0 = Math.min(...p.map((q) => q[0])) - pad, y0 = Math.min(...p.map((q) => q[1])) - pad;
  const nx = Math.ceil((Math.max(...p.map((q) => q[0])) + pad - x0) / h) + 2, ny = Math.ceil((Math.max(...p.map((q) => q[1])) + pad - y0) / h) + 2, v = new Float32Array(nx * ny);
  rasterize((x, y) => polygonDistance(p, x, y), x0, y0, nx, ny, h, 0.14, (i, j, d) => { v[j * nx + i] = d; });
  return (x, y) => {
    const u = Math.min(nx - 1.001, Math.max(0, (x - x0) / h)), w = Math.min(ny - 1.001, Math.max(0, (y - y0) / h)), i = Math.floor(u), j = Math.floor(w), a = u - i, b = w - j, o = j * nx + i;
    return (v[o]! * (1 - a) + v[o + 1]! * a) * (1 - b) + (v[o + nx]! * (1 - a) + v[o + nx + 1]! * a) * b;
  };
}
const smax = (a: number, b: number, k: number) => { const h = Math.max(0, k - Math.abs(a - b)) / k; return Math.max(a, b) + h * h * k * 0.25; };
const step = (a: number, b: number, v: number) => { const t = Math.min(1, Math.max(0, (v - a) / (b - a))); return t * t * (3 - 2 * t); };

function carField(c: CarShape): (x: number, y: number, z: number) => number {
  const rounds = c.id === 'classic' ? 1 : 2, flip = (p: readonly P2[]): P2[] => [...p].reverse().map(([a, b]) => [a, -b]);
  const side = raster(roundCorners(c.side, rounds, true)), plan = raster(roundCorners([...c.plan, ...flip(c.plan)], rounds, true));
  const front = raster(roundCorners([...c.front, ...[...c.front].reverse().map(([x, y]): P2 => [-x, y])], 1, true));
  const w = Math.max(...c.plan.map((p) => p[1])), belt = c.windshield[0][1], glass = glassOf(c), deep = c.id === 'classic' ? 0.011 : 0.006;
  const sideGlass = raster2(glass.side, -2.6, 0.7, 5.2, 1.5), frontGlass = raster2(glass.windshield, -1.1, 0.7, 2.2, 1.6), rearGlass = raster2(glass.rear, -1.1, 0.7, 2.2, 1.6);
  /** Стекло утоплено в проём, резинка вокруг чуть выступает. */
  const inset = (d: number) => deep * step(0.007, -0.007, d) - 0.003 * Math.exp(-(((d - 0.011) / 0.007) ** 2));
  return (x, y, z) => {
    const u = (x / w) ** 2;
    // Стёкла и бамперы выгнуты: у бортов точка ближе к середине машины.
    const bend = c.bend * u * step(belt - 0.25, belt + 0.1, y), zz = z > 0 ? z + bend : z - bend * 0.7;
    let a = side(zz, y + c.crown * u * step(0.5, 0.9, y)), b = plan(z, x), f = front(x, y);
    if (y > belt - 0.06) { f += inset(sideGlass(z, y)); a += inset(z > c.windshield[1][0] - 0.1 ? frontGlass(x, y) : z < c.rear[1][0] + 0.1 ? rearGlass(x, y) : 9); }
    // Губа арки: тонкий выступ вокруг выреза.
    for (const az of c.axles) { const r = Math.hypot(z - az, y - c.wheel - 0.015) - c.arch, lip = 0.009 * Math.exp(-(((r - 0.016) / 0.016) ** 2)); b -= lip; f -= lip; }
    return smax(smax(a, b, c.round), f, c.round * 0.8);
  };
}
/** То же для готовой функции расстояния на прямоугольнике. */
function raster2(f: (x: number, y: number) => number, x0: number, y0: number, w: number, t: number): (x: number, y: number) => number {
  const h = 0.004, nx = Math.ceil(w / h) + 2, ny = Math.ceil(t / h) + 2, v = new Float32Array(nx * ny);
  rasterize(f, x0, y0, nx, ny, h, 0.05, (i, j, d) => { v[j * nx + i] = d; });
  return (x, y) => { const i = Math.round((x - x0) / h), j = Math.round((y - y0) / h); return i < 0 || j < 0 || i >= nx || j >= ny ? 9 : v[j * nx + i]!; };
}

function buildCars(): void {
  const list: PackedMesh[] = [];
  for (const c of CAR_SHAPES) {
    const zs = c.side.map((p) => p[0]), top = Math.max(...c.side.map((p) => p[1])), w = Math.max(...c.plan.map((p) => p[1])) + 0.05, own = c.id === 'classic' || c.id === 'offroad' || c.id === 'coupe' || c.id === 'cab', hero = c.id === 'classic', glass = glassOf(c);
    const raw = surfaceNets(carField(c), [-w, 0.05, Math.min(...zs) - 0.06], [w, top + 0.06, Math.max(...zs) + 0.06], own ? 0.017 : 0.021);
    const lods = (own ? [11000, 2600, 520] : [5200, 1200, 280]).map((n) => simplify(raw, n, 0.8, 0.02));
    // Стёкла отдельно: та же поверхность там, где есть проём.
    const l = lods[0]!, clear: number[] = [];
    for (let i = 0; i < l.idx.length; i += 3) {
      let near = false;
      for (let k = 0; k < 3; k++) { const v = l.idx[i + k]! * 3, x = l.pos[v]!, y = l.pos[v + 1]!, z = l.pos[v + 2]!, d = Math.abs(l.nor[v]!) > Math.max(Math.abs(l.nor[v + 2]!), 0.42) ? glass.side(z, y) : z > c.windshield[1][0] - 0.12 ? glass.windshield(x, y) : z < c.rear[1][0] + 0.12 ? glass.rear(x, y) : 9; if (y > c.windshield[0][1] - 0.15 && d < 0.02) near = true; }
      if (near) clear.push(l.idx[i]!, l.idx[i + 1]!, l.idx[i + 2]!);
    }
    const map = new Map<number, number>(), pos: number[] = [], nor: number[] = [], idx = clear.map((v) => { let m = map.get(v); if (m === undefined) { m = map.size; map.set(v, m); pos.push(l.pos[v * 3]!, l.pos[v * 3 + 1]!, l.pos[v * 3 + 2]!); nor.push(l.nor[v * 3]!, l.nor[v * 3 + 1]!, l.nor[v * 3 + 2]!); } return m; });
    const full = new Assembly(), plain = new Assembly();
    wells(c, full, own ? 28 : 16); cabin(c, full); trims(c, full, true); if (hero) classicTrim(c, full);
    wells(c, plain, 10); trims(c, plain, false);
    list.push(full.pack(`${c.id}0`, l), plain.pack(`${c.id}1`, lods[1]!), new Assembly().pack(`${c.id}2`, lods[2]!), { name: `${c.id}g`, position: Float32Array.from(pos), normal: Float32Array.from(nor), index: Uint32Array.from(idx) });
    { const d = new Assembly(); driver(c, d); list.push(d.pack(`${c.id}d`)); }
    console.log(c.id, 'исходно', raw.idx.length / 3, '→', list.filter((m) => m.name.startsWith(c.id)).map((m) => m.index.length / 3).join(', '));
  }
  const bin = gzipSync(packModels(list), { level: 9 });
  writeFileSync('public/data/cars.bin', bin);
  console.log('cars.bin', (bin.byteLength / 1024).toFixed(0), 'КБ');
}

const what = process.argv[2];
if (!what || what === 'cars') buildCars();
if (!what || what === 'people') await (await import('./build-people.ts')).buildPeople();
