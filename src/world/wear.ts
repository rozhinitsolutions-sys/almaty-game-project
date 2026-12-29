import { SURF, TILE } from './format';
import type { NetData } from './net';
import { gridHeight, type HeightGrid } from './tile';

/** Следы на дороге: накат от колёс, пыль у бордюра, люки, заплатки, масляные пятна. Рисуются поверх асфальта. */
export const WEAR = { paint: 0, track: 1, gutter: 2, manhole: 3, patch: 4, stain: 5, seam: 6 } as const;
/** На вершину x, y, z и u, v, вид. */
export interface WearMesh { position: Float32Array; info: Float32Array; index: Uint32Array }

/** Куски полос по тайлам: x0, z0, tx0, tz0, x1, z1, tx1, tz1, сила. */
export const LANE_STRIDE = 9;
export type LaneStrips = Map<number, Float32Array>;
const keyOf = (tx: number, tz: number) => (tx + 512) * 1024 + tz + 512;

/** Раскладывает полосы и повороты по тайлам. Считается один раз. */
export function laneStrips(net: NetData): LaneStrips {
  const lists = new Map<number, number[]>();
  const add = (p: readonly number[], power: number) => {
    // Точки через 5–9 м: на поворотах полоса не ломается.
    const q: number[] = [];
    for (let i = 0; i < p.length; i += 2) {
      if (i) { const ax = p[i - 2]!, az = p[i - 1]!, l = Math.hypot(p[i]! - ax, p[i + 1]! - az), n = Math.max(1, Math.ceil(l / 9)); for (let k = 1; k <= n; k++) q.push(ax + ((p[i]! - ax) * k) / n, az + ((p[i + 1]! - az) * k) / n); } else q.push(p[0]!, p[1]!);
    }
    const n = q.length / 2, dir = (i: number): [number, number] => { const a = Math.max(0, i - 1) * 2, b = Math.min(n - 1, i + 1) * 2, l = Math.hypot(q[b]! - q[a]!, q[b + 1]! - q[a + 1]!) || 1; return [(q[b]! - q[a]!) / l, (q[b + 1]! - q[a + 1]!) / l]; };
    for (let i = 1; i < n; i++) {
      const [ax, az, bx, bz] = [q[i * 2 - 2]!, q[i * 2 - 1]!, q[i * 2]!, q[i * 2 + 1]!];
      if (Math.hypot(bx - ax, bz - az) < 0.3) continue;
      const key = keyOf(Math.floor((ax + bx) / 2 / TILE), Math.floor((az + bz) / 2 / TILE)), a = dir(i - 1), b = dir(i);
      let l = lists.get(key);
      if (!l) lists.set(key, (l = []));
      l.push(ax, az, a[0], a[1], bx, bz, b[0], b[1], power);
    }
  };
  for (const l of net.lanes) add(l.p, 1);
  for (const t of net.turns) add(t.p, 0.45);
  return new Map([...lists].map(([k, v]) => [k, Float32Array.from(v)]));
}

