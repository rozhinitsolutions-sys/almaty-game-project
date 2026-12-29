import { BigWheel, CABINS, emptyRide, Track } from './coaster';
import { FINISH as K, Modeller, type Rgb } from './modeller';
import { CLIMB, FOUNTAIN, LETTERS, PLAY, RANGE, WHEEL } from './parkPlan';

type Ground = (x: number, z: number) => number;
type P3 = readonly [number, number, number];
export interface ParkPart { name: string; model: Modeller; far: number }
export interface Park { track: Track; wheel: BigWheel; parts: ParkPart[] }
const WHITE: Rgb = [0.92, 0.92, 0.9], STONE: Rgb = [0.56, 0.54, 0.5], STEEL: Rgb = [0.6, 0.62, 0.64], RED: Rgb = [0.74, 0.12, 0.09], BLUE: Rgb = [0.12, 0.34, 0.58], YELLOW: Rgb = [0.9, 0.68, 0.12], GREEN: Rgb = [0.16, 0.48, 0.24], WOOD: Rgb = [0.46, 0.33, 0.2], DARK: Rgb = [0.16, 0.17, 0.19], PAVE: Rgb = [0.6, 0.58, 0.54];
/** Настил станции горок ниже рельсов, м: столько же в CONFIG.park.deck. */
export const DECK = 0.35;

/** Всё, что стоит в парке на Кок-Тобе. */
export function buildPark(ground: Ground): Park {
  const track = new Track(ground), wheel = new BigWheel(ground);
  return { track, wheel, parts: [
    { name: 'горки', model: rails(track, ground), far: 1500 }, { name: 'станция горок', model: station(track, ground), far: 900 }, { name: 'опоры колеса обозрения', model: legs(wheel, ground), far: 4000 },
    { name: 'фонтан «Яблоко»', model: apple(), far: 900 }, { name: 'буквы «Алматы»', model: letters(ground), far: 1800 }, { name: 'скалодром', model: climbing(), far: 1200 },
    { name: 'детская площадка', model: play(ground), far: 700 }, { name: 'тир', model: range(), far: 700 }, { name: 'лавки', model: stalls(ground), far: 700 },
  ] };
}

/** Две трубы, шпалы и опоры до земли. */
function rails(t: Track, ground: Ground): Modeller {
  const mx = 2521, mz = 3030, m = new Modeller(mx, mz), base = ground(mx, mz), o = emptyRide(), STEP = 2.1, n = Math.round(t.length / STEP);
  const edge = (i: number): { l: P3; r: P3; c: P3 } => {
    t.at((i * t.length) / n, o);
    const cx = Math.cos(o.yaw), sz = -Math.sin(o.yaw), k = 0.27, up = Math.sin(o.roll) * k, c = Math.cos(o.roll) * k, x = o.x - mx, y = o.y - base, z = o.z - mz;
    return { l: [x + cx * c, y - up, z + sz * c], r: [x - cx * c, y + up, z - sz * c], c: [x, y - 0.24, z] };
  };
  let a = edge(0);
  for (let i = 1; i <= n; i++) {
    const b = edge(i);
    m.beam(a.l, b.l, 0.07, STEEL); m.beam(a.r, b.r, 0.07, STEEL); m.beam(a.c, b.c, 0.11, RED); m.beam(a.l, a.c, 0.05, RED); m.beam(a.r, a.c, 0.05, RED);
    // Опора: на высоких местах расставлены ноги.
    if (i % 3 === 0) {
      const g = ground(a.c[0] + mx, a.c[2] + mz) - base, h = a.c[1] - g, w = h > 3 ? 0.9 : 0;
      if (w) for (const s of [-1, 1]) { const dx = (a.l[0] - a.r[0]) * s * w * 1.6, dz = (a.l[2] - a.r[2]) * s * w * 1.6; m.beam([a.c[0] + dx, g - 0.5, a.c[2] + dz], a.c, 0.1, STEEL); } else m.beam([a.c[0], g - 0.4, a.c[2]], a.c, 0.09, STEEL);
      const dx = b.c[0] - a.c[0], dz = b.c[2] - a.c[2];
      m.block(a.c[0], a.c[2], 0.6, STEP * 3, a.c[1] - 0.15, a.c[1] + 0.2, Math.atan2(dx, dz));
    }
    a = b;
  }
  return m;
}

