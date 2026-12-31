/** Форма деревьев: ствол, ветви и веточки с листвой. Чистая математика: одно и то же в игре и в тестах. */
import { TREE, TREE_COUNT } from './format.ts';

type V = [number, number, number];
/** Пород с разным рисунком веток: у каждой по две формы. */
export const TREE_VARIANTS = 2;

interface Species {
  height: number; start: number; radius: number;
  /** Ширина кроны по её высоте: доля высоты, доля радиуса. */
  profile: readonly (readonly [number, number])[];
  trunk: number;
  /** До какой доли высоты идёт ствол; ниже единицы он расходится на сучья. */
  lead: number;
  limbs: number; tips: number; cards: number; card: number;
  /** Рисунок веточки: 0 карагач, 1 дуб, 2 берёза и тополь, 3 хвоя. */
  cell: number;
  /** Насколько ветви тянутся вверх и насколько свисают концы. */
  rise: number; droop: number;
  /** Кора: 0 бурая, 1 берёзовая. */
  bark: number;
}
const SPECIES: Record<number, Species> = {
  [TREE.poplar]: { height: 23, start: 2.3, radius: 2.35, profile: [[0, 0.32], [0.1, 0.74], [0.32, 1], [0.6, 0.94], [0.82, 0.64], [1, 0.1]], trunk: 0.29, lead: 0.96, limbs: 0, tips: 118, cards: 3, card: 1.75, cell: 2, rise: 1.5, droop: 0, bark: 0 },
  [TREE.elm]: { height: 13, start: 3.1, radius: 4.6, profile: [[0, 0.42], [0.15, 0.8], [0.4, 1], [0.66, 0.94], [0.86, 0.64], [1, 0.14]], trunk: 0.27, lead: 0.3, limbs: 6, tips: 112, cards: 3, card: 1.55, cell: 0, rise: 0.55, droop: 0.16, bark: 0 },
  [TREE.oak]: { height: 13.5, start: 2.8, radius: 5.1, profile: [[0, 0.5], [0.18, 0.92], [0.42, 1], [0.7, 0.86], [0.9, 0.5], [1, 0.12]], trunk: 0.31, lead: 0.34, limbs: 7, tips: 124, cards: 3, card: 1.6, cell: 1, rise: 0.4, droop: 0.1, bark: 0 },
  [TREE.birch]: { height: 13, start: 2.5, radius: 2.7, profile: [[0, 0.36], [0.18, 0.86], [0.38, 1], [0.64, 0.76], [0.85, 0.42], [1, 0.06]], trunk: 0.15, lead: 0.95, limbs: 0, tips: 88, cards: 3, card: 1.3, cell: 2, rise: 0.7, droop: 0.95, bark: 1 },
  [TREE.spruce]: { height: 17, start: 0.45, radius: 2.55, profile: [[0, 0.86], [0.05, 1], [0.5, 0.6], [0.88, 0.17], [1, 0.02]], trunk: 0.2, lead: 0.985, limbs: 0, tips: 0, cards: 0, card: 0, cell: 3, rise: 0, droop: 0.3, bark: 0 },
  [TREE.apple]: { height: 5, start: 1.25, radius: 2.4, profile: [[0, 0.6], [0.28, 1], [0.6, 0.95], [0.85, 0.6], [1, 0.2]], trunk: 0.12, lead: 0.3, limbs: 5, tips: 46, cards: 3, card: 1.1, cell: 0, rise: 0.35, droop: 0.12, bark: 0 },
};
export const treeHeight = (kind: number): number => SPECIES[kind]!.height;

/** Готовая сетка. shade: затенение, сила ветра, случайность веточки, кора. normal.w: 1 у листвы. */
export interface TreeShape {
  position: Float32Array; normal: Int8Array; uv: Float32Array; shade: Uint8Array; index: Uint16Array;
  height: number; half: number;
}

const add = (a: V, b: V, k = 1): V => [a[0] + b[0] * k, a[1] + b[1] * k, a[2] + b[2] * k];
const sub = (a: V, b: V): V => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const len = (a: V): number => Math.hypot(a[0], a[1], a[2]);
const norm = (a: V): V => { const l = len(a) || 1; return [a[0] / l, a[1] / l, a[2] / l]; };
const cross = (a: V, b: V): V => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const dot = (a: V, b: V): number => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const lerp = (a: number, b: number, t: number): number => a + (b - a) * t;
const clamp = (v: number): number => Math.min(1, Math.max(0, v));
const ss = (a: number, b: number, v: number): number => { const t = clamp((v - a) / (b - a)); return t * t * (3 - 2 * t); };

