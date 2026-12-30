import { BILLBOARDS, METRO, PLANS, type P2 } from './bigPlans';
import { dome, portal, windows } from './malls';
import { FINISH as K, Modeller, type Rgb } from './modeller';
import { column, disc, ledge, ribs, sides } from './squares';
import { fill, Group, middle, prism, WHITE, type TowerPart } from './towers';

/**
 * Узнаваемые здания Абая, Достык и Аль-Фараби, павильоны метро и щиты у дорог. Контуры, части и высоты из OpenStreetMap,
 * отделка по описаниям: с фотографиями не сверялась.
 */
type Ground = (x: number, z: number) => number;
const STONE: Rgb = [0.84, 0.81, 0.73], MARBLE: Rgb = [0.92, 0.91, 0.88], CONCRETE: Rgb = [0.68, 0.67, 0.63], ROOF: Rgb = [0.55, 0.56, 0.56], STEEL: Rgb = [0.6, 0.63, 0.66], DARK: Rgb = [0.2, 0.21, 0.23], BLUE: Rgb = [0.3, 0.42, 0.54], TEAL: Rgb = [0.32, 0.47, 0.5], SKY: Rgb = [0.16, 0.5, 0.72], GOLD: Rgb = [0.95, 0.72, 0.3];
const TAU = Math.PI * 2;

/** Место здания: сетка, высоты земли в своих осях, самая низкая точка под контуром. */
export function site(ground: Ground, ring: readonly P2[], flood: number): { g: Group; m: Modeller; r: P2[]; at: (u: number, v: number) => number; low: number; high: number } {
  const c = middle(ring), g = new Group(c[0], c[1], ground, flood), { m } = g, r = g.ring(ring), y0 = ground(m.x, m.z), at = (u: number, v: number): number => ground(m.x + u, m.z + v) - y0 + 0.12, h = r.map((p) => at(p[0], p[1]));
  return { g, m, r, at, low: Math.min(...h) - 1.5, high: Math.max(...h) };
}
/** Точка контура на луче из середины под углом a. */
const reach = (r: readonly P2[], a: number): number => {
  const du = Math.cos(a), dv = Math.sin(a);
  let best = 0;
  r.forEach((p, i) => { const q = r[(i + 1) % r.length]!, eu = q[0] - p[0], ev = q[1] - p[1], k = du * ev - dv * eu; if (Math.abs(k) < 1e-6) return; const t = (p[0] * ev - p[1] * eu) / k, s = (p[0] * dv - p[1] * du) / k; if (t > 0 && s >= -0.001 && s <= 1.001) best = Math.max(best, t); });
  return best;
};

