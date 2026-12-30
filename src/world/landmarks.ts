import { buildPark, type Park } from './kokTobe';
import { abai, akimat, government, independence, LIFT, opera, palace } from './squares';
import { Cableway, GONDOLA, SUMMIT } from './cableway';
import { buildCivic } from './civic';
import { buildTimiryazev } from './timiryazev';
import { buildMalls } from './malls';
import { buildTowers } from './towers';
import { FINISH as K, Modeller, type Rgb } from './modeller';

/** Узнаваемые здания Алматы простыми своими моделями: размеры по OpenStreetMap, детали на глаз. */
export interface Landmark { name: string; base: number; model: Modeller; /** Дальше не рисуется, м. */ far: number }
type P2 = readonly [number, number];

/** Смотровая у верхней станции: середина, радиус; курс трамплина для прыжка. */
export const VIEW = { x: 2618, z: 3052, r: 15, jump: -2.35, reach: 9 };
const STONE: Rgb = [0.72, 0.7, 0.65], LIGHT: Rgb = [0.86, 0.84, 0.79], DARK: Rgb = [0.3, 0.31, 0.33], GOLD: Rgb = [0.95, 0.72, 0.3], WHITE: Rgb = [0.93, 0.93, 0.91], STEEL: Rgb = [0.62, 0.64, 0.66];

/** Телебашня: сужающийся ствол, две чаши и антенна, 371 метр. */
function tower(): Modeller {
  const m = new Modeller(2705, 3699);
  m.box(0, 0, 46, 64, 0, 9, LIGHT, K.windows, 3.2, 3.2); m.box(27, -1, 56, 13, 0, 6, LIGHT, K.windows, 3.2, 3.2); m.box(0, 0, 30, 40, 9, 12, STONE, K.windows, 3.2, 3);
  m.lathe(0, 0, [[12.5, 0], [10.6, 20], [9.8, 39], [6.6, 46], [6.1, 110], [5.9, 172]], WHITE, K.steel, 24, 12);
  // Рёбра ствола: башня стальная, решётчатая.
  for (let i = 0; i < 8; i++) { const a = (i / 8) * Math.PI * 2, c = Math.cos(a), s = Math.sin(a); m.beam([c * 12.9, 0, s * 12.9], [c * 10.1, 39, s * 10.1], 0.8, WHITE); m.beam([c * 10.1, 39, s * 10.1], [c * 6.9, 46, s * 6.9], 0.7, WHITE); m.beam([c * 6.9, 46, s * 6.9], [c * 6.2, 172, s * 6.2], 0.6, WHITE); m.beam([c * 6.2, 181, s * 6.2], [c * 5.2, 240, s * 5.2], 0.5, WHITE); }
  for (const [y, r] of [[60, 7.6], [84, 7.4], [105, 7.3], [126, 7.9], [148, 7.2], [161, 7.8], [200, 6.8], [215, 7.4], [231, 6.8]] as const) m.lathe(0, 0, [[r - 1.6, y - 0.8], [r, y - 0.4], [r, y + 0.5], [r - 1.6, y + 0.9]], y === 126 || y === 161 || y === 215 ? STEEL : WHITE, K.steel, 24);
  m.lathe(0, 0, [[6, 169], [12.4, 173.5], [13.4, 174.6]], WHITE, K.steel, 32); m.lathe(0, 0, [[13.4, 174.6], [13.6, 179.2]], DARK, K.glass, 32, 28); m.lathe(0, 0, [[13.6, 179.2], [12.4, 181], [6, 182.4]], WHITE, K.steel, 32);
  m.lathe(0, 0, [[5.9, 182], [5, 240]], WHITE, K.steel, 24, 12);
  m.lathe(0, 0, [[5, 237], [10, 240.6], [10.6, 241.6]], WHITE, K.steel, 32); m.lathe(0, 0, [[10.6, 241.6], [10.8, 249.5]], DARK, K.glass, 32, 22); m.lathe(0, 0, [[10.8, 249.5], [9.6, 252], [2.2, 254]], WHITE, K.steel, 32);
  const red: Rgb = [0.72, 0.13, 0.09];
  for (let i = 0; i < 9; i++) { const y = 254 + i * 13, r = 1.75 - i * 0.16; m.lathe(0, 0, [[r, y], [r - 0.12, y + 13]], i % 2 ? WHITE : red, K.steel, 10); if (i % 2 === 0) m.lathe(0, 0, [[r, y - 0.2], [r + 0.8, y], [r + 0.8, y + 0.4], [r, y + 0.6]], STEEL, K.steel, 12); }
  m.pillar(0, 0, 12, 0, 40); m.pillar(0, 0, 6.6, 40, 254); m.pillar(0, 0, 13.4, 173, 182); m.pillar(0, 0, 10.6, 239, 253); m.pillar(0, 0, 1.6, 253, 371);
  return m;
}

