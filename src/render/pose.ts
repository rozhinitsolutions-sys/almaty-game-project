import { BONES, PARENT } from '../world/bones';
import { BIKE, KICK, turned } from '../world/cycleShape';
import { clamp, lerp } from '../world/math';

/** Градусы по циклу шага, начиная с касания пяткой: бедро, колено, стопа. По данным анализа походки, бедро и колено подогнаны так, чтобы опорная стопа не скользила: длину шага даёт stepOf в world/gait.ts. */
const WALK_HIP = [23.1, 23, 20.6, 13.3, 7, 0, -5.6, -10, -12, -9.6, -2.1, 1.3, 11.6, 22.1, 29.3, 33, 33.4, 31.4, 28.3, 25];
const WALK_KNEE = [6.5, 13.3, 17.6, 13.8, 11.6, 7.6, 6, 6.4, 10, 18.5, 35.6, 52, 62, 60, 48, 30, 14.4, 4.8, 2.1, 4.5];
const WALK_FOOT = [0, -6, -3, 2, 6, 8, 10, 11, 7, -6, -18, -14, -4, 2, 3, 2, 1, 0, 0, 0];
const RUN_HIP = [32, 30, 21.6, 12, 3.5, -2.1, -3, -1, 1, 5.6, 20.4, 35.4, 47.3, 54, 56, 54.4, 51.9, 48.8, 45.5, 38.4];
const RUN_KNEE = [23.9, 39.5, 43.9, 36.4, 23.8, 12.4, 7.8, 25, 48.9, 82.8, 100.6, 104.6, 96.8, 80, 59.6, 39.3, 24.5, 14.6, 11.1, 17.3];
const RUN_FOOT = [4, 12, 16, 14, 6, -6, -20, -26, -18, -10, -4, 0, 2, 4, 4, 4, 4, 4, 4, 4];
const RAD = Math.PI / 180;
const at = (t: readonly number[], phase: number) => { const u = ((((phase / (Math.PI * 2)) % 1) + 1) % 1) * t.length, i = Math.floor(u), f = u - i; return (t[i]! * (1 - f) + t[(i + 1) % t.length]! * f) * RAD; };

export interface Stance {
  x: number; y: number; z: number; yaw: number;
  /** Фаза: π на каждый шаг. */
  gait: number; speed: number;
  /** 0 стоит, 1 лежит головой по fallYaw. */
  fall: number; fallYaw: number;
  /** 0..1: в воздухе. */
  air: number;
  /** Поворот головы, рад. */
  look: number;
  /** 0..1: говорит. */
  talk: number;
  /** Вес тела: наклон вперёд при разгоне (назад при торможении) и вбок в повороте, рад. */
  push: number; bank: number;
  /** Своё время: дыхание и переминание. */
  time: number; seed: number;
  /** 0..1: несёт зонт в правой руке. */
  umbrella: number;
  /** Сидит в машине: матрица сиденья 3×4 строками, начало в точке таза. */
  seat: Float32Array | null;
  /** Сидит за штурвалом: 0..1. */
  hands: number;
  /** Поворот руля в руках, −1..1. */
  steer: number;
  /** Кисти держат эти точки мира: левая, правая. */
  grip: Float32Array | null;
  /** Камера в глазах: голову не рисуем. */
  headless: boolean;
  sky: SkyStance | null;
  /** Едет на велосипеде или самокате. */
  mount: Mounted | null;
  /** Прежняя поза, матрицы костей в мире: из неё тело плавно переходит в новую, turn 0..1. */
  from: Float32Array | null; turn: number;
}
/** В воздухе: open 0 падает, 1 висит под куполом; dive вниз головой; brake затянутые клеванты; наклоны в радианах. */
export interface SkyStance { open: number; dive: number; bank: number; swing: number; brake: number }
/** Велосипед (1) или самокат (2): матрица рамы 3×4, начало на земле между колёсами, +z вперёд, +x влево. gait — угол шатуна. */
export interface Mounted { kind: number; m: Float32Array; /** Поворот руля, рад. */ steer: number; /** 0..1: нога на земле. */ rest: number; /** 0..1: стоит на педалях. */ up: number }
export const emptyStance = (): Stance => ({ mount: null, x: 0, y: 0, z: 0, yaw: 0, gait: 0, speed: 0, fall: 0, fallYaw: 0, air: 0, look: 0, talk: 0, push: 0, bank: 0, time: 0, seed: 0, umbrella: 0, seat: null, hands: 0, steer: 0, grip: null, headless: false, sky: null, from: null, turn: 1 });