/** Центральный стадион: чаша трибун, поле с дорожкой, навес над западной стороной, четыре мачты света. */
function stadium(ground: Ground): Modeller {
  const P = PLANS.stadium, { g, m, r, at, low } = site(ground, P.ring, 0.25), hole = g.ring(P.hole), N = 72, H = 12.5;
  // Поле ровное, земля под ним идёт в гору: пол по самой высокой точке.
  const y = Math.max(...hole.map((p) => at(p[0], p[1]))) + 0.1, top = y + H, ang = (i: number) => (i / N) * TAU, out = Array.from({ length: N + 1 }, (_, i) => reach(r, ang(i))), inn = Array.from({ length: N + 1 }, (_, i) => reach(hole, ang(i)));
  const at3 = (i: number, k: number, h: number) => { const d = inn[i]! + (out[i]! - inn[i]!) * k; return [Math.cos(ang(i)) * d, h, Math.sin(ang(i)) * d] as const; }, flat = (i: number, k: number): P2 => { const q = at3(i, k, 0); return [q[0], q[2]]; };
  const seat: readonly Rgb[] = [[0.12, 0.36, 0.62], [0.9, 0.74, 0.2]];
  for (let i = 0; i < N; i++) {
    const j = i + 1, len = Math.hypot(flat(j, 1)[0] - flat(i, 1)[0], flat(j, 1)[1] - flat(i, 1)[1]), aisle = i % 6 === 0, col = aisle ? CONCRETE : seat[Math.floor(i / 6) % 2 ? 0 : i % 6 === 3 ? 1 : 0]!, kind = aisle ? K.steps : K.seats, n = Math.round(len / 0.6);
    // Снаружи: аркада в два яруса и пояс сверху.
    m.quad(at3(i, 1, low), at3(j, 1, low), at3(j, 1, y + 0.8), at3(i, 1, y + 0.8), CONCRETE); m.quad(at3(i, 1, y + 0.8), at3(j, 1, y + 0.8), at3(j, 1, top - 1.6), at3(i, 1, top - 1.6), STONE, K.arches, 0, 0, 2, 2); m.quad(at3(i, 1.012, top - 1.6), at3(j, 1.012, top - 1.6), at3(j, 1.012, top + 1), at3(i, 1.012, top + 1), WHITE);
    m.quad(at3(j, 0.985, top + 1), at3(i, 0.985, top + 1), at3(i, 1.012, top + 1), at3(j, 1.012, top + 1), WHITE); m.quad(at3(j, 0.985, top - 1), at3(i, 0.985, top - 1), at3(i, 0.985, top + 1), at3(j, 0.985, top + 1), CONCRETE);
    // Трибуна: нижний и верхний ярус, между ними проход.
    const rows: readonly (readonly [number, number, number, number, Rgb, number, number])[] = [[0, y + 1.3, 0.46, y + 5.4, col, kind, 14], [0.46, y + 5.4, 0.53, y + 5.4, CONCRETE, K.plain, 1], [0.53, y + 6.3, 0.985, top - 1, col, kind, 15]];
    for (const [k0, h0, k1, h1, c, f, rowN] of rows) m.quad(at3(j, k0, h0), at3(i, k0, h0), at3(i, k1, h1), at3(j, k1, h1), c, f, 0, 0, n, rowN);
    m.quad(at3(j, 0.53, y + 5.4), at3(i, 0.53, y + 5.4), at3(i, 0.53, y + 6.3), at3(j, 0.53, y + 6.3), CONCRETE); m.quad(at3(j, 0, y - 1), at3(i, 0, y - 1), at3(i, 0, y + 1.3), at3(j, 0, y + 1.3), SKY);
    if (i % 2 === 0) for (const [k, h] of [[0.12, 1.8], [0.36, 4], [0.62, 7], [0.9, 10.6]] as const) { const a = flat(i, k), b = flat(i + 2, k), d = (out[i]! - inn[i]!) * 0.25; m.block((a[0] + b[0]) / 2, (a[1] + b[1]) / 2, d, Math.hypot(b[0] - a[0], b[1] - a[1]) + 0.4, low, y + h, Math.atan2(b[0] - a[0], b[1] - a[1])); }
    // Навес с запада: за спиной солнце не мешает.
    if (Math.cos(ang(i + 0.5)) < -0.62) {
      const c = (q: number, k: number, h: number) => at3(q, k, h); m.quad(c(j, 0.3, top + 9.6), c(i, 0.3, top + 9.6), c(i, 1.04, top + 7.2), c(j, 1.04, top + 7.2), WHITE, K.steel, 0, 0, 3, 6);
      if (i % 2 === 0) { m.beam(c(i, 0.97, top - 1), c(i, 0.97, top + 7.4), 0.5, STEEL); m.beam(c(i, 0.97, top + 6.6), c(i, 0.32, top + 9.2), 0.34, STEEL); m.beam(c(i, 0.97, top + 2), c(i, 0.62, top + 8.1), 0.3, STEEL); }
    }
  }
  // Дорожка и поле.
  const oval = (k: number, h: number, col: Rgb, kind: number, tile: number): void => { for (let i = 0; i < N; i++) { const a = at3(i, 0, h), b = at3(i + 1, 0, h), c = [0, h, 0] as const, p = [a[0] * k, h, a[2] * k] as const, q = [b[0] * k, h, b[2] * k] as const; m.quad(c, q, p, c, col, kind, 0, 0, tile, tile); } };
  oval(1, y, [0.62, 0.2, 0.14], K.plain, 1); const rl = Math.min(...inn), field = Modeller.rect(0, 0, rl * 1.12, rl * 1.72);
  for (let i = 1; i < 7; i++) for (let s = 0; s < N; s++) { const k = 1 - i * 0.022, a = at3(s, 0, y + 0.02), b = at3(s + 1, 0, y + 0.02), w = 0.0016; m.quad([b[0] * k, b[1], b[2] * k], [a[0] * k, a[1], a[2] * k], [a[0] * (k + w), a[1], a[2] * (k + w)], [b[0] * (k + w), b[1], b[2] * (k + w)], WHITE); }
  m.prism(field, y - 0.2, y + 0.03, [0.2, 0.42, 0.14], K.lawn, 1, 1, [0.2, 0.42, 0.14], K.lawn);
  const fw = rl * 0.98, fl = rl * 1.56, line = (u0: number, v0: number, u1: number, v1: number): void => { const w = 0.14, p: P2[] = [[Math.min(u0, u1) - w / 2, Math.min(v0, v1) - w / 2], [Math.max(u0, u1) + w / 2, Math.min(v0, v1) - w / 2], [Math.max(u0, u1) + w / 2, Math.max(v0, v1) + w / 2], [Math.min(u0, u1) - w / 2, Math.max(v0, v1) + w / 2]]; m.prism(p, y, y + 0.05, WHITE, K.plain, 1, 1, WHITE); };
  const a = fw / 2, b = fl / 2; line(-a, -b, a, -b); line(-a, b, a, b); line(-a, -b, -a, b); line(a, -b, a, b); line(-a, 0, a, 0);
  for (const s of [-1, 1]) { line(-20, s * b, -20, s * (b - 16.5)); line(20, s * b, 20, s * (b - 16.5)); line(-20, s * (b - 16.5), 20, s * (b - 16.5)); for (const u of [-3.66, 3.66]) m.beam([u, y, s * b], [u, y + 2.44, s * b], 0.14, WHITE); m.beam([-3.66, y + 2.44, s * b], [3.66, y + 2.44, s * b], 0.14, WHITE); }
  for (let i = 0; i < 40; i++) { const p = (i / 40) * TAU, q = ((i + 1) / 40) * TAU, w = 9.15; m.quad([Math.cos(q) * w, y + 0.05, Math.sin(q) * w], [Math.cos(p) * w, y + 0.05, Math.sin(p) * w], [Math.cos(p) * (w + 0.15), y + 0.05, Math.sin(p) * (w + 0.15)], [Math.cos(q) * (w + 0.15), y + 0.05, Math.sin(q) * (w + 0.15)], WHITE); }
  m.pillar(0, 0, rl * 1.0, low, y + 0.02); m.block(0, 0, rl * 1.5, rl * 2.2, low, y + 0.02);
  // Мачты: решётка и щит с прожекторами.
  for (const t of [0.7, 2.44, 3.84, 5.58]) {
    const u = Math.cos(t) * (reach(r, t) + 5), v = Math.sin(t) * (reach(r, t) + 5), g0 = at(u, v), h = y + 44, l = Math.hypot(u, v), nu = -u / l, nv = -v / l;
    for (const [p, q] of [[-1, -1], [1, -1], [1, 1], [-1, 1]] as const) m.beam([u + p * 1.5, g0 - 1, v + q * 1.5], [u + p * 0.6, h, v + q * 0.6], 0.26, STEEL);
    for (let k = 0; k < 9; k++) { const w = 1.5 - k * 0.1, e = g0 + (k * (h - g0)) / 9, f = g0 + ((k + 1) * (h - g0)) / 9; m.beam([u - w, e, v - w], [u + w, f, v - w], 0.12, STEEL); m.beam([u + w, e, v + w], [u - w, f, v + w], 0.12, STEEL); m.beam([u - w, e, v + w], [u - w, f, v - w], 0.12, STEEL); m.beam([u + w, e, v - w], [u + w, f, v + w], 0.12, STEEL); }
    const E = (s: number, o: number, e: number) => [u - nv * s + nu * o, e, v + nu * s + nv * o] as const; m.quad(E(-4.5, 1, h - 1), E(4.5, 1, h - 1), E(4.5, 0.1, h + 5), E(-4.5, 0.1, h + 5), [0.95, 0.95, 0.9], K.shop, 0, 0, 8, 5); m.quad(E(4.5, 0.8, h - 1), E(-4.5, 0.8, h - 1), E(-4.5, -0.1, h + 5), E(4.5, -0.1, h + 5), STEEL); m.pillar(u, v, 1.6, g0 - 1, h);
  }
  // Главный вход со стороны Абая.
  const e = -Math.PI / 2, u = Math.cos(e) * reach(r, e), v = Math.sin(e) * reach(r, e) + 3.6, y1 = at(u, v - 6.2); m.box(u, v - 1.4, 34, 4.4, low, top + 2.4, STONE, K.plain, 3, 3, ROOF); m.box(u, v - 3.7, 26, 0.3, y1 - 1, y1 + 5, DARK, K.glass, 2.6, 5, null, false);
  for (let i = 0; i < 7; i++) m.box(u - 15 + i * 5, v - 4.6, 1, 1, y1 - 1.5, top + 0.6, WHITE, K.plain, 3, 3, WHITE); m.box(u, v - 3.9, 35, 3.4, top + 0.6, top + 1.4, WHITE, K.plain, 3, 3, WHITE, false); m.sign('ОРТАЛЫҚ СТАДИОН', u, top - 1.7, v - 3.8, 22, 2.2, Math.PI, '#1d3f6e');
  return m;
}