/** Стенки бордюров тайла и полосы → одна сетка поверх дороги. */
export function buildWear(tx: number, tz: number, grid: HeightGrid, marks: { position: Float32Array; index: Uint32Array }, ground: { position: Float32Array; normal: Int8Array; index: Uint32Array; ranges: Uint32Array }, strips: Float32Array | undefined): WearMesh {
  const p: number[] = [], info: number[] = [], ix: number[] = [], ox = tx * TILE, oz = tz * TILE;
  const H = (x: number, z: number, lift: number) => gridHeight(grid, x + ox, z + oz) + lift;
  const v = (x: number, z: number, lift: number, u: number, w: number, k: number) => { p.push(x, H(x, z, lift), z); info.push(u, w, k); return p.length / 3 - 1; };
  // Полоса наката: шесть поперечных точек не нужны, профиль считает шейдер по u.
  if (strips) for (let i = 0; i < strips.length; i += LANE_STRIDE) {
    const s = (k: number) => strips[i + k]!, half = 1.72;
    const ax = s(0) - ox, az = s(1) - oz, bx = s(4) - ox, bz = s(5) - oz, len = Math.hypot(bx - ax, bz - az), pow = s(8);
    const a = v(ax + s(3) * half, az - s(2) * half, 0.008, 1, pow, WEAR.track), b = v(ax - s(3) * half, az + s(2) * half, 0.008, -1, pow, WEAR.track);
    const c = v(bx + s(7) * half, bz - s(6) * half, 0.008, 1, pow, WEAR.track), d = v(bx - s(7) * half, bz + s(6) * half, 0.008, -1, pow, WEAR.track);
    ix.push(a, c, b, b, c, d);
    // Люк или заплатка примерно на каждые сорок метров полосы.
    const r = hash(s(0) * 7.13 + s(1) * 3.71), r2 = hash(s(0) * 1.7 - s(1) * 9.3), t = hash(s(1) * 5.1 + 2);
    if (pow < 1 || len < 4) continue;
    const dx = (bx - ax) / len, dz = (bz - az) / len, cx = ax + dx * len * (0.2 + t * 0.6), cz = az + dz * len * (0.2 + t * 0.6);
    const quad = (k: number, x: number, z: number, hw: number, hl: number, lift: number) => {
      const q = [[1, -1], [-1, -1], [1, 1], [-1, 1]].map(([sx, sl]) => v(x + dz * hw * sx! + dx * hl * sl!, z - dx * hw * sx! + dz * hl * sl!, lift, sx!, sl!, k));
      ix.push(q[0]!, q[2]!, q[1]!, q[1]!, q[2]!, q[3]!);
    };
    if (r < 0.09) quad(WEAR.manhole, cx + dz * (r2 - 0.5) * 1.6, cz - dx * (r2 - 0.5) * 1.6, 0.44, 0.44, 0.011);
    else if (r < 0.17) quad(WEAR.patch, cx + dz * (r2 - 0.5) * 0.8, cz - dx * (r2 - 0.5) * 0.8, 0.7 + r2 * 0.9, 1.2 + t * 3.2, 0.007);
    else if (r < 0.34) quad(WEAR.stain, cx, cz, 0.5 + r2 * 0.5, 0.7 + t * 1.5, 0.0085);
  }
  // Пыль, песок и листья собираются вдоль бордюра.
  const { position: gp, normal: gn, index: gi, ranges: gr } = ground, from = gr[gr.length - 2]!, count = gr[gr.length - 1]!;
  for (let i = from; i < from + count; i += 6) {
    const a = gi[i]!, b = gi[i + 1]!;
    if (gn[a * 4 + 3] !== SURF.kerb) continue;
    const x0 = gp[a * 3]!, z0 = gp[a * 3 + 2]!, x1 = gp[b * 3]!, z1 = gp[b * 3 + 2]!, nx = (gn[a * 4]! / 127) * 0.85, nz = (gn[a * 4 + 2]! / 127) * 0.85;
    const q = [v(x0, z0, 0.006, 0, 0, WEAR.gutter), v(x1, z1, 0.006, 0, 0, WEAR.gutter), v(x0 + nx, z0 + nz, 0.006, 1, 0, WEAR.gutter), v(x1 + nx, z1 + nz, 0.006, 1, 0, WEAR.gutter)];
    ix.push(q[0]!, q[1]!, q[2]!, q[2]!, q[1]!, q[3]!);
  }
  // Разметка ложится последней: она новее пятен.
  const base = p.length / 3, mp = marks.position;
  const position = new Float32Array(p.length + mp.length);
  position.set(p); position.set(mp, p.length);
  const out: WearMesh = { position, info: new Float32Array(position.length), index: new Uint32Array(ix.length + marks.index.length) };
  out.info.set(info);
  out.index.set(ix);
  for (let i = 0; i < marks.index.length; i++) out.index[ix.length + i] = marks.index[i]! + base;
  // Обход вершин у всех кусков одинаковый: нормаль вверх.
  for (let i = 0; i < ix.length; i += 3) {
    const a = out.index[i]! * 3, b = out.index[i + 1]! * 3, c = out.index[i + 2]! * 3;
    const up = (position[b + 2]! - position[a + 2]!) * (position[c]! - position[a]!) - (position[b]! - position[a]!) * (position[c + 2]! - position[a + 2]!);
    if (up < 0) { const t = out.index[i + 1]!; out.index[i + 1] = out.index[i + 2]!; out.index[i + 2] = t; }
  }
  return out;
}
const hash = (v: number): number => { const s = Math.sin(v * 12.9898) * 43758.5453; return s - Math.floor(s); };
export const wearBuffers = (w: WearMesh): ArrayBuffer[] => [w.position, w.info, w.index].map((a) => a.buffer as ArrayBuffer);
