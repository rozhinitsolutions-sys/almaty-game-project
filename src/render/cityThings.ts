import * as THREE from 'three/webgpu';
import { snowed, snowOn } from './seasons';
import { attribute, float, mix, normalWorld, positionLocal, smoothstep, step, texture, varying, vec2, vec3 } from 'three/tsl';
import { CONFIG } from '../config';
import type { City } from '../world/city';
import { FENCE, INST, TILE } from '../world/format';
import { FENCE_OUT, THING_STRIDE } from '../world/tile';
import { box, merge, tint } from './geometry';
import { bounce, lampLight, openSky, type V3 } from './light';

const pole = (r0: number, r1: number, h: number, x: number, y: number, z: number, hex: number, seg = 10) => tint(new THREE.CylinderGeometry(r1, r0, h, seg).translate(x, y + h / 2, z), hex);
const rod = (a: readonly [number, number, number], b: readonly [number, number, number], r: number, hex: number, seg = 6) => {
  const p = new THREE.Vector3(...a), q = new THREE.Vector3(...b), d = q.clone().sub(p), g = new THREE.CylinderGeometry(r, r, d.length(), seg);
  g.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), d.normalize()));
  return tint(g.translate((p.x + q.x) / 2, (p.y + q.y) / 2, (p.z + q.z) / 2), hex);
};
/** Тёмный металл, светлый металл, дерево: материал различает их по цвету. */
const STEEL = 0x4a5052, ZINC = 0x7f8587, WOOD = 0x6d4c30, WOOD2 = 0x7d5a39, GLASS = 0x56686c;

const lamp = () => merge([
  pole(0.13, 0.12, 0.9, 0, 0, 0, ZINC), pole(0.095, 0.055, 6.9, 0, 0.8, 0, ZINC), pole(0.2, 0.2, 0.05, 0, 0, 0, STEEL),
  rod([0, 7.4, 0], [0, 7.72, 0.62], 0.032, ZINC), rod([0, 7.72, 0.62], [0, 7.75, 1.25], 0.03, ZINC),
  // Плоский светильник с рассеивателем снизу.
  tint(new THREE.CylinderGeometry(0.15, 0.1, 0.72, 10).scale(1, 1, 0.42).rotateX(Math.PI / 2).translate(0, 7.74, 1.55), 0x5c6264),
  box(0.2, 0.025, 0.5, 0, 7.665, 1.57, 0xd9dcd6),
]);
const bench = () => {
  const parts: THREE.BufferGeometry[] = [];
  for (let i = 0; i < 5; i++) parts.push(box(1.7, 0.035, 0.075, 0, 0.45, -0.17 + i * 0.09, i % 2 ? WOOD : WOOD2));
  for (let i = 0; i < 3; i++) parts.push(box(1.7, 0.08, 0.03, 0, 0.6 + i * 0.12, -0.25 - i * 0.03, i % 2 ? WOOD : WOOD2));
  for (const s of [-0.68, 0.68]) parts.push(rod([s, 0, 0.17], [s, 0.43, 0.15], 0.022, STEEL), rod([s, 0, -0.2], [s, 0.9, -0.33], 0.022, STEEL), box(0.045, 0.03, 0.44, s, 0.425, 0, STEEL), rod([s, 0.43, 0.17], [s, 0.62, 0.17], 0.018, STEEL), box(0.05, 0.025, 0.4, s, 0.63, -0.02, STEEL));
  return merge(parts);
};
const bin = () => {
  const parts = [tint(new THREE.CylinderGeometry(0.2, 0.17, 0.56, 14, 1, true).translate(0, 0.46, 0), 0x3f4a44), pole(0.03, 0.03, 0.2, 0, 0, 0, STEEL), pole(0.14, 0.14, 0.03, 0, 0, 0, STEEL), tint(new THREE.TorusGeometry(0.2, 0.014, 6, 18).rotateX(Math.PI / 2).translate(0, 0.74, 0), STEEL), pole(0.18, 0.18, 0.02, 0, 0.5, 0, 0x111212)];
  return merge(parts);
};
const bollard = () => merge([pole(0.085, 0.075, 0.78, 0, 0, 0, 0x33383a, 12), tint(new THREE.SphereGeometry(0.095, 12, 8).scale(1, 0.75, 1).translate(0, 0.81, 0), 0x33383a), pole(0.088, 0.086, 0.07, 0, 0.6, 0, 0xc9c6bb, 12), pole(0.12, 0.11, 0.06, 0, 0, 0, 0x33383a, 12)]);
const busstop = () => {
  const parts = [box(3.7, 0.07, 1.65, 0, 2.5, 0.05, 0x3d4648), box(3.78, 0.13, 0.05, 0, 2.5, 0.88, 0x31536a), box(3.5, 0.03, 0.05, 0, 2.28, -0.66, STEEL), box(3.5, 0.03, 0.05, 0, 0.3, -0.66, STEEL)];
  for (const x of [-1.72, 0, 1.72]) parts.push(box(0.07, 2.47, 0.07, x, 1.235, -0.66, STEEL));
  for (const x of [-1.72, 1.72]) parts.push(box(0.07, 2.47, 0.07, x, 1.235, 0.62, STEEL));
  for (const x of [-0.86, 0.86]) parts.push(box(1.6, 1.9, 0.014, x, 1.3, -0.66, GLASS));
  parts.push(box(0.014, 1.9, 1.1, -1.72, 1.3, -0.02, GLASS));
  for (let i = 0; i < 4; i++) parts.push(box(2.6, 0.035, 0.09, 0.2, 0.47, -0.52 + i * 0.1, i % 2 ? WOOD : WOOD2));
  for (const x of [-0.8, 1.2]) parts.push(box(0.05, 0.45, 0.32, x, 0.225, -0.37, STEEL));
  // Стенд с расписанием.
  parts.push(box(0.06, 1.75, 1.05, 1.72, 1.32, -0.02, 0x2c3134), box(0.03, 1.6, 0.92, 1.695, 1.32, -0.02, 0xc4c8c2));
  return merge(parts);
};

