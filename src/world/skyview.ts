import { TILE } from './format';
import type { Houses } from './houses';
import { gridHeight, type HeightGrid } from './tile';

/** Точка карты высот, м. */
export const RELIEF_TEXEL = 4;
/** Предел высоты в байте, м. */
export const TALL_MAX = 80;
/** Направления, по которым ищется горизонт: шаги по клеткам. */
const DIRS = [[1, 0], [0, 1], [-1, 0], [0, -1], [1, 1], [-1, 1], [-1, -1], [1, -1], [2, 1], [1, 2], [-1, 2], [-2, 1], [-2, -1], [-1, -2], [1, -2], [2, -1]] as const;
/** Крона в четырёхметровой клетке: сколько неба она закрывает и на какой высоте. */
const CROWN = 0.42, CROWN_TOP = 7.5;

export interface TreeSpots { x: Float32Array; z: Float32Array; size: Float32Array }

/**
 * Город как карта высот: рельеф, дома, кроны. По ней считается, сколько неба видно из каждой точки
 * и докуда достают длинные тени там, где настоящих карт теней уже нет.
 */
export class Relief {
  readonly w: number;
  readonly h: number;
  readonly x0: number;
  readonly z0: number;
  /** Земля и верх всего, что на ней стоит. */
  private readonly ground: Float32Array;
  private readonly top: Float32Array;
  private readonly inside: Uint8Array;
  private readonly crown: Float32Array;

  constructor(houses: Houses, grid: HeightGrid, trees: TreeSpots) {
    const T = RELIEF_TEXEL, w = (this.w = Math.ceil((grid.nx * 10) / T)), h = (this.h = Math.ceil((grid.nz * 10) / T));
    this.x0 = grid.x0; this.z0 = grid.z0;
    const ground = (this.ground = new Float32Array(w * h)), top = (this.top = new Float32Array(w * h));
    this.inside = new Uint8Array(w * h);
    this.crown = new Float32Array(w * h);
    for (let k = 0; k < h; k++) for (let i = 0; i < w; i++) ground[k * w + i] = gridHeight(grid, this.x0 + (i + 0.5) * T, this.z0 + (k + 0.5) * T);
    top.set(ground);
    this.build(houses);
    for (let i = 0; i < trees.x.length; i++) {
      const x = Math.floor((trees.x[i]! - this.x0) / T), z = Math.floor((trees.z[i]! - this.z0) / T);
      if (x < 1 || z < 1 || x >= w - 1 || z >= h - 1) continue;
      const o = z * w + x;
      if (!this.inside[o]) top[o] = Math.max(top[o]!, ground[o]! + CROWN_TOP * trees.size[i]!);
      this.crown[o] = Math.min(1, this.crown[o]! + 0.7);
      for (const q of [o - 1, o + 1, o - w, o + w]) this.crown[q] = Math.min(1, this.crown[q]! + 0.22);
    }
  }

  private build(H: Houses): void {
    const { w, h, x0, z0, top, inside } = this, T = RELIEF_TEXEL, cut: number[] = [];
    for (let tile = 0; tile < H.wx * H.wz; tile++) for (let b = H.from[tile]!; b < H.from[tile + 1]!; b++) {
      const s = H.read(b, tile);
      // Навесы и арки света почти не закрывают.
      if (s.bottom > s.base + 2.5) continue;
      let lo = 1e9, hi = -1e9;
      for (let p = H.ringFrom[s.ring0]!; p < H.ringFrom[s.ring0 + 1]!; p++) { const z = H.z(s, p); lo = Math.min(lo, z); hi = Math.max(hi, z); }
      for (let k = Math.max(0, Math.floor((lo - z0) / T)); k <= Math.min(h - 1, Math.floor((hi - z0) / T)); k++) {
        // Строка карты пересекается с контуром: закрашиваем между парами пересечений.
        const z = z0 + (k + 0.5) * T;
        cut.length = 0;
        for (let r = s.ring0; r < s.ring0 + s.rings; r++) {
          const a = H.ringFrom[r]!, n = H.ringSize[r]!;
          for (let i = 0; i < n; i++) { const p = a + i, q = a + ((i + 1) % n), pz = H.z(s, p), qz = H.z(s, q); if (pz > z !== qz > z) { const px = H.x(s, p); cut.push(px + ((H.x(s, q) - px) * (z - pz)) / (qz - pz)); } }
        }
        cut.sort((a, b) => a - b);
        for (let c = 0; c + 1 < cut.length; c += 2) for (let i = Math.max(0, Math.round((cut[c]! - x0) / T)); i < Math.min(w, Math.round((cut[c + 1]! - x0) / T)); i++) { const o = k * w + i; top[o] = Math.max(top[o]!, s.top); inside[o] = 1; }
      }
    }
  }

