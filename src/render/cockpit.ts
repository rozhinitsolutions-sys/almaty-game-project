import * as THREE from 'three/webgpu';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { attribute, float, mix, positionGeometry, smoothstep, step, texture, uniform, uv, varying, vec2, vec3 } from 'three/tsl';
import { SEATS, type CarShape } from '../world/carShapes';
import { glassOf } from '../world/carMaps';
import { clamp } from '../world/math';
import { roundCorners, type P2 } from '../world/sdf';
import type { PackedMesh } from '../world/models';
import { gloss } from './gloss';
import { hangs, mirrorMesh } from './mirrors';
import { U, type V2, type V3, type V4 } from './light';

/** Что показывают приборы. */
export interface Panel { kmh: number; rpm: number; red: number; gear: string; steer: number; beam: number; hand: boolean; hours: number; radio: string; street: string; km: number; map: HTMLCanvasElement | null }
type Rgb = readonly [number, number, number];
interface Theme { dash: Rgb; low: Rgb; seat: Rgb; mid: Rgb; strip: Rgb; stripMetal: number; roof: Rgb; old: boolean; leather: boolean }
const BASE: Theme = { dash: [0.062, 0.062, 0.064], low: [0.17, 0.155, 0.14], seat: [0.085, 0.086, 0.09], mid: [0.16, 0.16, 0.165], strip: [0.42, 0.43, 0.45], stripMetal: 0.8, roof: [0.36, 0.35, 0.33], old: false, leather: false };
const THEMES: Record<string, Partial<Theme>> = {
  classic: { dash: [0.075, 0.058, 0.046], low: [0.19, 0.115, 0.07], seat: [0.17, 0.075, 0.04], mid: [0.23, 0.115, 0.066], strip: [0.2, 0.085, 0.032], stripMetal: 0.12, roof: [0.4, 0.36, 0.29], old: true, leather: true },
  offroad: { dash: [0.055, 0.054, 0.054], low: [0.16, 0.105, 0.066], seat: [0.17, 0.105, 0.062], mid: [0.21, 0.135, 0.082], strip: [0.13, 0.065, 0.03], stripMetal: 0.2, leather: true },
};

/** Собирает салон в одну сетку: цвет, шероховатость, металл, рисунок ткани и свечение у каждой точки. */
class Bench {
  private readonly pos: number[] = []; private readonly nor: number[] = []; private readonly col: number[] = []; private readonly fin: number[] = [];
  /** fin: шероховатость, металл, рисунок (0 пластик, 0,5 кожа, 1 ткань), подсветка ночью. */
  put(g: THREE.BufferGeometry, c: Rgb, rough = 0.7, metal = 0, weave = 0, glow = 0): this {
    const q = g.index ? g.toNonIndexed() : g, p = q.getAttribute('position'), n = q.getAttribute('normal');
    for (let i = 0; i < p.count; i++) { this.pos.push(p.getX(i), p.getY(i), p.getZ(i)); this.nor.push(n.getX(i), n.getY(i), n.getZ(i)); this.col.push(...c); this.fin.push(rough, metal, weave, glow); }
    g.dispose(); if (q !== g) q.dispose();
    return this;
  }
  done(): THREE.BufferGeometry {
    const g = new THREE.BufferGeometry(), f = (a: number[], k: number) => new THREE.Float32BufferAttribute(a, k);
    g.setAttribute('position', f(this.pos, 3)); g.setAttribute('normal', f(this.nor, 3)); g.setAttribute('tone', f(this.col, 3)); g.setAttribute('fin', f(this.fin, 4));
    return g;
  }
}
const box = (w: number, h: number, d: number, r: number, seg = 3) => new RoundedBoxGeometry(w, h, d, seg, Math.min(r, w / 2.02, h / 2.02, d / 2.02));
const rod = (a: THREE.Vector3, b: THREE.Vector3, r: number, seg = 10, r2 = r) => {
  const d = b.clone().sub(a), g = new THREE.CylinderGeometry(r2, r, d.length(), seg);
  return g.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), d.normalize())).translate((a.x + b.x) / 2, (a.y + b.y) / 2, (a.z + b.z) / 2);
};
const V = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z);
const DARK: Rgb = [0.02, 0.02, 0.022], THREAD: Rgb = [0.34, 0.33, 0.31], SATIN: Rgb = [0.46, 0.47, 0.49], CHROME: Rgb = [0.7, 0.71, 0.73], CARPET: Rgb = [0.022, 0.022, 0.024];

/** Гладкая поверхность по сетке точек. */
function sheet(nu: number, nv: number, at: (u: number, v: number) => readonly [number, number, number], flip = false): THREE.BufferGeometry {
  const pos: number[] = [], idx: number[] = [];
  for (let i = 0; i <= nu; i++) for (let j = 0; j <= nv; j++) pos.push(...at(i / nu, j / nv));
  for (let i = 0; i < nu; i++) for (let j = 0; j < nv; j++) { const a = i * (nv + 1) + j, b = a + nv + 1; if (flip) idx.push(a, b, a + 1, a + 1, b, b + 1); else idx.push(a, a + 1, b, a + 1, b + 1, b); }
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setIndex(idx); g.computeVertexNormals();
  return g;
}

/** Мягкая выпуклая накладка по контуру: выступает к водителю на h, край скруглён. */
function dome(line: readonly P2[], h: number, rounds = 3, hard = 5): THREE.BufferGeometry {
  const o = roundCorners(line, rounds, true, 0.25), n = o.length, mx = o.reduce((a, p) => a + p[0], 0) / n, my = o.reduce((a, p) => a + p[1], 0) / n;
  return sheet(n, 10, (u, v) => { const [x, y] = o[Math.round(u * n) % n]!, k = Math.sin((v * Math.PI) / 2); return [mx + (x - mx) * k, my + (y - my) * k, -h * (1 - k ** hard)]; });
}
/** Строчка: короткие стежки вдоль линии. */
function stitch(b: Bench, n: number, at: (k: number) => readonly [number, number, number], c: Rgb, size = 0.0011): void {
  const p = V(0, 0, 0), q = V(0, 0, 0);
  for (let i = 0; i < n; i++) { p.set(...at((i + 0.18) / n)); q.set(...at((i + 0.82) / n)); b.put(rod(p, q, size, 5), c, 0.7); }
}

