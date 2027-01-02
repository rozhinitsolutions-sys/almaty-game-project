import * as THREE from 'three/webgpu';
import { attribute, float, mix, smoothstep, step, varying, vec3 } from 'three/tsl';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { BIKE, KICK } from '../world/cycleShape';
import { gloss } from './gloss';
import type { F, V3 } from './light';
import type { Glows } from './glow';

/** Из чего деталь: краска, светлый металл, резина и пластик, светящееся стекло. */
const PAINT = 0, METAL = 1, RUBBER = 2, LIGHT = 3;
type P3 = readonly [number, number, number];
const part = (g: THREE.BufferGeometry, hex: number, kind: number): THREE.BufferGeometry => {
  const f = g.index ? g.toNonIndexed() : g, n = f.getAttribute('position').count, c = new THREE.Color(hex), a = new Float32Array(n * 4);
  for (const k of Object.keys(f.attributes)) if (k !== 'position' && k !== 'normal') f.deleteAttribute(k);
  for (let i = 0; i < n; i++) { a[i * 4] = c.r; a[i * 4 + 1] = c.g; a[i * 4 + 2] = c.b; a[i * 4 + 3] = kind; }
  f.setAttribute('skin', new THREE.BufferAttribute(a, 4));
  return f;
};
const tube = (a: P3, b: P3, r0: number, r1: number, hex: number, kind: number, seg = 12, flat = 1): THREE.BufferGeometry => {
  const p = new THREE.Vector3(...a), d = new THREE.Vector3(...b).sub(p), g = new THREE.CylinderGeometry(r1, r0, d.length(), seg);
  if (flat !== 1) g.scale(flat, 1, 1);
  g.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), d.clone().normalize()));
  return part(g.translate(p.x + d.x / 2, p.y + d.y / 2, p.z + d.z / 2), hex, kind);
};
const curve = (pts: readonly P3[], r: number, hex: number, kind: number, n = 24, seg = 8): THREE.BufferGeometry => part(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts.map((p) => new THREE.Vector3(...p))), n, r, seg), hex, kind);
const block = (w: number, h: number, l: number, x: number, y: number, z: number, hex: number, kind: number): THREE.BufferGeometry => part(new THREE.BoxGeometry(w, h, l).translate(x, y, z), hex, kind);
const ball = (r: number, sx: number, sy: number, sz: number, x: number, y: number, z: number, hex: number, kind: number): THREE.BufferGeometry => part(new THREE.SphereGeometry(r, 16, 10).scale(sx, sy, sz).translate(x, y, z), hex, kind);
const disc = (r: number, w: number, x: number, hex: number, kind: number, seg = 24): THREE.BufferGeometry => part(new THREE.CylinderGeometry(r, r, w, seg).rotateZ(Math.PI / 2).translate(x, 0, 0), hex, kind);
const ring = (r: number, t: number, x: number, hex: number, kind: number, seg = 48, sides = 8): THREE.BufferGeometry => part(new THREE.TorusGeometry(r, t, sides, seg).rotateY(Math.PI / 2).translate(x, 0, 0), hex, kind);
/** Щиток или дуга над колесом. from, to — углы от направления вперёд, рад. */
function guard(r: number, w: number, from: number, to: number, y: number, z: number, hex: number, kind: number): THREE.BufferGeometry {
  const N = 20, at: number[] = [], index: number[] = [], K = 5;
  for (let i = 0; i <= N; i++) for (let k = 0; k <= K; k++) { const a = from + ((to - from) * i) / N, u = (k / K) * 2 - 1, q = r - u * u * 0.009; at.push(u * w, y + Math.sin(a) * q, z + Math.cos(a) * q); }
  for (let i = 0; i < N; i++) for (let k = 0; k < K; k++) { const a = i * (K + 1) + k, b = a + K + 1; index.push(a, a + 1, b, a + 1, b + 1, b); }
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(at, 3)); g.setIndex(index); g.computeVertexNormals();
  return part(g, hex, kind);
}
const join = (list: THREE.BufferGeometry[]): THREE.BufferGeometry => { const g = mergeGeometries(list); if (!g) throw new Error('части велосипеда не сливаются'); for (const q of list) q.dispose(); return g; };