/** Навес и настил, где садятся в сани. */
function station(t: Track, ground: Ground): Modeller {
  const x = t.p[0]!, y = t.p[1]!, z = t.p[2]!, m = new Modeller(x, z), floor = y - DECK - ground(x, z);
  // Настил с двух сторон рельсов; между ними щель, чтобы сани шли свободно.
  m.box(3, 0.5, 5, 8, floor - 0.3, floor, WOOD, K.plain, 3, 3, WOOD); m.box(-2.1, 0.5, 2.9, 8, floor - 0.3, floor, WOOD, K.plain, 3, 3, WOOD);
  for (const u of [-3.4, 5.3]) for (const v of [-3.3, 4.3]) { m.box(u, v, 0.18, 0.18, ground(x + u, z + v) - ground(x, z) - 0.5, floor + 3.1, STEEL, K.steel, 1, 1, null, false); m.pillar(u, v, 0.12, floor - 3, floor + 3.1); }
  m.gable(1, 0.5, 10, 9.4, floor + 3.1, 1.5, RED, WHITE);
  // Перила со стороны обрыва.
  for (const h of [0.5, 1.05]) m.beam([-3.4, floor + h, -3.3], [-3.4, floor + h, 4.3], 0.07, STEEL); m.block(-3.4, 0.5, 0.12, 7.8, floor, floor + 1.1);
  m.sign('ГОРКИ', 6.1, floor + 3.5, 0.5, 3.4, 0.8, Math.PI / 2, '#ffffff', '#b3261e'); m.sign('ГОРКИ · КОКТОБЕ', 1, floor + 3.6, 5.35, 5.2, 0.7, 0, '#ffffff', '#b3261e');
  // Ступени наверх, к площади: склон там поднимается выше настила.
  for (let i = 0; i < 16; i++) { const u = 5.6 + i * 0.4, g = ground(x + u + 0.4, z + 0.5) - ground(x, z) + 0.1, y1 = Math.min(floor + i * 0.18, Math.max(floor, g)); m.box(u, 0.5, 0.42, 3.4, y1 - 1.5, y1, STONE, K.plain, 3, 3, PAVE); if (g <= floor + 0.05 && i > 2) break; }
  return m;
}

/** Ноги колеса и площадка посадки. */
function legs(w: BigWheel, ground: Ground): Modeller {
  const m = new Modeller(WHEEL.x, WHEEL.z, WHEEL.yaw), base = ground(WHEEL.x, WHEEL.z), hub = w.hub - base, floor = w.floor - base;
  m.flood = 0.7;
  for (const v of [-1.7, 1.7]) {
    for (const s of [-1, 1]) { m.beam([s * 7.2, floor - 2.5, v * 1.5], [0, hub, v], 0.42, WHITE); m.block(s * 6.6, v * 1.45, 0.6, 0.6, floor - 2.5, floor + 2.4); }
    m.beam([-3.7, hub * 0.5, v * 1.24], [3.7, hub * 0.5, v * 1.24], 0.22, WHITE);
  }
  m.flood = 0;
  m.beam([0, hub, -2], [0, hub, 2], 0.6, DARK);
  m.prism(Modeller.rect(0, 1, 9, 7.6), floor - 3, floor, STONE, K.plain, 3, 3, PAVE); m.block(0, 1, 9, 7.6, floor - 3, floor);
  // Касса, перила и пандус со стороны площади.
  m.box(6.3, 6, 2.2, 2, -0.6, 2.9, BLUE, K.plain, 3, 3, WHITE); m.sign('КОЛЕСО ОБОЗРЕНИЯ', 6.3, 3.35, 6, 4.2, 0.7, 0, '#ffffff', '#1d5486');
  for (const h of [0.55, 1.05]) for (const s of [-1, 1]) m.beam([s * 4.5, floor + h, -2.7], [s * 4.5, floor + h, 4.8], 0.07, STEEL);
  m.block(0, 6.3, 9, 3.4, floor - 0.62, floor - 0.12, 0, 0.12); m.prism(Modeller.rect(0, 5.6, 9, 1.6), floor - 3, floor - 0.12, STONE, K.plain, 3, 3, PAVE);
  return m;
}

