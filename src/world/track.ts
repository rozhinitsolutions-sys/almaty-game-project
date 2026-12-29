import type { Gorge } from './gorge';

/** Кольцо серпантина: вверх по «Эдельвейсу» до плотины и вниз западной дорогой. */
export class Track {
  readonly x: Float32Array; readonly y: Float32Array; readonly z: Float32Array;
  /** Метров от начала кольца. */
  readonly d: Float32Array;
  readonly n: number;
  readonly total: number;
  constructor(g: Gorge) {
    const [, up, down] = g.ways, p = g.points, list: number[] = [];
    for (let i = 0; i < up!.n; i++) list.push(up!.from + i);
    for (let i = down!.n - 2; i > 0; i--) list.push(down!.from + i);
    const n = (this.n = list.length);
    this.x = Float32Array.from(list, (i) => p[i * 3]!); this.y = Float32Array.from(list, (i) => p[i * 3 + 1]!); this.z = Float32Array.from(list, (i) => p[i * 3 + 2]!);
    this.d = new Float32Array(n);
    for (let i = 1; i < n; i++) this.d[i] = this.d[i - 1]! + Math.hypot(this.x[i]! - this.x[i - 1]!, this.z[i]! - this.z[i - 1]!);
    this.total = this.d[n - 1]!;
  }
  /** Место на расстоянии s: точка и направление. */
  at(s: number, out: { x: number; y: number; z: number; yaw: number }): void {
    let a = 0, b = this.n - 1;
    while (b - a > 1) { const m = (a + b) >> 1; if (this.d[m]! <= s) a = m; else b = m; }
    const t = Math.min(1, Math.max(0, (s - this.d[a]!) / (this.d[b]! - this.d[a]! || 1)));
    out.x = this.x[a]! + (this.x[b]! - this.x[a]!) * t; out.y = this.y[a]! + (this.y[b]! - this.y[a]!) * t; out.z = this.z[a]! + (this.z[b]! - this.z[a]!) * t;
    out.yaw = Math.atan2(this.x[b]! - this.x[a]!, this.z[b]! - this.z[a]!);
  }
  /** Ход по кольцу: ближайшая точка не дальше 90 м впереди и 25 м позади прошлого места. Ответ: расстояние от начала; в off — от дороги. */
  off = 0;
  follow(x: number, z: number, was: number): number {
    let best = Infinity, s = was;
    for (let i = Math.max(1, this.find(was - 25)); i < this.n && this.d[i - 1]! < was + 90; i++) {
      const ax = this.x[i - 1]!, az = this.z[i - 1]!, ex = this.x[i]! - ax, ez = this.z[i]! - az, l = ex * ex + ez * ez || 1, t = Math.min(1, Math.max(0, ((x - ax) * ex + (z - az) * ez) / l)), d = Math.hypot(ax + ex * t - x, az + ez * t - z);
      if (d < best) { best = d; s = this.d[i - 1]! + Math.sqrt(l) * t; }
    }
    this.off = best;
    return s;
  }
  private find(s: number): number { let a = 0, b = this.n - 1; while (b - a > 1) { const m = (a + b) >> 1; if (this.d[m]! <= s) a = m; else b = m; } return a; }
}
