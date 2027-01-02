import type { CarShape } from './carShapes';
import { lineDistance, polygonDistance, rasterize, roundCorners, type P2 } from './sdf.ts';

/**
 * Развёртка кузова в метрах: сбоку, сверху (половина), спереди и сзади (половины). Каналы хранят расстояния:
 * r стекло (внутри меньше половины), g щели между панелями, b фары и фонари, a чёрный пластик.
 */
export const MAP = { span: 5.8, side: 2.35, top: 1.15, rear: 1.3, reach: 0.064, size: 1024, pad: 0.034 } as const;

/** Стёкла: боковые в плоскости z, y; лобовое и заднее в плоскости x, y. Сборщик углубляет по ним кузов, а игра вырезает проёмы. */
export function glassOf(c: CarShape) {
  const side = c.windows.map((w) => roundCorners(w, 2, true, 0.12));
  const widthAt = (y: number) => { const f = c.front; for (let i = 1; i < f.length; i++) if (f[i]![1] >= y) { const [ax, ay] = f[i - 1]!, [bx, by] = f[i]!; return ax + ((bx - ax) * (y - ay)) / (by - ay || 1); } return f[f.length - 1]![0]; };
  const end = ([a, b]: readonly [P2, P2]) => {
    // Стекло наклонено: по высоте растягиваем до настоящей длины, чтобы уплотнитель был одной ширины.
    const k = Math.hypot(b[0] - a[0], b[1] - a[1]) / (b[1] - a[1]), x0 = widthAt(a[1]) - 0.085, x1 = widthAt(b[1]) - 0.085;
    const p = roundCorners([[x0, a[1] * k], [x1, b[1] * k], [-x1, b[1] * k], [-x0, a[1] * k]], 3, true, c.id === 'classic' ? 0.09 : 0.07);
    return (x: number, y: number) => polygonDistance(p, x, y * k);
  };
  const windshield = end(c.windshield), rear = end(c.rear);
  return { side: (z: number, y: number) => { let d = 9; for (const w of side) d = Math.min(d, polygonDistance(w, z, y)); return d; }, windshield, rear, widthAt };
}

/** Чёрные ниши по краям переднего бампера и диффузор под задним: правая половина, x, y. */
export function nichesOf(c: CarShape): { vent: P2[] | null; diffuser: P2[] | null } {
  if (c.id === 'classic') return { vent: null, diffuser: null };
  const ix = c.intake.length ? Math.max(...c.intake.map((p) => p[0])) : 0.5, ys = c.intake.map((p) => p[1]), x0 = ix + 0.09, x1 = Math.min(x0 + 0.15, Math.max(...c.plan.map((p) => p[1])) - 0.12), lo = Math.min(...ys), hi = Math.max(...ys), y0 = lo + (hi - lo) * 0.25, y1 = lo + (hi - lo) * 0.66;
  return { vent: x1 - x0 > 0.07 ? [[x0, y1], [x0 - 0.02, y0], [x1, y0 + 0.02], [x1 + 0.02, y1 - 0.03]] : null, diffuser: [[-0.62, c.sill + 0.1], [0.62, c.sill + 0.1], [0.7, c.sill - 0.1], [-0.7, c.sill - 0.1]] };
}

const mirror = (p: readonly P2[]): P2[] => p.map(([a, b]) => [-a, b]);
const planAt = (c: CarShape, z: number): number => { const p = c.plan; for (let i = 1; i < p.length; i++) if (p[i]![0] <= z) { const [az, ax] = p[i - 1]!, [bz, bx] = p[i]!; return ax + ((bx - ax) * (z - az)) / (bz - az || 1); } return p[p.length - 1]![1]; };