/** Обод со спицами: крутится вокруг оси v. Начало координат — ось. */
export function rim(): Modeller {
  const m = new Modeller(0, 0), r = WHEEL.r, n = CABINS * 2;
  const P = (i: number, q: number, v: number): P3 => { const a = (i / n) * Math.PI * 2; return [Math.sin(a) * q, -Math.cos(a) * q, v]; };
  for (const v of [-0.95, 0.95]) for (let i = 0; i < n; i++) { m.beam(P(i, r, v), P(i + 1, r, v), 0.16, WHITE); m.beam(P(i, r * 0.86, v), P(i + 1, r * 0.86, v), 0.1, WHITE); m.beam(P(i, r * 0.86, v), P(i + 1, r, v), 0.07, WHITE); if (i % 2 === 0) m.beam(P(i, 0.4, v * 0.8), P(i, r, v), 0.12, i % 4 ? RED : BLUE); }
  for (let i = 0; i < n; i += 2) m.beam(P(i, r, -0.95), P(i, r, 0.95), 0.12, DARK);
  return m;
}
export const GONDOLAS: readonly Rgb[] = [RED, BLUE, YELLOW];
/** Открытая кабинка: пол, скамьи, стойка и зонт. Пол на нуле. */
export function gondola(col: Rgb): Modeller {
  const m = new Modeller(0, 0);
  m.lathe(0, 0, [[0.02, 0], [0.62, 0], [0.8, 0.2], [0.86, 0.78], [0.82, 0.82], [0.76, 0.78], [0.72, 0.24], [0.02, 0.1]], col, K.steel, 16);
  m.lathe(0, 0, [[0.72, 0.5], [0.42, 0.5], [0.4, 0.12]], WHITE, K.plain, 16);
  for (const s of [-1, 1]) m.beam([s * 0.78, 0.7, 0], [s * 0.7, 2.05, 0], 0.06, STEEL);
  m.lathe(0, 0, [[0.98, 1.95], [1, 2.02], [0.55, 2.28], [0.04, 2.4]], [col, col, WHITE, WHITE], K.steel, 16);
  return m;
}
/** Сани горок: нос вперёд по v, рельсы на нуле. */
export function sled(): Modeller {
  const m = new Modeller(0, 0);
  m.box(0, 0, 0.5, 1.3, 0.02, 0.14, DARK, K.steel, 1, 1, DARK, false); m.box(0, 0.05, 0.62, 1.25, 0.14, 0.24, RED, K.steel, 1, 1, RED, false);
  for (const s of [-1, 1]) { m.quad([s * 0.31, 0.24, -0.55], [s * 0.31, 0.24, 0.65], [s * 0.36, 0.44, 0.7], [s * 0.36, 0.52, -0.55], RED, K.steel); m.beam([s * 0.34, 0.24, 0.12], [s * 0.34, 0.62, 0.2], 0.045, STEEL); m.beam([s * 0.34, 0.62, 0.2], [s * 0.26, 0.62, 0.2], 0.05, DARK); for (const v of [-0.45, 0.45]) m.box(s * 0.27, v, 0.08, 0.2, -0.05, 0.12, DARK, K.plain, 1, 1, DARK, false); }
  m.beam([0, 0.24, -0.5], [0, 0.95, -0.66], 0.42, RED); m.quad([-0.36, 0.24, 0.65], [0.36, 0.24, 0.65], [0.3, 0.5, 0.95], [-0.3, 0.5, 0.95], RED, K.steel); m.box(0, 0.05, 0.44, 0.9, 0.24, 0.3, DARK, K.plain, 1, 1, DARK, false);
  return m;
}