/** Кресло с боковой поддержкой: подушка и спинка выгнуты одной поверхностью каждая. */
function seat(b: Bench, t: Theme, x: number, y: number, z: number, w: number, head: boolean): void {
  const lean = -0.22, up = new THREE.Matrix4().makeRotationX(lean).setPosition(x, y, z), skin = t.leather ? 0.5 : 1, R = t.leather ? 0.5 : 0.88;
  const roll = (s: number, side: number, mid: number): number => { const k = Math.abs(s); return mid + (side - mid) * (k < 0.52 ? 0 : Math.sin(((k - 0.52) / 0.48) * Math.PI) ** 1.0 * 0.95 + (k > 0.97 ? 0 : 0)); };
  // Спинка: вверх на 0,62, спереди мягкая вставка с поперечными швами.
  const back = (u: number, v: number): readonly [number, number, number] => { const s = u * 2 - 1, h = v * 0.62, wide = w / 2 * (1 - 0.16 * v * v), rib = Math.abs(s) < 0.5 ? Math.abs(Math.sin(v * Math.PI * 5)) ** 0.5 * 0.008 : 0, end = Math.min(1, v * 9, (1 - v) * 9) ** 0.5; return [s * wide, h, roll(s, 0.125, 0.06) * end * (Math.abs(s) > 0.98 ? 0.2 : 1) + rib + 0.012 * Math.sin(v * Math.PI)]; };
  const paint = (g: THREE.BufferGeometry, m: THREE.Matrix4) => {
    // Середина светлее боков.
    const p = g.toNonIndexed(), a = p.getAttribute('position'), n = p.getAttribute('normal'), one = [new THREE.BufferGeometry(), new THREE.BufferGeometry()], P: number[][] = [[], []], N: number[][] = [[], []];
    for (let i = 0; i < a.count; i += 3) { const c = Math.abs((a.getX(i) + a.getX(i + 1) + a.getX(i + 2)) / 3) < w * 0.25 ? 0 : 1; for (let k = 0; k < 3; k++) { P[c]!.push(a.getX(i + k), a.getY(i + k), a.getZ(i + k)); N[c]!.push(n.getX(i + k), n.getY(i + k), n.getZ(i + k)); } }
    one.forEach((o, c) => { o.setAttribute('position', new THREE.Float32BufferAttribute(P[c]!, 3)); o.setAttribute('normal', new THREE.Float32BufferAttribute(N[c]!, 3)); b.put(o.applyMatrix4(m), c ? t.seat : t.mid, R, 0, skin); });
    g.dispose(); p.dispose();
  };
  paint(sheet(28, 30, back), up);
  b.put(box(w * 0.93, 0.6, 0.1, 0.045).translate(0, 0.31, -0.03).applyMatrix4(up), t.seat, R, 0, skin);
  const pan = new THREE.Matrix4().makeRotationX(-0.12).setPosition(x, y - 0.03, z + 0.03);
  paint(sheet(28, 20, (u, v) => { const s = u * 2 - 1, end = Math.min(1, v * 8, (1 - v) * 6) ** 0.5; return [s * w / 2, roll(s, 0.075, 0.035) * end * (Math.abs(s) > 0.98 ? 0.2 : 1) + (Math.abs(s) < 0.5 ? Math.abs(Math.sin(v * Math.PI * 4)) ** 0.5 * 0.006 : 0), v * 0.5]; }, true), pan);
  b.put(box(w * 0.95, 0.12, 0.48, 0.045).translate(0, -0.045, 0.24).applyMatrix4(pan), t.seat, R, 0, skin);
  if (!head) return;
  const hy = t.old ? 0.67 : 0.71;
  b.put(box(0.26, t.old ? 0.11 : 0.18, 0.1, 0.045).translate(0, hy, 0.005).applyMatrix4(up), t.seat, R, 0, skin);
  for (const s of [1, -1]) b.put(rod(V(s * 0.055, 0.58, 0), V(s * 0.055, 0.66, 0), 0.006).applyMatrix4(up), CHROME, 0.18, 1);
}

export interface Fit { eye: THREE.Vector3; wheel: THREE.Vector3; tilt: number }
/** Главные размеры салона по форме кузова. */
/** Подробный спорткар: водитель посередине, своя панель и кресла уже есть в модели. */
const MIDDLE = { eye: [0, 1.0, 0.14], wheel: [0, 0.755, 0.6], tilt: 0.3, dials: [0, 0.795, 0.775], screen: [-0.27, 0.735, 0.79] } as const;
export function fitOf(c: CarShape, middle = false): Fit & { w: number; belt: number; wz: number; face: number; dx: number; floor: number; rows: readonly number[] } {
  const w = Math.max(...c.plan.map((p) => p[1])), belt = c.windshield[0][1], wz = c.windshield[0][0], dx = w * 0.42, rows = SEATS[c.id]!, roof = Math.max(...c.side.map((p) => p[1]));
  const eye = V(dx, Math.min(belt + 0.37, roof - 0.135), rows[0]! + 0.09), wheel = V(dx, belt - 0.005, Math.min(eye.z + 0.5, wz - 0.42));
  if (middle) { wheel.set(...MIDDLE.wheel); eye.set(...MIDDLE.eye); }
  return { w, belt, wz, face: wheel.z + 0.17, dx, floor: c.sill + 0.05, rows, wheel, eye, tilt: middle ? MIDDLE.tilt : 0.4 };
}

