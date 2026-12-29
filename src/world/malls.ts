import { PLANS, type P2, type Plan } from './bigPlans';
import { FINISH as K, Modeller, type Rgb } from './modeller';
import { ledge, outward, ribs, sides } from './squares';
import { fill, Group, prism, WHITE, type TowerPart } from './towers';

/**
 * Большие торговые центры. Контуры, этажи и высоты из OpenStreetMap, входы стоят там, где перед стеной свободно.
 * Отделка придумана: с фотографиями не сверялась. Настоящих названий и марок нет, вывески общие.
 */
type Ground = (x: number, z: number) => number;
const DARK: Rgb = [0.2, 0.21, 0.23], STEEL: Rgb = [0.6, 0.63, 0.66], ROOF: Rgb = [0.62, 0.63, 0.63], GREEN: Rgb = [0.24, 0.38, 0.16], CONCRETE: Rgb = [0.66, 0.65, 0.62];

export interface Look {
  /** Высота стен от пола первого этажа, м. */ h: number;
  wall: Rgb; accent: Rgb; glass: Rgb;
  /** Чем покрыта стена над витринами. */ skin: 'panels' | 'glass' | 'ribs' | 'bands';
  title: string; small?: readonly string[];
  /** Стеклянный фонарь по длинной оси: доля длины и ширина, м. */ light?: readonly [number, number];
}
const SHOPS = ['КОФЕ', 'КІТАП', 'АЯҚ КИІМ', 'СПОРТ', 'КИІМ', 'ОЙЫНШЫҚТАР', 'ДӘРІХАНА', 'ЭЛЕКТРОНИКА', 'СУПЕРМАРКЕТ', 'ГҮЛДЕР'];
const inside = (r: readonly P2[], u: number, v: number): boolean => { let w = false; r.forEach((p, i) => { const q = r[(i + 1) % r.length]!; if (p[1] > v !== q[1] > v && u < p[0] + ((q[0] - p[0]) * (v - p[1])) / (q[1] - p[1])) w = !w; }); return w; };
const roomy = (r: readonly P2[], u: number, v: number, d: number): boolean => { for (let i = 0; i < 8; i++) if (!inside(r, u + Math.cos((i * Math.PI) / 4) * d, v + Math.sin((i * Math.PI) / 4) * d)) return false; return true; };

/** Прямоугольник, повёрнутый по направлению (du, dv): вдоль l, поперёк w. */
const slab = (u: number, v: number, l: number, w: number, du: number, dv: number): P2[] => ([[-l / 2, -w / 2], [l / 2, -w / 2], [l / 2, w / 2], [-l / 2, w / 2]] as const).map(([a, b]) => [u + du * a - dv * b, v + dv * a + du * b] as const);
/** Стеклянный свод над галереей: полукруг из полос, снизу борт. */
export function vault(m: Modeller, u: number, v: number, l: number, w: number, du: number, dv: number, y: number, rise: number, glass: Rgb, seg = 8): void {
  prism(m, slab(u, v, l + 0.8, w + 0.8, du, dv), y - 0.2, y + 0.9, WHITE, K.plain, 3, 3, WHITE);
  const P = (a: number, k: number) => { const t = (k / seg) * Math.PI, b = Math.cos(t) * (w / 2); return [u + du * a - dv * b, y + 0.9 + Math.sin(t) * rise, v + dv * a + du * b] as const; }, n = Math.round(l / 2.4);
  for (let k = 0; k < seg; k++) m.quad(P(l / 2, k), P(-l / 2, k), P(-l / 2, k + 1), P(l / 2, k + 1), glass, K.glass, 0, k, n, k + 1);
  for (const e of [-1, 1]) for (let k = 0; k < seg / 2; k++) m.quad(P((e * l) / 2, k), P((e * l) / 2, k + 1), P((e * l) / 2, seg - k - 1), P((e * l) / 2, seg - k), glass, K.glass, 0, 0, 3, 1);
  for (let a = -l / 2; a <= l / 2 + 0.1; a += l / Math.max(1, Math.round(l / 9.6))) for (let k = 0; k < seg; k++) m.beam(P(a, k), P(a, k + 1), 0.22, WHITE);
}
/** Пологий стеклянный купол на барабане. */
export function dome(m: Modeller, u: number, v: number, r: number, y: number, rise: number, glass: Rgb, ring: Rgb = WHITE, seg = 40): void {
  const line: P2[] = Array.from({ length: 9 }, (_, i) => { const t = (i / 8) * (Math.PI / 2); return [Math.max(0.01, r * Math.cos(t)), y + 1.2 + rise * Math.sin(t)] as const; });
  m.lathe(u, v, [[r + 0.6, y - 0.3], [r + 0.6, y + 1.2], [r - 0.1, y + 1.2]], ring, K.plain, seg); m.lathe(u, v, line, glass, K.glass, seg, seg);
}