const N = BONES.length;
/** Матрицы 3×4 костей в мировых координатах. Точки позы покоя переводятся сразу в мир. */
export const poseMatrices = new Float32Array(N * 12);
const M = poseMatrices;
const root = new Float32Array(12);
const Rz = new Float64Array(9);

/** M[b] = M[parent] · T(j) · R · T(−j). R строкой. */
function bone(b: number, j: readonly number[], R: Float64Array): void {
  const p = PARENT[b]!, o = b * 12, S = p < 0 ? root : M, q = p < 0 ? 0 : p * 12;
  const x = j[0]!, y = j[1]!, z = j[2]!;
  // Сдвиг: j − R·j.
  const tx = x - (R[0]! * x + R[1]! * y + R[2]! * z), ty = y - (R[3]! * x + R[4]! * y + R[5]! * z), tz = z - (R[6]! * x + R[7]! * y + R[8]! * z);
  for (let r = 0; r < 3; r++) {
    const a = S[q + r * 4]!, c = S[q + r * 4 + 1]!, d = S[q + r * 4 + 2]!;
    M[o + r * 4] = a * R[0]! + c * R[3]! + d * R[6]!;
    M[o + r * 4 + 1] = a * R[1]! + c * R[4]! + d * R[7]!;
    M[o + r * 4 + 2] = a * R[2]! + c * R[5]! + d * R[8]!;
    M[o + r * 4 + 3] = a * tx + c * ty + d * tz + S[q + r * 4 + 3]!;
  }
}
/** Порядок: сначала вокруг Z, потом X, потом Y. */
function euler(x: number, y: number, z: number): Float64Array {
  const cx = Math.cos(x), sx = Math.sin(x), cy = Math.cos(y), sy = Math.sin(y), cz = Math.cos(z), sz = Math.sin(z);
  Rz[0] = cy * cz + sy * sx * sz; Rz[1] = -cy * sz + sy * sx * cz; Rz[2] = sy * cx;
  Rz[3] = cx * sz; Rz[4] = cx * cz; Rz[5] = -sx;
  Rz[6] = -sy * cz + cy * sx * sz; Rz[7] = sy * sz + cy * sx * cz; Rz[8] = cy * cx;
  return Rz;
}
/** Сгиб вокруг оси X, повёрнутой в плоскости тела на угол a: предплечье в позе покоя смотрит вбок. */
function tilted(flex: number, a: number): Float64Array {
  const c = Math.cos(a), s = Math.sin(a), cf = Math.cos(flex), sf = Math.sin(flex);
  Rz[0] = c * c + s * s * cf; Rz[1] = c * s * (1 - cf); Rz[2] = s * sf;
  Rz[3] = c * s * (1 - cf); Rz[4] = s * s + c * c * cf; Rz[5] = -c * sf;
  Rz[6] = -s * sf; Rz[7] = c * sf; Rz[8] = cf;
  return Rz;
}
/** Поднятая рука тянет за собой плечо: ключица идёт вверх, и плечо не проваливается. raise — угол от опущенной руки. */
function shrug(arm: number, raise: number): void {
  const o = arm * 12, p = PARENT[arm]! * 12, k = Math.max(0, raise - 0.35) * 0.036;
  for (let r = 0; r < 3; r++) M[o + r * 4 + 3]! += M[p + r * 4 + 1]! * k;
}
const footLow = (b: number, j: readonly number[], toe: number) => {
  const o = b * 12, y = (x: number, yy: number, z: number) => M[o + 4]! * x + M[o + 5]! * yy + M[o + 6]! * z + M[o + 7]!;
  return Math.min(y(j[0]!, 0, j[2]! - 0.055), y(j[0]!, 0, j[2]! + toe));
};