function build(c: CarShape, middle: boolean): { cabin: THREE.BufferGeometry; wheel: THREE.BufferGeometry; dials: THREE.BufferGeometry; screen: THREE.BufferGeometry } {
  const t: Theme = { ...BASE, ...THEMES[c.id] }, f = fitOf(c, middle), { w, belt, wz, face, dx, floor, rows } = f, b = new Bench(), W = w - 0.075, hood = (x: number) => Math.exp(-(((x - dx) / 0.2) ** 4));
  if (middle) return pod(f, b, t);
  // Панель: от лобового стекла до колен одной кривой, над приборами козырёк.
  const curve = new THREE.SplineCurve([[wz + 0.02, -0.06], [wz * 0.6 + face * 0.4 - 0.02, -0.022], [face + 0.12, 0.0], [face + 0.015, -0.004], [face - 0.012, -0.035], [face + 0.012, -0.1], [face + 0.02, -0.2], [face + 0.07, -0.3], [face + 0.2, -0.4]].map(([z, y]) => new THREE.Vector2(z, y))), q = new THREE.Vector2();
  const dash = (x: number, v: number): readonly [number, number, number] => {
    curve.getPoint(v, q); const h = hood(x), lip = smooth(0.12, 0.42, v) * (1 - smooth(0.5, 0.58, v)), nook = smooth(0.52, 0.6, v) * (1 - smooth(0.66, 0.8, v)), bow = 0.05 * (x / W) ** 2;
    return [x, belt + q.y + h * lip * 0.05 - h * nook * 0.01, q.x - h * lip * 0.06 + h * nook * 0.05 + bow * smooth(0.2, 0.5, v)];
  };
  const upper = (v: number) => v * 0.68, lower = (v: number) => 0.68 + v * 0.32;
  b.put(sheet(96, 44, (u, v) => dash((u * 2 - 1) * W, upper(v)), true), t.dash, t.old ? 0.62 : 0.8, 0, 0.5);
  b.put(sheet(64, 14, (u, v) => dash((u * 2 - 1) * W, lower(v)), true), t.low, 0.75, 0, 0.5);
  // Накладка вдоль всей панели и светлая строчка под козырьком.
  const strip = (y0: number, y1: number, x0: number, x1: number, col: Rgb, rough: number, metal: number, glow = 0) => b.put(sheet(40, 3, (u, v) => { const x = x0 + (x1 - x0) * u; const k = y0 + (y1 - y0) * v, p = dash(x, k); return [p[0], p[1], p[2] - 0.004 - 0.003 * Math.sin(v * Math.PI)]; }, true), col, rough, metal, 0, glow);
  strip(0.665, 0.705, -W + 0.02, dx - 0.24, t.strip, t.stripMetal > 0.5 ? 0.35 : 0.3, t.stripMetal); strip(0.665, 0.705, dx + 0.22, W - 0.02, t.strip, t.stripMetal > 0.5 ? 0.35 : 0.3, t.stripMetal);
  strip(0.708, 0.713, -W + 0.02, dx - 0.24, CHROME, 0.2, 1);
  // Сопла: круглые по краям, прямоугольные в середине.
  const vent = (x: number, k: number, r: number) => { const p = dash(x, k), g = new THREE.Matrix4().makeRotationX(0.12).setPosition(p[0], p[1], p[2] - 0.006);
    b.put(new THREE.TorusGeometry(r, 0.006, 8, 28).applyMatrix4(g), CHROME, 0.22, 1).put(new THREE.CircleGeometry(r, 24).rotateY(Math.PI).translate(0, 0, 0.002).applyMatrix4(g), DARK, 0.9);
    for (let i = -2; i <= 2; i++) b.put(box(2 * Math.sqrt(Math.max(0, r * r - (i * r * 0.36) ** 2)) - 0.004, 0.003, 0.014, 0.001, 1).translate(0, i * r * 0.36, -0.004).applyMatrix4(g), [0.03, 0.03, 0.032], 0.5);
    b.put(box(0.007, 0.018, 0.012, 0.003, 1).translate(0, 0, -0.01).applyMatrix4(g), CHROME, 0.3, 1); };
  for (const x of [W - 0.09, -W + 0.09]) vent(x, 0.61, 0.036);
  const grille = (x: number) => { const p = dash(x, 0.6), g = new THREE.Matrix4().makeRotationX(0.12).setPosition(p[0], p[1], p[2] - 0.004);
    b.put(box(0.112, 0.05, 0.012, 0.006).applyMatrix4(g), t.old ? CHROME : [0.05, 0.05, 0.054], 0.3, t.old ? 1 : 0).put(box(0.1, 0.039, 0.014, 0.003, 1).translate(0, 0, -0.001).applyMatrix4(g), DARK, 0.9);
    for (let i = -1; i <= 1; i++) b.put(box(0.098, 0.003, 0.014, 0.001, 1).translate(0, i * 0.0105, -0.005).applyMatrix4(g), [0.045, 0.045, 0.048], 0.45); };
  for (const x of [0.062, -0.062]) grille(x);
  // Строчка вдоль верхней кромки, щель обдува стекла, решётки динамиков.
  stitch(b, 120, (k) => { const p = dash((k * 2 - 1) * (W - 0.02), 0.3); return [p[0], p[1] + 0.0015, p[2]]; }, t.leather ? [0.5, 0.36, 0.22] : THREAD, 0.0012);
  b.put(sheet(40, 2, (u, v) => { const p = dash((u * 2 - 1) * W * 0.72, 0.1 + v * 0.03); return [p[0], p[1] + 0.003, p[2]]; }, true), [0.006, 0.006, 0.006], 0.95);
  // Бардачок: щель крышки и ручка.
  { const x0 = -W + 0.1, x1 = -0.2, k0 = 0.74, k1 = 0.88; for (const k of [k0, k1]) strip(k - 0.002, k + 0.002, x0, x1, DARK, 0.9, 0); const p = dash((x0 + x1) / 2, 0.765); b.put(box(0.07, 0.016, 0.014, 0.005).translate(p[0], p[1], p[2] - 0.006), t.old ? CHROME : [0.04, 0.04, 0.043], 0.35, t.old ? 1 : 0); }

  // Средняя консоль: приёмник или климат, кнопки, крутилки.
  const cm = new THREE.Matrix4().makeRotationX(0.3).setPosition(0, belt - 0.2, face - 0.02);
  b.put(box(0.25, 0.3, 0.09, 0.022).translate(0, 0, 0.03).applyMatrix4(cm), t.old ? t.low : [0.035, 0.036, 0.039], 0.55);
  b.put(box(0.232, 0.052, 0.012, 0.006).translate(0, 0.07, -0.016).applyMatrix4(cm), [0.009, 0.009, 0.01], 0.22);
  for (let i = 0; i < 6; i++) { const red = i === 3 && !t.old, x = 0.09 - i * 0.036; b.put(box(0.029, 0.016, 0.01, 0.004).translate(x, 0.028, -0.017).applyMatrix4(cm), red ? [0.3, 0.012, 0.01] : [0.055, 0.056, 0.06], 0.5).put(box(0.011, 0.0022, 0.002, 0.0008, 1).translate(x, 0.028, -0.0226).applyMatrix4(cm), [0.6, 0.6, 0.6], 0.6, 0, 0, 1); }
  for (const x of [0.075, 0, -0.075]) { const k = new THREE.CylinderGeometry(0.0225, 0.0245, 0.022, 32).rotateX(-Math.PI / 2).translate(x, -0.045, -0.026);
    b.put(k.applyMatrix4(cm), [0.045, 0.045, 0.048], 0.4).put(new THREE.TorusGeometry(0.0245, 0.0026, 8, 32).translate(x, -0.045, -0.018).applyMatrix4(cm), CHROME, 0.2, 1).put(box(0.0025, 0.014, 0.003, 0.001, 1).translate(x, -0.037, -0.038).applyMatrix4(cm), [0.75, 0.75, 0.75], 0.5, 0, 0, 1);
    for (let i = 0; i < 9; i++) { const a = -2.2 + (i / 8) * 4.4; b.put(new THREE.CircleGeometry(0.0013, 6).rotateY(Math.PI).translate(x + Math.sin(a) * 0.031, -0.045 + Math.cos(a) * 0.031, -0.0158).applyMatrix4(cm), i < 3 ? [0.1, 0.3, 0.8] : i > 5 ? [0.8, 0.12, 0.05] : [0.6, 0.6, 0.6], 0.6, 0, 0, 1); } }
  b.put(box(0.19, 0.045, 0.02, 0.006).translate(0, -0.108, -0.01).applyMatrix4(cm), DARK, 0.85);

  // Тоннель, рычаг с чехлом, ручник, подстаканники, подлокотник.
  const ty = belt - 0.47, z0 = face - 0.02, z1 = rows[0]! - 0.12;
  b.put(box(0.22, 0.2, z0 - z1, 0.04).translate(0, ty - 0.02, (z0 + z1) / 2), t.dash, 0.75, 0, 0.5);
  const gz = f.wheel.z - 0.09, gy = ty + 0.075;
  b.put(box(0.13, 0.012, 0.16, 0.006).translate(0, gy + 0.006, gz), t.strip, 0.3, t.stripMetal);
  b.put(new THREE.LatheGeometry([[0.052, 0], [0.046, 0.022], [0.038, 0.034], [0.034, 0.05], [0.022, 0.066], [0.012, 0.09]].map(([r, y]) => new THREE.Vector2(r, y)), 20).translate(0, gy + 0.01, gz), [0.028, 0.026, 0.025], 0.6, 0, 0.5);
  b.put(rod(V(0, gy + 0.05, gz), V(0, gy + 0.17, gz - 0.025), 0.0065), CHROME, 0.2, 1).put(new THREE.SphereGeometry(0.026, 24, 16).scale(1, 1.12, 1).translate(0, gy + 0.19, gz - 0.028), DARK, 0.35, 0, 0.5).put(new THREE.CircleGeometry(0.014, 20).rotateX(-Math.PI / 2).translate(0, gy + 0.2195, gz - 0.028), CHROME, 0.3, 1);
  for (const s of [1, -1]) b.put(new THREE.TorusGeometry(0.034, 0.004, 8, 28).rotateX(Math.PI / 2).translate(s * 0.043, gy + 0.004, gz - 0.17), CHROME, 0.25, 1).put(new THREE.CircleGeometry(0.034, 24).rotateX(-Math.PI / 2).translate(s * 0.043, gy + 0.0035, gz - 0.17), DARK, 0.95);
  b.put(rod(V(-0.02, gy + 0.01, gz - 0.42), V(-0.02, gy + 0.075, gz - 0.24), 0.013, 14), DARK, 0.5, 0, 0.5).put(new THREE.SphereGeometry(0.0085, 12, 8).translate(-0.02, gy + 0.079, gz - 0.228), CHROME, 0.2, 1);
  if (!t.old) b.put(box(0.15, 0.09, 0.26, 0.03).translate(0, gy + 0.075, rows[0]! + 0.03), t.seat, 0.55, 0, 0.5);

  // Кресла и задний диван.
  const sy = belt - 0.47;
  for (const s of [1, -1]) seat(b, t, s * dx, sy, rows[0]! - 0.02, 0.5, true);
  for (const z of rows.slice(1)) for (const s of [1, -1]) seat(b, t, s * w * 0.36, sy, z - 0.02, w * 0.7, !t.old);

  // Двери: карта с подлокотником, ручка, клавиши, динамик, вставка под цвет кресел.
  const front = face - 0.03, back = rows[0]! - 0.1, last = Math.min(...rows) - 0.12, wall = (y: number) => { const e = c.front; for (let i = 1; i < e.length; i++) if (e[i]![1] >= y) { const [ax, ay] = e[i - 1]!, [bx, by] = e[i]!; return ax + ((bx - ax) * (y - ay)) / (by - ay || 1); } return w; };
  for (const s of [1, -1]) {
    const card = (za: number, zb: number) => {
      const L = za - zb, mid = (za + zb) / 2, at = (y: number, off: number) => s * (Math.min(wall(y), w - 0.01) - 0.062 - off);
      b.put(sheet(14, 14, (u, v) => { const y = floor + 0.05 + v * (belt - 0.015 - floor - 0.05), k = v > 0.93 ? (v - 0.93) / 0.07 : 0; return [at(y, 0.0 - k * k * 0.03), y, za - u * L]; }, s < 0), t.dash, 0.78, 0, 0.5);
      b.put(sheet(14, 8, (u, v) => { const y = belt - 0.29 + v * 0.2; return [at(y, 0.008 + 0.006 * Math.sin(v * Math.PI) * Math.sin(u * Math.PI)), y, za - 0.05 - u * (L - 0.1)]; }, s < 0), t.mid, t.leather ? 0.5 : 0.88, 0, t.leather ? 0.5 : 1);
      { const pt = (u: number, v: number) => { const y = belt - 0.29 + v * 0.2; return V(at(y, 0.011), y, za - 0.05 - u * (L - 0.1)); }, ring: THREE.Vector3[] = []; for (const [u, v] of roundCorners([[0, 0], [1, 0], [1, 1], [0, 1]], 2, true, 0.06)) ring.push(pt(u, v)); b.put(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(ring, true, 'catmullrom', 0.1), 90, 0.0045, 6, true), t.dash, 0.6, 0, 0.5); }
      b.put(box(0.03, 0.1, L * 0.5, 0.014).translate(at(floor + 0.13, 0.018), floor + 0.13, mid - L * 0.12), t.dash, 0.75, 0, 0.5);
      b.put(box(0.075, 0.05, L * 0.55, 0.02).translate(at(belt - 0.3, 0.035), belt - 0.3, mid - L * 0.05), t.seat, 0.6, 0, 0.5);
      b.put(box(0.012, 0.024, 0.1, 0.006).translate(at(belt - 0.12, 0.024), belt - 0.12, za - L * 0.24), CHROME, 0.18, 1).put(box(0.006, 0.05, 0.135, 0.012).translate(at(belt - 0.12, 0.012), belt - 0.12, za - L * 0.25), DARK, 0.6);
      b.put(box(0.008, 0.009, L * 0.8, 0.003, 1).translate(at(belt - 0.075, 0.012), belt - 0.075, mid), t.strip, 0.3, t.stripMetal);
      if (t.old) { const y = belt - 0.3; b.put(rod(V(at(y, 0.09), y, za - L * 0.62), V(at(y, 0.085), y - 0.075, za - L * 0.62 - 0.05), 0.006), CHROME, 0.15, 1).put(new THREE.SphereGeometry(0.014, 14, 10).translate(at(y, 0.1), y - 0.075, za - L * 0.62 - 0.05), DARK, 0.3); } else for (let i = 0; i < 2; i++) b.put(box(0.03, 0.008, 0.028, 0.004).translate(at(belt - 0.3, 0.036), belt - 0.272, za - L * 0.32 - i * 0.04), [0.05, 0.05, 0.054], 0.4);
      const g = new THREE.Matrix4().makeRotationY(s * -Math.PI / 2).setPosition(at(floor + 0.17, 0.006), floor + 0.17, za - 0.17);
      b.put(new THREE.CircleGeometry(0.075, 32).applyMatrix4(g), [0.018, 0.018, 0.02], 0.85, 0, 1).put(new THREE.TorusGeometry(0.076, 0.004, 8, 36).applyMatrix4(g), [0.06, 0.06, 0.065], 0.4);
    };
    card(front, back); if (rows.length > 1) card(back - 0.03, last);
    // Ремень на стойке.
    const bz = rows[0]! - 0.2, by = belt + 0.26, bx = Math.min(wall(by), w) - 0.1;
    b.put(sheet(12, 1, (u, v) => [s * (bx + 0.03 * u), by - u * (by - floor - 0.05), bz + (v - 0.5) * 0.046]), [0.03, 0.03, 0.032], 0.7, 0, 1).put(sheet(12, 1, (u, v) => [s * (bx + 0.03 * u), by - u * (by - floor - 0.05), bz + (v - 0.5) * 0.046], true), [0.03, 0.03, 0.032], 0.7, 0, 1).put(box(0.022, 0.045, 0.06, 0.01).translate(s * (bx + 0.012), by, bz), [0.06, 0.06, 0.064], 0.45);
  }

  // Пол, перегородка, задняя полка, педали, коврики.
  const end = Math.min(...rows) - 0.05;
  b.put(new THREE.PlaneGeometry(w * 1.8, wz - end).rotateX(-Math.PI / 2).translate(0, floor, (wz + end) / 2), CARPET, 0.95, 0, 1).put(new THREE.PlaneGeometry(w * 1.8, belt - floor).rotateY(Math.PI).translate(0, (belt + floor) / 2 - 0.04, wz - 0.06), CARPET, 0.95, 0, 1);
  for (const s of [1, -1]) b.put(box(0.46, 0.012, 0.5, 0.006).translate(s * dx, floor + 0.008, face - 0.12), [0.016, 0.016, 0.017], 0.8);
  for (const [x, wd] of [[dx - 0.13, 0.05], [dx - 0.01, 0.075], [dx + 0.11, 0.065]] as const) b.put(box(wd, 0.07, 0.014, 0.006).rotateX(-0.5).translate(x, floor + 0.14, face + 0.16), CHROME, 0.4, 0.8);
  const rear = c.rear[0];
  if (rear[0] < end - 0.2) b.put(box(Math.min(w * 1.6, glassOf(c).widthAt(rear[1]) * 2 - 0.12), 0.03, end - rear[0], 0.01, 1).translate(0, rear[1] - 0.035, (end + rear[0]) / 2), t.dash, 0.9, 0, 1);

  // Потолок: обшивка, козырьки, зеркало, плафон, стойки.
  const w1 = c.windshield[1], [my, mz] = hangs(c);
  const top0 = Math.max(...c.windows[0]!.map((q) => q[1])), high = c.front[c.front.length - 1]![1] - 0.02, side = (y: number) => wall(Math.min(y, high));
  const roofAt = (z: number) => { const l = c.side; let y = 0; for (let i = 1; i < l.length; i++) { const [az, ay] = l[i - 1]!, [bz, by] = l[i]!; if ((az - z) * (bz - z) <= 0 && az !== bz) y = Math.max(y, ay + ((by - ay) * (z - az)) / (bz - az)); } return y; };
  const ceil: Rgb = t.roof, za0 = w1[0] - 0.008, zb0 = c.rear[1][0] - 0.01;
  b.put(sheet(24, 24, (u, v) => { const k = u * 2 - 1, z = za0 + (zb0 - za0) * v, mid = Math.max(roofAt(z) - 0.02, (w1[1] + 0.012) * smooth(za0 - 0.3, za0, z)), edge = Math.min(top0 + 0.035, mid - 0.014); return [k * (side(edge) - 0.022), edge + (mid - edge) * (1 - Math.abs(k) ** 4), z]; }), ceil, 0.95, 0, 1);
  for (const s of [1, -1]) {
    c.windows.forEach((win, wi) => {
      const o = roundCorners(win, 2, true, 0.12), n = o.length, turn = Math.sign(o.reduce((a, p, i) => { const q = o[(i + 1) % n]!; return a + p[0] * q[1] - q[0] * p[1]; }, 0));
      const out = (i: number, d: number): P2 => { const a = o[(i + n - 1) % n]!, e = o[(i + 1) % n]!, p = o[i % n]!, l = Math.hypot(e[0] - a[0], e[1] - a[1]) || 1; return [p[0] + ((e[1] - a[1]) / l) * turn * d, p[1] - ((e[0] - a[0]) / l) * turn * d]; };
      // Мягкая рамка вокруг окна и резинка по самому стеклу.
      b.put(sheet(n, 4, (u, v) => { const [z, y] = out(Math.round(u * n), -0.006 + v * 0.075); return [s * (side(y) - 0.016 - 0.012 * Math.sin(Math.min(1, v * 1.3) * Math.PI * 0.5)), y, z]; }), ceil, 0.8, 0, 0.5);
      b.put(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(o.map((_, i) => { const [z, y] = out(i, -0.002); return V(s * (side(y) - 0.02), y, z); }), true, 'catmullrom', 0.3), n * 3, 0.0085, 6, true), [0.02, 0.02, 0.022], 0.7);
      // Ручка над окном, кроме водительского.
      if (s > 0 && wi === 0) return;
      const ys = Math.max(...win.map((p) => p[1])), flat = win.filter((p) => p[1] > ys - 0.05).map((p) => p[0]), hz = (Math.min(...flat) + Math.max(...flat)) / 2, hx = s * (side(ys) - 0.055);
      b.put(new THREE.TubeGeometry(new THREE.CatmullRomCurve3([V(hx + s * 0.03, ys + 0.022, hz - 0.085), V(hx, ys + 0.008, hz - 0.07), V(hx - s * 0.004, ys + 0.004, hz), V(hx, ys + 0.008, hz + 0.07), V(hx + s * 0.03, ys + 0.022, hz + 0.085)]), 20, 0.008, 8), ceil, 0.6);
    });
    // Передняя стойка: от окна двери до лобового стекла.
    const first = roundCorners(c.windows[0]!, 2, true, 0.12), lead = (y: number) => { let z = -9; for (let i = 0; i < first.length; i++) { const a = first[i]!, e = first[(i + 1) % first.length]!; if ((a[1] - y) * (e[1] - y) <= 0 && a[1] !== e[1]) z = Math.max(z, a[0] + ((e[0] - a[0]) * (y - a[1])) / (e[1] - a[1])); } return z; };
    const lo = Math.min(...c.windows[0]!.map((p) => p[1])) + 0.03, hi = top0 - 0.006, [wa, wb] = c.windshield, gl = glassOf(c);
    b.put(sheet(24, 8, (u, v) => { const y = belt - 0.03 + (wb[1] + 0.01 - belt + 0.03) * u, za = lead(clamp(y, lo, hi)) + 0.035, zb = wa[0] + ((wb[0] - wa[0]) * (y - wa[1])) / (wb[1] - wa[1]) - 0.03, xa = side(y) - 0.032, xb = gl.widthAt(Math.min(y, high)) - 0.105; return [s * (xa + (xb - xa) * v - 0.02 * Math.sin(v * Math.PI)), y, za + (zb - za) * v]; }), ceil, 0.8, 0, 0.5);
    // Боковина под панелью: закрывает щель к двери.
    b.put(box(0.03, belt - floor, wz - face + 0.08, 0.01).translate(s * (w - 0.09), (belt + floor) / 2 - 0.03, (wz + face) / 2 - 0.05), t.dash, 0.8, 0, 0.5);
  }
  for (const s of [1, -1]) b.put(box(0.36, 0.02, 0.14, 0.009).rotateX(-0.06).translate(s * dx * 0.98, w1[1] + 0.002, w1[0] - 0.1), t.roof, 0.85, 0, 1);
  b.put(box(0.23, 0.062, 0.022, 0.012).rotateX(-0.12).translate(0, my, mz), DARK, 0.4).put(rod(V(0, my + 0.024, mz + 0.014), V(0, w1[1] - 0.012, Math.max(w1[0] + 0.03, mz + 0.03)), 0.007), DARK, 0.5);
  b.put(box(0.13, 0.018, 0.09, 0.008).translate(0, w1[1] - 0.006, w1[0] - 0.14), [0.5, 0.49, 0.46], 0.5, 0, 0, 0.35);
  // Резиновые уплотнители по краям стёкол.
  const gw = glassOf(c), seal: Rgb = [0.02, 0.02, 0.022], tube = (p: THREE.Vector3[], r: number) => b.put(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(p, true, 'catmullrom', 0.3), p.length * 4, r, 8, true), seal, 0.7);
  for (const [lo, hi] of [c.windshield, c.rear]) {
    const x0 = gw.widthAt(lo[1]) - 0.088, x1 = gw.widthAt(hi[1]) - 0.088, H = Math.hypot(hi[0] - lo[0], hi[1] - lo[1]), back = Math.sign(lo[0]) * 0.01;
    tube(roundCorners([[x0, 0.002], [x1, H - 0.002], [-x1, H - 0.002], [-x0, 0.002]], 5, true, 0.075).map(([x, v]) => V(x, lo[1] + ((hi[1] - lo[1]) * v) / H, lo[0] + ((hi[0] - lo[0]) * v) / H - back)), 0.013);
    // Мягкая рамка вокруг стекла: закрывает углы между стойками и потолком.
    const o = roundCorners([[x0, 0.002], [x1, H - 0.002], [-x1, H - 0.002], [-x0, 0.002]], 5, true, 0.075), n = o.length;
    b.put(sheet(n, 3, (u, k) => { const i = Math.round(u * n) % n, p = o[i]!, a = o[(i + n - 1) % n]!, e = o[(i + 1) % n]!, l = Math.hypot(e[0] - a[0], e[1] - a[1]) || 1, d = k * 0.075, x = p[0] + ((e[1] - a[1]) / l) * d, v = p[1] - ((e[0] - a[0]) / l) * d, y = lo[1] + ((hi[1] - lo[1]) * v) / H; return [x, v < 0 ? lo[1] - 0.01 : y, lo[0] + ((hi[0] - lo[0]) * v) / H - back * (1 + k * 1.5)]; }), t.roof, 0.85, 0, 0.5);
  }
  // Подрулевые рычаги и кожух колонки.
  const m = new THREE.Matrix4().makeRotationX(f.tilt).setPosition(f.wheel);
  b.put(box(0.12, 0.09, 0.2, 0.03).translate(0, -0.012, 0.13).applyMatrix4(m), t.dash, 0.6);
  for (const s of [1, -1]) b.put(rod(V(s * 0.05, 0.005, 0.07), V(s * 0.17, 0.02, 0.06), 0.0075, 12, 0.0058).applyMatrix4(m), t.old ? CHROME : DARK, 0.35, t.old ? 1 : 0).put(box(0.034, 0.016, 0.016, 0.006).translate(s * 0.176, 0.021, 0.06).applyMatrix4(m), DARK, 0.45);

  // Щиток приборов и экран.
  const p = [dx, belt + 0.028, face - 0.05] as const, dials = new THREE.PlaneGeometry(0.29, 0.116).rotateY(Math.PI).rotateX(0.4).translate(dx, p[1], p[2] - 0.017);
  { const m2 = new THREE.Matrix4().makeRotationX(0.4).setPosition(dx, p[1], p[2]); b.put(box(0.315, 0.14, 0.09, 0.02).translate(0, -0.002, 0.036).applyMatrix4(m2), t.dash, 0.75, 0, 0.5).put(box(0.33, 0.014, 0.11, 0.006).translate(0, 0.07, 0.012).applyMatrix4(m2), t.dash, 0.7, 0, 0.5).put(box(0.298, 0.124, 0.02, 0.012).translate(0, 0, 0.0).applyMatrix4(m2), DARK, 0.5);
    for (const k of [1, -1]) b.put(new THREE.TorusGeometry(0.0535, 0.0022, 8, 56).translate(k * 0.0861, 0, -0.018).applyMatrix4(m2), t.old ? CHROME : SATIN, 0.22, 1); }
  const at = dash(0, 0.4), sm = new THREE.Matrix4().makeRotationX(0.16).multiply(new THREE.Matrix4().makeRotationY(-0.12)).setPosition(0, at[1] + (t.old ? -0.17 : 0.062), at[2] - (t.old ? 0.075 : 0.03));
  const [sw, sh] = t.old ? [0.17, 0.044] : [0.205, 0.128];
  if (!t.old) b.put(box(sw + 0.014, sh + 0.014, 0.014, 0.007).translate(0, 0, 0.009).applyMatrix4(sm), [0.008, 0.008, 0.009], 0.2);
  return { cabin: b.done(), wheel: helm(t), dials, screen: new THREE.PlaneGeometry(sw, sh).rotateY(Math.PI).applyMatrix4(t.old ? new THREE.Matrix4().makeTranslation(0, 0.07, -0.0225).premultiply(cm) : sm) };
}
/** Руль и приборы посередине для подробного спорткара. */
function pod(f: Fit, b: Bench, t: Theme): ReturnType<typeof build> {
  const [x, y, z] = MIDDLE.dials, [sx, sy, sz] = MIDDLE.screen, turn = new THREE.Matrix4().makeRotationX(0.3).setPosition(x, y, z), side = new THREE.Matrix4().makeRotationX(0.3).multiply(new THREE.Matrix4().makeRotationY(-0.35)).setPosition(sx, sy, sz);
  b.put(box(0.29, 0.115, 0.03, 0.014).translate(0, 0, 0.018).applyMatrix4(turn), DARK, 0.5).put(box(0.31, 0.012, 0.1, 0.005).translate(0, 0.063, -0.01).applyMatrix4(turn), t.dash, 0.7, 0, 0.5).put(box(0.17, 0.11, 0.014, 0.007).translate(0, 0, 0.009).applyMatrix4(side), DARK, 0.2);
  const m = new THREE.Matrix4().makeRotationX(f.tilt).setPosition(f.wheel);
  b.put(rod(V(0, 0, 0.02), V(0, -0.01, 0.22), 0.035, 20).applyMatrix4(m), DARK, 0.5);
  for (const s of [1, -1]) b.put(box(0.03, 0.13, 0.005, 0.002).translate(s * 0.115, 0.01, 0.05).applyMatrix4(m), CHROME, 0.3, 1);
  return { cabin: b.done(), wheel: helm(t), dials: new THREE.PlaneGeometry(0.265, 0.106).rotateY(Math.PI).applyMatrix4(turn), screen: new THREE.PlaneGeometry(0.16, 0.1).rotateY(Math.PI).applyMatrix4(side) };
}
function helm(t: Theme): THREE.BufferGeometry {
  // Руль: обод с хватами, спицы, ступица, кнопки. Стоит в начале координат, ось вдоль Z.
  const r = new Bench(), R = t.old ? 0.192 : 0.182, thick = t.old ? 0.0115 : 0.0165;
  r.put(new THREE.TorusGeometry(R, thick, 16, 72), t.old ? [0.02, 0.018, 0.017] : [0.022, 0.022, 0.024], t.old ? 0.3 : 0.5, 0, 0.5);
  if (!t.old) for (const a of [0.55, Math.PI - 0.55]) r.put(new THREE.TorusGeometry(R, thick * 1.13, 14, 16, 0.5).rotateZ(a - 0.25), [0.03, 0.03, 0.032], 0.62, 0, 0.5);
  if (t.old) {
    for (const a of [0.12, Math.PI - 0.12]) r.put(box(R - 0.045, 0.036, 0.016, 0.007).translate(0.045 + (R - 0.045) / 2, 0, 0.012).rotateZ(a), CHROME, 0.18, 1);
    r.put(new THREE.CylinderGeometry(0.045, 0.055, 0.035, 36).rotateX(-Math.PI / 2), DARK, 0.4).put(new THREE.TorusGeometry(0.046, 0.003, 8, 36).translate(0, 0, -0.016), CHROME, 0.15, 1);
    return r.done();
  }
  // Прострочка по внутренней стороне обода.
  stitch(r, 150, (k) => { const a = k * TAU, q = R - thick * 0.72; return [Math.cos(a) * q, Math.sin(a) * q, -thick * 0.7]; }, [0.17, 0.165, 0.155], 0.0008);
  const skin: Rgb = [0.034, 0.034, 0.037], plate = (line: readonly P2[], h: number, z: number, c: Rgb, rough: number, metal = 0, weave = 0) => r.put(dome(line, h).translate(0, 0, z), c, rough, metal, weave).put(dome(line, -h * 0.7).translate(0, 0, z), skin, 0.6);
  for (const s of [1, -1]) {
    const flip = (l: readonly P2[]): P2[] => l.map(([x, y]) => [x * s, y]);
    // Спица, матовая вставка по низу и блок кнопок.
    plate(flip([[0.045, 0.034], [0.11, 0.026], [0.178, 0.03], [0.178, -0.016], [0.12, -0.03], [0.045, -0.046]]), 0.01, 0.012, skin, 0.55);
    plate(flip([[0.074, -0.02], [0.12, -0.014], [0.172, -0.002], [0.172, -0.013], [0.12, -0.026], [0.07, -0.036]]), 0.005, 0.0035, SATIN, 0.32, 0.9);
    plate(flip([[0.083, 0.021], [0.144, 0.019], [0.146, -0.004], [0.116, -0.01], [0.083, -0.012]]), 0.005, 0.003, [0.012, 0.012, 0.014], 0.25);
    for (const [x, y] of [[0.099, 0.012], [0.099, -0.003], [0.132, 0.011], [0.132, 0.0]] as const) r.put(box(0.011, 0.0018, 0.001, 0.0004, 1).translate(x * s, y, -0.0024), [0.7, 0.7, 0.7], 0.5, 0, 0, 1);
    r.put(new THREE.TorusGeometry(0.0062, 0.0009, 6, 20).translate(0.1155 * s, 0.005, -0.0024), SATIN, 0.3, 1);
    // Нижняя спица из двух ног.
    plate(flip([[0.008, -0.04], [0.044, -0.045], [0.052, -0.11], [0.066, -0.172], [0.032, -0.18], [0.024, -0.11]]), 0.009, 0.012, skin, 0.55);
    plate(flip([[0.026, -0.064], [0.037, -0.064], [0.043, -0.115], [0.055, -0.168], [0.04, -0.172], [0.032, -0.115]]), 0.004, 0.0035, SATIN, 0.32, 0.9);
  }
  // Крышка подушки: мягкая кожа, шов по краю, своё кольцо вместо эмблемы.
  const bag: P2[] = [[-0.074, 0.05], [0, 0.056], [0.074, 0.05], [0.07, -0.02], [0.044, -0.068], [0, -0.074], [-0.044, -0.068], [-0.07, -0.02]];
  r.put(dome(bag, 0.03, 3, 4).translate(0, 0, 0.006), [0.04, 0.04, 0.043], 0.58, 0, 0.5);
  { const o = roundCorners(bag, 3, true), n = o.length; r.put(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(o.map(([x, y]) => V(x * 0.985, y * 0.985, 0.0)), true), n * 2, 0.0016, 6, true), [0.006, 0.006, 0.006], 0.9);
    stitch(r, 64, (k) => { const u = (k % 1) * n, i = Math.floor(u), a = o[i % n]!, e = o[(i + 1) % n]!, m = u - i, q = 0.86; return [(a[0] + (e[0] - a[0]) * m) * q, (a[1] + (e[1] - a[1]) * m) * q, 0.006 - 0.03 * (1 - q ** 4) - 0.0035]; }, [0.12, 0.12, 0.12], 0.0006); }
  r.put(new THREE.TorusGeometry(0.0135, 0.0017, 8, 32).translate(0, -0.006, -0.0252), SATIN, 0.2, 1).put(new THREE.TorusGeometry(0.0065, 0.0012, 8, 24).translate(0, -0.006, -0.0252), SATIN, 0.2, 1);
  return r.done();
}
const smooth = (a: number, b: number, x: number): number => { const t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };

