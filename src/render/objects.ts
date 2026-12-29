import * as THREE from 'three/webgpu';
import { attribute, float, mix, positionWorld, smoothstep, step, texture, vec2, vec3 } from 'three/tsl';
import { PROP_SIZE, TREE_TRUNK, rampPoints } from '../sim/physics';
import type { Simulation } from '../sim/simulation';
import { makeRandom } from '../world/math';
import type { StaticBox, TestgroundModel } from '../world/types';
import { box, merge, tint } from './geometry';
import { createNoiseMap } from './ground';

const Y = new THREE.Vector3(0, 1, 0);

export function leafBlob(rx: number, ry: number, y: number, x: number, z: number, hex: number, seed: number, detail = 2): THREE.BufferGeometry {
  const g = new THREE.IcosahedronGeometry(1, detail);
  const p = g.getAttribute('position');
  const cache = new Map<string, number>();
  const rnd = makeRandom(seed);
  for (let i = 0; i < p.count; i++) {
    // Одинаковые вершины сдвигаются одинаково, иначе крона порвётся.
    const key = `${p.getX(i).toFixed(3)},${p.getY(i).toFixed(3)},${p.getZ(i).toFixed(3)}`;
    let k = cache.get(key);
    if (k === undefined) cache.set(key, (k = 0.8 + rnd() * 0.36));
    p.setXYZ(i, p.getX(i) * rx * k, p.getY(i) * ry * k, p.getZ(i) * rx * k);
  }
  // Нормали от центра кроны: листва освещается мягко, без граней.
  const nr = g.getAttribute('normal');
  const v = new THREE.Vector3();
  for (let i = 0; i < p.count; i++) { v.set(p.getX(i) / (rx * rx), p.getY(i) / (ry * ry) + 0.12 / ry, p.getZ(i) / (rx * rx)).normalize(); nr.setXYZ(i, v.x, v.y, v.z); }
  const t = tint(g.translate(x, y, z), hex);
  // Низ кроны темнее: дешёвая замена затенению.
  const c = t.getAttribute('color');
  const q = t.getAttribute('position');
  for (let i = 0; i < c.count; i++) {
    const s = 0.55 + 0.5 * Math.min(1, Math.max(0, (q.getY(i) - y + ry) / (2 * ry)));
    c.setXYZ(i, c.getX(i) * s, c.getY(i) * s, c.getZ(i) * s);
  }
  return t;
}

/** Листва: шум дробит крону на пятна света и тени. Стволы и столбы остаются ровными. */
export function foliageMaterial(noise: THREE.Texture): THREE.MeshStandardNodeMaterial {
  const mat = new THREE.MeshStandardNodeMaterial({ vertexColors: true, roughness: 0.95 });
  const p = positionWorld;
  const leaf = texture(noise, vec2(p.x.add(p.y.mul(0.7)), p.z.sub(p.y.mul(0.8))).div(9)).r.mul(0.5)
    .add(texture(noise, vec2(p.x.sub(p.z), p.y.add(p.z.mul(0.4))).div(3.7)).r.mul(0.5));
  const c = attribute<'vec3'>('color', 'vec3');
  const green = step(c.r.add(0.002), c.g);
  mat.colorNode = vec3(mix(float(1), smoothstep(0.34, 0.68, leaf).mul(0.95).add(0.5), green));
  return mat;
}

export const trunk = (h: number, sides = 7) => tint(new THREE.CylinderGeometry(TREE_TRUNK.r * 0.6, TREE_TRUNK.r, h, sides, 1, sides < 7).translate(0, h / 2, 0), 0x6b5642);

export function instanced(geo: THREE.BufferGeometry, mat: THREE.Material, count: number): THREE.InstancedMesh {
  const m = new THREE.InstancedMesh(geo, mat, count);
  m.castShadow = m.receiveShadow = true;
  m.frustumCulled = false;
  return m;
}