/** Витрины по низу: стоят на земле, даже если улица идёт в гору. floor — отметка, на которой витрины кончаются. */
export function windows(m: Modeller, r: readonly P2[], at: (u: number, v: number) => number, floor: number, col: Rgb, kind: number = K.shop): void {
  sides(r, 2.5, (u, v, du, dv, nu, nv, l) => {
    const n = Math.max(1, Math.round(l / 7)), P = (t: number, o: number): P2 => [u + du * t + nu * o, v + dv * t + nv * o];
    for (let i = 0; i < n; i++) {
      const a = P((l * i) / n, 0.12), b = P((l * (i + 1)) / n, 0.12), low = Math.min(at(...a), at(...b)) - 0.25, h = floor - Math.max(at(...a), at(...b));
      if (h < 1.4) continue;
      const bays = Math.max(1, Math.round(l / n / 2.4)), rows = Math.max(1, Math.round(h / 4.4)), flip = nu * dv - nv * du > 0;
      const A = [a[0], low, a[1]] as const, B = [b[0], low, b[1]] as const, C = [b[0], floor, b[1]] as const, D = [a[0], floor, a[1]] as const;
      if (flip) m.quad(A, B, C, D, col, kind, i * bays, 0, (i + 1) * bays, rows); else m.quad(B, A, D, C, col, kind, i * bays, 0, (i + 1) * bays, rows);
      // Простенок между витринами.
      const p = [P((l * i) / n - 0.3, 0), P((l * i) / n + 0.3, 0), P((l * i) / n + 0.3, 0.34), P((l * i) / n - 0.3, 0.34)]; m.prism(p, low, floor, WHITE, K.plain, 3, 3, null);
    }
  });
}