/** Гостиница «Казахстан»: плита с пилообразными стенами и золотая корона. */
function hotel(): Modeller {
  const m = new Modeller(1194, 1900, 0.087), ring: P2[] = [], teeth = 9, half = 23, n: P2[] = [];
  m.flood = 0.35;
  // Длинные стороны пилой: каждый зубец смотрит на горы.
  for (let i = 0; i < teeth; i++) { const v = -half + (i * 2 * half) / teeth, w = (2 * half) / teeth; ring.push([12.6, v], [15.2, v + w * 0.62], [15.2, v + w * 0.64]); n.push([-12.6, v + w], [-15.2, v + w * 0.38], [-15.2, v + w * 0.36]); }
  ring.push([12.6, half], ...n.reverse().map(([u, v]) => [u, v] as const), [-12.6, -half]);
  m.prism(ring, 0, 86, [0.82, 0.78, 0.7], K.windows, 2.7, 3.3, [0.5, 0.5, 0.48]);
  m.block(0, 0, 30, 46, 0, 86);
  m.box(0, 0, 17, 32, 86, 90, STONE);
  // Корона: два ряда золотых лепестков по краю крыши.
  for (const [r, y0, y1, step, lean] of [[1, 86, 97, 2.9, 1.1], [0.72, 88, 103, 3.1, 0.7]] as const) {
    const a = 14.6 * r, b = 22.4 * r, side = (u0: number, v0: number, u1: number, v1: number) => {
      const l = Math.hypot(u1 - u0, v1 - v0), k = Math.round(l / step), nu = (v1 - v0) / l, nv = -(u1 - u0) / l;
      for (let i = 0; i < k; i++) { const t0 = i / k, t1 = (i + 1) / k, tm = (t0 + t1) / 2, P = (t: number, y: number, o: number) => [u0 + (u1 - u0) * t + nu * o, y, v0 + (v1 - v0) * t + nv * o] as const, ym = y0 + (y1 - y0) * 0.52, w = 0.42 * (t1 - t0); m.quad(P(t0, y0, 0), P(t1, y0, 0), P(tm + w, ym, lean * 0.6), P(tm - w, ym, lean * 0.6), GOLD, K.gold); m.quad(P(tm - w, ym, lean * 0.6), P(tm + w, ym, lean * 0.6), P(tm, y1, lean), P(tm, y1, lean), GOLD, K.gold); m.quad(P(t1, y0, 0), P(t0, y0, 0), P(tm - w, ym, lean * 0.6), P(tm + w, ym, lean * 0.6), GOLD, K.gold); m.quad(P(tm + w, ym, lean * 0.6), P(tm - w, ym, lean * 0.6), P(tm, y1, lean), P(tm, y1, lean), GOLD, K.gold); }
    };
    side(a, -b, a, b); side(a, b, -a, b); side(-a, b, -a, -b); side(-a, -b, a, -b);
  }
  m.box(4, 8, 74, 74, 0, 7.5, LIGHT, K.glass, 3.4, 3.75, [0.42, 0.42, 0.41]); m.box(-4, 62, 62, 34, 0, 10.5, LIGHT, K.windows, 3.6, 3.5);
  for (let i = 0; i < 9; i++) m.box(42.6, -26 + i * 8, 0.7, 0.7, 0, 7, WHITE);
  m.box(44, 4, 8, 72, 7, 7.8, WHITE, K.plain, 3, 3, WHITE, false);
  m.sign('КАЗАХСТАН', 41.2, 6.1, 8, 22, 2.4, Math.PI / 2, '#f5d9a0');
  return m;
}

