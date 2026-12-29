import lib, { type P, type Path, type Paths, type PolyNode } from 'clipper-lib';
import { QUANT } from '../src/world/format.ts';

export type { P, Path, Paths };
export type Pt = [number, number];
const { Clipper, ClipperOffset, ClipType, PolyType, PolyFillType, JoinType, EndType } = lib;
const NZ = PolyFillType.pftNonZero;

export const toPath = (line: readonly Pt[]): Path => line.map(([x, z]) => ({ X: Math.round(x * QUANT), Y: Math.round(z * QUANT) }));

function run(op: number, a: Paths, b: Paths): Paths {
  const c = new Clipper();
  c.AddPaths(a, PolyType.ptSubject, true);
  if (b.length) c.AddPaths(b, PolyType.ptClip, true);
  const out: Paths = [];
  c.Execute(op, out, NZ, NZ);
  return out;
}
export const union = (...sets: Paths[]): Paths => run(ClipType.ctUnion, sets.flat(), []);
export const subtract = (a: Paths, b: Paths): Paths => (a.length && b.length ? run(ClipType.ctDifference, a, b) : a);
export const intersect = (a: Paths, b: Paths): Paths => (a.length && b.length ? run(ClipType.ctIntersection, a, b) : []);
export const clean = (a: Paths, d = 0.03): Paths => Clipper.CleanPolygons(a, d * QUANT).filter((p) => p.length > 2);

/** Полоса вокруг линий с круглыми стыками. */
export function buffer(lines: Paths, half: number, round = true): Paths {
  const o = new ClipperOffset(2, 0.06 * QUANT);
  o.AddPaths(lines, JoinType.jtRound, round ? EndType.etOpenRound : EndType.etOpenButt);
  const out: Paths = [];
  o.Execute(out, half * QUANT);
  return out;
}
export function grow(polys: Paths, d: number, miter = false): Paths {
  const o = new ClipperOffset(2, 0.06 * QUANT);
  o.AddPaths(polys, miter ? JoinType.jtMiter : JoinType.jtRound, EndType.etClosedPolygon);
  const out: Paths = [];
  o.Execute(out, d * QUANT);
  return out;
}
/** Знаковая площадь, м². Дырки отрицательные. */
export const area = (polys: Paths): number => polys.reduce((s, p) => s + Clipper.Area(p), 0) / (QUANT * QUANT);

export interface Shape { outer: Path; holes: Path[] }
/** Разбирает набор контуров на фигуры с дырками. */
export function shapes(polys: Paths): Shape[] {
  const c = new Clipper();
  c.AddPaths(polys, PolyType.ptSubject, true);
  const tree = new lib.PolyTree();
  c.Execute(ClipType.ctUnion, tree, NZ, NZ);
  const out: Shape[] = [];
  const walk = (n: PolyNode) => {
    for (const o of n.Childs()) {
      out.push({ outer: o.Contour(), holes: o.Childs().map((h) => h.Contour()) });
      for (const h of o.Childs()) walk(h);
    }
  };
  walk(tree);
  return out;
}

export const rect = (x0: number, y0: number, x1: number, y1: number): Paths => [[{ X: x0, Y: y0 }, { X: x1, Y: y0 }, { X: x1, Y: y1 }, { X: x0, Y: y1 }]];

const cellKey = (c: number, r: number) => (c + 8192) * 16384 + r + 8192;
/** Ширина столбцов для проверки «внутри ли», м. */
const LANE = 250;

/** Быстрые запросы «внутри ли точка» и «где ближайший край» по большому набору контуров. */
export class Region {
  private readonly cell = 12;
  private readonly rows = new Map<number, number[]>();
  private readonly grid = new Map<number, number[]>();
  private readonly seg: number[] = [];

  /** seam — линия разреза между кусками карты: это не настоящий край, к нему не прижимаемся. */
  constructor(polys: Paths, seam: (a: P, b: P) => boolean = () => false) {
    const k = (v: number) => Math.floor(v / this.cell);
    const put = (m: Map<number, number[]>, key: number, id: number) => { const l = m.get(key); if (l) l.push(id); else m.set(key, [id]); };
    for (const p of polys) {
      let left = Infinity;
      for (const q of p) left = Math.min(left, q.X / QUANT);
      for (let i = 0; i < p.length; i++) {
        const a = p[i]!, b = p[(i + 1) % p.length]!;
        const [x0, z0, x1, z1] = [a.X / QUANT, a.Y / QUANT, b.X / QUANT, b.Y / QUANT];
        const id = this.seg.push(x0, z0, x1, z1) - 4;
        const cut = seam(a, b);
        for (let r = k(Math.min(z0, z1)); r <= k(Math.max(z0, z1)); r++) {
          // Луч идёт вправо: отрезок нужен всем точкам левее него, но не левее самого контура.
          for (let c = Math.floor(left / LANE); c <= Math.floor(Math.max(x0, x1) / LANE); c++) put(this.rows, cellKey(c, r), id);
          if (!cut) for (let c = k(Math.min(x0, x1)); c <= k(Math.max(x0, x1)); c++) put(this.grid, cellKey(c, r), id);
        }
      }
    }
  }