const LIDS = BONES.indexOf('lids'), EYE_L = BONES.indexOf('eyeL'), EYE_R = BONES.indexOf('eyeR'), JAW = BONES.indexOf('jaw');
/** Насколько опускается веко, чтобы глаз закрылся, рад. */
const SHUT = 0.64;
const chance = (k: number, seed: number) => { const v = Math.sin(k * 127.1 + seed * 311.7) * 43758.5453; return v - Math.floor(v); };
/** Моргание 0..1: раз в 2–6 секунд, закрывается вдвое быстрее, чем открывается, иногда дважды подряд. */
export function blink(time: number, seed: number): number {
  const t = time + seed * 50, k = Math.floor(t / 3.6), d = t - k * 3.6 - chance(k, seed) * 2.6, one = (q: number) => (q < 0 || q > 0.26 ? 0 : q < 0.08 ? q / 0.08 : q < 0.11 ? 1 : (0.26 - q) / 0.15);
  return Math.max(one(d), chance(k + 0.5, seed) > 0.8 ? one(d - 0.34) : 0);
}
/** Лицо: веки, взгляд и рот. Взгляд перескакивает с места на место и опережает поворот головы. */
function face(s: Stance, joints: readonly (readonly number[])[]): void {
  const t = s.time + s.seed * 31, k = Math.floor(t / 1.9), f = clamp((t - k * 1.9) / 0.06, 0, 1);
  const side = clamp(lerp(chance(k - 1, s.seed) - 0.5, chance(k, s.seed) - 0.5, f) * 0.42 + s.look * 0.3, -0.42, 0.42), up = lerp(chance(k - 0.7, s.seed) - 0.5, chance(k + 0.3, s.seed) - 0.5, f) * 0.14;
  const shut = Math.max(blink(s.time, s.seed), s.fall > 0.7 ? 1 : 0);
  bone(LIDS, joints[LIDS]!, euler(lerp(up * 0.8, SHUT, shut), 0, 0));
  bone(EYE_L, joints[EYE_L]!, euler(up, side, 0)); bone(EYE_R, joints[EYE_R]!, euler(up, side, 0));
  const say = s.talk > 0 ? s.talk * Math.max(0, Math.sin(s.time * 17) * 0.55 + Math.sin(s.time * 10.7 + 1) * 0.45) : 0;
  bone(JAW, joints[JAW]!, euler(say * 0.13, 0, 0));
}

/** Сидит на заднем сиденье: колени согнуты, руки на бёдрах, голова чуть качается вместе с машиной. */
function sit(s: Stance, joints: readonly (readonly number[])[], scale: number): void {
  const J = (i: number) => joints[i]!, m = s.seat!, k = Math.min(scale, 1), p = J(0), breathe = Math.sin(s.time * 1.7 + s.seed * 9) * 0.008;
  for (let r = 0; r < 3; r++) {
    const a = m[r * 4]! * k, b = m[r * 4 + 1]! * k, c = m[r * 4 + 2]! * k;
    root[r * 4] = a; root[r * 4 + 1] = b; root[r * 4 + 2] = c; root[r * 4 + 3] = m[r * 4 + 3]! - a * p[0]! - b * p[1]! - c * p[2]!;
  }
  bone(0, p, euler(-0.3, 0, 0)); bone(1, J(1), euler(0.1, 0, 0)); bone(2, J(2), euler(0.12 + breathe, 0, 0));
  bone(3, J(3), euler(0.06, s.look * 0.4, 0)); bone(4, J(4), euler(0.04, s.look * 0.7, 0));
  for (const [side, arm, elbow, hand, hip, knee, foot] of [[1, 5, 7, 9, 11, 13, 15], [-1, 6, 8, 10, 12, 14, 16]] as const) {
    const a = J(arm), e = J(elbow), hang = Math.atan2(Math.abs(e[0]! - a[0]!), a[1]! - e[1]!);
    bone(arm, a, euler(-0.36 - s.hands * 0.24 + side * s.steer * 0.3, 0, -side * (hang - 0.06))); bone(elbow, e, tilted(-0.95 - s.hands * 0.15, side * (hang - 0.06))); bone(hand, J(hand), euler(0, 0, 0));
    bone(hip, J(hip), euler(-1.2, 0, side * 0.06)); bone(knee, J(knee), euler(1.5, 0, 0)); bone(foot, J(foot), euler(0, 0, 0));
    if (s.grip) reach(arm, elbow, hand, a, e, J(hand), s.grip, side > 0 ? 0 : 3, side, m);
  }
  if (s.headless) for (const b of [3, 4]) { const o = b * 12, j = J(3), q = 24, x = M[q]! * j[0]! + M[q + 1]! * j[1]! + M[q + 2]! * j[2]! + M[q + 3]!, y = M[q + 4]! * j[0]! + M[q + 5]! * j[1]! + M[q + 6]! * j[2]! + M[q + 7]!, z = M[q + 8]! * j[0]! + M[q + 9]! * j[1]! + M[q + 10]! * j[2]! + M[q + 11]!; M.fill(0, o, o + 12); M[o + 3] = x; M[o + 7] = y; M[o + 11] = z; }
  face(s, joints);
}

