import type { DeckMesh, DeckPart } from './decks.ts';

/** Надземный переход: пролёт и лестницы. Лежит в index.bin, считает tools/footbridges.ts. */
export interface FootData {
  /** x, z, y подряд по оси от нижней ступени до нижней ступени. */
  p: number[];
  /** Номера точек, между которыми лежит ровный пролёт. */
  span: [number, number];
  /** Опоры: x, z, низ, верх подряд. */
  piers: number[];
}
export const FOOT = { width: 2.8, slab: 0.45, rail: 1.1, tread: 0.32 } as const;

const empty = (): DeckMesh => ({ position: [], normal: [], index: [], info: [] });
type P3 = readonly [number, number, number];

/** Пролёт, лестницы и перила одним куском для рендера и физики. */
export function footPart(d: FootData): DeckPart {
  const { p } = d, n = p.length / 3, half = FOOT.width / 2, road = empty(), walls = empty(), ramp = empty(), steps = empty();
  let cx = 0, cz = 0;
  for (let i = 0; i < p.length; i += 3) { cx += p[i]! / n; cz += p[i + 1]! / n; }
  const quad = (m: DeckMesh, a: P3, b: P3, c: P3, e: P3, s = 0, t = 0): void => {
    const ux = b[0] - a[0], uy = b[1] - a[1], uz = b[2] - a[2], vx = c[0] - a[0], vy = c[1] - a[1], vz = c[2] - a[2];
    const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx, l = Math.hypot(nx, ny, nz) || 1, k = m.position.length / 3;
    for (const q of [a, b, c, e]) { m.position.push(q[0] - cx, q[1], q[2] - cz); m.normal.push(nx / l, ny / l, nz / l); }
    m.info.push(0, s, 0, t, 0, t, 0, s); m.index.push(k, k + 1, k + 2, k, k + 2, k + 3);
  };
  // В точках оси срез идёт по биссектрисе угла: пролёт и лестница сходятся без щели.
  const at: number[] = [0], side: [number, number][] = [];
  for (let i = 1; i < n; i++) at.push(at[i - 1]! + Math.hypot(p[i * 3]! - p[i * 3 - 3]!, p[i * 3 + 1]! - p[i * 3 - 2]!));
  const dir = (i: number): [number, number] => { const l = at[i + 1]! - at[i]! || 1; return [(p[i * 3 + 3]! - p[i * 3]!) / l, (p[i * 3 + 4]! - p[i * 3 + 1]!) / l]; };
  for (let i = 0; i < n; i++) {
    const a = dir(Math.max(0, i - 1)), b = dir(Math.min(n - 2, i)), x = a[1] + b[1], z = -a[0] - b[0], l = Math.hypot(x, z) || 1, k = 1 / Math.max(0.5, (x * b[1] - z * b[0]) / l);
    side.push([(x / l) * k, (z / l) * k]);
  }
  /** Точка на участке i: t вдоль, lat поперёк (плюс — влево), up над осью. */
  const pt = (i: number, t: number, lat: number, up: number): P3 => {
    const a = i * 3, s = side[i]!, e = side[i + 1]!;
    return [p[a]! + s[0] * lat + (p[a + 3]! + e[0] * lat - p[a]! - s[0] * lat) * t, p[a + 2]! + (p[a + 5]! - p[a + 2]!) * t + up, p[a + 1]! + s[1] * lat + (p[a + 4]! + e[1] * lat - p[a + 1]! - s[1] * lat) * t];
  };
  /** Брус вдоль участка: поперёк от l0 до l1, по высоте от y0 до y1. */
  const bar = (i: number, t0: number, t1: number, l0: number, l1: number, y0: number, y1: number, caps: boolean): void => {
    const s = at[i]! + (at[i + 1]! - at[i]!) * t0, t = at[i]! + (at[i + 1]! - at[i]!) * t1, q = (u: number, l: number, y: number): P3 => pt(i, u, l, y);
    quad(walls, q(t0, l0, y1), q(t1, l0, y1), q(t1, l1, y1), q(t0, l1, y1), s, t);
    quad(walls, q(t0, l1, y0), q(t1, l1, y0), q(t1, l0, y0), q(t0, l0, y0), s, t);
    quad(walls, q(t0, l1, y1), q(t1, l1, y1), q(t1, l1, y0), q(t0, l1, y0), s, t);
    quad(walls, q(t0, l0, y0), q(t1, l0, y0), q(t1, l0, y1), q(t0, l0, y1), s, t);
    if (!caps) return;
    quad(walls, q(t0, l0, y0), q(t0, l0, y1), q(t0, l1, y1), q(t0, l1, y0), s, s);
    quad(walls, q(t1, l1, y0), q(t1, l1, y1), q(t1, l0, y1), q(t1, l0, y0), t, t);
  };
  for (let i = 0; i < n - 1; i++) {
    const len = at[i + 1]! - at[i]!, rise = p[i * 3 + 5]! - p[i * 3 + 2]!, stair = Math.abs(rise) / len > 0.12;
    if (stair) {
      // Герой идёт по гладкому скату, ступени только видны.
      quad(ramp, pt(i, 0, -half, 0), pt(i, 1, -half, 0), pt(i, 1, half, 0), pt(i, 0, half, 0));
      const m = Math.max(1, Math.round(len / FOOT.tread)), h = Math.abs(rise) / m;
      for (let k = 0; k < m; k++) {
        const a = k / m, b = (k + 1) / m, y = p[i * 3 + 2]! + rise * ((k + 0.5) / m), lift = (q: P3, v: number): P3 => [q[0], v, q[2]], front = rise > 0 ? a : b, w = rise > 0 ? 1 : -1;
        quad(steps, lift(pt(i, a, -half, 0), y), lift(pt(i, b, -half, 0), y), lift(pt(i, b, half, 0), y), lift(pt(i, a, half, 0), y), at[i], at[i + 1]);
        quad(steps, lift(pt(i, front, -half * w, 0), y - h), lift(pt(i, front, -half * w, 0), y), lift(pt(i, front, half * w, 0), y), lift(pt(i, front, half * w, 0), y - h), at[i], at[i]);
      }
      bar(i, 0, 1, -half, half, -0.42, -0.2, true);
    } else {
      quad(road, pt(i, 0, -half, 0), pt(i, 1, -half, 0), pt(i, 1, half, 0), pt(i, 0, half, 0), at[i], at[i + 1]);
      bar(i, 0, 1, -half, half, -FOOT.slab, -0.01, true);
    }
    for (const s of [1, -1]) {
      const l0 = s > 0 ? half - 0.02 : -half - 0.1, l1 = l0 + 0.12;
      bar(i, 0, 1, l0, l1, stair ? -0.42 : -FOOT.slab, 0.14, true); // борт
      for (const y of [0.45, 0.75, FOOT.rail]) bar(i, 0, 1, l0 + 0.03, l1 - 0.03, y - 0.03, y + 0.03, false);
      const m = Math.max(1, Math.round(len / 1.9));
      for (let k = 0; k <= m; k++) { const t = Math.min(1 - 0.06 / len, Math.max(0, k / m - 0.03 / len)); bar(i, t, t + 0.06 / len, l0 + 0.03, l1 - 0.03, 0.1, FOOT.rail, false); }
    }
  }
  for (let i = 0; i < d.piers.length; i += 4) {
    const [x, z, y0, y1] = d.piers.slice(i, i + 4) as [number, number, number, number], R = 0.38;
    for (let j = 0; j < 8; j++) { const a = (j / 8) * Math.PI * 2, b = ((j + 1) / 8) * Math.PI * 2, A = [x + Math.cos(a) * R, z + Math.sin(a) * R] as const, B = [x + Math.cos(b) * R, z + Math.sin(b) * R] as const; quad(walls, [B[0], y0, B[1]], [A[0], y0, A[1]], [A[0], y1, A[1]], [B[0], y1, B[1]], b, a); }
  }
  let r = 0;
  for (let i = 0; i < walls.position.length; i += 3) r = Math.max(r, Math.hypot(walls.position[i]!, walls.position[i + 2]!));
  return { x: cx, z: cz, r: r + 1, road, walls, paint: empty(), lamps: empty(), ramp, steps };
}
