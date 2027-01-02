import { PLANS, type P2 } from './bigPlans';
import { site } from './civic';
import { portal } from './malls';
import { FINISH as K, Modeller, type Rgb } from './modeller';
import { SQUARE, squareAt } from './squarePlan';
import { ledge, ribs } from './squares';
import { fill, middle, prism, WHITE, type TowerPart } from './towers';

/**
 * Узнаваемые места улицы Тимирязева: Центральный музей, телецентр, КазНУ, арки выставочного центра, Ботанический сад, сквер.
 * Контуры, части, купола и этажи из OpenStreetMap, материалы по описаниям в статьях: с фотографиями не сверялось.
 */
type Ground = (x: number, z: number) => number;
type P3 = readonly [number, number, number];
const TAU = Math.PI * 2, CREAM: Rgb = [0.89, 0.85, 0.76], SHELL: Rgb = [0.86, 0.77, 0.6], MARBLE: Rgb = [0.92, 0.91, 0.88], CONCRETE: Rgb = [0.7, 0.69, 0.65], GRANITE: Rgb = [0.5, 0.45, 0.42], ROOF: Rgb = [0.56, 0.57, 0.57];
const BLUE: Rgb = [0.26, 0.4, 0.54], DOME: Rgb = [0.12, 0.47, 0.68], TURQUOISE: Rgb = [0.2, 0.62, 0.64], GOLD: Rgb = [0.95, 0.72, 0.3], ALU: Rgb = [0.8, 0.82, 0.84], WOOD: Rgb = [0.66, 0.48, 0.32], DARK: Rgb = [0.2, 0.21, 0.23], WATER: Rgb = [0.2, 0.34, 0.36];

/** Купол с рёбрами: поясок, мозаичная чаша, шпиль. */
export function cupola(m: Modeller, u: number, v: number, r: number, y: number, col: Rgb, seg: number): void {
  const n = 8, line: P2[] = Array.from({ length: n + 1 }, (_, i) => { const t = (i / n) * (Math.PI / 2); return [Math.max(0.01, r * Math.cos(t) ** 0.85), y + 0.5 + r * 0.92 * Math.sin(t)] as const; });
  m.lathe(u, v, [[r + 0.35, y - 0.4], [r + 0.35, y + 0.5], [r, y + 0.5]], WHITE, K.plain, seg); m.lathe(u, v, line, col, K.panels, seg, seg);
  const top = y + 0.5 + r * 0.92; m.lathe(u, v, [[r * 0.07 + 0.05, top - 0.2], [r * 0.05 + 0.04, top + r * 0.16], [0.01, top + r * 0.3 + 0.4]], GOLD, K.gold, 10);
}

/** Музей: низкий светлый корпус с рядами высоких арок, восемь башенок по углам и большой купол, все голубые. */
function museum(ground: Ground): Modeller {
  const P = PLANS.csm, { g, m, r, low, high } = site(ground, P.ring, 0.85), base = high - 0.6, top = base + 12.5;
  prism(m, r, low, base + 1.2, GRANITE, K.panels, 2.4, 1.2, null); prism(m, r, base + 1.2, base + 9.2, CREAM, K.arches, 3.2, 8, null); prism(m, r, base + 9.2, top, MARBLE, K.panels, 1.6, 1.65, ROOF);
  ribs(m, r, 3.2, 0.5, 0.7, base + 1.2, base + 9.2, MARBLE, 9); ledge(m, r, 0.9, base + 9, base + 9.6, WHITE, 3); ledge(m, r, 0.6, top - 0.5, top + 0.5, WHITE, 3); fill(m, r, low, top);
  for (const [h, , q] of P.parts) {
    const c = g.ring(q), [u, v] = middle(c), d = Math.max(...c.map((e) => Math.hypot(e[0] - u, e[1] - v)));
    if (h > 20) { m.lathe(u, v, [[d * 0.92, top - 0.5], [d * 0.92, top + 3.4]], CREAM, K.arches, 48, 36); m.lathe(u, v, [[d * 0.98, top + 3.4], [d * 0.98, top + 4.6], [d * 0.9, top + 4.6]], GOLD, K.panels, 48, 60); cupola(m, u, v, d * 0.9, top + 4.6, DOME, 48); m.pillar(u, v, d * 0.9, top, top + 9); }
    else { m.lathe(u, v, [[d, low], [d, top + 2]], MARBLE, K.panels, 20, 10); for (let i = 0; i < 8; i++) { const t = (i / 8) * TAU; m.beam([u + Math.cos(t) * d, base, v + Math.sin(t) * d], [u + Math.cos(t) * d, top + 2, v + Math.sin(t) * d], 0.3, CREAM, K.plain); } cupola(m, u, v, d, top + 2.2, DOME, 20); m.pillar(u, v, d, low, top + 2); }
  }
  const door = P.doors[0]; if (door) portal(m, door, (u, v) => ground(m.x + u, m.z + v) - ground(m.x, m.z) + 0.12, base + 8.6, { accent: MARBLE, glass: BLUE }, 'МЕМЛЕКЕТТІК МУЗЕЙ', true);
  return m;
}