/** Парадный вход: стеклянный объём выше стены, рама, козырёк на столбах, вращающаяся дверь, вывеска. */
export function portal(m: Modeller, d: Plan['doors'][number], at: (u: number, v: number) => number, top: number, look: { accent: Rgb; glass: Rgb }, title: string, main: boolean): void {
  const [x, z, nu, nv, deep, half] = d, u = x - m.x, v = z - m.z, du = -nv, dv = nu, P = (a: number, o: number): P2 => [u + du * a + nu * o, v + dv * a + nv * o], box = (a: number, o: number, w: number, t: number): P2[] => slab(...P(a, o), w, t, du, dv);
  const y = at(...P(0, 2)), low = y - 2.5, w = Math.max(8, half * 2), out = Math.min(4.5, deep - 2.4), turn = Math.atan2(nu, nv), yaw = Math.atan2(du, dv);
  prism(m, box(0, out / 2 - 0.4, w, out + 0.8), y + 4.2, top, look.glass, K.glass, 2.4, 3.6, ROOF); prism(m, box(0, out / 2 - 0.4, w - 0.4, out + 0.4), low, y + 4.2, look.glass, K.shop, 2.4, 4.2, null);
  // Рама вокруг стекла.
  for (const s of [-1, 1]) { const q = box(s * (w / 2 + 0.55), out / 2, 1.1, out + 1.4); prism(m, q, low, top + 0.9, look.accent, K.panels, 2.2, 1.6, look.accent); }
  prism(m, box(0, out / 2, w + 2.2, out + 1.4), top, top + 1.5, look.accent, K.panels, 2.4, 1.5, look.accent);
  m.block(...P(0, out / 2), w + 2.2, out + 1.2, low, top + 1.4, turn);
  // Козырёк.
  const reach = Math.min(deep - 0.6, out + 5) - out;
  if (reach > 1) {
    prism(m, box(0, out + reach / 2, w + 1, reach), y + 4.1, y + 4.5, WHITE, K.steel, 3, 3, WHITE);
    if (reach > 2.4) for (const s of [-1, 1]) { const c = P(s * (w / 2 - 0.6), out + reach - 0.5); m.lathe(...c, [[0.2, low], [0.2, y + 4.1]], STEEL, K.steel, 12); m.pillar(...c, 0.2, low, y + 4.1); }
  }
  // Вращающаяся дверь и по две обычных рядом.
  const r = P(0, out); m.lathe(...r, [[1.5, y - 0.1], [1.5, y + 2.6]], DARK, K.glass, 18, 9); m.lathe(...r, [[1.62, y + 2.6], [1.62, y + 3], [0.01, y + 3]], look.accent, K.plain, 18);
  for (const s of [-1, 1]) for (const k of [2.6, 4]) if (k + 0.7 < w / 2) { const q = box(s * k, out + 0.06, 1.15, 0.14); prism(m, q, y, y + 2.5, DARK, K.glass, 1.1, 2.4, DARK); }
  const size = main ? 2 : 1.3, [a, b] = P(0, out + 0.85);
  m.sign(title, a, top + 0.75 - (main ? 1.5 : 1), b, w * (main ? 0.92 : 0.8), size, turn, '#ffffff', '');
  // Кадки с кустами по сторонам от входа.
  if (deep > 6) for (const s of [-1, 1]) { const c = P(s * (w / 2 + 1.9), out + 1.4), g = at(...c); prism(m, slab(...c, 1.6, 1.6, du, dv), g - 0.6, g + 0.75, CONCRETE, K.plain, 3, 3, GREEN); m.lathe(...c, [[0.5, g + 0.7], [0.75, g + 1.1], [0.62, g + 1.6], [0.01, g + 1.95]], GREEN, K.plain, 9); m.block(...c, 1.6, 1.6, g - 0.6, g + 0.75, yaw); }
}
/** Флаги у главного входа. */
function flags(m: Modeller, d: Plan['doors'][number], at: (u: number, v: number) => number): void {
  const [x, z, nu, nv, deep, half] = d, COL: readonly Rgb[] = [[0.1, 0.6, 0.74], [0.93, 0.93, 0.92], [0.86, 0.4, 0.16], [0.93, 0.93, 0.92], [0.1, 0.6, 0.74]];
  if (deep < 8) return;
  for (let i = 0; i < 5; i++) {
    const a = -half - 4 - i * 2.2, u = x - m.x - nv * a + nu * (deep - 2), v = z - m.z + nu * a + nv * (deep - 2), y = at(u, v);
    m.beam([u, y - 1, v], [u, y + 9, v], 0.13, WHITE); m.quad([u, y + 6.2, v], [u + nu * 1.1, y + 6, v + nv * 1.1], [u + nu * 1.1, y + 8.7, v + nv * 1.1], [u, y + 8.8, v], COL[i]!); m.pillar(u, v, 0.1, y - 1, y + 9);
  }
}
/** Крыша: вентиляция, трубы и будки по сетке, только там, где они помещаются. */
export function plant(m: Modeller, r: readonly P2[], y: number, du: number, dv: number, free: (u: number, v: number) => boolean, step = 17): void {
  const us = r.map((p) => p[0] * du + p[1] * dv), vs = r.map((p) => -p[0] * dv + p[1] * du);
  let k = 0;
  for (let a = Math.min(...us) + step / 2; a < Math.max(...us); a += step) for (let b = Math.min(...vs) + step / 2; b < Math.max(...vs); b += step) {
    const u = a * du - b * dv, v = a * dv + b * du, kind = (k++ * 7 + 3) % 11;
    if (!roomy(r, u, v, 6) || !free(u, v)) continue;
    if (kind < 5) { prism(m, slab(u, v, 4.4 + (kind % 3), 2.3, du, dv), y, y + 1.9, STEEL, K.panels, 1.2, 0.9, [0.4, 0.41, 0.42]); for (const s of [-1.2, 1.2]) m.lathe(u + du * s, v + dv * s, [[0.75, y + 1.9], [0.75, y + 2.25], [0.6, y + 2.25]], DARK, K.steel, 12); }
    else if (kind < 7) { m.beam([u - du * 5, y + 0.6, v - dv * 5], [u + du * 5, y + 0.6, v + dv * 5], 0.7, STEEL); m.beam([u + du * 5, y, v + dv * 5], [u + du * 5, y + 0.9, v + dv * 5], 0.7, STEEL); }
    else if (kind < 8) prism(m, slab(u, v, 6, 4, du, dv), y, y + 3, WHITE, K.panels, 2, 1.5, ROOF);
  }
}
/** Длинная сторона контура: направление осей крыши. */
export const axis = (r: readonly P2[]): P2 => { let b: P2 = [1, 0], l = 0; r.forEach((p, i) => { const q = r[(i + 1) % r.length]!, d = Math.hypot(q[0] - p[0], q[1] - p[1]); if (d > l) { l = d; b = [(q[0] - p[0]) / d, (q[1] - p[1]) / d]; } }); return b; };
const mass = (r: readonly P2[]): P2 => { let a = 0, u = 0, v = 0; r.forEach((p, i) => { const q = r[(i + 1) % r.length]!, c = p[0] * q[1] - q[0] * p[1]; a += c; u += (p[0] + q[0]) * c; v += (p[1] + q[1]) * c; }); return [u / (3 * a), v / (3 * a)]; };