const STEEL = 0xb4b8bb, DARK = 0x1a1b1d, TYRE = 0x141414, SADDLE = 0x1b1715, WHITE = 0xffffff;
/** Детали, которые двигаются отдельно. Колесо крутится вокруг своей оси, руль вокруг колонки. */
export interface CycleParts { frame: THREE.BufferGeometry; fork: THREE.BufferGeometry; wheel: THREE.BufferGeometry; back: THREE.BufferGeometry; crank: THREE.BufferGeometry | null; pedal: THREE.BufferGeometry | null }

function bikeWheel(rear: boolean): THREE.BufferGeometry {
  const R = BIKE.wheel, rim = R - 0.033, list = [ring(R - 0.017, 0.0175, 0, TYRE, RUBBER, 56, 10), ring(rim, 0.011, 0, 0x2a2c2f, METAL, 56, 8), disc(0.019, 0.1, 0, STEEL, METAL, 16), disc(0.034, 0.005, 0.034, STEEL, METAL), disc(0.034, 0.005, -0.034, STEEL, METAL), disc(0.08, 0.002, 0.05, 0x8d9296, METAL, 28)];
  // Спицы касаются втулки по окружности, а не сходятся в центре.
  for (let i = 0; i < 32; i++) { const a = (i / 32) * Math.PI * 2, s = i % 2 ? 1 : -1, b = a + (i % 4 < 2 ? 1 : -1) * 1.15; list.push(tube([s * 0.034, Math.sin(b) * 0.03, Math.cos(b) * 0.03], [s * 0.003, Math.sin(a) * rim, Math.cos(a) * rim], 0.0011, 0.0011, STEEL, METAL, 3)); }
  if (rear) for (let i = 0; i < 6; i++) list.push(disc(0.05 - i * 0.0055, 0.003, -0.04 - i * 0.0042, 0x6d7174, METAL, 24));
  // Отражатель на спицах и вентиль.
  list.push(block(0.008, 0.026, 0.07, 0, 0.2, 0, 0xd8731c, LIGHT), tube([0, -rim + 0.004, 0], [0, -rim + 0.045, 0], 0.003, 0.003, STEEL, METAL, 5));
  return join(list);
}
function bicycle(): CycleParts {
  const [by, bz] = BIKE.bottom, [[hy0, hz0], [hy1, hz1]] = BIKE.head, [sy, sz] = BIKE.saddle, R = BIKE.wheel, BB: P3 = [0, by, bz], top: P3 = [0, 0.745, -0.265], lug: P3 = [0, hy0 + 0.02, hz0 - 0.008];
  const f = [
    tube(BB, top, 0.0165, 0.0165, WHITE, PAINT), tube(BB, lug, 0.023, 0.02, WHITE, PAINT), tube([0, 0.7, -0.248], [0, hy1 - 0.03, hz1 + 0.006], 0.0165, 0.017, WHITE, PAINT), tube([0, hy0 - 0.012, hz0 + 0.005], [0, hy1 + 0.005, hz1 - 0.002], 0.0225, 0.0225, WHITE, PAINT, 16),
    part(new THREE.CylinderGeometry(0.024, 0.024, 0.072, 16).rotateZ(Math.PI / 2).translate(0, by, bz), 0x34373a, METAL), tube([0, 0.735, -0.262], [0, sy - 0.055, sz + 0.012], 0.0135, 0.0135, STEEL, METAL), tube([0, 0.73, -0.26], [0, 0.755, -0.269], 0.02, 0.02, DARK, METAL),
    // Седло: широкое сзади, узкий нос, под ним рамки и пружины.
    ball(0.1, 0.88, 0.3, 0.82, 0, sy - 0.022, sz - 0.045, SADDLE, RUBBER), ball(0.1, 0.34, 0.24, 1.32, 0, sy - 0.02, sz + 0.055, SADDLE, RUBBER),
    curve([[0.03, sy - 0.045, sz - 0.09], [0.022, sy - 0.062, sz - 0.02], [0.02, sy - 0.06, sz + 0.05], [0.01, sy - 0.04, sz + 0.14]], 0.0035, STEEL, METAL, 12, 5), curve([[-0.03, sy - 0.045, sz - 0.09], [-0.022, sy - 0.062, sz - 0.02], [-0.02, sy - 0.06, sz + 0.05], [-0.01, sy - 0.04, sz + 0.14]], 0.0035, STEEL, METAL, 12, 5),
    // Щиток заднего колеса, багажник, фонарь.
    guard(R + 0.022, 0.026, Math.PI * 0.42, Math.PI * 1.06, R, BIKE.rear, 0x222427, PAINT), block(0.05, 0.03, 0.014, 0, 0.735, BIKE.rear - 0.19, 0xb01812, LIGHT),
  ];
  for (const s of [1, -1]) {
    f.push(tube([s * 0.03, by, bz - 0.01], [s * 0.062, R, BIKE.rear], 0.0115, 0.008, WHITE, PAINT, 10), tube([s * 0.017, 0.715, -0.262], [s * 0.062, R, BIKE.rear], 0.008, 0.007, WHITE, PAINT, 8), part(new THREE.CylinderGeometry(0.011, 0.011, 0.016, 10).rotateZ(Math.PI / 2).translate(s * 0.066, R, BIKE.rear), STEEL, METAL));
    f.push(tube([s * 0.055, 0.735, -0.3], [s * 0.055, 0.735, BIKE.rear - 0.14], 0.005, 0.005, DARK, METAL, 6), tube([s * 0.055, 0.735, BIKE.rear - 0.02], [s * 0.066, R, BIKE.rear], 0.0045, 0.0045, DARK, METAL, 6));
  }
  for (let i = 0; i < 4; i++) f.push(tube([0.055, 0.735, -0.36 - i * 0.095], [-0.055, 0.735, -0.36 - i * 0.095], 0.004, 0.004, DARK, METAL, 6));
  // Цепь двумя ветвями, защита, переключатель, подножка, фляга.
  f.push(tube([-0.045, by + 0.088, bz], [-0.045, R + 0.05, BIKE.rear], 0.0035, 0.0035, 0x3b3b3b, METAL, 4), tube([-0.045, by - 0.088, bz], [-0.045, R - 0.13, BIKE.rear + 0.02], 0.0035, 0.0035, 0x3b3b3b, METAL, 4), tube([-0.046, R - 0.05, BIKE.rear + 0.01], [-0.046, R - 0.15, BIKE.rear + 0.025], 0.01, 0.01, DARK, METAL, 6));
  f.push(tube([0.05, by - 0.01, bz - 0.06], [0.085, by + 0.01, bz - 0.33], 0.007, 0.006, DARK, METAL, 6), tube([0, 0.45, 0.02], [0, 0.6, 0.125], 0.034, 0.034, 0x2f6b8a, RUBBER, 14), tube([0, 0.6, 0.125], [0, 0.63, 0.146], 0.02, 0.018, DARK, RUBBER, 10));
  // Вилка и руль: начало координат на оси колонки у земли.
  const ax = hz1, Z = (z: number) => z - ax, [gx, gy, gz] = BIKE.grip, k = [tube([0, hy0 - 0.02, Z(hz0 + 0.007)], [0, hy0 - 0.045, Z(hz0 + 0.017)], 0.024, 0.026, WHITE, PAINT, 14), tube([0, hy1, Z(hz1)], [0, hy1 + 0.045, Z(hz1 - 0.016)], 0.0155, 0.0155, DARK, METAL), tube([0, hy1 + 0.035, Z(hz1 - 0.012)], [0, hy1 + 0.07, Z(hz1 + 0.055)], 0.0145, 0.016, DARK, METAL)];
  for (const s of [1, -1]) {
    k.push(curve([[s * 0.03, hy0 - 0.045, Z(hz0 + 0.018)], [s * 0.052, hy0 - 0.11, Z(hz0 + 0.045)], [s * 0.054, 0.55, Z(0.43)], [s * 0.054, R, Z(BIKE.front)]], 0.0125, WHITE, PAINT, 14, 10), part(new THREE.CylinderGeometry(0.01, 0.01, 0.02, 10).rotateZ(Math.PI / 2).translate(s * 0.062, R, Z(BIKE.front)), STEEL, METAL));
    k.push(curve([[0, hy1 + 0.07, Z(hz1 + 0.055)], [s * 0.1, hy1 + 0.078, Z(hz1 + 0.05)], [s * 0.19, gy - 0.004, Z(gz + 0.05)], [s * (gx + 0.06), gy, Z(gz - 0.02)]], 0.0115, 0x2b2d30, METAL, 18, 9), tube([s * (gx - 0.06), gy, Z(gz + 0.022)], [s * (gx + 0.066), gy, Z(gz - 0.022)], 0.0165, 0.0165, 0x26211d, RUBBER, 12));
    k.push(curve([[s * (gx - 0.075), gy - 0.012, Z(gz + 0.045)], [s * (gx - 0.02), gy - 0.022, Z(gz + 0.07)], [s * (gx + 0.05), gy - 0.03, Z(gz + 0.045)]], 0.005, 0x2b2d30, METAL, 8, 6), curve([[s * (gx - 0.08), gy - 0.01, Z(gz + 0.05)], [s * 0.12, gy - 0.05, Z(gz + 0.14)], [s * 0.03, hy0 + 0.03, Z(hz0 + 0.06)]], 0.0026, DARK, RUBBER, 12, 5));
  }
  k.push(guard(R + 0.022, 0.026, Math.PI * 0.1, Math.PI * 0.72, R, Z(BIKE.front), 0x222427, PAINT), ball(0.03, 1, 1, 0.8, 0, hy1 + 0.03, Z(hz1 + 0.085), DARK, RUBBER), ball(0.025, 1, 1, 0.5, 0, hy1 + 0.03, Z(hz1 + 0.1), 0xfff3d8, LIGHT), ball(0.022, 1, 0.7, 1, 0.14, hy1 + 0.1, Z(hz1 + 0.05), STEEL, METAL));
  // Шатуны и звезда: начало в каретке; педали остаются ровными, поэтому отдельно.
  const c = [disc(0.092, 0.003, -0.045, 0x777b7e, METAL, 36), disc(0.035, 0.008, -0.05, DARK, METAL, 16)];
  for (const s of [1, -1]) c.push(tube([s * 0.055, 0, 0], [s * 0.075, s * BIKE.crank, 0], 0.013, 0.009, 0x3a3d40, METAL, 8, 0.7));
  return { frame: join(f), fork: join(k), wheel: bikeWheel(false).translate(0, 0, 0), back: bikeWheel(true), crank: join(c), pedal: join([block(0.085, 0.016, 0.07, 0, 0, 0, DARK, RUBBER), block(0.02, 0.012, 0.008, 0, 0, 0.037, 0xd8731c, LIGHT), block(0.02, 0.012, 0.008, 0, 0, -0.037, 0xd8731c, LIGHT)]) };
}
function kickWheel(motor: boolean): THREE.BufferGeometry {
  const R = KICK.wheel, list = [part(new THREE.LatheGeometry([[0.07, -0.024], [R - 0.016, -0.03], [R - 0.004, -0.018], [R, 0], [R - 0.004, 0.018], [R - 0.016, 0.03], [0.07, 0.024]].map(([r, y]) => new THREE.Vector2(r!, y!)), 40).rotateZ(Math.PI / 2), TYRE, RUBBER), disc(motor ? 0.072 : 0.03, 0.046, 0, 0x54585b, METAL, 28), disc(0.016, 0.08, 0, STEEL, METAL, 12)];
  if (!motor) for (let i = 0; i < 5; i++) { const a = (i / 5) * Math.PI * 2; list.push(tube([0, Math.sin(a) * 0.02, Math.cos(a) * 0.02], [0, Math.sin(a) * 0.078, Math.cos(a) * 0.078], 0.013, 0.011, 0x54585b, METAL, 6)); }
  return join(list);
}
function scooter(): CycleParts {
  const D = KICK.deck, [[sy0, sz0], [sy1, sz1]] = KICK.stem, R = KICK.wheel, ax = sz1, Z = (z: number) => z - ax, [gx, gy, gz] = KICK.grip;
  const shape = new THREE.Shape(), w = 0.083, l0 = -0.33, l1 = 0.29, q = 0.05;
  shape.moveTo(-w + q, l0); shape.lineTo(w - q, l0); shape.quadraticCurveTo(w, l0, w, l0 + q); shape.lineTo(w, l1 - 0.12); shape.quadraticCurveTo(w, l1 - 0.03, 0.035, l1); shape.lineTo(-0.035, l1); shape.quadraticCurveTo(-w, l1 - 0.03, -w, l1 - 0.12); shape.lineTo(-w, l0 + q); shape.quadraticCurveTo(-w, l0, -w + q, l0);
  const slab = (h: number, y: number, k: number): THREE.BufferGeometry => new THREE.ExtrudeGeometry(shape, { depth: h, bevelEnabled: true, bevelSize: 0.005, bevelThickness: 0.005, bevelSegments: 2, curveSegments: 6 }).scale(k, 1, 1).rotateX(Math.PI / 2).translate(0, y, 0);
  const f = [part(slab(0.062, D - 0.008, 1), WHITE, PAINT), part(slab(0.002, D, 0.9), 0x202224, RUBBER), tube([0, D - 0.04, 0.27], [0, sy0 + 0.02, sz0 - 0.045], 0.032, 0.026, WHITE, PAINT, 14), guard(R + 0.022, 0.036, Math.PI * 0.3, Math.PI * 0.95, R, KICK.rear, 0x202224, PAINT), block(0.05, 0.022, 0.012, 0, D + 0.02, KICK.rear - 0.125, 0xb01812, LIGHT), tube([0.07, D - 0.05, -0.05], [0.1, 0.05, -0.2], 0.007, 0.006, DARK, METAL, 6)];
  for (const s of [1, -1]) { f.push(tube([s * 0.045, D - 0.04, -0.3], [s * 0.045, R, KICK.rear], 0.016, 0.012, 0x2b2d30, METAL, 8)); for (let i = 0; i < 7; i++) f.push(block(0.05, 0.003, 0.007, s * 0.032, D + 0.004, -0.27 + i * 0.07, 0x37393b, RUBBER)); }
  const k = [tube([0, sy0 - 0.02, Z(sz0 + 0.004)], [0, sy1, Z(sz1)], 0.027, 0.021, WHITE, PAINT, 16), tube([0, sy0 + 0.05, Z(sz0 - 0.01)], [0, sy0 + 0.12, Z(sz0 - 0.023)], 0.034, 0.031, 0x202224, RUBBER, 14), block(0.075, 0.03, 0.075, 0, sy1 + 0.012, Z(sz1 + 0.012), 0x202224, RUBBER), block(0.05, 0.004, 0.045, 0, sy1 + 0.029, Z(sz1 + 0.004), 0x9fd6c4, LIGHT), part(new THREE.CylinderGeometry(0.0115, 0.0115, gx * 2 + 0.1, 12).rotateZ(Math.PI / 2).translate(0, gy, Z(gz + 0.01)), 0x2b2d30, METAL), ball(0.026, 1, 1, 0.55, 0, sy1 - 0.06, Z(sz1 + 0.04), 0xfff3d8, LIGHT), guard(R + 0.02, 0.034, Math.PI * 0.12, Math.PI * 0.72, R, Z(KICK.front), 0x202224, PAINT)];
  for (const s of [1, -1]) k.push(tube([s * 0.045, R, Z(KICK.front)], [s * 0.04, sy0 + 0.03, Z(sz0 + 0.012)], 0.013, 0.017, 0x2b2d30, METAL, 10), tube([s * 0.045, sy0 + 0.02, Z(sz0 + 0.01)], [0, sy0 + 0.05, Z(sz0)], 0.016, 0.018, 0x2b2d30, METAL, 8), part(new THREE.CylinderGeometry(0.0165, 0.0165, 0.12, 12).rotateZ(Math.PI / 2).translate(s * gx, gy, Z(gz + 0.01)), 0x1c1c1c, RUBBER), tube([s * (gx - 0.07), gy - 0.008, Z(gz + 0.04)], [s * (gx + 0.03), gy - 0.016, Z(gz + 0.06)], 0.005, 0.004, 0x2b2d30, METAL, 6));
  k.push(curve([[0.12, gy, Z(gz + 0.03)], [0.06, sy1 - 0.1, Z(sz1 + 0.1)], [0.02, sy1 - 0.3, Z(sz1 + 0.06)]], 0.0035, DARK, RUBBER, 12, 5));
  return { frame: join(f), fork: join(k), wheel: kickWheel(false), back: kickWheel(true), crank: null, pedal: null };
}

