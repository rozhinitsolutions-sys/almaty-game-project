import { ART } from './artPlan';
import { PLANS, type P2 } from './bigPlans';
import { site } from './civic';
import { portal, windows } from './malls';
import { FINISH as K, Modeller, type Rgb } from './modeller';
import { onion } from './onion';
import { column, disc, figure, ledge, ribs } from './squares';
import { cupola } from './timiryazev';
import { fill, middle, prism, WHITE, type TowerPart } from './towers';

/**
 * Ещё одиннадцать узнаваемых зданий Абая, Достык и Аль-Фараби, фонтаны и скульптуры. Контуры, части и этажи из OpenStreetMap,
 * материалы и форма по описаниям в статьях: с фотографиями не сверялось.
 */
type Ground = (x: number, z: number) => number;
const TAU = Math.PI * 2, MARBLE: Rgb = [0.92, 0.91, 0.88], STONE: Rgb = [0.84, 0.81, 0.73], GRANITE: Rgb = [0.5, 0.45, 0.42], CONCRETE: Rgb = [0.7, 0.69, 0.65], ROOF: Rgb = [0.56, 0.57, 0.57], DARK: Rgb = [0.2, 0.21, 0.23];
const BLUE: Rgb = [0.27, 0.4, 0.52], SMOKE: Rgb = [0.3, 0.34, 0.37], GOLD: Rgb = [0.95, 0.72, 0.3], STEEL: Rgb = [0.6, 0.63, 0.66], WATER: Rgb = [0.24, 0.4, 0.44], FOAM: Rgb = [0.88, 0.93, 0.95], BRICK: Rgb = [0.6, 0.36, 0.27], SAND: Rgb = [0.83, 0.74, 0.58];

/** Вальма над любым выпуклым контуром: скаты сходятся к его уменьшенной копии. */
function hip(m: Modeller, r: readonly P2[], y: number, rise: number, col: Rgb, keep = 0.12): void {
  const [u, v] = middle(r), o = Math.sign(r.reduce((s, p, i) => { const q = r[(i + 1) % r.length]!; return s + p[0] * q[1] - q[0] * p[1]; }, 0)) || 1, up = (p: P2): P2 => [u + (p[0] - u) * keep, v + (p[1] - v) * keep];
  r.forEach((p, i) => { const q = r[(i + 1) % r.length]!, a = up(p), b = up(q); if (o > 0) m.quad([q[0], y, q[1]], [p[0], y, p[1]], [a[0], y + rise, a[1]], [b[0], y + rise, b[1]], col, K.steel); else m.quad([p[0], y, p[1]], [q[0], y, q[1]], [b[0], y + rise, b[1]], [a[0], y + rise, a[1]], col, K.steel); });
  prism(m, r.map(up), y + rise - 0.1, y + rise, col, K.plain, 3, 3, col);
}