/** Собирает торговый центр: цоколь, витрины, стена, парапет, входы, вывески, крыша. */
export function mall(ground: Ground, ring: readonly P2[], doors: Plan['doors'], look: Look): { m: Modeller; base: number; at: (u: number, v: number) => number; r: P2[] } {
  const c = mass(ring), g = new Group(c[0], c[1], ground, 0.22), { m } = g, r = g.ring(ring), y0 = ground(m.x, m.z), at = (u: number, v: number): number => ground(m.x + u, m.z + v) - y0 + 0.12;
  // Пол первого этажа по главному входу, но не ниже середины дома: иначе верхний угол уйдёт в склон.
  const d0 = doors[0], base = Math.max(-1.5, d0 ? at(d0[0] - m.x + d0[2] * 2, d0[1] - m.z + d0[3] * 2) : 0), floor = base + 4.6, top = base + look.h, low = Math.min(...r.map((p) => at(p[0], p[1]))) - 2;
  prism(m, r, low, floor, CONCRETE, K.panels, 3, 1.5, null);
  const upper = look.skin === 'glass' ? ([look.glass, K.glass, 1.6, 3.6] as const) : look.skin === 'bands' ? ([look.wall, K.windows, 3, 3.6] as const) : ([look.wall, K.panels, 2.6, 1.3] as const);
  prism(m, r, floor, top, upper[0], upper[1], upper[2], upper[3], ROOF);
  windows(m, r, at, floor, look.glass);
  ledge(m, r, 0.9, floor - 0.25, floor + 0.35, look.accent, 3); ledge(m, r, 0.35, top - 0.3, top + 1.1, look.skin === 'glass' ? WHITE : look.accent, 1.5);
  if (look.skin === 'ribs') ribs(m, r, 1.9, 0.3, 0.55, floor + 0.35, top - 0.3, WHITE, 5);
  if (look.skin === 'panels') sides(r, 26, (u, v, du, dv, nu, nv, l) => {
    // Стеклянные вставки во всю высоту стены.
    const n = Math.round(l / 38);
    for (let i = 0; i < n; i++) { const t = (l * (i + 0.5)) / n, w = 9; prism(m, slab(u + du * t + nu * 0.35, v + dv * t + nv * 0.35, w, 0.9, du, dv), floor + 0.4, top - 1.2, look.glass, K.glass, 1.5, 3.4, look.accent); }
  });
  fill(m, r, low, top + 1);
  doors.forEach((d, i) => portal(m, d, at, Math.max(at(d[0] - m.x + d[2] * 2, d[1] - m.z + d[3] * 2) + 8, top + (i ? 0.6 : 2.6)), look, i ? 'КІРУ · ВХОД' : look.title, !i));
  if (d0) flags(m, d0, at);
  // Вывески магазинов над витринами: на сторонах с входами, чтобы их читали с улицы.
  let k = look.title.length;
  const names = look.small ?? SHOPS;
  sides(r, 24, (u, v, du, dv, nu, nv, l) => {
    if (!doors.some((d) => d[2] * nu + d[3] * nv > 0.9)) return;
    for (let t = 10; t < l - 8 && k < look.title.length + 7; t += 19) {
      const p: P2 = [u + du * t + nu * 1.05, v + dv * t + nv * 1.05];
      if (doors.some((d) => Math.hypot(d[0] - m.x - p[0], d[1] - m.z - p[1]) < d[5] + 7) || floor - at(...p) < 3) continue;
      m.sign(names[k++ % names.length]!, p[0], floor + 1.2, p[1], 7, 1, Math.atan2(nu, nv), '#ffffff', ['#1f4e79', '#7a2230', '#24523b', '#3a3a3f'][k % 4]!);
    }
  });
  const [du, dv] = axis(r), mid = mass(r);
  let used = (_u: number, _v: number): boolean => true;
  if (look.light) {
    let l = Math.abs(Math.max(...r.map((p) => p[0] * du + p[1] * dv)) - Math.min(...r.map((p) => p[0] * du + p[1] * dv))) * look.light[0];
    const w = look.light[1];
    while (l > 20 && ![-0.5, -0.25, 0, 0.25, 0.5].every((q) => roomy(r, mid[0] + du * l * q, mid[1] + dv * l * q, w / 2 + 2))) l -= 6;
    vault(m, mid[0], mid[1], l, w, du, dv, top, w * 0.32, look.glass);
    used = (u, v) => Math.abs(-(u - mid[0]) * dv + (v - mid[1]) * du) > w / 2 + 4 || Math.abs((u - mid[0]) * du + (v - mid[1]) * dv) > l / 2 + 4;
  }
  plant(m, r, top, du, dv, used);
  return { m, base, at, r };
}