/** Бетонные блоки одним мешем. */
export function createBarriers(list: readonly StaticBox[], material: THREE.Material = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.85 })): THREE.InstancedMesh {
  const profile = new THREE.Shape([[-0.24, -0.42], [0.24, -0.42], [0.24, -0.3], [0.1, -0.05], [0.07, 0.42], [-0.07, 0.42], [-0.1, -0.05], [-0.24, -0.3]].map(([x, y]) => new THREE.Vector2(x, y)));
  const concrete = tint(new THREE.ExtrudeGeometry(profile, { depth: 2.02, bevelEnabled: false }).translate(0, 0, -1.01), 0xffffff);
  const mesh = instanced(concrete, material, list.length);
  const m = new THREE.Matrix4(), p = new THREE.Vector3(), q = new THREE.Quaternion(), s = new THREE.Vector3(1, 1, 1), c = new THREE.Color();
  list.forEach((b, i) => {
    mesh.setMatrixAt(i, m.compose(p.set(b.x, b.y, b.z), q.setFromAxisAngle(Y, b.yaw), s));
    mesh.setColorAt(i, c.set(i % 4 === 0 ? 0xb5402f : 0xb9b6ae));
  });
  return mesh;
}

/** Все неподвижные предметы площадки. */
export function createStatics(model: TestgroundModel): THREE.Group {
  const group = new THREE.Group();
  const flat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.92 });
  const m = new THREE.Matrix4();
  const p = new THREE.Vector3();
  const q = new THREE.Quaternion();
  const s = new THREE.Vector3();
  const tintColor = new THREE.Color();
  const rnd = makeRandom(5);

  const kinds = {
    poplar: merge([trunk(3), leafBlob(1.15, 4.3, 6.1, 0, 0, 0x5b7a35, 1), leafBlob(0.75, 2.4, 9.4, 0.1, 0, 0x6a883c, 2)]),
    round: merge([trunk(2.6), leafBlob(2.1, 1.8, 4.3, 0, 0, 0x56732f, 3), leafBlob(1.5, 1.3, 5.6, 0.5, 0.4, 0x688539, 4), leafBlob(1.4, 1.2, 4.0, -1.2, 0.5, 0x4f6b2c, 5)]),
  };
  const leaves = foliageMaterial(createNoiseMap());
  for (const kind of ['poplar', 'round'] as const) {
    const list = model.trees.filter((t) => t.kind === kind);
    const mesh = instanced(kinds[kind], leaves, list.length);
    list.forEach((t, i) => {
      m.compose(p.set(t.x, t.y, t.z), q.setFromAxisAngle(Y, t.yaw), s.setScalar(t.scale));
      mesh.setMatrixAt(i, m);
      mesh.setColorAt(i, tintColor.setHSL(0.13 + rnd() * 0.09, 0.35, 0.72 + rnd() * 0.2));
    });
    group.add(mesh);
  }

  group.add(createBarriers(model.barriers));

  const rampParts: THREE.BufferGeometry[] = [];
  for (const r of model.ramps) {
    const v = rampPoints(r.width, r.length, r.height);
    const faces = [[2, 6, 7], [2, 7, 3], [4, 5, 7], [4, 7, 6], [0, 4, 6], [0, 6, 2], [1, 3, 7], [1, 7, 5]];
    const out: number[] = [];
    for (const f of faces) for (const i of f) out.push(v[i * 3]!, v[i * 3 + 1]!, v[i * 3 + 2]!);
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(out, 3));
    g.computeVertexNormals();
    const parts = [tint(g, 0x8d7350)];
    // Предупреждающие полосы на верхней кромке и стрелки по центру.
    const slope = Math.atan2(r.height, r.length);
    const stripe = (x: number, along: number, w: number, l: number, hex: number) => {
      const z = -r.length / 2 + along;
      parts.push(tint(new THREE.PlaneGeometry(w, l).rotateX(-Math.PI / 2 - slope).translate(x, (along / r.length) * r.height + 0.015, z), hex));
    };
    const n = 8;
    for (let i = 0; i < n; i++) stripe(-r.width / 2 + (i + 0.5) * (r.width / n), r.length - 0.3, r.width / n, 0.55, i % 2 ? 0x222222 : 0xe0b02c);
    for (const a of [0.3, 0.5, 0.7]) stripe(0, r.length * a, 0.35, 1.1, 0xe6e1d4);
    const all = merge(parts);
    all.applyMatrix4(m.compose(p.set(r.x, r.y, r.z), q.setFromAxisAngle(Y, r.yaw), s.setScalar(1)));
    rampParts.push(all);
  }
  const ramps = new THREE.Mesh(merge(rampParts), flat);
  ramps.castShadow = ramps.receiveShadow = true;
  group.add(ramps);
  return group;
}