/** Дворец спорта: стеклянный вестибюль на Абая под нависающим белым поясом, рёбра по бокам. */
function sport(ground: Ground): Modeller {
  const P = PLANS.sport, { g, m, r, at, low } = site(ground, P.ring, 0.7), base = at(P.doors[0]![0] - m.x, P.doors[0]![1] - m.z - 3);
  for (const [h, , q] of P.parts) {
    const p = g.ring(q), top = base + (h > 12 ? 17 : h > 8 ? 10 : 4.6); prism(m, p, low, base + 0.8, CONCRETE, K.plain, 3, 3, null);
    if (h > 12) { prism(m, p, base + 0.8, top - 5.5, BLUE, K.glass, 2.4, 4.4, null); prism(m, p, top - 5.5, top, MARBLE, K.panels, 2.4, 1.8, ROOF); ledge(m, p, 1.6, top - 5.9, top - 5.2, WHITE, 3); ledge(m, p, 1.2, top - 0.6, top + 0.5, WHITE, 3); ribs(m, p, 4.8, 0.5, 1.3, base + 0.8, top - 5.5, WHITE, 12); }
    else { prism(m, p, base + 0.8, top, h > 8 ? MARBLE : STONE, h > 8 ? K.panels : K.glass, 2.6, h > 8 ? 1.6 : 3.6, ROOF); ledge(m, p, 0.7, top - 0.5, top + 0.4, WHITE, 3); }
    fill(m, p, low, top);
  }
  // Изогнутая кровля над ареной: волна из пяти сводов.
  const c: P2 = [-1337.5 - m.x, 2441 - m.z], y = base + 17, n = 10, L = 74, W = 46, yaw = 0.087, w = (a: number, b: number, h: number) => [c[0] + a * Math.cos(yaw) + b * Math.sin(yaw), h, c[1] - a * Math.sin(yaw) + b * Math.cos(yaw)] as const;
  for (let i = 0; i < n; i++) { const t0 = i / n - 0.5, t1 = (i + 1) / n - 0.5, h = (t: number) => y + 0.3 + 5.5 * (1 - 4 * t * t); m.quad(w(W * t0, L / 2, h(t0)), w(W * t1, L / 2, h(t1)), w(W * t1, -L / 2, h(t1)), w(W * t0, -L / 2, h(t0)), [0.72, 0.75, 0.78], K.panels, 0, 0, 2, 12); for (const s of [-1, 1]) m.quad(w(W * t0, (s * L) / 2, y), w(W * t1, (s * L) / 2, y), w(W * t1, (s * L) / 2, h(t1)), w(W * t0, (s * L) / 2, h(t0)), BLUE, K.glass, 0, 0, 2, 1); }
  portal(m, [-1341.5, 2392, -0.085, -0.996, 13, 9], at, base + 11.4, { accent: MARBLE, glass: BLUE }, 'СПОРТ САРАЙЫ', true); void r;
  return m;
}