class Builder {
  readonly p: number[] = [];
  readonly n: number[] = [];
  readonly uv: number[] = [];
  readonly s: number[] = [];
  readonly i: number[] = [];
  half = 0;
  top = 0;
  vertex(p: V, n: V, leaf: number, u: number, v: number, ao: number, wind: number, rnd: number, bark: number): number {
    this.p.push(...p);
    this.n.push(n[0], n[1], n[2], leaf);
    this.uv.push(u, v);
    this.s.push(ao, wind, rnd, bark);
    this.half = Math.max(this.half, Math.hypot(p[0], p[2]));
    this.top = Math.max(this.top, p[1]);
    return this.p.length / 3 - 1;
  }
  finish(): TreeShape {
    const q = (a: number[], k: number) => a.map((v) => Math.round(v * k));
    return { position: new Float32Array(this.p), normal: new Int8Array(q(this.n, 127)), uv: new Float32Array(this.uv), shade: new Uint8Array(q(this.s.map(clamp), 255)), index: new Uint16Array(this.i), height: this.top, half: this.half };
  }
}

interface Wood { pts: V[]; r: number[] }
/** Ветка: кольца вдоль кривой, сечение не перекручивается. */
function tube(b: Builder, w: Wood, sides: number, ao: (p: V) => number, bark: number, height: number, lobes?: (a: number, y: number) => number): void {
  const n = w.pts.length, round = Math.max(1, Math.round((w.r[0]! * Math.PI * 2) / 0.9));
  let side: V = [1, 0, 0], along = 0, prev = -1;
  for (let k = 0; k < n; k++) {
    const p = w.pts[k]!, d = norm(sub(w.pts[Math.min(n - 1, k + 1)]!, w.pts[Math.max(0, k - 1)]!));
    if (Math.abs(dot(side, d)) > 0.9) side = [0, 0, 1];
    side = norm(add(side, d, -dot(side, d)));
    const other = cross(d, side);
    if (k) along += len(sub(p, w.pts[k - 1]!));
    let first = -1;
    for (let j = 0; j <= sides; j++) {
      const a = (j / sides) * Math.PI * 2, o = add(add([0, 0, 0], side, Math.cos(a)), other, Math.sin(a)), v = b.vertex(add(p, o, w.r[k]! * (lobes ? lobes(a, p[1]) : 1)), o, 0, (j / sides) * round, along / 0.9, ao(p), (p[1] / height) ** 2 * 0.25, 0.5, bark);
      if (first < 0) first = v;
    }
    if (prev >= 0) for (let j = 0; j < sides; j++) b.i.push(prev + j, prev + j + 1, first + j, first + j, prev + j + 1, first + j + 1);
    prev = first;
  }
}
/** Дуга из a в b: сначала вдоль from, затем к цели. */
function arc(a: V, from: V, b: V, steps: number, sag: number): V[] {
  const l = len(sub(b, a)), c = add(a, from, l * 0.5), out: V[] = [];
  for (let i = 0; i <= steps; i++) { const t = i / steps, u = 1 - t; out.push([u * u * a[0] + 2 * u * t * c[0] + t * t * b[0], u * u * a[1] + 2 * u * t * c[1] + t * t * b[1] - sag * t * t * l, u * u * a[2] + 2 * u * t * c[2] + t * t * b[2]]); }
  return out;
}