/** Телецентр: пять этажей почти целиком за тёмным стеклом, белые пояса перекрытий и антенны на крыше. */
function studios(ground: Ground): Modeller {
  const P = PLANS.tv, { g, m, r, at, low, high } = site(ground, P.ring, 0.45), base = high - 1.6;
  for (const [h, , q] of P.parts) {
    const p = g.ring(q), top = base + h + 1, n = Math.max(1, Math.round(h / 3.6));
    prism(m, p, low, base + 0.6, GRANITE, K.panels, 2.4, 1.2, null); prism(m, p, base + 0.6, top, BLUE, K.glass, 1.8, h / n, ROOF); for (let i = 1; i < n; i++) ledge(m, p, 0.14, base + 0.6 + (i * h) / n - 0.25, base + 0.6 + (i * h) / n + 0.25, ALU, 3);
    ledge(m, p, 0.7, top - 0.6, top + 0.8, WHITE, 3);
  }
  // Дом стоит под углом к сетке карты: одно тело по стенам, выступ к северу отдельно.
  m.block(-66.7 - m.x, 3048.4 - m.z, 74, 53, low, base + 19, 0.085); m.block(-63 - m.x, 3076 - m.z, 48, 5, low, base + 15, 0.085);
  const [u, v] = middle(r), y = base + 15; m.box(u, v, 20, 14, y - 3, y + 3.4, ALU, K.panels, 2.4, 1.6, ROOF); m.beam([u, y + 3, v], [u, y + 21, v], 0.5, WHITE); for (let i = 0; i < 4; i++) m.beam([u - 1.6, y + 9 + i * 3, v], [u + 1.6, y + 9 + i * 3, v], 0.16, [0.8, 0.2, 0.15]);
  for (const s of [-1, 1]) m.lathe(u + s * 6, v + 3, [[0.3, y + 3.4], [0.3, y + 5], [2.6, y + 6.6]], WHITE, K.steel, 18);
  if (P.doors[0]) portal(m, P.doors[0], at, base + 9, { accent: ALU, glass: BLUE }, 'ТЕЛЕОРТАЛЫҚ', true);
  return m;
}