export function carMap(c: CarShape): Uint8Array<ArrayBuffer> {
  const N = MAP.size, h = MAP.span / N, out = new Uint8Array(N * N * 4).fill(255), R = MAP.reach, P = MAP.pad, g = glassOf(c), classic = c.id === 'classic';
  const signed = (ch: number, u0: number, v0: number) => (i: number, j: number, d: number) => { const u = u0 + i, v = v0 + j; if (u < N && v < N) out[(v * N + u) * 4 + ch] = Math.max(0, Math.min(255, 127.5 + (d / R) * 127.5)); };
  const plain = (ch: number, u0: number, v0: number) => (i: number, j: number, d: number) => { const u = u0 + i, v = v0 + j; if (u < N && v < N) out[(v * N + u) * 4 + ch] = Math.min(255, (d / R) * 255); };
  const px = (m: number) => Math.round(m / h), many = (list: readonly ((x: number, y: number) => number)[]) => (x: number, y: number) => { let d = 9; for (const f of list) d = Math.min(d, f(x, y)); return d; };
  const area = (p: readonly P2[], rounds = 2) => { const q = roundCorners(p, rounds, true, 0.16); return (x: number, y: number) => polygonDistance(q, x, y); };
  const line = (p: readonly P2[], rounds = 2) => { const q = roundCorners(p, rounds, false, 0.2); return (x: number, y: number) => lineDistance(q, x, y); };
  const box = (x: number, y: number, w: number, t: number): P2[] => [[x - w / 2, y - t / 2], [x + w / 2, y - t / 2], [x + w / 2, y + t / 2], [x - w / 2, y + t / 2]];
  const [w0, w1] = c.windshield, [r0, r1] = c.rear, belt = w0[1], nose = Math.max(...c.side.map((p) => p[0])), tail = Math.min(...c.side.map((p) => p[0])), sedan = r0[0] - tail > 0.4;

  // Сбоку.
  const nx = N, ny = px(MAP.side), z0 = -MAP.span / 2, ys = (p: readonly P2[]) => p.map((q) => q[1]);
  rasterize(g.side, z0, 0, nx, ny, h, R, signed(0, 0, 0));
  const last = c.doors[c.doors.length - 1]!, first = c.doors[0]!, gaps = c.doors.map(([a, b, y1, y0]) => line([[a, y1], [b, y0]], 0));
  gaps.push(line([[first[1], first[3]], [last[1], last[3]]], 0), line([...box(c.axles[1] - 0.1, (c.handles[1] ?? c.handles[0]!)[1] + 0.02, 0.17, 0.15), box(c.axles[1] - 0.1, (c.handles[1] ?? c.handles[0]!)[1] + 0.02, 0.17, 0.15)[0]!]));
  // Крыло и дверь багажника; граница бампера.
  if (!classic) gaps.push(line([[c.axles[0] + c.arch + 0.02, c.wheel + 0.18], [nose - 0.32, Math.min(...ys(c.head)) - 0.03], [nose, Math.min(...ys(c.head)) - 0.05]]), line([[c.axles[1] - c.arch - 0.02, c.wheel + 0.16], [tail + 0.3, Math.min(...ys(c.tail)) - 0.03], [tail, Math.min(...ys(c.tail)) - 0.04]]));
  gaps.push(line([[w0[0] - 0.02, belt - 0.035], [c.axles[0] + 0.1, belt - 0.115], [nose - 0.3, belt - (classic ? 0.1 : 0.24)]]));
  rasterize(many(gaps), z0, 0, nx, ny, h, R, plain(1, 0, 0));
  const lampSide: ((x: number, y: number) => number)[] = [];
  if (c.head.length) { const y = ys(c.head), a = Math.min(...y), b = Math.max(...y); lampSide.push(area([[3, a + 0.02], [3, b], [c.headSide, b + 0.02], [c.headSide + 0.14, a + 0.05]])); }
  if (c.tailSide > -5) { const y = ys(c.tail), a = Math.min(...y), b = Math.max(...y); lampSide.push(area([[-3, a], [-3, b], [c.tailSide, b + 0.01], [c.tailSide - 0.12, a + 0.03]])); }
  if (lampSide.length) rasterize(many(lampSide), z0, 0, nx, ny, h, R, signed(2, 0, 0));
  const tough = c.sill > 0.38, dark: ((x: number, y: number) => number)[] = [(_, y) => y - c.sill];
  if (tough) for (const z of c.axles) dark.push((x, y) => Math.hypot(x - z, y - c.wheel - 0.015) - c.arch - 0.055);
  // Чёрные стойки между боковыми стёклами.
  if (!classic) for (let i = 1; i < c.windows.length; i++) { const a = c.windows[i - 1]!, b = c.windows[i]!, za = Math.min(...a.map((p) => p[0])), zb = Math.max(...b.map((p) => p[0])), top = Math.min(Math.max(...ys(a)), Math.max(...ys(b))), low = Math.max(Math.min(...ys(a)), Math.min(...ys(b))); dark.push(area(box((za + zb) / 2, (top + low) / 2 + 0.004, za - zb + 0.02, top - low - 0.01), 0)); }
  rasterize(many(dark), z0, 0, nx, ny, h, R, signed(3, 0, 0));

  // Сверху: капот, крышка багажника, решётка у лобового стекла.
  const v1 = px(MAP.side), nt = px(MAP.top) - 2, topGaps: ((x: number, y: number) => number)[] = [];
  const hood: P2[] = [[w0[0] + 0.02, 0], [w0[0] + 0.02, g.widthAt(belt) - 0.18]];
  for (let k = 0; k <= 4; k++) { const z = w0[0] + 0.12 + ((nose - 0.2 - w0[0] - 0.12) * k) / 4; hood.push([z, planAt(c, z) - 0.1 - 0.03 * k]); }
  hood.push([nose - 0.1, planAt(c, nose - 0.2) - 0.3], [nose - 0.07, 0]);
  topGaps.push(line(hood));
  if (sedan) { const w = g.widthAt(r0[1]) - 0.13; topGaps.push(line([[r0[0] - 0.05, 0], [r0[0] - 0.05, w], [tail + 0.16, w - 0.02], [tail + 0.02, w - 0.04]])); }
  // Водосток по краю крыши.
  const roof = (z: number) => g.widthAt(Math.max(w1[1], r1[1]) - 0.02) - 0.02 - Math.abs(z - (w1[0] + r1[0]) / 2) * 0.02;
  topGaps.push(line([[w1[0] - 0.02, roof(w1[0])], [(w1[0] + r1[0]) / 2, roof((w1[0] + r1[0]) / 2)], [r1[0] + 0.02, roof(r1[0])]]));
  rasterize(many(topGaps), z0, -P, nx, nt, h, R, plain(1, 0, v1));
  const cowl = g.widthAt(belt) - 0.12;
  rasterize(area([[w0[0] + 0.065, cowl], [w0[0] - 0.02, cowl + 0.03], [w0[0] - 0.02, -1], [w0[0] + 0.065, -1]]), z0, -P, nx, nt, h, R, signed(3, 0, v1));

  // Спереди и сзади: половина, вторая такая же.
  const v2 = px(MAP.side + MAP.top), ne = N - v2, wide = px(1.25), u2 = px(MAP.rear);
  rasterize(g.windshield, -P, 0, wide, ne, h, R * 1.8, signed(0, 0, v2));
  rasterize(g.rear, -P, 0, wide, ne, h, R * 1.8, signed(0, u2, v2));
  const frontGaps = [line([[0, c.grille[0]![1] + 0.025], [0.5, c.grille[0]![1] + 0.025], [g.widthAt(belt - 0.15) - 0.1, belt - 0.13]])], rearGaps: ((x: number, y: number) => number)[] = [];
  if (!classic && c.head.length) { const y = Math.min(...ys(c.head)); frontGaps.push(line([[0.5, y - 0.03], [1.1, y - 0.045]], 0)); }
  const tailLow = Math.min(...ys(c.tail)), trunk = c.sill + 0.17, tw = (Math.min(...c.tail.map((p) => p[0])) < 0.2 ? 0.52 : Math.min(...c.tail.map((p) => p[0]))) + (classic ? -0.03 : sedan ? 0.1 : -0.02);
  rearGaps.push(line(sedan ? [[tw, r0[1] - 0.1], [tw, tailLow - 0.03], [tw - 0.12, trunk + 0.03], [0, trunk]] : [[g.widthAt(r1[1]) - 0.06, r1[1] + 0.03], [g.widthAt(r0[1]) - 0.05, r0[1]], [tw + 0.1, tailLow - 0.02], [tw, trunk + 0.03], [0, trunk]]));
  if (!classic) rearGaps.push(line([[tw + 0.02, tailLow - 0.045], [1.1, tailLow - 0.04]], 0));
  rasterize(many(frontGaps), -P, 0, wide, ne, h, R, plain(1, 0, v2));
  rasterize(many(rearGaps), -P, 0, wide, ne, h, R, plain(1, u2, v2));
  if (c.head.length) rasterize(many([area(c.head), area(mirror(c.head))]), -P, 0, wide, ne, h, R, signed(2, 0, v2));
  rasterize(many([area(c.tail), area(mirror(c.tail))]), -P, 0, wide, ne, h, R, signed(2, u2, v2));
  const low = [area(c.grille, 1), (_: number, y: number) => y - c.sill];
  const { vent, diffuser } = nichesOf(c);
  if (c.intake.length) low.push(area(c.intake));
  if (vent) { const f = area(vent, 1); low.push((x, y) => f(x, y) - 0.012); }
  rasterize(many(low), -P, 0, wide, ne, h, R, signed(3, 0, v2));
  rasterize(many([(_, y) => y - c.sill - 0.03, ...(classic ? [] : [area(box(0, c.plateY[1] + 0.085, 0.66, 0.03), 0), area(diffuser!, 1)])]), -P, 0, wide, ne, h, R, signed(3, u2, v2));
  return out;
}
