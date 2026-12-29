import type { GraphEdge } from '../../src/world/format';
import type { loadTestCity } from './city';

/** Оси дорог ущелья как рёбра графа: подъём, серпантин вверх, западная дорога вниз. */
export const gorgeEdges = (city: Awaited<ReturnType<typeof loadTestCity>>): GraphEdge[] => {
  const g = city.gorge!;
  return g.ways.map((w, k) => {
    const line: number[] = [];
    for (let i = 0; i < w.n; i++) line.push(g.points[(w.from + i) * 3]!, g.points[(w.from + i) * 3 + 2]!);
    // Подъём начинается ещё в городе, за шестьдесят метров до края подробной карты.
    if (k === 0) { const dx = line[2]! - line[0]!, dz = line[3]! - line[1]!, l = Math.hypot(dx, dz); line.unshift(line[0]! - (dx / l) * 60, line[1]! - (dz / l) * 60); }
    return { a: k === 3 ? 2 : k ? 1 : 0, b: k === 3 ? 3 : k ? 2 : 1, line, width: w.width, oneway: 0, rank: 1, name: w.name };
  });
};
