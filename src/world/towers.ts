import { FINISH as K, Modeller, type Rgb } from './modeller';
import { ledge, ribs } from './squares';
import { ATRIUM, ESENTAI, FARABI_EAST, NURLY, OFFICES, PLAZA, SAMAL, TENIZ } from './towerPlans';

/**
 * Башни и торговые центры у проспектов Аль-Фараби и Достык. Контуры, этажи и высоты из OpenStreetMap,
 * отделка по описаниям: стекло, светлый камень, скошенные верхушки, повторяющие горы. С фотографиями не сверялась.
 */
type P2 = readonly [number, number];
type Ring = readonly P2[];
type Ground = (x: number, z: number) => number;
export const WHITE: Rgb = [0.86, 0.87, 0.87], STONE: Rgb = [0.74, 0.7, 0.63], STEEL: Rgb = [0.6, 0.63, 0.66], ROOF: Rgb = [0.5, 0.51, 0.52];
const BLUE: Rgb = [0.3, 0.42, 0.54], TEAL: Rgb = [0.34, 0.46, 0.5], SILVER: Rgb = [0.55, 0.6, 0.64];

export const middle = (r: Ring): P2 => { let u = 0, v = 0; for (const p of r) { u += p[0] / r.length; v += p[1] / r.length; } return [u, v]; };

/** Тела: прямоугольник одним блоком, сложный контур полосами по 5 м. */
export function fill(m: Modeller, r: Ring, y0: number, y1: number): void {
  if (r.length === 4 && Math.abs(Math.hypot(r[2]![0] - r[0]![0], r[2]![1] - r[0]![1]) - Math.hypot(r[3]![0] - r[1]![0], r[3]![1] - r[1]![1])) < 0.6) {
    const [a, b, c] = r as readonly [P2, P2, P2, P2], w = Math.hypot(b[0] - a[0], b[1] - a[1]), d = Math.hypot(c[0] - b[0], c[1] - b[1]), [u, v] = middle(r);
    m.block(u, v, d, w, y0, y1, Math.atan2(b[0] - a[0], b[1] - a[1]));
    return;
  }
  const vs = r.map((p) => p[1]), lo = Math.min(...vs), hi = Math.max(...vs), n = Math.ceil((hi - lo) / 5), s = (hi - lo) / n, cuts = (v: number): number[] => { const o: number[] = []; r.forEach((p, i) => { const q = r[(i + 1) % r.length]!; if (p[1] > v !== q[1] > v) o.push(p[0] + ((q[0] - p[0]) * (v - p[1])) / (q[1] - p[1])); }); return o.sort((a, b) => a - b); };
  // Полосы лежат внутри контура целиком, косые стены закрывают тонкие тела вдоль сторон.
  for (let k = 0; k < n; k++) {
    const mid = cuts(lo + (k + 0.5) * s), a = cuts(lo + (k + 0.02) * s), b = cuts(lo + (k + 0.98) * s), same = a.length === mid.length && b.length === mid.length;
    for (let i = 0; i + 1 < mid.length; i += 2) {
      const u0 = same ? Math.max(a[i]!, b[i]!, mid[i]!) : mid[i]! + 2, u1 = same ? Math.min(a[i + 1]!, b[i + 1]!, mid[i + 1]!) : mid[i + 1]! - 2;
      if (u1 - u0 > 0.5) m.block((u0 + u1) / 2, lo + (k + 0.5) * s, u1 - u0, s, y0, y1);
    }
  }
  let turn = 0;
  r.forEach((p, i) => { const q = r[(i + 1) % r.length]!; turn += p[0] * q[1] - q[0] * p[1]; });
  r.forEach((p, i) => {
    const q = r[(i + 1) % r.length]!, du = q[0] - p[0], dv = q[1] - p[1], l = Math.hypot(du, dv), o = (turn > 0 ? 0.3 : -0.3) / (l || 1);
    if (l > 0.6 && (Math.abs(du) > 0.05 && Math.abs(dv) > 0.05)) m.block((p[0] + q[0]) / 2 - dv * o, (p[1] + q[1]) / 2 + du * o, 0.6, l, y0, y1, Math.atan2(du, dv));
  });
}
export const prism = (m: Modeller, r: Ring, y0: number, y1: number, col: Rgb, kind: number = K.plain, bay = 1.5, storey = 3.6, top: Rgb | null = ROOF): void => m.prism(r as P2[], y0, y1, col, kind, bay, storey, top);