/** Гранитное яблоко в чаше фонтана. */
function apple(): Modeller {
  const m = new Modeller(FOUNTAIN.x, FOUNTAIN.z), rose: Rgb = [0.52, 0.27, 0.22], water: Rgb = [0.1, 0.26, 0.3];
  m.lathe(0, 0, [[4.4, -1.5], [4.4, 0.12], [3.2, 0.12], [3.2, 0.62], [2.75, 0.62], [2.75, 0.3]], STONE, K.plain, 36); m.lathe(0, 0, [[2.76, 0.4], [0.02, 0.4]], water, K.glass, 36); m.pillar(0, 0, 3.2, -1, 0.62);
  m.flood = 0.9; m.lathe(0, 0, [[1.15, 0.1], [1, 0.75], [0.8, 0.85]], STONE, K.plain, 24);
  m.lathe(0, 0, [[0.12, 1.02], [0.5, 0.84], [0.95, 1.0], [1.32, 1.5], [1.47, 2.1], [1.4, 2.65], [1.1, 3.05], [0.7, 3.2], [0.36, 3.12], [0.12, 2.86], [0.02, 2.8]], rose, K.plain, 32); m.pillar(0, 0, 1.4, 0.6, 3.2);
  m.beam([0, 2.8, 0], [0.12, 3.65, 0.05], 0.11, [0.3, 0.2, 0.12], K.plain); m.quad([0.1, 3.4, 0.05], [0.45, 3.5, 0.3], [0.95, 3.75, 0.2], [0.5, 3.68, -0.05], GREEN);
  m.flood = 0;
  // Скамьи кругом.
  for (let i = 0; i < 6; i++) { const a = (i / 6) * Math.PI * 2 + 0.5, u = Math.sin(a) * 6.4, v = Math.cos(a) * 6.4; m.box(u, v, 1.5, 0.5, -0.3, 0.44, WOOD, K.plain, 3, 3, WOOD); }
  return m;
}

/** Буквы из брусьев: точки в клетке 0…1 по ширине и высоте. */
const GLYPHS: Record<string, readonly (readonly number[])[]> = {
  А: [[0, 0, 0.5, 1], [0.5, 1, 1, 0], [0.22, 0.36, 0.78, 0.36]], Л: [[0, 0, 0.42, 1], [0.42, 1, 0.92, 1], [0.92, 1, 0.92, 0]], М: [[0, 0, 0, 1], [0, 1, 0.5, 0.35], [0.5, 0.35, 1, 1], [1, 1, 1, 0]],
  Т: [[0, 1, 1, 1], [0.5, 1, 0.5, 0]], Ы: [[0, 0, 0, 1], [0, 0.55, 0.42, 0.55], [0.42, 0.55, 0.6, 0.4], [0.6, 0.4, 0.6, 0.14], [0.6, 0.14, 0.42, 0], [0.42, 0, 0, 0], [1, 0, 1, 1]],
};
function letters(ground: Ground): Modeller {
  const m = new Modeller(LETTERS.x, LETTERS.z, Math.PI / 2), base = ground(LETTERS.x, LETTERS.z), H = 2.9, W = 1.9, GAP = 0.75, D = 0.5, all = 7 * W + 6 * GAP + 0.6;
  let top = -9;
  for (let i = -4; i <= 4; i++) top = Math.max(top, ground(...m.at((i / 8) * all, 0)) - base);
  const y = top + 0.35;
  m.box(0, 0, all + 1.6, 2.2, -4, y, STONE, K.plain, 3, 3, PAVE);
  m.flood = 1;
  // Сердце: две дуги и остриё.
  const heart: [number, number][] = [];
  for (let i = 0; i < 28; i++) { const a = (i / 28) * Math.PI * 2; heart.push([(16 * Math.sin(a) ** 3) / 17, (13 * Math.cos(a) - 5 * Math.cos(2 * a) - 2 * Math.cos(3 * a) - Math.cos(4 * a)) / 17]); }
  const u0 = -all / 2 + W / 2, cy = y + H * 0.54;
  heart.forEach((p, i) => { const q = heart[(i + 1) % 28]!, P = (o: readonly number[], v: number): P3 => [u0 + o[0]! * 1.15, cy + o[1]! * 1.45, v], c: P3 = [u0, cy, D / 2], e: P3 = [u0, cy, -D / 2]; m.quad(c, P(q, D / 2), P(p, D / 2), P(p, D / 2), RED); m.quad(e, P(p, -D / 2), P(q, -D / 2), P(q, -D / 2), RED); m.quad(P(p, -D / 2), P(p, D / 2), P(q, D / 2), P(q, -D / 2), RED); });
  [...'АЛМАТЫ'].forEach((ch, k) => { const o = -all / 2 + (k + 1) * (W + GAP) + 0.5; for (const [a, b, c, d] of GLYPHS[ch]!) m.beam([o + a! * W, y + 0.25 + b! * (H - 0.5), 0], [o + c! * W, y + 0.25 + d! * (H - 0.5), 0], D, WHITE, K.plain); });
  m.block(0, 0, all, D, y, y + H);
  return m;
}