/** Дворец бракосочетания: два круглых объёма один в другом, сплошное кольцо остекления за солнечными решётками. */
function wedding(ground: Ground): Modeller {
  const P = PLANS.wedding, { m, at, high, low } = site(ground, P.ring, 0.95), c: P2 = [-1864.7 - m.x, 2305.7 - m.z], base = high + 0.5, R = 17.2, n = 26;
  m.lathe(...c, [[R + 1.5, low], [R + 1.5, base - 0.35], [R + 0.8, base - 0.35], [R + 0.8, base]], GRANITE, K.panels, 52, 52); m.lathe(...c, [[R + 0.8, base], [0.1, base]], CONCRETE, K.plain, 52);
  m.lathe(...c, [[R - 1.1, base], [R - 1.1, base + 6]], BLUE, K.shop, 52, 42); m.lathe(...c, [[R - 1.2, base + 5.6], [R + 0.9, base + 5.6], [R + 1.1, base + 6], [R + 1.1, base + 8], [R + 0.5, base + 8.3], [13, base + 8.3]], MARBLE, K.panels, 52, 46);
  m.lathe(...c, [[13.4, base + 8.2], [13.4, base + 10.4]], BLUE, K.glass, 48, 40); m.lathe(...c, [[13.2, base + 10.2], [14.2, base + 10.3], [14.3, base + 12.4], [13.6, base + 12.7], [8.2, base + 12.9]], MARBLE, K.panels, 48, 36);
  m.lathe(...c, [[8.2, base + 12.6], [8.2, base + 14.4], [8.6, base + 14.5], [8.6, base + 15], [0.1, base + 16.6]], [0.66, 0.68, 0.7], K.panels, 36, 24);
  for (let i = 0; i < n; i++) {
    const a = (i / n) * TAU, b = ((i + 0.5) / n) * TAU, P3 = (t: number, d: number, y: number) => [c[0] + Math.cos(t) * d, base + y, c[1] + Math.sin(t) * d] as const;
    m.beam(P3(a, R + 0.35, 0), P3(a, R + 0.35, 5.7), 0.42, MARBLE, K.plain);
    // Решётка: солнце с лучами до рамы.
    if (Math.sin(b) < -0.97) continue;
    const mid = P3(b, R, 3), side = (k: number, y: number) => [mid[0] - Math.sin(b) * k, base + y, mid[2] + Math.cos(b) * k] as const;
    for (let k = 0; k < 8; k++) { const t = (k / 8) * TAU, w = Math.cos(t), h = Math.sin(t), far = Math.min(1.75 / Math.max(0.01, Math.abs(w)), 2.5 / Math.max(0.01, Math.abs(h))); m.beam(side(w * 0.5, 3 + h * 0.5), side(w * far, 3 + h * far), 0.075, GOLD, K.gold); const e = ((k + 1) / 8) * TAU; m.beam(side(w * 0.55, 3 + h * 0.55), side(Math.cos(e) * 0.55, 3 + Math.sin(e) * 0.55), 0.1, GOLD, K.gold); }
  }
  m.pillar(...c, R + 0.9, low, base + 8.3); m.pillar(...c, 14, base + 8, base + 12.8); m.pillar(...c, 8.4, base + 12, base + 15.5);
  portal(m, [-1865.9, 2288.2, -0.06, -0.998, 7, 4], at, base + 7, { accent: MARBLE, glass: BLUE }, 'НЕКЕ САРАЙЫ', true);
  return m;
}

/** Театр Лермонтова: светлый квадратный объём с глухим верхом, рёбра поверх стекла, коробка сцены. */
function lermontov(ground: Ground): Modeller {
  const P = PLANS.lermontov, { g, m, r, at, low, high } = site(ground, P.ring, 0.8), base = high - 1, top = base + 13;
  prism(m, r, low, base + 0.8, GRANITE, K.panels, 2.4, 1.2, null); prism(m, r, base + 0.8, base + 8.4, BLUE, K.glass, 2.2, 3.8, null); prism(m, r, base + 8.4, top, STONE, K.panels, 2, 1.5, ROOF);
  ribs(m, r, 2.75, 0.5, 1, base + 0.8, base + 8.4, MARBLE, 20); ledge(m, r, 1.4, base + 8, base + 8.8, WHITE, 3); ledge(m, r, 0.7, top - 0.6, top + 0.6, WHITE, 3); fill(m, r, low, top);
  const s = g.ring(P.parts[0]![2]), y = base + 21; prism(m, s, top - 0.2, y, STONE, K.panels, 2.4, 1.8, ROOF); ribs(m, s, 3.2, 0.35, 0.4, top, y - 1, MARBLE, 5); ledge(m, s, 0.5, y - 0.8, y + 0.5, WHITE, 3); fill(m, s, top, y);
  if (P.doors[0]) portal(m, P.doors[0], at, base + 9.6, { accent: MARBLE, glass: BLUE }, 'ОРЫС ДРАМА ТЕАТРЫ', true);
  return m;
}

/** Новый театр на Достык: уступы светлого камня с большим стеклом, сцена выше всех. */
function stage(ground: Ground): Modeller {
  const P = PLANS.stage, { g, m, at, low, high } = site(ground, P.ring, 0.7), base = high - 1.6;
  for (const [h, , q] of [...P.parts].sort((a, b) => a[0] - b[0])) {
    const p = g.ring(q), top = base + h, glass = h < 20 || h === 29, tall = h > 36;
    prism(m, p, low, base + 1, GRANITE, K.panels, 2.4, 1.2, null);
    if (glass) { prism(m, p, base + 1, top - 3.2, SMOKE, K.glass, 1.6, 4.4, null); prism(m, p, top - 3.2, top, SAND, K.panels, 3.2, 1.6, ROOF); ribs(m, p, 4.8, 0.55, 0.9, base + 1, top - 3.2, SAND, 7); } else { prism(m, p, base + 1, top, tall ? MARBLE : SAND, K.panels, tall ? 2.4 : 3.2, 1.6, ROOF); ribs(m, p, tall ? 2.4 : 6.4, 0.3, 0.35, base + 1, top - 1, MARBLE, 6); }
    ledge(m, p, 0.6, top - 0.5, top + 0.5, WHITE, 2); fill(m, p, low, top);
  }
  if (P.doors[0]) portal(m, P.doors[0], at, base + 11, { accent: SAND, glass: BLUE }, 'ТЕАТР', true);
  return m;
}

