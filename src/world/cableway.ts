/** Канатка: станции, опоры, канаты. */
export interface CableSpec {
  name: string; /** Как станции подписаны. */ title: string; tint: readonly [readonly [number, number, number], readonly [number, number, number]]; back: readonly [string, string];
  low: { x: number; z: number }; high: { x: number; z: number };
  /** Опоры: место и высота над землёй. Без высоты она подбирается так, чтобы кабинка не задевала склон и лес. */
  pylons: readonly (readonly [number, number, number?])[];
  /** Полуширина между канатами, м. На сколько кабинка ниже каната. */
  half: number; hang: number;
  /** Пол станций над землёй: снизу и сверху. */
  floor: readonly [number, number];
}
const BLUE = [0.13, 0.36, 0.56] as const, RED = [0.62, 0.2, 0.15] as const, COMMON = { half: 2.7, hang: 3.5, floor: [1.2, 1.4], tint: [BLUE, RED], back: ['#1d5486', '#8f2b20'] } as const;
/** Канатка на Кок-Тобе: две станции, шесть опор, кабинки по кругу. Высоты считаются от земли. */
export const CABLE = {
  ...COMMON, name: 'Кок-Тобе', title: 'КӨК-ТӨБЕ', low: { x: 1301, z: 2184 }, high: { x: 2653, z: 3093 },
  pylons: [[1331, 2205, 14.5], [1460, 2290, 24], [1585, 2375, 28], [1784, 2508, 33], [2196, 2786, 34], [2509, 2996, 25]],
} as const satisfies CableSpec;
/** Медеу — Шымбулак и выше, до 2850 м. Места опор из OpenStreetMap, высоты подобраны по рельефу. */
export const GONDOLA: CableSpec = {
  ...COMMON, name: 'Шымбулак', title: 'ШЫМБУЛАК', low: { x: 8944, z: 11232 }, high: { x: 11174, z: 14862 },
  pylons: [[9030, 11372], [9182, 11616], [9316, 11835], [9359, 11906], [9475, 12097], [9636, 12364], [9973, 12895], [10033, 12999], [10213, 13294], [10282, 13406], [10420, 13629], [10482, 13729], [10656, 14016], [10787, 14229], [10906, 14425], [11087, 14719], [11132, 14794]],
};
export const SUMMIT: CableSpec = {
  ...COMMON, name: '2850 метров', title: '2850 МЕТРОВ', low: { x: 11224, z: 14911 }, high: { x: 12751, z: 15868 },
  pylons: [[11289, 14955], [11446, 15053], [11603, 15152], [11813, 15281], [11936, 15359], [12083, 15451], [12247, 15553], [12397, 15644], [12538, 15732], [12688, 15828]],
};
export interface CabinPose { x: number; y: number; z: number; yaw: number; tilt: number; /** 0 вниз идёт, 1 вверх. */ up: boolean }

export class Cableway {
  readonly spec: CableSpec;
  /** Опоры с подобранной высотой. */
  readonly pylons: readonly (readonly [number, number, number])[];
  readonly length: number;
  /** Весь круг: вверх, разворот, вниз, разворот. */
  readonly loop: number;
  readonly dx: number; readonly dz: number; readonly yaw: number;
  /** Опоры каната: расстояние от нижней станции и высота каната. */
  posts: readonly (readonly [number, number])[];
  /** Высота пола обеих станций. */
  readonly decks: readonly [number, number];
  private readonly turn: number;
  constructor(ground: (x: number, z: number) => number, spec: CableSpec = CABLE) {
    this.spec = spec; this.turn = Math.PI * spec.half;
    const { low, high, half, hang, floor } = spec, l = (this.length = Math.hypot(high.x - low.x, high.z - low.z));
    this.dx = (high.x - low.x) / l; this.dz = (high.z - low.z) / l; this.yaw = Math.atan2(this.dx, this.dz);
    this.loop = 2 * l + 2 * Math.PI * half;
    this.decks = [ground(low.x, low.z) + floor[0], ground(high.x, high.z) + floor[1]];
    // Кабинка у станции висит над полом на ладонь.
    // Точки на карте отстоят от прямой до метра: опора встаёт точно под канат.
    const towers = spec.pylons.map(([x, z, h]) => { if (h !== undefined) return [x, z] as const; const s = (x - low.x) * this.dx + (z - low.z) * this.dz; return [low.x + this.dx * s, low.z + this.dz * s] as const; });
    const place = (h: readonly number[]): (readonly [number, number])[] => [[0, this.decks[0] + hang + 0.15], [14, this.decks[0] + hang + 0.15], ...towers.map(([x, z], i) => [(x - low.x) * this.dx + (z - low.z) * this.dz, ground(x, z) + h[i]!] as const), [l - 14, this.decks[1] + hang + 0.15], [l, this.decks[1] + hang + 0.15]];
    const tall = spec.pylons.map((p) => p[2] ?? 13);
    this.posts = place(tall);
    // Опоры растут, пока под кабинкой не останется запаса над елями.
    if (spec.pylons.some((p) => p[2] === undefined)) for (let r = 0; r < 60; r++) {
      let short = 0;
      for (let i = 1; i < this.posts.length; i++) {
        const a = this.posts[i - 1]![0], b = this.posts[i]![0];
        let lack = 0;
        for (let s = Math.max(40, a); s <= Math.min(l - 40, b); s += 8) lack = Math.max(lack, ground(low.x + this.dx * s, low.z + this.dz * s) + hang + 2.4 + Math.min(8, Math.min(s, l - s) * 0.06) - this.rope(s));
        if (lack < 0.1) continue;
        for (const k of [i - 3, i - 2]) if (k >= 0 && k < tall.length) tall[k] = tall[k]! + lack * 0.6;
        short = Math.max(short, lack);
      }
      this.posts = place(tall);
      if (short < 0.1) break;
    }
    this.pylons = towers.map(([x, z], i) => [x, z, tall[i]!] as const);
  }
  /** Высота каната на расстоянии s от нижней станции: между опорами он провисает. */
  rope(s: number): number {
    const p = this.posts;
    let i = 1;
    while (i < p.length - 1 && p[i]![0] < s) i++;
    const [a, ya] = p[i - 1]!, [b, yb] = p[i]!, l = b - a, t = Math.min(1, Math.max(0, (s - a) / l));
    return ya + (yb - ya) * t - 4 * 0.000055 * l * l * t * (1 - t);
  }
  /** Место кабинки на круге: 0 — нижняя станция, правый канат идёт вверх. */
  cabin(at: number, out: CabinPose): void {
    const { low, half, hang } = this.spec, { length: l, turn, dx, dz } = this;
    let q = ((at % this.loop) + this.loop) % this.loop, s: number, side: number, yaw = this.yaw;
    if (q < l) { s = q; side = half; out.up = true; } else if ((q -= l) < turn) { const a = q / half; s = l + Math.sin(a) * half; side = Math.cos(a) * half; yaw += a; out.up = false; } else if ((q -= turn) < l) { s = l - q; side = -half; yaw += Math.PI; out.up = false; } else { const a = (q - l) / half; s = -Math.sin(a) * half; side = -Math.cos(a) * half; yaw += Math.PI + a; out.up = true; }
    const on = Math.min(l, Math.max(0, s));
    // Вправо по ходу вверх: (−dz, dx).
    out.x = low.x + dx * s - dz * side; out.z = low.z + dz * s + dx * side; out.y = this.rope(on) - hang; out.yaw = yaw;
    out.tilt = 0;
  }
}
