import { TILE, type Sections } from './format';
import { FINE, FINE_BASE, FINE_UNIT, LAND_STEP, type GorgeInfo, type Pad, type RegionInfo } from './regionFormat';

/** Дорога: точки x, y, z подряд. */
export interface GorgeWay { name: string; width: number; from: number; n: number }
const SIDE = FINE + 1, NODES = SIDE * SIDE, SUB = LAND_STEP / FINE;
/** Ближайшее место дороги. */
export interface OnRoad { way: number; at: number; d: number; x: number; y: number; z: number; tx: number; tz: number }

/** Ущелье Медеу: уточнённый рельеф вдоль дороги, сама дорога, отбойники и лес. */
export class Gorge {
  readonly step: number;
  readonly ways: GorgeWay[] = [];
  readonly points: Float32Array;
  /** По точке дороги: 1 отбойник слева, 2 справа. */
  readonly rails: Uint8Array;
  readonly pads: readonly Pad[];
  /** Номера клеток общей сетки 50 м. */
  readonly ids: Uint32Array;
  /** По клетке сетки: номер уточнённой или −1. */
  readonly cells: Int16Array;
  readonly heights: Float32Array;
  readonly treeFrom: Uint32Array;
  private readonly trees: Uint8Array;
  private readonly info: RegionInfo;
  private readonly nx: number;
  /** Точки дороги по клеткам 50 м. */
  private readonly road = new Map<number, number[]>();
  readonly spot: OnRoad = { way: 0, at: 0, d: Infinity, x: 0, y: 0, z: 0, tx: 0, tz: 1 };

  constructor(s: Sections, info: RegionInfo) {
    const g: GorgeInfo = info.gorge;
    this.info = info; this.step = g.step; this.pads = g.pads;
    this.nx = (info.x1 - info.x0) / LAND_STEP;
    this.ids = s.gid as Uint32Array; this.points = s.gp as Float32Array; this.rails = s.gr as Uint8Array; this.trees = s.gt as Uint8Array;
    let from = 0;
    for (const w of g.ways) { this.ways.push({ ...w, from }); from += w.n; }
    this.cells = new Int16Array(this.nx * ((info.z1 - info.z0) / LAND_STEP)).fill(-1);
    this.ids.forEach((id, i) => { this.cells[id] = i; });
    const d = s.gh as Int16Array, raw = new Int16Array(d.length);
    for (let i = 0; i < d.length; i++) raw[i] = d[i]! + (i % SIDE ? raw[i - 1]! : i % NODES ? raw[i - SIDE]! : 0);
    this.heights = Float32Array.from(raw, (v) => v * FINE_UNIT + FINE_BASE);
    const n = s.gtn!;
    this.treeFrom = new Uint32Array(n.length + 1);
    for (let i = 0; i < n.length; i++) this.treeFrom[i + 1] = this.treeFrom[i]! + n[i]!;
    for (let i = 0; i < this.points.length; i += 3) { const k = this.bucket(this.points[i]!, this.points[i + 2]!); (this.road.get(k) ?? this.road.set(k, []).get(k)!).push(i / 3); }
  }

  private bucket(x: number, z: number): number { return Math.floor((z - this.info.z0) / LAND_STEP) * this.nx + Math.floor((x - this.info.x0) / LAND_STEP); }
  /** Номер уточнённой клетки под точкой, −1 если её нет. */
  cellAt(x: number, z: number): number {
    const { info, nx } = this, i = Math.floor((x - info.x0) / LAND_STEP), k = Math.floor((z - info.z0) / LAND_STEP);
    return i < 0 || k < 0 || i >= nx || z >= info.z1 ? -1 : this.cells[k * nx + i]!;
  }
  cornerX(cell: number): number { return this.info.x0 + (this.ids[cell]! % this.nx) * LAND_STEP; }
  cornerZ(cell: number): number { return this.info.z0 + Math.floor(this.ids[cell]! / this.nx) * LAND_STEP; }
  /** Высота внутри клетки: те же треугольники, что рисуются и держат колёса. */
  heightIn(cell: number, x: number, z: number): number {
    const gx = Math.min(FINE - 1e-6, Math.max(0, (x - this.cornerX(cell)) / SUB)), gz = Math.min(FINE - 1e-6, Math.max(0, (z - this.cornerZ(cell)) / SUB)), i = Math.floor(gx), k = Math.floor(gz), a = gx - i, b = gz - k, h = this.heights, o = cell * NODES + k * SIDE + i;
    return a + b <= 1 ? h[o]! + (h[o + 1]! - h[o]!) * a + (h[o + SIDE]! - h[o]!) * b : h[o + SIDE + 1]! + (h[o + SIDE]! - h[o + SIDE + 1]!) * (1 - a) + (h[o + 1]! - h[o + SIDE + 1]!) * (1 - b);
  }

