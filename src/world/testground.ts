import { CONFIG } from '../config';
import { clamp, lerp, makeNoise, makeRandom, smoothstep } from './math';
import type { Pose, Prop, Ramp, Road, RoadSample, StaticBox, Terrain, TestgroundModel, Tree } from './types';

const T = CONFIG.testground;

const LOOP: ReadonlyArray<readonly [number, number]> = [
  [130, -180], [152, -60], [125, 40], [172, 130], [128, 215], [40, 185], [-25, 232], [-112, 212],
  [-150, 120], [-112, 40], [-185, -30], [-205, -130], [-130, -212], [-60, -165], [20, -228],
];
const CONNECTORS: ReadonlyArray<ReadonlyArray<readonly [number, number]>> = [
  [[60, -45], [100, -47], [151, -62]],
  [[-60, 55], [-90, 50], [-116, 46]],
];

function catmull(p0: number, p1: number, p2: number, p3: number, t: number): number {
  return 0.5 * (2 * p1 + (p2 - p0) * t + (2 * p0 - 5 * p1 + 4 * p2 - p3) * t * t + (3 * p1 - p0 - 3 * p2 + p3) * t * t * t);
}

export function buildRoad(points: ReadonlyArray<readonly [number, number]>, closed: boolean, halfWidth: number): Road {
  const n = points.length;
  const at = (i: number) => (closed ? points[(i + n) % n]! : points[clamp(i, 0, n - 1)]!);
  // Плотная кривая, затем равный шаг 2 м.
  const dense: [number, number][] = [];
  for (let i = 0; i < (closed ? n : n - 1); i++) {
    for (let k = 0; k < 48; k++) {
      const [a, b, c, d] = [at(i - 1), at(i), at(i + 1), at(i + 2)];
      dense.push([catmull(a[0], b[0], c[0], d[0], k / 48), catmull(a[1], b[1], c[1], d[1], k / 48)]);
    }
  }
  dense.push(closed ? [...dense[0]!] : [...points[n - 1]!]);
  const cum = [0];
  for (let i = 1; i < dense.length; i++) {
    cum.push(cum[i - 1]! + Math.hypot(dense[i]![0] - dense[i - 1]![0], dense[i]![1] - dense[i - 1]![1]));
  }
  const total = cum[cum.length - 1]!;
  const count = Math.round(total / 2);
  const samples: RoadSample[] = [];
  let j = 0;
  for (let i = 0; i < (closed ? count : count + 1); i++) {
    const s = (i * total) / count;
    while (j < dense.length - 2 && cum[j + 1]! < s) j++;
    const t = (s - cum[j]!) / Math.max(1e-6, cum[j + 1]! - cum[j]!);
    samples.push({ x: lerp(dense[j]![0], dense[j + 1]![0], t), z: lerp(dense[j]![1], dense[j + 1]![1], t), tx: 0, tz: 1, curvature: 0, s });
  }
  const m = samples.length;
  const idx = (i: number) => (closed ? (i + m) % m : clamp(i, 0, m - 1));
  for (let i = 0; i < m; i++) {
    const a = samples[idx(i - 1)]!;
    const b = samples[idx(i + 1)]!;
    const len = Math.hypot(b.x - a.x, b.z - a.z) || 1;
    samples[i]!.tx = (b.x - a.x) / len;
    samples[i]!.tz = (b.z - a.z) / len;
  }
  for (let i = 0; i < m; i++) {
    const a = samples[idx(i - 2)]!;
    const b = samples[idx(i + 2)]!;
    samples[i]!.curvature = Math.asin(clamp(a.tz * b.tx - a.tx * b.tz, -1, 1)) / 8;
  }
  return { closed, halfWidth, samples };
}

function sampleGrid(t: Terrain, x: number, z: number): number {
  const n = t.cells;
  const cell = t.size / n;
  const gx = clamp((x + t.size / 2) / cell, 0, n - 1e-4);
  const gz = clamp((z + t.size / 2) / cell, 0, n - 1e-4);
  const ix = Math.floor(gx);
  const iz = Math.floor(gz);
  const fx = gx - ix;
  const fz = gz - iz;
  const h = (i: number, k: number) => t.vertices[(k * (n + 1) + i) * 3 + 1]!;
  // Та же диагональ, что в индексах: (i+1,k)-(i,k+1).
  if (fx + fz <= 1) return h(ix, iz) + (h(ix + 1, iz) - h(ix, iz)) * fx + (h(ix, iz + 1) - h(ix, iz)) * fz;
  return h(ix + 1, iz + 1) + (h(ix, iz + 1) - h(ix + 1, iz + 1)) * (1 - fx) + (h(ix + 1, iz) - h(ix + 1, iz + 1)) * (1 - fz);
}