const SAND: Rgb = [0.83, 0.77, 0.66], PALE: Rgb = [0.86, 0.86, 0.84], BRICK: Rgb = [0.62, 0.36, 0.27], GRAPHITE: Rgb = [0.3, 0.32, 0.35], BLUE: Rgb = [0.3, 0.42, 0.54], TEAL: Rgb = [0.32, 0.47, 0.5], ORANGE: Rgb = [0.84, 0.42, 0.16], RED: Rgb = [0.68, 0.15, 0.14], NAVY: Rgb = [0.13, 0.25, 0.42], LEAF: Rgb = [0.28, 0.5, 0.3];

/** Самый большой центр города: круглый зал под куполом, старый корпус и вторая очередь с южной стороны. */
function mega(ground: Ground): Modeller[] {
  const all = PLANS.mega.ring, north = all.filter((p) => p[1] < 6707), south = all.filter((p) => p[1] > 6712), near = (z0: number, z1: number) => PLANS.mega.doors.filter((d) => d[1] > z0 && d[1] < z1);
  const a = mall(ground, north, near(6400, 6707), { h: 16, wall: SAND, accent: ORANGE, glass: TEAL, skin: 'panels', title: 'САУДА ОРТАЛЫҒЫ' }), { m } = a, top = a.base + 16;
  const u = -4146 - m.x, v = 6612 - m.z;
  dome(m, u, v, 31, top, 11, TEAL); for (let i = 0; i < 16; i++) { const t = (i / 16) * Math.PI * 2; m.beam([u + Math.cos(t) * 31, top + 1.2, v + Math.sin(t) * 31], [u + Math.cos(t) * 21.9, top + 9, v + Math.sin(t) * 21.9], 0.35, WHITE); m.beam([u + Math.cos(t) * 21.9, top + 9, v + Math.sin(t) * 21.9], [u, top + 12.2, v], 0.3, WHITE); }
  m.beam([u, top + 12, v], [u, top + 22, v], 0.4, WHITE);
  vault(m, u + 58, v, 44, 14, 1, 0, top, 4.6, TEAL); vault(m, u, v + 64, 50, 14, 0, 1, top, 4.6, TEAL); vault(m, u, v - 66, 52, 14, 0, 1, top, 4.6, TEAL);
  // Полукруглая восточная стена вся из стекла: ломаный контур закрыт рёбрами.
  const arc = north.filter((p) => p[0] > -4081 && p[1] > 6546 && p[1] < 6681).map((p) => [p[0] - m.x, p[1] - m.z] as const);
  for (let i = 1; i < arc.length; i++) { const p = arc[i - 1]!, q = arc[i]!, l = Math.hypot(q[0] - p[0], q[1] - p[1]), o = outward(a.r), nu = ((q[1] - p[1]) / l) * o, nv = (-(q[0] - p[0]) / l) * o; m.prism([[p[0], p[1]], [q[0], q[1]], [q[0] + nu * 0.6, q[1] + nv * 0.6], [p[0] + nu * 0.6, p[1] + nv * 0.6]], a.base + 5, top - 0.6, TEAL, K.glass, 1.5, 3.5, WHITE); }
  const b = mall(ground, south, near(6713, 7000), { h: 18, wall: PALE, accent: GRAPHITE, glass: BLUE, skin: 'ribs', title: 'КИНО · ОЙЫН-САУЫҚ', light: [0.7, 18] });
  // Крытый переход между очередями.
  const s = -4136 - m.x, link = (z: number) => z - m.z; prism(m, Modeller.rect(s, link(6709), 26, 12), a.base + 5, a.base + 11, TEAL, K.glass, 2, 3, ROOF);
  return [m, b.m];
}
/** Пятиэтажный центр на Сейфуллина: графит, стеклянный угол и большой экран над площадью. */
function forum(ground: Ground): Modeller[] {
  const { doors, ring } = PLANS.forum, a = mall(ground, ring, [doors[2], doors[0], doors[1]], { h: 27, wall: GRAPHITE, accent: PALE, glass: BLUE, skin: 'panels', title: 'САУДА ОРТАЛЫҒЫ', light: [0.42, 16] });
  const e = doors[0], { m } = a, nu = e[2], nv = e[3], u = e[0] - m.x, v = e[1] - m.z, yaw = Math.atan2(nu, nv), P = (s: number, o: number): P2 => [u - nv * s + nu * o, v + nu * s + nv * o];
  const q = [P(-11, 0.9), P(11, 0.9)] as const, y = a.base + 12;
  m.quad([q[0][0], y, q[0][1]], [q[1][0], y, q[1][1]], [q[1][0], y + 12.4, q[1][1]], [q[0][0], y + 12.4, q[0][1]], [1, 1, 1], K.screen, 0, 0, 1, 1);
  for (const [s0, y0, s1, y1] of [[-11.4, y, 11.4, y], [-11.4, y + 12.4, 11.4, y + 12.4], [-11.2, y, -11.2, y + 12.4], [11.2, y, 11.2, y + 12.4]] as const) { const p = P(s0, 0.9), k = P(s1, 0.9); m.beam([p[0], y0, p[1]], [k[0], y1, k[1]], 0.5, DARK); }
  m.sign('ӘН · КИНО · САУДА', ...((): [number, number, number] => { const p = P(0, 1.3); return [p[0], y + 14.3, p[1]]; })(), 17, 1.6, yaw);
  return [m];
}
/** Центральный рынок: длинный белый корпус, над торговым залом девять шатров со световыми окнами. */
function bazaar(ground: Ground): Modeller[] {
  const { parts, doors, ring } = PLANS.bazaar, g = new Group(975, -175, ground, 0.3), { m } = g, y0 = ground(m.x, m.z), at = (u: number, v: number): number => ground(m.x + u, m.z + v) - y0 + 0.12, base = at(0, 0), wall: Rgb = [0.88, 0.86, 0.79], roof: Rgb = [0.3, 0.47, 0.4];
  const outer = g.ring(ring), low = Math.min(...outer.map((p) => at(p[0], p[1]))) - 2;
  for (const [h, kind, q] of parts) {
    if (kind === 'hipped') continue;
    const r = g.ring(q), top = base + (h > 8 ? h + 2 : h + 1.4);
    prism(m, r, low, base + 1, CONCRETE, K.plain, 3, 3, null); prism(m, r, base + 1, top, wall, K.arches, 4.2, h > 8 ? 5 : top - base - 1, ROOF); windows(m, r, at, Math.min(top - 0.6, base + 4.2), BLUE);
    ledge(m, r, 0.7, top - 0.5, top + 0.3, WHITE, 3); fill(m, r, low, top);
  }
  for (const [h, kind, q] of parts) {
    if (kind !== 'hipped') continue;
    const r = g.ring(q), y = base + 11, top = base + h + 1, u = r.reduce((s, p) => s + p[0], 0) / 4, v = r.reduce((s, p) => s + p[1], 0) / 4;
    prism(m, r, y - 1, y + 2.2, WHITE, K.glass, 1.7, 2.6, null); ledge(m, r, 0.9, y + 2, y + 2.5, WHITE, 3);
    r.forEach((p, i) => { const k = r[(i + 1) % 4]!, E = (a: P2, s: number, h1: number) => [u + (a[0] - u) * s, h1, v + (a[1] - v) * s] as const; m.quad(E(k, 1.12, y + 2.4), E(p, 1.12, y + 2.4), E(p, 0.12, top), E(k, 0.12, top), roof, K.steel); });
    m.beam([u, top - 0.3, v], [u, top + 1.8, v], 0.25, WHITE);
  }
  doors.forEach((d, i) => portal(m, d, at, at(d[0] - m.x, d[1] - m.z) + 9, { accent: LEAF, glass: TEAL }, i ? 'КІРУ · ВХОД' : 'КӨК БАЗАР', !i));
  return [m];
}

