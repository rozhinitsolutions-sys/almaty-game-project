import earcut from 'earcut';

/** Чем покрыта поверхность узнаваемого здания. Рисует src/render/landmarks.ts. */
export const FINISH = { plain: 0, windows: 1, gold: 2, glass: 3, ice: 4, scales: 5, steel: 6, seats: 7, arches: 8, steps: 9, panels: 10, shop: 11, screen: 12, lawn: 13 } as const;
export type Rgb = readonly [number, number, number];
export interface Solid { box: boolean; x: number; y: number; z: number; hx: number; hy: number; hz: number; yaw: number; /** Наклон: дальний по ходу yaw край ниже, рад. */ pitch: number }
export interface Sign { text: string; x: number; y: number; z: number; w: number; h: number; yaw: number; ink: string; back: string }
type P2 = readonly [number, number];
type P3 = readonly [number, number, number];

/** Собирает здание из призм, тел вращения и балок. Оси свои: u вправо, v вперёд, поворот yaw вокруг середины. */
export class Modeller {
  readonly pos: number[] = []; readonly nor: number[] = []; readonly paint: number[] = []; readonly uv: number[] = []; readonly idx: number[] = [];
  /** Подсветка прожекторами ночью, 0…1: действует на всё, что строится после присвоения. */
  flood = 0;
  readonly solids: Solid[] = []; readonly signs: Sign[] = [];
  readonly x: number; readonly z: number; readonly yaw: number;
  private readonly s: number; private readonly c: number;
  constructor(x: number, z: number, yaw = 0) { this.x = x; this.z = z; this.yaw = yaw; this.s = Math.sin(yaw); this.c = Math.cos(yaw); }