/** Скошенная верхушка: стеклянный клин, выше всего на южной, горной стороне. */
export function wedge(m: Modeller, r: Ring, y: number, rise: number, du: number, dv: number, glass: Rgb): void {
  const t = r.map((p) => p[0] * du + p[1] * dv), lo = Math.min(...t), k = rise / (Math.max(...t) - lo), h = t.map((q) => y + 0.6 + (q - lo) * k);
  let area = 0;
  r.forEach((p, i) => { const q = r[(i + 1) % r.length]!; area += p[0] * q[1] - q[0] * p[1]; });
  const o = r.map((_, i) => (area > 0 ? r.length - 1 - i : i));
  o.forEach((i, n) => { const j = o[(n + 1) % o.length]!, p = r[i]!, q = r[j]!, w = Math.max(1, Math.round(Math.hypot(q[0] - p[0], q[1] - p[1]) / 1.5)); m.quad([p[0], y, p[1]], [q[0], y, q[1]], [q[0], h[j]!, q[1]], [p[0], h[i]!, p[1]], glass, K.glass, 0, 0, w, Math.max(1, Math.round(rise / 3.6))); });
  const P = (n: number) => [r[o[n]!]![0], h[o[n]!]!, r[o[n]!]![1]] as const;
  m.quad(P(0), P(1), P(2), P(3), glass, K.glass, 0, 0, 14, 14);
}

interface Look { glass: Rgb; frame: Rgb; storey?: number; bay?: number; rib?: number; slope?: number; along?: P2 }
/** Башня: каменный низ в два этажа, стеклянный ствол в светлых рёбрах, пояса и верх. */
export function tower(m: Modeller, r: Ring, base: number, floors: number, look: Look): void {
  const s = look.storey ?? 3.3, h = base + 1.2 + floors * s, low = base + 8.4;
  prism(m, r, base - 6, base + 0.8, STONE, K.plain, 3, 3, null); prism(m, r, base + 0.8, low, STONE, K.glass, 2.8, 3.8, null);
  prism(m, r, low, h, look.glass, K.glass, look.bay ?? 1.5, s);
  ledge(m, r, 0.7, low - 0.5, low + 0.3, look.frame); ledge(m, r, 0.35, h - 0.5, h + 1, look.frame);
  // Технический этаж посередине: полоса, как у настоящих высоток.
  if (floors > 14) ledge(m, r, 0.3, base + s * Math.round(floors * 0.55), base + s * Math.round(floors * 0.55) + 1.1, look.frame);
  ribs(m, r, look.rib ?? 7.2, 0.7, 0.42, low, h, look.frame, 5);
  if (look.slope && r.length === 4) wedge(m, r, h, look.slope, look.along?.[0] ?? 0.3, look.along?.[1] ?? 0.95, look.glass);
  else { const [u, v] = middle(r); m.box(u, v, 8, 7, h, h + 3.6, STEEL, K.steel, 3, 3, ROOF, false); m.beam([u, h + 3.6, v], [u, h + 11, v], 0.22, WHITE); }
  fill(m, r, base - 6, h + (look.slope ? look.slope * 0.5 : 0));
}

/** Одна сетка на группу: контуры в мире переводятся к её середине, высоты к земле под ней. */
export class Group {
  readonly m: Modeller;
  private readonly y: number;
  private readonly ground: Ground;
  constructor(x: number, z: number, ground: Ground, flood = 0) { this.m = new Modeller(x, z); this.m.flood = flood; this.ground = ground; this.y = ground(x, z); }
  ring(r: Ring): P2[] { return r.map((p) => [p[0] - this.m.x, p[1] - this.m.z] as const); }
  base(r: Ring): number { const [x, z] = middle(r); return this.ground(x, z) - this.y; }
}

/** Жилые и деловые башни у Аль-Фараби: ступени от 12 до 22 этажей складываются в силуэт гор. */
function farabi(ground: Ground): Modeller[] {
  const west = new Group(-372, 3890, ground), east = new Group(-195, 3790, ground), offices = new Group(-28, 3975, ground);
  NURLY.forEach(([n, r], i) => tower(west.m, west.ring(r), west.base(r), n, { glass: i % 3 === 1 ? TEAL : BLUE, frame: WHITE, slope: 7 + (i % 3) * 3.5, along: i % 2 ? [-0.55, 0.83] : [0.6, 0.8] }));
  FARABI_EAST.forEach(([n, r], i) => tower(east.m, east.ring(r), east.base(r), n, { glass: i % 2 ? SILVER : BLUE, frame: i % 2 ? STONE : WHITE, slope: 6 + (i % 2) * 4, along: [0.4, 0.9] }));
  OFFICES.forEach(([n, r]) => tower(offices.m, offices.ring(r), offices.base(r), n, { glass: BLUE, frame: WHITE, storey: 3.8, rib: 5.6 }));
  // Стеклянный двор между корпусами.
  const a = offices.ring(ATRIUM), b = offices.base(ATRIUM);
  prism(offices.m, a, b - 4, b + 18, TEAL, K.glass, 2, 3.6, null); wedge(offices.m, a, b + 18, 5, 0.6, 0.8, TEAL); fill(offices.m, a, b - 4, b + 20);
  return [west.m, east.m, offices.m];
}