const night = uniform(0);
/** Пластик, кожа и ткань салона одним материалом. */
function stuff(noise: THREE.Texture, floor: number, belt: number): THREE.Material {
  const c = varying(attribute<'vec3'>('tone', 'vec3')) as unknown as V3, f = varying(attribute<'vec4'>('fin', 'vec4')) as unknown as V4, p = varying(positionGeometry) as unknown as V3;
  const plane = vec2(p.x.add(p.z.mul(0.83)), p.y.add(p.z.mul(0.47))), grain = texture(noise, plane.mul(26) as unknown as V2).r, fine = texture(noise, plane.mul(9.7).add(0.3) as unknown as V2).r, weave = texture(noise, plane.mul(61) as unknown as V2).r;
  const cloth = step(0.75, f.z), hide = step(0.25, f.z).sub(cloth), wear = mix(float(1), grain.mul(0.42).add(fine.mul(0.3)).add(0.62), hide).mul(mix(float(1), weave.mul(0.35).add(grain.mul(0.4)).add(0.62), cloth));
  // Внизу темнее: туда свет из окон почти не доходит.
  const deep = smoothstep(floor - 0.05, belt + 0.1, p.y).mul(0.62).add(0.36), albedo = c.mul(wear).mul(f.y.oneMinus());
  // В салон свет приходит и от дороги, и от стен: он теплее неба.
  const lum = U.sky.x.add(U.sky.y).add(U.sky.z).div(3), bounced = albedo.mul(vec3(1.12, 1.0, 0.86)).mul(lum).mul(deep).mul(1.1);
  const glow = bounced.add(c.mul(f.w).mul(night).mul(0.5)).add(albedo.mul(vec3(0.05, 0.047, 0.042)).mul(night).mul(deep));
  return gloss(noise, { albedo, f0: mix(vec3(0.028), c, f.y), rough: f.x.add(grain.sub(0.5).mul(0.16).mul(hide)).clamp(0.03, 1), coat: float(0), shade: deep, emissive: glow }, { side: THREE.DoubleSide });
}
/** Экран светится сам, стекло поверх отражает окна. */
function glowing(map: THREE.Texture, noise: THREE.Texture, day: number): THREE.Material {
  const ink = texture(map, uv()).rgb as unknown as V3;
  return gloss(noise, { albedo: vec3(0.006), f0: vec3(0.035), rough: float(0.3), coat: float(0), shade: float(0.5), emissive: ink.mul(mix(U.sky.x.add(U.sky.y).add(U.sky.z).div(3).mul(day).add(0.05), float(0.42), night)) as unknown as V3 });
}