/** detail 0 вблизи: все ветви и сложенные веточки; 1 подальше: вчетверо проще, силуэт тот же. */
export function buildTree(kind: number, variant: number, detail: 0 | 1): TreeShape {
  const S = SPECIES[kind]!, b = new Builder();
  let seed = (kind * 977 + variant * 7919 + 13) >>> 0;
  const rnd = () => { seed = (Math.imul(seed ^ (seed >>> 15), 2246822519) + 3266489917) >>> 0; return ((seed ^ (seed >>> 13)) >>> 0) / 4294967296; };
  const between = (x: number, y: number) => x + (y - x) * rnd();
  const H = S.height * (variant ? 0.93 : 1.04), R = S.radius * (variant ? 1.06 : 0.96), tall = H - S.start;
  const wave = [between(0, 6.3), between(0, 6.3), between(0, 6.3)] as const, lean = between(0, 6.3), bow = between(0.1, 0.3) * (kind === TREE.spruce ? 0.2 : 1);
  const profile = (t: number): number => { const q = S.profile; for (let i = 1; i < q.length; i++) if (t <= q[i]![0]) { const [a, x] = q[i - 1]!, [c, y] = q[i]!; return lerp(x, y, ss(a, c, t) * 0.5 + ((t - a) / (c - a)) * 0.5); } return q[q.length - 1]![1]; };
  // Крона не бывает ровной: крупные выступы и провалы.
  const reach = (t: number, a: number): number => R * profile(t) * (1 + 0.13 * Math.sin(a * 2 + wave[0] + t * 4) + 0.1 * Math.sin(a * 3 + wave[1] - t * 7) + 0.08 * Math.sin(a * 5 + wave[2] + t * 11));
  const middle = S.start + tall * 0.42;
  /** Насколько точка близко к краю кроны: внутри темно. */
  const ao = (p: V): number => { const t = clamp((p[1] - S.start) / tall), rel = Math.hypot(p[0], p[2]) / Math.max(0.3, R * profile(t)); return p[1] < S.start ? 0.8 : (0.38 + 0.62 * ss(0.15, 0.95, Math.max(rel, ss(0.8, 1, t)))) * (0.78 + 0.22 * t); };
  const outward = (p: V): V => norm([p[0] / (R * R), (p[1] - middle) / (tall * tall * 0.24), p[2] / (R * R)]);

  const cu = (S.cell % 2) / 2, cv = Math.floor(S.cell / 2) / 2, inset = 0.004;
  const uAt = (x: number) => cu + inset + x * (0.5 - inset * 2), vAt = (y: number) => cv + inset + y * (0.5 - inset * 2);
  /** Веточка с листвой: две половины под углом, чтобы не выглядеть листом бумаги. */
  const card = (base: V, dir: V, face: V, size: number, wide: number, fold: number, tone: number) => {
    const side = norm(cross(dir, face)), up = norm(cross(side, dir)), w = (size * wide) / 2, tip = add(base, dir, size);
    // Веточка не доска: к концу она провисает под своим весом.
    const middle = add(add(base, dir, size * 0.52), [0, 1, 0], size * 0.035);
    if (!detail) tip[1] -= size * (kind === TREE.spruce ? 0.05 : 0.13);
    const put = (p: V, x: number, y: number) => {
      const o = outward(p), own = dot(up, o) < 0 ? -1 : 1;
      return b.vertex(p, norm(add([o[0] * 0.8, o[1] * 0.8, o[2] * 0.8], up, own * (detail ? 0.16 : 0.36))), 1, uAt(x), vAt(y), ao(p), 0.35 + 0.65 * (1 - y), tone, S.bark);
    };
    const edge = (p: V, k: number): V => add(add(p, side, k * w * Math.cos(fold)), up, w * Math.sin(fold));
    if (fold > 0) {
      const rows = [[base, 1], [middle, 0.48], [tip, 0]] as const, v = rows.flatMap(([p, y]) => [put(edge(p, -1), 0, y), put(p, 0.5, y), put(edge(p, 1), 1, y)]);
      for (const r of [0, 3]) for (const q of [0, 1]) { const o = r + q; b.i.push(v[o]!, v[o + 1]!, v[o + 3]!, v[o + 3]!, v[o + 1]!, v[o + 4]!); }
    } else {
      const a = put(edge(base, -1), 0, 1), c = put(edge(base, 1), 1, 1), d = put(edge(tip, -1), 0, 0), f = put(edge(tip, 1), 1, 0);
      b.i.push(a, c, d, d, c, f);
    }
  };

  // Ствол: внизу расходится к корням, кверху тоньше.
  const stem: V[] = [], stemR: number[] = [], top = S.lead > 0.5 ? H * S.lead : S.start + tall * S.lead, steps = detail ? 5 : 13;
  const axis = (y: number): V => { const t = y / H; return [Math.cos(lean) * bow * Math.sin(t * 3) * (0.4 + t), y, Math.sin(lean) * bow * Math.sin(t * 3) * (0.4 + t)]; };
  for (let k = 0; k <= steps; k++) { const t = (k / steps) ** 1.25, y = -0.35 + (top + 0.35) * t; stem.push(axis(y)); stemR.push(S.trunk * (k === 0 ? 1.55 : 1) * lerp(1, S.lead > 0.5 ? 0.1 : 0.62, t ** 1.1)); }
  const woods: Wood[] = [{ pts: stem, r: stemR }];
  // Ствол не труба: он гранёный, а у земли расходится буграми корней.
  tube(b, woods[0]!, detail ? 5 : 14, ao, S.bark, H, detail ? undefined : (a, y) => 1 + 0.05 * Math.sin(a * 2 + wave[0] + y * 0.7) + 0.04 * Math.sin(a * 5 + wave[1] - y * 0.4) + Math.exp(-Math.max(0, y) * 4.5) * (0.16 + 0.2 * Math.sin(a * 4 + wave[2])));

  if (kind === TREE.spruce) {
    // Ель: мутовки лап до самой земли. Лапы повёрнуты на бок и свисают: сбоку дерево плотное.
    const rows = detail ? 19 : 31;
    for (let k = 0; k < rows; k++) {
      const t = (k + between(0.1, 0.5)) / rows, y = S.start + tall * t * 0.96, n = detail ? 6 : t > 0.8 ? 5 : 7, twist = between(0, 6.3);
      for (let j = 0; j < n; j++) {
        const a = (j / n) * Math.PI * 2 + twist + between(-0.3, 0.3), l = reach(t, a) * between(0.82, 1.16) + 0.42, tilt = lerp(-0.42, 0.55, t ** 1.3) + between(-0.12, 0.12), d = norm([Math.cos(a), tilt, Math.sin(a)] as V), base = axis(y + between(-0.12, 0.12));
        for (let q = 0; q < (detail ? 1 : 2); q++) {
          const roll = ((j + k) % 2 === q ? 1 : -1) * between(0.55, 1.15), face = norm([-Math.sin(a) * roll, 1, Math.cos(a) * roll] as V);
          card(base, q ? norm(add(d, [0, -0.1, 0])) : d, face, l * (q ? 0.9 : 1), detail ? 1.05 : 0.86, detail ? 0 : 0.25, rnd());
        }
      }
    }
    for (const f of [[1, 0, 0], [0, 0, 1]] as V[]) card(axis(H * 0.9), [0, 1, 0], f, H * 0.1, 0.55, 0, 0.5);
    return b.finish();
  }

  // Сучья: расходятся от развилки к своей части кроны.
  for (let k = 0; k < S.limbs; k++) {
    const mid = k === S.limbs - 1, a = (k / (S.limbs - 1)) * Math.PI * 2 + between(-0.3, 0.3), t = mid ? 0.86 : between(0.42, 0.72), rho = mid ? 0.15 * R : reach(t, a) * 0.66, end: V = [Math.cos(a) * rho, S.start + tall * t, Math.sin(a) * rho];
    const base = add(axis(top - (mid ? 0 : between(0, 0.18) * top)), [0, 0, 0]), pts = arc(base, norm([Math.cos(a) * 0.55, 1, Math.sin(a) * 0.55]), end, detail ? 3 : 6, 0), r0 = S.trunk * (mid ? 0.6 : between(0.42, 0.56));
    for (let i = 1; i < pts.length - 1; i++) pts[i] = add(pts[i]!, [between(-0.14, 0.14), between(-0.08, 0.08), between(-0.14, 0.14)]);
    const w: Wood = { pts, r: pts.map((_, i) => r0 * lerp(1, 0.22, i / (pts.length - 1))) };
    woods.push(w);
    tube(b, w, detail ? 3 : 6, ao, S.bark, H);
  }
  // Концы ветвей равномерно по поверхности кроны, часть внутри.
  const area: number[] = [0];
  for (let i = 0; i < 32; i++) area.push(area[i]! + profile((i + 0.5) / 32) + 0.12);
  const heightOf = (q: number): number => { const v = q * area[32]!; for (let i = 0; i < 32; i++) if (v <= area[i + 1]!) return (i + (v - area[i]!) / (area[i + 1]! - area[i]!)) / 32; return 1; };
  for (let k = 0; k < S.tips; k++) {
    const t = clamp(heightOf((k + between(0.1, 0.9)) / S.tips)), a = k * 2.39996 + between(-0.35, 0.35), inner = k % 4 === 3, far = reach(t, a), rho = Math.max(0.1, far * (inner ? between(0.3, 0.62) : between(0.7, 0.93))), tip: V = add(axis(S.start + tall * t * 0.985), [Math.cos(a) * rho, 0, Math.sin(a) * rho]);
    // Ближайшее место на сучьях, желательно ниже конца ветки.
    let best = 1e9, from: V = tip, dir: V = [0, 1, 0], r = 0.02;
    for (const w of woods) for (let i = 1; i < w.pts.length; i++) {
      const p = w.pts[i]!, d = sub(tip, p), h = Math.hypot(d[0], d[2]), want = h * S.rise, cost = h + Math.abs(d[1] - want) * 0.8 + (p[1] < S.start * 0.8 ? 3 : 0);
      if (cost < best) { best = cost; from = p; r = w.r[i]!; dir = norm(sub(w.pts[i]!, w.pts[i - 1]!)); }
    }
    const flat = norm([Math.cos(a), 0, Math.sin(a)]), line = arc(from, norm(add(dir, flat, 0.7)), tip, 3, S.droop * 0.12), end = norm(sub(line[3]!, line[2]!)), rands = [rnd(), rnd(), rnd(), rnd()] as const;
    if (!detail) tube(b, { pts: [line[0]!, line[2]!, line[3]!], r: [0.55, 0.3, 0.12].map((q) => Math.max(0.012, Math.min(r, S.trunk * 0.3) * q)) }, 3, ao, S.bark, H);
    const count = detail ? 1 + (k % 2) : S.cards;
    for (let j = 0; j < count; j++) {
      const back = j / count, base = add(line[3]!, end, -S.card * (0.2 + back * 0.75)), spread = 0.35 + back * 0.55, twist = (j / count) * Math.PI * 2 + rands[0] * 6.3, side = norm(cross(end, Math.abs(end[1]) > 0.9 ? [1, 0, 0] : [0, 1, 0])), other = cross(side, end);
      let d = norm(add(add(add(end, side, Math.cos(twist) * spread), other, Math.sin(twist) * spread), flat, 0.25));
      d = norm([d[0], d[1] + S.rise * 0.22 - S.droop * (0.5 + 0.5 * rands[1]), d[2]]);
      const o = outward(base), face = norm(add(o, [between(-0.7, 0.7), between(-0.2, 0.7), between(-0.7, 0.7)]));
      card(base, d, Math.abs(dot(face, d)) > 0.95 ? [face[2], face[0], face[1]] : face, S.card * between(0.82, 1.16) * (detail ? 1.42 : 1), 0.98, detail ? 0 : 0.38, rands[2] * 0.7 + rnd() * 0.3);
    }
  }
  return b.finish();
}