/** Башня Есентай: два сдвинутых стеклянных пера, 161 и 112 м, рядом три жилых дома и торговый центр. */
function esentai(ground: Ground): Modeller[] {
  const g = new Group(-1125, 4760, ground, 0.15), { m } = g, glass: Rgb = [0.42, 0.52, 0.6], fin: Rgb = [0.78, 0.81, 0.83];
  for (const [r0, h] of [[ESENTAI.podium, 12], [ESENTAI.side, 12]] as const) { const r = g.ring(r0), b = g.base(r0); prism(m, r, b - 6, b + h, STONE, K.glass, 2.6, 4); ledge(m, r, 0.8, b + h - 0.8, b + h + 0.6, WHITE); fill(m, r, b - 6, b + h); }
  for (const [r0, h, crown] of [[ESENTAI.low, 112, 6], [ESENTAI.high, 153, 8.5]] as const) {
    const r = g.ring(r0), b = g.base(r0);
    prism(m, r, b - 6, b + 1, STONE, K.plain, 3, 3, null); prism(m, r, b + 1, b + h, glass, K.glass, 1.5, 4);
    // Тонкие вертикальные рёбра во всю высоту переходят в прозрачную корону.
    ribs(m, r, 3, 0.16, 0.5, b + 14, b + h + crown, fin, 5); ledge(m, r, 0.55, b + h + crown - 0.6, b + h + crown, fin, 3); ledge(m, r, 0.55, b + h, b + h + 0.7, fin, 3); ledge(m, r, 0.6, b + 13.2, b + 14.2, WHITE, 3);
    const [u, v] = middle(r); m.box(u, v, 12, 9, b + h, b + h + crown * 0.8, STEEL, K.steel, 3, 3, ROOF, false);
    fill(m, r, b - 6, b + h + crown);
  }
  const [u, v] = middle(g.ring(ESENTAI.high)); m.beam([u, 160, v], [u, 176, v], 0.4, WHITE);
  const homes = new Group(-1135, 4660, ground);
  for (const [outer, inner] of ESENTAI.homes) {
    const o = homes.ring(outer), i = homes.ring(inner), b = homes.base(outer);
    prism(homes.m, o, b - 6, b + 8, STONE, K.glass, 2.6, 4, null); prism(homes.m, o, b + 8, b + 68, [0.66, 0.6, 0.52], K.windows, 3.4, 3.5); ledge(homes.m, o, 0.6, b + 7.4, b + 8.3, WHITE, 3); ledge(homes.m, o, 0.6, b + 67.2, b + 68.8, WHITE, 3); ribs(homes.m, o, 6.8, 0.9, 0.4, b + 8, b + 67.2, STONE, 6);
    prism(homes.m, i, b + 68, b + 85, glass, K.glass, 1.6, 3.5); ledge(homes.m, i, 0.5, b + 84.4, b + 86, WHITE, 3);
    fill(homes.m, o, b - 6, b + 68); fill(homes.m, i, b + 68, b + 85);
  }
  const mall = new Group(-1224, 4821, ground, 0.35), r = mall.ring(ESENTAI.mall), b = mall.base(ESENTAI.mall), pale: Rgb = [0.8, 0.78, 0.73];
  prism(mall.m, r, b - 8, b + 9, STONE, K.glass, 3.2, 4.6, null); prism(mall.m, r, b + 9, b + 19, pale, K.plain, 3, 3, [0.66, 0.67, 0.68]);
  ledge(mall.m, r, 1.8, b + 8.6, b + 9.5, WHITE, 3); ledge(mall.m, r, 0.5, b + 18.4, b + 19.8, WHITE, 3); ribs(mall.m, r, 9.6, 1.1, 0.5, b + 9.5, b + 18.4, STONE, 9); fill(mall.m, r, b - 8, b + 19);
  // Длинный стеклянный фонарь над главным проходом.
  const roof: P2[] = [[-41, 28], [-30, 40], [38, -10], [27, -22]]; prism(mall.m, roof, b + 19, b + 22, TEAL, K.glass, 2, 3, null); wedge(mall.m, roof, b + 22, 2.4, 0.6, 0.8, TEAL);
  return [m, homes.m, mall.m];
}