/** Ректорат КазНУ: пластина выше 70 м в солнцезащитных рёбрах над кольцом учебных корпусов. */
function rectorate(ground: Ground): Modeller {
  const P = PLANS.rector, { g, m, at, low, high } = site(ground, P.ring, 0.65), base = high - 1.4;
  for (const [h, , q] of P.parts) {
    const p = g.ring(q), tall = h > 40, top = base + (tall ? h * 1.13 : h);
    prism(m, p, low, base + 0.9, GRANITE, K.panels, 2.4, 1.2, null);
    if (tall) {
      prism(m, p, base + 0.9, top - 5, BLUE, K.glass, 1.6, 3.7, null); prism(m, p, top - 5, top, MARBLE, K.panels, 1.7, 2.5, ROOF); ribs(m, p, 1.6, 0.34, 0.75, base + 6, top - 5, MARBLE, 2.5);
      for (let y = base + 9.6; y < top - 6; y += 3.7) ledge(m, p, 0.55, y - 0.16, y + 0.16, MARBLE, 2.5); ledge(m, p, 1.1, top - 5.3, top - 4.5, GOLD, 2.5); ledge(m, p, 1, top - 0.6, top + 0.8, WHITE, 2.5);
    } else { prism(m, p, base + 0.9, top - 1, h > 12 ? CREAM : BLUE, h > 12 ? K.windows : K.glass, 3, 3.5, null); prism(m, p, top - 1, top, MARBLE, K.panels, 2.4, 1, ROOF); if (h > 12) ribs(m, p, 3, 0.4, 0.7, base + 0.9, top - 1, MARBLE, 9); ledge(m, p, 0.6, top - 0.4, top + 0.5, WHITE, 3); }
    fill(m, p, low, top);
  }
  if (P.doors[0]) portal(m, P.doors[0], at, base + 8, { accent: MARBLE, glass: BLUE }, 'ӘЛ-ФАРАБИ УНИВЕРСИТЕТІ', true);
  return m;
}

/** Дворец студентов: восьмигранник из ракушечника, на четырёх широких сторонах стрельчатые ниши. */
function students(ground: Ground): Modeller {
  const P = PLANS.students, { m, r, at, low, high } = site(ground, P.ring, 0.8), base = high - 0.4, top = base + 16;
  prism(m, r, low, base + 1, GRANITE, K.panels, 2.4, 1.2, null); prism(m, r, base + 1, top, SHELL, K.panels, 1.8, 0.9, ROOF); fill(m, r, low, top);
  const n = r.length, area = r.reduce((s, p, i) => { const q = r[(i + 1) % n]!; return s + p[0] * q[1] - q[0] * p[1]; }, 0), o = area > 0 ? 1 : -1;
  r.forEach((p, i) => {
    const q = r[(i + 1) % n]!, l = Math.hypot(q[0] - p[0], q[1] - p[1]); if (l < 8) return;
    const du = (q[0] - p[0]) / l, dv = (q[1] - p[1]) / l, nu = dv * o, nv = -du * o, k = Math.max(2, Math.round((l - 3) / 4.6)), w = (l - 3) / k;
    for (let j = 0; j < k; j++) niche(m, [p[0] + du * (1.5 + (j + 0.5) * w), p[1] + dv * (1.5 + (j + 0.5) * w)], du, dv, nu, nv, w * 0.5, base + 1.2, base + 8.6, base + 12.4, SHELL, BLUE, 1.1, o > 0);
  });
  ledge(m, r, 1.5, top - 2.2, top - 1.5, [0.93, 0.87, 0.73], 3); ledge(m, r, 0.9, top - 0.4, top + 0.6, WHITE, 3);
  // Зал и сцена поднимаются над кровлей меньшим восьмигранником.
  const inner = r.map((p) => [p[0] * 0.6, p[1] * 0.6] as P2); prism(m, inner, top, top + 6.5, SHELL, K.panels, 1.8, 1.6, ROOF); ledge(m, inner, 0.8, top + 5.8, top + 7, [0.93, 0.87, 0.73], 3); fill(m, inner, top, top + 6.5);
  if (P.doors[0]) portal(m, P.doors[0], at, base + 7.2, { accent: SHELL, glass: BLUE }, 'СТУДЕНТТЕР САРАЙЫ', true);
  return m;
}
/** Стрельчатая линия: доля пути поперёк проёма и подъём 0…1. */
const LANCET: readonly P2[] = Array.from({ length: 13 }, (_, i) => { const x = i / 6 - 1, a = Math.abs(x); return [x, Math.sqrt(Math.max(0, 1 - ((a + 1) / 2) ** 2)) / Math.sqrt(0.75)] as const; });
/** Стрельчатая ниша в стене: стекло и выступающая рама. */
function niche(m: Modeller, c: P2, du: number, dv: number, nu: number, nv: number, half: number, y0: number, spring: number, tip: number, frame: Rgb, glass: Rgb, out: number, flip: boolean): void {
  const P = (x: number, y: number, o: number): P3 => [c[0] + du * x + nu * o, y, c[1] + dv * x + nv * o], put = (a: P3, b: P3, d: P3, e: P3, col: Rgb, kind: number, uv: readonly [number, number, number, number]): void => (flip ? m.quad(b, a, e, d, col, kind, uv[2], uv[1], uv[0], uv[3]) : m.quad(a, b, d, e, col, kind, ...uv));
  const inner = half * 0.76, rise = tip - spring;
  put(P(-inner, y0, 0.06), P(inner, y0, 0.06), P(inner, spring, 0.06), P(-inner, spring, 0.06), glass, K.glass, [0, 0, 2, 3]);
  for (let i = 0; i + 1 < LANCET.length; i++) {
    const [xa, ha] = LANCET[i]!, [xb, hb] = LANCET[i + 1]!, a = P(xa * inner, spring + ha * rise, 0.06), b = P(xb * inner, spring + hb * rise, 0.06);
    put(P(xa * inner, spring, 0.06), P(xb * inner, spring, 0.06), b, a, glass, K.plain, [0, 0, 1, 1]);
    const A = P(xa * inner, spring + ha * rise, out), B = P(xb * inner, spring + hb * rise, out), top = tip + 0.9; put(A, B, P(xb * half, top, out), P(xa * half, top, out), frame, K.panels, [0, 0, 1, 1]); put(a, b, B, A, frame, K.plain, [0, 0, 1, 1]);
  }
  for (const s of [-1, 1]) { const e = s * (half + inner) * 0.5, w = half - inner, q = P(e, y0, out / 2); m.prism([[q[0] - (du * w) / 2 - (nu * out) / 2, q[2] - (dv * w) / 2 - (nv * out) / 2], [q[0] + (du * w) / 2 - (nu * out) / 2, q[2] + (dv * w) / 2 - (nv * out) / 2], [q[0] + (du * w) / 2 + (nu * out) / 2, q[2] + (dv * w) / 2 + (nv * out) / 2], [q[0] - (du * w) / 2 + (nu * out) / 2, q[2] - (dv * w) / 2 + (nv * out) / 2]], y0 - 1, spring, frame, K.panels, 1, 1.2, null); }
}