const made: (CycleParts | null)[] = [null, null, null];
/** Детали строятся один раз: 1 — велосипед, 2 — самокат. */
export const cycleParts = (kind: 1 | 2): CycleParts => (made[kind] ??= kind === 1 ? bicycle() : scooter());
/** Всё вместе в покое: для стоек проката. */
export function standing(kind: 1 | 2): THREE.BufferGeometry {
  const p = cycleParts(kind), S = kind === 1 ? BIKE : KICK, ax = kind === 1 ? BIKE.head[1]![1] : KICK.stem[1]![1], turn = 0.12, list = [p.frame.clone(), p.fork.clone().rotateY(turn).translate(0, 0, ax), p.wheel.clone().translate(0, S.wheel, S.front - ax).rotateY(turn).translate(0, 0, ax), p.back.clone().translate(0, S.wheel, S.rear)];
  if (p.crank && p.pedal) { list.push(p.crank.clone().rotateX(0.5).translate(0, BIKE.bottom[0], BIKE.bottom[1])); for (const s of [1, -1]) list.push(p.pedal.clone().translate(s * BIKE.foot, BIKE.bottom[0] + s * Math.cos(0.5) * BIKE.crank, BIKE.bottom[1] + s * Math.sin(0.5) * BIKE.crank)); }
  return join(list);
}
/** Краска под лаком, металл, резина и стекло фонарей: всё различает вершина. lit — насколько горят огни. */
export function cycleMaterial(noise: THREE.Texture, tone: V3, lit: F): THREE.Material {
  const q = varying(attribute<'vec4'>('skin', 'vec4')), k = q.w as unknown as F, is = (n: number): F => step(n - 0.5, k).mul(step(k, n + 0.5)) as unknown as F, paint = is(PAINT), metal = is(METAL), lamp = is(LIGHT);
  // Белым помечена рама: она красится, тёмные щитки остаются тёмными.
  const white = smoothstep(0.8, 0.95, q.r), albedo = mix(q.rgb, tone, white.mul(paint)) as unknown as V3;
  return gloss(noise, { albedo: albedo.mul(metal.mul(0.55).oneMinus()) as unknown as V3, f0: mix(vec3(0.04), albedo.mul(0.75), metal) as unknown as V3, rough: mix(mix(float(0.62), float(0.34), paint), float(0.24), metal) as unknown as F, coat: paint.mul(0.85) as unknown as F, shade: float(1), emissive: albedo.mul(lamp).mul(lit).mul(2.4) as unknown as V3 }, { side: THREE.DoubleSide });
}