  /** Ближайшая точка дороги не дальше 60 м. Ответ лежит в общем объекте. */
  nearest(x: number, z: number, way = -1): OnRoad {
    const { spot: o, points: p, road } = this;
    o.d = Infinity;
    for (let b = -1; b <= 1; b++) for (let a = -1; a <= 1; a++) {
      const list = road.get(this.bucket(x + a * LAND_STEP, z + b * LAND_STEP));
      if (list) for (let q = 0; q < list.length; q++) {
        const i = list[q]!, d = (p[i * 3]! - x) ** 2 + (p[i * 3 + 2]! - z) ** 2;
        if (d >= o.d) continue;
        const w = this.wayOf(i);
        if (way >= 0 && w !== way) continue;
        o.d = d; o.way = w; o.at = i - this.ways[w]!.from;
      }
    }
    if (o.d === Infinity) return o;
    // Точная точка на одном из двух соседних отрезков.
    const w = this.ways[o.way]!, i = o.at;
    let best = Infinity, at = i;
    for (let e = Math.max(0, i - 1); e <= Math.min(w.n - 2, i); e++) {
      const u = (w.from + e) * 3, dx = p[u + 3]! - p[u]!, dz = p[u + 5]! - p[u + 2]!, l2 = dx * dx + dz * dz || 1, t = Math.min(1, Math.max(0, ((x - p[u]!) * dx + (z - p[u + 2]!) * dz) / l2)), px = p[u]! + dx * t, pz = p[u + 2]! + dz * t, d = Math.hypot(px - x, pz - z), l = Math.sqrt(l2);
      if (d >= best) continue;
      best = d; at = e + t;
      o.x = px; o.z = pz; o.y = p[u + 1]! + (p[u + 4]! - p[u + 1]!) * t; o.tx = dx / l; o.tz = dz / l;
    }
    o.d = best; o.at = at;
    return o;
  }
  private wayOf(i: number): number { let w = 0; while (w < this.ways.length - 1 && i >= this.ways[w + 1]!.from) w++; return w; }

  /** Верх полотна или стоянки под точкой, −∞ в стороне от них. */
  deck(x: number, z: number): number {
    for (const p of this.pads) if (p.paved) { const s = Math.sin(p.yaw), c = Math.cos(p.yaw), dx = x - p.x, dz = z - p.z; if (Math.abs(dx * s + dz * c) < p.a && Math.abs(dx * c - dz * s) < p.b) return p.y; }
    const r = this.nearest(x, z), half = this.ways[r.way]!.width / 2;
    return r.d < half ? r.y : r.d < half + 1.3 ? r.y - ((r.d - half) / 1.3) * 0.1 : -Infinity;
  }

  /** Дерево номер i из клетки. */
  tree(cell: number, i: number, out: { x: number; z: number; kind: number; scale: number }): void {
    const { trees } = this, n = trees.length / 4;
    out.x = this.cornerX(cell) + ((trees[i]! + 0.5) / 256) * LAND_STEP; out.z = this.cornerZ(cell) + ((trees[n + i]! + 0.5) / 256) * LAND_STEP;
    out.kind = trees[n * 2 + i]!; out.scale = trees[n * 3 + i]! / 128;
  }
}