/** Университет исламской культуры: пять светлых этажей с арками и голубым куполом посередине. */
function nur(ground: Ground): Modeller {
  const P = PLANS.nur, { m, r, at, low, high } = site(ground, P.ring, 0.75), base = high - 1, top = base + 17.5, [u, v] = middle(r);
  prism(m, r, low, base + 1, GRANITE, K.panels, 2.4, 1.2, null); prism(m, r, base + 1, base + 8.2, MARBLE, K.arches, 3.4, 7.2, null); prism(m, r, base + 8.2, top - 1.4, STONE, K.windows, 3.2, 3.5, null); prism(m, r, top - 1.4, top, MARBLE, K.panels, 1.7, 1.4, ROOF);
  ribs(m, r, 6.8, 0.6, 0.6, base + 1, top - 1.4, MARBLE, 9); ledge(m, r, 0.6, base + 7.9, base + 8.5, WHITE, 3); ledge(m, r, 0.8, top - 0.5, top + 0.7, WHITE, 3); fill(m, r, low, top);
  m.lathe(u, v, [[9.5, top - 0.2], [9.5, top + 4.5]], MARBLE, K.arches, 32, 20); cupola(m, u, v, 9, top + 4.5, [0.2, 0.55, 0.66], 36); m.pillar(u, v, 9, top, top + 12);
  if (P.doors[0]) portal(m, P.doors[0], at, base + 9.6, { accent: MARBLE, glass: BLUE }, 'УНИВЕРСИТЕТ', true);
  return m;
}
/** Минарет рядом: квадратное основание, гранёный ствол, балкон и шпиль. */
function minaret(ground: Ground): Modeller {
  const P = PLANS.minaret, { m, r, low, high } = site(ground, P.ring, 0.9), b = high, h = (y: number): number => b + y, aqua: Rgb = [0.2, 0.55, 0.66];
  prism(m, r, low, h(6), MARBLE, K.arches, 2.2, 5, ROOF); ledge(m, r, 0.35, h(5.6), h(6.2), WHITE, 1); fill(m, r, low, h(6));
  m.lathe(0, 0, [[1.75, h(6)], [1.5, h(27)]], MARBLE, K.panels, 16, 8); for (const y of [13, 20]) m.lathe(0, 0, [[1.62, h(y)], [1.85, h(y + 0.2)], [1.85, h(y + 0.7)], [1.58, h(y + 0.9)]], aqua, K.panels, 16, 16);
  m.lathe(0, 0, [[1.5, h(26.4)], [2.5, h(27.6)], [2.5, h(28.7)], [1.3, h(28.7)], [1.25, h(33)], [1.55, h(33.3)], [1.5, h(33.7)], [0.02, h(40)]], [WHITE, WHITE, WHITE, MARBLE, WHITE, aqua, aqua] as Rgb[], K.plain, 16);
  m.beam([0, h(39.8), 0], [0, h(41.6), 0], 0.09, GOLD, K.gold); m.lathe(0, 0, [[0.02, h(40.4)], [0.26, h(40.7)], [0.02, h(41)]], GOLD, K.gold, 10); m.pillar(0, 0, 1.7, b, h(38));
  return m;
}

