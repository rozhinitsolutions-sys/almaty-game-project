import * as THREE from 'three/webgpu';
import { CONFIG } from '../config';
import type { Car, WheelState } from '../sim/car';
import { clamp, makeRandom } from '../world/math';

function puffTexture(): THREE.CanvasTexture {
  const n = 128;
  const c = document.createElement('canvas');
  c.width = c.height = n;
  const x = c.getContext('2d')!;
  const rnd = makeRandom(9);
  for (let i = 0; i < 46; i++) {
    const a = rnd() * 6.28;
    const d = Math.sqrt(rnd()) * n * 0.25;
    const r = n * (0.09 + rnd() * 0.15);
    const px = n / 2 + Math.cos(a) * d;
    const py = n / 2 + Math.sin(a) * d;
    const g = x.createRadialGradient(px, py, 0, px, py, r);
    g.addColorStop(0, 'rgba(255,255,255,0.17)');
    g.addColorStop(1, 'rgba(255,255,255,0)');
    x.fillStyle = g;
    x.fillRect(0, 0, n, n);
  }
  return new THREE.CanvasTexture(c);
}

/** Дым и пыль: один меш, пул частиц, без создания объектов в кадре. */
export class Smoke {
  readonly mesh: THREE.Mesh;
  private readonly max = CONFIG.effects.smokeMax;
  /** x y z vx vy vz age life size spin r g b alpha */
  private readonly p = new Float32Array(this.max * 14);
  private readonly pos: THREE.BufferAttribute;
  private readonly col: THREE.BufferAttribute;
  private readonly rnd = makeRandom(77);
  private next = 0;
  private readonly debt = new Float32Array(4);
  private readonly right = new THREE.Vector3();
  private readonly up = new THREE.Vector3();

  constructor() {
    const g = new THREE.BufferGeometry();
    this.pos = new THREE.BufferAttribute(new Float32Array(this.max * 12), 3).setUsage(THREE.DynamicDrawUsage) as THREE.BufferAttribute;
    this.col = new THREE.BufferAttribute(new Float32Array(this.max * 16), 4).setUsage(THREE.DynamicDrawUsage) as THREE.BufferAttribute;
    const uv = new Float32Array(this.max * 8);
    const idx = new Uint16Array(this.max * 6);
    for (let i = 0; i < this.max; i++) {
      uv.set([0, 0, 1, 0, 1, 1, 0, 1], i * 8);
      idx.set([0, 1, 2, 0, 2, 3].map((k) => k + i * 4), i * 6);
      this.p[i * 14 + 6] = 1;
    }
    g.setAttribute('position', this.pos);
    g.setAttribute('color', this.col);
    g.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
    g.setIndex(new THREE.BufferAttribute(idx, 1));
    g.setDrawRange(0, 0);
    const mat = new THREE.MeshBasicMaterial({ map: puffTexture(), vertexColors: true, transparent: true, depthWrite: false, side: THREE.DoubleSide });
    this.mesh = new THREE.Mesh(g, mat);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 5;
    this.mesh.visible = false;
  }

  /** Один шаг симуляции: рождение частиц под колёсами. */
  emit(car: Car, dt: number): void {
    for (let i = 0; i < 4; i++) {
      const w = car.wheels[i]!;
      if (!w.grounded) continue;
      let rate = 0;
      if (w.loose) rate = clamp((car.speed - 4) / 18, 0, 1) * 16 + clamp(w.slip / 6, 0, 1) * 26;
      else if (w.slip > CONFIG.effects.smokeSlip) rate = clamp((w.slip - CONFIG.effects.smokeSlip) / 5, 0, 1) * (w.front ? 16 : 52);
      this.debt[i] = Math.min(3, this.debt[i]! + rate * dt);
      while (this.debt[i]! >= 1) {
        this.debt[i]! -= 1;
        this.spawn(car, w);
      }
    }
  }

  private spawn(car: Car, w: WheelState): void {
    const { p, rnd } = this;
    const o = this.next * 14;
    this.next = (this.next + 1) % this.max;
    p[o] = w.cx + (rnd() - 0.5) * 0.3;
    p[o + 1] = w.cy;
    p[o + 2] = w.cz + (rnd() - 0.5) * 0.3;
    p[o + 3] = car.vel.x * 0.16 + (rnd() - 0.5) * 1.3;
    p[o + 4] = 0.25 + rnd() * 0.55;
    p[o + 5] = car.vel.z * 0.16 + (rnd() - 0.5) * 1.3;
    p[o + 6] = 0;
    p[o + 7] = w.loose ? 0.7 + rnd() * 0.5 : 1.1 + rnd() * 0.9;
    p[o + 8] = 0.36 + rnd() * 0.2;
    p[o + 9] = rnd() * 6.28;
    const s = 0.88 + rnd() * 0.12;
    p[o + 10] = (w.loose ? 0.5 : 0.84) * s;
    p[o + 11] = (w.loose ? 0.41 : 0.86) * s;
    p[o + 12] = (w.loose ? 0.27 : 0.89) * s;
    p[o + 13] = w.loose ? 0.34 : clamp(0.16 + (w.slip - 2) * 0.035, 0.16, 0.42);
  }

