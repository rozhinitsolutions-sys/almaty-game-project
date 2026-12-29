import * as THREE from 'three/webgpu';
import { merge } from './geometry';

/** Из чего сделана деталь: от этого зависят цвет, блеск и полосы на борту. */
export const SKIN = { hull: 0, wing: 1, steel: 2, rubber: 3, cabin: 4, seat: 5, accent: 6, dark: 7 } as const;
export type P = readonly [number, number, number];

/** Вид детали уходит в вершины: весь самолёт рисуется одним материалом. */
export function mark(g: THREE.BufferGeometry, skin: number): THREE.BufferGeometry {
  const q = g.index ? g.toNonIndexed() : g;
  for (const name of Object.keys(q.attributes)) if (name !== 'position' && name !== 'normal') q.deleteAttribute(name);
  q.setAttribute('skin', new THREE.BufferAttribute(new Float32Array(q.getAttribute('position').count).fill(skin), 1));
  return q;
}

/** Натягивает поверхность на сечения с равным числом точек. cap закрывает торцы. */
export function loft(rows: P[][], closed: boolean, cap = true): THREE.BufferGeometry {
  const n = rows[0]!.length, v: number[] = [], ix: number[] = [], span = closed ? n : n - 1;
  for (const r of rows) for (const p of r) v.push(...p);
  for (let k = 0; k + 1 < rows.length; k++) for (let i = 0; i < span; i++) { const a = k * n + i, b = k * n + ((i + 1) % n), c = a + n, d = b + n; ix.push(a, b, c, b, d, c); }
  if (cap && closed) for (const [k, turn] of [[0, 1], [rows.length - 1, 0]] as const) {
    // У торца свои вершины, чтобы кромка осталась острой.
    const r = rows[k]!, o = v.length / 3; let x = 0, y = 0, z = 0;
    for (const p of r) { v.push(...p); x += p[0] / n; y += p[1] / n; z += p[2] / n; }
    v.push(x, y, z);
    for (let i = 0; i < n; i++) { const a = o + i, b = o + ((i + 1) % n); ix.push(...(turn ? [b, a, o + n] : [a, b, o + n])); }
  }
  // Наружу: объём должен быть положительным.
  let vol = 0;
  const at = (i: number, c: number) => v[i * 3 + c]!;
  for (let i = 0; i < ix.length; i += 3) { const [a, b, c] = [ix[i]!, ix[i + 1]!, ix[i + 2]!]; vol += at(a, 0) * (at(b, 1) * at(c, 2) - at(b, 2) * at(c, 1)) - at(a, 1) * (at(b, 0) * at(c, 2) - at(b, 2) * at(c, 0)) + at(a, 2) * (at(b, 0) * at(c, 1) - at(b, 1) * at(c, 0)); }
  if (vol < 0) for (let i = 0; i < ix.length; i += 3) { const t = ix[i]!; ix[i] = ix[i + 1]!; ix[i + 1] = t; }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(Float32Array.from(v), 3)); g.setIndex(ix); g.computeVertexNormals();
  return g;
}

/** Сечение фюзеляжа: прямоугольник со скруглением, z, полуширина, низ, верх, квадратность. */
const FUSELAGE: readonly (readonly [number, number, number, number, number])[] = [
  [2.46, 0.2, -0.2, 0.2, 2], [2.4, 0.36, -0.34, 0.27, 2.2], [2.2, 0.45, -0.44, 0.33, 2.5], [1.8, 0.5, -0.52, 0.38, 2.9], [1.35, 0.54, -0.58, 0.43, 3.2], [1.04, 0.56, -0.62, 0.47, 3.5],
  [0.94, 0.565, -0.625, 0.56, 3.5], [0.8, 0.57, -0.63, 0.69, 3.5], [0.66, 0.57, -0.64, 0.82, 3.6], [0.55, 0.57, -0.64, 0.9, 3.7], [0.4, 0.57, -0.64, 0.94, 3.8], [-0.1, 0.57, -0.64, 0.95, 3.8], [-0.7, 0.565, -0.62, 0.94, 3.7], [-1.0, 0.55, -0.6, 0.9, 3.5], [-1.4, 0.51, -0.55, 0.78, 3.1],
  [-1.85, 0.45, -0.46, 0.62, 2.8], [-2.5, 0.36, -0.33, 0.5, 2.5], [-3.3, 0.26, -0.18, 0.42, 2.3], [-4.2, 0.16, -0.02, 0.37, 2.1], [-4.95, 0.08, 0.1, 0.32, 2], [-5.25, 0.03, 0.17, 0.28, 2],
];
function hull(): THREE.BufferGeometry {
  const N = 40;
  return loft(FUSELAGE.map(([z, w, lo, hi, e]) => {
    const r: P[] = [], mid = (lo + hi) / 2, h = (hi - lo) / 2;
    for (let i = 0; i < N; i++) { const a = (i / N) * Math.PI * 2, c = Math.cos(a), s = Math.sin(a); r.push([Math.sign(c) * Math.abs(c) ** (2 / e) * w, mid + Math.sign(s) * Math.abs(s) ** (2 / e) * h, z]); }
    return r;
  }), true);
}