/** Стена для лазанья: три щита под навесом, цветные зацепы. */
function climbing(): Modeller {
  const m = new Modeller(CLIMB.x, CLIMB.z), H = 11;
  m.box(0, 1.5, 15, 7, -1, 0.12, PAVE, K.plain, 3, 3, [0.24, 0.3, 0.36]); m.box(0, 3.4, 15, 1.4, 0.12, H, STEEL, K.steel, 3, 3, DARK);
  let seed = 7;
  const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
  for (let k = 0; k < 3; k++) {
    const u = -5 + k * 5, col: Rgb = [[0.72, 0.7, 0.64], [0.3, 0.42, 0.5], [0.78, 0.5, 0.3]][k] as unknown as Rgb, F = (a: number, y: number, v: number): P3 => [u + a, y, v];
    // Внизу отвесно, выше нависает.
    m.quad(F(2.4, 0.12, 2.68), F(-2.4, 0.12, 2.68), F(-2.4, 5, 2.68), F(2.4, 5, 2.68), col); m.quad(F(2.4, 5, 2.68), F(-2.4, 5, 2.68), F(-2.4, 9.4, 1.4), F(2.4, 9.4, 1.4), col); m.quad(F(2.4, 9.4, 1.4), F(-2.4, 9.4, 1.4), F(-2.4, H, 1.4), F(2.4, H, 1.4), col);
    m.quad(F(2.4, H, 1.4), F(-2.4, H, 1.4), F(-2.4, H, 2.8), F(2.4, H, 2.8), DARK);
    for (let i = 0; i < 38; i++) { const y = 0.7 + rnd() * 9.8, a = (rnd() - 0.5) * 4.4, v = y < 5 ? 2.68 : y < 9.4 ? 2.68 - ((y - 5) / 4.4) * 1.28 : 1.4; m.box(u + a, v - 0.06, 0.16 + rnd() * 0.12, 0.16, y, y + 0.12 + rnd() * 0.08, [RED, YELLOW, GREEN, BLUE, WHITE][(rnd() * 5) | 0]!, K.plain, 1, 1, WHITE, false); }
  }
  m.sign('СКАЛОДРОМ', 0, H + 0.6, 2.6, 7, 1, Math.PI, '#ffffff', '#1d5486');
  return m;
}