const grid = () => {
  // Кованая решётка: столб в начале секции, пики и два пояса.
  const c = 0x272d2a, parts = [box(0.028, 0.035, 1, 0, 0.86, 0, c), box(0.028, 0.035, 1, 0, 0.12, 0, c), box(0.06, 1.02, 0.06, 0, 0.51, -0.47, c)];
  for (let i = 0; i < 8; i++) parts.push(box(0.014, 0.96, 0.009, 0, 0.5, i / 8 - 0.375, c));
  return merge(parts);
};
const wall = () => merge([box(0.24, 0.92, 1, 0, 0.46, 0, 0xa09684), box(0.33, 0.06, 1, 0, 0.95, 0, 0x7d776b), box(0.27, 0.16, 1, 0, 0.08, 0, 0x77726a)]);
/** Строительный забор: профлист, по которому видно, что дальше хода нет. */
const hoarding = () => {
  const parts: THREE.BufferGeometry[] = [box(0.06, 1.03, 0.05, -0.05, 0.515, 0.47, 0x5d6467), box(0.05, 0.04, 1, -0.05, 0.2, 0, 0x5d6467), box(0.05, 0.04, 1, -0.05, 0.8, 0, 0x5d6467)];
  for (let i = 0; i < 6; i++) parts.push(box(i % 2 ? 0.022 : 0.05, 0.99, 1 / 6, i % 2 ? -0.012 : 0, 0.5, (i + 0.5) / 6 - 0.5, 0x4c6b80));
  return merge(parts);
};
const rail = () => merge([box(0.05, 0.05, 1, 0, 0.97, 0, ZINC), box(0.035, 0.035, 1, 0, 0.55, 0, ZINC), box(0.035, 0.035, 1, 0, 0.2, 0, ZINC), box(0.06, 1, 0.045, 0, 0.5, -0.47, ZINC)]);

/** Краска, металл и дерево уличных предметов: потёртости, пыль снизу, свет фонарей. */
export function propMaterial(noise: THREE.Texture, side: THREE.Side = THREE.FrontSide): THREE.MeshStandardNodeMaterial {
  const mat = new THREE.MeshStandardNodeMaterial({ metalness: 0, side });
  const c0 = varying(attribute<'vec3'>('color', 'vec3')), p = varying(positionLocal), n = texture(noise, vec2(p.x.add(p.z), p.y).div(1.7)), fine = texture(noise, vec2(p.x.mul(1.7).add(p.z), p.y.mul(0.9)).div(0.45)).r;
  const grey = smoothstep(0.03, 0.012, c0.r.sub(c0.b).abs());
  const dust = smoothstep(1.1, 0, p.y).mul(n.r.mul(0.7).add(0.1)).add(smoothstep(0.55, 1, normalWorld.y).mul(0.3)).clamp(0, 0.6);
  const c: V3 = snowed(mix(c0.mul(n.r.mul(0.35).add(0.8)).mul(fine.mul(0.24).add(0.88)), vec3(0.2, 0.175, 0.14), dust), snowOn(noise, normalWorld.y as never, 0.92));
  mat.colorNode = c;
  mat.roughnessNode = mix(float(0.78), float(0.46), grey).add(dust.mul(0.4)).add(fine.sub(0.5).mul(0.2)).clamp(0.2, 1);
  mat.metalnessNode = grey.mul(0.55).mul(step(c0.r, 0.5)).mul(dust.oneMinus());
  const open = openSky(1.2);
  mat.aoNode = open;
  mat.emissiveNode = bounce(c, open).add(lampLight(c, float(0.75)));
  return mat;
}
export function instances(g: THREE.BufferGeometry, m: THREE.Material, max: number, cast = true): THREE.InstancedMesh {
  const mesh = new THREE.InstancedMesh(g, m, max);
  mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  mesh.castShadow = cast; mesh.receiveShadow = true; mesh.frustumCulled = false; mesh.count = 0; mesh.visible = false;
  return mesh;
}

