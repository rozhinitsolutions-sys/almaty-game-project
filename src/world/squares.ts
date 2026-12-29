import { FINISH as K, Modeller, type Rgb } from './modeller';

type P2 = readonly [number, number];
const WHITE: Rgb = [0.93, 0.93, 0.91], GOLD: Rgb = [0.95, 0.72, 0.3], BRONZE: Rgb = [0.4, 0.32, 0.22], GRANITE: Rgb = [0.5, 0.36, 0.33], GREY: Rgb = [0.62, 0.62, 0.61], DARK: Rgb = [0.3, 0.31, 0.33];

/** Наружу от контура: +1 или −1 к правой нормали стороны. */
export const outward = (ring: readonly P2[]): number => { let a = 0; ring.forEach((p, i) => { const q = ring[(i + 1) % ring.length]!; a += p[0] * q[1] - q[0] * p[1]; }); return a > 0 ? 1 : -1; };
/** Обходит стороны контура длиннее least: начало, направление, наружная нормаль, длина. */
export function sides(ring: readonly P2[], least: number, f: (u: number, v: number, du: number, dv: number, nu: number, nv: number, l: number) => void): void {
  const o = outward(ring);
  ring.forEach((p, i) => { const q = ring[(i + 1) % ring.length]!, l = Math.hypot(q[0] - p[0], q[1] - p[1]); if (l < least) return; const du = (q[0] - p[0]) / l, dv = (q[1] - p[1]) / l; f(p[0], p[1], du, dv, dv * o, -du * o, l); });
}
/** Карниз или цоколь: полка вдоль всех сторон. */
export function ledge(m: Modeller, ring: readonly P2[], out: number, y0: number, y1: number, col: Rgb, least = 0.8): void {
  sides(ring, least, (u, v, du, dv, nu, nv, l) => {
    const a = -out, b = l + out, P = (t: number, o: number): P2 => [u + du * t + nu * o, v + dv * t + nv * o];
    m.prism([P(a, -0.2), P(b, -0.2), P(b, out), P(a, out)], y0, y1, col, K.plain, 3, 3, col);
  });
}
/** Пилястры: вертикальные рёбра через шаг step. */
export function ribs(m: Modeller, ring: readonly P2[], step: number, w: number, out: number, y0: number, y1: number, col: Rgb, least = 6): void {
  sides(ring, least, (u, v, du, dv, nu, nv, l) => {
    const n = Math.max(1, Math.round(l / step));
    for (let i = 0; i <= n; i++) { const t = (l * i) / n, P = (a: number, o: number): P2 => [u + du * (t + a) + nu * o, v + dv * (t + a) + nv * o]; m.prism([P(-w / 2, -0.1), P(w / 2, -0.1), P(w / 2, out), P(-w / 2, out)], y0, y1, col, K.plain, 3, 3, col); }
  });
}
/** Усечённая пирамида: стены от прямоугольника внизу к прямоугольнику вверху. */
export function taper(m: Modeller, u: number, v: number, w0: number, d0: number, y0: number, w1: number, d1: number, y1: number, col: Rgb, kind: number = K.plain, bay = 3): void {
  const a = Modeller.rect(u, v, w0, d0), b = Modeller.rect(u, v, w1, d1);
  for (let i = 0; i < 4; i++) { const p = a[i]!, q = a[(i + 1) % 4]!, r = b[(i + 1) % 4]!, s = b[i]!, n = Math.max(1, Math.round(Math.hypot(q[0] - p[0], q[1] - p[1]) / bay)); m.quad([q[0], y0, q[1]], [p[0], y0, p[1]], [s[0], y1, s[1]], [r[0], y1, r[1]], col, kind, 0, 0, n, 1); }
}
/** Вальмовая крыша: скаты со всех сторон к коньку. */
const hip = (m: Modeller, u: number, v: number, w: number, d: number, y: number, rise: number, col: Rgb): void => { const k = Math.min(w, d) * 0.92; taper(m, u, v, w, d, y, w - k, d - k, y + rise, col, K.steel); m.box(u, v, w - k, d - k, y + rise - 0.1, y + rise, col, K.steel, 3, 3, col, false); };
/** Колонна с базой и капителью. */
export function column(m: Modeller, u: number, v: number, r: number, y0: number, y1: number, col: Rgb, seg = 14): void {
  const h = y1 - y0;
  m.box(u, v, r * 2.7, r * 2.7, y0, y0 + r * 0.6, col, K.plain, 3, 3, col, false);
  m.lathe(u, v, [[r * 1.2, y0 + r * 0.6], [r * 1.2, y0 + r], [r, y0 + r * 1.3], [r * 0.99, y0 + h * 0.35], [r * 0.84, y1 - r * 1.7], [r * 0.95, y1 - r * 1.5], [r * 1.25, y1 - r * 0.7]], col, K.plain, seg);
  m.box(u, v, r * 2.8, r * 2.8, y1 - r * 0.7, y1, col, K.plain, 3, 3, col, false);
  m.pillar(u, v, r * 1.2, y0, y1);
}
/** Лестница: ступени по 16 см спускаются от v0 в сторону dir, с высоты y до low. */
function flight(m: Modeller, u: number, v0: number, width: number, y: number, dir: number, col: Rgb, along: 'u' | 'v' = 'v', low = 0): void {
  const rise = y - low, n = Math.max(1, Math.round(rise / 0.16)), run = 0.36, deep = low - 1.5;
  for (let i = 0; i < n; i++) { const top = y - i * (rise / n), a = v0 + dir * run * i, c = a + (dir * run) / 2; if (along === 'v') m.box(u, c, width, run, deep, top, col, K.plain, 3, 3, col, false); else m.box(c, u, run, width, deep, top, col, K.plain, 3, 3, col, false); }
  // Для колёс и ног ступени это скат.
  const l = n * run, mid = v0 + (dir * l) / 2, slope = Math.atan2(rise, l), mean = (y + low) / 2, turn = along === 'v' ? (dir > 0 ? 0 : Math.PI) : dir > 0 ? Math.PI / 2 : -Math.PI / 2;
  if (along === 'v') m.block(u, mid, width, Math.hypot(l, rise), mean - 0.55, mean - 0.05, turn, slope); else m.block(mid, u, width, Math.hypot(l, rise), mean - 0.55, mean - 0.05, turn, slope);
}
/** Стоящий человек в длинной одежде: h — рост, face — куда смотрит (в своих осях). */
export function figure(m: Modeller, u: number, v: number, y: number, h: number, face: number, col: Rgb, book = false): void {
  const body: P2[] = [[0.17, 0], [0.185, 0.08], [0.15, 0.36], [0.14, 0.56], [0.175, 0.72], [0.17, 0.79], [0.07, 0.835], [0.06, 0.86], [0.078, 0.9], [0.075, 0.95], [0.045, 0.99], [0, 1]].map(([r, t]) => [r! * h, y + t! * h] as const);
  m.lathe(u, v, body, col, K.steel, 14);
  const s = Math.sin(face), c = Math.cos(face), P = (side: number, up: number, fwd: number) => [u + (side * c + fwd * s) * h, y + up * h, v + (-side * s + fwd * c) * h] as const, t = h * 0.075;
  m.beam(P(0.17, 0.75, 0), P(0.21, 0.55, 0.04), t, col); m.beam(P(0.21, 0.55, 0.04), P(0.1, 0.5, 0.18), t, col);
  m.beam(P(-0.17, 0.75, 0), P(-0.2, 0.53, 0.02), t, col); m.beam(P(-0.2, 0.53, 0.02), P(-0.18, 0.36, 0.08), t, col);
  // Полы халата расходятся спереди.
  m.beam(P(0.06, 0.02, 0.17), P(0.05, 0.7, 0.13), h * 0.035, col); m.beam(P(-0.06, 0.02, 0.17), P(-0.05, 0.7, 0.13), h * 0.035, col);
  if (book) m.beam(P(0.03, 0.51, 0.2), P(0.17, 0.51, 0.2), h * 0.07, col);
}
/** Круглый щит на стене: лицом по нормали (nu, nv). */
export function disc(m: Modeller, u: number, y: number, v: number, r: number, nu: number, nv: number, col: Rgb, kind: number = K.gold): void {
  const N = 20, P = (a: number, k: number) => [u + nv * Math.cos(a) * r * k, y + Math.sin(a) * r * k, v - nu * Math.cos(a) * r * k] as const;
  for (let i = 0; i < N; i++) { const a = (i / N) * Math.PI * 2, b = ((i + 1) / N) * Math.PI * 2; m.quad(P(a, 0), P(a, 1), P(b, 1), P(b, 0), col, kind); }
}

