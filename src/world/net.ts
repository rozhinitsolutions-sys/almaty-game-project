/** Сеть движения: полосы, траектории на перекрёстках, светофоры, зебры и тротуары. Общая для сборщика и игры. */

/** Полоса улицы или траектория через перекрёсток. */
export interface NetPath {
  /** x, z подряд по ходу движения. */
  p: number[];
  /** Предельная скорость, м/с. */
  v: number;
  /** Пути, которые идут в ту же сторону внахлёст: съезды и слияния. Номер пути, участок на своём, участок на чужом. */
  by?: Overlap[];
}
export type Overlap = [path: number, a0: number, a1: number, b0: number, b1: number];
export interface NetLane extends NetPath {
  /** Перекрёсток в конце, −1 на краю карты. */
  j: number;
  /** Траектории, на которые можно уйти. */
  next: number[];
  /** Соседние полосы того же направления: левая и правая, −1 если нет. */
  l: number;
  r: number;
  rank: number;
  /** Свободное место до края проезжей части слева и справа от центра полосы, м. */
  roomL: number;
  roomR: number;
  oneway: 0 | 1;
}
export interface NetTurn extends NetPath {
  from: number;
  to: number;
  j: number;
  /** −1 направо, 0 прямо, 1 налево. */
  turn: number;
  /** Меньше — важнее. */
  prio: number;
  /** Фаза светофора, −1 без светофора. */
  phase: number;
  /** Пары с пересечением: номер траектории, участок на своей, участок на чужой; 1 — сливаются в одну сторону. */
  x: [number, number, number, number, number, 0 | 1][];
  /** Соседние траектории из той же полосы: номер и расстояние, до которого они идут вместе. */
  same: [number, number][];
}
export interface NetJunction {
  x: number;
  z: number;
  /** Длительность зелёного по фазам; пусто без светофора. */
  green: number[];
  /** Сдвиг цикла, с. */
  offset: number;
}
/** Светофор: столб справа у стоп-линии. arm — вылет консоли над дорогой, 0 без неё. */
export interface NetSignal { x: number; z: number; yaw: number; j: number; phase: number; arm: number }
export interface NetWalk {
  a: number;
  b: number;
  p: number[];
  /** Половина ширины, по которой расходятся люди. */
  w: number;
  /** 1 — переход через проезжую часть. */
  cross: 0 | 1;
  /** Участки на уровне дороги, от и до. */
  low: number[];
  /** Перекрёсток и фаза, в которую зелёный пешеходам; −1 без светофора. */
  j: number;
  phase: number;
  /** Что пересекает переход: номер пути (полосы, затем траектории), место на пути, место на переходе. */
  hit: [number, number, number][];
}
export interface NetData {
  lanes: NetLane[];
  turns: NetTurn[];
  junctions: NetJunction[];
  signals: NetSignal[];
  walkNodes: number[];
  walks: NetWalk[];
}

/** Сколько полос на проезжей части. По этому же числу рисуется разметка. */
export function laneCount(width: number, oneway: boolean): number {
  if (oneway) return width < 6.5 ? 1 : Math.round(width / 3.6);
  return Math.max(2, 2 * Math.round(width / 7));
}
/** Желтый и общий красный между фазами, с. */
export const YELLOW = 3;
export const ALL_RED = 2;

const STEP = 1.2;
/** Путь с точками через равные промежутки: положение по расстоянию находится без поиска. */
export class Path {
  readonly len: number;
  readonly v: number;
  private readonly n: number;
  private readonly k: number;
  /** x, z, tx, tz. */
  readonly pts: Float32Array;

