import { describe, expect, it } from 'vitest';
import { loadNet } from './city';
import { line, liveFor } from './live';

/** Критерий этапа 3: десять минут игры без зависших пробок. Проверяется на месте игрока и в каждом районе карты. */
export function calm(title: string, places: [name: string, at: (t: number) => { x: number; z: number }, people?: number][]): void {
  describe(title, () => {
    for (const [name, at, people = 60] of places) it(`${name}: 10 минут без пробок`, async () => {
      const r = liveFor(await loadNet(), 10, at, 11);
      if (process.env.VERBOSE) console.log(line(name, r));
      const why = line(name, r);
      expect(r.jammed, why).toBe(0);
      expect(r.longestWait, why).toBeLessThan(110);
      expect(r.cars, why).toBeGreaterThan(70);
      expect(r.kmh, why).toBeGreaterThan(13);
      expect(r.ranRed, why).toBeLessThanOrEqual(3);
      expect(r.recycled, why).toBeLessThan(25);
      expect(r.overlaps, why).toBeLessThan(20);
      expect(r.people, why).toBeGreaterThan(people);
      expect(r.runOver, why).toBeLessThanOrEqual(4);
    }, 90_000);
  });
}
export const stay = (x: number, z: number) => () => ({ x, z });
/** Игрок едет по ломаной с постоянной скоростью и поворачивает обратно. */
export function ride(points: [number, number][], speed: number): (t: number) => { x: number; z: number } {
  const len = points.slice(1).map((p, i) => Math.hypot(p[0] - points[i]![0], p[1] - points[i]![1])), total = len.reduce((a, b) => a + b, 0);
  return (t) => {
    let d = (t * speed) % (2 * total);
    if (d > total) d = 2 * total - d;
    for (let i = 0; i < len.length; i++) { if (d <= len[i]! || i === len.length - 1) { const k = Math.min(1, d / len[i]!), a = points[i]!, b = points[i + 1]!; return { x: a[0] + (b[0] - a[0]) * k, z: a[1] + (b[1] - a[1]) * k }; } d -= len[i]!; }
    return { x: points[0]![0], z: points[0]![1] };
  };
}