/** Конусы и коробки: положение берётся из физики. */
export class PropsView {
  readonly group = new THREE.Group();
  private readonly meshes: { mesh: THREE.InstancedMesh; ids: number[] }[] = [];
  private readonly m = new THREE.Matrix4();
  private readonly p = new THREE.Vector3();
  private readonly q = new THREE.Quaternion();
  private readonly q2 = new THREE.Quaternion();
  private readonly s = new THREE.Vector3(1, 1, 1);
  private readonly shown: Float32Array;
  private readonly sim: Simulation;

  constructor(sim: Simulation) {
    this.sim = sim;
    this.shown = new Float32Array(sim.propCurr.length).fill(1e9);
    const { hy, r } = PROP_SIZE.cone;
    const orange = 0xe8551c;
    const cone = merge([
      tint(new THREE.CylinderGeometry(0.105, 0.17, 0.24, 16).translate(0, -0.18, 0), orange),
      tint(new THREE.CylinderGeometry(0.07, 0.105, 0.14, 16).translate(0, 0.01, 0), 0xf2f0ea),
      tint(new THREE.CylinderGeometry(0.025, 0.07, 0.25, 16).translate(0, 0.205, 0), orange),
      box(r * 2, 0.04, r * 2, 0, -hy + 0.02, 0, 0x2a2a2a),
    ]);
    const h = PROP_SIZE.crate.h * 2;
    const crate = merge([
      box(h * 0.985, h * 0.985, h * 0.985, 0, 0, 0, 0xb98d57),
      box(h, h, 0.1, 0, 0, 0, 0xd8c49a),
      box(0.2, 0.14, h + 0.006, 0.22, -0.2, 0, 0x7a5a34),
    ]);
    const mat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.7 });
    for (const kind of ['cone', 'crate'] as const) {
      const ids = sim.model.props.flatMap((x, i) => (x.kind === kind ? [i] : []));
      const mesh = instanced(kind === 'cone' ? cone : crate, mat, ids.length);
      mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      this.meshes.push({ mesh, ids });
      this.group.add(mesh);
    }
    this.update(1);
  }

  update(alpha: number): void {
    const { propPrev: a, propCurr: b } = this.sim;
    for (const { mesh, ids } of this.meshes) {
      let dirty = false;
      for (let k = 0; k < ids.length; k++) {
        const o = ids[k]! * 7;
        const x = a[o]! + (b[o]! - a[o]!) * alpha;
        const y = a[o + 1]! + (b[o + 1]! - a[o + 1]!) * alpha;
        const z = a[o + 2]! + (b[o + 2]! - a[o + 2]!) * alpha;
        const spin = b[o + 3]! + b[o + 4]! * 2 + b[o + 5]! * 3;
        // Спящие предметы не трогаем.
        if (Math.abs(this.shown[o]! - x) + Math.abs(this.shown[o + 1]! - y) + Math.abs(this.shown[o + 2]! - z) + Math.abs(this.shown[o + 3]! - spin) < 1e-5) continue;
        this.shown[o] = x; this.shown[o + 1] = y; this.shown[o + 2] = z; this.shown[o + 3] = spin;
        this.q.set(a[o + 3]!, a[o + 4]!, a[o + 5]!, a[o + 6]!).slerp(this.q2.set(b[o + 3]!, b[o + 4]!, b[o + 5]!, b[o + 6]!), alpha);
        mesh.setMatrixAt(k, this.m.compose(this.p.set(x, y, z), this.q, this.s));
        dirty = true;
      }
      if (dirty) mesh.instanceMatrix.needsUpdate = true;
    }
  }
}