/** Луковица: барабан, шар с заострённым верхом, крест. */
function onion(m: Modeller, u: number, v: number, y: number, r: number, h: number, drum: number, seg = 24): void {
  const wall: Rgb = [0.93, 0.8, 0.5];
  m.lathe(u, v, [[r * 0.8, y], [r * 0.8, y + drum]], wall, K.arches, seg, Math.max(6, Math.round(r * 2)));
  m.lathe(u, v, [[r * 0.8, y + drum - 0.5], [r * 0.93, y + drum - 0.2], [r * 0.93, y + drum + 0.1], [r * 0.82, y + drum + 0.2]], WHITE, K.plain, seg);
  const Y = y + drum, line: P2[] = [[0.82, 0], [0.97, 0.13], [1, 0.26], [0.95, 0.42], [0.8, 0.57], [0.56, 0.71], [0.31, 0.83], [0.14, 0.93], [0.06, 1]].map(([a, b]) => [a! * r, Y + b! * h] as const);
  m.lathe(u, v, line, [0.16, 0.42, 0.5], K.scales, seg, Math.max(8, Math.round(r * 3)));
  const c = Math.max(0.09, r * 0.028), t = Y + h, k = Math.max(1.4, r * 0.42);
  m.lathe(u, v, [[0.02, t - 0.2], [r * 0.09, t + r * 0.06], [0.02, t + r * 0.16]], GOLD, K.gold, 10);
  m.beam([u, t, v], [u, t + k, v], c * 1.6, GOLD, K.gold); m.beam([u - k * 0.3, t + k * 0.62, v], [u + k * 0.3, t + k * 0.62, v], c * 1.5, GOLD, K.gold); m.beam([u - k * 0.16, t + k * 0.8, v], [u + k * 0.16, t + k * 0.8, v], c * 1.3, GOLD, K.gold); m.beam([u - k * 0.18, t + k * 0.28, v], [u + k * 0.18, t + k * 0.4, v], c * 1.3, GOLD, K.gold);
}

/** Вознесенский собор: деревянный, жёлтый с белым, пёстрые чешуйчатые купола. */
function cathedral(): Modeller {
  const m = new Modeller(822, 357, 0.067), wall: Rgb = [0.93, 0.8, 0.5], roof: Rgb = [0.24, 0.42, 0.36];
  m.flood = 1;
  const hall = (u: number, v: number, w: number, d: number, h: number, bay = 3.4, storey = 5) => { m.box(u, v, w, d, 0, h, wall, K.arches, bay, storey, roof); for (const y of [0.9, h - 0.35]) m.box(u, v, w + 0.5, d + 0.5, y - 0.3, y + 0.25, WHITE, K.plain, 3, 3, WHITE, false); for (const a of [-1, 1]) for (const b of [-1, 1]) m.box(u + (a * w) / 2, v + (b * d) / 2, 0.8, 0.8, 0, h, WHITE, K.plain, 3, 3, WHITE, false); };
  hall(0, 0, 50, 23, 6); hall(1, 0, 53, 15, 12.5, 3.4, 6.2); hall(8.6, 0, 16, 29, 12.5, 3.2, 6.2);
  m.gable(1, 0, 15.6, 53, 12.5, 4.4, roof, wall, false); m.gable(8.6, 0, 16.6, 29.6, 12.5, 5, roof, wall, true);
  // Колокольня: четверик, восьмерик, шатёр.
  m.box(-13, 0, 9, 9, 12, 21.5, wall, K.arches, 3, 4.7, roof); m.box(-13, 0, 9.6, 9.6, 21, 21.9, WHITE, K.plain, 3, 3, WHITE, false);
  m.box(-13, 0, 6.8, 6.8, 21.5, 28.5, wall, K.arches, 3.4, 7, roof); m.box(-13, 0, 7.4, 7.4, 28.1, 28.9, WHITE, K.plain, 3, 3, WHITE, false);
  m.lathe(-13, 0, [[4.3, 28.7], [1.7, 34]], [0.16, 0.42, 0.5], K.scales, 8, 10); onion(m, -13, 0, 33.6, 2.1, 4.4, 2, 16);
  // Главный купол и четыре малых.
  m.box(8.6, 0, 14.4, 14.4, 12.4, 19, wall, K.arches, 3.6, 6.4, roof); m.box(8.6, 0, 15, 15, 18.4, 19.3, WHITE, K.plain, 3, 3, WHITE, false); onion(m, 8.6, 0, 19, 7.4, 12, 6, 32);
  for (const [u, v] of [[18.5, 9.4], [-1.5, -9.4], [18.5, -9.4], [-1.5, 9.4]] as const) { m.box(u, v, 6.4, 6.4, 6, 14.5, wall, K.arches, 3.2, 4.2, roof); onion(m, u, v, 14.4, 3.5, 6.2, 3.6, 20); }
  onion(m, 26.5, 0, 12.4, 2.4, 4.4, 2.6, 16);
  // Крыльцо со ступенями.
  m.box(-28.5, 0, 5, 9, 0, 1.1, STONE, K.plain, 3, 3, STONE); m.gable(-28, 0, 7, 5, 5.2, 2.4, roof, wall, false); for (const v of [-3, 3]) m.box(-30, v, 0.5, 0.5, 1.1, 5.2, WHITE);
  return m;
}