const A3 = new Float64Array(3), B3 = new Float64Array(3), W3 = new Float64Array(3);
const spot = (o: number, j: readonly number[], out: Float64Array) => { for (let r = 0; r < 3; r++) out[r] = M[o + r * 4]! * j[0]! + M[o + r * 4 + 1]! * j[1]! + M[o + r * 4 + 2]! * j[2]! + M[o + r * 4 + 3]!; };
/** Поворачивает кость b вслед за родителем так, чтобы точка to встала в сторону (tx, ty, tz) от сустава j. */
function aim(b: number, from: number, j: readonly number[], to: readonly number[], tx: number, ty: number, tz: number): void {
  const p = from * 12, o = b * 12;
  spot(p, j, W3); const x = W3[0]!, y = W3[1]!, z = W3[2]!;
  spot(p, to, W3); let ax = W3[0]! - x, ay = W3[1]! - y, az = W3[2]! - z; const al = Math.hypot(ax, ay, az) || 1, tl = Math.hypot(tx, ty, tz) || 1;
  ax /= al; ay /= al; az /= al; tx /= tl; ty /= tl; tz /= tl;
  const vx = ay * tz - az * ty, vy = az * tx - ax * tz, vz = ax * ty - ay * tx, c = ax * tx + ay * ty + az * tz, k = 1 / Math.max(1 + c, 1e-4);
  const r0 = c + vx * vx * k, r1 = vx * vy * k - vz, r2 = vx * vz * k + vy, r3 = vx * vy * k + vz, r4 = c + vy * vy * k, r5 = vy * vz * k - vx, r6 = vx * vz * k - vy, r7 = vy * vz * k + vx, r8 = c + vz * vz * k;
  for (let i = 0; i < 3; i++) { const u = M[p + i]!, v = M[p + 4 + i]!, w = M[p + 8 + i]!; M[o + i] = r0 * u + r1 * v + r2 * w; M[o + 4 + i] = r3 * u + r4 * v + r5 * w; M[o + 8 + i] = r6 * u + r7 * v + r8 * w; }
  for (let i = 0; i < 3; i++) { const q = o + i * 4; M[q + 3] = (i === 0 ? x : i === 1 ? y : z) - M[q]! * j[0]! - M[q + 1]! * j[1]! - M[q + 2]! * j[2]!; }
}
/**
 * Конечность из двух костей тянется концом к точке (tx, ty, tz): плечо — локоть — кисть или бедро — колено — стопа.
 * seat — оси опоры, сгиб уходит в сторону (pu, pv, pw) по этим осям.
 */
function limb(one: number, two: number, a: readonly number[], e: readonly number[], h: readonly number[], tx: number, ty: number, tz: number, seat: Float32Array, pu: number, pv: number, pw: number): void {
  const up = PARENT[one]!, p = up * 12;
  spot(p, a, A3); spot(p, e, B3); const l1 = Math.hypot(B3[0]! - A3[0]!, B3[1]! - A3[1]!, B3[2]! - A3[2]!), size = Math.hypot(M[p]!, M[p + 4]!, M[p + 8]!), l2 = Math.hypot(h[0]! - e[0]!, h[1]! - e[1]!, h[2]! - e[2]!) * size;
  let dx = tx - A3[0]!, dy = ty - A3[1]!, dz = tz - A3[2]!; const full = Math.hypot(dx, dy, dz) || 1, d = Math.min(full, (l1 + l2) * 0.995); dx /= full; dy /= full; dz /= full;
  const along = (l1 * l1 - l2 * l2 + d * d) / (2 * d), off = Math.sqrt(Math.max(0, l1 * l1 - along * along));
  // Сгиб поперёк линии от начала к концу.
  let px = seat[0]! * pu + seat[1]! * pv + seat[2]! * pw, py = seat[4]! * pu + seat[5]! * pv + seat[6]! * pw, pz = seat[8]! * pu + seat[9]! * pv + seat[10]! * pw; const t = px * dx + py * dy + pz * dz; px -= dx * t; py -= dy * t; pz -= dz * t; const pl = Math.hypot(px, py, pz) || 1;
  const ex = dx * along + (px / pl) * off, ey = dy * along + (py / pl) * off, ez = dz * along + (pz / pl) * off;
  aim(one, up, a, e, ex, ey, ez); aim(two, one, e, h, dx * d - ex, dy * d - ey, dz * d - ez);
}
/** Рука тянется к точке: локоть опущен и чуть в сторону. */
function reach(arm: number, elbow: number, hand: number, a: readonly number[], e: readonly number[], h: readonly number[], grip: Float32Array, g: number, side: number, seat: Float32Array): void {
  limb(arm, elbow, a, e, h, grip[g]!, grip[g + 1]!, grip[g + 2]!, seat, side * 0.55, -1, 0); bone(hand, h, euler(0, 0, 0));
}