/** Белят ли стволы в этом квартале: клетка 180 м, две из трёх. */
export const whitewashed = (x: number, z: number): boolean => ((Math.imul(Math.floor(x / 180), 73856093) ^ Math.imul(Math.floor(z / 180), 19349663)) >>> 4) % 3 !== 0;

/** Все породы и формы: порода × TREE_VARIANTS + форма. */
export const buildTrees = (detail: 0 | 1): TreeShape[] => Array.from({ length: TREE_COUNT * TREE_VARIANTS }, (_, i) => buildTree(Math.floor(i / TREE_VARIANTS), i % TREE_VARIANTS, detail));

/** Что у дерева своё: поворот, оттенок, форма. Зависит только от места, поэтому одинаково на любом расстоянии. */
export function treeLook(x: number, z: number, out: { yaw: number; tint: number; variant: number }): void {
  let h = Math.imul(Math.round(x * 16) + 374761393, 668265263) ^ Math.imul(Math.round(z * 16) + 1274126177, 2246822519);
  h = Math.imul(h ^ (h >>> 13), 1274126177); h ^= h >>> 16;
  out.yaw = ((h & 1023) / 1024) * Math.PI * 2; out.tint = ((h >>> 10) & 255) / 255; out.variant = (h >>> 18) & 1;
}
