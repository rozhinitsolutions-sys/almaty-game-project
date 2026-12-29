import * as THREE from 'three/webgpu';
import { merge } from './geometry';
import { both, box, loft, mark, SKIN, strut, type P } from './planeShape';

/** Сечения фюзеляжа: z, полуширина, низ, верх, квадратность. Кабина каплей, за ней тонкая балка. */
const FUSELAGE: readonly (readonly [number, number, number, number, number])[] = [
  [2.42, 0.1, -0.36, -0.16, 2], [2.36, 0.26, -0.47, -0.02, 2], [2.22, 0.42, -0.57, 0.17, 2.1], [2.0, 0.55, -0.65, 0.39, 2.2], [1.72, 0.645, -0.7, 0.61, 2.35], [1.4, 0.71, -0.73, 0.79, 2.5],
  [1.05, 0.75, -0.75, 0.92, 2.7], [0.65, 0.77, -0.76, 0.99, 2.9], [0.2, 0.775, -0.76, 1.02, 3], [-0.4, 0.77, -0.76, 1.03, 3], [-0.9, 0.74, -0.73, 1.02, 2.9], [-1.3, 0.67, -0.62, 0.99, 2.7],
  [-1.7, 0.54, -0.38, 0.94, 2.5], [-2.1, 0.39, -0.1, 0.87, 2.3], [-2.55, 0.27, 0.12, 0.79, 2.1], [-3.1, 0.21, 0.24, 0.72, 2], [-4.2, 0.175, 0.32, 0.69, 2], [-5.4, 0.14, 0.39, 0.67, 2], [-6.3, 0.11, 0.45, 0.66, 2], [-6.5, 0.04, 0.52, 0.6, 2],
];
/** Ось несущего винта над центром, рулевого — на киле. */
export const HUB: P = [0, 1.98, 0], TAIL: P = [0.24, 0.72, -6.12], TAIL_R = 0.82;

const oval = (w: number, lo: number, hi: number, e: number, z: number, n = 40): P[] => {
  const r: P[] = [], mid = (lo + hi) / 2, h = (hi - lo) / 2;
  for (let i = 0; i < n; i++) { const a = (i / n) * Math.PI * 2, c = Math.cos(a), s = Math.sin(a); r.push([Math.sign(c) * Math.abs(c) ** (2 / e) * w, mid + Math.sign(s) * Math.abs(s) ** (2 / e) * h, z]); }
  return r;
};
const tube = (pts: P[], r: number, skin: number): THREE.BufferGeometry => mark(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts.map((p) => new THREE.Vector3(...p)), false, 'catmullrom', 0.2), pts.length * 8, r, 10), skin);
/** Плоский киль или стабилизатор: контур передней и задней кромки по высоте. */
const plate = (rows: readonly (readonly [number, number, number])[], thick: number, upright: boolean, skin: number): THREE.BufferGeometry =>
  mark(loft(rows.map(([at, lead, trail]) => {
    const row: P[] = [], c = lead - trail;
    for (let i = 0; i < 14; i++) { const a = (i / 14) * Math.PI * 2, t = (1 - Math.cos(a)) / 2, h = Math.sin(a) * thick * (1.25 - t * 0.9); row.push(upright ? [h, at, lead - t * c] : [at, h, lead - t * c]); }
    return row;
  }), true), skin);
/** Лопасть вдоль +X, хорда по Z. */
const blade = (from: number, to: number, chord: number, twist: number, drop: number, turn: number): THREE.BufferGeometry =>
  mark(loft([0, 0.12, 0.13, 0.5, 0.96, 1].map((t, i) => {
    const r = from + (to - from) * t, c = i < 2 ? chord * 0.45 : i === 5 ? chord * 0.6 : chord, a = twist * (1 - t), row: P[] = [];
    for (let k = 0; k < 10; k++) { const q = (k / 10) * Math.PI * 2, u = Math.cos(q) * c * 0.5, w = Math.sin(q) * c * 0.06; row.push([r, w * Math.cos(a) + u * Math.sin(a) - drop * t * t, u * Math.cos(a) - w * Math.sin(a)]); }
    return row;
  }), true).rotateY(turn), SKIN.dark);

