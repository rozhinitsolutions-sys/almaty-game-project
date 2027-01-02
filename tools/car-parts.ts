// Детали машин, которых нет в общей оболочке: салон, водитель, бамперы, фары, зеркала, ниши колёс.
import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { mergeVertices } from 'three/addons/utils/BufferGeometryUtils.js';
import { glassOf } from '../src/world/carMaps.ts';
import { PART, SEATS, type CarShape } from '../src/world/carShapes.ts';
import type { PackedMesh } from '../src/world/models.ts';

type Shade = (x: number, y: number, z: number) => number;
/** Собирает детали в одну сетку. extra: номер детали, затенение, место на детали. */
export class Assembly {
  readonly pos: number[] = []; readonly nor: number[] = []; readonly idx: number[] = []; readonly extra: number[] = [];
  add(g: THREE.BufferGeometry, part: number, shade: Shade | number = 1, uv = false): this {
    const p = g.getAttribute('position'), n = g.getAttribute('normal'), t = g.getAttribute('uv'), at = this.pos.length / 3;
    for (let i = 0; i < p.count; i++) {
      const x = p.getX(i), y = p.getY(i), z = p.getZ(i), s = typeof shade === 'number' ? shade : shade(x, y, z);
      this.pos.push(x, y, z); this.nor.push(n.getX(i), n.getY(i), n.getZ(i));
      this.extra.push(part, Math.round(Math.max(0, Math.min(1, s)) * 255), uv && t ? Math.round(t.getX(i) * 255) : 0, uv && t ? Math.round(t.getY(i) * 255) : 0);
    }
    if (g.index) for (let i = 0; i < g.index.count; i++) this.idx.push(at + g.index.getX(i)); else for (let i = 0; i < p.count; i++) this.idx.push(at + i);
    return this;
  }
  /** Сетка целиком: оболочка и всё, что добавлено. */
  pack(name: string, shell?: { pos: Float32Array; nor: Float32Array; idx: Uint32Array }): PackedMesh {
    const n = shell ? shell.pos.length / 3 : 0, extra = new Uint8Array(n * 4 + this.extra.length);
    for (let i = 0; i < n; i++) extra[i * 4 + 1] = 255;
    extra.set(this.extra, n * 4);
    return { name, position: Float32Array.from([...(shell?.pos ?? []), ...this.pos]), normal: Float32Array.from([...(shell?.nor ?? []), ...this.nor]), index: Uint32Array.from([...(shell?.idx ?? []), ...this.idx.map((i) => i + n)]), extra };
  }
}
const V = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z);
/** Брусок со снятыми рёбрами: нормали плавно переходят через фаску, и он выглядит скруглённым. seg = 3 — по-настоящему круглый. */
function rbox(w: number, h: number, d: number, r: number, seg = 2): THREE.BufferGeometry {
  const q = Math.min(r, w / 2.01, h / 2.01, d / 2.01);
  if (seg > 2) return mergeVertices(new RoundedBoxGeometry(w, h, d, 2, q));
  const half = [w / 2, h / 2, d / 2], pos: number[] = [], nor: number[] = [], idx: number[] = [], id = (sx: number, sy: number, sz: number, ax: number) => ((sx > 0 ? 4 : 0) + (sy > 0 ? 2 : 0) + (sz > 0 ? 1 : 0)) * 3 + ax;
  // У каждого угла три точки: по одной на грань.
  for (const sx of [-1, 1]) for (const sy of [-1, 1]) for (const sz of [-1, 1]) for (let ax = 0; ax < 3; ax++) [sx, sy, sz].forEach((s, k) => { pos.push(s * (half[k]! - (k === ax ? 0 : q))); nor.push(k === ax ? s * 0.94 : s * 0.24); });
  const face = (a: number, b: number, c: number) => {
    const p = [a, b, c].map((i) => V(pos[i * 3]!, pos[i * 3 + 1]!, pos[i * 3 + 2]!)), n = p[1]!.clone().sub(p[0]!).cross(p[2]!.clone().sub(p[0]!));
    if (n.dot(p[0]!.clone().add(p[1]!).add(p[2]!)) > 0) idx.push(a, b, c); else idx.push(a, c, b);
  }, quad = (a: number, b: number, c: number, e: number) => { face(a, b, c); face(a, c, e); };
  const S = [-1, 1] as const, at = (ax: number, s: number, u: number, v: number, on: number) => { const t = [0, 0, 0]; t[ax] = s; t[(ax + 1) % 3] = u; t[(ax + 2) % 3] = v; return id(t[0]!, t[1]!, t[2]!, on); };
  for (let ax = 0; ax < 3; ax++) for (const s of S) quad(at(ax, s, -1, -1, ax), at(ax, s, 1, -1, ax), at(ax, s, 1, 1, ax), at(ax, s, -1, 1, ax));
  for (let ax = 0; ax < 3; ax++) for (const u of S) for (const v of S) { const b = (ax + 1) % 3, c = (ax + 2) % 3; quad(at(ax, -1, u, v, b), at(ax, 1, u, v, b), at(ax, 1, u, v, c), at(ax, -1, u, v, c)); }
  for (const sx of S) for (const sy of S) for (const sz of S) face(id(sx, sy, sz, 0), id(sx, sy, sz, 1), id(sx, sy, sz, 2));
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3)); g.setIndex(idx);
  return g;
}
/** Круглый стержень между двумя точками. */
function rod(a: THREE.Vector3, b: THREE.Vector3, r: number, seg = 8, r2 = r): THREE.BufferGeometry {
  const d = b.clone().sub(a), g = new THREE.CylinderGeometry(r2, r, d.length(), seg, 1, false);
  return g.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(V(0, 1, 0), d.normalize())).translate((a.x + b.x) / 2, (a.y + b.y) / 2, (a.z + b.z) / 2);
}
const limb = (a: THREE.Vector3, b: THREE.Vector3, r: number) => { const d = b.clone().sub(a), l = d.length(), g = new THREE.CapsuleGeometry(r, l, 2, 7); return g.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(V(0, 1, 0), d.normalize())).translate((a.x + b.x) / 2, (a.y + b.y) / 2, (a.z + b.z) / 2); };
/** Профиль, протянутый вдоль линии бампера: точки x, z и сечение высота × вылет. */
function sweep(path: readonly (readonly [number, number])[], profile: readonly (readonly [number, number])[], y: number, sign: number): THREE.BufferGeometry {
  const pos: number[] = [], idx: number[] = [], m = profile.length, n = path.length;
  path.forEach(([x, z], i) => {
    const a = path[Math.max(0, i - 1)]!, b = path[Math.min(n - 1, i + 1)]!, l = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1, nx = -(b[1] - a[1]) / l * sign, nz = (b[0] - a[0]) / l * sign;
    for (const [h, out] of profile) pos.push(x + nx * out, y + h, z + nz * out);
  });
  for (let i = 0; i + 1 < n; i++) for (let k = 0; k < m; k++) { const k2 = (k + 1) % m, a = i * m + k, b = i * m + k2, c = a + m, d = b + m; if (sign > 0) idx.push(a, c, b, b, c, d); else idx.push(a, b, c, b, d, c); }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setIndex(idx); g.computeVertexNormals();
  return g;
}

