import { RAILS, WHEEL } from './parkPlan.ts';

type Ground = (x: number, z: number) => number;
export interface RidePose { x: number; y: number; z: number; yaw: number; pitch: number; roll: number }
export const emptyRide = (): RidePose => ({ x: 0, y: 0, z: 0, yaw: 0, pitch: 0, roll: 0 });
/** Рельсы не ниже этого над землёй и не ближе этого по высоте к другим рельсам, м. */
const CLEAR = 1.1, APART = 3.2, STEP = 1;

/** Горки на склоне: замкнутый путь с высотой в каждой точке. */
export class Track {
  /** Точки через STEP метров: x, y, z подряд. */
  readonly p: Float64Array;
  readonly n: number;
  readonly length: number;
  /** Где начинается и кончается подъёмник, м от станции. */
  readonly lift: readonly [number, number];
  /** Кривизна в плане со знаком и наибольшая безопасная скорость в каждой точке. */
  readonly bend: Float64Array;
  readonly limit: Float64Array;

  constructor(ground: Ground) {
    // Плавная кривая через точки карты.
    const m = RAILS.length / 2, raw: number[] = [], at = (i: number, a: number): number => RAILS[(((i % m) + m) % m) * 2 + a]!;
    const cat = (a: number, b: number, c: number, d: number, t: number): number => 0.5 * (2 * b + (c - a) * t + (2 * a - 5 * b + 4 * c - d) * t * t + (3 * b - a - 3 * c + d) * t * t * t);
    for (let i = 0; i < m; i++) {
      const l = Math.hypot(at(i + 1, 0) - at(i, 0), at(i + 1, 1) - at(i, 1)), k = Math.max(2, Math.ceil(l / 0.5));
      // На длинных прямых сплайн вылетал бы в сторону: там просто отрезок.
      for (let j = 0; j < k; j++) { const t = j / k; for (const a of [0, 1]) raw.push(l > 14 ? at(i, a) + (at(i + 1, a) - at(i, a)) * t : cat(at(i - 1, a), at(i, a), at(i + 1, a), at(i + 2, a), t)); }
    }
    const r = raw.length / 2;
    let total = 0;
    for (let i = 0; i < r; i++) { const j = (i + 1) % r; total += Math.hypot(raw[j * 2]! - raw[i * 2]!, raw[j * 2 + 1]! - raw[i * 2 + 1]!); }
    const n = Math.round(total / STEP), x = new Float64Array(n), z = new Float64Array(n);
    for (let i = 0, k = 0, s = 0; k < n; i++) {
      const a = i % r, b = (i + 1) % r, l = Math.hypot(raw[b * 2]! - raw[a * 2]!, raw[b * 2 + 1]! - raw[a * 2 + 1]!);
      for (; k < n && (k * total) / n < s + l; k++) { const t = l ? ((k * total) / n - s) / l : 0; x[k] = raw[a * 2]! + (raw[b * 2]! - raw[a * 2]!) * t; z[k] = raw[a * 2 + 1]! + (raw[b * 2 + 1]! - raw[a * 2 + 1]!) * t; }
      s += l;
    }
    const wrap = (i: number): number => ((i % n) + n) % n, smooth = (a: Float64Array, w: number): Float64Array => { const o = new Float64Array(n); for (let i = 0; i < n; i++) { let s = 0; for (let j = -w; j <= w; j++) s += a[wrap(i + j)]!; o[i] = s / (2 * w + 1); } return o; };
    const sx = smooth(x, 1), sz = smooth(z, 1), floor = new Float64Array(n);
    for (let i = 0; i < n; i++) floor[i] = ground(sx[i]!, sz[i]!) + CLEAR;
    // Где путь проходит над собой: кто раньше, тот выше.
    const pairs: number[] = [];
    for (let i = 0; i < n; i++) for (let j = i + 14; j < n; j++) if (n - (j - i) > 14 && Math.abs(sx[i]! - sx[j]!) < 2.6 && Math.hypot(sx[i]! - sx[j]!, sz[i]! - sz[j]!) < 2.6) pairs.push(i, j);
    let y = smooth(floor, 5);
    for (let k = 0; k < 40; k++) {
      for (let i = 0; i < n; i++) if (y[i]! < floor[i]!) y[i] = floor[i]!;
      for (let q = 0; q < pairs.length; q += 2) { const i = pairs[q]!, j = pairs[q + 1]!; if (y[i]! < y[j]! + APART) y[i] = y[j]! + APART; }
      if (k < 39) y = smooth(y, k < 30 ? 4 : 1);
    }
    let low = 0;
    for (let i = 0; i < n; i++) if (y[i]! < y[low]!) low = i;
    this.n = n; this.length = total; this.lift = [((low + 6) * total) / n, total - 34];
    this.p = new Float64Array(n * 3); this.bend = new Float64Array(n); this.limit = new Float64Array(n);
    for (let i = 0; i < n; i++) { this.p[i * 3] = sx[i]!; this.p[i * 3 + 1] = y[i]!; this.p[i * 3 + 2] = sz[i]!; }
    for (let i = 0; i < n; i++) {
      const a = wrap(i - 2), b = wrap(i + 2), h0 = Math.atan2(sx[i]! - sx[a]!, sz[i]! - sz[a]!), h1 = Math.atan2(sx[b]! - sx[i]!, sz[b]! - sz[i]!), d = h1 - h0;
      this.bend[i] = Math.atan2(Math.sin(d), Math.cos(d)) / 2;
    }
    this.bend.set(smooth(this.bend, 2));
    // На повороте не больше 1,2 g вбок, тормозить начинают заранее.
    for (let i = 0; i < n; i++) this.limit[i] = Math.min(17, Math.sqrt(11.8 / Math.max(0.02, Math.abs(this.bend[i]!))));
    for (let k = 0; k < 2 * n; k++) { const i = n - 1 - (k % n), j = wrap(i + 1); this.limit[i] = Math.min(this.limit[i]!, Math.sqrt(this.limit[j]! ** 2 + 2 * 3.6 * STEP)); }
  }
  /** Точка пути в s метрах от станции: место, курс, наклон (нос вверх плюс) и крен внутрь поворота. */
  at(s: number, o: RidePose): RidePose {
    const { n, p } = this, f = (((s / this.length) % 1) + 1) % 1 * n, i = f | 0, t = f - i, a = (i % n) * 3, b = ((i + 1) % n) * 3, c = ((i + 2) % n) * 3, z = ((i + n - 1) % n) * 3;
    o.x = p[a]! + (p[b]! - p[a]!) * t; o.y = p[a + 1]! + (p[b + 1]! - p[a + 1]!) * t; o.z = p[a + 2]! + (p[b + 2]! - p[a + 2]!) * t;
    // Направление меняется плавно от точки к точке.
    const dx = (p[b]! - p[z]!) * (1 - t) + (p[c]! - p[a]!) * t, dy = (p[b + 1]! - p[z + 1]!) * (1 - t) + (p[c + 1]! - p[a + 1]!) * t, dz = (p[b + 2]! - p[z + 2]!) * (1 - t) + (p[c + 2]! - p[a + 2]!) * t;
    o.yaw = Math.atan2(dx, dz); o.pitch = Math.atan2(dy, Math.hypot(dx, dz));
    o.roll = Math.max(-0.5, Math.min(0.5, (this.bend[i % n]! * (1 - t) + this.bend[(i + 1) % n]! * t) * 4.2));
    return o;
  }
  limitAt(s: number): number { return this.limit[Math.floor(((((s / this.length) % 1) + 1) % 1) * this.n) % this.n]!; }
}

/** Колесо обозрения: круг из кабинок вокруг оси. */
export const CABINS = 14;
export class BigWheel {
  /** Высота оси и пола посадки. */
  readonly hub: number; readonly floor: number;
  constructor(ground: Ground) {
    let top = -Infinity;
    for (let i = 0; i < 12; i++) top = Math.max(top, ground(WHEEL.x + Math.cos(i * 0.5236) * 5, WHEEL.z + Math.sin(i * 0.5236) * 5));
    this.floor = top + 0.25; this.hub = this.floor + WHEEL.r + 2.5;
  }
  /** Кабинка i при повороте круга turn: место подвеса сиденья. 0 — внизу. */
  cabin(i: number, turn: number, o: RidePose): RidePose {
    const a = turn + (i / CABINS) * Math.PI * 2, u = Math.sin(a) * WHEEL.r;
    o.x = WHEEL.x + u * Math.cos(WHEEL.yaw); o.z = WHEEL.z - u * Math.sin(WHEEL.yaw); o.y = this.hub - Math.cos(a) * WHEEL.r - 2.4; o.yaw = WHEEL.yaw; o.pitch = o.roll = 0;
    return o;
  }
}