/** Лента дороги: пять точек поперёк, обочина уходит в землю. Общая для колёс и глаз. */
export const RIBBON = 6;
export function ribbon(g: Gorge, way: number, from: number, to: number, ox: number, oz: number, lift = 0): { position: Float32Array; index: Uint32Array; side: Float32Array; run: Float32Array } {
  const w = g.ways[way]!, { points: p } = g, n = to - from + 1, half = w.width / 2, cross = [-half - 2.6, -half - 1.3, -half, half, half + 1.3, half + 2.6], drop = [-0.95, -0.1, 0, 0, -0.1, -0.95];
  const position = new Float32Array(n * RIBBON * 3), side = new Float32Array(n * RIBBON), run = new Float32Array(n * RIBBON), index = new Uint32Array((n - 1) * (RIBBON - 1) * 6);
  for (let k = 0; k < n; k++) {
    const i = from + k, a = (w.from + Math.max(0, i - 1)) * 3, b = (w.from + Math.min(w.n - 1, i + 1)) * 3, c = (w.from + i) * 3, l = Math.hypot(p[b]! - p[a]!, p[b + 2]! - p[a + 2]!) || 1, tx = (p[b]! - p[a]!) / l, tz = (p[b + 2]! - p[a + 2]!) / l;
    for (let q = 0; q < RIBBON; q++) {
      const o = k * RIBBON + q, d = cross[q]!;
      // Право движения вперёд: (−tz, tx).
      position[o * 3] = p[c]! - tz * d - ox; position[o * 3 + 1] = p[c + 1]! + drop[q]! + lift; position[o * 3 + 2] = p[c + 2]! + tx * d - oz;
      side[o] = d; run[o] = i * g.step;
      if (k && q) index.set([o - RIBBON - 1, o - RIBBON, o - 1, o - 1, o - RIBBON, o], ((k - 1) * (RIBBON - 1) + q - 1) * 6);
    }
  }
  return { position, index, side, run };
}

/** Куски дорог, чьи точки лежат в плитке 250 м: соседние куски перекрываются одной точкой. */
export function roadPieces(g: Gorge, tx: number, tz: number, f: (way: number, from: number, to: number) => void): void {
  const { points: p } = g;
  g.ways.forEach((w, way) => {
    let a = -1;
    for (let i = 0; i < w.n; i++) {
      const c = (w.from + i) * 3, here = Math.floor(p[c]! / TILE) === tx && Math.floor(p[c + 2]! / TILE) === tz;
      if (here && a < 0) a = Math.max(0, i - 1);
      if (a >= 0 && (!here || i === w.n - 1)) { if (i > a) f(way, a, i); a = -1; }
    }
  });
}

/** Отбойник стоит на обочине в метре от асфальта. */
export const RAIL_OUT = 0.95;
export function railWall(g: Gorge, way: number, from: number, to: number, side: 1 | 2, ox: number, oz: number): { vertices: Float32Array; indices: Uint32Array } | null {
  const w = g.ways[way]!, { points: p, rails } = g, v: number[] = [], ix: number[] = [], d = (w.width / 2 + RAIL_OUT) * (side === 1 ? -1 : 1);
  let open = false;
  for (let i = from; i <= to; i++) {
    if (!(rails[w.from + i]! & side)) { open = false; continue; }
    const a = (w.from + Math.max(0, i - 1)) * 3, b = (w.from + Math.min(w.n - 1, i + 1)) * 3, c = (w.from + i) * 3, l = Math.hypot(p[b]! - p[a]!, p[b + 2]! - p[a + 2]!) || 1, x = p[c]! - ((p[b + 2]! - p[a + 2]!) / l) * d - ox, z = p[c + 2]! + ((p[b]! - p[a]!) / l) * d - oz, y = p[c + 1]!, o = v.length / 3;
    v.push(x, y - 0.4, z, x, y + 0.85, z);
    if (open) ix.push(o - 2, o, o - 1, o - 1, o, o + 1);
    open = true;
  }
  return ix.length ? { vertices: Float32Array.from(v), indices: Uint32Array.from(ix) } : null;
}
