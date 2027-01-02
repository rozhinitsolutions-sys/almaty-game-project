import * as THREE from 'three/webgpu';
import { attribute, float, mix, varying, vec3 } from 'three/tsl';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { CONFIG } from '../config';
import type { Apples } from '../sim/apples';
import { gloss } from './gloss';
import type { Glows } from './glow';
import { U, type F, type V3 } from './light';

const L = CONFIG.apples.list, FLY = 0.8;
/** Апорт: широкий, чуть гранёный, с глубокой ямкой, черенком и листом. Ось вверх, середина в нуле. */
function shape(): THREE.BufferGeometry {
  const half: [number, number][] = [[0, -0.19], [0.05, -0.215], [0.1, -0.225], [0.17, -0.19], [0.235, -0.1], [0.265, 0.02], [0.25, 0.12], [0.2, 0.19], [0.13, 0.215], [0.07, 0.195], [0.03, 0.15], [0, 0.12]];
  const round = new THREE.SplineCurve(half.map(([x, y]) => new THREE.Vector2(x, y))).getPoints(34).map((p) => new THREE.Vector2(Math.max(0, p.x), p.y)), body = new THREE.LatheGeometry(round, 40), at = body.getAttribute('position');
  for (let i = 0; i < at.count; i++) { const x = at.getX(i), y = at.getY(i), z = at.getZ(i), k = 1 + Math.cos(Math.atan2(x, z) * 5) * 0.03 * Math.max(0, -y * 4 + 0.35); at.setXYZ(i, x * k, y, z * k); }
  body.computeVertexNormals();
  const stem = new THREE.TubeGeometry(new THREE.QuadraticBezierCurve3(new THREE.Vector3(0, 0.12, 0), new THREE.Vector3(0.005, 0.24, 0), new THREE.Vector3(0.05, 0.31, 0.01)), 8, 0.011, 6), leaf = new THREE.PlaneGeometry(0.1, 0.22, 4, 8), q = leaf.getAttribute('position');
  for (let i = 0; i < q.count; i++) { const v = q.getY(i) / 0.22 + 0.5, x = q.getX(i) * Math.sin(Math.PI * Math.min(1, v * 0.96 + 0.02)) ; q.setXYZ(i, 0.03 + v * 0.2, 0.24 + Math.sin(v * 2.4) * 0.07 - Math.abs(x) * 0.35, x * 1.3); }
  leaf.computeVertexNormals();
  const parts = [body, stem, leaf].map((g, kind) => { const f = g.toNonIndexed(), a = new Float32Array(f.getAttribute('position').count).fill(kind); f.deleteAttribute('uv'); f.setAttribute('kind', new THREE.BufferAttribute(a, 1)); g.dispose(); return f; });
  const all = mergeGeometries(parts)!; for (const g of parts) g.dispose();
  return all;
}

/** Ближайшее ненайденное золотое яблоко: крутится и блестит, взятое улетает вверх. Вызов рисования один. */
export class ApplesView {
  readonly mesh: THREE.Mesh;
  private readonly apples: Apples;
  private time = 0; private gone = 0; private was = -1; private version: number;
  private readonly from = new THREE.Vector3();
  constructor(apples: Apples, noise: THREE.Texture) {
    this.apples = apples; this.version = apples.version;
    const kind = varying(attribute('kind', 'float') as unknown as F), stem = kind.sub(1).abs().oneMinus().clamp(0, 1), leaf = kind.sub(1).clamp(0, 1), metal = kind.oneMinus().clamp(0, 1), gold = vec3(0.95, 0.56, 0.12);
    const colour = mix(mix(gold, vec3(0.09, 0.05, 0.02), stem), vec3(0.14, 0.3, 0.05), leaf);
    this.mesh = new THREE.Mesh(shape(), gloss(noise, { albedo: colour.mul(metal.mul(0.5).oneMinus()) as unknown as V3, f0: mix(vec3(0.04), gold, metal) as unknown as V3, rough: mix(float(0.6), float(0.2), metal) as unknown as F, coat: float(0), shade: float(1), emissive: gold.mul(metal).mul(0.07).mul(U.sky.y.add(0.25)) as unknown as V3 }, { side: THREE.DoubleSide }));
    this.mesh.castShadow = true; this.mesh.visible = false;
  }
  update(dt: number, eye: THREE.Vector3, glows: Glows): void {
    const { apples: a, mesh } = this;
    this.time += dt;
    if (this.version !== a.version) { this.version = a.version; if (a.taken >= 0 && a.taken === this.was) { this.gone = FLY; this.from.copy(mesh.position); } }
    if (this.gone > 0) {
      this.gone -= dt; const k = 1 - Math.max(0, this.gone) / FLY;
      mesh.position.set(this.from.x, this.from.y + k * k * 2.2, this.from.z); mesh.rotation.y += dt * (4 + k * 22); mesh.scale.setScalar(Math.max(0.01, 1 + Math.sin(Math.min(1, k * 2.5) * Math.PI) * 0.5 - k * k)); mesh.visible = this.gone > 0;
      this.shine(eye, glows, 1.6 * (1 - k) + 0.3, 0.9 * (1 - k)); return;
    }
    mesh.visible = (this.was = a.near) >= 0;
    if (!mesh.visible) return;
    const q = L[a.near]!;
    mesh.position.set(q.at[0], a.y + Math.sin(this.time * 1.7) * 0.06, q.at[1]); mesh.rotation.y = this.time * 1.1; mesh.scale.setScalar(1);
    this.shine(eye, glows, 1.5, 0.34 + 0.08 * Math.sin(this.time * 2.3));
  }
  /** Сияние стоит за яблоком: перед ним оно режется о бок и белит золото. */
  private shine(eye: THREE.Vector3, glows: Glows, size: number, power: number): void {
    const { x, y, z } = this.mesh.position, d = Math.hypot(x - eye.x, y - eye.y, z - eye.z) || 1, k = 0.55 / d;
    glows.add(x + (x - eye.x) * k, y + (y - eye.y) * k, z + (z - eye.z) * k, size, 1, 0.6, 0.16, power);
  }
}
