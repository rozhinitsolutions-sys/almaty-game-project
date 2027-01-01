// Готовит модели машин и людей: node tools/build-models.ts [cars|people]
// Кузова строятся по силуэтам из src/world/carShapes.ts, люди — из базовой сетки MakeHuman (CC0).
import { writeFileSync } from 'node:fs';
import { gzipSync } from 'node:zlib';
import { CAR_SHAPES, type CarShape } from '../src/world/carShapes.ts';
import { simplify, surfaceNets } from './mesh.ts';
import { packModels, type PackedMesh } from '../src/world/models.ts';
import { glassOf, nichesOf } from '../src/world/carMaps.ts';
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
  const shape = c.id === 'classic' ? null : relief(c);
  return (x, y, z) => {
    const u = (x / w) ** 2;
    // Стёкла и бамперы выгнуты: у бортов точка ближе к середине машины.
    const bend = c.bend * u * step(belt - 0.25, belt + 0.1, y), zz = z > 0 ? z + bend : z - bend * 0.7;
    let a = side(zz, y + c.crown * u * step(0.5, 0.9, y)), b = plan(z, x), f = front(x, y);
    if (y > belt - 0.06) { f += inset(sideGlass(z, y)); a += inset(z > c.windshield[1][0] - 0.1 ? frontGlass(x, y) : z < c.rear[1][0] + 0.1 ? rearGlass(x, y) : 9); }
    if (shape) { f -= shape.flank(z, y); a -= shape.hood(Math.abs(x), y, z); }
    const d = smax(smax(a, b, c.round), f, c.round * 0.8);
    return shape ? d - shape.ends(Math.abs(x), y, z) : d;
  };
}
/**
 * Лепка панелей: плечевая линия и подрез дверей, расширенные арки, рёбра капота, бампера и ниши.
 * Возвращает, насколько поверхность выступает наружу, м.
 */
