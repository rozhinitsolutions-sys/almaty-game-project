import { FINISH as K, type Modeller, type Rgb } from './modeller';

type P2 = readonly [number, number];
const GOLD: Rgb = [0.95, 0.72, 0.3], WHITE: Rgb = [0.93, 0.93, 0.91];

/** Луковица: барабан, шар с заострённым верхом, крест. */
export function onion(m: Modeller, u: number, v: number, y: number, r: number, h: number, drum: number, seg = 24, wall: Rgb = [0.93, 0.8, 0.5], skin: Rgb = [0.16, 0.42, 0.5]): void {
  
  m.lathe(u, v, [[r * 0.8, y], [r * 0.8, y + drum]], wall, K.arches, seg, Math.max(6, Math.round(r * 2)));
  m.lathe(u, v, [[r * 0.8, y + drum - 0.5], [r * 0.93, y + drum - 0.2], [r * 0.93, y + drum + 0.1], [r * 0.82, y + drum + 0.2]], WHITE, K.plain, seg);
  const Y = y + drum, line: P2[] = [[0.82, 0], [0.97, 0.13], [1, 0.26], [0.95, 0.42], [0.8, 0.57], [0.56, 0.71], [0.31, 0.83], [0.14, 0.93], [0.06, 1]].map(([a, b]) => [a! * r, Y + b! * h] as const);
  m.lathe(u, v, line, skin, K.scales, seg, Math.max(8, Math.round(r * 3)));
  const c = Math.max(0.09, r * 0.028), t = Y + h, k = Math.max(1.4, r * 0.42);
  m.lathe(u, v, [[0.02, t - 0.2], [r * 0.09, t + r * 0.06], [0.02, t + r * 0.16]], GOLD, K.gold, 10);
  m.beam([u, t, v], [u, t + k, v], c * 1.6, GOLD, K.gold); m.beam([u - k * 0.3, t + k * 0.62, v], [u + k * 0.3, t + k * 0.62, v], c * 1.5, GOLD, K.gold); m.beam([u - k * 0.16, t + k * 0.8, v], [u + k * 0.16, t + k * 0.8, v], c * 1.3, GOLD, K.gold); m.beam([u - k * 0.18, t + k * 0.28, v], [u + k * 0.18, t + k * 0.4, v], c * 1.3, GOLD, K.gold);
}