export function buildMalls(ground: Ground): TowerPart[] {
  const P = PLANS, one = (name: string, plan: Plan, look: Look, far = 2600): TowerPart => ({ name, model: mall(ground, plan.ring, plan.doors, look).m, far });
  return [
    ...mega(ground).map((model) => ({ name: 'торговый центр на Розыбакиева', model, far: 4500 })), ...forum(ground).map((model) => ({ name: 'торговый центр на Сейфуллина', model, far: 3500 })), ...bazaar(ground).map((model) => ({ name: 'Зелёный базар', model, far: 2600 })),
    one('торговый центр на Макатаева', P.park, { h: 15, wall: PALE, accent: RED, glass: BLUE, skin: 'panels', title: 'САУДА ОРТАЛЫҒЫ' }),
    one('торговый центр у Атакента', P.atakent, { h: 15, wall: BRICK, accent: PALE, glass: TEAL, skin: 'panels', title: 'САУДА ҮЙІ', light: [0.6, 13] }),
    one('торговый центр в Самале', P.samal, { h: 11.5, wall: SAND, accent: BRICK, glass: TEAL, skin: 'panels', title: 'САУДА ҮЙІ' }),
    one('торговый центр у Аль-Фараби и Достык', P.ritz, { h: 15, wall: [0.72, 0.64, 0.52], accent: WHITE, glass: BLUE, skin: 'glass', title: 'САУДА ОРТАЛЫҒЫ', light: [0.5, 12] }),
    one('торговый центр на Жандосова', P.molly, { h: 14, wall: PALE, accent: NAVY, glass: BLUE, skin: 'ribs', title: 'САУДА ОРТАЛЫҒЫ', light: [0.55, 12] }),
    one('торговый центр на Сатпаева', P.adk, { h: 17, wall: PALE, accent: ORANGE, glass: BLUE, skin: 'panels', title: 'САУДА ОРТАЛЫҒЫ', light: [0.66, 14] }),
    one('торговый центр у метро', P.moskva, { h: 18, wall: GRAPHITE, accent: RED, glass: BLUE, skin: 'glass', title: 'САУДА ОРТАЛЫҒЫ', light: [0.6, 10] }),
    one('торговый центр на Тимирязева', P.gallery, { h: 14, wall: SAND, accent: LEAF, glass: TEAL, skin: 'panels', title: 'САУДА ҮЙІ', light: [0.6, 10] }),
    one('торговый центр на Абая', P.globus, { h: 14.5, wall: PALE, accent: NAVY, glass: BLUE, skin: 'glass', title: 'САУДА ҮЙІ' }),
    one('торговый дом на Жибек Жолы', P.megatau, { h: 16, wall: SAND, accent: GRAPHITE, glass: TEAL, skin: 'bands', title: 'САУДА ҮЙІ' }),
    one('торговый центр на Жарокова', P.techno, { h: 11, wall: PALE, accent: ORANGE, glass: BLUE, skin: 'ribs', title: 'ТЕХНИКА', light: [0.4, 10] }),
    one('торговый ряд у Аль-Фараби', P.farabi, { h: 10.5, wall: SAND, accent: GRAPHITE, glass: BLUE, skin: 'panels', title: 'САУДА ҮЙІ' }),
  ];
}