/** Храм Петра и Павла: белый четверик с закомарами, пять золочёных глав, колокольня у входа. */
function peter(ground: Ground): Modeller {
  const P = PLANS.peter, { m, r, at, low, high } = site(ground, P.ring, 0.95), base = high, W: Rgb = [0.95, 0.94, 0.9], G: Rgb = [0.86, 0.64, 0.22], green: Rgb = [0.2, 0.36, 0.32];
  prism(m, r, low, base + 1.2, GRANITE, K.panels, 2.4, 1.2, CONCRETE); fill(m, r, low, base + 1.2);
  const hall = (u: number, v: number, w: number, d: number, y: number, h: number): void => { m.box(u, v, w, d, y, y + h, W, K.arches, 3.3, h, green); for (const e of [y + 0.25, y + h - 0.2]) m.box(u, v, w + 0.5, d + 0.5, e - 0.25, e + 0.25, WHITE, K.plain, 3, 3, WHITE, false); };
  hall(1, 0, 24, 20, base + 1.2, 6.5); hall(3, 0, 15, 15, base + 7.6, 6.4);
  // Закомары: полукруглые завершения стен.
  for (const [du, dv] of [[0, 1], [0, -1], [1, 0], [-1, 0]] as const) for (const k of [-4.9, 0, 4.9]) m.lathe(3 + (du ? du * 7.1 : k), dv ? dv * 7.1 : k, [[2.4, base + 13.8], [2.1, base + 15.1], [1.3, base + 16], [0.02, base + 16.3]], W, K.plain, 16);
  onion(m, 3, 0, base + 14, 4.2, 7, 5, 28, W, G); for (const u of [-2, 8]) for (const v of [-5, 5]) onion(m, u, v, base + 14, 1.9, 3.5, 3.2, 18, W, G);
  hall(-9.6, 0, 6.4, 6.4, base + 1.2, 11); hall(-9.6, 0, 5.2, 5.2, base + 12.2, 5.6); m.lathe(-9.6, 0, [[3.5, base + 17.8], [1.1, base + 22]], green, K.scales, 8, 10); onion(m, -9.6, 0, base + 21.4, 1.4, 2.8, 1.5, 14, W, G);
  const y0 = at(-14.6, 0); for (let i = 0; i < 6; i++) m.box(-12.9 - i * 0.28, 0, 0.3, 5.4, y0 - 1.5, base + 1.2 - (i * (base + 1.2 - y0)) / 6, CONCRETE, K.plain, 3, 3, CONCRETE);
  return m;
}

/** Жилой комплекс на Достык: сросшиеся башни в 9–20 этажей, выше всех средняя, под вальмовыми крышами. */
function koktem(ground: Ground): Modeller {
  const P = PLANS.koktem, { g, m, r, at, low, high } = site(ground, P.ring, 0.2), base = high - 2.5;
  prism(m, r, low, base + 5, GRANITE, K.plain, 3, 3, ROOF); windows(m, r, at, base + 4.6, DARK); ledge(m, r, 0.7, base + 4.6, base + 5.3, WHITE, 3); fill(m, r, low, base + 5);
  for (const [h, roof, q] of [...P.parts].sort((a, b) => a[0] - b[0])) {
    const p = g.ring(q), top = base + h + 3, slim = h > 66;
    if (slim) { prism(m, p, top - 8, top + 3, WHITE, K.panels, 1.5, 1.5, null); hip(m, p, top + 3, 5, [0.3, 0.38, 0.4]); continue; }
    prism(m, p, base + 5, top - 7, h > 50 ? SAND : [0.86, 0.8, 0.69], K.windows, 3.1, 3.3, null); prism(m, p, top - 7, top, h > 50 ? MARBLE : BRICK, K.windows, 3.1, 3.5, ROOF); ribs(m, p, 9.3, 1.1, 0.5, base + 5, top - 0.6, BRICK, 9); ledge(m, p, 0.5, top - 7.3, top - 6.7, WHITE, 3); ledge(m, p, 0.8, top - 0.5, top + 0.7, WHITE, 3);
    if (roof === 'hipped') hip(m, p, top + 0.6, 5.5, [0.3, 0.38, 0.4]);
    fill(m, p, base + 5, top);
  }
  if (P.doors[0]) portal(m, P.doors[0], at, base + 7, { accent: SAND, glass: SMOKE }, 'КӨКТЕМ', true);
  return m;
}

