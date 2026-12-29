import * as THREE from 'three/webgpu';
import { attribute, float, mix, normalLocal, step, varying, vec3 } from 'three/tsl';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { gloss } from './gloss';
import type { V3 } from './light';

const DYES = [0x14161b, 0x14161b, 0x1a2234, 0x3a1418, 0x25352c, 0x4b4d52, 0x7a1f24, 0x1f4a6b, 0x8a7a55] as const;
/** Купол с восемью спицами: между спицами ткань провисает, край приподнят. */
function canopy(): THREE.BufferGeometry {
  const R = 0.52, rings = 4, around = 32, at: number[] = [], index: number[] = [];
  for (let r = 0; r <= rings; r++) for (let i = 0; i <= around; i++) {
    const a = (i / around) * Math.PI * 2, t = r / rings, sag = Math.abs(Math.sin(a * 4)), out = R * Math.sin(t * 1.25) / Math.sin(1.25) * (1 - sag * 0.07 * t);
    at.push(Math.cos(a) * out, 0.24 * (Math.cos(t * 1.25) - Math.cos(1.25)) / (1 - Math.cos(1.25)) - sag * 0.018 * t * (1 - t) * 4 + sag * t * t * 0.02, Math.sin(a) * out);
  }
  for (let r = 0; r < rings; r++) for (let i = 0; i < around; i++) { const a = r * (around + 1) + i, b = a + around + 1; index.push(a, a + 1, b, a + 1, b + 1, b); }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(at, 3)); g.setIndex(index); g.computeVertexNormals();
  return g;
}
const painted = (g: THREE.BufferGeometry, part: number): THREE.BufferGeometry => {
  const flat = g.index ? g.toNonIndexed() : g;
  flat.deleteAttribute('uv');
  flat.setAttribute('part', new THREE.Float32BufferAttribute(new Float32Array(flat.getAttribute('position').count).fill(part), 1));
  return flat;
};

/** Зонты прохожих: один вызов на всех. Начало координат в кулаке, купол над головой. */
export class Umbrellas {
  readonly mesh: THREE.InstancedMesh;
  private readonly open: Float32Array;
  private readonly dye: THREE.InstancedBufferAttribute;
  private readonly colour = new THREE.Color();
  private count = 0;

  constructor(capacity: number, noise: THREE.Texture) {
    this.open = new Float32Array(capacity);
    const g = mergeGeometries([painted(canopy().translate(0, 0.62, 0), 0), painted(new THREE.CylinderGeometry(0.006, 0.006, 0.95, 5).translate(0, 0.39, 0), 1), painted(new THREE.CylinderGeometry(0.014, 0.014, 0.12, 6).translate(0, -0.03, 0), 1)])!;
    this.dye = new THREE.InstancedBufferAttribute(new Float32Array(capacity * 3), 3); this.dye.setUsage(THREE.DynamicDrawUsage);
    g.setAttribute('dye', this.dye);
    const part = varying(attribute<'float'>('part', 'float')), cloth = varying(attribute<'vec3'>('dye', 'vec3')) as unknown as V3;
    const albedo = mix(cloth, vec3(0.05), step(0.5, part)) as unknown as V3;
    this.mesh = new THREE.InstancedMesh(g, gloss(noise, { albedo, f0: vec3(0.04) as unknown as V3, rough: float(0.5), coat: float(0), shade: normalLocal.y.mul(0.2).add(0.8) }, { side: THREE.DoubleSide }), capacity);
    this.mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.mesh.name = 'зонты'; this.mesh.frustumCulled = false; this.mesh.castShadow = false; this.mesh.count = 0;
  }
  begin(): void { this.count = 0; }
  /** Раскрывает и складывает зонт понемногу, возвращает, насколько он раскрыт. */
  drift(id: number, want: boolean, dt: number): number { const k = this.open[id]! + (want ? dt : -dt) * 2.5; return (this.open[id] = Math.min(1, Math.max(0, k))); }
  put(id: number, seed: number, x: number, y: number, z: number, yaw: number): void {
    const k = this.open[id]!, w = 0.12 + 0.88 * k, m = this.mesh.instanceMatrix.array, o = this.count * 16, c = Math.cos(yaw), s = Math.sin(yaw), tilt = 0.1;
    // Чуть наклонён вперёд, против дождя.
    m[o] = c * w; m[o + 1] = 0; m[o + 2] = -s * w; m[o + 3] = 0;
    m[o + 4] = s * tilt; m[o + 5] = 1; m[o + 6] = c * tilt; m[o + 7] = 0;
    m[o + 8] = s * w; m[o + 9] = -tilt * w; m[o + 10] = c * w; m[o + 11] = 0;
    m[o + 12] = x; m[o + 13] = y; m[o + 14] = z; m[o + 15] = 1;
    this.colour.setHex(DYES[seed % DYES.length]!).toArray(this.dye.array, this.count * 3);
    this.count++;
  }
  end(): void {
    this.mesh.count = this.count;
    if (this.count) { this.mesh.instanceMatrix.needsUpdate = true; this.dye.needsUpdate = true; }
  }
}