/** ЦУМ: ступенчатый каменный куб с витринами внизу и вертикальными рёбрами. */
function store(): Modeller {
  const m = new Modeller(-130, -34), ring: P2[] = [[14, -37], [-52, -30], [-49, -7], [-45, 35], [-44, 44], [-32, 43], [-5, 40], [21, 38], [52, 34], [46, -27], [44, -40]];
  m.flood = 0.5;
  m.prism(ring, 0, 6, DARK, K.glass, 3.6, 6, null); m.prism(ring, 6, 23.5, [0.8, 0.74, 0.64], K.windows, 3.2, 4.4);
  ring.forEach((p, i) => { const q = ring[(i + 1) % ring.length]!, l = Math.hypot(q[0] - p[0], q[1] - p[1]), n = Math.round(l / 6.4); for (let k = 0; k <= n; k++) { const t = k / n; m.box(p[0] + (q[0] - p[0]) * t, p[1] + (q[1] - p[1]) * t, 0.9, 0.9, 0, 24.4, LIGHT, K.plain, 3, 3, LIGHT, false); } });
  m.block(-1, 0, 88, 66, 0, 23.5, -0.1);
  m.box(-2, 2, 50, 40, 23.5, 27.5, STONE, K.glass, 3.4, 4);
  m.sign('ЦУМ', 0, 27, 39.8, 13, 4.4, 0.06, '#ff5a3c'); m.sign('ЦУМ', -4, 27, -36.4, 13, 4.4, Math.PI - 0.1, '#ff5a3c'); m.sign('ЦУМ', -50.2, 27, 0, 13, 4.4, -Math.PI / 2 - 0.1, '#ff5a3c');
  return m;
}

/** Точка стадиона: две прямые и два полукруга. t от 0 до 1 вокруг, off — наружу. */
const oval = (t: number, straight: number, r: number, off = 0): { u: number; v: number; nu: number; nv: number } => {
  const R = r + off, arc = Math.PI * r, all = 2 * straight + 2 * arc;
  let s = (((t % 1) + 1) % 1) * all;
  if (s < straight) return { u: R, v: -straight / 2 + s, nu: 1, nv: 0 };
  if ((s -= straight) < arc) { const a = s / r; return { u: Math.cos(a) * R, v: straight / 2 + Math.sin(a) * R, nu: Math.cos(a), nv: Math.sin(a) }; }
  if ((s -= arc) < straight) return { u: -R, v: straight / 2 - s, nu: -1, nv: 0 };
  const a = (s - straight) / r;
  return { u: -Math.cos(a) * R, v: -straight / 2 - Math.sin(a) * R, nu: -Math.cos(a), nv: -Math.sin(a) };
};