const DW = 1024, DH = 410, SW = 640, SH = 400, TAU = Math.PI * 2;
/** Живые приборы и экран: рисуются на холстах, только пока камера в салоне. */
class Board {
  readonly dials: THREE.CanvasTexture; readonly screen: THREE.CanvasTexture;
  private readonly d: CanvasRenderingContext2D; private readonly s: CanvasRenderingContext2D; private readonly face: HTMLCanvasElement;
  private wait = 0; private late = 0; private faceFor = -1;
  private readonly old: boolean;
  constructor(old: boolean) {
    this.old = old;
    const make = (w: number, h: number) => { const c = document.createElement('canvas'); c.width = w; c.height = h; return c; }, tex = (c: HTMLCanvasElement) => { const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 8; return t; };
    const a = make(DW, DH), b = make(SW, old ? 166 : SH); this.face = make(DW, DH); this.d = a.getContext('2d')!; this.s = b.getContext('2d')!; this.dials = tex(a); this.screen = tex(b);
  }
  private scale(red: number): void {
    const g = this.face.getContext('2d')!, { old } = this, ink = old ? '#e9e2cc' : '#eef3f7';
    g.fillStyle = old ? '#0b0a09' : '#06080b'; g.fillRect(0, 0, DW, DH); g.textAlign = 'center'; g.textBaseline = 'middle';
    const dial = (x: number, n: number, sub: number, text: (i: number) => string, name: string, hot: number) => {
      const y = 205, r = 176, G = g.createRadialGradient(x, y, r * 0.2, x, y, r * 1.08); G.addColorStop(0, old ? '#1d1a16' : '#141a21'); G.addColorStop(1, '#050607'); g.fillStyle = G; g.beginPath(); g.arc(x, y, r + 10, 0, TAU); g.fill();
      g.strokeStyle = old ? '#b9b7b0' : '#4b5560'; g.lineWidth = old ? 6 : 3; g.stroke();
      for (let i = 0; i <= n * sub; i++) { const a = TURN(i / (n * sub)), big = i % sub === 0, s = Math.sin(a), c = -Math.cos(a), bad = i / (n * sub) >= hot; g.strokeStyle = bad ? '#ff4a36' : ink; g.lineWidth = big ? 5 : 2; g.beginPath(); g.moveTo(x + s * r, y + c * r); g.lineTo(x + s * (r - (big ? 22 : 12)), y + c * (r - (big ? 22 : 12))); g.stroke(); if (big) { g.fillStyle = bad ? '#ff4a36' : ink; g.font = '600 27px Arial, sans-serif'; g.fillText(text(i / sub), x + s * (r - 46), y + c * (r - 46)); } }
      g.fillStyle = '#8b98a3'; g.font = '600 18px Arial, sans-serif'; g.fillText(name, x, y + 66);
    };
    const top = Math.ceil(red / 1000) + 1; dial(208, top, top > 10 ? 2 : 5, (i) => (top > 10 && i % 2 ? '' : String(i)), 'об/мин ×1000', red / 1000 / top); dial(816, 12, 2, (i) => (i % 2 ? '' : String(i * 20)), 'км/ч', 2);
    this.faceFor = red;
  }
  update(p: Panel, dt: number): void {
    if ((this.wait -= dt) <= 0) {
      this.wait = 0.045;
      if (this.faceFor !== p.red) this.scale(p.red);
      const { d: g, old } = this, needle = (x: number, k: number) => { const a = TURN(clamp(k, 0, 1.02)), s = Math.sin(a), c = -Math.cos(a), y = 205; g.strokeStyle = old ? '#ff7a2a' : '#ff4b33'; g.lineWidth = 7; g.lineCap = 'round'; g.beginPath(); g.moveTo(x - s * 26, y - c * 26); g.lineTo(x + s * 142, y + c * 142); g.stroke(); g.fillStyle = '#1b1d20'; g.beginPath(); g.arc(x, y, 24, 0, TAU); g.fill(); g.strokeStyle = '#555c63'; g.lineWidth = 2; g.stroke(); };
      g.drawImage(this.face, 0, 0); g.textAlign = 'center'; g.textBaseline = 'middle';
      needle(208, p.rpm / ((Math.ceil(p.red / 1000) + 1) * 1000)); needle(816, p.kmh / 240);
      g.fillStyle = old ? '#e9e2cc' : '#f3f7fa'; g.font = '700 74px Arial, sans-serif';
      if (!old) { g.fillText(String(Math.round(p.kmh)), 512, 168); g.fillStyle = '#8b98a3'; g.font = '600 20px Arial, sans-serif'; g.fillText('км/ч', 512, 216); }
      g.fillStyle = old ? '#ff9d42' : '#ffc53d'; g.font = '700 44px Arial, sans-serif'; g.fillText(p.gear, 512, old ? 190 : 272);
      g.fillStyle = '#9aa6b0'; g.font = '600 19px Arial, sans-serif'; g.fillText(`${Math.round(p.km).toLocaleString('ru-RU')} км`, 512, 326);
      // Лампы: ручник, дальний и ближний свет.
      const lamp = (x: number, on: boolean, text: string, c: string) => { g.fillStyle = on ? c : '#1b2127'; g.font = '700 24px Arial, sans-serif'; g.fillText(text, x, 78); };
      lamp(444, p.hand, '(P)', '#ff3b2f'); lamp(512, p.beam > 0, 'D≡', p.beam > 1 ? '#3f8cff' : '#46d36a'); lamp(580, p.rpm < 100, '(!)', '#ffb020');
      for (const [x, k] of [[512, 0.72]] as const) { g.fillStyle = '#1a2026'; g.fillRect(x - 76, 362, 152, 10); g.fillStyle = '#cfd8df'; g.fillRect(x - 76, 362, 152 * k, 10); }
      this.dials.needsUpdate = true;
    }
    if ((this.late -= dt) <= 0) {
      this.late = 0.12;
      const g = this.s, hh = Math.floor(p.hours), mm = Math.floor((p.hours - hh) * 60), clock = `${hh}:${String(mm).padStart(2, '0')}`;
      g.textBaseline = 'middle';
      if (this.old) { g.fillStyle = '#0a0705'; g.fillRect(0, 0, SW, 166); g.fillStyle = '#ff9436'; g.textAlign = 'left'; g.font = '600 62px "Courier New", monospace'; g.fillText(clock, 26, 60); g.font = '600 34px "Courier New", monospace'; g.fillText(p.radio || 'РАДИО ВЫКЛ', 26, 126, SW - 52); } else {
        g.fillStyle = '#0d141b'; g.fillRect(0, 0, SW, SH);
        if (p.map && p.map.width > 1 && !p.map.hidden) { g.save(); g.beginPath(); g.rect(0, 56, SW, SH - 126); g.clip(); g.drawImage(p.map, SW / 2 - 330, 60 + (SH - 126) / 2 - 330, 660, 660); g.restore(); }
        g.fillStyle = '#121b24'; g.fillRect(0, 0, SW, 56); g.fillRect(0, SH - 70, SW, 70);
        g.fillStyle = '#eaf1f6'; g.font = '700 30px Arial, sans-serif'; g.textAlign = 'left'; g.fillText(p.street, 24, 29, 440); g.textAlign = 'right'; g.fillText(clock, SW - 24, 29);
        g.textAlign = 'left'; g.fillStyle = '#ffc53d'; g.beginPath(); g.arc(42, SH - 35, 17, 0, TAU); g.fill(); g.fillStyle = '#121b24'; g.beginPath(); if (p.radio) { g.fillRect(35, SH - 43, 5, 16); g.fillRect(44, SH - 43, 5, 16); } else { g.moveTo(37, SH - 44); g.lineTo(51, SH - 35); g.lineTo(37, SH - 26); g.fill(); }
        g.fillStyle = '#eaf1f6'; g.font = '600 26px Arial, sans-serif'; g.fillText(p.radio || 'Радио выключено', 76, SH - 34, 420); g.textAlign = 'right'; g.fillStyle = '#9aa6b0'; g.fillText('22°', SW - 24, SH - 34);
      }
      this.screen.needsUpdate = true;
    }
  }
  dispose(): void { this.dials.dispose(); this.screen.dispose(); }
}
/** Угол стрелки: от семи часов до пяти. */
const TURN = (k: number): number => -2.3 + k * 4.6;