const P3 = new Float64Array(3), Q2 = { x: 0, z: 0 };
/** Точка рамы в мире. */
const onFrame = (m: Float32Array, x: number, y: number, z: number): void => { for (let r = 0; r < 3; r++) P3[r] = m[r * 4]! * x + m[r * 4 + 1]! * y + m[r * 4 + 2]! * z + m[r * 4 + 3]!; };
/** Стопа держится рамы, а не голени: наклон tilt носком вниз, разворот out наружу. */
function level(foot: number, j: readonly number[], m: Float32Array, k: number, tilt: number, out: number): void {
  const o = foot * 12, q = PARENT[foot]! * 12, R = euler(tilt, out, 0);
  spot(q, j, W3); const x = W3[0]!, y = W3[1]!, z = W3[2]!;
  for (let r = 0; r < 3; r++) for (let c = 0; c < 3; c++) M[o + r * 4 + c] = (m[r * 4]! * R[c]! + m[r * 4 + 1]! * R[3 + c]! + m[r * 4 + 2]! * R[6 + c]!) * k;
  for (let i = 0; i < 3; i++) { const e = o + i * 4; M[e + 3] = (i === 0 ? x : i === 1 ? y : z) - M[e]! * j[0]! - M[e + 1]! * j[1]! - M[e + 2]! * j[2]!; }
}
/** На велосипеде ноги идут за педалями, на самокате стоят на деке одна за другой. Остановился — одна нога на земле. */
function astride(s: Stance, q: Mounted, joints: readonly (readonly number[])[], k: number): void {
  const J = (i: number) => joints[i]!, { m } = q, bike = q.kind === 1, p = J(0), breathe = Math.sin(s.time * 1.9) * 0.01, work = bike ? Math.sin(s.gait) * 0.03 * (1 - q.rest) : 0;
  // Таз: на седле, стоя на педалях выше и впереди; на самокате над декой.
  const hipY = bike ? BIKE.saddle[0] + 0.075 + q.up * 0.1 - q.rest * 0.02 : KICK.deck + (p[1]! - 0.02) * k - 0.055, hipZ = bike ? BIKE.saddle[1] + 0.02 + q.up * 0.26 : -0.17, hipX = bike ? work * 0.35 * (1 + q.up * 2) + q.rest * 0.03 : 0;
  onFrame(m, hipX, hipY, hipZ);
  for (let r = 0; r < 3; r++) { const a = m[r * 4]! * k, b = m[r * 4 + 1]! * k, c = m[r * 4 + 2]! * k; root[r * 4] = a; root[r * 4 + 1] = b; root[r * 4 + 2] = c; root[r * 4 + 3] = P3[r]! - a * p[0]! - b * p[1]! - c * p[2]!; }
  const lean = bike ? 0.2 + q.up * 0.16 : 0.03;
  bone(0, p, euler(lean, bike ? 0 : -0.16, -work)); bone(1, J(1), euler(bike ? 0.15 : 0.03, bike ? 0 : 0.06, work * 0.7)); bone(2, J(2), euler((bike ? 0.16 : 0.02) + breathe, bike ? 0 : 0.1, work * 0.5));
  // Голова держится по дороге, а не по наклону спины.
  bone(3, J(3), euler(bike ? -0.22 : -0.02, s.look * 0.4, 0)); bone(4, J(4), euler(bike ? -0.26 - q.up * 0.16 : -0.03, s.look * 0.6, 0));
  const grip = bike ? BIKE.grip : KICK.grip, axis = bike ? BIKE.head[1]![1] : KICK.stem[1]![1];
  for (const [side, arm, elbow, hand, hip, knee, foot] of [[1, 5, 7, 9, 11, 13, 15], [-1, 6, 8, 10, 12, 14, 16]] as const) {
    turned(side * grip[0], grip[2] - 0.055, axis, q.steer, Q2); onFrame(m, Q2.x, grip[1] + 0.03, Q2.z);
    bone(arm, J(arm), euler(0, 0, 0)); limb(arm, elbow, J(arm), J(elbow), J(hand), P3[0]!, P3[1]!, P3[2]!, m, side * (bike ? 0.55 : 0.5), -1, bike ? -0.25 : -0.5); bone(hand, J(hand), euler(0, 0, 0));
    const down = side > 0 ? q.rest : 0, y0 = J(foot)[1]! * k;
    let x = side * 0.035, y: number, z: number, tilt = 0, out = 0;
    if (bike) {
      // Педаль под подушечкой стопы: лодыжка выше и позади. В верхней точке носок чуть опущен.
      const a = s.gait + (side > 0 ? 0 : Math.PI), c = Math.cos(a), n = Math.sin(a); tilt = 0.16 - c * 0.12 + n * 0.1;
      x = side * (BIKE.foot + 0.005); y = BIKE.bottom[0] + c * BIKE.crank + y0 + 0.02 + tilt * 0.12; z = BIKE.bottom[1] + n * BIKE.crank - 0.115;
    } else { y = KICK.deck + y0; z = side > 0 ? 0.13 : -0.17; out = side > 0 ? 0.1 : -0.5; }
    // Опорная нога: в сторону и на землю.
    x = lerp(x, side * 0.3, down); y = lerp(y, y0 + 0.015, down); z = lerp(z, bike ? -0.06 : -0.02, down); tilt *= 1 - down; out = lerp(out, side * 0.18, down);
    onFrame(m, x, y, z); limb(hip, knee, J(hip), J(knee), J(foot), P3[0]!, P3[1]!, P3[2]!, m, side * (bike ? 0.12 : 0.1), 0, 1); level(foot, J(foot), m, k, tilt, out);
  }
  face(s, joints);
}