/** Достык: торговый центр со стеклянной стеной к проспекту и две двадцатиэтажные группы в Самале. */
function dostyk(ground: Ground): Modeller[] {
  const plaza = new Group(1125, 3175, ground, 0.35), r = plaza.ring(PLAZA), b = plaza.base(PLAZA), pale: Rgb = [0.83, 0.82, 0.79];
  prism(plaza.m, r, b - 9, b + 8.4, SILVER, K.glass, 2.4, 4.2, null); prism(plaza.m, r, b + 8.4, b + 14, pale, K.plain, 3, 3, [0.62, 0.63, 0.64]);
  ledge(plaza.m, r, 1.4, b + 8, b + 8.9, WHITE, 3); ledge(plaza.m, r, 0.5, b + 13.4, b + 14.8, WHITE, 3); ribs(plaza.m, r, 8.4, 0.5, 0.45, b + 8.9, b + 13.4, STEEL, 8); fill(plaza.m, r, b - 9, b + 14);
  // Крыша: стеклянные фонари над галереями и вентиляция.
  for (const [u, v, w, d] of [[-60, 8, 74, 9], [40, 12, 58, 9], [-14, -26, 9, 40]] as const) { const q = Modeller.rect(u, v, w, d); prism(plaza.m, q, b + 14, b + 16.2, TEAL, K.glass, 2, 2.2, null); wedge(plaza.m, q, b + 16.2, 1.8, 0.2, 0.98, TEAL); }
  for (let i = 0; i < 14; i++) plaza.m.box(-108 + (i % 7) * 31, i < 7 ? 26 : -6 - (i % 3) * 9, 5 + (i % 3), 3.4, b + 14, b + 16.4, STEEL, K.steel, 2, 2, ROOF, false);
  const samal = new Group(1130, 3535, ground);
  SAMAL.forEach(([n, q], i) => tower(samal.m, samal.ring(q), samal.base(q), n, { glass: i ? TEAL : BLUE, frame: i ? STONE : WHITE, rib: 6 }));
  const teniz = new Group(650, 3704, ground); tower(teniz.m, teniz.ring(TENIZ), teniz.base(TENIZ), 10, { glass: BLUE, frame: WHITE, storey: 3.7, rib: 6 });
  return [plaza.m, samal.m, teniz.m];
}

/** Указатели над проезжей частью Аль-Фараби: середина половины проспекта, курс движения, ширина, надписи. */
const GANTRIES: readonly (readonly [number, number, number, number, readonly string[]])[] = [
  [-2073.7, 5766.5, 2.354, 11.3, ['ДОСТЫҚ', 'МЕДЕУ · ШЫМБУЛАК']],
  [-544.2, 4345.8, 2.311, 11.3, ['ДОСТЫҚ', 'МЕДЕУ · ШЫМБУЛАК']],
  [753.9, 3759.6, 1.669, 11.3, ['ДОСТЫҚ', 'МЕДЕУ · ШЫМБУЛАК']],
  [-244.1, 4043.8, -0.823, 11.3, ['ТИМИРЯЗЕВ К-СІ', 'САИН К-СІ']],
  [-989.1, 4726.0, -0.845, 14.9, ['ТИМИРЯЗЕВ К-СІ', 'САИН К-СІ']],
  [-1688.6, 5384.8, 2.363, 11.3, ['ДОСТЫҚ', 'МЕДЕУ · ШЫМБУЛАК']],
];
function gantry(x: number, z: number, yaw: number, width: number, text: readonly string[]): Modeller {
  const m = new Modeller(x, z, yaw), w = width / 2 + 1.1, col: Rgb = [0.55, 0.57, 0.59];
  for (const s of [-1, 1]) { m.box(s * w, 0, 0.42, 0.42, -1, 7.4, col, K.steel, 1, 1, col, false); m.pillar(s * w, 0, 0.3, -1, 7.4); }
  for (const y of [6.2, 7.2]) for (const v of [-0.35, 0.35]) m.beam([-w, y, v], [w, y, v], 0.16, col);
  const n = Math.round((w * 2) / 1.4); for (let i = 0; i < n; i++) { const a = -w + (i * 2 * w) / n, c = a + (2 * w) / n; m.beam([a, i % 2 ? 6.2 : 7.2, -0.35], [c, i % 2 ? 7.2 : 6.2, -0.35], 0.08, col); }
  // Щиты смотрят на едущих, то есть назад.
  const each = (2 * w - 1) / text.length;
  text.forEach((t, i) => m.sign(t, w - 0.5 - (i + 0.5) * each, 7, -0.55, each - 0.4, 2.1, Math.PI, '#ffffff', '#14508c'));
  return m;
}

export interface TowerPart { name: string; model: Modeller; far: number }
export function buildTowers(ground: Ground): TowerPart[] {
  const far = (name: string, list: Modeller[], d: number): TowerPart[] => list.map((model) => ({ name, model, far: d }));
  return [...far('башни у Аль-Фараби', farabi(ground), 7000), ...far('Есентай', esentai(ground), 9000), ...far('Самал и Достык', dostyk(ground), 6000), ...GANTRIES.map(([x, z, yaw, w, t]) => ({ name: 'указатель', model: gantry(x, z, yaw, w, t), far: 500 }))];
}