/** Театр Ауэзова: белый мраморный объём, ряд высоких опор перед стеклом на Абая, над ним башня сцены. */
function auezov(ground: Ground): Modeller {
  const P = PLANS.auezov, { g, m, r, at, low } = site(ground, P.ring, 0.85), base = at(0, 77) + 1.2, top = base + 21;
  prism(m, r, low, base + 0.4, [0.5, 0.42, 0.38], K.panels, 2.4, 1.2, null); prism(m, r, base + 0.4, top - 7, MARBLE, K.glass, 3, 6.6, null); prism(m, r, top - 7, top, MARBLE, K.panels, 2, 1.4, ROOF);
  ribs(m, r, 3, 0.55, 1.1, base + 0.4, top - 7, MARBLE, 9); ledge(m, r, 1.5, top - 7.5, top - 6.8, WHITE, 3); ledge(m, r, 0.9, top - 0.7, top + 0.6, WHITE, 3); fill(m, r, low, top);
  const s = g.ring(P.parts.find((q) => q[0] > 28)![2]); prism(m, s, top, base + 34, MARBLE, K.panels, 3, 2, ROOF); ledge(m, s, 0.6, base + 33, base + 34.6, WHITE, 3); fill(m, s, top, base + 34);
  // Главный фасад: терраса, опоры во всю высоту, тяжёлый навес с узором.
  const a: P2 = [-2065.2 - m.x, 2315.9 - m.z], b: P2 = [-2001.8 - m.x, 2310.3 - m.z], l = Math.hypot(b[0] - a[0], b[1] - a[1]), du = (b[0] - a[0]) / l, dv = (b[1] - a[1]) / l, nu = -dv, nv = du, F = (t: number, o: number): P2 => [a[0] + du * t + nu * o, a[1] + dv * t + nv * o], quadr = (t0: number, t1: number, o0: number, o1: number): P2[] => [F(t0, o0), F(t1, o0), F(t1, o1), F(t0, o1)];
  prism(m, quadr(-2, l + 2, 0, 10), low - 3, base, CONCRETE, K.panels, 2, 1, [0.62, 0.6, 0.57]); fill(m, quadr(-2, l + 2, 0, 10), low - 3, base);
  const deep = at(...F(l / 2, 14)); for (let i = 0; i < 9; i++) prism(m, quadr(6, l - 6, 10 + i * 0.36, 10.4 + i * 0.36), deep - 1.5, base - ((i + 1) * (base - deep)) / 10, CONCRETE, K.plain, 3, 3, CONCRETE);
  for (let i = 0; i <= 11; i++) { const p = F(3 + (i * (l - 6)) / 11, 7); prism(m, [F(3 + (i * (l - 6)) / 11 - 0.55, 6), F(3 + (i * (l - 6)) / 11 + 0.55, 6), F(3 + (i * (l - 6)) / 11 + 0.55, 8), F(3 + (i * (l - 6)) / 11 - 0.55, 8)], base, top - 6, MARBLE, K.plain, 3, 3, null); m.pillar(...p, 0.8, base, top - 6); }
  prism(m, quadr(-1, l + 1, 0, 9.4), top - 6, top + 0.8, MARBLE, K.panels, 1.7, 1.7, ROOF); ledge(m, quadr(-1, l + 1, 0, 9.4), 0.5, top - 6.2, top - 5.6, WHITE, 3); prism(m, quadr(1, l - 1, 0.1, 0.5), base, top - 6, BLUE, K.shop, 3, 5, null);
  const q = F(l / 2, 9.7), turn = Math.atan2(nu, nv); m.sign('М. ӘУЕЗОВ АТЫНДАҒЫ ДРАМА ТЕАТРЫ', q[0], top - 2.6, q[1], 40, 2.2, turn, '#7a5a26');
  return m;
}

/** Национальная библиотека: длинный светлый корпус, перед входом на Абая глубокая колоннада. */
function library(ground: Ground): Modeller {
  const P = PLANS.library, { g, m, r, at, low, high } = site(ground, P.ring, 0.6), base = Math.max(at(-1, -30), high - 2.4); void r;
  for (const [h, , q] of P.parts) {
    const p = g.ring(q), big = h > 12, top = base + (big ? 16.5 : h + 1.6);
    prism(m, p, low, base + 0.6, [0.55, 0.47, 0.41], K.panels, 2.4, 1.2, null); prism(m, p, base + 0.6, top - (big ? 2.4 : 0.4), STONE, big ? K.windows : K.glass, big ? 3 : 2.6, big ? 4.4 : 3.6, null); prism(m, p, top - (big ? 2.4 : 0.4), top, STONE, K.panels, 3, 1.2, ROOF);
    if (big) { ribs(m, p, 3, 0.8, 0.8, base + 0.6, top - 2.4, [0.9, 0.87, 0.8], 12); ledge(m, p, 1.4, top - 2.7, top - 2.1, WHITE, 3); } ledge(m, p, 0.7, top - 0.5, top + 0.5, WHITE, 3); fill(m, p, low, top);
  }
  const c: P2 = [4.4 - m.x, 2257 - m.z], yaw = 0.083, F = (t: number, o: number): P2 => [c[0] + t * Math.cos(yaw) - o * Math.sin(yaw), c[1] - t * Math.sin(yaw) - o * Math.cos(yaw)], box = (t0: number, t1: number, o0: number, o1: number): P2[] => [F(t0, o0), F(t1, o0), F(t1, o1), F(t0, o1)];
  prism(m, box(-29, 29, 0, 8), low - 2, base + 0.2, CONCRETE, K.panels, 2, 1, [0.64, 0.62, 0.58]); fill(m, box(-29, 29, 0, 8), low - 2, base + 0.2);
  const deep = at(...F(0, 12)); if (deep < base) for (let i = 0; i < 9; i++) prism(m, box(-20, 20, 8 + i * 0.36, 8.4 + i * 0.36), deep - 1.5, base + 0.2 - ((i + 1) * (base - deep)) / 10, CONCRETE, K.plain, 3, 3, CONCRETE);
  for (let i = 0; i < 10; i++) column(m, ...F(-27 + i * 6, 6.2), 0.75, base + 0.2, base + 13.6, [0.9, 0.87, 0.8]);
  prism(m, box(-29.4, 29.4, 0, 8), base + 13.6, base + 17.4, STONE, K.panels, 2.4, 1.9, ROOF); ledge(m, box(-29.4, 29.4, 0, 8), 0.6, base + 16.6, base + 17.8, WHITE, 3);
  const q = F(0, 8.2); m.sign('ҰЛТТЫҚ КІТАПХАНА', q[0], base + 15.4, q[1], 26, 1.9, Math.PI + yaw, '#5b4322');
  return m;
}