const NORTH = 0.087;
/** Город идёт в гору, поэтому здания стоят на подсыпке: насколько пол выше земли в середине, м. */
export const LIFT = { palace: 0.8, opera: -0.9, government: 1.5, step: 0.5 } as const;
const STEP = LIFT.step;

/** Акимат на холме над площадью: длинный белокаменный корпус в вертикальных рёбрах, два крыла и дворы. */
export function akimat(): Modeller {
  const m = new Modeller(221, 2855, NORTH), stone: Rgb = [0.88, 0.84, 0.73], rib: Rgb = [0.93, 0.9, 0.82], roof: Rgb = [0.76, 0.76, 0.75];
  m.flood = 0.75;
  const front: P2[] = [[-52, -38.4], [51, -38.4], [51, -21], [-52, -21]], west: P2[] = [[-62, -32], [-45, -32], [-45, 41.5], [-62, 41.5]], east: P2[] = [[45.6, -32], [61.4, -32], [61.4, 41.3], [45.6, 41.3]], hall: P2[] = [[-20, -21.2], [20.6, -21.2], [20.6, 37], [-20, 37]];
  for (const [ring, h] of [[west, 24], [east, 24], [front, 24], [hall, 16]] as const) {
    m.prism([...ring], -7, 3.6, [0.6, 0.53, 0.46], K.plain, 3, 3, null); m.prism([...ring], 3.6, h, stone, K.windows, 3.1, 4.1, roof);
    ledge(m, ring, 0.5, 3.3, 3.9, rib); ledge(m, ring, 1.1, h - 1.5, h, rib); ledge(m, ring, 0.6, h, h + 0.9, rib);
    ribs(m, ring, 3.1, 0.75, 0.85, 3.9, h - 1.5, rib);
  }
  m.prism([[-9.5, -4.6], [-15.4, 1], [-15.3, 21.2], [-9.4, 27.2], [9.3, 27.2], [15.7, 21.4], [15.6, 1.1], [9.8, -4.6]], 16, 21.5, stone, K.glass, 3, 5.5, roof);
  for (const s of [-1, 1]) m.box(s * 32.8, 33, 25, 5.4, 9, 15, stone, K.windows, 3.1, 3, roof, false);
  // Парадный вход: восемь опор во всю высоту, над ними выступающий аттик.
  m.box(-0.6, -39.4, 25, 2.4, 0.2, 23.5, DARK, K.glass, 3.4, 5.8, roof, false);
  for (let i = 0; i < 8; i++) m.box(-12.1 + i * 3.29, -42.4, 1.15, 1.6, -3, 24, rib, K.plain, 3, 3, rib);
  m.box(-0.6, -41.4, 27, 5.4, 24, 29, stone, K.plain, 3, 3, roof, false); ledge(m, Modeller.rect(-0.6, -41.4, 27, 5.4), 0.5, 28.3, 29.2, rib);
  disc(m, -0.6, 26.5, -44.2, 1.9, 0, -1, GOLD);
  m.box(-0.6, -43, 34, 9, -4, 0.4, GREY, K.plain, 3, 3, GREY); flight(m, -0.6, -47.5, 34, 0.4, -1, GREY, 'v', -3);
  m.beam([-0.6, 29, -30], [-0.6, 43, -30], 0.28, WHITE); m.quad([-0.6, 39, -30], [-6.2, 38.8, -29.4], [-6.2, 42.4, -29.4], [-0.6, 42.7, -30], [0.1, 0.72, 0.82]); disc(m, -3.4, 40.8, -29.8, 0.85, 0, -1, GOLD);
  m.block(-0.5, -29.7, 103, 17.6, -7, 24); m.block(-53.5, 4.8, 17, 73.5, -7, 24); m.block(53.5, 4.7, 16, 73.3, -7, 24); m.block(0.3, 8, 40.6, 58, -7, 16);
  return m;
}