/** Высокогорный каток Медеу: лёд, трибуны чашей, корпус с аркадой и мачты света. */
function rink(yaw: number): Modeller {
  const m = new Modeller(9419, 11591, yaw), S = 111, R = 33, N = 96, ring = (off: number): P2[] => Array.from({ length: N }, (_, i) => { const o = oval(i / N, S, R, off); return [o.u, o.v] as const; });
  m.prism(ring(26), 0, 0.12, STONE, K.plain, 3, 3, [0.6, 0.6, 0.58]); m.prism(ring(0), 0.1, 0.2, WHITE, K.plain, 3, 3, [0.92, 0.96, 0.99], K.ice);
  // Борт и ряды трибун. Со стороны корпуса и напротив трибуны прерываются.
  for (let i = 0; i < N; i++) {
    const a = oval(i / N, S, R), b = oval((i + 1) / N, S, R), P = (o: typeof a, off: number, y: number) => [o.u + o.nu * off, y, o.v + o.nv * off] as const, mid = (i + 0.5) / N;
    m.quad(P(b, 0.4, 0.1), P(a, 0.4, 0.1), P(a, 0.4, 1.1), P(b, 0.4, 1.1), WHITE); m.quad(P(a, 0.55, 0.1), P(b, 0.55, 0.1), P(b, 0.55, 1.1), P(a, 0.55, 1.1), [0.12, 0.32, 0.62]); m.quad(P(b, 0.4, 1.1), P(a, 0.4, 1.1), P(a, 0.55, 1.1), P(b, 0.55, 1.1), [0.12, 0.32, 0.62]);
    const w = Math.hypot(b.u - a.u, b.v - a.v), [bu, bv] = [(a.u + b.u) / 2 + a.nu * 0.5, (a.v + b.v) / 2 + a.nv * 0.5];
    m.block(bu, bv, 0.3, w + 0.3, 0, 1.1, Math.atan2(b.u - a.u, b.v - a.v));
    if ((mid > 0.05 && mid < 0.2) || i % 12 === 0) continue;
    const rows = mid > 0.45 && mid < 0.75 ? 15 : 10;
    for (let k = 0; k < rows; k++) { const f = 5.5 + k * 0.92, y = 0.5 + k * 0.46, col: Rgb = k % 5 === 4 ? STONE : [0.13, 0.36, 0.66]; m.quad(P(b, f, y - 0.46), P(a, f, y - 0.46), P(a, f, y), P(b, f, y), STONE); m.quad(P(b, f, y), P(a, f, y), P(a, f + 0.92, y), P(b, f + 0.92, y), col, K.seats, 0, 0, w / 0.55, 1); }
    const f = 5.5 + rows * 0.92, y = 0.5 + (rows - 1) * 0.46;
    m.quad(P(a, f, 0), P(b, f, 0), P(b, f, y + 1), P(a, f, y + 1), STONE); m.quad(P(b, f - 0.2, y), P(a, f - 0.2, y), P(a, f - 0.2, y + 1), P(b, f - 0.2, y + 1), STONE); m.quad(P(b, f - 0.2, y + 1), P(a, f - 0.2, y + 1), P(a, f, y + 1), P(b, f, y + 1), STONE);
    // Для столкновений три ступени вместо пятнадцати.
    for (let k = 0; k < 3; k++) { const p = 5.5 + ((k + 0.5) * rows * 0.92) / 3, o = oval(mid, S, R, p); m.block(o.u, o.v, (rows * 0.92) / 3, w * 1.35, 0, 0.5 + (k * rows * 0.46) / 3, Math.atan2(b.u - a.u, b.v - a.v)); }
  }
  // Корпус: три этажа, колонны, надпись к дороге.
  m.box(50, 0, 13, 92, 0, 11, LIGHT, K.windows, 4, 3.6); m.box(50, 0, 15.5, 95, 11, 12, STONE, K.plain, 3, 3, [0.4, 0.4, 0.4]);
  for (let i = 0; i <= 14; i++) for (const u of [41.8, 58.2]) m.box(u, -45.5 + i * 6.5, 0.9, 0.9, 0, 11, WHITE, K.plain, 3, 3, WHITE, false);
  m.sign('МЕДЕУ', 58.4, 13.6, 0, 26, 4.6, Math.PI / 2, '#ffffff'); m.sign('МЕДЕУ', 41.6, 13.6, 0, 26, 4.6, -Math.PI / 2, '#ffffff');
  for (const [u, v] of [[-56, -52], [-56, 52], [40, -74], [40, 74]] as const) {
    for (const a of [-1.1, 1.1]) for (const b of [-1.1, 1.1]) m.beam([u + a, 0, v + b], [u + a * 0.45, 34, v + b * 0.45], 0.3, STEEL);
    for (let y = 4; y < 34; y += 5) for (const a of [-1, 1]) { const k = 1.1 - y * 0.018; m.beam([u - k, y, v + a * k], [u + k, y + 5, v + a * k], 0.14, STEEL); m.beam([u + a * k, y, v - k], [u + a * k, y + 5, v + k], 0.14, STEEL); }
    m.box(u, v, 1.2, 7.5, 34, 38.5, DARK, K.glass, 1.2, 1.1, DARK, false); m.pillar(u, v, 1, 0, 34);
  }
  return m;
}

/** Лестница на плотину и перила вдоль гребня. */
function stairs(ground: (x: number, z: number) => number): Modeller {
  const m = new Modeller(9566, 12300), from = [9566, 12258], to = [9574, 12361], n = 26, dx = to[0]! - from[0]!, dz = to[1]! - from[1]!, l = Math.hypot(dx, dz), nx = dz / l, nz = -dx / l, base = ground(m.x, m.z);
  const pt = (t: number, off: number, up: number) => { const x = from[0]! + dx * t, z = from[1]! + dz * t; return [x + nx * off - m.x, ground(x, z) + up - base, z + nz * off - m.z] as const; };
  for (let i = 0; i < n; i++) {
    const a = i / n, b = (i + 1) / n;
    m.quad(pt(a, 2.2, 0.35), pt(a, -2.2, 0.35), pt(b, -2.2, 0.35), pt(b, 2.2, 0.35), [0.66, 0.65, 0.62], K.steps, 0, (a * l) / 0.34, 1, (b * l) / 0.34);
    for (const s of [-2.2, 2.2]) { m.quad(pt(a, s, -1), pt(b, s, -1), pt(b, s, 0.35), pt(a, s, 0.35), STONE); m.quad(pt(b, s, -1), pt(a, s, -1), pt(a, s, 0.35), pt(b, s, 0.35), STONE); m.beam(pt(a, s, 1.25), pt(b, s, 1.25), 0.07, STEEL); m.beam(pt(a, s, 0.3), pt(a, s, 1.25), 0.07, STEEL); }
  }
  const crest = (t: number, off: number, up: number) => { const x = 9500 + 519 * t, z = 12365 + 34 * t + off; return [x - m.x, ground(x, z) + up - base, z - m.z] as const; };
  for (let i = 0; i < 74; i++) for (const s of [-7, 7]) { if (s < 0 && i > 8 && i < 12) continue; const a = i / 74, b = (i + 1) / 74; for (const h of [0.55, 1.05]) m.beam(crest(a, s, h), crest(b, s, h), 0.06, WHITE); m.beam(crest(a, s, -0.2), crest(a, s, 1.08), 0.08, WHITE); }
  return m;
}