/** Архив: строгий шестиэтажный куб хранилища почти без окон и низкие светлые крылья. */
function archive(ground: Ground): Modeller {
  const P = PLANS.archive, { g, m, at, low, high } = site(ground, P.ring, 0.6), base = high - 1.6;
  for (const [h, , q] of P.parts) {
    const p = g.ring(q), top = base + h + 1.4; prism(m, p, low, base + 0.8, GRANITE, K.panels, 2.4, 1.2, null);
    if (h > 15) { prism(m, p, base + 0.8, top, STONE, K.panels, 2.5, 1.7, ROOF); ribs(m, p, 2.5, 0.7, 0.9, base + 0.8, top - 2, MARBLE, 8); ledge(m, p, 1, top - 2.2, top - 1.5, WHITE, 3); } else { prism(m, p, base + 0.8, top - 0.8, STONE, h > 8 ? K.windows : K.glass, 3, 3.5, null); prism(m, p, top - 0.8, top, MARBLE, K.panels, 2.4, 0.8, ROOF); ribs(m, p, 3, 0.4, 0.5, base + 0.8, top - 0.8, MARBLE, 9); }
    ledge(m, p, 0.6, top - 0.4, top + 0.5, WHITE, 3); fill(m, p, low, top);
  }
  if (P.doors[0]) portal(m, P.doors[0], at, base + 9, { accent: MARBLE, glass: BLUE }, 'МҰРАҒАТ', true);
  return m;
}

/** Деловой центр на Абая: стеклянная пластина в тринадцать этажей на двухэтажном основании. */
function slab(ground: Ground): Modeller {
  const P = PLANS.slab, { g, m, at, low, high } = site(ground, P.ring, 0.35), base = high - 1;
  for (const [h, , q] of P.parts) {
    const p = g.ring(q), top = base + h + 1; prism(m, p, low, base + 0.8, GRANITE, K.panels, 2.4, 1.2, null);
    if (h > 30) { prism(m, p, base + 0.8, top - 2.4, [0.24, 0.37, 0.46], K.glass, 1.5, 3.4, null); prism(m, p, top - 2.4, top + 1, WHITE, K.panels, 2, 1.7, ROOF); for (let y = base + 11; y < top - 3; y += 3.4) ledge(m, p, 0.12, y - 0.14, y + 0.14, STEEL, 3); ribs(m, p, 13.5, 1, 0.5, base + 0.8, top - 2.4, WHITE, 9); const [u, v] = middle(p); m.box(u, v, 12, 10, top, top + 4, STEEL, K.panels, 2, 1.4, ROOF); } else { prism(m, p, base + 0.8, top, BLUE, K.glass, 2.4, 4, ROOF); }
    ledge(m, p, 0.6, top - 0.5, top + 0.5, WHITE, 3); fill(m, p, low, top);
  }
  if (P.doors[0]) portal(m, P.doors[0], at, base + 9, { accent: WHITE, glass: BLUE }, 'БИЗНЕС ОРТАЛЫҒЫ', true);
  return m;
}

/** Гостиница у Достык: изломанный светлый корпус, узкие окна через простенок, стеклянный низ. */
function inn(ground: Ground): Modeller {
  const P = PLANS.inn, { g, m, at, low, high } = site(ground, P.ring, 0.45), base = high - 1.4;
  for (const [h, , q] of P.parts) {
    const p = g.ring(q), top = base + h + 1;
    prism(m, p, low, base + 5, SMOKE, K.glass, 2, 4, null); ledge(m, p, 0.5, base + 4.8, base + 5.5, WHITE, 3);
    if (h > 20) { prism(m, p, base + 5, top - 4, [0.87, 0.84, 0.78], K.windows, 2.5, 3.3, null); prism(m, p, top - 4, top, [0.36, 0.3, 0.27], K.glass, 2.5, 4, ROOF); ribs(m, p, 7.5, 1.2, 0.35, base + 5, top - 4, [0.44, 0.35, 0.3], 9); } else prism(m, p, base + 5, top, [0.44, 0.35, 0.3], K.panels, 2, 1, ROOF);
    ledge(m, p, 0.8, top - 0.5, top + 0.6, WHITE, 3); fill(m, p, low, top);
  }
  if (P.doors[0]) portal(m, P.doors[0], at, base + 6.4, { accent: [0.44, 0.35, 0.3], glass: SMOKE }, 'ҚОНАҚ ҮЙ', true);
  return m;
}