/** Дворец Республики: стеклянный зал под тяжёлой крышей-шатром на восьми бетонных опорах. */
export function palace(): Modeller {
  const m = new Modeller(1331, 2084, NORTH - 0.019), roof: Rgb = [0.78, 0.8, 0.83], concrete: Rgb = [0.84, 0.82, 0.78];
  m.flood = 0.8;
  m.box(0, 0, 118, 88, -4.5, 1.1, GREY, K.plain, 3, 3, [0.6, 0.58, 0.55]);
  flight(m, 0, -59, 62, 1.1, -1, GREY, 'u', -1); flight(m, 0, -44, 40, 1.1, -1, GREY, 'v', -2.9);
  m.box(0, 0, 98, 68, 1.1, 14.6, [0.5, 0.6, 0.72], K.glass, 3.2, 4.5, null);
  m.box(0, 0, 60, 46, 14, 25.6, concrete, K.plain, 3, 3, roof);
  // Шатёр: край крыши раскрывается наружу, верх уходит к середине.
  taper(m, 0, 0, 101, 71, 14.4, 121, 91, 17.4, concrete); taper(m, 0, 0, 121, 91, 17.4, 119, 89, 21.6, roof, K.steel); taper(m, 0, 0, 119, 89, 21.6, 62, 48, 26, roof, K.steel);
  m.box(0, 0, 62, 48, 25.8, 26.6, roof, K.steel, 3, 3, roof, false);
  for (let i = 0; i <= 38; i++) { const u = -59 + i * 3.105; for (const v of [-45.4, 45.4]) m.box(u, v, 0.35, 0.5, 17.4, 21.6, WHITE, K.plain, 3, 3, WHITE, false); }
  for (let i = 0; i <= 28; i++) { const v = -43.5 + i * 3.107; for (const u of [-60.4, 60.4]) m.box(u, v, 0.5, 0.35, 17.4, 21.6, WHITE, K.plain, 3, 3, WHITE, false); }
  for (const [u, v] of [[-54.5, -24], [-54.5, 24], [54.5, -24], [54.5, 24], [-26, -39.5], [26, -39.5], [-26, 39.5], [26, 39.5]] as const) { taper(m, u, v, 3, 3, 1.1, 5.4, 5.4, 17, concrete); m.pillar(u, v, 1.9, 0, 15); }
  m.box(-50.4, 0, 3, 30, 1.1, 5.4, DARK, K.glass, 2.5, 4.3, concrete, false); m.box(-52.4, 0, 7, 34, 5.4, 6, WHITE, K.plain, 3, 3, WHITE, false);
  m.sign('ДВОРЕЦ РЕСПУБЛИКИ', -61.2, 19.5, 0, 44, 2.7, -Math.PI / 2, '#1d3f6e');
  return m;
}