/** Салон одной машины. Виден, только когда камера внутри. */
export class Cockpit {
  readonly group = new THREE.Group();
  readonly fit: Fit;
  /** Где заднее стекло: оттуда смотрит камера зеркал. */
  readonly stern: number;
  private readonly helm = new THREE.Group();
  private readonly board: Board;
  /** Глаза смотрящего относительно машины. */
  private readonly mirrors: { mesh: THREE.Mesh; eye: { value: THREE.Vector3 }; live: { value: number } };
  constructor(c: CarShape, noise: THREE.Texture, paint: V3, show: Map<string, PackedMesh> | null = null) {
    const middle = show !== null; this.stern = c.rear[0][0];
    const f = (this.fit = fitOf(c, middle)), parts = build(c, middle), mat = stuff(noise, (f as ReturnType<typeof fitOf>).floor, (f as ReturnType<typeof fitOf>).belt), old = c.id === 'classic';
    this.board = new Board(old);
    const cabin = new THREE.Mesh(parts.cabin, mat), wheel = new THREE.Mesh(parts.wheel, mat), dials = new THREE.Mesh(parts.dials, glowing(this.board.dials, noise, 0.5)), screen = new THREE.Mesh(parts.screen, glowing(this.board.screen, noise, 0.6));
    for (const m of [cabin, wheel, dials, screen]) { m.receiveShadow = true; m.frustumCulled = false; }
    const tilt = new THREE.Group(); tilt.position.copy(f.wheel); tilt.rotation.x = f.tilt; this.helm.add(wheel); tilt.add(this.helm);
    wheel.position.z = 0;
    this.mirrors = mirrorMesh(c, f.eye, show, paint);
    this.group.add(cabin, tilt, dials, screen, this.mirrors.mesh);
  }
  update(p: Panel, dark: number, dt: number): void { night.value = dark; this.helm.rotation.z = -p.steer; this.board.update(p, dt); }
  /** Зеркала считают отражение для этой точки. on: есть ли в них улица. */
  look(eye: THREE.Vector3, on: boolean): void { this.mirrors.live.value = on ? 1 : 0; this.group.worldToLocal(this.mirrors.eye.value.copy(eye)); }
  dispose(): void { this.group.traverse((o) => { const m = o as THREE.Mesh; if (m.isMesh) { m.geometry.dispose(); (m.material as THREE.Material).dispose(); } }); this.board.dispose(); }
}