/** Арки выставочного центра: каменные опоры, на них стрельчатые арки в листах алюминия. */
function arches(ground: Ground): Modeller {
  const a: P2 = [-3028, 4112], b: P2 = [-2980, 4107.5], L = Math.hypot(b[0] - a[0], b[1] - a[1]), m = new Modeller((a[0] + b[0]) / 2, (a[1] + b[1]) / 2, -Math.atan2(b[1] - a[1], b[0] - a[0])), y0 = ground(m.x, m.z); m.flood = 0.9;
  const n = 5, w = L / n, D = 1.9, at = (u: number): number => { const [x, z] = m.at(u, 0); return ground(x, z) - y0 + 0.12; }, hi = Math.max(at(-L / 2), at(0), at(L / 2)), spring = hi + 5.2, tip = hi + 12.6;
  for (let i = 0; i <= n; i++) { const u = -L / 2 + i * w; m.box(u, 0, 2.3, D * 2 + 0.6, at(u) - 1.5, at(u) + 1, GRANITE, K.panels, 1.2, 1.2, GRANITE); m.box(u, 0, 1.7, D * 2, at(u), spring, CONCRETE, K.panels, 1.7, 1.1, CONCRETE); }
  for (let i = 0; i < n; i++) {
    const c = -L / 2 + (i + 0.5) * w, ri = w / 2 - 0.85, ro = w / 2, I = (k: number, v: number): P3 => [c + LANCET[k]![0] * ri, spring + LANCET[k]![1] * (tip - spring), v], O = (k: number, v: number): P3 => [c + LANCET[k]![0] * ro, spring + LANCET[k]![1] * (tip - spring) + 1.5, v];
    for (let k = 0; k + 1 < LANCET.length; k++) {
      m.quad(I(k, D), I(k + 1, D), O(k + 1, D), O(k, D), ALU, K.panels); m.quad(I(k + 1, -D), I(k, -D), O(k, -D), O(k + 1, -D), ALU, K.panels);
      m.quad(I(k + 1, D), I(k, D), I(k, -D), I(k + 1, -D), ALU, K.steel, 0, 0, 1, 3); m.quad(O(k, D), O(k + 1, D), O(k + 1, -D), O(k, -D), ALU, K.steel, 0, 0, 1, 3);
    }
  }
  return m;
}