/** Цирк: круглый зал под складчатым шатром, фонарь наверху, гранёные опоры по кругу. */
function circus(ground: Ground): Modeller {
  const P = PLANS.circus, { g, m, at, low, high } = site(ground, P.ring, 0.8), base = Math.max(at(-2088 - m.x, 2534 - m.z), high - 3), c: P2 = [-2087.6 - m.x, 2535 - m.z], R = 34.6, n = 32;
  for (const [h, , q] of P.parts) {
    const p = g.ring(q), mid = middle(p), far = Math.hypot(mid[0] - c[0], mid[1] - c[1]); if (far < 12) continue;
    const top = base + h + 1; prism(m, p, low, base + 0.6, CONCRETE, K.plain, 3, 3, null); prism(m, p, base + 0.6, top, MARBLE, h > 10 ? K.windows : K.glass, 3, 3.6, ROOF); ledge(m, p, 0.6, top - 0.4, top + 0.5, WHITE, 3); fill(m, p, low, top);
  }
  const ring = Modeller.circle(...c, R, 48), y = base + 12;
  prism(m, ring, low, base + 0.6, [0.5, 0.42, 0.38], K.panels, 2.4, 1.2, null); prism(m, ring, base + 0.6, y, BLUE, K.glass, 2.4, 5.6, null); m.lathe(...c, [[R + 0.4, y - 1.4], [R + 2.8, y - 0.2], [R + 2.8, y + 1.6], [R - 1, y + 1.6]], MARBLE, K.plain, 64);
  for (let i = 0; i < n; i++) { const t = (i / n) * TAU, a: P2 = [c[0] + Math.cos(t) * (R + 1.5), c[1] + Math.sin(t) * (R + 1.5)]; m.beam([a[0], low, a[1]], [a[0] + Math.cos(t) * 0.8, y - 0.2, a[1] + Math.sin(t) * 0.8], 0.85, MARBLE, K.plain); }
  // Складчатый шатёр: гребни и ендовы сходятся к фонарю.
  const E = (k: number, ridge: boolean, d: number, h: number) => { const t = (k / (n * 2)) * TAU; return [c[0] + Math.cos(t) * d, h + (ridge ? 0 : -1), c[1] + Math.sin(t) * d] as const; }, lines = [[R + 1.4, y + 2.6], [R * 0.66, y + 11.4], [6.4, y + 18]] as const;
  for (let k = 0; k < n * 2; k++) for (let s = 0; s < 2; s++) { const ev = k % 2 === 0, [d0, h0] = lines[s]!, [d1, h1] = lines[s + 1]!; m.quad(E(k + 1, !ev, d0, h0), E(k, ev, d0, h0), E(k, ev, d1, h1), E(k + 1, !ev, d1, h1), ev ? [0.32, 0.5, 0.66] : [0.38, 0.56, 0.72], K.steel, 0, 0, 1, 6); }
  m.lathe(...c, [[6.6, y + 16.8], [6.6, y + 20.4]], TEAL, K.glass, 24, 24); m.lathe(...c, [[7.4, y + 20.4], [7.2, y + 21], [0.4, y + 23.4], [0.01, y + 23.5]], MARBLE, K.steel, 24); m.beam([c[0], y + 23, c[1]], [c[0], y + 30, c[1]], 0.25, GOLD);
  m.pillar(...c, R, low, y + 1.6); m.pillar(...c, R * 0.72, y, y + 9); m.pillar(...c, 9, y, y + 20);
  // Вход со стороны Абая, то есть с севера.
  portal(m, [c[0] + m.x, c[1] + m.z - R + 0.4, 0, -1, 9, 9], at, y - 1.6, { accent: MARBLE, glass: BLUE }, 'ЦИРК', true);
  return m;
}