/** Ниши колёс: тёмный полуцилиндр с дном, виден в вырезе крыла. */
export function wells(c: CarShape, a: Assembly, seg: number, skin: (y: number, z: number) => number): void {
  const w = Math.max(...c.plan.map((p) => p[1])), r = c.arch, depth = 0.3, low = Math.min(...c.side.map((p) => p[1])) + 0.05, cy = c.wheel + 0.015;
  for (const z of c.axles) for (const s of [1, -1]) {
    // Край металла загнут внутрь точно по борту, дальше чёрный подкрылок. Ниже днища ниши нет: иначе под высокой машиной торчат её края.
    const fold = { pos: [] as number[], nor: [] as number[], idx: [] as number[] }, liner = { pos: [] as number[], nor: [] as number[], idx: [] as number[] };
    let edge = w - 0.02;
    const rims = Array.from({ length: seg + 1 }, (_, i) => { const t = Math.PI * (-0.18 + (1.36 * i) / seg), y = Math.max(low, cy + Math.sin(t) * r), x = skin(y, z + Math.cos(t) * (r + 0.004)); return { t, x }; }), first = rims.find((v) => !Number.isNaN(v.x));
    if (first) edge = first.x;
    for (const { t, x } of rims) {
      if (!Number.isNaN(x)) edge = x;
      const ny = Math.sin(t), nz = Math.cos(t), put = (g: typeof fold, rr: number, xx: number, out: number): void => { const q = Math.hypot(1, out); g.pos.push(s * xx, Math.max(low, cy + ny * rr), z + nz * rr); g.nor.push((s * out) / q, -ny / q, -nz / q); };
      put(fold, r + 0.003, edge - 0.001, 1.6); put(fold, r - 0.004, edge - 0.005, 0.5); put(fold, r - 0.006, edge - 0.02, 0);
      put(liner, r - 0.005, edge - 0.019, 0); put(liner, r + 0.002, w - depth - 0.02, 0);
    }
    for (const [g, n] of [[fold, 3], [liner, 2]] as const) {
      for (let i = 0; i < seg; i++) for (let k = 0; k + 1 < n; k++) { const p = i * n + k, q = p + n; if (s < 0) g.idx.push(p, q, p + 1, p + 1, q, q + 1); else g.idx.push(p, p + 1, q, p + 1, q + 1, q); }
      const m = new THREE.BufferGeometry(); m.setAttribute('position', new THREE.Float32BufferAttribute(g.pos, 3)); m.setAttribute('normal', new THREE.Float32BufferAttribute(g.nor, 3)); m.setIndex(g.idx);
      a.add(m, g === fold ? PART.paint : PART.well, g === fold ? 0.3 : 0.35);
    }
    const end = new THREE.CircleGeometry(r * 1.03, 12).rotateY(s * Math.PI / 2).translate(s * (w - depth - 0.02), cy, z), p = end.getAttribute('position');
    for (let i = 0; i < p.count; i++) if (p.getY(i) < low) p.setY(i, low);
    a.add(end, PART.well, 0.18);
  }
}