/** Ступени от площадки до земли, сколько нужно по склону. (u, v) — верхний край, шаг идёт в сторону (du, dv). */
function flight(m: Modeller, ground: (x: number, z: number) => number, u: number, v: number, du: number, dv: number, width: number, floor: number): void {
  const base = ground(m.x, m.z), run = 0.36, rise = 0.17, tone: Rgb = [0.6, 0.6, 0.58];
  let n = 0;
  for (let i = 1; i < 60; i++) {
    const y = floor - i * rise, cu = u + du * (i - 0.5) * run, cv = v + dv * (i - 0.5) * run, g = ground(...m.at(cu + du * 0.2, cv + dv * 0.2)) - base;
    if (y < g + 0.02) break;
    m.box(cu, cv, du ? run : width, du ? width : run, y - 3, y, STONE, K.plain, 3, 3, tone, false);
    n = i;
  }
  // Для ног это гладкий пандус по кромкам ступеней.
  const slope = Math.atan(rise / run), l = (n + 2) * Math.hypot(run, rise), k = (n + 2) / 2, y = floor - k * rise - 0.06, back = 0.5;
  m.block(u + du * (k * run - Math.sin(slope) * back), v + dv * (k * run - Math.sin(slope) * back), width, l, y - back * Math.cos(slope) - back, y - back * Math.cos(slope) + back, Math.atan2(du, dv), slope);
}

/** Станции, опоры и канат. */
function cable(way: Cableway, ground: (x: number, z: number) => number): Landmark[] {
  const out: Landmark[] = [], { pylons, spec: { low, high, half, hang, floor: floors, title, tint, back } } = way;
  for (const [k, at] of [low, high].entries()) {
    const m = new Modeller(at.x, at.z, way.yaw + (k ? Math.PI : 0)), floor = floors[k]!, H = floor + 7.2;
    // Ось v направлена к другой станции: туда и выходят кабинки.
    m.box(0, -3, 17, 27, -5, floor, STONE, K.plain, 3, 3, [0.55, 0.55, 0.54]);
    for (const s of [-1, 1]) { m.box(s * 8, -4, 0.7, 23, floor, H, WHITE, K.glass, 3, 3.6); m.box(s * 6.9, 9.6, 0.6, 0.6, floor, H, WHITE); }
    m.box(0, -16, 17, 0.7, floor, H, WHITE, K.glass, 3, 3.6, null, k === 0); m.box(0, -3, 19.5, 29, H, H + 0.9, tint[k]!, K.plain, 3, 3, [0.42, 0.42, 0.42]);
    m.lathe(0, -half * 0.1, [[half - 0.25, floor + hang - 0.05], [half, floor + hang + 0.1], [half - 0.25, floor + hang + 0.35], [0.4, floor + hang + 0.3]], DARK, K.steel, 28); m.lathe(0, 0, [[0.55, floor + hang], [0.55, H]], DARK, K.steel, 12);
    // Ступени сбоку: с улицы на платформу.
    // Внизу сходят по бокам, наверху вперёд, к смотровой: справа там склон.
    if (k) flight(m, ground, -5.2, 10.4, 0, 1, 2.4, floor); else for (const s of [-1, 1]) flight(m, ground, s * 8.5, 8.9, s, 0, 2.6, floor);
    m.sign(title, 0, H + 2.1, 11.4, 12, 2.4, 0, '#ffffff', back[k]!); m.sign('КАНАТНАЯ ДОРОГА', 0, H + 2, -17.4, 14, 1.7, Math.PI, '#ffffff', back[k]!);
    out.push({ name: k ? 'верхняя станция' : 'нижняя станция', base: ground(at.x, at.z), model: m, far: 1500 });
  }
  for (const [x, z, h] of pylons) {
    const m = new Modeller(x, z, way.yaw), col: Rgb = [0.78, 0.8, 0.82];
    for (const a of [-1, 1]) for (const b of [-1, 1]) m.beam([a * 2.4, -1, b * 2], [a * 0.7, h - 1, b * 0.7], 0.34, col);
    for (let y = 0; y < h - 5; y += 4) { const w = 2.4 - (1.7 * (y + 1)) / h, d = 2 - (1.3 * (y + 1)) / h, w1 = 2.4 - (1.7 * (y + 5)) / h, d1 = 2 - (1.3 * (y + 5)) / h; for (const s of [-1, 1]) { m.beam([-w, y, s * d], [w1, y + 4, s * d1], 0.13, col); m.beam([s * w, y, -d], [s * w1, y + 4, d1], 0.13, col); m.beam([-w1, y + 4, s * d1], [w1, y + 4, s * d1], 0.13, col); } }
    m.beam([-half - 0.7, h - 0.5, 0], [half + 0.7, h - 0.5, 0], 0.5, col);
    for (const s of [-1, 1]) { m.beam([s * half, h - 0.15, -1.5], [s * half, h - 0.15, 1.5], 0.2, DARK); for (let i = -2; i <= 2; i++) m.beam([s * half - 0.12, h - 0.12, i * 0.6], [s * half + 0.12, h - 0.12, i * 0.6], 0.32, DARK); }
    m.pillar(0, 0, 2, -1, h);
    out.push({ name: 'опора', base: ground(x, z), model: m, far: 2600 });
  }
  const rope = new Modeller(low.x, low.z, way.yaw), y0 = ground(low.x, low.z), parts = Math.round(way.length / 17);
  for (const s of [-1, 1]) for (let i = 0; i < parts; i++) { const a = (i / parts) * way.length, b = ((i + 1) / parts) * way.length; rope.beam([s * half, way.rope(a) - y0, a], [s * half, way.rope(b) - y0, b], 0.06, DARK); }
  out.push({ name: 'канат', base: y0, model: rope, far: way.length + 1000 });
  return out;
}