/** Дворец школьников: дуги павильонов из светлого камня, ряд круглых башенок, купол зала и башня обсерватории. */
function school(ground: Ground): Modeller {
  const P = PLANS.school, { g, m, at, low } = site(ground, P.ring, 0.8), base = at(1235 - m.x, 2725 - m.z), wall: Rgb = [0.87, 0.82, 0.72], trim: Rgb = [0.93, 0.9, 0.84], cap: Rgb = [0.3, 0.52, 0.6];
  // Высоты в данных считаны от нижнего двора, корпуса там трёхэтажные.
  for (const [h0, roof, q] of P.parts) {
    const p = g.ring(q), [u, v] = middle(p), d = Math.max(...p.map((e) => Math.hypot(e[0] - u, e[1] - v))), h = base + h0 - 4;
    if (roof === 'dome') { const k = d > 6; m.lathe(u, v, [[d, low], [d, h - d * 0.9]], wall, k ? K.arches : K.windows, 28, Math.max(6, Math.round((TAU * d) / 3))); dome(m, u, v, d, h - d * 0.9, d * 0.95, k ? cap : STEEL, trim, 28); if (k) m.beam([u, h, v], [u, h + 5, v], 0.2, GOLD); m.pillar(u, v, d, low, h - d * 0.3); continue; }
    if (d < 4.6) { m.lathe(u, v, [[d, low], [d, h + 0.6], [d + 0.35, h + 0.8], [d + 0.35, h + 1.5]], wall, K.arches, 16, 5); m.lathe(u, v, [[d + 0.35, h + 1.5], [d * 0.92, h + 2.4], [d * 0.55, h + 3.6], [0.01, h + 4.1]], cap, K.steel, 16, 9); m.pillar(u, v, d, low, h + 2); continue; }
    prism(m, p, low, base + 0.6, [0.55, 0.47, 0.41], K.plain, 3, 3, null); prism(m, p, base + 0.6, h, wall, K.arches, 3.4, 4.6, ROOF); ledge(m, p, 0.8, h - 0.8, h + 0.7, trim, 1.5); ribs(m, p, 6.8, 0.7, 0.5, base + 0.6, h - 0.8, trim, 4); fill(m, p, low, h);
  }
  m.sign('ОҚУШЫЛАР САРАЙЫ', 1223.6 - m.x, base + 9.5, 2722 - m.z, 16, 1.7, Math.atan2(-0.907, -0.42), '#7a5a26');
  return m;
}

/** Кинотеатр «Арман»: низкий бетонный объём, стеклянный угол и рельеф во всю глухую стену на Достык. */
function arman(ground: Ground): Modeller {
  const P = PLANS.arman, { g, m, at, low } = site(ground, P.ring, 0.8), base = at(1160 - m.x, 2214 - m.z), grey: Rgb = [0.74, 0.71, 0.65];
  for (const [h, roof, q] of P.parts) {
    const p = g.ring(q), hall = h > 7 && !roof, top = base + (roof ? 14.6 : hall ? 11.2 : 5);
    if (roof) { prism(m, p, base + 10, top, grey, K.panels, 2, 1.5, ROOF); fill(m, p, base + 10, top); continue; }
    prism(m, p, low, base + 0.3, CONCRETE, K.plain, 3, 3, null); prism(m, p, base + 0.3, top, hall ? grey : BLUE, hall ? K.panels : K.glass, 2.6, hall ? 1.9 : 4.4, ROOF); ledge(m, p, hall ? 0.6 : 1.4, top - 0.8, top + 0.4, WHITE, 3); fill(m, p, low, top);
  }
  // Рельеф: фигуры и солнце, выступающие из стены.
  const a: P2 = [1167.4 - m.x, 2186.4 - m.z], du = 0.0962, dv = 0.9954, nu = -dv, nv = du, F = (t: number, o: number): P2 => [a[0] + du * t + nu * o, a[1] + dv * t + nv * o], relief: Rgb = [0.8, 0.77, 0.7];
  for (let i = 0; i < 9; i++) { const t = 5 + i * 5.6, h = 3.4 + ((i * 5) % 3) * 0.4, w = 1.05, y = base + 6; prism(m, [F(t - w, 0), F(t + w, 0), F(t + w * 0.7, 0.5), F(t - w * 0.7, 0.5)], y, y + h * 0.72, relief, K.plain, 3, 3, relief); const q = F(t, 0.42); m.lathe(...q, [[0.01, y + h * 0.74], [0.42, y + h * 0.82], [0.42, y + h * 0.94], [0.01, y + h]], relief, K.plain, 10); m.beam([...((): [number, number, number] => { const e = F(t - w * 0.6, 0.4); return [e[0], y + h * 0.62, e[1]]; })()], ((): [number, number, number] => { const e = F(t - w * 2.1, 0.4); return [e[0], y + h * (i % 2 ? 0.95 : 0.4), e[1]]; })(), 0.34, relief, K.plain); }
  const s = F(47, 0.3); disc(m, s[0], base + 8.6, s[1], 1.5, nu, nv, GOLD);
  const q = [1155.8 - m.x, 2227 - m.z] as const; m.sign('КИНОТЕАТР', q[0] - 0.6, base + 6.4, q[1], 14, 1.8, Math.atan2(nu, nv), '#b3402a'); windows(m, g.ring(P.parts[0]![2]), at, base + 4, BLUE);
  return m;
}