/** Театр оперы и балета: охристый, белые колонны и арки портика, зелёная крыша, башня сцены. */
export function opera(): Modeller {
  const m = new Modeller(231, 1481, NORTH), wall: Rgb = [0.9, 0.77, 0.5], roof: Rgb = [0.34, 0.52, 0.44], U = -5.1;
  m.flood = 1;
  const body = (ring: P2[], h: number, bay = 3.7, storey = 6.4): void => {
    m.prism(ring, -3, 1.5, GREY, K.plain, 3, 3, null); m.prism(ring, 1.5, h, wall, K.arches, bay, storey, roof, K.steel);
    ledge(m, ring, 0.25, 1.2, 1.6, WHITE); ledge(m, ring, 0.7, h - 0.9, h, WHITE); ledge(m, ring, 0.4, h - 2.6, h - 2.2, WHITE); ribs(m, ring, bay * 2, 0.8, 0.3, 1.6, h - 2.6, WHITE, 9);
  };
  body([[-31, -52.2], [21.4, -52.2], [21.4, 31.4], [-31, 31.4]], 20); m.block(-4.8, -10.4, 52.4, 83.6, -1, 20);
  body([[-45.8, 43.8], [38.5, 43.8], [38.5, 57.7], [-45.8, 57.7]], 12.5, 3.5, 5.2); m.block(-3.6, 50.7, 84.3, 14, -1, 12.5);
  m.box(-3.5, 38, 26, 13, 0, 9, wall, K.arches, 3.7, 4.5, roof);
  body([[-22.4, -12.5], [13.2, -12.5], [13.2, 14.2], [-22.4, 14.2]], 33, 4.4, 8); body([[-22.4, 14.2], [13.2, 14.2], [13.2, 31.3], [-22.4, 31.3]], 26, 4.3, 7);
  hip(m, -4.6, 0.8, 37, 28, 33, 4.2, roof); hip(m, -4.8, -32.4, 53.6, 40.6, 20, 5, roof); hip(m, -3.6, 50.7, 85.6, 15.2, 12.5, 2.6, roof);
  // Портик на север, к улице Кабанбай батыра: шесть колонн, антаблемент, фронтон.
  m.box(U, -56.2, 35, 8.4, -3, 1.1, GREY, K.plain, 3, 3, GREY); flight(m, U, -60.4, 35, 1.1, -1, GREY, 'v', -1.7);
  m.box(U, -52.6, 27, 0.8, 1.1, 14.5, wall, K.arches, 4.5, 6.7, WHITE, false);
  for (let i = 0; i < 6; i++) column(m, U - 14 + i * 5.6, -58.4, 0.82, 1.1, 14.6, WHITE);
  m.box(U, -56, 34.6, 7.6, 14.6, 17.6, WHITE, K.plain, 3, 3, WHITE); ledge(m, Modeller.rect(U, -56, 34.6, 7.6), 0.6, 17, 17.7, WHITE);
  m.gable(U, -56, 36, 8.8, 17.7, 4.6, roof, WHITE, true); disc(m, U, 19.4, -60.46, 1.15, 0, -1, GOLD);
  m.sign('ТЕАТР ОПЕРЫ И БАЛЕТА', U, 16.1, -59.9, 24, 1.5, Math.PI, '#8a6424');
  for (const s of [-1, 1]) { m.box(U + s * 21.6, -55, 7.6, 5.4, 0, 13.5, wall, K.arches, 3.6, 6, roof); ledge(m, Modeller.rect(U + s * 21.6, -55, 7.6, 5.4), 0.5, 12.7, 13.6, WHITE); }
  return m;
}