  /** Точка в осях мира: v идёт по курсу yaw, u влево от него. */
  at(u: number, v: number): [number, number] { return [this.x + v * this.s + u * this.c, this.z + v * this.c - u * this.s]; }
  private vertex(u: number, y: number, v: number, n: P3, col: Rgb, kind: number, tu: number, tv: number): number {
    const [x, z] = this.at(u, v), l = Math.hypot(...n) || 1, k = 127 / l;
    this.pos.push(x - this.x, y, z - this.z); this.nor.push((n[2] * this.s + n[0] * this.c) * k, n[1] * k, (n[2] * this.c - n[0] * this.s) * k, this.flood * 127);
    this.paint.push(...col.map((q) => Math.round(q * 255)), kind); this.uv.push(tu, tv);
    return this.pos.length / 3 - 1;
  }
  /** Четыре точки против часовой стрелки, если смотреть снаружи. uv: ширина и высота в своих единицах. */
  quad(a: P3, b: P3, c: P3, d: P3, col: Rgb, kind: number = FINISH.plain, u0 = 0, v0 = 0, u1 = 1, v1 = 1): void {
    const e = [b[0] - a[0], b[1] - a[1], b[2] - a[2]], f = [d[0] - a[0], d[1] - a[1], d[2] - a[2]], g = [c[0] - a[0], c[1] - a[1], c[2] - a[2]];
    let n: P3 = [e[1]! * f[2]! - e[2]! * f[1]!, e[2]! * f[0]! - e[0]! * f[2]!, e[0]! * f[1]! - e[1]! * f[0]!];
    if (Math.hypot(...n) < 1e-6) n = [e[1]! * g[2]! - e[2]! * g[1]!, e[2]! * g[0]! - e[0]! * g[2]!, e[0]! * g[1]! - e[1]! * g[0]!];
    const o = this.vertex(a[0], a[1], a[2], n, col, kind, u0, v0);
    this.vertex(b[0], b[1], b[2], n, col, kind, u1, v0); this.vertex(c[0], c[1], c[2], n, col, kind, u1, v1); this.vertex(d[0], d[1], d[2], n, col, kind, u0, v1);
    this.idx.push(o, o + 1, o + 2, o, o + 2, o + 3);
  }
  /** Стены по контуру и крыша. bay, storey: размер клетки окна в метрах, для windows, glass и arches. */
  prism(ring: P2[], y0: number, y1: number, col: Rgb, kind: number = FINISH.plain, bay = 3, storey = 3.3, top: Rgb | null = [0.45, 0.45, 0.44], topKind: number = FINISH.plain): void {
    // В своих осях (u влево, v вперёд) обход против часовой стрелки сверху — это положительная площадь с обратным знаком.
    let area = 0;
    ring.forEach((p, i) => { const q = ring[(i + 1) % ring.length]!; area += p[0] * q[1] - q[0] * p[1]; });
    const r = area > 0 ? [...ring].reverse() : ring;
    r.forEach((p, i) => {
      const q = r[(i + 1) % r.length]!, w = Math.hypot(q[0] - p[0], q[1] - p[1]), n = kind === FINISH.plain ? w : Math.max(1, Math.round(w / bay)), m = kind === FINISH.plain ? y1 - y0 : Math.max(1, Math.round((y1 - y0) / storey));
      this.quad([p[0], y0, p[1]], [q[0], y0, q[1]], [q[0], y1, q[1]], [p[0], y1, p[1]], col, kind, 0, 0, n, m);
    });
    if (!top) return;
    const flat = r.flatMap((p) => [p[0], p[1]]), tri = earcut(flat), base = this.pos.length / 3;
    for (const p of r) this.vertex(p[0], y1, p[1], [0, 1, 0], top, topKind, p[0], p[1]);
    for (let i = 0; i < tri.length; i += 3) this.up(base + tri[i]!, base + tri[i + 1]!, base + tri[i + 2]!);
  }
  /** Треугольник лицом вверх, как бы его ни обошли. */
  private up(a: number, b: number, c: number): void {
    const p = this.pos, y = (p[b * 3 + 2]! - p[a * 3 + 2]!) * (p[c * 3]! - p[a * 3]!) - (p[b * 3]! - p[a * 3]!) * (p[c * 3 + 2]! - p[a * 3 + 2]!);
    if (y > 0) this.idx.push(a, b, c); else this.idx.push(a, c, b);
  }
  static rect(u: number, v: number, w: number, d: number): P2[] { return [[u - w / 2, v - d / 2], [u + w / 2, v - d / 2], [u + w / 2, v + d / 2], [u - w / 2, v + d / 2]]; }
  static circle(u: number, v: number, r: number, n = 24, from = 0): P2[] { return Array.from({ length: n }, (_, i) => [u + Math.cos(from + (i / n) * Math.PI * 2) * r, v + Math.sin(from + (i / n) * Math.PI * 2) * r] as const); }
  /** Коробка, сразу и для столкновений. */
  box(u: number, v: number, w: number, d: number, y0: number, y1: number, col: Rgb, kind: number = FINISH.plain, bay = 3, storey = 3.3, top: Rgb | null = [0.45, 0.45, 0.44], solid = true): void {
    this.prism(Modeller.rect(u, v, w, d), y0, y1, col, kind, bay, storey, top);
    if (solid) this.block(u, v, w, d, y0, y1);
  }
  block(u: number, v: number, w: number, d: number, y0: number, y1: number, turn = 0, pitch = 0): void { const [x, z] = this.at(u, v); this.solids.push({ box: true, x, y: (y0 + y1) / 2, z, hx: w / 2, hy: (y1 - y0) / 2, hz: d / 2, yaw: this.yaw + turn, pitch }); }
  pillar(u: number, v: number, r: number, y0: number, y1: number): void { const [x, z] = this.at(u, v); this.solids.push({ box: false, x, y: (y0 + y1) / 2, z, hx: r, hy: (y1 - y0) / 2, hz: r, yaw: 0, pitch: 0 }); }
  /** Двускатная крыша; конёк вдоль v, если along. */
  gable(u: number, v: number, w: number, d: number, y: number, rise: number, col: Rgb, wall: Rgb, along = true): void {
    const [a, b] = along ? [w / 2, d / 2] : [d / 2, w / 2], P = (p: number, h: number, q: number): P3 => (along ? [u + p, h, v + q] : [u - q, h, v + p]);
    this.quad(P(a, y, b), P(a, y, -b), P(0, y + rise, -b), P(0, y + rise, b), col, FINISH.steel); this.quad(P(-a, y, -b), P(-a, y, b), P(0, y + rise, b), P(0, y + rise, -b), col, FINISH.steel);
    this.quad(P(-a, y, b), P(a, y, b), P(0, y + rise, b), P(0, y + rise, b), wall); this.quad(P(a, y, -b), P(-a, y, -b), P(0, y + rise, -b), P(0, y + rise, -b), wall);
  }
  /** Тело вращения: пары радиус, высота снизу вверх. */
  lathe(u: number, v: number, line: P2[], col: Rgb | Rgb[], kind: number = FINISH.plain, seg = 24, repeat = 1): void {
    const base = this.pos.length / 3, w = seg + 1;
    let len = 0;
    line.forEach(([r, y], i) => {
      const a = line[Math.max(0, i - 1)]!, b = line[Math.min(line.length - 1, i + 1)]!, dr = b[0] - a[0], dy = b[1] - a[1];
      if (i) len += Math.hypot(r - line[i - 1]![0], y - line[i - 1]![1]);
      for (let k = 0; k <= seg; k++) { const t = (k / seg) * Math.PI * 2, x = Math.sin(t), z = Math.cos(t); this.vertex(u + x * r, y, v + z * r, [x * dy, -dr, z * dy], Array.isArray(col[0]) ? (col as Rgb[])[Math.min(i, col.length - 1)]! : (col as Rgb), kind, (k / seg) * repeat, len); }
    });
    for (let i = 1; i < line.length; i++) for (let k = 0; k < seg; k++) { const a = base + (i - 1) * w + k, b = a + 1, c = a + w; this.idx.push(a, b, c, b, c + 1, c); }
  }
  /** Квадратный брус между точками. */
  beam(a: P3, b: P3, t: number, col: Rgb, kind: number = FINISH.steel): void {
    const d = [b[0] - a[0], b[1] - a[1], b[2] - a[2]], l = Math.hypot(d[0]!, d[1]!, d[2]!) || 1, f = d.map((q) => q / l), h: P3 = Math.abs(f[1]!) > 0.9 ? [1, 0, 0] : [0, 1, 0];
    let r = [f[1]! * h[2] - f[2]! * h[1], f[2]! * h[0] - f[0]! * h[2], f[0]! * h[1] - f[1]! * h[0]];
    const m = Math.hypot(r[0]!, r[1]!, r[2]!) || 1;
    r = r.map((q) => (q / m) * (t / 2));
    const q = [r[1]! * f[2]! - r[2]! * f[1]!, r[2]! * f[0]! - r[0]! * f[2]!, r[0]! * f[1]! - r[1]! * f[0]!], P = (o: P3, i: number, j: number): P3 => [o[0] + r[0]! * i + q[0]! * j, o[1] + r[1]! * i + q[1]! * j, o[2] + r[2]! * i + q[2]! * j];
    for (const [i0, j0, i1, j1] of [[-1, -1, 1, -1], [1, -1, 1, 1], [1, 1, -1, 1], [-1, 1, -1, -1]] as const) this.quad(P(a, i1, j1), P(a, i0, j0), P(b, i0, j0), P(b, i1, j1), col, kind);
  }
  sign(text: string, u: number, y: number, v: number, w: number, h: number, turn: number, ink = '#ffffff', back = ''): void { const [x, z] = this.at(u, v); this.signs.push({ text, x, y, z, w, h, yaw: this.yaw + turn, ink, back }); }
}