/** «Три богатыря»: три двенадцатиэтажные башни на общем двухэтажном основании. */
function heroes(ground: Ground): Modeller {
  const P = PLANS.heroes, { g, m, r, at, low } = site(ground, P.ring, 0.3), base = at(-20, 0), panel: Rgb = [0.8, 0.76, 0.68], rib: Rgb = [0.9, 0.88, 0.83];
  prism(m, r, low, base + 7.4, STONE, K.glass, 3, 3.6, ROOF); windows(m, r, at, base + 3.8, BLUE); ledge(m, r, 0.9, base + 6.8, base + 7.8, WHITE, 3); fill(m, r, low, base + 7.4);
  const t = g.ring([...P.parts].sort((a, b) => b[0] - a[0])[0]![2]), top = base + 43;
  prism(m, t, base + 7.4, top, panel, K.windows, 3.1, 3, ROOF); fill(m, t, base + 7.4, top); ledge(m, t, 0.5, top - 0.6, top + 1, rib, 1.5);
  // Вертикальные лопатки во всю высоту и балконы полосами: они и делают башни стройными.
  ribs(m, t, 6.2, 1.1, 0.7, base + 7.8, top - 0.4, rib, 5);
  sides(t, 9, (u, v, du, dv, nu, nv, l) => { for (let f = 0; f < 11; f++) for (let k = 0; k < Math.floor(l / 6.2); k++) { const s = 1 + k * 6.2 + (l % 6.2) / 2, y = base + 8 + f * 3.18, A = (a: number, o: number): P2 => [u + du * a + nu * o, v + dv * a + nv * o]; m.prism([A(s, 0), A(s + 4.2, 0), A(s + 4.2, 1.15), A(s, 1.15)], y, y + 1.05, f % 2 ? rib : panel, K.plain, 3, 3, CONCRETE); } });
  const us = t.map((p) => p[0]), vs = t.map((p) => p[1]), v0 = Math.min(...vs), v1 = Math.max(...vs), mid = (Math.min(...us) + Math.max(...us)) / 2;
  for (let i = 0; i < 3; i++) { const v = v0 + ((i + 0.5) / 3) * (v1 - v0), u = mid - (v - (v0 + v1) / 2) * -0.087; m.box(u, v, 8, 9, top, top + 4.2, rib, K.panels, 2, 1.4, ROOF); m.beam([u, top + 4, v], [u, top + 10, v], 0.14, WHITE); }
  return m;
}

/** Музей искусств: два сцепленных объёма, каменный и металлический, верх скошен, как горы за ним. */
function museum(ground: Ground): Modeller {
  const P = PLANS.museum, { g, m, at, low, high } = site(ground, P.ring, 0.55), base = Math.max(at(-40, -40), high - 3), lime: Rgb = [0.85, 0.79, 0.68], metal: Rgb = [0.58, 0.6, 0.62];
  P.parts.forEach(([h, , q]) => {
    const p = g.ring(q), stone = h <= 10, top = base + (h < 5 ? 4.6 : h > 11.5 ? 17 : stone ? 13 : 15);
    prism(m, p, low, base + 0.4, CONCRETE, K.plain, 3, 3, null); prism(m, p, base + 0.4, top, h > 11.5 ? TEAL : stone ? lime : metal, h > 11.5 || h < 5 ? K.glass : K.panels, 2.4, h > 11.5 || h < 5 ? 4 : 1.2, ROOF); ledge(m, p, 0.3, top - 0.4, top + 0.5, stone ? lime : metal, 3); fill(m, p, low, top);
    if (stone && h > 5) windows(m, p, at, base + 3.6, BLUE);
  });
  portal(m, [459.1, 3826.4, 0.272, -0.962, 10, 7], at, base + 9, { accent: metal, glass: BLUE }, 'ӨНЕР МУЗЕЙІ', true);
  return m;
}

/** Бассейн на Абая: два зала под круглыми сводами. */
function pool(ground: Ground): Modeller {
  const P = PLANS.pool, { g, m, at, low } = site(ground, P.ring, 0.4), base = at(-3, -45);
  for (const [h, roof, q] of P.parts) {
    const p = g.ring(q), top = base + (roof ? (h > 9 ? 9 : 5.4) : h + 1);
    prism(m, p, low, base + 0.8, CONCRETE, K.plain, 3, 3, null); prism(m, p, base + 0.8, top, roof ? TEAL : MARBLE, roof ? K.glass : K.windows, 2.8, 4, ROOF); ledge(m, p, 0.6, top - 0.4, top + 0.4, WHITE, 3); fill(m, p, low, top);
    if (!roof) continue;
    // Свод вдоль длинной стороны.
    const [a, b, c, d] = p as unknown as readonly [P2, P2, P2, P2], lab = Math.hypot(b[0] - a[0], b[1] - a[1]), lbc = Math.hypot(c[0] - b[0], c[1] - b[1]), [s0, s1, e0, e1] = lab > lbc ? [a, d, b, c] : [b, a, c, d], n = 12, w = Math.min(lab, lbc), A = (k: number, end: boolean) => { const t = k / n, [x, y] = end ? [e0, e1] : [s0, s1]; return [x[0] + (y[0] - x[0]) * t, top + 0.3 + w * 0.17 * (1 - (2 * t - 1) ** 2), x[1] + (y[1] - x[1]) * t] as const; };
    for (let k = 0; k < n; k++) { m.quad(A(k, false), A(k + 1, false), A(k + 1, true), A(k, true), [0.5, 0.66, 0.74], K.panels, k, 0, k + 1, 12); for (const e of [false, true]) { const x = A(k, e), y = A(k + 1, e); m.quad([x[0], top, x[2]], [y[0], top, y[2]], y, x, BLUE, K.glass, k, 0, k + 1, 1); } }
  }
  portal(m, [-1696.6, 2392.8, -0.088, -0.996, 9, 8], at, base + 7.4, { accent: SKY, glass: BLUE }, 'ЖҮЗУ БАССЕЙНІ', true);
  return m;
}