  /** Два байта на точку: доля неба, видная с земли, и средняя высота того, что его закрывает. */
  openness(): Uint8Array<ArrayBuffer> {
    const { w, h, ground, top, inside } = this, n = w * h, blocked = new Float32Array(n), tall = new Float32Array(n);
    // Выпуклая оболочка пройденных высот: горизонт находится без перебора.
    const hd = new Float32Array(4096), hh = new Float32Array(4096);
    for (const [a, b] of DIRS) {
      const step = Math.hypot(a, b) * RELIEF_TEXEL;
      for (let z = 0; z < h; z++) for (let x = 0; x < w; x++) {
        // Начало луча: предыдущая клетка уже за краем.
        if (x - a >= 0 && x - a < w && z - b >= 0 && z - b < h) { if (z - b >= 0 && z - b < h && Math.abs(b) < 1 && a > 0) break; continue; }
        let size = 0;
        for (let i = x, k = z, d = 0; i >= 0 && i < w && k >= 0 && k < h; i += a, k += b, d += step) {
          const o = k * w + i, g = ground[o]!, t = top[o]!;
          // Горизонт для точки земли: касательная к оболочке.
          while (size > 1 && (hh[size - 2]! - g) * (d - hd[size - 1]!) >= (hh[size - 1]! - g) * (d - hd[size - 2]!)) size--;
          if (size) { const rise = hh[size - 1]! - g; if (rise > 0.3) { const e = rise * rise, far = d - hd[size - 1]!, s2 = e / (e + far * far); blocked[o]! += s2; tall[o]! += s2 * rise; } }
          // Новая вершина: лишние под ней уходят.
          while (size > 1 && (hh[size - 1]! - hh[size - 2]!) * (d - hd[size - 2]!) <= (t - hh[size - 2]!) * (hd[size - 1]! - hd[size - 2]!)) size--;
          if (size === hd.length) size--;
          hd[size] = d; hh[size++] = t;
        }
      }
    }
    const out = new Uint8Array(n * 2), k = 1 / DIRS.length;
    for (let i = 0; i < n; i++) {
      const s = blocked[i]!, open = Math.max(0.04, 1 - s * k) * (1 - CROWN * this.crown[i]!);
      out[i * 2] = open * 255; out[i * 2 + 1] = Math.min(255, ((s > 0.01 ? tall[i]! / s : 0) / TALL_MAX) * 255);
    }
    // Под домами земли нет: туда растекаются значения соседей, чтобы у стен не было светлой каймы.
    const from = Uint8Array.from(inside);
    for (let pass = 0; pass < 2; pass++) {
      const now = Uint8Array.from(from);
      for (let z = 1; z < h - 1; z++) for (let x = 1; x < w - 1; x++) {
        const o = z * w + x;
        if (!now[o]) continue;
        let a = 0, b = 0, c = 0;
        for (const q of [o - 1, o + 1, o - w, o + w]) if (!now[q]) { a += out[q * 2]!; b += out[q * 2 + 1]!; c++; }
        if (c) { out[o * 2] = a / c; out[o * 2 + 1] = b / c; from[o] = 0; }
      }
    }
    return out;
  }

  /** Высота тени над землёй, 80 м = 255. Направление на солнце единичное. */
  shade(sx: number, sy: number, sz: number): Uint8Array<ArrayBuffer> {
    const { w, h, ground, top } = this, out = new Uint8Array(w * h), flat = Math.hypot(sx, sz) || 1e-6, major = Math.abs(sx) >= Math.abs(sz);
    // Идём от солнца: тень опускается с каждым шагом.
    const N = major ? w : h, M = major ? h : w, dir = (major ? sx : sz) > 0 ? -1 : 1, slope = (major ? sz / Math.abs(sx || 1e-6) : sx / Math.abs(sz || 1e-6)) * -1;
    const drop = (sy / flat) * RELIEF_TEXEL * Math.hypot(1, slope), k = 255 / TALL_MAX, extra = Math.ceil(Math.abs(slope) * N);
    for (let line = -extra; line < M + extra; line++) {
      let s = -1e9;
      for (let i = 0; i < N; i++) {
        const v = Math.round(line + slope * i);
        if (v < 0 || v >= M) { s = -1e9; continue; }
        const u = dir > 0 ? i : N - 1 - i, o = major ? v * w + u : u * w + v;
        s -= drop;
        const over = s - ground[o]!;
        if (over > 0) out[o] = Math.min(255, over * k);
        if (top[o]! > s) s = top[o]!;
      }
    }
    return out;
  }
}

/** Все деревья города с настоящими координатами. */
export function treeSpots(from: Uint32Array, xz: Uint16Array, kind: ArrayLike<number>, x0: number, z0: number, cols: number): TreeSpots {
  const n = from[from.length - 1]!, out: TreeSpots = { x: new Float32Array(n), z: new Float32Array(n), size: new Float32Array(n) };
  for (let t = 0; t + 1 < from.length; t++) for (let i = from[t]!; i < from[t + 1]!; i++) {
    out.x[i] = (x0 + (t % cols)) * TILE + xz[i * 2]! / 256; out.z[i] = (z0 + Math.floor(t / cols)) * TILE + xz[i * 2 + 1]! / 256; out.size[i] = kind[n + i]! / 128;
  }
  return out;
}
