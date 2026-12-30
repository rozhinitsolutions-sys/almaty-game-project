import * as THREE from 'three/webgpu';
import { attribute, cameraViewMatrix, exp, float, length, positionGeometry, smoothstep, varying, vec3, cameraPosition, normalize } from 'three/tsl';
import type { V4 } from './light';

/** Ореолы вокруг фар, фонарей и светофоров: одна россыпь квадратов, повёрнутых к камере. */
export class Glows {
  readonly mesh: THREE.Mesh<THREE.InstancedBufferGeometry>;
  private readonly at: THREE.InstancedBufferAttribute;
  private readonly tint: THREE.InstancedBufferAttribute;
  private n = 0;
  private readonly max: number;

  constructor(max = 900) {
    this.max = max;
    const g = new THREE.InstancedBufferGeometry(), quad = new THREE.PlaneGeometry(2, 2);
    g.setAttribute('position', quad.getAttribute('position')); g.setIndex(quad.getIndex());
    this.at = new THREE.InstancedBufferAttribute(new Float32Array(max * 4), 4); this.tint = new THREE.InstancedBufferAttribute(new Float32Array(max * 4), 4);
    this.at.setUsage(THREE.DynamicDrawUsage); this.tint.setUsage(THREE.DynamicDrawUsage);
    g.setAttribute('iAt', this.at); g.setAttribute('iTint', this.tint);
    const mat = new THREE.MeshBasicNodeMaterial({ transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, fog: false });
    const at = attribute<'vec4'>('iAt', 'vec4'), tint = varying(attribute<'vec4'>('iTint', 'vec4')), p = positionGeometry, v = cameraViewMatrix as unknown as { element(i: number): V4 };
    // К глазу, а не вдоль оси камеры: иначе у края кадра свет съезжает с фары вбок. Строки матрицы вида — это оси камеры в мире.
    const right = vec3(v.element(0).x, v.element(1).x, v.element(2).x), up = vec3(v.element(0).y, v.element(1).y, v.element(2).y);
    mat.positionNode = at.xyz.add(right.mul(p.x.mul(at.w))).add(up.mul(p.y.mul(at.w))).add(normalize(cameraPosition.sub(at.xyz)).mul(0.25));
    const d = length(varying(p.xy)), core = exp(d.mul(d).mul(-26)), halo = exp(d.mul(-4.2)).mul(0.3);
    const a = core.add(halo).mul(smoothstep(1, 0.55, d)).mul(tint.a);
    mat.colorNode = tint.rgb.add(core.mul(0.5));
    mat.opacityNode = a.min(float(1));
    this.mesh = new THREE.Mesh(g, mat);
    this.mesh.frustumCulled = false; this.mesh.renderOrder = 6; this.mesh.visible = false;
  }
  begin(): void { this.n = 0; }
  add(x: number, y: number, z: number, size: number, r: number, g: number, b: number, power: number): void {
    if (this.n >= this.max || power < 0.02) return;
    this.at.setXYZW(this.n, x, y, z, size); this.tint.setXYZW(this.n++, r, g, b, power);
  }
  end(): void {
    this.mesh.geometry.instanceCount = this.n; this.mesh.visible = this.n > 0;
    if (!this.n) return;
    for (const a of [this.at, this.tint]) { a.clearUpdateRanges(); a.addUpdateRange(0, this.n * 4); a.needsUpdate = true; }
  }
}
