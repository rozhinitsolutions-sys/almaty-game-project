import { wearBuffers, type WearMesh } from './wear';
import { CELL, decode16, decodeIndex, FENCE_HEIGHT, FENCE_PAD, INST, QUANT, SURF, SURF_COUNT, SURF_LEVEL, TILE, type AnyArray, type Sections } from './format';

/** Сетка высот всего района. */
export interface HeightGrid { data: Float32Array; x0: number; z0: number; nx: number; nz: number }

export function gridHeight(g: HeightGrid, x: number, z: number): number {
  const gx = Math.min(g.nx - 1e-6, Math.max(0, (x - g.x0) / CELL));
  const gz = Math.min(g.nz - 1e-6, Math.max(0, (z - g.z0) / CELL));
  const i = Math.floor(gx), k = Math.floor(gz), fx = gx - i, fz = gz - k;
  const d = g.data, w = g.nx + 1, o = k * w + i;
  if (fx + fz <= 1) return d[o]! + (d[o + 1]! - d[o]!) * fx + (d[o + w]! - d[o]!) * fz;
  return d[o + w + 1]! + (d[o + w]! - d[o + w + 1]!) * (1 - fx) + (d[o + 1]! - d[o + w + 1]!) * (1 - fz);
}
/** Высоты в файле: 1/50 м, разность со строкой выше. */
export function readGrid(b: AnyArray, x0: number, z0: number, nx: number, nz: number): HeightGrid {
  const w = nx + 1, raw = decode16(b, 1, new Int16Array(w * (nz + 1))), data = new Float32Array(raw.length);
  for (let i = 0; i < raw.length; i++) { if (i >= w) raw[i]! += raw[i - w]!; data[i] = raw[i]! / 50; }
  return { data, x0, z0, nx, nz };
}

/** Тайл, готовый и для рендера, и для физики. Координаты относительно угла тайла. */
export interface TileMesh {
  tx: number;
  tz: number;
  /** Земля и стенки бордюров, арыков и речек. */
  position: Float32Array;
  /** Нормаль и вид поверхности. */
  normal: Int8Array;
  index: Uint32Array;
  /** Начало и длина в index для каждого вида поверхности, последним идут стенки. */
  ranges: Uint32Array;
  marks: { position: Float32Array; index: Uint32Array };
  /** kind, x, y, z, yaw */
  things: Float32Array;
  /** x0, y0, z0, x1, y1, z1, height, kind */
  fences: Float32Array;
  /** Балконы, вывески и прочее на фасадах: см. facadeDetails. */
  details: Float32Array;
  /** Разметка вместе со следами на асфальте. Нужна только рендеру, в тестах её нет. */
  wear?: WearMesh;
}
/** Стенка уходит под нижнюю поверхность: у подножия не остаётся щели в толщину волоса. */
const SKIRT = 0.05;
export const THING_STRIDE = 5;
export const FENCE_OUT = 8;