  /** Клуб чёрного дыма над разбитым самолётом или пыль из-под колёс. */
  puff(x: number, y: number, z: number, vx: number, vz: number, dark: boolean): void {
    const { p, rnd } = this, o = this.next * 14, k = 0.8 + rnd() * 0.4;
    this.next = (this.next + 1) % this.max;
    p[o] = x + (rnd() - 0.5) * 0.9; p[o + 1] = y; p[o + 2] = z + (rnd() - 0.5) * 0.9;
    p[o + 3] = vx + (rnd() - 0.5) * 1.2; p[o + 4] = dark ? 2.4 + rnd() * 1.6 : 0.4 + rnd(); p[o + 5] = vz + (rnd() - 0.5) * 1.2;
    p[o + 6] = 0; p[o + 7] = dark ? 3.2 + rnd() * 2 : 0.9 + rnd() * 0.6; p[o + 8] = dark ? 0.7 + rnd() * 0.5 : 0.4; p[o + 9] = rnd() * 6.28;
    for (let c = 0; c < 3; c++) p[o + 10 + c] = (dark ? 0.045 : [0.84, 0.86, 0.89][c]!) * k;
    p[o + 13] = dark ? 0.62 : 0.4;
  }

  update(dt: number, camera: THREE.Camera): void {
    const { p, right, up } = this;
    right.setFromMatrixColumn(camera.matrixWorld, 0);
    up.setFromMatrixColumn(camera.matrixWorld, 1);
    const pos = this.pos.array as Float32Array;
    const col = this.col.array as Float32Array;
    const drag = Math.exp(-1.7 * dt);
    let n = 0;
    for (let i = 0; i < this.max; i++) {
      const o = i * 14;
      const life = p[o + 7]!;
      if (p[o + 6]! >= life || life === 0) continue;
      p[o + 6]! += dt;
      p[o + 3]! *= drag; p[o + 5]! *= drag;
      p[o]! += p[o + 3]! * dt;
      p[o + 1]! += p[o + 4]! * dt;
      p[o + 2]! += p[o + 5]! * dt;
      const t = Math.min(1, p[o + 6]! / life);
      const size = p[o + 8]! * (1 + 3.6 * Math.sqrt(t));
      const a = p[o + 9]! + t * 0.8;
      const cs = Math.cos(a) * size;
      const sn = Math.sin(a) * size;
      const alpha = p[o + 13]! * Math.min(1, t * 9) * (1 - t) * (1 - t);
      for (let k = 0; k < 4; k++) {
        const ux = k === 1 || k === 2 ? 1 : -1;
        const uy = k > 1 ? 1 : -1;
        const x = ux * cs - uy * sn;
        const y = ux * sn + uy * cs;
        const v = n * 12 + k * 3;
        pos[v] = p[o]! + right.x * x + up.x * y;
        pos[v + 1] = p[o + 1]! + size * 0.62 + right.y * x + up.y * y;
        pos[v + 2] = p[o + 2]! + right.z * x + up.z * y;
        const c = n * 16 + k * 4;
        col[c] = p[o + 10]!; col[c + 1] = p[o + 11]!; col[c + 2] = p[o + 12]!; col[c + 3] = alpha;
      }
      n++;
    }
    this.mesh.visible = n > 0;
    this.mesh.geometry.setDrawRange(0, n * 6);
    if (n > 0) this.pos.needsUpdate = this.col.needsUpdate = true;
  }

  clear(): void {
    for (let i = 0; i < this.max; i++) this.p[i * 14 + 7] = 0;
    this.debt.fill(0);
  }

  get alive(): number { return this.mesh.geometry.drawRange.count / 6; }
}

/** Следы шин: кольцевой буфер отрезков, старые затираются новыми. */
export class SkidMarks {
  readonly mesh: THREE.Mesh;
  private readonly max = CONFIG.effects.skidSegments;
  private readonly pos: THREE.BufferAttribute;
  private readonly col: THREE.BufferAttribute;
  private next = 0;
  private used = 0;
  /** По колёсам: есть ли начало, центр и две кромки прошлой точки, прозрачность. */
  private readonly last = new Float32Array(4 * 11);