interface Rig { root: THREE.Group; fork: THREE.Group; wheel: THREE.Mesh; back: THREE.Mesh; crank: THREE.Mesh | null; pedals: THREE.Mesh[]; used: boolean; kind: 1 | 2 }
/** Велосипеды и самокаты под живыми людьми и тот, что герой оставил у стены. */
export class Cycles {
  readonly group = new THREE.Group();
  private readonly rigs: Rig[] = [];
  private readonly mats: THREE.Material[];
  private readonly m4 = new THREE.Matrix4();
  constructor(noise: THREE.Texture, lit: F) {
    // Велосипед бирюзовый, самокат графитовый с лаймовой рамой: свои цвета, не чужой прокат.
    this.mats = [cycleMaterial(noise, vec3(0.02, 0.2, 0.22) as unknown as V3, lit), cycleMaterial(noise, vec3(0.42, 0.5, 0.05) as unknown as V3, lit)];
    this.group.name = 'велосипеды';
    // По одному каждого вида готовим заранее: материал соберётся за заставкой.
    this.make(1); this.make(2);
  }
  private make(kind: 1 | 2): Rig {
    const p = cycleParts(kind), mat = this.mats[kind - 1]!, mesh = (g: THREE.BufferGeometry): THREE.Mesh => { const m = new THREE.Mesh(g, mat); m.castShadow = m.receiveShadow = true; return m; }, S = kind === 1 ? BIKE : KICK, ax = kind === 1 ? BIKE.head[1]![1] : KICK.stem[1]![1];
    const root = new THREE.Group(), fork = new THREE.Group(), wheel = mesh(p.wheel), back = mesh(p.back), crank = p.crank ? mesh(p.crank) : null, pedals = p.pedal ? [mesh(p.pedal), mesh(p.pedal)] : [];
    root.matrixAutoUpdate = false; root.visible = false;
    fork.position.set(0, 0, ax); fork.add(mesh(p.fork), wheel); wheel.position.set(0, S.wheel, S.front - ax); back.position.set(0, S.wheel, S.rear);
    root.add(mesh(p.frame), fork, back, ...pedals); if (crank) { crank.position.set(0, BIKE.bottom[0], BIKE.bottom[1]); root.add(crank); }
    const rig: Rig = { root, fork, wheel, back, crank, pedals, used: false, kind };
    this.rigs.push(rig); this.group.add(root);
    return rig;
  }
  begin(): void { for (const r of this.rigs) r.used = false; }
  /** m — матрица рамы 3×4 строками; crank — угол шатуна: 0 левая педаль наверху; rolled — пройдено, м. */
  put(kind: 1 | 2, m: Float32Array, steer: number, crank: number, rolled: number): void {
    const r = this.rigs.find((q) => q.kind === kind && !q.used) ?? this.make(kind), S = kind === 1 ? BIKE : KICK, a = (rolled / S.wheel) % (Math.PI * 2);
    r.used = true;
    this.m4.set(m[0]!, m[1]!, m[2]!, m[3]!, m[4]!, m[5]!, m[6]!, m[7]!, m[8]!, m[9]!, m[10]!, m[11]!, 0, 0, 0, 1); r.root.matrix.copy(this.m4); r.root.matrixWorldNeedsUpdate = true;
    r.fork.rotation.y = steer; r.wheel.rotation.x = r.back.rotation.x = a;
    if (r.crank) { r.crank.rotation.x = crank; for (let i = 0; i < 2; i++) { const s = i ? -1 : 1; r.pedals[i]!.position.set(s * BIKE.foot, BIKE.bottom[0] + s * Math.cos(crank) * BIKE.crank, BIKE.bottom[1] + s * Math.sin(crank) * BIKE.crank); } }
  }
  end(): void { for (const r of this.rigs) r.root.visible = r.used; }
  /** Ночью впереди горит фара. */
  shine(m: Float32Array, kind: 1 | 2, night: number, glows: Glows): void {
    if (night < 0.05) return;
    const at = (y: number, z: number, r: number, g: number, b: number, size: number): void => glows.add(m[1]! * y + m[2]! * z + m[3]!, m[5]! * y + m[6]! * z + m[7]!, m[9]! * y + m[10]! * z + m[11]!, size, r, g, b, night * 0.7);
    if (kind === 1) { at(0.98, 0.38, 1, 0.92, 0.75, 0.5); at(0.735, -0.73, 1, 0.08, 0.05, 0.3); } else { at(1.04, 0.27, 1, 0.92, 0.75, 0.5); at(0.185, -0.57, 1, 0.08, 0.05, 0.3); }
  }
}
/** Рама стоит на земле: курс, подъём носа, наклон влево. Пишет матрицу 3×4 строками. */
export function frameOf(out: Float32Array, x: number, y: number, z: number, yaw: number, pitch: number, lean: number): void {
  const cy = Math.cos(yaw), sy = Math.sin(yaw), cp = Math.cos(pitch), sp = Math.sin(pitch), cl = Math.cos(lean), sl = Math.sin(lean);
  // Столбцы: влево, вверх, вперёд. Нос смотрит по курсу и вверх на pitch, верх уходит влево на lean.
  const fx = sy * cp, fy = sp, fz = cy * cp, ux = -sy * sp, uy = cp, uz = -cy * sp;
  out[0] = cy * cl - ux * sl; out[1] = ux * cl + cy * sl; out[2] = fx; out[3] = x;
  out[4] = -uy * sl; out[5] = uy * cl; out[6] = fy; out[7] = y;
  out[8] = -sy * cl - uz * sl; out[9] = uz * cl - sy * sl; out[10] = fz; out[11] = z;
}