  inside(x: number, z: number): boolean {
    let w = 0;
    const list = this.rows.get(cellKey(Math.floor(x / LANE), Math.floor(z / this.cell)));
    if (!list) return false;
    for (const i of list) {
      const [x0, z0, x1, z1] = [this.seg[i]!, this.seg[i + 1]!, this.seg[i + 2]!, this.seg[i + 3]!];
      if (z0 <= z !== z1 <= z && x < x0 + ((z - z0) / (z1 - z0)) * (x1 - x0)) w += z1 > z0 ? 1 : -1;
    }
    return w !== 0;
  }

  /** Ближайшая точка края в пределах reach. */
  nearest(x: number, z: number, reach: number): { x: number; z: number; d: number } | null {
    let best: { x: number; z: number; d: number } | null = null;
    const k = (v: number) => Math.floor(v / this.cell);
    for (let r = k(z - reach); r <= k(z + reach); r++) {
      for (let c = k(x - reach); c <= k(x + reach); c++) {
        for (const i of this.grid.get(cellKey(c, r)) ?? []) {
          const [x0, z0, x1, z1] = [this.seg[i]!, this.seg[i + 1]!, this.seg[i + 2]!, this.seg[i + 3]!];
          const ex = x1 - x0, ez = z1 - z0;
          const t = Math.min(1, Math.max(0, ((x - x0) * ex + (z - z0) * ez) / (ex * ex + ez * ez || 1)));
          const px = x0 + ex * t, pz = z0 + ez * t;
          const d = Math.hypot(x - px, z - pz);
          if (d <= reach && (!best || d < best.d)) best = { x: px, z: pz, d };
        }
      }
    }
    return best;
  }

  /** Сдвигает точку наружу так, чтобы до края было не меньше margin. */
  push(x: number, z: number, margin: number): Pt {
    for (let i = 0; i < 6; i++) {
      const inside = this.inside(x, z);
      const n = this.nearest(x, z, inside ? 40 : margin);
      if (!n || (!inside && n.d >= margin - 1e-3)) return [x, z];
      let dx = inside ? n.x - x : x - n.x;
      let dz = inside ? n.z - z : z - n.z;
      const l = Math.hypot(dx, dz) || 1;
      dx /= l; dz /= l;
      if (l === 1 && dx === 0 && dz === 0) dx = 1;
      x = n.x + dx * (margin + 0.02);
      z = n.z + dz * (margin + 0.02);
    }
    return [x, z];
  }
}

export interface Box { x0: number; z0: number; x1: number; z1: number }
export const boxOf = (l: readonly (readonly number[])[]): Box => { const b = { x0: Infinity, z0: Infinity, x1: -Infinity, z1: -Infinity }; for (const p of l) { b.x0 = Math.min(b.x0, p[0]!); b.x1 = Math.max(b.x1, p[0]!); b.z0 = Math.min(b.z0, p[1]!); b.z1 = Math.max(b.z1, p[1]!); } return b; };
export const touches = (a: Box, b: Box, pad = 0): boolean => a.x1 >= b.x0 - pad && a.x0 <= b.x1 + pad && a.z1 >= b.z0 - pad && a.z0 <= b.z1 + pad;
export const within = (b: Box, x: number, z: number, pad = 0): boolean => x >= b.x0 - pad && x < b.x1 + pad && z >= b.z0 - pad && z < b.z1 + pad;

