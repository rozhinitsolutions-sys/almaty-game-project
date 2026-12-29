// Дом издалека: одна или несколько коробок. Г-образные, П-образные и дома с дворами раскладываются на прямоугольники.
import type { Pt } from './geo.ts';

/** Центр, размеры вдоль своих осей и поворот: длинная сторона смотрит по yaw. */
export interface Slab { x: number; z: number; w: number; d: number; yaw: number }

const inside = (rings: readonly Pt[][], x: number, z: number): boolean => {
  let odd = false;
  for (const r of rings) for (let i = 0, j = r.length - 1; i < r.length; j = i++) {
    const a = r[i]!, b = r[j]!;
    if (a[1] > z !== b[1] > z && x < ((b[0] - a[0]) * (z - a[1])) / (b[1] - a[1]) + a[0]) odd = !odd;
  }
  return odd;
};

/** Близкие координаты сливаются: выступы в полметра с воздуха не видны. */
function lines(v: number[], gap: number): number[] {
  v.sort((a, b) => a - b);
  const out: number[] = [];
  for (let i = 0; i < v.length;) { let k = i, s = 0; while (k < v.length && v[k]! - v[i]! < gap) s += v[k++]!; out.push(s / (k - i)); i = k; }
  return out;
}

export function slabs(rings: readonly Pt[][], area: number): Slab[] {
  const ring = rings[0]!, n = ring.length;
  // Направление, в котором описанный прямоугольник самый тесный.
  const dirs = ring.map((a, i) => { const b = ring[(i + 1) % n]!; return { l: Math.hypot(b[0] - a[0], b[1] - a[1]), t: Math.atan2(b[0] - a[0], b[1] - a[1]) }; }).filter((e) => e.l > 1).sort((a, b) => b.l - a.l).slice(0, 14);
  if (!dirs.length) return [];
  let best = Infinity, yaw = 0, u0 = 0, u1 = 0, v0 = 0, v1 = 0;
  for (const { t } of dirs) {
    const s = Math.sin(t), c = Math.cos(t);
    let a0 = Infinity, a1 = -Infinity, b0 = Infinity, b1 = -Infinity;
    for (const [x, z] of ring) { const a = x * s + z * c, b = x * c - z * s; a0 = Math.min(a0, a); a1 = Math.max(a1, a); b0 = Math.min(b0, b); b1 = Math.max(b1, b); }
    const q = (a1 - a0) * (b1 - b0);
    if (q < best - 1e-6) { best = q; yaw = t; u0 = a0; u1 = a1; v0 = b0; v1 = b1; }
  }
  const s = Math.sin(yaw), c = Math.cos(yaw);
  const out: Slab[] = [];
  const put = (a0: number, a1: number, b0: number, b1: number, k = 1) => {
    const u = (a0 + a1) / 2, v = (b0 + b1) / 2, d = (a1 - a0) * k, w = (b1 - b0) * k;
    // Длиннее 126 м в файл не помещается: режем.
    const nu = Math.ceil(d / 126), nv = Math.ceil(w / 126);
    for (let i = 0; i < nu; i++) for (let j = 0; j < nv; j++) {
      const p = u + ((i + 0.5) / nu - 0.5) * d, q = v + ((j + 0.5) / nv - 0.5) * w;
      const long = d / nu >= w / nv;
      out.push({ x: p * s + q * c, z: p * c - q * s, w: long ? w / nv : d / nu, d: long ? d / nu : w / nv, yaw: long ? yaw : yaw + Math.PI / 2 });
    }
  };
  const fill = area / best;
  if (fill > 0.8 || (area < 260 && fill > 0.62)) { put(u0, u1, v0, v1, Math.sqrt(Math.max(0.7, fill))); return out; }
  const gap = Math.min(5, Math.max(1.6, Math.sqrt(area) * 0.09)), us: number[] = [], vs: number[] = [];
  for (const r of rings) for (const [x, z] of r) { us.push(x * s + z * c); vs.push(x * c - z * s); }
  let U = lines(us, gap), V = lines(vs, gap);
  // Круглые и косые дома: ровная сетка вместо сотен линий.
  const even = (a: number, b: number, k: number) => Array.from({ length: k + 1 }, (_, i) => a + ((b - a) * i) / k);
  if (U.length > 12) U = even(u0, u1, 10);
  if (V.length > 12) V = even(v0, v1, 10);
  const nu = U.length - 1, nv = V.length - 1;
  if (nu < 1 || nv < 1) { put(u0, u1, v0, v1, Math.sqrt(fill)); return out; }
  const on = new Uint8Array(nu * nv);
  for (let i = 0; i < nu; i++) for (let j = 0; j < nv; j++) { const u = (U[i]! + U[i + 1]!) / 2, v = (V[j]! + V[j + 1]!) / 2; on[i * nv + j] = inside(rings, u * s + v * c, u * c - v * s) ? 1 : 0; }
  // Самый большой свободный прямоугольник, пока что-то осталось.
  for (let k = 0; k < 9; k++) {
    let top = 0, pick = [0, 0, 0, 0];
    for (let i = 0; i < nu; i++) for (let j = 0; j < nv; j++) {
      let wide = nv;
      for (let a = i; a < nu; a++) {
        let b = j;
        while (b < wide && on[a * nv + b]) b++;
        wide = Math.min(wide, b);
        if (wide <= j) break;
        const q = (U[a + 1]! - U[i]!) * (V[wide]! - V[j]!);
        if (q > top) { top = q; pick = [i, a, j, wide]; }
      }
    }
    if (top < Math.max(14, area * 0.03)) break;
    const [i, a, j, b] = pick as [number, number, number, number];
    for (let p = i; p <= a; p++) for (let q = j; q < b; q++) on[p * nv + q] = 0;
    put(U[i]!, U[a + 1]!, V[j]!, V[b]!);
  }
  if (!out.length) put(u0, u1, v0, v1, Math.sqrt(fill));
  return out;
}