/** Падает плашмя с раскинутыми руками или висит в подвеске, держа клеванты. */
function sky(s: Stance, joints: readonly (readonly number[])[], scale: number): void {
  const J = (i: number) => joints[i]!, k = s.sky!, o = k.open, p = J(2), flap = (1 - o) * Math.sin(s.time * 9) * 0.03;
  const tilt = lerp(lerp(1.4, 2.45, k.dive), -k.swing, o), cy = Math.cos(s.yaw), sy = Math.sin(s.yaw), R = euler(tilt, 0, 0), cb = Math.cos(-k.bank), sb = Math.sin(-k.bank);
  // Поворот: курс · крен вокруг носа · наклон вперёд.
  const m = [0, 0, 0, 0, 0, 0, 0, 0, 0];
  for (let c = 0; c < 3; c++) { const x = cb * R[c]! - sb * R[3 + c]!, y = sb * R[c]! + cb * R[3 + c]!, z = R[6 + c]!; m[c] = cy * x + sy * z; m[3 + c] = y; m[6 + c] = -sy * x + cy * z; }
  const at = [s.x, s.y + p[1]! * scale, s.z];
  for (let r = 0; r < 3; r++) { for (let c = 0; c < 3; c++) root[r * 4 + c] = m[r * 3 + c]! * scale; root[r * 4 + 3] = at[r]! - scale * (m[r * 3]! * p[0]! + m[r * 3 + 1]! * p[1]! + m[r * 3 + 2]! * p[2]!); }
  const arch = (1 - o) * -0.16;
  bone(0, J(0), euler(arch + o * 0.08, 0, 0)); bone(1, J(1), euler(arch, 0, 0)); bone(2, J(2), euler(arch * 0.6, 0, 0));
  bone(3, J(3), euler(lerp(-0.35, 0.05, o), s.look * 0.4, 0)); bone(4, J(4), euler(lerp(-0.45, 0.12, o), s.look * 0.6, 0));
  for (const [side, arm, elbow, hand, hip, knee, foot] of [[1, 5, 7, 9, 11, 13, 15], [-1, 6, 8, 10, 12, 14, 16]] as const) {
    const a = J(arm), e = J(elbow), hang = Math.atan2(Math.abs(e[0]! - a[0]!), a[1]! - e[1]!), pull = clamp(k.brake + side * k.bank * 0.9, 0, 1);
    const open = lerp(lerp(1.75, 0.35, k.dive), lerp(2.72, 1.5, pull), o) + flap;
    bone(arm, a, euler(lerp(0.12, -0.18, o), 0, -side * (hang - open)));
    shrug(arm, open);
    bone(elbow, e, tilted(-lerp(lerp(0.75, 0.15, k.dive), lerp(0.35, 1.7, pull), o), side * (hang - open)));
    bone(hand, J(hand), euler(0, 0, 0));
    bone(hip, J(hip), euler(lerp(0.12, -0.35 - k.swing * 0.3, o) - flap * 2, 0, side * lerp(0.3 - k.dive * 0.2, 0.09, o)));
    bone(knee, J(knee), euler(lerp(lerp(0.95, 0.2, k.dive), 0.42, o) + flap * 3 * side, 0, 0));
    bone(foot, J(foot), euler(0.55, 0, 0));
  }
  face(s, joints);
}