/** Кресла, панель, руль, перегородки. */
export function cabin(c: CarShape, a: Assembly): void {
  const w = Math.max(...c.plan.map((p) => p[1])), belt = c.windshield[0][1], wz = c.windshield[0][0], floor = c.sill + 0.06, rows = SEATS[c.id]!, classic = c.id === 'classic', dx = w * 0.42;
  const dim: Shade = (_x, y) => 0.12 + 0.88 * Math.min(1, Math.max(0, (y - floor) / (belt + 0.12 - floor))) ** 1.4;
  const seat = (x: number, z: number, width: number, head: boolean, bench: boolean) => {
    const back = new THREE.Matrix4().makeRotationX(-0.2);
    a.add(rbox(width, 0.15, 0.5, 0.06, bench ? 2 : 3).translate(x, belt - 0.52, z + 0.27), PART.seat, dim);
    a.add(rbox(width, 0.62, 0.13, 0.055, bench ? 2 : 3).applyMatrix4(back).translate(x, belt - 0.19, z), PART.seat, dim);
    if (!bench && !classic) for (const s of [1, -1]) a.add(rbox(0.07, 0.42, 0.12, 0.03).applyMatrix4(back).translate(x + s * (width / 2 - 0.03), belt - 0.2, z + 0.05), PART.seat, dim);
    if (head) { a.add(rbox(bench ? 0.24 : 0.27, classic ? 0.13 : 0.18, 0.085, 0.04).applyMatrix4(back).translate(x, belt + (classic ? 0.17 : 0.2), z - 0.075), PART.seat, dim); if (!classic) for (const s of [1, -1]) a.add(rod(V(x + s * 0.06, belt + 0.09, z - 0.06), V(x + s * 0.06, belt + 0.16, z - 0.07), 0.006, 5), PART.chrome, 0.6); }
  };
  rows.forEach((z, i) => {
    if (i === 0) { for (const s of [1, -1]) seat(s * dx, z, 0.5, true, false); return; }
    seat(0, z, w * 1.42, false, true);
    if (!classic) for (const s of [1, -1]) a.add(rbox(0.25, 0.17, 0.085, 0.04).translate(s * dx * 0.95, belt + 0.12, z - 0.07), PART.seat, dim);
  });
  // Панель приборов с козырьком, руль, рычаг.
  const dz = wz - 0.27;
  a.add(rbox(w * 1.72, 0.2, 0.42, 0.06).translate(0, belt - 0.1, dz), PART.trim, dim);
  a.add(rbox(w * 1.6, 0.26, 0.24, 0.05).translate(0, belt - 0.3, dz + 0.04), PART.trim, dim);
  a.add(rbox(0.36, 0.09, 0.17, 0.035).translate(dx, belt + 0.02, dz - 0.1), PART.trim, dim);
  a.add(rbox(0.2, 0.2, 0.55, 0.03).translate(0, belt - 0.46, dz - 0.4), PART.trim, dim);
  a.add(rod(V(0, belt - 0.38, dz - 0.36), V(0, belt - 0.2, dz - 0.4), 0.011, 6), PART.black, 0.6).add(new THREE.SphereGeometry(0.026, 8, 6).translate(0, belt - 0.19, dz - 0.4), PART.black, 0.7);
  const turn = new THREE.Matrix4().makeRotationX(-0.42).setPosition(dx, belt - 0.01, dz - 0.33);
  a.add(new THREE.TorusGeometry(classic ? 0.19 : 0.178, 0.0135, 6, 22).applyMatrix4(turn), PART.black, 0.85);
  for (const r of classic ? [0.15, Math.PI - 0.15] : [0, Math.PI, -Math.PI / 2]) a.add(rbox(0.17, 0.028, 0.014, 0.006, 1).translate(0.09, 0, 0).applyMatrix4(new THREE.Matrix4().makeRotationZ(r)).applyMatrix4(turn), classic ? PART.chrome : PART.trim, 0.8);
  a.add(new THREE.SphereGeometry(0.055, 10, 6).scale(1, 1, 0.45).applyMatrix4(turn), PART.trim, 0.8);
  // Перегородка моторного отсека, полка у заднего стекла, пол.
  a.add(new THREE.PlaneGeometry(w * 1.7, belt - floor).translate(0, (belt + floor) / 2 - 0.05, wz - 0.12).rotateY(0), PART.trim, 0.1);
  a.add(new THREE.PlaneGeometry(w * 1.8, wz - rows[rows.length - 1]!).rotateX(-Math.PI / 2).translate(0, floor, (wz + rows[rows.length - 1]!) / 2), PART.trim, 0.1);
  const rear = c.rear[0], lastRow = rows[rows.length - 1]!;
  if (rear[0] < lastRow - 0.25) {
    a.add(rbox(Math.min(w * 1.6, glassOf(c).widthAt(rear[1]) * 2 - 0.12), 0.03, lastRow - rear[0] + 0.02, 0.01, 1).translate(0, rear[1] - 0.035, (lastRow - 0.08 + rear[0]) / 2), PART.trim, 0.9);
    // Коробка с салфетками: примета старого седана.
    if (classic) a.add(rbox(0.23, 0.055, 0.115, 0.008, 1).translate(-0.24, rear[1] + 0.008, rear[0] + 0.24), PART.skin, 0.6).add(new THREE.SphereGeometry(0.05, 8, 6).scale(1, 0.6, 0.55).translate(-0.24, rear[1] + 0.05, rear[0] + 0.24), PART.tissue, 1);
  }
  // Зеркало в салоне.
  a.add(rbox(0.21, 0.055, 0.022, 0.01, 1).translate(0, c.windshield[1][1] - 0.09, c.windshield[1][0] + 0.09), PART.black, 0.7);
}

