// Построение и упрощение сеток для tools/build-models.ts.
import { MeshoptSimplifier } from 'meshoptimizer';

await MeshoptSimplifier.ready;
export interface Raw { pos: Float32Array; nor: Float32Array; idx: Uint32Array }

/** Сетка по полю расстояний: одна точка на ячейку, где поле меняет знак. */
export function surfaceNets(f: (x: number, y: number, z: number) => number, lo: readonly number[], hi: readonly number[], h: number): Raw {
  const n = [0, 1, 2].map((k) => Math.ceil((hi[k]! - lo[k]!) / h) + 1);
  const [nx, ny, nz] = n as [number, number, number];
  const v = new Float32Array(nx * ny * nz);
  const id = (i: number, j: number, k: number) => (k * ny + j) * nx + i;
  // Поле почти равно расстоянию: блоки, далёкие от поверхности, заполняем одним знаком.
  const B = 6, reach = B * h * 1.35;
  for (let bk = 0; bk < nz; bk += B) for (let bj = 0; bj < ny; bj += B) for (let bi = 0; bi < nx; bi += B) {
    const m = f(lo[0]! + (bi + B / 2) * h, lo[1]! + (bj + B / 2) * h, lo[2]! + (bk + B / 2) * h);
    const far = Math.abs(m) > reach;
    for (let k = bk; k < Math.min(nz, bk + B); k++) for (let j = bj; j < Math.min(ny, bj + B); j++) for (let i = bi; i < Math.min(nx, bi + B); i++) v[id(i, j, k)] = far ? m : f(lo[0]! + i * h, lo[1]! + j * h, lo[2]! + k * h);
  }
  const cell = new Int32Array(v.length).fill(-1);
  const pos: number[] = [];
  for (let k = 0; k < nz - 1; k++) for (let j = 0; j < ny - 1; j++) for (let i = 0; i < nx - 1; i++) {
    let sx = 0, sy = 0, sz = 0, c = 0;
    for (let e = 0; e < 12; e++) {
      const ax = e >> 2, b = e & 1, d = (e >> 1) & 1;
      const o = [0, 0, 0]; o[(ax + 1) % 3] = b; o[(ax + 2) % 3] = d;
      const p = [...o]; p[ax] = 1;
      const a0 = v[id(i + o[0]!, j + o[1]!, k + o[2]!)]!, a1 = v[id(i + p[0]!, j + p[1]!, k + p[2]!)]!;
      if (a0 < 0 === a1 < 0) continue;
      const t = a0 / (a0 - a1);
      sx += o[0]! + (p[0]! - o[0]!) * t; sy += o[1]! + (p[1]! - o[1]!) * t; sz += o[2]! + (p[2]! - o[2]!) * t; c++;
    }
    if (!c) continue;
    cell[id(i, j, k)] = pos.length / 3;
    pos.push(lo[0]! + (i + sx / c) * h, lo[1]! + (j + sy / c) * h, lo[2]! + (k + sz / c) * h);
  }
  const idx: number[] = [];
  const quad = (a: number, b: number, c: number, d: number, flip: boolean) => { if (flip) idx.push(a, c, b, a, d, c); else idx.push(a, b, c, a, c, d); };
  for (let k = 1; k < nz - 1; k++) for (let j = 1; j < ny - 1; j++) for (let i = 1; i < nx - 1; i++) {
    const a = v[id(i, j, k)]! < 0;
    if (a !== v[id(i + 1, j, k)]! < 0) quad(cell[id(i, j - 1, k - 1)]!, cell[id(i, j, k - 1)]!, cell[id(i, j, k)]!, cell[id(i, j - 1, k)]!, !a);
    if (a !== v[id(i, j + 1, k)]! < 0) quad(cell[id(i - 1, j, k - 1)]!, cell[id(i - 1, j, k)]!, cell[id(i, j, k)]!, cell[id(i, j, k - 1)]!, !a);
    if (a !== v[id(i, j, k + 1)]! < 0) quad(cell[id(i - 1, j - 1, k)]!, cell[id(i, j - 1, k)]!, cell[id(i, j, k)]!, cell[id(i - 1, j, k)]!, !a);
  }
  // Уточняем точки по градиенту и берём из него же нормали.
  const p = new Float32Array(pos), nor = new Float32Array(p.length), e = 0.01;
  for (let q = 0; q < p.length; q += 3) {
    for (let r = 0; r < 3; r++) {
      const [x, y, z] = [p[q]!, p[q + 1]!, p[q + 2]!];
      const gx = f(x + e, y, z) - f(x - e, y, z), gy = f(x, y + e, z) - f(x, y - e, z), gz = f(x, y, z + e) - f(x, y, z - e);
      const l = Math.hypot(gx, gy, gz) || 1;
      if (r < 2) { const d = Math.max(-h / 2, Math.min(h / 2, (f(x, y, z) * 2 * e) / l)); p[q] = x - (gx / l) * d; p[q + 1] = y - (gy / l) * d; p[q + 2] = z - (gz / l) * d; } else { nor[q] = gx / l; nor[q + 1] = gy / l; nor[q + 2] = gz / l; }
    }
  }
  return { pos: p, nor, idx: new Uint32Array(idx) };
}

/** Упрощает сетку до нужного числа треугольников и выбрасывает лишние точки. Границы между метками tag сохраняются. */
export function simplify(m: Raw, triangles: number, weight = 0.5, error = 0.05, tag?: Uint8Array): Raw & { from: number[]; tag?: number[] } {
  const n = m.pos.length / 3, k = tag ? 4 : 3, attr = new Float32Array(n * k);
  for (let i = 0; i < n; i++) { attr[i * k] = m.nor[i * 3]!; attr[i * k + 1] = m.nor[i * 3 + 1]!; attr[i * k + 2] = m.nor[i * 3 + 2]!; if (tag) attr[i * k + 3] = tag[i]!; }
  const [idx] = MeshoptSimplifier.simplifyWithAttributes(m.idx, m.pos, 3, attr, k, tag ? [weight, weight, weight, 0.35] : [weight, weight, weight], null, triangles * 3, error, []);
  const map = new Int32Array(n).fill(-1), from: number[] = [];
  const pos: number[] = [], nor: number[] = [], out = new Uint32Array(idx.length);
  idx.forEach((v, i) => {
    if (map[v]! < 0) { map[v] = from.length; from.push(v); pos.push(m.pos[v * 3]!, m.pos[v * 3 + 1]!, m.pos[v * 3 + 2]!); nor.push(m.nor[v * 3]!, m.nor[v * 3 + 1]!, m.nor[v * 3 + 2]!); }
    out[i] = map[v]!;
  });
  return { pos: new Float32Array(pos), nor: new Float32Array(nor), idx: out, from, ...(tag ? { tag: from.map((v) => tag[v]!) } : {}) };
}