/** Аграрный университет: старый дворец науки в охре с белым портиком и крыльями под вальмовыми крышами. */
function agrarian(ground: Ground): Modeller {
  const P = PLANS.agrarian, { g, m, at, low, high } = site(ground, P.ring, 0.85), OCHRE: Rgb = [0.88, 0.72, 0.46], base = high - 3.4, tin: Rgb = [0.36, 0.42, 0.38];
  for (const [h, , q] of P.parts) {
    const p = g.ring(q), top = base + h + 2.4; prism(m, p, low, base + 1.2, GRANITE, K.panels, 2.4, 1.2, null); prism(m, p, base + 1.2, top - 1, OCHRE, K.windows, 3.2, (top - base - 2.2) / 3, null); prism(m, p, top - 1, top, WHITE, K.panels, 1.2, 1, ROOF);
    ribs(m, p, 6.4, 0.7, 0.28, base + 1.2, top - 1, WHITE, 7); ledge(m, p, 0.5, base + 5.4, base + 5.8, WHITE, 3); ledge(m, p, 0.9, top - 0.4, top + 0.3, WHITE, 2); fill(m, p, low, top); if (q.length === 4) hip(m, p, top + 0.3, 3.6, tin, 0.35);
  }
  // Портик: шесть колонн и фронтон к Абая.
  const d = P.doors[0]!, [x, z, nu, nv] = d, F = (a: number, o: number): P2 => [x - m.x - nv * a + nu * o, z - m.z + nu * a + nv * o], box = (a0: number, a1: number, o0: number, o1: number): P2[] => [F(a0, o0), F(a1, o0), F(a1, o1), F(a0, o1)], yard = at(...F(0, 9)), y = base + 1.2, top = base + 16.4;
  prism(m, box(-10, 10, -0.5, 4.6), low - 2, y, CONCRETE, K.panels, 2, 1, CONCRETE); fill(m, box(-10, 10, -0.5, 4.6), low - 2, y); const n = Math.max(1, Math.ceil((y - yard) / 0.17)); for (let i = 0; i < n; i++) prism(m, box(-8, 8, 4.6 + i * 0.32, 4.96 + i * 0.32), yard - 1, y - ((i + 1) * (y - yard)) / (n + 1), CONCRETE, K.plain, 3, 3, CONCRETE);
  for (let i = 0; i < 6; i++) column(m, ...F(-8.5 + i * 3.4, 3.5), 0.62, y, top, WHITE); prism(m, box(-10, 10, -0.4, 4.7), top, top + 1.8, WHITE, K.panels, 2, 0.9, ROOF); ledge(m, box(-10, 10, -0.4, 4.7), 0.5, top + 1.5, top + 2, WHITE, 3);
  const A = F(-10.3, 4.9), B = F(10.3, 4.9), C = F(-10.3, -1), D = F(10.3, -1), E = F(0, 4.9), H = F(0, -1), Y = top + 2, r3 = (q: P2, e: number) => [q[0], Y + e, q[1]] as const; m.quad(r3(A, 0), r3(B, 0), r3(E, 4), r3(E, 4), WHITE); m.quad(r3(B, 0), r3(A, 0), r3(E, 4), r3(E, 4), WHITE); m.quad(r3(B, 0), r3(D, 0), r3(H, 4), r3(E, 4), tin, K.steel); m.quad(r3(C, 0), r3(A, 0), r3(E, 4), r3(H, 4), tin, K.steel);
  for (const s of [-1, 0, 1]) prism(m, box(s * 5.2 - 1.3, s * 5.2 + 1.3, 0.05, 0.3), y, y + 5, DARK, K.shop, 2.6, 5, WHITE); const q = F(0, 4.9); m.sign('АГРАРЛЫҚ УНИВЕРСИТЕТ', q[0], top + 0.9, q[1], 15, 1.1, Math.atan2(nu, nv), '#6b4a1c');
  return m;
}