/** Павильон метро: стеклянный навес над лестницей вниз, светящийся знак у входа. */
function metro(ground: Ground, x: number, z: number, yaw: number, name: string): Modeller {
  const m = new Modeller(x, z, yaw), y0 = ground(x, z), at = (u: number, v: number): number => { const [a, b] = m.at(u, v); return ground(a, b) - y0 + 0.12; }, y = Math.max(at(0, -5.6), at(-2.4, 0), at(2.4, 0), at(0, 5.6)), low = Math.min(at(0, -5.6), at(0, 5.6)) - 1;
  // Вход с нижней стороны: туда ступени ровнее с тротуаром.
  const s = at(0, -5.6) < at(0, 5.6) ? 1 : -1, V = (v: number) => v * s;
  m.box(0, 0, 5.6, 11.4, low, y + 0.06, CONCRETE, K.plain, 3, 3, [0.5, 0.49, 0.47]);
  for (const u of [-2.6, 2.6]) { m.box(u, V(0.6), 0.16, 10, y, y + 0.9, [0.42, 0.4, 0.38], K.panels, 1.2, 0.9, null, false); m.box(u, V(0.6), 0.08, 10, y + 0.9, y + 2.9, TEAL, K.glass, 1.7, 2, null, false); m.block(u, V(0.6), 0.2, 10, y, y + 2.9); }
  // Дальняя половина закрыта: там начинается спуск.
  m.box(0, V(2.4), 5, 6.2, y, y + 2.6, DARK, K.plain, 3, 3, DARK, false); m.block(0, V(2.4), 5.2, 6.4, y, y + 2.9); m.box(0, V(-0.74), 4.4, 0.1, y + 0.02, y + 2.35, [0.012, 0.014, 0.018], K.plain, 1, 1, null, false);
  for (const u of [-2.1, 0, 2.1]) m.beam([u, y + 0.95, V(-1.9)], [u, y + 0.25, V(-0.7)], 0.09, STEEL); for (let i = 0; i < 3; i++) m.box(0, V(-1.75 + i * 0.36), 4.3, 0.08, y + 0.07, y + 0.1, [0.85, 0.72, 0.2], K.plain, 1, 1, [0.85, 0.72, 0.2], false);
  // Крыша дугой.
  const n = 8, R = (k: number, v: number) => { const t = (k / n) * 2 - 1; return [t * 3.1, y + 2.9 + 0.95 * (1 - t * t), V(v)] as const; };
  for (let k = 0; k < n; k++) m.quad(R(k, -5.6), R(k + 1, -5.6), R(k + 1, 5.8), R(k, 5.8), [0.2, 0.42, 0.6], K.steel, k, 0, k + 1, 6);
  for (const v of [-5.6, -2.8, 0, 2.8, 5.8]) for (let k = 0; k < n; k++) m.beam(R(k, v), R(k + 1, v), 0.14, WHITE); for (const u of [-2.6, 2.6]) { m.beam([u, y, V(-5.1)], [u, y + 3.1, V(-5.1)], 0.16, WHITE); m.pillar(...([u, V(-5.1)] as const), 0.1, y, y + 3.1); }
  const face = s > 0 ? Math.PI : 0; m.sign(name, 0, y + 3.05, V(-5.75), 4.8, 0.6, face, '#ffffff', '#14508c'); m.sign('М', -2.6, y + 5.1, V(-5.3), 1.3, 1.3, face, '#ffffff', '#c22a2a'); m.beam([-2.6, y + 3, V(-5.24)], [-2.6, y + 4.6, V(-5.24)], 0.12, STEEL);
  return m;
}

const ADS: readonly (readonly [string, string])[] = [['ШЫМБҰЛАҚ · ТАУҒА ШЫҚ', '#1c5fa8'], ['«БАҒА» — ӨЗ БАҒАҢДЫ АЙТ', '#1f8a4c'], ['АЛМАТЫ — АЛМА ҚАЛАСЫ', '#b3402a'], ['МЕДЕУ · МҰЗ АЙДЫНЫ', '#2a7f9e'], ['ҚАУІПСІЗДІК БЕЛДІГІН ТАҚ', '#7a2a6e']];
/** Щит у проспекта: ферма на одной ноге, два полотна, светильники сверху. */
function billboard(x: number, z: number, yaw: number, i: number): Modeller {
  const m = new Modeller(x, z, yaw), a = ADS[i % ADS.length]!, b = ADS[(i + 2) % ADS.length]!, y = 5;
  m.lathe(0, 0, [[0.55, -1.5], [0.55, 0.25], [0.24, 0.3], [0.22, y + 0.4]], STEEL, K.steel, 12); m.pillar(0, 0, 0.3, -1, y); m.box(0, 0, 6.3, 0.42, y, y + 3.3, STEEL, K.steel, 2, 2, STEEL); for (const s of [-1, 1]) for (const u of [-2, 0, 2]) m.beam([u, y + 3.3, 0], [u, y + 3.7, s * 0.9], 0.07, DARK);
  m.sign(a[0], 0, y + 1.65, -0.24, 6, 3, Math.PI, '#ffffff', a[1]); m.sign(b[0], 0, y + 1.65, 0.24, 6, 3, 0, '#ffffff', b[1]);
  return m;
}

export function buildCivic(ground: Ground): TowerPart[] {
  const one = (name: string, model: Modeller, far: number): TowerPart => ({ name, model, far });
  return [
    one('Центральный стадион', stadium(ground), 4000), one('Дворец спорта', sport(ground), 2600), one('театр Ауэзова', auezov(ground), 3000), one('Национальная библиотека', library(ground), 2500), one('цирк', circus(ground), 3500), one('Дворец школьников', school(ground), 3500), one('кинотеатр', arman(ground), 2000), one('Три богатыря', heroes(ground), 4500), one('музей искусств', museum(ground), 2600), one('бассейн', pool(ground), 2200),
    ...METRO.map((q) => one(`метро ${q.name}`, metro(ground, q.x, q.z, q.yaw, q.name), 650)), ...BILLBOARDS.map(([x, z, yaw], i) => one('щит', billboard(x, z, yaw, i), 800)),
  ];
}