/** Горка, качели, карусель, песочница на резиновом покрытии. */
function play(ground: Ground): Modeller {
  const m = new Modeller(PLAY.x, PLAY.z), base = ground(PLAY.x, PLAY.z), mat = (u: number, v: number, r: number, c: Rgb): number => { let y = -9; for (let i = 0; i < 8; i++) y = Math.max(y, ground(PLAY.x + u + Math.cos(i * 0.785) * r, PLAY.z + v + Math.sin(i * 0.785) * r) - base); y += 0.06; m.prism(Modeller.circle(u, v, r, 26), y - 2, y, STONE, K.plain, 3, 3, c); m.pillar(u, v, r, y - 2, y); return y; };
  let y = mat(-1, -14, 5.6, [0.62, 0.24, 0.18]);
  // Домик с горкой.
  for (const a of [-0.9, 0.9]) for (const b of [-0.9, 0.9]) m.box(-2.2 + a, -14 + b, 0.14, 0.14, y, y + 3.4, BLUE, K.plain, 1, 1, null, false);
  m.box(-2.2, -14, 2, 2, y + 1.5, y + 1.62, WOOD, K.plain, 3, 3, WOOD); m.gable(-2.2, -14, 2.5, 2.5, y + 3.4, 0.9, RED, YELLOW);
  m.quad([-1.2, y + 1.6, -14.45], [-1.2, y + 1.6, -13.55], [2.6, y + 0.25, -13.55], [2.6, y + 0.25, -14.45], YELLOW, K.steel); for (const s of [-14.45, -13.55]) m.beam([-1.2, y + 1.85, s], [2.6, y + 0.45, s], 0.12, YELLOW);
  for (let i = 0; i < 5; i++) m.beam([-3.3 - i * 0.05, y + 0.3 + i * 0.3, -14.4], [-3.3 - i * 0.05, y + 0.3 + i * 0.3, -13.6], 0.06, STEEL);
  y = mat(0.6, -1, 5.2, [0.2, 0.42, 0.56]);
  // Качели.
  for (const s of [-1, 1]) for (const e of [-1, 1]) m.beam([0.6 + s * 2.6, y, -1 + e * 1.1], [0.6 + s * 2.6, y + 2.5, -1], 0.1, RED);
  m.beam([-2, y + 2.5, -1], [3.2, y + 2.5, -1], 0.12, RED); for (const s of [-1.2, 1.2]) { for (const e of [-0.2, 0.2]) m.beam([0.6 + s + e, y + 2.5, -1], [0.6 + s + e, y + 0.5, -1], 0.03, STEEL); m.box(0.6 + s, -1, 0.5, 0.24, y + 0.46, y + 0.52, DARK, K.plain, 1, 1, DARK, false); }
  y = mat(3.4, 12.5, 5, [0.3, 0.5, 0.26]);
  // Карусель и песочница.
  m.lathe(3.4, 11, [[0.02, y + 0.3], [1.5, y + 0.3], [1.5, y + 0.2], [0.3, y + 0.1]], [YELLOW, YELLOW, RED, DARK], K.steel, 20); m.beam([3.4, y, 11], [3.4, y + 1, 11], 0.12, STEEL); m.pillar(3.4, 11, 1.5, y, y + 0.3);
  for (let i = 0; i < 6; i++) { const a = (i / 6) * Math.PI * 2; m.beam([3.4 + Math.sin(a) * 1.3, y + 0.3, 11 + Math.cos(a) * 1.3], [3.4 + Math.sin(a) * 1.3, y + 0.95, 11 + Math.cos(a) * 1.3], 0.05, RED); m.beam([3.4, y + 0.95, 11], [3.4 + Math.sin(a) * 1.3, y + 0.95, 11 + Math.cos(a) * 1.3], 0.05, RED); }
  m.prism(Modeller.rect(3.4, 15, 2.6, 2.2), y, y + 0.22, WOOD, K.plain, 3, 3, [0.76, 0.64, 0.42]);
  return m;
}