/** Половина толщины профиля в точке 0..1 хорды при толщине 12 %. */
const thick = (t: number): number => 0.6 * (0.2969 * Math.sqrt(t) - 0.126 * t - 0.3516 * t * t + 0.2843 * t ** 3 - 0.1036 * t ** 4);
const camber = (t: number, m: number): number => (t < 0.4 ? (m / 0.16) * (0.8 * t - t * t) : (m / 0.36) * (0.2 + 0.8 * t - t * t));
/** Сечение крыла от t0 до t1 хорды: x размах, y высота, lead передняя кромка, chord, жирность, прогиб. */
function section(x: number, y: number, lead: number, chord: number, fat: number, bend: number, t0: number, t1: number, upright = false): P[] {
  const out: P[] = [], N = t0 === 0 ? 12 : 4, at = (t: number, side: number): P => { const h = (camber(t, bend) + side * thick(t) * fat) * chord, z = lead - t * chord; return upright ? [h, x, z] : [x, y + h, z]; };
  const u = (i: number) => { const k = i / N; return t0 === 0 ? t1 * k * k : t0 + (t1 - t0) * k; };
  for (let i = N; i >= 0; i--) out.push(at(u(i), 1));
  for (let i = t0 === 0 ? 1 : 0; i <= N; i++) out.push(at(u(i), -1));
  return out;
}

export const HINGE = { wing: -0.42, wingY: 0.985, tail: -4.88, tailY: 0.25, fin: -5.02 } as const;
const lead = (x: number) => 0.64 - Math.max(0, x - 2.9) * 0.1, trail = (x: number) => -0.92 + Math.max(0, x - 2.9) * 0.075, rise = (x: number) => 0.955 + x * 0.022;
const wingAt = (x: number, from: number, to: number, fat = 1): P[] => { const l = lead(x), c = l - trail(x), h = (l - HINGE.wing) / c; return section(x, rise(x), l, c, fat, 0.02, from ? h : 0, to ? 1 : h); };

const mirror = (g: THREE.BufferGeometry): THREE.BufferGeometry => {
  const q = (g.index ? g.toNonIndexed() : g.clone()).scale(-1, 1, 1), p = q.getAttribute('position'), n = q.getAttribute('normal');
  for (const a of [p, n]) for (let i = 0; i < a.count; i += 3) for (let c = 0; c < 3; c++) { const o = a.array as Float32Array, t = o[i * 3 + c]!; o[i * 3 + c] = o[i * 3 + 3 + c]!; o[i * 3 + 3 + c] = t; }
  return q;
};
export const both = (g: THREE.BufferGeometry, skin: number): THREE.BufferGeometry[] => { const m = mirror(g); return [mark(g, skin), mark(m, skin)]; };
export const box = (sx: number, sy: number, sz: number, x: number, y: number, z: number, skin: number, tilt = 0): THREE.BufferGeometry => mark(new THREE.BoxGeometry(sx, sy, sz).rotateX(tilt).translate(x, y, z), skin);
/** Обтекаемая стойка между двумя точками. */
export function strut(a: P, b: P, w: number, d: number, skin: number): THREE.BufferGeometry {
  const A = new THREE.Vector3(...a), B = new THREE.Vector3(...b), l = A.distanceTo(B), g = new THREE.CylinderGeometry(1, 1, l, 10, 1).scale(w / 2, 1, d / 2);
  g.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), B.clone().sub(A).normalize())).translate((a[0] + b[0]) / 2, (a[1] + b[1]) / 2, (a[2] + b[2]) / 2);
  return mark(g, skin);
}
/** Колесо с шиной и диском, ось вдоль X. */
function wheel(r: number, w: number): THREE.BufferGeometry[] {
  const p = [[0.42, -0.5], [0.8, -0.5], [0.95, -0.36], [1, -0.12], [1, 0.12], [0.95, 0.36], [0.8, 0.5], [0.42, 0.5]].map(([a, b]) => new THREE.Vector2(a! * r, b! * w));
  return [mark(new THREE.LatheGeometry(p, 24).rotateZ(Math.PI / 2), SKIN.rubber), mark(new THREE.CylinderGeometry(r * 0.44, r * 0.44, w * 0.8, 16).rotateZ(Math.PI / 2), SKIN.steel)];
}