/** Ставит тело в позу и пишет матрицы в poseMatrices. joints — суставы этого тела, scale — рост. */
export function pose(s: Stance, joints: readonly (readonly number[])[], scale: number): void {
  stand(s, joints, scale);
  if (!s.from || s.turn >= 1) return;
  const k = s.turn * s.turn * (3 - 2 * s.turn);
  for (let i = 0; i < M.length; i++) M[i] = s.from[i]! + (M[i]! - s.from[i]!) * k;
}
function stand(s: Stance, joints: readonly (readonly number[])[], scale: number): void {
  if (s.seat) { sit(s, joints, scale); return; }
  if (s.sky) { sky(s, joints, scale); return; }
  if (s.mount) { astride(s, s.mount, joints, scale); return; }
  const J = (i: number) => joints[i]!;
  const run = clamp((s.speed - 2.2) / 1.6, 0, 1), go = clamp(s.speed / 0.5, 0, 1), idle = 1 - go, lie = clamp(s.fall, 0, 1), air = s.air * (1 - lie);
  const amp = go * lerp(clamp(0.66 + s.speed * 0.29, 0.66, 1.2), 1, run) * (1 - lie);
  const breathe = Math.sin(s.time * 1.7 + s.seed * 9), sway = Math.sin(s.time * 0.55 + s.seed * 5);
  const phase = s.gait;
  const leg = (ph: number, walk: readonly number[], fast: readonly number[]) => lerp(at(walk, ph), at(fast, ph), run) * amp;
  // Стоит на одной ноге, другая расслаблена: таз уходит к опорной ноге, плечи наклоняются обратно. Ноги меняются раз в десяток секунд.
  const rest = idle * (1 - lie) * (1 - air), lag = Math.sin(s.time * 0.23 + s.seed * 21), side1 = (lag * 3) / (1 + Math.abs(lag * 3)) * 1.3 * rest, tip = side1 * 0.05, slide = side1 * 0.03;
  /** Насколько сгибается расслабленное колено: её сторона таза ниже. */
  const loose = 2 * Math.acos(1 - 0.22 * Math.abs(tip));
  const glance = rest * (Math.sin(s.time * 0.37 + s.seed * 13) * 0.16 + Math.sin(s.time * 0.91 + s.seed * 7) * 0.07);
  // Корень: масштаб, поворот, падение.
  const cy = Math.cos(s.yaw), sy = Math.sin(s.yaw);
  root.fill(0);
  root[0] = cy * scale; root[2] = sy * scale; root[5] = scale; root[8] = -sy * scale; root[10] = cy * scale; root[3] = cy * scale * slide; root[11] = -sy * scale * slide;
  const twist = Math.cos(phase) * 0.09 * amp * (1 + run * 0.6);
  const lean = 0.012 * go + 0.17 * run + 0.05 * air + s.push;
  bone(0, J(0), euler(lean * 0.35, twist, Math.sin(phase) * 0.045 * amp + tip + s.bank * 0.6));
  bone(1, J(1), euler(lean * 0.35, -twist * 0.6, -Math.sin(phase) * 0.035 * amp - tip * 0.9 + s.bank * 0.4));
  // Грудь раскрыта, плечи назад.
  bone(2, J(2), euler(lean * 0.3 + breathe * 0.008 - 0.035 * (1 - run) * (1 - lie), -twist * 1.5 + sway * 0.03 * rest, -tip * 0.75));
  bone(3, J(3), euler(-lean * 0.35, (s.look + glance) * 0.35 + twist * 0.5, tip * 0.5));
  bone(4, J(4), euler(-lean * 0.35 + 0.03, (s.look + glance) * 0.6 + twist * 0.5, lie * 0.25 + tip * 0.3));
  for (const [side, arm, elbow, hand, hip, knee, foot, ph] of [[1, 5, 7, 9, 11, 13, 15, phase], [-1, 6, 8, 10, 12, 14, 16, phase + Math.PI]] as const) {
    const a = J(arm), e = J(elbow), hang = Math.atan2(Math.abs(e[0]! - a[0]!), a[1]! - e[1]!);
    // Рука идёт навстречу своей ноге.
    const swing = (-Math.cos(ph + 0.25) * lerp(0.42, 0.72, run)) * amp;
    const late = -Math.cos(ph - 0.3) * amp * go * (1 - run);
    // Голосует правой рукой и чуть покачивает ею.
    const open = 0.07 + air * 0.75 + lie * (0.9 + s.seed * 0.5) + run * 0.05;
    const drop = -side * (hang - open), hold = side < 0 ? s.umbrella * (1 - lie) : 0;
    bone(arm, a, euler(lerp(swing - 0.04 + rest * (side * tip * 0.9 + breathe * 0.006) + air * 0.35, -0.42, hold), 0, drop));
    shrug(arm, open);
    const flex = -(lerp(0.2 + Math.max(0, -late) * 0.24 + rest * (side * side1 > 0 ? 0.03 : 0.1), 1.45 + swing * -0.25, run * go) + air * 0.5 + lie * 0.6 + idle * 0.02);
    bone(elbow, e, tilted(lerp(flex, -1.75, hold), side * (hang - open) * 1));
    bone(hand, J(hand), euler(-late * 0.13 * (1 - hold), 0, 0));
    const bend = side * tip < 0 ? loose : 0;
    const h = -bend * 0.5 - leg(ph, WALK_HIP, RUN_HIP) - air * (side > 0 ? 0.75 : 0.2) - lie * 0.25 * (side > 0 ? 1 : 0.2), k = leg(ph, WALK_KNEE, RUN_KNEE) + air * (side > 0 ? 1.1 : 0.7) + 0.03 + bend + lie * 0.55 * (side > 0 ? 1 : 0.3);
    bone(hip, J(hip), euler(h - lean * 0.35, 0, side * (0.025 + lie * 0.2 - 0.02 * go) - s.bank * 0.6 - tip - slide / 0.85));
    bone(knee, J(knee), euler(k, 0, 0));
    bone(foot, J(foot), euler(-leg(ph, WALK_FOOT, RUN_FOOT) - (h + k) * 0.0 + air * 0.45 + lie * 0.5 - idle * (1 - lie) * (h + k), side * (0.12 + (bend ? 0.1 : 0)) * (1 - run), slide / 0.85));
  }
  face(s, joints);
  // Таз опускается так, чтобы нижняя стопа стояла на земле; на бегу между шагами есть полёт.
  const low = Math.min(footLow(15, J(15), 0.17), footLow(16, J(16), 0.17));
  const hop = run * go * Math.max(0, Math.sin(phase * 2 - 0.9)) * 0.055;
  let dy = -low + hop;
  if (air > 0.5) dy = 0;
  if (lie > 0) {
    // Поворот всего тела вокруг стоп: падает по направлению удара и ложится на землю.
    const ang = lie * lie * (3 - 2 * lie) * 1.52, c = Math.cos(ang), q = Math.sin(ang), ux = Math.sin(s.fallYaw), uz = Math.cos(s.fallYaw);
    for (let b = 0; b < N; b++) for (let k = 0; k < 4; k++) {
      const o = b * 12 + k, x = M[o]!, y = M[o + 4]! + (k === 3 ? dy : 0), z = M[o + 8]!, al = x * ux + z * uz;
      const na = al * c + y * q, ny = y * c - al * q;
      M[o] = x + ux * (na - al); M[o + 4] = ny; M[o + 8] = z + uz * (na - al);
    }
    dy = 0.13 * lie * scale;
  }
  for (let b = 0; b < N; b++) { const o = b * 12; M[o + 3]! += s.x; M[o + 7]! += s.y + dy; M[o + 11]! += s.z; }
}