/** Водитель: плечи, голова, руки на руле. Виден сквозь стёкла. */
export function driver(c: CarShape, a: Assembly): void {
  const w = Math.max(...c.plan.map((p) => p[1])), belt = c.windshield[0][1], x = w * 0.42, z = SEATS[c.id]![0]! + 0.13, dz = c.windshield[0][0] - 0.6, y = belt + 0.04, roof = Math.max(...c.side.map((p) => p[1]));
  const head = Math.min(y + 0.27, roof - 0.2);
  const dim: Shade = (_x, v) => 0.35 + 0.65 * Math.min(1, Math.max(0, (v - belt + 0.4) / 0.5));
  a.add(rbox(0.36, 0.52, 0.22, 0.1, 3).translate(x, y - 0.24, z), PART.cloth, dim);
  a.add(limb(V(x - 0.17, y - 0.02, z), V(x + 0.17, y - 0.02, z), 0.075), PART.cloth, dim);
  a.add(new THREE.CylinderGeometry(0.052, 0.062, 0.14, 10).translate(x, head - 0.13, z + 0.01), PART.skin, 0.75);
  a.add(new THREE.SphereGeometry(0.1, 14, 10).scale(0.84, 1.16, 1).translate(x, head, z + 0.03), PART.skin, 1);
  a.add(new THREE.SphereGeometry(0.107, 14, 7, 0, Math.PI * 2, 0, Math.PI * 0.6).rotateX(-0.42).scale(0.86, 1.14, 1).translate(x, head + 0.008, z + 0.018), PART.hair, 1);
  a.add(new THREE.SphereGeometry(0.018, 6, 5).scale(0.8, 1.1, 1.3).translate(x, head - 0.012, z + 0.132), PART.skin, 1);
  for (const s of [1, -1]) {
    a.add(new THREE.SphereGeometry(0.022, 6, 5).scale(0.5, 1.3, 0.9).translate(x + s * 0.087, head - 0.005, z + 0.02), PART.skin, 0.9);
    const elbow = V(x + s * 0.27, y - 0.27, z + 0.17), hand = V(x + s * 0.165, belt + 0.02, dz + 0.02);
    a.add(limb(V(x + s * 0.19, y - 0.04, z + 0.01), elbow, 0.052), PART.cloth, dim).add(limb(elbow, hand, 0.04), PART.cloth, dim).add(new THREE.SphereGeometry(0.045, 8, 6).scale(0.8, 1, 1.1).translate(hand.x, hand.y, hand.z + 0.02), PART.skin, 0.9);
  }
}