interface Pool { mesh: THREE.InstancedMesh; n: number; range: number }

/** Фонари, лавки, остановки, заборы: общие пулы. Состав пересчитывается, когда игрок проехал несколько метров. */
export class CityThings {
  readonly group = new THREE.Group();
  private readonly items: Pool[] = [];
  private readonly fences: Pool[] = [];
  private readonly all: Pool[] = [];
  private readonly m = new THREE.Matrix4();

  constructor(noise: THREE.Texture) {
    const mat = propMaterial(noise);
    const pool = (g: THREE.BufferGeometry, max: number, range: number): Pool => {
      const mesh = instances(g, mat, max), p = { mesh, n: 0, range };
      this.group.add(mesh);
      this.all.push(p);
      return p;
    };
    this.items[INST.lamp] = pool(lamp(), 900, 420);
    this.items[INST.bench] = pool(bench(), 500, 110);
    this.items[INST.bin] = pool(bin(), 400, 90);
    this.items[INST.bollard] = pool(bollard(), 400, 110);
    this.items[INST.busstop] = pool(busstop(), 80, 320);
    this.fences[FENCE.grid] = pool(grid(), 1500, 130);
    this.fences[FENCE.wall] = pool(wall(), 1400, 240);
    this.fences[FENCE.hoarding] = pool(hoarding(), 1500, CONFIG.city.load);
    this.fences[FENCE.rail] = pool(rail(), 900, 170);
  }

  refresh(city: City, x: number, z: number): void {
    for (const p of this.all) p.n = 0;
    const e = this.m.elements;
    for (const { mesh: t } of city.tiles.values()) {
      const ox = t.tx * TILE, oz = t.tz * TILE, a = t.things;
      for (let i = 0; i < a.length; i += THING_STRIDE) {
        const px = a[i + 1]! + ox, pz = a[i + 3]! + oz, p = this.items[a[i]!];
        if (!p || Math.hypot(px - x, pz - z) > p.range || p.n >= p.mesh.instanceMatrix.count) continue;
        const yaw = a[i + 4]!, c = Math.cos(yaw), n = Math.sin(yaw);
        e[0] = c; e[1] = 0; e[2] = -n; e[4] = 0; e[5] = 1; e[6] = 0; e[8] = n; e[9] = 0; e[10] = c;
        e[12] = px; e[13] = a[i + 2]!; e[14] = pz;
        p.mesh.setMatrixAt(p.n++, this.m);
      }
      const f = t.fences;
      for (let i = 0; i < f.length; i += FENCE_OUT) {
        const p = this.fences[f[i + 7]!]!, x0 = f[i]! + ox, y0 = f[i + 1]!, z0 = f[i + 2]! + oz;
        const dx = f[i + 3]! + ox - x0, dy = f[i + 4]! - y0, dz = f[i + 5]! + oz - z0;
        if (Math.hypot(x0 - x, z0 - z) > p.range || p.n >= p.mesh.instanceMatrix.count) continue;
        const l = Math.hypot(dx, dz) || 1;
        // Секция наклоняется вдоль улицы, столбы остаются вертикальными.
        e[0] = dz / l; e[1] = 0; e[2] = -dx / l; e[4] = 0; e[5] = f[i + 6]!; e[6] = 0; e[8] = dx; e[9] = dy; e[10] = dz;
        e[12] = x0 + dx / 2; e[13] = y0 + dy / 2 - 0.05; e[14] = z0 + dz / 2;
        p.mesh.setMatrixAt(p.n++, this.m);
      }
    }
    for (const p of this.all) {
      p.mesh.count = p.n;
      p.mesh.visible = p.n > 0;
      if (!p.n) continue;
      const b = p.mesh.instanceMatrix;
      b.clearUpdateRanges(); b.addUpdateRange(0, p.n * 16); b.needsUpdate = true;
    }
  }
}