/** Бывший Дом правительства на площади Астана: гранитный низ, два ряда окон в пилястрах, портик к скверу. */
export function government(): Modeller {
  const m = new Modeller(10, 695, NORTH), stone: Rgb = [0.75, 0.68, 0.58], pale: Rgb = [0.84, 0.79, 0.7], roof: Rgb = [0.56, 0.3, 0.27];
  m.flood = 0.8;
  const back: P2[] = [[-52.2, 49.1], [-35.4, 49], [-36.4, 39], [-37, -4.4], [-10.9, -4.8], [-7.6, 39.1], [10.4, 38.9], [12, -5], [38.4, -5.3], [37.4, 48.6], [55, 48.6], [52.7, -57.5], [35.3, -57.4], [36.2, -16.1], [10.3, -15.8], [10.1, -39.4], [-10.4, -39.3], [-10.2, -15.7], [-35.7, -15.5], [-36.3, -57], [-53.4, -56.8]];
  const main: P2[] = [[-35.3, 53.8], [-28.7, 53.7], [-28.5, 59.5], [31.4, 59], [31.3, 53.7], [37.5, 53.7], [37.3, 38.5], [-35.5, 39]];
  for (const [ring, h] of [[back, 20], [main, 25]] as const) {
    m.prism([...ring], -5, 5, GRANITE, K.windows, 3.7, 5, null); m.prism([...ring], 5, h, stone, K.windows, 3.7, 3.8, roof, K.steel);
    ledge(m, ring, 0.45, 4.8, 5.4, pale); ledge(m, ring, 1, h - 1.1, h, pale); ledge(m, ring, 0.35, h - 3, h - 2.6, pale); ribs(m, ring, 3.7, 0.8, 0.45, 5.4, h - 3, pale);
  }
  m.lathe(0.9, 17, [[8.4, 0], [8.4, 23], [8.9, 23], [8.9, 24], [6.2, 26.4], [0, 27.6]], stone, K.plain, 28);
  // Портик: шестнадцать колонн на гранитном цоколе с тремя входами.
  const U = 1.4;
  m.box(U, 62.4, 61, 7, -2, 5.2, GRANITE, K.arches, 4.07, 5.2, GRANITE); flight(m, U, 65.9, 26, 1.1, 1, GREY);
  for (let i = 0; i < 16; i++) column(m, U - 28.5 + i * 3.8, 64, 0.72, 5.2, 20.6, pale, 12);
  m.box(U, 62.5, 61, 7, 20.6, 24, pale, K.plain, 3, 3, pale); ledge(m, Modeller.rect(U, 62.5, 61, 7), 0.8, 23.2, 24.2, WHITE);
  m.box(U, 58, 40, 13, 24, 28.6, stone, K.windows, 3.7, 4.6, roof); ledge(m, Modeller.rect(U, 58, 40, 13), 0.6, 28, 28.9, pale);
  m.beam([U, 28, 58], [U, 40, 58], 0.24, WHITE); m.quad([U, 36.6, 58], [U - 5, 36.4, 58.5], [U - 5, 39.6, 58.5], [U, 39.8, 58], [0.1, 0.72, 0.82]);
  m.block(-44.3, -3.8, 17.4, 106, -2, 20); m.block(45, -4.5, 17.4, 106, -2, 20); m.block(0, -10, 74, 11, -2, 20); m.block(0, -28, 20.5, 24, -2, 20); m.block(1, 47, 73, 17, -2, 25); m.block(1, 17, 21, 44, -2, 20);
  return m;
}