/** Высота пола смотровой. */
export const viewFloor = (ground: (x: number, z: number) => number): number => {
  let top = -Infinity;
  for (let i = 0; i < 16; i++) top = Math.max(top, ground(VIEW.x + Math.cos((i / 8) * Math.PI) * VIEW.r, VIEW.z + Math.sin((i / 8) * Math.PI) * VIEW.r));
  return Math.max(top, ground(VIEW.x, VIEW.z)) + 0.25;
};
/** Смотровая с перилами и помост, с которого прыгают с парашютом. */
function view(ground: (x: number, z: number) => number): Modeller {
  const m = new Modeller(VIEW.x, VIEW.z, VIEW.jump), { r, reach } = VIEW, n = 40, floor = viewFloor(ground) - ground(VIEW.x, VIEW.z), wood: Rgb = [0.42, 0.31, 0.2];
  m.prism(Modeller.circle(0, 0, r, n), -14, floor, STONE, K.plain, 3, 3, [0.62, 0.6, 0.56]); m.pillar(0, 0, r, -14, floor);
  const rail = (a: P2, b: P2) => { const y = floor; for (const h of [0.35, 0.7, 1.08]) m.beam([a[0], y + h, a[1]], [b[0], y + h, b[1]], h > 1 ? 0.09 : 0.05, STEEL); m.beam([a[0], y, a[1]], [a[0], y + 1.1, a[1]], 0.08, STEEL); m.block((a[0] + b[0]) / 2, (a[1] + b[1]) / 2, 0.12, Math.hypot(b[0] - a[0], b[1] - a[1]), y, y + 1.1, Math.atan2(b[0] - a[0], b[1] - a[1])); };
  const c = Modeller.circle(0, 0, r - 0.4, n);
  // Проходы: к помосту впереди и ко входу сзади.
  c.forEach((p, i) => { const q = c[(i + 1) % n]!, mv = (p[1] + q[1]) / 2, mu = (p[0] + q[0]) / 2; if ((Math.abs(mu) < 2 && mv > 0) || (Math.abs(mu) < 5.5 && mv < 0)) return; rail(p, q); });
  m.box(0, r + reach / 2 - 0.6, 3.2, reach, floor - 0.3, floor, wood, K.plain, 3, 3, wood); for (const s of [-1.6, 1.6]) rail([s, r - 0.5], [s, r + reach - 1.2]);
  m.beam([0, floor - 6, r - 0.6], [0, floor - 0.4, r + reach - 1.5], 0.5, STEEL);
  // Лестница со стороны станции.
  m.box(0, -r + 0.45, 9, 1, -3, floor, STONE, K.plain, 3, 3, [0.62, 0.6, 0.56]); flight(m, ground, 0, -r - 0.05, 0, -1, 9, floor);
  for (let i = 0; i < 6; i++) { const u = Math.cos((i / 6) * Math.PI * 2) * 9, v = Math.sin((i / 6) * Math.PI * 2) * 9; m.box(u, v, 2, 0.5, floor, floor + 0.46, wood, K.plain, 3, 3, wood); }
  m.sign('ПРЫЖОК С ПАРАШЮТОМ', 0, floor + 3.1, r - 0.2, 5.2, 0.7, Math.PI, '#ffffff', '#b3402a'); for (const s of [-2, 2]) m.beam([s, floor, r - 0.3], [s, floor + 3.5, r - 0.3], 0.14, STEEL);
  return m;
}