/** Тир: открытый прилавок, мишени у задней стены. */
function range(): Modeller {
  const m = new Modeller(RANGE.x, RANGE.z, -Math.PI / 2);
  m.box(0, 0, 10, 12, -1.5, 0.1, PAVE, K.plain, 3, 3, WOOD); m.box(0, -5.7, 10, 0.3, 0.1, 3.2, WOOD, K.plain, 3, 3, null); for (const s of [-1, 1]) m.box(s * 4.85, -0.5, 0.3, 10.6, 0.1, 3.2, GREEN, K.plain, 3, 3, null);
  m.box(0, -0.3, 10.8, 12.4, 3.2, 3.5, GREEN, K.plain, 3, 3, DARK); m.box(0, 4.2, 9.4, 0.7, 0.1, 1.1, WOOD, K.plain, 3, 3, [0.62, 0.48, 0.3]);
  for (let i = 0; i < 7; i++) { const u = -3.9 + i * 1.3, y = 1.3 + (i % 3) * 0.5; for (const [r, c] of [[0.42, WHITE], [0.28, RED], [0.12, WHITE]] as const) { const v = -5.5 + (0.45 - r) * 0.12, ring = Array.from({ length: 12 }, (_, k): P3 => [u + Math.sin((k / 6) * Math.PI) * r, y + Math.cos((k / 6) * Math.PI) * r, v]); ring.forEach((p, k) => m.quad([u, y, v], ring[(k + 1) % 12]!, p, p, c)); } }
  m.sign('ТИР', 0, 4, 5.95, 3.6, 0.9, 0, '#ffffff', '#245a34');
  return m;
}

/** Лавки с сувенирами и едой у фонтана. */
function stalls(ground: Ground): Modeller {
  const cx = 2690, cz = 3145, m = new Modeller(cx, cz), base = ground(cx, cz);
  const LIST: [number, number, number, string, Rgb, string][] = [[-12, -20, 1.2, 'СУВЕНИРЫ', RED, '#8f1f18'], [-13.5, -14.5, 1.4, 'КОФЕ', WOOD, '#4a3422'], [-14, -9, 1.57, 'САМСА', YELLOW, '#8a5a10'], [18, -26, -1.3, 'МОРОЖЕНОЕ', BLUE, '#1d5486'], [19, -20.5, -1.45, 'ТЮБЕТЕЙКИ', GREEN, '#245a34'], [19.5, -15, -1.57, 'КУКУРУЗА', YELLOW, '#8a5a10']];
  for (const [u, v, turn, text, col, back] of LIST) {
    const y = ground(cx + u, cz + v) - base, s = Math.sin(turn), c = Math.cos(turn), P = (a: number, b: number): [number, number] => [u + b * s + a * c, v + b * c - a * s], ring = (a: number, b: number, w: number, d: number) => [P(a - w / 2, b - d / 2), P(a + w / 2, b - d / 2), P(a + w / 2, b + d / 2), P(a - w / 2, b + d / 2)];
    m.prism(ring(0, -0.9, 3.4, 0.2), y - 1, y + 2.6, col, K.plain, 3, 3, null); for (const e of [-1, 1]) m.prism(ring(e * 1.6, 0, 0.2, 2), y - 1, y + 2.6, col, K.plain, 3, 3, null);
    m.prism(ring(0, 0, 3.4, 2), y - 1, y + 0.1, STONE, K.plain, 3, 3, WOOD); m.prism(ring(0, 0.85, 3, 0.4), y, y + 1.05, WHITE, K.plain, 3, 3, WOOD); m.prism(ring(0, 0.2, 3.7, 2.5), y + 2.6, y + 2.75, col, K.steel, 3, 3, DARK);
    m.block(...P(0, 0), 3.4, 2, y - 0.5, y + 2.7, turn);
    // Полосатая маркиза и товар на прилавке.
    for (let i = 0; i < 7; i++) { const a = -1.75 + i * 0.5, q = (e: number, b: number, h: number): P3 => { const [x, z] = P(e, b); return [x, y + h, z]; }; m.quad(q(a, 2.1, 2.2), q(a + 0.5, 2.1, 2.2), q(a + 0.5, 1.4, 2.62), q(a, 1.4, 2.62), i % 2 ? WHITE : col); }
    for (let i = 0; i < 9; i++) m.prism(ring(-1.3 + i * 0.32, 0.85, 0.2, 0.2), y + 1.05, y + 1.2 + ((i * 7) % 4) * 0.06, [RED, YELLOW, GREEN, BLUE, WHITE][(i * 3) % 5]!, K.plain, 1, 1, [RED, YELLOW, GREEN, BLUE, WHITE][(i * 3) % 5]!);
    const [x, z] = P(0, 1.46); m.sign(text, x, y + 3.05, z, 3, 0.56, turn, '#ffffff', back);
  }
  return m;
}