/** Дом приёмов: восточный дворец с круглым залом под бирюзовым куполом. */
function reception(ground: Ground): Modeller {
  const P = PLANS.reception, { g, m, at, low, high } = site(ground, P.ring, 0.8), base = high - 1;
  for (const [h, roof, q] of P.parts) {
    const p = g.ring(q), top = base + h; if (roof === 'round') { const [u, v] = middle(p), d = Math.max(...p.map((e) => Math.hypot(e[0] - u, e[1] - v))); m.lathe(u, v, [[d, low], [d, base + 15]], CREAM, K.arches, 32, 12); cupola(m, u, v, d, base + 15, TURQUOISE, 32); m.pillar(u, v, d, low, base + 16); continue; }
    prism(m, p, low, base + 0.8, GRANITE, K.panels, 2.4, 1.2, null); prism(m, p, base + 0.8, top - 0.8, CREAM, K.arches, 3, 4, null); prism(m, p, top - 0.8, top, WHITE, K.plain, 3, 3, ROOF); ledge(m, p, 0.6, top - 0.9, top - 0.4, GOLD, 3); ledge(m, p, 0.5, top - 0.2, top + 0.5, WHITE, 3); fill(m, p, low, top);
  }
  if (P.doors[0]) portal(m, P.doors[0], at, base + 5.4, { accent: MARBLE, glass: BLUE }, 'ҚАБЫЛДАУ ҮЙІ', true);
  return m;
}

/** Вход в Ботанический сад: стеклянный павильон под широкой плоской крышей на деревянных рёбрах. */
function garden(ground: Ground, P: (typeof PLANS)['north' | 'west'], title: string): Modeller {
  const { m, r, low, high } = site(ground, P.ring, 0.5), base = high - 0.3, top = base + 4.4;
  prism(m, r, low, base + 0.25, CONCRETE, K.panels, 2, 1, null); prism(m, r, base + 0.25, top, [0.4, 0.5, 0.5], K.shop, 2.2, 4.2, null); ribs(m, r, 1.1, 0.12, 0.45, base + 0.25, top, WOOD, 3);
  ledge(m, r, 2, top, top + 0.75, WHITE, 1.5); m.prism([...r], top, top + 0.75, WHITE, K.plain, 3, 3, [0.32, 0.42, 0.24], K.lawn); fill(m, r, low, top + 0.7);
  const d = P.doors[0]; if (d) { const [x, z, nu, nv] = d, u = x - m.x + nu * 2.1, v = z - m.z + nv * 2.1, turn = Math.atan2(nu, nv); m.sign(title, u, top + 1.35, v, 11, 1.1, turn, '#2f5d34', ''); }
  return m;
}