/** Что лежит рядом: сетка по габаритам, чтобы не перебирать весь город. */
export class Near<T> {
  private readonly cells = new Map<number, T[]>();
  private readonly size: number;
  private readonly seen = new Set<T>();
  constructor(size = 40) { this.size = size; }
  add(b: Box, item: T): void {
    for (let r = Math.floor(b.z0 / this.size); r <= Math.floor(b.z1 / this.size); r++) for (let c = Math.floor(b.x0 / this.size); c <= Math.floor(b.x1 / this.size); c++) {
      const k = cellKey(c, r), l = this.cells.get(k);
      if (l) l.push(item); else this.cells.set(k, [item]);
    }
  }
  /** Каждый предмет один раз. Результат живёт до следующего запроса. */
  query(b: Box, pad = 0): Set<T> {
    this.seen.clear();
    for (let r = Math.floor((b.z0 - pad) / this.size); r <= Math.floor((b.z1 + pad) / this.size); r++) for (let c = Math.floor((b.x0 - pad) / this.size); c <= Math.floor((b.x1 + pad) / this.size); c++) {
      const l = this.cells.get(cellKey(c, r));
      if (l) for (const i of l) this.seen.add(i);
    }
    return this.seen;
  }
}

export const lineLength = (l: readonly Pt[]): number => { let s = 0; for (let i = 1; i < l.length; i++) s += Math.hypot(l[i]![0] - l[i - 1]![0], l[i]![1] - l[i - 1]![1]); return s; };

/** Кусок ломаной между долями длины t0 и t1. */
export function slice(l: readonly Pt[], t0: number, t1: number): Pt[] {
  const total = lineLength(l);
  const a = t0 * total, b = t1 * total;
  const out: Pt[] = [];
  let s = 0;
  for (let i = 1; i < l.length; i++) {
    const p = l[i - 1]!, q = l[i]!;
    const d = Math.hypot(q[0] - p[0], q[1] - p[1]);
    const at = (v: number): Pt => { const t = d ? (v - s) / d : 0; return [p[0] + (q[0] - p[0]) * t, p[1] + (q[1] - p[1]) * t]; };
    if (s + d >= a && out.length === 0) out.push(at(Math.max(a, s)));
    if (out.length && s + d < b - 1e-6 && s + d > a + 1e-6) out.push([q[0], q[1]]);
    if (s + d >= b - 1e-6) { out.push(at(b)); break; }
    s += d;
  }
  return out;
}

/** Точка и касательная на расстоянии s от начала. */
export function along(l: readonly Pt[], s: number): { x: number; z: number; tx: number; tz: number } {
  for (let i = 1; i < l.length; i++) {
    const p = l[i - 1]!, q = l[i]!;
    const d = Math.hypot(q[0] - p[0], q[1] - p[1]);
    if (s <= d || i === l.length - 1) {
      const t = d ? Math.min(1, s / d) : 0;
      return { x: p[0] + (q[0] - p[0]) * t, z: p[1] + (q[1] - p[1]) * t, tx: (q[0] - p[0]) / (d || 1), tz: (q[1] - p[1]) / (d || 1) };
    }
    s -= d;
  }
  throw new Error('пустая линия');
}

/** Большой слой, заранее нарезанный на клетки: операции с отдельным домом берут только соседние клетки. */
export class Sliced {
  private readonly cells = new Map<string, Paths>();
  private readonly size: number;
  /** Границы в метрах. */
  constructor(polys: Paths, box: { x0: number; z0: number; x1: number; z1: number }, size = 125) {
    this.size = size * QUANT;
    const [c0, c1, r0, r1] = [Math.floor(box.x0 / size), Math.ceil(box.x1 / size), Math.floor(box.z0 / size), Math.ceil(box.z1 / size)];
    for (let r = r0; r < r1; r++) {
      const row = intersect(polys, rect(c0 * this.size, r * this.size, c1 * this.size, (r + 1) * this.size));
      for (let c = c0; c < c1; c++) {
        const part = intersect(row, rect(c * this.size, r * this.size, (c + 1) * this.size, (r + 1) * this.size));
        if (part.length) this.cells.set(`${c},${r}`, part);
      }
    }
  }
  near(polys: Paths): Paths {
    let x0 = Infinity, x1 = -Infinity, z0 = Infinity, z1 = -Infinity;
    for (const p of polys) for (const q of p) { x0 = Math.min(x0, q.X); x1 = Math.max(x1, q.X); z0 = Math.min(z0, q.Y); z1 = Math.max(z1, q.Y); }
    const k = (v: number) => Math.floor(v / this.size);
    const out: Paths = [];
    for (let r = k(z0); r <= k(z1); r++) for (let c = k(x0); c <= k(x1); c++) out.push(...(this.cells.get(`${c},${r}`) ?? []));
    return out;
  }
}