  constructor() {
    const g = new THREE.BufferGeometry();
    this.pos = new THREE.BufferAttribute(new Float32Array(this.max * 12), 3).setUsage(THREE.DynamicDrawUsage) as THREE.BufferAttribute;
    this.col = new THREE.BufferAttribute(new Float32Array(this.max * 16), 4).setUsage(THREE.DynamicDrawUsage) as THREE.BufferAttribute;
    const idx = new Uint16Array(this.max * 6);
    for (let i = 0; i < this.max; i++) idx.set([i * 4, i * 4 + 1, i * 4 + 2, i * 4, i * 4 + 2, i * 4 + 3], i * 6);
    g.setAttribute('position', this.pos);
    g.setAttribute('color', this.col);
    g.setIndex(new THREE.BufferAttribute(idx, 1));
    g.setDrawRange(0, 0);
    const mat = new THREE.MeshBasicMaterial({ vertexColors: true, transparent: true, depthWrite: false, side: THREE.DoubleSide, polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -4 });
    this.mesh = new THREE.Mesh(g, mat);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 1;
    this.mesh.visible = false;
  }

  emit(car: Car): void {
    const { last } = this;
    for (let i = 0; i < 4; i++) {
      const w = car.wheels[i]!;
      const o = i * 11;
      const strength = w.grounded ? clamp((w.slip - CONFIG.effects.skidSlip) / 4, 0, 1) * (w.loose ? 0.45 : 0.72) : 0;
      if (strength <= 0) { last[o] = 0; continue; }
      const dx = w.cx - last[o + 1]!;
      const dz = w.cz - last[o + 3]!;
      const len = Math.hypot(dx, dz);
      if (last[o] === 1 && len < 0.22) continue;
      // Ширина поперёк движения, поэтому в заносе след широкий.
      const inv = 0.095 / Math.max(len, 1e-4);
      const px = -dz * inv;
      const pz = dx * inv;
      const y = w.cy + 0.018;
      const lift = (x: number, z: number) => y - (w.nx * x + w.nz * z) / Math.max(w.ny, 0.3);
      const lx = w.cx + px, lz = w.cz + pz, ly = lift(px, pz);
      const rx = w.cx - px, rz = w.cz - pz, ry = lift(-px, -pz);
      if (last[o] === 1 && len < 2.5) this.segment(o, lx, ly, lz, rx, ry, rz, strength, w.loose);
      last[o] = 1;
      last[o + 1] = w.cx; last[o + 2] = w.cy; last[o + 3] = w.cz;
      last[o + 4] = lx; last[o + 5] = ly; last[o + 6] = lz;
      last[o + 7] = rx; last[o + 8] = ry; last[o + 9] = rz;
      last[o + 10] = strength;
    }
  }

  private segment(o: number, lx: number, ly: number, lz: number, rx: number, ry: number, rz: number, alpha: number, grass: boolean): void {
    const n = this.next;
    this.next = (n + 1) % this.max;
    this.used = Math.min(this.max, this.used + 1);
    const p = this.pos.array as Float32Array;
    const c = this.col.array as Float32Array;
    const l = this.last;
    const v = n * 12;
    p[v] = l[o + 4]!; p[v + 1] = l[o + 5]!; p[v + 2] = l[o + 6]!;
    p[v + 3] = l[o + 7]!; p[v + 4] = l[o + 8]!; p[v + 5] = l[o + 9]!;
    p[v + 6] = rx; p[v + 7] = ry; p[v + 8] = rz;
    p[v + 9] = lx; p[v + 10] = ly; p[v + 11] = lz;
    for (let k = 0; k < 4; k++) {
      const q = n * 16 + k * 4;
      c[q] = grass ? 0.1 : 0.012; c[q + 1] = grass ? 0.07 : 0.012; c[q + 2] = grass ? 0.035 : 0.014;
      c[q + 3] = k < 2 ? l[o + 10]! : alpha;
    }
    this.pos.addUpdateRange(v, 12);
    this.col.addUpdateRange(n * 16, 16);
    this.pos.needsUpdate = this.col.needsUpdate = true;
    this.mesh.geometry.setDrawRange(0, this.used * 6);
    this.mesh.visible = true;
  }

  clear(): void {
    this.next = this.used = 0;
    this.last.fill(0);
    this.mesh.visible = false;
    this.mesh.geometry.setDrawRange(0, 0);
  }
}