/** Чаша фонтана: борт, вода, каменное дно. Возвращает уровень воды. */
function basin(m: Modeller, r: number, low: number, y: number, seg = 48): number {
  m.lathe(0, 0, [[r + 0.5, low], [r + 0.5, y + 0.5], [r, y + 0.5], [r, y]], GRANITE, K.panels, seg, seg); m.lathe(0, 0, [[r, y + 0.3], [0.05, y + 0.3]], WATER, K.ice, seg); m.pillar(0, 0, r + 0.5, low, y + 0.4);
  return y + 0.3;
}
/** Струя дугой: от точки a в сторону (du, dv) на d метров, высота h. */
function jet(m: Modeller, u: number, v: number, y: number, du: number, dv: number, d: number, h: number, w = 0.09): void {
  let a = [u, y, v] as readonly [number, number, number];
  for (let i = 1; i <= 7; i++) { const t = i / 7, b = [u + du * d * t, y + 4 * h * t * (1 - t), v + dv * d * t] as const; m.beam(a, b, w * (1 + t * 0.9), FOAM, K.plain); a = b; }
}
/** Семь рек: семь каменных желобов сходятся к середине, из каждого бьёт струя. */
function rivers(ground: Ground, x: number, z: number): Modeller {
  const m = new Modeller(x, z); m.flood = 0.8; const y = 0.5, w = basin(m, 5.4, -1.5, y);
  m.lathe(0, 0, [[1.7, 0], [1.5, w + 0.9], [1.9, w + 1.1], [1.9, w + 1.4], [0.1, w + 1.3]], GRANITE, K.panels, 28, 14); m.lathe(0, 0, [[0.9, w + 1.2], [0.6, w + 2.6], [1.5, w + 3.1], [1.5, w + 3.3], [0.05, w + 3.2]], MARBLE, K.plain, 24);
  for (let i = 0; i < 7; i++) { const a = (i / 7) * TAU, c = Math.cos(a), s = Math.sin(a), P = (d: number, k: number): P2 => [c * d - s * k, s * d + c * k]; prism(m, [P(2.8, -0.32), P(5.5, -0.5), P(5.5, 0.5), P(2.8, 0.32)], -0.5, w + 0.75, GRANITE, K.plain, 3, 3, WATER); m.lathe(...P(5.1, 0), [[0.42, w + 0.7], [0.48, w + 1.5], [0.28, w + 1.7], [0.02, w + 1.75]], MARBLE, K.plain, 14); jet(m, ...P(4.7, 0), w + 1.5, -c, -s, 3.2, 2.2); jet(m, c * 1.3, s * 1.3, w + 3.2, c, s, 1.7, 0.8, 0.05); }
  jet(m, 0, 0, w + 3.2, 0.02, 0, 1, 2.4, 0.13); void ground;
  return m;
}
/** Двадцатиметровая решётчатая башня на четырёх изогнутых ногах. */
function spire(): Modeller {
  const m = new Modeller(ART[1].x, ART[1].z, 0.09), iron: Rgb = [0.42, 0.33, 0.26], half = (y: number): number => 0.16 + 3.9 * Math.exp(-y / 5.2) * (1 - y / 21), K4 = [[-1, -1], [1, -1], [1, 1], [-1, 1]] as const, P = (k: number, y: number) => { const q = K4[k % 4]!, h = half(y); return [q[0] * h, y, q[1] * h] as const; }; m.flood = 1;
  for (const [u, v] of K4) m.box(u * half(0), v * half(0), 1.3, 1.3, -1, 0.5, CONCRETE, K.plain, 3, 3, CONCRETE);
  const Y = [0.4, 2, 3.8, 5.4, 7, 8.6, 10.2, 11.8, 13.4, 15, 16.6, 18];
  for (let i = 0; i + 1 < Y.length; i++) for (let k = 0; k < 4; k++) { const a = Y[i]!, b = Y[i + 1]!, t = 0.22 - i * 0.012; m.beam(P(k, a), P(k, b), t, iron); if (i > 1) { m.beam(P(k, a), P(k + 1, b), 0.07, iron); m.beam(P(k + 1, a), P(k, b), 0.07, iron); m.beam(P(k, b), P(k + 1, b), 0.08, iron); } }
  for (let k = 0; k < 4; k++) { const a = P(k, 0.8), b = P(k + 1, 0.8), n = 8, arc = (t: number) => [a[0] + (b[0] - a[0]) * t, 0.8 + 2.7 * Math.sin(Math.PI * t) ** 0.7, a[2] + (b[2] - a[2]) * t] as const; for (let i = 0; i < n; i++) m.beam(arc(i / n), arc((i + 1) / n), 0.1, iron); }
  for (const y of [3.8, 8.6]) { const h = half(y) + 0.35; m.box(0, 0, h * 2, h * 2, y - 0.12, y + 0.14, iron, K.steel, 3, 3, iron, false); for (const k of [0, 1, 2, 3]) { const p = K4[k]!, q = K4[(k + 1) % 4]!; m.beam([p[0] * h, y + 0.8, p[1] * h], [q[0] * h, y + 0.8, q[1] * h], 0.05, iron); } }
  m.box(0, 0, 0.9, 0.9, 17.7, 18.5, iron, K.steel, 3, 3, iron, false); m.beam([0, 18, 0], [0, 20.3, 0], 0.09, iron); for (const [u, v] of K4) m.pillar(u * half(1), v * half(1), 0.5, 0, 3.5);
  return m;
}
/** Красные фигуры в рост выше человека. */
function crowd(): Modeller { const m = new Modeller(ART[2].x, ART[2].z), red: Rgb = [0.72, 0.1, 0.07]; m.box(0, 0, 5.4, 3, -1, 0.25, CONCRETE, K.plain, 3, 3, CONCRETE); for (const [u, v, h, f] of [[-1.7, 0.2, 2.7, 0.3], [-0.5, -0.5, 3.1, -0.2], [0.7, 0.4, 2.5, 0.1], [1.8, -0.2, 2.9, -0.5]] as const) { figure(m, u, v, 0.25, h, f + Math.PI, red); m.pillar(u, v, 0.35, 0, h); } return m; }
/** Яблоко на колёсах: апорт размером с небольшую машину. */
function apple(): Modeller {
  const m = new Modeller(ART[3].x, ART[3].z, 0.1), red: Rgb = [0.66, 0.09, 0.06], line: P2[] = [[0.1, 0.45], [0.62, 0.42], [1.05, 0.72], [1.3, 1.25], [1.28, 1.75], [1, 2.15], [0.55, 2.28], [0.2, 2.16], [0.03, 2]];
  m.lathe(0, 0, line, [red, red, red, red, [0.72, 0.16, 0.06], [0.78, 0.36, 0.1], [0.7, 0.4, 0.14], [0.4, 0.3, 0.12]] as Rgb[], K.plain, 28); m.beam([0, 2, 0], [0.16, 2.75, 0.06], 0.09, [0.3, 0.2, 0.12], K.plain); m.quad([0.14, 2.6, 0], [0.9, 2.95, 0.3], [1.1, 2.9, -0.1], [0.5, 2.6, -0.2], [0.2, 0.45, 0.12]); m.quad([0.5, 2.6, -0.2], [1.1, 2.9, -0.1], [0.9, 2.95, 0.3], [0.14, 2.6, 0], [0.2, 0.45, 0.12]);
  for (const u of [-1, 1]) for (const v of [-0.85, 0.85]) { disc(m, u * 1.16, 0.4, v, 0.4, u, 0, DARK, K.plain); disc(m, u * 1.19, 0.4, v, 0.24, u, 0, STEEL, K.steel); disc(m, u * 0.9, 0.4, v, 0.4, -u, 0, DARK, K.plain); }
  for (const u of [-0.5, 0.5]) disc(m, u, 1.1, 1.24, 0.17, 0, 1, FOAM, K.glass); m.box(0, 0, 3.6, 3.2, -1, 0.02, CONCRETE, K.plain, 3, 3, CONCRETE); m.pillar(0, 0, 1.3, 0, 2.3);
  return m;
}

export function buildAvenues(ground: Ground): TowerPart[] {
  const one = (name: string, model: Modeller, far: number): TowerPart => ({ name, model, far });
  return [
    one('Дворец бракосочетания', wedding(ground), 2200), one('театр Лермонтова', lermontov(ground), 2500), one('театр на Достык', stage(ground), 4000), one('Университет исламской культуры', nur(ground), 3000), one('минарет', minaret(ground), 3000), one('храм Петра и Павла', peter(ground), 3000),
    one('дом на Достык', koktem(ground), 5000), one('архив', archive(ground), 2600), one('деловой центр на Абая', slab(ground), 4000), one('гостиница на Достык', inn(ground), 3500), one('Аграрный университет', agrarian(ground), 2600),
    one(ART[0].name, rivers(ground, ART[0].x, ART[0].z), 700), one(ART[1].name, spire(), 1100), one(ART[2].name, crowd(), 400), one(ART[3].name, apple(), 350),
  ];
}