/** Зеркала, ручки и номера у машин потока. */
export function trims(c: CarShape, a: Assembly, fine: boolean): void {
  const [mx, my, mz] = c.mirror, zs = c.side.map((p) => p[0]), wide = (y: number) => { const f = c.front; for (let i = 1; i < f.length; i++) if (f[i]![1] >= y) { const [ax, ay] = f[i - 1]!, [bx, by] = f[i]!; return ax + ((bx - ax) * (y - ay)) / (by - ay || 1); } return 0.8; };
  for (const s of [1, -1]) {
    const g = new THREE.SphereGeometry(1, fine ? 14 : 7, fine ? 9 : 5), p = g.getAttribute('position');
    // Корпус зеркала: капля, срезанная сзади.
    for (let i = 0; i < p.count; i++) { const x = p.getX(i), y = p.getY(i), z = p.getZ(i); p.setXYZ(i, Math.sign(x) * Math.abs(x) ** 0.7 * 0.115, Math.sign(y) * Math.abs(y) ** 0.75 * 0.078, z > 0 ? z * 0.085 : Math.max(z * 0.085, -0.03)); }
    g.computeVertexNormals();
    a.add(g.translate(s * (mx + 0.045), my, mz), c.id === 'classic' ? PART.chrome : PART.paint, 1);
    a.add(new THREE.PlaneGeometry(0.19, 0.118).rotateY(Math.PI).translate(s * (mx + 0.045), my, mz - 0.0315), PART.mirror, 1);
    if (fine) a.add(rbox(0.1, 0.03, 0.05, 0.012, 1).translate(s * (mx - 0.06), my - 0.05, mz + 0.02), PART.black, 0.8);
    for (const [z, y] of c.handles) {
      if (!fine || c.electric) continue;
      const x = wide(y) + 0.012;
      a.add(rbox(0.026, 0.03, 0.17, 0.011, 2).translate(s * x, y, z), c.id === 'classic' ? PART.chrome : PART.paint, 1);
    }
  }
  const front = c.id === 'classic' ? 2.075 : Math.max(...zs) + 0.004, back = c.id === 'classic' ? -2.03 : Math.min(...zs) + 0.01;
  // У каждого номера своя полоса на общей картинке: её выбирает игра.
  a.add(new THREE.PlaneGeometry(0.52, 0.112).translate(0, c.plateY[0], front + 0.02), PART.plate, 1, true).add(rbox(0.54, 0.13, 0.016, 0.006, 1).translate(0, c.plateY[0], front + 0.008), PART.black, 0.9);
  a.add(new THREE.PlaneGeometry(0.52, 0.112).rotateY(Math.PI).translate(0, c.plateY[1], back - 0.02), PART.plate, 1, true).add(rbox(0.54, 0.13, 0.016, 0.006, 1).translate(0, c.plateY[1], back - 0.008), PART.black, 0.9);
  if (!fine) return;
  // Дворники.
  const [w0, w1] = c.windshield, k = Math.atan2(w1[1] - w0[1], w0[0] - w1[0]), up = V(0, Math.cos(k), Math.sin(k)), along = V(0, Math.sin(k), -Math.cos(k));
  for (const x of [0.5, -0.12]) {
    const o = V(x, w0[1] + 0.012, w0[0] + 0.012).addScaledVector(up, 0.012), tip = o.clone().add(V(-0.44, 0, 0)).addScaledVector(along, 0.11).addScaledVector(up, 0.012);
    a.add(rod(o, tip, 0.006, 5, 0.004), PART.black, 0.8).add(rod(tip.clone().add(V(-0.13, 0, 0)).addScaledVector(along, 0.02), tip.clone().add(V(0.22, 0, 0)).addScaledVector(along, -0.035), 0.006, 5), PART.black, 0.8);
  }
  if (!c.electric) a.add(rod(V(-0.52, c.sill + (c.id === 'classic' ? -0.03 : 0.03), Math.min(...zs) + 0.3), V(-0.52, c.sill + (c.id === 'classic' ? -0.03 : 0.03), Math.min(...zs) + (c.id === 'classic' ? -0.005 : 0.05)), 0.028, 12), PART.chrome, 0.6);
}

