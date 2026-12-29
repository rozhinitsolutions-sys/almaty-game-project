import { packSections, unpackSections } from './format.ts';

/** Где в данных лежат ломаные x, z подряд. order 2 — для плавных траекторий: записывается перемена шага, а не сам шаг. */
export interface LineList { of: readonly object[]; key: string; order: 1 | 2 }
type Bag = Record<string, unknown>;

/** JSON без ломаных и отдельно все их точки в сантиметрах разностями: файл почти вдвое меньше. */
export function squeeze(v: unknown, lists: readonly LineList[]): Uint8Array<ArrayBuffer> {
  const len: number[] = [], out: number[] = [], kept: unknown[] = [];
  let px = 0, pz = 0;
  for (const { of, key, order } of lists) for (const o of of) {
    const p = (o as Bag)[key] as number[];
    kept.push(p); len.push(p.length / 2); (o as Bag)[key] = 0;
    let dx = 0, dz = 0;
    for (let i = 0; i < p.length; i += 2) {
      const x = Math.round(p[i]! * 100), z = Math.round(p[i + 1]! * 100), ex = x - px, ez = z - pz, second = order === 2 && i > 2;
      out.push(second ? ex - dx : ex, second ? ez - dz : ez);
      px = x; pz = z; dx = ex; dz = ez;
    }
  }
  const n = out.length / 2, bytes = new Uint8Array(n * 6);
  for (let i = 0; i < n; i++) for (let c = 0; c < 2; c++) { const q = out[i * 2 + c]!, u = (q << 1) ^ (q >> 31); for (let b = 0; b < 3; b++) bytes[(c * 3 + b) * n + i] = u >> (8 * b); }
  const json = new TextEncoder().encode(JSON.stringify(v));
  let k = 0;
  for (const { of, key } of lists) for (const o of of) (o as Bag)[key] = kept[k++];
  return packSections({ json, len: Uint32Array.from(len), bytes });
}
export function expand<T>(raw: ArrayBuffer, listsOf: (v: T) => readonly LineList[]): T {
  const s = unpackSections(raw), v = JSON.parse(new TextDecoder().decode(s.json as Uint8Array<ArrayBuffer>)) as T, len = s.len!, a = s.bytes!, n = a.length / 6;
  let px = 0, pz = 0, at = 0, k = 0;
  const read = (c: number): number => { const u = a[c * 3 * n + at]! | (a[(c * 3 + 1) * n + at]! << 8) | (a[(c * 3 + 2) * n + at]! << 16); return (u >>> 1) ^ -(u & 1); };
  for (const { of, key, order } of listsOf(v)) for (const o of of) {
    const m = len[k++]!, p: number[] = new Array<number>(m * 2);
    let dx = 0, dz = 0;
    for (let i = 0; i < m; i++, at++) {
      const second = order === 2 && i > 1, ex = read(0) + (second ? dx : 0), ez = read(1) + (second ? dz : 0);
      px += ex; pz += ez; dx = ex; dz = ez;
      p[i * 2] = px / 100; p[i * 2 + 1] = pz / 100;
    }
    (o as Bag)[key] = p;
  }
  return v;
}
export const netLines = (n: { turns: readonly object[]; lanes: readonly object[]; walks: readonly object[] }): LineList[] => [{ of: n.turns, key: 'p', order: 2 }, { of: n.lanes, key: 'p', order: 2 }, { of: n.walks, key: 'p', order: 1 }];
export const indexLines = (n: { graph: { edges: readonly object[] } }): LineList[] => [{ of: n.graph.edges, key: 'line', order: 1 }, { of: [n.graph], key: 'nodes', order: 1 }];