/** Автосалон: стеклянный павильон на стоянке у Арбата. (x, z) — середина, stop — где остановиться машине. */
export const SHOP = { x: 362, z: 496, stop: { x: 362, z: 511.5 }, reach: 9 };
function shop(): Modeller {
  const m = new Modeller(SHOP.x, SHOP.z), glass: Rgb = [0.2, 0.24, 0.28];
  m.box(0, 0, 24, 13, -0.5, 0.18, STONE, K.plain, 3, 3, [0.66, 0.66, 0.66], false); m.block(0, 0, 24, 13, 0, 5.4);
  m.box(0, -6.2, 24, 0.5, 0.18, 4.6, WHITE, K.plain, 3, 3, WHITE, false); for (const s of [-1, 1]) m.box(s * 11.8, 0, 0.4, 12.6, 0.18, 4.6, glass, K.glass, 3.1, 4.4, null, false);
  m.box(0, 6.2, 23.6, 0.3, 0.18, 4.6, glass, K.glass, 3, 4.4, null, false); m.box(0, 0.6, 25.6, 15.4, 4.6, 5.5, [0.13, 0.36, 0.56], K.plain, 3, 3, [0.36, 0.37, 0.38], false);
  for (let i = 0; i < 5; i++) m.box(-11.6 + i * 5.8, 7.9, 0.24, 0.24, 0, 4.6, WHITE, K.steel, 1, 1, null, false);
  m.sign('АВТОСАЛОН «АЛАТАУ»', 0, 6.5, 7.6, 15, 1.7, 0, '#ffffff', '#1d5486'); m.sign('АВТОСАЛОН «АЛАТАУ»', 0, 6.5, -6.4, 15, 1.7, Math.PI, '#ffffff', '#1d5486');
  m.sign('машины · покраска · лётная лицензия', 0, 5.05, 8.36, 11, 0.62, 0, '#ffffff');
  return m;
}

export interface LandmarkSet { list: Landmark[]; way: Cableway; /** Все канатки: первая на Кок-Тобе. */ ways: Cableway[]; /** Парк на Кок-Тобе. */ park: Park }
/** Все узнаваемые места. ground — высота земли города. */
export function buildLandmarks(ground: (x: number, z: number) => number, rinkYaw = 0.68, rinkY?: number): LandmarkSet {
  const way = new Cableway(ground), ways = [way, new Cableway(ground, GONDOLA), new Cableway(ground, SUMMIT)], raise = (name: string, model: Modeller, far: number, up: number): Landmark => ({ name, model, far, base: ground(model.x, model.z) + up }), one = (name: string, model: Modeller, far: number, base = ground(model.x, model.z)): Landmark => ({ name, model, far, base });
  const park = buildPark(ground);
  return { way, ways, park, list: [...park.parts.map((q) => one(q.name, q.model, q.far)), one('телебашня', tower(), 16000), one('гостиница «Казахстан»', hotel(), 6000), one('Вознесенский собор', cathedral(), 3000), one('ЦУМ', store(), 2500), one('акимат', akimat(), 4000), raise('Дворец Республики', palace(), 3000, LIFT.palace), raise('театр оперы и балета', opera(), 2500, LIFT.opera), raise('Дом правительства', government(), 3000, LIFT.government), raise('монумент Независимости', independence(ground), 2500, LIFT.step), one('памятник Абаю', abai(), 1500), one('каток Медеу', rink(rinkYaw), 3500, rinkY), one('лестница на плотину', stairs(ground), 2000), one('смотровая', view(ground), 2500), one('автосалон', shop(), 900), ...[...buildTowers(ground), ...buildMalls(ground), ...buildCivic(ground), ...buildTimiryazev(ground)].map((t) => one(t.name, t.model, t.far)), ...ways.flatMap((w) => cable(w, ground))] };
}