/** Хром старого седана: бамперы, решётка, круглые фары, указатели поворота. */
export function classicTrim(c: CarShape, a: Assembly): void {
  const arc = (sign: number, z: number, depth: number): [number, number][] => { const o: [number, number][] = []; for (let i = -14; i <= 14; i++) { const t = i / 14, x = t * 0.83, k = Math.max(0, Math.abs(t) - 0.72) / 0.28; o.push([x, z - sign * (0.03 * t * t + depth * k * k * (1.7 - 0.7 * k))]); } return o; };
  const blade: [number, number][] = [[-0.058, 0], [-0.062, 0.018], [-0.05, 0.036], [-0.018, 0.042], [0.018, 0.042], [0.05, 0.036], [0.062, 0.018], [0.058, 0]];
  for (const [sign, z] of [[1, 2.03], [-1, -2.06]] as const) {
    a.add(sweep(arc(sign, z, 0.2), blade, 0.46, sign), PART.chrome, (_x, y) => 0.75 + (y - 0.4) * 2);
    a.add(sweep(arc(sign, z, 0.2), [[-0.013, 0.038], [-0.012, 0.05], [0.012, 0.05], [0.013, 0.038]], 0.46, sign), PART.black, 0.9);
    for (const x of [-0.36, 0.36]) a.add(rbox(0.055, 0.17, 0.06, 0.02, 2).translate(x, 0.47, z + sign * 0.04), PART.black, 0.9);
    for (const x of [-0.5, 0.5]) a.add(rbox(0.05, 0.05, 0.12, 0.01, 1).translate(x, 0.45, z - sign * 0.06), PART.black, 0.5);
  }
  // Решётка: рамка, полосы и четыре фары в чашах.
  for (let i = 0; i < 9; i++) a.add(rbox(0.5, 0.0065, 0.012, 0.003, 1).translate(0, 0.598 + i * 0.0195, 1.995), PART.chrome, 0.8);
  for (const y of [0.578, 0.772]) a.add(rbox(1.46, 0.012, 0.022, 0.005, 1).translate(0, y, 1.99), PART.chrome, 0.9);
  for (const s of [1, -1]) {
    a.add(rbox(0.012, 0.2, 0.022, 0.005, 1).translate(s * 0.728, 0.675, 1.99), PART.chrome, 0.9);
    for (const x of [0.62, 0.435]) {
      a.add(new THREE.TorusGeometry(0.081, 0.0095, 8, 32).translate(s * x, 0.675, 2.0), PART.chrome, 1);
      const bowl = new THREE.SphereGeometry(0.078, 24, 8, 0, Math.PI * 2, 0, Math.PI * 0.12).rotateX(Math.PI / 2), p = bowl.getAttribute('position'), n = bowl.getAttribute('normal');
      // Выпуклое стекло фары: места точек сохраняются, по ним рисуются рёбра и отражатель.
      const t = bowl.getAttribute('uv');
      for (let i = 0; i < p.count; i++) { const k = 1 / Math.sin(Math.PI * 0.12), px = p.getX(i) * k, py = p.getY(i) * k, r = Math.hypot(px, py) / 0.078; t.setXY(i, 0.5 + px / 0.156, 0.5 + py / 0.156); p.setXYZ(i, px, py, 0.026 * (1 - r * r)); n.setXYZ(i, px * 5.2, py * 5.2, 1); }
      n.needsUpdate = true;
      const v = V(0, 0, 0); for (let i = 0; i < n.count; i++) { v.fromBufferAttribute(n, i).normalize(); n.setXYZ(i, v.x, v.y, v.z); }
      a.add(bowl.translate(s * x, 0.675, 1.998), PART.lens, 1, true);
    }
    a.add(rbox(0.15, 0.05, 0.03, 0.01, 2).translate(s * 0.62, 0.352, 1.975), PART.amber, 1);
    // Молдинг вдоль борта, брызговики.
    a.add(rbox(0.012, 0.017, 1.72, 0.005, 1).translate(s * 0.805, 0.617, -0.04), PART.chrome, 1);
    for (const z of c.axles) a.add(rbox(0.2, 0.2, 0.012, 0.004, 1).translate(s * 0.68, 0.24, z - c.arch - 0.02), PART.black, 0.5);
  }
  // Антенна на крыле.
  a.add(rod(V(-0.68, 0.88, 1.0), V(-0.7, 1.62, 0.86), 0.0035, 5, 0.002), PART.chrome, 1);
}
