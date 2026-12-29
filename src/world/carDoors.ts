import type { CarShape } from './carShapes';

/** Точка края двери: высота и z на ней. */
type Edge = readonly (readonly [y: number, z: number])[];
/** Дверь на виде сбоку: передний и задний край снизу вверх, верх, петля. */
export interface CarDoor { front: Edge; rear: Edge; high: number; hinge: readonly [x: number, z: number] }
const RIM = 0.045;

/** Двери одной стороны, спереди назад. Края идут по щелям кузова, выше пояса — вокруг своего окна. */
export function doorsOf(c: CarShape): CarDoor[] {
  const out: CarDoor[] = [], last = c.doors.length - 2;
  for (let i = 0; i <= last; i++) {
    const [ta, ba, ya, la] = c.doors[i]!, [tb, bb, yb, lb] = c.doors[i + 1]!, w = c.windows[i]!, top = w.reduce((k, p, n) => (p[1] >= w[k]![1] ? n : k), 0), high = w[top]![1] + RIM * 0.8;
    const front: (readonly [number, number])[] = [[la, ba], [ya, ta]], rear: (readonly [number, number])[] = [[lb, bb], [yb, tb]];
    if (i === 0) for (let n = 0; n <= top; n++) if (w[n]![1] > front[front.length - 1]![0] + 0.02) front.push([w[n]![1], w[n]![0] + RIM]);
    if (i === last) for (let n = w.length - 1; n >= top; n--) if (w[n]![1] > rear[rear.length - 1]![0] + 0.02) rear.push([w[n]![1], w[n]![0] - RIM]);
    const z = ba, plan = c.plan; let x = plan[plan.length - 1]![1];
    for (let n = 1; n < plan.length; n++) if (plan[n]![0] <= z) { const [az, ax] = plan[n - 1]!, [bz, bx] = plan[n]!; x = ax + ((bx - ax) * (z - az)) / (bz - az || 1); break; }
    out.push({ front, rear, high, hinge: [x - 0.05, z] });
  }
  return out;
}
/** Какая дверь у этого места: сзади, если она есть. */
export const rowAt = (c: CarShape, z: number): number => { const n = c.doors.length - 1; for (let i = 0; i < n; i++) if (z <= c.doors[i]![1] && z >= c.doors[i + 1]![1]) return i; return n - 1; };
