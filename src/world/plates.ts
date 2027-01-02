import type { CityGraph as Graph } from './format';

/** Указатель на углу: столбик и две таблички. a и b — номера названий, yaw — куда смотрит первая, turn — вторая. */
export interface Plate { x: number; z: number; yaw: number; turn: number; a: number; b: number }
const HEIGHT_MAX = 190;

/** Углы больших перекрёстков, где встречаются улицы с разными названиями. names — все надписи. */
export function streetPlates(graph: Graph, free: (x: number, z: number) => boolean): { list: Plate[]; names: string[] } {
  const { nodes, edges } = graph, n = nodes.length / 2, at: number[][] = Array.from({ length: n }, () => []), names: string[] = [], index = new Map<string, number>(), list: Plate[] = [];
  const short = (s: string): string => s.replace(/^(улица|проспект|микрорайон)\s+|\s+(улица|проспект)$/gi, '').trim(), big = (e: { rank: number; name: string }): boolean => e.rank < 3 && e.name.length > 1;
  edges.forEach((e, i) => { if (big(e)) { at[e.a]!.push(i); at[e.b]!.push(i); } });
  const id = (s: string): number => { let k = index.get(s); if (k === undefined) { k = names.length; if (k >= HEIGHT_MAX) return -1; names.push(s); index.set(s, k); } return k; };
  // Сначала три проспекта и Тимирязева: их надписи помещаются наверняка.
  const order = at.map((_, i) => i).filter((i) => at[i]!.length > 1), main = (i: number): number => (at[i]!.some((e) => /Аль-Фараби|Абая|Достык|Тимирязева/.test(edges[e]!.name)) ? 0 : 1); order.sort((a, b) => main(a) - main(b) || a - b);
  for (const i of order) {
    const x = nodes[i * 2]!, z = nodes[i * 2 + 1]!, arm = at[i]!.map((k) => { const e = edges[k]!, l = e.line, head = e.a === i, m = l.length, px = head ? l[2]! : l[m - 4]!, pz = head ? l[3]! : l[m - 3]!, d = Math.hypot(px - x, pz - z) || 1; return { e, dx: (px - x) / d, dz: (pz - z) / d }; });
    let done = false;
    for (let a = 0; a < arm.length && !done; a++) for (let b = 0; b < arm.length && !done; b++) {
      const p = arm[a]!, q = arm[b]!, A = short(p.e.name), B = short(q.e.name), cross = p.dx * q.dz - p.dz * q.dx;
      if (A === B || Math.abs(cross) < 0.6) continue;
      for (const gap of [1.3, 2.6, 4.2]) {
        const kp = (q.e.width / 2 + gap) / Math.abs(cross), kq = (p.e.width / 2 + gap) / Math.abs(cross), u = x + p.dx * kp + q.dx * kq, v = z + p.dz * kp + q.dz * kq;
        if (list.some((o) => (o.x - u) ** 2 + (o.z - v) ** 2 < 1300)) { done = true; break; }
        if (!free(u, v)) continue;
        const ia = id(A), ib = id(B); if (ia < 0 || ib < 0) break;
        // Табличка висит вдоль своей улицы.
        list.push({ x: u, z: v, yaw: Math.atan2(-p.dz, p.dx), turn: Math.atan2(-q.dz, q.dx), a: ia, b: ib }); done = true; break;
      }
    }
  }
  return { list, names };
}