/** Разбирает тайл из файла, где он лежит под номером slot. */
export function buildTile(s: Sections, slot: number, tx: number, tz: number, grid: HeightGrid, details: Float32Array = new Float32Array()): TileMesh {
  const sec = (name: string) => s[`${slot}${name}`]!;
  const ox = tx * TILE, oz = tz * TILE;
  // Вершин и треугольных индексов на каждый вид, затем стенок: бордюр, арык, речка.
  const count = sec('count'), verts = count.subarray(0, SURF_COUNT), tris = count.subarray(SURF_COUNT, SURF_COUNT * 2), steps = count.subarray(SURF_COUNT * 2);
  const n = sum(verts), ni = sum(tris), wn = steps[0]! + steps[1]! + steps[2]!;
  const gxz = decode16(sec('gxz'), 2, new Uint16Array(n * 2)), walls = readChain(sec('walls'), wn);
  const position = new Float32Array((n + wn * 4) * 3), normal = new Int8Array((n + wn * 4) * 4);
  const index = new Uint32Array(ni + wn * 6);
  const H = (x: number, z: number) => gridHeight(grid, x + ox, z + oz);
  for (let k = 0, i = 0, end = 0; k < SURF_COUNT; k++) for (end += verts[k]!; i < end; i++) {
    const x = gxz[i * 2]! / QUANT, z = gxz[i * 2 + 1]! / QUANT;
    position[i * 3] = x;
    position[i * 3 + 1] = H(x, z) + SURF_LEVEL[k]!;
    position[i * 3 + 2] = z;
    // Нормаль по сглаженному уклону: изломы сетки не видны.
    const sx = (H(x + 6, z) - H(x - 6, z)) / 12, sz = (H(x, z + 6) - H(x, z - 6)) / 12, l = 127 / Math.sqrt(sx * sx + 1 + sz * sz);
    normal[i * 4] = -sx * l; normal[i * 4 + 1] = l; normal[i * 4 + 2] = -sz * l; normal[i * 4 + 3] = k;
  }
  index.set(decodeIndex(sec('gidx'), ni));
  let v = n, w = ni;
  const EDGE = [[SURF.kerb, SURF.road, SURF.kerb], [SURF.ground, SURF.ditch, SURF.ditch], [SURF.ground, SURF.river, SURF.river]] as const;
  for (let k = 0, i = 0, end = 0; k < 3; k++) for (end += steps[k]!; i < end; i++) {
    const x0 = walls[i * 4]! / QUANT, z0 = walls[i * 4 + 1]! / QUANT, x1 = walls[i * 4 + 2]! / QUANT, z1 = walls[i * 4 + 3]! / QUANT;
    const [hi, lo, look] = EDGE[k]!, top = SURF_LEVEL[hi]!, bottom = SURF_LEVEL[lo]! - SKIRT;
    const len = Math.hypot(x1 - x0, z1 - z0) || 1, nx = (-(z1 - z0) / len) * 127, nz = ((x1 - x0) / len) * 127, h0 = H(x0, z0), h1 = H(x1, z1), p = v;
    for (let c = 0; c < 4; c++, v++) {
      const far = c === 1 || c === 2;
      position[v * 3] = far ? x1 : x0; position[v * 3 + 1] = (far ? h1 : h0) + (c > 1 ? top : bottom); position[v * 3 + 2] = far ? z1 : z0;
      normal[v * 4] = nx; normal[v * 4 + 2] = nz; normal[v * 4 + 3] = look;
    }
    index[w++] = p; index[w++] = p + 1; index[w++] = p + 2; index[w++] = p; index[w++] = p + 2; index[w++] = p + 3;
  }
  const ranges = new Uint32Array(SURF_COUNT * 2 + 2);
  for (let k = 0, at = 0; k < SURF_COUNT; k++) { ranges[k * 2] = at; ranges[k * 2 + 1] = tris[k]!; at += tris[k]!; }
  ranges[SURF_COUNT * 2] = ni;
  ranges[SURF_COUNT * 2 + 1] = wn * 6;

  const mxz = decode16(sec('mxz'), 2, new Uint16Array(sec('mxz').length / 2)), mn = mxz.length / 2;
  const mp = new Float32Array(mn * 3);
  for (let i = 0; i < mn; i++) {
    const x = mxz[i * 2]! / QUANT, z = mxz[i * 2 + 1]! / QUANT;
    mp[i * 3] = x; mp[i * 3 + 1] = H(x, z) + 0.012; mp[i * 3 + 2] = z;
  }
  const up = SURF_LEVEL[SURF.ground]!;
  const ixz = decode16(sec('ixz'), 2, new Uint16Array(sec('ixz').length / 2)), ikind = sec('ikind'), ic = ixz.length / 2;
  const things = new Float32Array(ic * THING_STRIDE);
  for (let i = 0; i < ic; i++) {
    const x = ixz[i * 2]! / QUANT, z = ixz[i * 2 + 1]! / QUANT, b = i * THING_STRIDE;
    things[b] = ikind[i * 2]!; things[b + 1] = x; things[b + 2] = H(x, z) + (ikind[i * 2] === INST.car ? 0 : up); things[b + 3] = z; things[b + 4] = (ikind[i * 2 + 1]! / 256) * Math.PI * 2;
  }
  const fkind = sec('fkind'), fxz = decode16(sec('fxz'), 4, new Uint16Array(fkind.length * 4));
  const fences = new Float32Array(fkind.length * FENCE_OUT);
  for (let i = 0; i < fkind.length; i++) {
    const f = (k: number) => fxz[i * 4 + k]! / 128 - FENCE_PAD, [x0, z0, x1, z1] = [f(0), f(1), f(2), f(3)], kind = fkind[i]!;
    fences.set([x0, H(x0, z0) + up, z0, x1, H(x1, z1) + up, z1, FENCE_HEIGHT[kind]!, kind], i * FENCE_OUT);
  }
  return { tx, tz, position, normal, index, ranges, marks: { position: mp, index: decodeIndex(sec('midx'), sec('mcount')[0]!) }, things, fences, details };
}

const sum = (a: AnyArray): number => { let s = 0; for (let i = 0; i < a.length; i++) s += a[i]!; return s; };

/** Стенки идут цепочкой: начало считается от конца прошлой. */
function readChain(b: AnyArray, rows: number): Int32Array {
  const out = new Int32Array(rows * 4);
  const at = (c: number, i: number) => { const o = c * rows * 2, z = b[o + i]! | (b[o + rows + i]! << 8); return (z >>> 1) ^ -(z & 1); };
  for (let i = 0, x = 0, z = 0; i < rows; i++) {
    out[i * 4] = x = (x + at(0, i)) & 0xffff; out[i * 4 + 1] = z = (z + at(1, i)) & 0xffff;
    out[i * 4 + 2] = x = (x + at(2, i)) & 0xffff; out[i * 4 + 3] = z = (z + at(3, i)) & 0xffff;
  }
  return out;
}

export const tileTransfers = (t: TileMesh): ArrayBuffer[] =>
  [...[t.position, t.normal, t.index, t.ranges, t.marks.position, t.marks.index, t.things, t.fences, t.details].map((a) => a.buffer as ArrayBuffer), ...(t.wear ? wearBuffers(t.wear) : [])];