export interface PlaneParts { body: THREE.BufferGeometry; hull: THREE.BufferGeometry; flap: THREE.BufferGeometry[]; aileron: THREE.BufferGeometry[]; elevator: THREE.BufferGeometry; rudder: THREE.BufferGeometry; prop: THREE.BufferGeometry; spinner: THREE.BufferGeometry; noseLeg: THREE.BufferGeometry; leg: THREE.BufferGeometry[]; yoke: THREE.BufferGeometry }
/** Нос на +Z, лево +X, начало в центре масс. Подвижные части построены относительно своих осей. */
export function planeParts(): PlaneParts {
  const body: THREE.BufferGeometry[] = [], half = loft([0, 1.4, 2.9, 4.2, 5.1, 5.3, 5.39].map((x, i) => wingAt(x, 0, 0, i > 4 ? (i === 5 ? 0.72 : 0.16) : 1)), true);
  body.push(...both(half, SKIN.wing));
  // Законцовка за элероном.
  body.push(...both(loft([5.12, 5.3, 5.39].map((x, i) => wingAt(x, 1, 1, [1, 0.72, 0.16][i]!)), true), SKIN.wing));
  body.push(...both(loft([0, 0.56].map((x) => wingAt(x, 1, 1)), true), SKIN.wing));
  for (const k of [1, -1]) {
    body.push(strut([k * 0.55, -0.5, 0.2], [k * 2.75, 0.965, 0.12], 0.045, 0.16, SKIN.hull));
    body.push(mark(new THREE.SphereGeometry(0.045, 10, 8).scale(1, 0.8, 1.7).translate(k * 5.36, 1.075, 0.12), SKIN.accent));
  }
  // Оперение.
  const tail = (x: number, from: number, to: number, fat = 1): P[] => { const l = -4.2 - x * 0.13, c = l + 5.3, h = (l - HINGE.tail) / c; return section(x, HINGE.tailY, l, c, fat * 0.75, 0, from ? h : 0, to ? 1 : h); };
  body.push(...both(loft([[0, 1], [1.55, 1], [1.72, 0.5], [1.76, 0.1]].map(([x, f]) => tail(x!, 0, 0, f)), true), SKIN.wing));
  const fin = (y: number, from: number, to: number, fat = 1): P[] => { const l = -3.75 - (y - 0.3) * 0.68, c = l - (-5.32 - (y - 0.3) * 0.2), h = (l - HINGE.fin + (y - 0.3) * 0.2) / c; return section(y, 0, l, c, fat * 0.7, 0, from ? h : 0, to ? 1 : h, true); };
  body.push(mark(loft([[0.2, 1], [1.5, 1], [1.62, 0.6], [1.66, 0.1]].map(([y, f]) => fin(y!, 0, 0, f)), true), SKIN.hull));
  body.push(mark(loft([[0, -2.6, 0.02], [0.02, -3.4, 0.05], [0.24, -4.05, 0.07]].map(([y, z, w]) => [[-w!, 0.38 - 0.02, z!], [0, 0.44 + y!, z!], [w!, 0.36, z!]] as P[]), true), SKIN.hull));
  // Капот: воздухозаборники, выхлоп, фара.
  for (const k of [1, -1]) body.push(mark(new THREE.CylinderGeometry(0.095, 0.08, 0.1, 14).rotateX(Math.PI / 2).scale(1.35, 0.8, 1).translate(k * 0.235, 0.05, 2.4), SKIN.dark));
  body.push(mark(new THREE.CylinderGeometry(0.1, 0.1, 0.08, 14).rotateX(Math.PI / 2).translate(0, -0.22, 2.39), SKIN.dark), mark(new THREE.CylinderGeometry(0.04, 0.04, 0.32, 10).rotateX(0.9).translate(0.24, -0.62, 1.42), SKIN.steel));
  // Антенны и трубка скорости.
  body.push(strut([0, 0.96, -0.55], [0, 1.28, -0.78], 0.012, 0.05, SKIN.hull), strut([1.9, 0.92, 0.3], [1.9, 0.86, 0.3], 0.02, 0.05, SKIN.steel), strut([1.9, 0.86, 0.22], [1.9, 0.86, 0.5], 0.02, 0.02, SKIN.steel));
  // Салон: пол, перегородка, приборная доска, кресла.
  body.push(box(1.0, 0.03, 2.6, 0, -0.5, -0.25, SKIN.cabin), box(1.0, 1.0, 0.03, 0, 0, 1.12, SKIN.cabin), box(1.04, 0.045, 0.32, 0, 0.475, 0.98, SKIN.dark, -0.12), box(1.02, 0.5, 0.2, 0, 0.21, 0.98, SKIN.dark), box(0.9, 1.0, 0.03, 0, 0.1, -1.5, SKIN.cabin));
  for (const [x, z] of [[0.27, -0.12], [-0.27, -0.12], [0.25, -0.98], [-0.25, -0.98]] as const) {
    body.push(box(0.44, 0.14, 0.46, x, -0.28, z + 0.06, SKIN.seat, -0.08), box(0.42, 0.62, 0.11, x, 0.08, z - 0.24, SKIN.seat, -0.2), box(0.26, 0.17, 0.09, x, 0.5, z - 0.33, SKIN.seat, -0.16), box(0.34, 0.16, 0.36, x, -0.42, z, SKIN.dark));
  }
  // Нижняя часть ног: створка и кронштейн.
  const flap = both(loft([0.6, 2.9].map((x) => wingAt(x, 1, 1).map(([a, b, c]) => [a, b - HINGE.wingY, c - HINGE.wing] as P)), true), SKIN.wing);
  const aileron = both(loft([2.96, 5.08].map((x) => wingAt(x, 1, 1).map(([a, b, c]) => [a, b - HINGE.wingY - 0.06, c - HINGE.wing] as P)), true), SKIN.wing);
  const elevator = merge(both(loft([[0.12, 1], [1.62, 1], [1.74, 0.4]].map(([x, f]) => tail(x!, 1, 1, f).map(([a, b, c]) => [a, b - HINGE.tailY, c - HINGE.tail] as P)), true), SKIN.wing));
  const rudder = mark(loft([[0.34, 1], [1.5, 1], [1.62, 0.5]].map(([y, f]) => fin(y!, 1, 1, f).map(([a, b, c]) => [a, b, c - HINGE.fin] as P)), true), SKIN.accent);
  // Винт: две лопасти с круткой и кок.
  const blades = [0, Math.PI].map((turn) => mark(loft([0.1, 0.25, 0.5, 0.75, 0.93, 0.97].map((r, i) => {
    const c = [0.07, 0.12, 0.155, 0.13, 0.08, 0.02][i]!, a = Math.atan(0.26 / r), row: P[] = [];
    for (let k = 0; k < 10; k++) { const t = (k / 10) * Math.PI * 2, u = Math.cos(t) * c * 0.5, w = Math.sin(t) * 0.012; row.push([u * Math.cos(a) - w * Math.sin(a), r, u * Math.sin(a) + w * Math.cos(a)]); }
    return row;
  }), true).rotateZ(turn), SKIN.dark));
  const spinner = mark(new THREE.LatheGeometry([[0.001, 0.3], [0.05, 0.285], [0.11, 0.22], [0.165, 0.1], [0.185, 0], [0.185, -0.04]].map(([r, y]) => new THREE.Vector2(r!, y!)), 24).rotateX(Math.PI / 2), SKIN.accent);
  // Стойки построены от оси подвески, колесо внизу.
  const noseLeg = merge([strut([0, 0, 0], [0, -0.62, 0.04], 0.07, 0.07, SKIN.steel), strut([0.075, -0.6, 0.04], [0.075, -0.78, 0.04], 0.02, 0.05, SKIN.steel), strut([-0.075, -0.6, 0.04], [-0.075, -0.78, 0.04], 0.02, 0.05, SKIN.steel), box(0.17, 0.03, 0.08, 0, -0.6, 0.04, SKIN.steel), ...wheel(0.17, 0.12).map((g) => g.translate(0, -0.77, 0.04))]);
  const main = (k: number) => merge([strut([0, 0, 0], [k * 0.72, -0.58, 0], 0.05, 0.13, SKIN.hull), ...wheel(0.2, 0.15).map((g) => g.translate(k * 0.8, -0.6, 0)), strut([k * 0.68, -0.6, 0], [k * 0.84, -0.6, 0], 0.05, 0.05, SKIN.steel)]);
  const yoke = merge([strut([0, 0, 0.26], [0, 0, 0], 0.03, 0.03, SKIN.dark), strut([-0.13, 0.015, 0], [0.13, 0.015, 0], 0.03, 0.03, SKIN.dark), strut([0.13, 0, 0], [0.145, 0.1, 0], 0.03, 0.03, SKIN.dark), strut([-0.13, 0, 0], [-0.145, 0.1, 0], 0.03, 0.03, SKIN.dark)]);
  return { body: merge(body), hull: mark(hull(), SKIN.hull), flap, aileron, elevator, rudder, prop: merge(blades), spinner, noseLeg, leg: [main(1), main(-1)], yoke };
}
/** Где стойки крепятся к корпусу. */
export const LEGS: readonly P[] = [[0, -0.38, 1.58], [0.52, -0.52, -0.42], [-0.52, -0.52, -0.42]];