export interface HeliParts { hull: THREE.BufferGeometry; body: THREE.BufferGeometry; rotor: THREE.BufferGeometry; tail: THREE.BufferGeometry; stick: THREE.BufferGeometry }
/** Нос на +Z, лево +X, начало в центре масс. */
export function heliParts(): HeliParts {
  const hull = mark(loft(FUSELAGE.map(([z, w, lo, hi, e]) => oval(w, lo, hi, e, z)), true), SKIN.hull), body: THREE.BufferGeometry[] = [];
  // Двигатель и редуктор под обтекателем, воздухозаборники, выхлоп.
  body.push(mark(loft([[0.62, 0.1, 0.96, 1.04], [0.45, 0.28, 0.93, 1.2], [0.15, 0.4, 0.9, 1.36], [-0.4, 0.46, 0.9, 1.45], [-1.1, 0.46, 0.85, 1.42], [-1.7, 0.38, 0.78, 1.28], [-2.1, 0.24, 0.72, 1.06], [-2.3, 0.1, 0.72, 0.9]].map(([z, w, lo, hi]) => oval(w!, lo!, hi!, 2.6, z!, 28)), true), SKIN.hull));
  for (const k of [1, -1]) {
    body.push(mark(new THREE.CylinderGeometry(0.12, 0.1, 0.12, 16).rotateX(Math.PI / 2).scale(1, 1.3, 1).rotateY(k * 0.5).translate(k * 0.36, 1.17, 0.14), SKIN.dark));
    body.push(mark(new THREE.CylinderGeometry(0.09, 0.1, 0.5, 14).rotateX(Math.PI / 2 - 0.5).rotateY(-k * 0.35).translate(k * 0.25, 1.28, -2.0), SKIN.steel));
  }
  body.push(mark(new THREE.CylinderGeometry(0.075, 0.13, 0.62, 16).translate(0, 1.68, 0), SKIN.steel));
  // Полозья: две трубы с загнутым носом и поперечные дуги.
  for (const k of [1, -1]) {
    body.push(tube([[k * 1.05, -1.36, -1.75], [k * 1.05, -1.36, -0.6], [k * 1.05, -1.36, 0.8], [k * 1.05, -1.35, 1.6], [k * 1.05, -1.22, 1.95], [k * 1.05, -1.02, 2.12]], 0.042, SKIN.dark));
    body.push(box(0.2, 0.025, 0.42, k * 0.98, -1.0, 0.72, SKIN.dark));
    body.push(strut([k * 0.98, -1.0, 0.72], [k * 1.05, -1.34, 0.72], 0.03, 0.05, SKIN.dark));
  }
  for (const z of [1.0, -0.95]) body.push(tube([[1.05, -1.34, z], [0.93, -1.0, z], [0.55, -0.72, z], [0, -0.7, z], [-0.55, -0.72, z], [-0.93, -1.0, z], [-1.05, -1.34, z]], 0.038, SKIN.dark));
  // Хвост: киль вверх и вниз, стабилизатор с шайбами, ось рулевого винта, предохранительная дуга.
  body.push(plate([[0.45, -5.55, -6.45], [1.0, -5.92, -6.68], [1.62, -6.35, -6.92], [1.7, -6.5, -6.9]], 0.05, true, SKIN.hull), plate([[0.55, -5.75, -6.45], [0.05, -6.1, -6.62], [-0.28, -6.38, -6.7]], 0.045, true, SKIN.hull));
  body.push(...both(plate([[0, -4.35, -4.85], [1.12, -4.42, -4.85], [1.17, -4.5, -4.83]], 0.03, false, SKIN.accent).translate(0, 0.52, 0), SKIN.accent));
  for (const k of [1, -1]) body.push(plate([[0.3, -4.45, -4.88], [0.55, -4.3, -4.95], [0.85, -4.5, -5.02]], 0.02, true, SKIN.accent).translate(k * 1.17, 0, 0));
  body.push(mark(new THREE.CylinderGeometry(0.09, 0.07, 0.34, 14).rotateZ(Math.PI / 2).translate(0.1, TAIL[1], TAIL[2]), SKIN.steel));
  body.push(tube([[0, 0.1, -5.9], [0, -0.32, -6.35], [0, -0.42, -6.75]], 0.022, SKIN.dark));
  // Антенны, приёмник давления, посадочная фара.
  body.push(strut([0, -0.72, -0.6], [0, -0.98, -0.75], 0.012, 0.09, SKIN.dark), strut([0.12, -0.2, 2.36], [0.12, -0.2, 2.74], 0.02, 0.02, SKIN.steel), strut([0, 1.0, -2.35], [0, 1.26, -2.55], 0.012, 0.07, SKIN.dark));
  body.push(mark(new THREE.CylinderGeometry(0.09, 0.07, 0.08, 18).rotateX(Math.PI / 2 + 0.35).translate(0, -0.72, 1.62), SKIN.steel));
  // Салон: пол, задняя стенка, пульт между креслами, приборная доска, кресла, потолок.
  body.push(box(1.38, 0.04, 2.9, 0, -0.56, 0.42, SKIN.cabin), box(1.32, 1.36, 0.04, 0, 0.16, -1.0, SKIN.cabin), box(0.2, 0.3, 0.95, 0, -0.4, 1.12, SKIN.dark), box(0.9, 0.38, 0.14, -0.14, 0.1, 1.66, SKIN.dark, 0.2), box(0.94, 0.03, 0.24, -0.14, 0.3, 1.66, SKIN.dark, 0.06), box(0.3, 0.5, 0.2, -0.06, -0.3, 1.7, SKIN.dark), box(1.2, 0.03, 1.6, 0, 0.925, -0.15, SKIN.cabin));
  for (const [x, z] of [[0.36, 0.62], [-0.36, 0.62], [0.36, -0.62], [-0.36, -0.62]] as const) {
    body.push(box(0.46, 0.14, 0.46, x, -0.3, z + 0.06, SKIN.seat, -0.08), box(0.44, 0.66, 0.11, x, 0.08, z - 0.25, SKIN.seat, -0.2), box(0.26, 0.17, 0.09, x, 0.52, z - 0.35, SKIN.seat, -0.16), box(0.38, 0.2, 0.38, x, -0.46, z, SKIN.dark));
  }
  // Рычаг шага слева от кресла лётчика и педали.
  for (const x of [0.36, -0.36]) { body.push(strut([x + 0.27, -0.5, 0.45], [x + 0.27, -0.24, 0.95], 0.03, 0.03, SKIN.dark)); for (const k of [0.09, -0.09]) body.push(box(0.08, 0.12, 0.025, x + k, -0.42, 1.62, SKIN.steel, -0.5)); }
  const rotor: THREE.BufferGeometry[] = [mark(new THREE.CylinderGeometry(0.17, 0.2, 0.13, 18), SKIN.steel), mark(new THREE.SphereGeometry(0.15, 16, 8, 0, Math.PI * 2, 0, Math.PI / 2).scale(1, 0.55, 1).translate(0, 0.065, 0), SKIN.dark)];
  for (let i = 0; i < 3; i++) {
    const a = (i / 3) * Math.PI * 2;
    rotor.push(blade(0.32, 5.2, 0.31, 0.16, 0.16, a), mark(new THREE.BoxGeometry(0.42, 0.07, 0.16).translate(0.33, 0, 0).rotateY(a), SKIN.steel), strut([Math.cos(a + 0.35) * 0.2, -0.32, -Math.sin(a + 0.35) * 0.2], [Math.cos(a + 0.2) * 0.42, -0.02, -Math.sin(a + 0.2) * 0.42], 0.025, 0.025, SKIN.steel));
  }
  const tail = [blade(0.08, TAIL_R, 0.15, 0.2, 0, 0), blade(0.08, TAIL_R, 0.15, 0.2, 0, Math.PI), mark(new THREE.CylinderGeometry(0.06, 0.06, 0.1, 12), SKIN.steel)].map((g) => g.rotateZ(Math.PI / 2));
  const stick = merge([strut([0, 0, 0], [0, 0.44, -0.06], 0.026, 0.026, SKIN.dark), strut([0, 0.42, -0.06], [0, 0.56, -0.03], 0.042, 0.042, SKIN.dark)]);
  return { hull, body: merge(body), rotor: merge(rotor), tail: merge(tail), stick };
}