/** Монумент Независимости: стела 28 м с воином на крылатом барсе и десять бронзовых плит полукругом. */
export function independence(ground: (x: number, z: number) => number): Modeller {
  const m = new Modeller(196.3, 2604.6, NORTH), stele: Rgb = [0.63, 0.51, 0.42], band: Rgb = [0.5, 0.39, 0.31];
  m.flood = 1;
  for (const [r, y0, y1] of [[11, -1, 0.3], [9.4, 0.3, 0.6], [7.8, 0.6, 0.9]] as const) { m.prism(Modeller.circle(0, 0, r, 28), y0, y1, GRANITE, K.plain, 3, 3, [0.58, 0.44, 0.4]); m.pillar(0, 0, r, y0, y1); }
  const zero = ground(m.x, m.z) + STEP;
  m.prism(Modeller.circle(0, 0, 3, 8, Math.PI / 8), 0.9, 3.2, GRANITE, K.plain, 3, 3, GRANITE); m.pillar(0, 0, 2.9, 0, 28);
  m.lathe(0, 0, [[2.15, 3.2], [2, 6.2], [1.62, 6.6], [1.45, 18], [1.72, 18.6], [1.62, 27]], stele, K.plain, 8);
  for (const [y, r] of [[6, 2.12], [9, 1.66], [12, 1.62], [15, 1.58], [18.2, 1.84], [21.4, 1.8], [24.4, 1.77]] as const) m.lathe(0, 0, [[r - 0.08, y], [r, y + 0.1], [r, y + 0.42], [r - 0.08, y + 0.52]], band, K.plain, 8);
  m.lathe(0, 0, [[1.75, 26.4], [2.5, 27.4], [2.6, 28], [2.1, 28.3], [0, 28.4]], band, K.plain, 16);
  // Барс: тело, лапы, голова, хвост и крылья. На нём воин с луком.
  const B: Rgb = [0.72, 0.56, 0.28], b = (p: [number, number, number], q: [number, number, number], t: number): void => m.beam(p, q, t, B, K.gold);
  b([0, 29.7, 1.5], [0, 30, -1.4], 0.95); b([0, 30, -1.3], [0, 30.7, -2.2], 0.6); b([0, 30.7, -2], [0, 30.7, -2.8], 0.55);
  for (const s of [-1, 1]) { b([s * 0.35, 29.7, 1.2], [s * 0.45, 28.3, 1.7], 0.36); b([s * 0.35, 29.8, -1.1], [s * 0.45, 28.4, -1.6], 0.34); for (let i = 0; i < 5; i++) b([s * 0.4, 30.1, -0.7 + i * 0.15], [s * (2.9 - i * 0.35), 32.6 - i * 0.55, 0.5 + i * 0.42], 0.2); }
  b([0, 29.8, 1.5], [0, 30.6, 2.7], 0.22); b([0, 30.6, 2.7], [0, 31.7, 2.6], 0.18);
  m.lathe(0, 0, [[0.34, 30], [0.42, 30.6], [0.33, 31.2], [0.46, 32], [0.16, 32.4], [0.24, 32.6], [0.24, 32.9], [0.12, 33.3], [0, 34.4]], GOLD, K.gold, 12);
  b([0.4, 31.9, 0], [0.7, 31.6, -0.9], 0.16); b([-0.4, 31.9, 0], [-0.9, 32.2, -0.5], 0.16);
  // Четыре фигуры у подножия.
  for (const [a, h] of [[0, 3.3], [Math.PI / 2, 3], [Math.PI, 3.1], [-Math.PI / 2, 3]] as const) { const u = Math.sin(a) * 6.1, v = Math.cos(a) * 6.1; m.box(u, v, 1.8, 1.8, 0.9, 2.3, GRANITE, K.plain, 3, 3, GRANITE); figure(m, u, v, 2.3, h, a, BRONZE); }
  // Десять рельефов: по пять с каждой стороны, дугой к площади.
  for (const s of [-1, 1]) for (let i = 0; i < 5; i++) {
    const u = s * (21 + i * 11.4), v = 1 + (i * i + i) * 0.62, w = 7, lean = s * 0.05 * (i + 1), Y = ground(...m.at(u, v)) - zero;
    const P = (a: number, o: number): P2 => [u + a * Math.cos(lean) + o * Math.sin(lean), v + a * Math.sin(lean) - o * Math.cos(lean)];
    const slab = (hw: number, o0: number, o1: number, y0: number, y1: number, col: Rgb, kind: number = K.plain): void => m.prism([P(-hw, o0), P(hw, o0), P(hw, o1), P(-hw, o1)], Y + y0, Y + y1, col, kind, 1, 3, col);
    slab(w / 2 + 0.5, -1, 1, -0.6, 0.9, GRANITE); slab(w / 2, -0.4, 0.4, 0.9, 4.1, [0.55, 0.47, 0.43]); slab(w / 2 - 0.35, -0.55, 0.55, 1.25, 3.75, BRONZE, K.steel);
    for (const side of [-1, 1]) for (let k = 0; k < 6; k++) { const a = -2.6 + k * 1.05, h = 1.5 + ((k * 7 + i * 3) % 5) * 0.13, [x, z] = P(a, side * 0.6); m.lathe(x, z, ([[0.24, 0], [0.2, h * 0.45], [0.25, h * 0.72], [0.07, h * 0.82], [0.13, h * 0.9], [0, h]] as const).map(([r, y]) => [r, Y + 1.3 + y] as const), BRONZE, K.steel, 7); }
    m.block(u, v, w + 1, 2, Y - 0.6, Y + 4.1, -lean);
  }
  return m;
}

/** Памятник Абаю: бронза на высоком гранитном постаменте, лицом к проспекту. */
export function abai(): Modeller {
  const m = new Modeller(1177.1, 2098.3, NORTH);
  m.flood = 1;
  for (const [w, y0, y1] of [[9.2, -1, 0.35], [7.6, 0.35, 0.7], [5.8, 0.7, 1.5]] as const) m.box(0, 0, w, w, y0, y1, GRANITE, K.plain, 3, 3, [0.56, 0.42, 0.39]);
  taper(m, 0, 0, 3.9, 3.9, 1.5, 3.1, 3.1, 7, [0.42, 0.26, 0.24]); m.box(0, 0, 3.7, 3.7, 7, 7.5, GRANITE, K.plain, 3, 3, GRANITE, false); m.block(0, 0, 3.7, 3.7, 1.5, 7.5);
  figure(m, 0, 0, 7.5, 6.4, -Math.PI / 2, BRONZE, true);
  m.sign('АБАЙ', -1.92, 4.6, 0, 2.2, 0.75, -Math.PI / 2, '#d9b36a');
  return m;
}