/** Сквер на месте резиденции: овальный пруд в гранитном берегу, дорожки, скамейки и обломок стены за стеклом. */
function square(ground: Ground): Modeller {
  const { x, z, a, b, path } = SQUARE, m = new Modeller(x, z), y0 = ground(x, z), g = (p: P2): number => ground(p[0], p[1]) - y0, loc = (p: P2): P2 => [p[0] - x, p[1] - z], N = 56, e = (i: number, k: number): P2 => { const t = (i / N) * TAU; return squareAt(Math.cos(t) * (a + k), Math.sin(t) * (b + k)); };
  m.flood = 0.35; let level = -9; for (let i = 0; i < N; i++) level = Math.max(level, g(e(i, 0.6))); level += 0.12;
  const basin = Array.from({ length: N }, (_, i) => loc(e(i, 0))); m.prism(basin, level - 3, level, WATER, K.plain, 3, 3, WATER, K.steel);
  const pave: Rgb = [0.66, 0.63, 0.58], on = (p: P2): P3 => { const q = loc(p); return [q[0], g(p) + 0.17, q[1]]; };
  for (let i = 0; i < N; i++) {
    const A = loc(e(i, 0)), B = loc(e(i + 1, 0)), C = loc(e(i + 1, 0.7)), E = loc(e(i, 0.7)), h = level + 0.35; m.quad([B[0], h, B[1]], [A[0], h, A[1]], [E[0], h, E[1]], [C[0], h, C[1]], GRANITE); m.quad([A[0], level - 0.1, A[1]], [B[0], level - 0.1, B[1]], [B[0], h, B[1]], [A[0], h, A[1]], GRANITE); m.quad([C[0], level - 4, C[1]], [E[0], level - 4, E[1]], [E[0], h, E[1]], [C[0], h, C[1]], GRANITE);
    m.quad(on(e(i, 0.7 + path)), on(e(i + 1, 0.7 + path)), on(e(i + 1, 0.7)), on(e(i, 0.7)), pave, K.panels, 0, 0, 2, 2);
    if (i % 2 === 0) { const c = loc(e(i + 1, 0.35)), q = loc(e(i + 2, 0.35)), s = loc(e(i, 0.35)); m.block(c[0], c[1], 0.8, Math.hypot(q[0] - s[0], q[1] - s[1]), level - 3, h, Math.atan2(q[0] - s[0], q[1] - s[1])); }
  }
  m.block(0, 0, b * 2.4, b * 1.5, level - 2, level - 0.02);
  // Дорожки к четырём сторонам.
  for (const [du, dv, from, to] of [[1, 0, a + path, SQUARE.long], [-1, 0, a + path, SQUARE.long], [0, 1, b + path, SQUARE.wide], [0, -1, b + path, SQUARE.wide]] as const) for (let s = from; s < to; s += 2) { const f = Math.min(to, s + 2), q = (t: number, o: number): P3 => on(squareAt(du * t - dv * o, dv * t + du * o)); m.quad(q(s, -path / 2), q(s, path / 2), q(f, path / 2), q(f, -path / 2), pave, K.panels, 0, 0, 2, 1); }
  for (let i = 3; i < N; i += 7) { const p = e(i, path + 1.6), q = loc(p), y = g(p), t = Math.atan2(q[0], q[1]), n: P2 = [Math.sin(t), Math.cos(t)], F = (s: number, o: number): P2 => [q[0] + n[1] * s + n[0] * o, q[1] - n[0] * s + n[1] * o]; prism(m, [F(-1, -0.25), F(1, -0.25), F(1, 0.25), F(-1, 0.25)], y - 0.2, y + 0.5, WOOD, K.plain, 1, 1, WOOD); m.block(q[0], q[1], 2, 0.5, y - 0.2, y + 0.5, t); }
  const w = squareAt(-30, 9), q = loc(w), y = g(w); m.box(q[0], q[1], 6, 0.7, y - 0.6, y + 2.6, MARBLE, K.panels, 1.5, 0.9, MARBLE); m.box(q[0] + 1.6, q[1], 2.2, 0.7, y + 2.6, y + 3.5, MARBLE, K.panels, 1.5, 0.9, MARBLE); for (const s of [-1, 1]) m.box(q[0], q[1] + s * 1.5, 7.2, 0.06, y - 0.3, y + 2.2, [0.5, 0.62, 0.62], K.glass, 1.8, 2.4, DARK);
  return m;
}

export function buildTimiryazev(ground: Ground): TowerPart[] {
  const one = (name: string, model: Modeller, far: number): TowerPart => ({ name, model, far });
  return [
    one('Центральный музей', museum(ground), 3500), one('телецентр', studios(ground), 2600), one('ректорат КазНУ', rectorate(ground), 6000), one('Дворец студентов', students(ground), 2800),
    one('арки выставочного центра', arches(ground), 1800), one('Дом приёмов', reception(ground), 2200), one('Ботанический сад, северный вход', garden(ground, PLANS.north, 'БОТАНИКАЛЫҚ БАҚ'), 1200), one('Ботанический сад, западный вход', garden(ground, PLANS.west, 'БОТАНИКАЛЫҚ БАҚ'), 1200), one('сквер с прудом', square(ground), 900),
  ];
}