  constructor(p: readonly number[], v: number) {
    let len = 0;
    for (let i = 2; i < p.length; i += 2) len += Math.hypot(p[i]! - p[i - 2]!, p[i + 1]! - p[i - 1]!);
    this.len = len;
    this.v = v;
    const n = Math.max(1, Math.round(len / STEP));
    this.n = n;
    this.k = n / len;
    const q = (this.pts = new Float32Array((n + 1) * 4));
    let i = 2, s = 0;
    for (let a = 0; a <= n; a++) {
      const d = (len * a) / n;
      let l = Math.hypot(p[i]! - p[i - 2]!, p[i + 1]! - p[i - 1]!);
      while (i < p.length - 2 && s + l < d) { s += l; i += 2; l = Math.hypot(p[i]! - p[i - 2]!, p[i + 1]! - p[i - 1]!); }
      const t = l ? Math.min(1, (d - s) / l) : 0;
      q[a * 4] = p[i - 2]! + (p[i]! - p[i - 2]!) * t;
      q[a * 4 + 1] = p[i - 1]! + (p[i + 1]! - p[i - 1]!) * t;
    }
    for (let a = 0; a <= n; a++) {
      const u = Math.max(0, a - 1) * 4, w = Math.min(n, a + 1) * 4;
      const x = q[w]! - q[u]!, z = q[w + 1]! - q[u + 1]!, l = Math.hypot(x, z) || 1;
      q[a * 4 + 2] = x / l; q[a * 4 + 3] = z / l;
    }
  }

  /** За концами путь продолжается по прямой. */
  at(s: number, out: { x: number; z: number; tx: number; tz: number }): void {
    const g = s * this.k, i = Math.min(this.n - 1, Math.max(0, Math.floor(g))), f = g - i, o = i * 4, q = this.pts;
    if (f < 0 || f > 1) {
      const e = f < 0 ? o : o + 4, d = f < 0 ? s : s - this.len;
      out.tx = q[e + 2]!; out.tz = q[e + 3]!;
      out.x = q[e]! + out.tx * d; out.z = q[e + 1]! + out.tz * d;
      return;
    }
    out.x = q[o]! + (q[o + 4]! - q[o]!) * f; out.z = q[o + 1]! + (q[o + 5]! - q[o + 1]!) * f;
    out.tx = q[o + 2]! + (q[o + 6]! - q[o + 2]!) * f; out.tz = q[o + 3]! + (q[o + 7]! - q[o + 3]!) * f;
    const l = 1 / (Math.hypot(out.tx, out.tz) || 1);
    out.tx *= l; out.tz *= l;
  }
}

export type Light = 'green' | 'yellow' | 'red';

/** Сеть движения в памяти. Номер пути: сначала полосы, затем траектории. */
export class Net {
  readonly data: NetData;
  readonly paths: Path[];
  readonly laneTotal: number;
  readonly walkPaths: Path[];
  /** Дорожки, сходящиеся в узле. */
  readonly walksAt: number[][];
  /** Переходы на пути: номер дорожки, место на пути, место на дорожке. */
  readonly crossings: [number, number, number][][];
  readonly overlaps: Overlap[][];

  constructor(data: NetData) {
    this.data = data;
    this.laneTotal = data.lanes.length;
    this.paths = [...data.lanes, ...data.turns].map((p) => new Path(p.p, p.v));
    this.walkPaths = data.walks.map((w) => new Path(w.p, 1.4));
    this.overlaps = [...data.lanes, ...data.turns].map((p) => p.by ?? []);
    this.walksAt = Array.from({ length: data.walkNodes.length / 2 }, () => []);
    this.crossings = this.paths.map(() => []);
    data.walks.forEach((w, i) => {
      this.walksAt[w.a]!.push(i);
      this.walksAt[w.b]!.push(i);
      for (const [path, s, d] of w.hit) this.crossings[path]!.push([i, s, d]);
    });
    for (const c of this.crossings) c.sort((a, b) => a[1] - b[1]);
  }

  /** Время до конца текущего сигнала пишется в left. */
  readonly left = { t: 0 };
  light(j: number, phase: number, time: number): Light {
    const { green, offset } = this.data.junctions[j]!;
    if (!green.length || phase < 0) { this.left.t = 1e9; return 'green'; }
    const gap = YELLOW + ALL_RED;
    const cycle = green[0]! + green[1]! + gap * 2;
    let t = (time + offset) % cycle;
    if (phase === 1) t = (t - green[0]! - gap + cycle) % cycle;
    const g = green[phase]!;
    if (t < g) { this.left.t = g - t; return 'green'; }
    if (t < g + YELLOW) { this.left.t = g + YELLOW - t; return 'yellow'; }
    this.left.t = cycle - t;
    return 'red';
  }
}