/** Испытательная площадка: асфальтовый плац, кольцо с поворотами, трамплины, конусы. */
export function createTestground(): TestgroundModel {
  const half = T.size / 2;
  const roads = [buildRoad(LOOP, true, T.roadHalfWidth), ...CONNECTORS.map((c) => buildRoad(c, false, T.roadHalfWidth))];
  const noise = makeNoise(T.seed);
  const rnd = makeRandom(T.seed + 1);

  const padDistance = (x: number, z: number): number => {
    const dx = Math.abs(x) - T.padHalfX;
    const dz = Math.abs(z) - T.padHalfZ;
    return -(Math.hypot(Math.max(dx, 0), Math.max(dz, 0)) + Math.min(Math.max(dx, dz), 0));
  };
  // Сетка с отрезками дорог: запрос идёт каждый шаг для каждого колеса, перебирать всё кольцо нельзя.
  // Дальше REACH от оси дороги точное расстояние не нужно, возвращаем нижнюю границу.
  const REACH = 28;
  const BUCKET = 16;
  const side = Math.ceil(T.size / BUCKET);
  const buckets: number[][] = Array.from({ length: side * side }, () => []);
  const segments: number[] = []; // x, z, ex, ez, halfWidth
  const bucketOf = (v: number) => clamp(Math.floor((v + half) / BUCKET), 0, side - 1);
  for (const { samples, closed, halfWidth } of roads) {
    for (let i = 0; i < samples.length - (closed ? 0 : 1); i++) {
      const a = samples[i]!;
      const b = samples[(i + 1) % samples.length]!;
      const id = segments.push(a.x, a.z, b.x - a.x, b.z - a.z, halfWidth) - 5;
      const r = REACH + 2.2;
      for (let bz = bucketOf(a.z - r); bz <= bucketOf(a.z + r); bz++) {
        for (let bx = bucketOf(a.x - r); bx <= bucketOf(a.x + r); bx++) buckets[bz * side + bx]!.push(id);
      }
    }
  }
  const roadDistance = (x: number, z: number): number => {
    let best = REACH;
    let width: number = T.roadHalfWidth;
    const list = buckets[bucketOf(z) * side + bucketOf(x)]!;
    for (let k = 0; k < list.length; k++) {
      const id = list[k]!;
      const rx = x - segments[id]!;
      const rz = z - segments[id + 1]!;
      const reach = best + 2.2;
      if (rx * rx + rz * rz > reach * reach) continue;
      const ex = segments[id + 2]!;
      const ez = segments[id + 3]!;
      const t = clamp((rx * ex + rz * ez) / (ex * ex + ez * ez), 0, 1);
      const dx = rx - ex * t;
      const dz = rz - ez * t;
      const d = Math.sqrt(dx * dx + dz * dz);
      if (d < best) { best = d; width = segments[id + 4]!; }
    }
    return width - best;
  };
  const asphaltDistance = (x: number, z: number): number => Math.max(padDistance(x, z), roadDistance(x, z));

  const n = T.cells;
  const cell = T.size / n;
  const vertices = new Float32Array((n + 1) * (n + 1) * 3);
  for (let k = 0; k <= n; k++) {
    for (let i = 0; i <= n; i++) {
      const x = -half + i * cell;
      const z = -half + k * cell;
      const away = smoothstep(8, 70, -padDistance(x, z));
      const outside = -asphaltDistance(x, z);
      let y = (noise(x / 85 + 3, z / 85 + 9) * T.hillHeight + noise(x / 38, z / 38) * 0.7) * away;
      y += noise(x / 7, z / 7) * T.grassBump * smoothstep(3, 9, outside);
      const edge = half - Math.max(Math.abs(x), Math.abs(z));
      const berm = 1 - clamp(edge / T.bermWidth, 0, 1);
      y += berm * berm * T.bermHeight;
      const o = (k * (n + 1) + i) * 3;
      vertices[o] = x;
      vertices[o + 1] = y;
      vertices[o + 2] = z;
    }
  }
  const indices = new Uint32Array(n * n * 6);
  let w = 0;
  for (let k = 0; k < n; k++) {
    for (let i = 0; i < n; i++) {
      const a = k * (n + 1) + i;
      const b = a + 1;
      const c = a + n + 1;
      indices[w++] = a; indices[w++] = c; indices[w++] = b;
      indices[w++] = b; indices[w++] = c; indices[w++] = c + 1;
    }
  }
  const terrain: Terrain = { size: T.size, cells: n, vertices, indices };
  const heightAt = (x: number, z: number) => sampleGrid(terrain, x, z);

  // Ограждения снаружи крутых поворотов.
  const barriers: StaticBox[] = [];
  const addBarrier = (x: number, z: number, yaw: number) => {
    barriers.push({ kind: 'barrier', x, y: heightAt(x, z) + 0.36, z, hx: 0.24, hy: 0.42, hz: 1.02, yaw });
  };
  for (const s of roads[0]!.samples) {
    if (Math.abs(s.curvature) < 1 / 48) continue;
    const side = -Math.sign(s.curvature) * (T.roadHalfWidth + 3.2);
    const x = s.x + s.tz * side;
    const z = s.z - s.tx * side;
    if (asphaltDistance(x, z) < -2) addBarrier(x, z, Math.atan2(s.tx, s.tz));
  }
  for (let i = 0; i < 16; i++) addBarrier(-14 + i * 2.06, 98.6, Math.PI / 2);

  const ramps: Ramp[] = [
    { x: -44, y: 0, z: 0, yaw: 0, width: 6, length: 11, height: 1.35 },
    { x: 26, y: 0, z: 62, yaw: Math.PI, width: 7, length: 17, height: 2.6 },
  ];

  const props: Prop[] = [];
  const cone = (x: number, z: number) => props.push({ kind: 'cone', x, y: heightAt(x, z), z, yaw: 0 });
  for (let i = 0; i < 9; i++) cone(50, -80 + i * 19);
  for (let i = 0; i < 14; i++) {
    const a = (i / 14) * Math.PI * 2;
    cone(-38 + Math.cos(a) * 9, -62 + Math.sin(a) * 9);
  }
  // Пирамида коробок в конце разгонной прямой.
  for (let row = 0; row < 5; row++) {
    for (let i = 0; i < 6 - row; i++) {
      props.push({ kind: 'crate', x: 5 + (i - (5 - row) / 2) * 1.04, y: row * 0.9, z: 88, yaw: (rnd() - 0.5) * 0.12 });
    }
  }

  const trees: Tree[] = [];
  for (let tries = 0; trees.length < T.trees && tries < 20000; tries++) {
    const x = (rnd() * 2 - 1) * (half - 12);
    const z = (rnd() * 2 - 1) * (half - 12);
    const d = asphaltDistance(x, z);
    if (d > -7) continue;
    // Гуще вдоль дорог: так лучше чувствуется скорость.
    if (d < -21 && rnd() > 0.3) continue;
    if (trees.some((t) => (t.x - x) ** 2 + (t.z - z) ** 2 < 25)) continue;
    if (barriers.some((b) => (b.x - x) ** 2 + (b.z - z) ** 2 < 9)) continue;
    trees.push({ x, y: heightAt(x, z) - 0.1, z, scale: 0.8 + rnd() * 0.5, yaw: rnd() * 6.28, kind: rnd() < 0.55 ? 'poplar' : 'round' });
  }

  const nearestRoadPose = (x: number, z: number, yaw: number, out: Pose): Pose => {
    if (padDistance(x, z) > -4) {
      // На плацу: свободная разгонная прямая рядом со стартом.
      out.x = 5; out.z = -78; out.yaw = 0;
    } else {
      let best = Infinity;
      for (const r of roads) {
        for (const s of r.samples) {
          const d = (s.x - x) ** 2 + (s.z - z) ** 2;
          if (d >= best) continue;
          best = d;
          const flip = Math.sin(yaw) * s.tx + Math.cos(yaw) * s.tz < 0;
          out.x = s.x; out.z = s.z;
          out.yaw = Math.atan2(flip ? -s.tx : s.tx, flip ? -s.tz : s.tz);
        }
      }
    }
    out.y = heightAt(out.x, out.z);
    return out;
  };

  return {
    kind: 'testground', bounds: { x0: -Infinity, z0: -Infinity, x1: Infinity, z1: Infinity },
    terrain, roads, barriers, ramps, props, trees,
    spawn: { x: 5, y: heightAt(5, -78), z: -78, yaw: 0 },
    heightAt, asphaltDistance,
    surfaceAt: (x, z) => (asphaltDistance(x, z) > 0 ? 'asphalt' : 'grass'),
    nearestRoadPose,
  };
}