function relief(c: CarShape) {
  const zs = c.side.map((p) => p[0]), nose = Math.max(...zs), tail = Math.min(...zs), belt = c.windshield[0][1], w = Math.max(...c.plan.map((p) => p[1])), [z0] = c.windshield[0], box = belt - c.sill;
  const { vent } = nichesOf(c), area = (p: readonly P2[], n = 2) => { const q = roundCorners(p, n, true, 0.16); return raster2((x, y) => polygonDistance(q, x, y), -0.05, 0.05, 1.2, 1.7); };
  const headLow = Math.min(...c.head.map((p) => p[1])), tailLow = Math.min(...c.tail.map((p) => p[1])), grille = area(c.grille, 1), intake = area(c.intake), head = area(c.head), lamp = area(c.tail), pod = vent && area(vent, 1), py = c.plateY[1], plate = area([[-0.34, py - 0.09], [0.34, py - 0.09], [0.34, py + 0.1], [-0.34, py + 0.1]], 1);
  const pit = (d: number, depth: number) => -depth * step(-0.003, -0.036, d), sedan = c.rear[0][0] - tail > 0.4;
  return {
    flank(z: number, y: number): number {
      const ends = step(nose - 0.22, nose - 0.7, z) * step(tail + 0.12, tail + 0.5, z), sh = belt - box * 0.2 - z * 0.022, t = y - sh;
      // Острое ребро, под ним дверь уходит внутрь и плавно возвращается к низу.
      const cut = -0.02 * step(0.004, -0.03, t) * step(-box * 0.5, -0.045, t), edge = 0.006 * Math.exp(-((t / 0.016) ** 2));
      const low = c.sill + box * 0.16 - z * 0.012, mid = step(c.axles[0] - c.arch + 0.1, c.axles[0] - c.arch - 0.12, z) * step(c.axles[1] + c.arch - 0.1, c.axles[1] + c.arch + 0.12, z), skirtLine = 0.011 * Math.exp(-(((y - low) / 0.03) ** 2)) * mid;
      let arch = 0;
      for (const az of c.axles) { const r = Math.hypot(z - az, y - c.wheel - 0.015) - c.arch; arch = Math.max(arch, 0.017 * step(0.19, 0.03, r)); }
      return (cut + edge) * ends * (1 - arch / 0.017) + skirtLine + arch;
    },
    hood(x: number, y: number, z: number): number {
      if (z < z0 || y < belt - 0.4) return 0;
      const k = (z - z0) / (nose - z0), line = w * 0.56 - k * w * 0.12, long = step(0, 0.2, k) * step(0.95, 0.6, k);
      return long * (0.011 * step(line + 0.016, line - 0.012, x) - 0.006 * step(0.2, 0.05, x));
    },
    ends(x: number, y: number, z: number): number {
      if (z > nose - 0.55) {
        const g = step(nose - 0.55, nose - 0.3, z), split = headLow - 0.035;
        return g * (0.02 * step(split + 0.005, split - 0.02, y) * step(c.sill - 0.02, c.sill + 0.06, y) + 0.012 * step(c.sill + 0.05, c.sill + 0.01, y) * step(c.sill - 0.09, c.sill - 0.04, y) + pit(grille(x, y), 0.03) + pit(intake(x, y), 0.045) + (pod ? pit(pod(x, y), 0.035) : 0) + pit(head(x, y), 0.007));
      }
      if (z < tail + 0.5) {
        const g = step(tail + 0.5, tail + 0.28, z), split = tailLow - 0.035, lip = sedan ? 0.016 * Math.exp(-(((y - c.rear[0][1] + 0.055) / 0.022) ** 2)) * step(tail + 0.3, tail + 0.1, z) : 0;
        return g * (0.024 * step(split + 0.005, split - 0.022, y) * step(c.sill - 0.01, c.sill + 0.09, y) + pit(plate(x, y), 0.018) + pit(lamp(x, y), 0.006)) + lip;
      }
      return 0;
    },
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
    const field = carField(c);
    /** Где борт: нужно, чтобы отбортовка арки шла точно по нему. */
    const skin = (y: number, z: number): number => { for (let x = w; x > w - 0.3; x -= 0.002) if (field(x, y, z) < 0) return x; return NaN; };
    const raw = surfaceNets(field, [-w, 0.05, Math.min(...zs) - 0.06], [w, top + 0.06, Math.max(...zs) + 0.06], own ? 0.017 : 0.021);
    const lods = (own ? [c.id === 'cab' || c.id === 'offroad' ? 13000 : c.id === 'classic' ? 11000 : 7000, 2600, 520] : [5450, 1650, 280]).map((n) => simplify(raw, n, 0.8, 0.02));
    // Стёкла отдельно: та же поверхность там, где есть проём.
    const l = lods[0]!, clear: number[] = [];
    for (let i = 0; i < l.idx.length; i += 3) {
      let near = false;
      for (let k = 0; k < 3; k++) { const v = l.idx[i + k]! * 3, x = l.pos[v]!, y = l.pos[v + 1]!, z = l.pos[v + 2]!, d = Math.abs(l.nor[v]!) > Math.max(Math.abs(l.nor[v + 2]!), 0.42) ? glass.side(z, y) : z > c.windshield[1][0] - 0.12 ? glass.windshield(x, y) : z < c.rear[1][0] + 0.12 ? glass.rear(x, y) : 9; if (y > c.windshield[0][1] - 0.15 && d < 0.02) near = true; }
      if (near) clear.push(l.idx[i]!, l.idx[i + 1]!, l.idx[i + 2]!);
    }
    const map = new Map<number, number>(), pos: number[] = [], nor: number[] = [], idx = clear.map((v) => { let m = map.get(v); if (m === undefined) { m = map.size; map.set(v, m); pos.push(l.pos[v * 3]!, l.pos[v * 3 + 1]!, l.pos[v * 3 + 2]!); nor.push(l.nor[v * 3]!, l.nor[v * 3 + 1]!, l.nor[v * 3 + 2]!); } return m; });
    const full = new Assembly(), plain = new Assembly();
    wells(c, full, own ? 28 : 14, skin); cabin(c, full); trims(c, full, true); if (hero) classicTrim(c, full);
    wells(c, plain, 8, skin); trims(c, plain, false);
    list.push(full.pack(`${c.id}0`, l), plain.pack(`${c.id}1`, lods[1]!), new Assembly().pack(`${c.id}2`, lods[2]!), { name: `${c.id}g`, position: Float32Array.from(pos), normal: Float32Array.from(nor), index: Uint32Array.from(idx) });
    { const d = new Assembly(); driver(c, d); list.push(d.pack(`${c.id}d`)); }
    console.log(c.id, 'исходно', raw.idx.length / 3, '→', list.filter((m) => m.name.startsWith(c.id)).map((m) => m.index.length / 3).join(', '));
  }
  // Шаг чуть больше полумиллиметра: глазу не виден, а файл сжимается лучше.
  const bin = gzipSync(packModels(list, null, 8), { level: 9 });
  writeFileSync('public/data/cars.bin', bin);
  console.log('cars.bin', (bin.byteLength / 1024).toFixed(0), 'КБ');
}

const what = process.argv[2];
if (!what || what === 'cars') buildCars();
if (!what || what === 'people') await (await import('./build-people.ts')).buildPeople();
