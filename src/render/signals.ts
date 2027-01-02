import * as THREE from 'three/webgpu';
import { attribute, color, float, mix, positionGeometry, step, varying } from 'three/tsl';
import { KERB } from '../world/format';
import type { City } from '../world/city';
import type { Net } from '../world/net';
import type { Felled } from '../sim/felled';
import { SIGNAL } from '../sim/physics';
import { fallenMatrix } from './fallen';
import { box, merge, tint } from './geometry';
import type { Glows } from './glow';
import { lampLight } from './light';

const COLOURS = [[1, 0.09, 0.05], [1, 0.62, 0.06], [0.1, 1, 0.45]] as const;

/** Светофоры: столбы одним мешем, огни отдельным пулом. */
export class SignalsView {
  readonly group = new THREE.Group();
  private readonly net: Net;
  private readonly lamps: THREE.InstancedMesh;
  private readonly on: THREE.InstancedBufferAttribute;
  /** x, y, z головы, номер светофора. */
  private readonly heads: { x: number; y: number; z: number; s: number; nx: number; nz: number }[] = [];
  private readonly state: number[] = [];
  /** Вершины каждого столба в общей сетке и где они стояли. */
  private readonly spans: { from: number; count: number }[] = [];
  private total = 0;
  private readonly poles: THREE.Mesh;
  private readonly rest: Float32Array;
  private readonly down = new Set<number>();
  private version = 0;

  constructor(city: City, net: Net) {
    this.net = net;
    const parts: THREE.BufferGeometry[] = [], m = new THREE.Matrix4(), steel = 0x5d6365, dark = 0x17191a;
    net.data.signals.forEach((g, i) => {
      // Огни смотрят навстречу потоку.
      const y0 = city.heightAt(g.x, g.z) + KERB, yaw = g.yaw + Math.PI, s = Math.sin(yaw), c = Math.cos(yaw);
      const own: THREE.BufferGeometry[] = [];
      const pole = (r0: number, r1: number, h: number, y: number) => own.push(tint(new THREE.CylinderGeometry(r1, r0, h, 10).translate(0, y + h / 2, 0), steel));
      const head = (x: number, y: number) => {
        own.push(box(0.32, 0.98, 0.2, x, y, 0.16, dark));
        for (const k of [1, 0, -1]) own.push(tint(new THREE.CylinderGeometry(0.135, 0.135, 0.2, 14, 1, true, Math.PI * 0.35, Math.PI * 1.3).rotateX(Math.PI / 2).rotateZ(Math.PI).translate(x, y + k * 0.31 + 0.005, 0.35), dark));
        this.heads.push({ x: g.x + c * x + s * 0.27, y: y0 + y, z: g.z - s * x + c * 0.27, s: i, nx: s, nz: c });
      };
      pole(0.16, 0.13, 0.5, 0);
      if (g.arm > 1.5) {
        pole(0.1, 0.075, 6.1, 0);
        // Консоль уходит влево по ходу потока, то есть вправо для того, кто смотрит на огни.
        own.push(tint(new THREE.CylinderGeometry(0.045, 0.065, g.arm, 8).rotateZ(-Math.PI / 2).translate(g.arm / 2, 5.95, 0), steel));
        head(g.arm - 0.3, 5.75);
      } else pole(0.08, 0.065, 3.5, 0);
      head(0, 2.95);
      const all = merge(own), count = all.getAttribute('position').count;
      this.spans.push({ from: this.total, count }); this.total += count;
      all.applyMatrix4(m.makeRotationY(yaw).setPosition(g.x, y0, g.z));
      parts.push(all);
      this.state.push(-1);
    });
    const mat = new THREE.MeshStandardNodeMaterial({ vertexColors: true, roughness: 0.6, side: THREE.DoubleSide });
    mat.emissiveNode = lampLight(attribute<'vec3'>('color', 'vec3'), float(0.5));
    const poles = (this.poles = new THREE.Mesh(merge(parts), mat));
    this.rest = Float32Array.from((poles.geometry.getAttribute('position') as THREE.BufferAttribute).array as Float32Array);
    poles.castShadow = poles.receiveShadow = true;
    const disc = new THREE.CircleGeometry(0.118, 18);
    this.on = new THREE.InstancedBufferAttribute(new Float32Array(this.heads.length * 3 * 4), 4);
    disc.setAttribute('iOn', this.on);
    const lm = new THREE.MeshStandardNodeMaterial({ roughness: 0.25 });
    const v = attribute<'vec4'>('iOn', 'vec4'), p = varying(positionGeometry);
    // Светодиодная матрица: точки видны вблизи.
    const dots = step(p.xy.mul(58).fract().sub(0.5).length(), 0.4).mul(0.5).add(0.6);
    lm.colorNode = mix(color(0x0c0d0e), v.rgb, 0.12);
    lm.emissiveNode = v.rgb.mul(v.a).mul(dots).mul(4.2);
    this.lamps = new THREE.InstancedMesh(disc, lm, this.heads.length * 3);
    this.lamps.frustumCulled = false;
    this.heads.forEach((h, i) => {
      for (let k = 0; k < 3; k++) this.lamps.setMatrixAt(i * 3 + k, m.makeRotationY(Math.atan2(h.nx, h.nz)).setPosition(h.x, h.y + (1 - k) * 0.31, h.z));
    });
    this.group.add(poles, this.lamps);
  }

  /** Сбитые светофоры лежат, огни у них не горят. */
  knock(felled: Felled): void {
    if (felled.version === this.version && !felled.moving) return;
    this.version = felled.version;
    const a = this.poles.geometry.getAttribute('position') as THREE.BufferAttribute, to = a.array as Float32Array, { rest } = this, m = new THREE.Matrix4(), v = new THREE.Vector3();
    for (const i of this.down) if (!felled.list.some((f) => f.kind === SIGNAL && f.yaw === i)) { const s = this.spans[i]!; to.set(rest.subarray(s.from * 3, (s.from + s.count) * 3), s.from * 3); a.addUpdateRange(s.from * 3, s.count * 3); a.needsUpdate = true; this.down.delete(i); this.dark(i, false); }
    for (const f of felled.list) {
      if (f.kind !== SIGNAL || (f.still && this.down.has(f.yaw) && !felled.moving)) continue;
      const s = this.spans[f.yaw]!; if (!this.down.has(f.yaw)) { this.down.add(f.yaw); this.dark(f.yaw, true); }
      fallenMatrix(f, m, 0);
      for (let k = s.from * 3; k < (s.from + s.count) * 3; k += 3) { v.set(rest[k]! - f.x, rest[k + 1]! - f.y, rest[k + 2]! - f.z).applyMatrix4(m); to[k] = v.x; to[k + 1] = v.y; to[k + 2] = v.z; }
      a.addUpdateRange(s.from * 3, s.count * 3); a.needsUpdate = true;
    }
  }
  private dark(i: number, off: boolean): void {
    const m = new THREE.Matrix4();
    this.heads.forEach((h, k) => { if (h.s === i) for (let j = 0; j < 3; j++) this.lamps.setMatrixAt(k * 3 + j, off ? m.makeScale(0, 0, 0) : m.makeRotationY(Math.atan2(h.nx, h.nz)).setPosition(h.x, h.y + (1 - j) * 0.31, h.z)); });
    this.lamps.instanceMatrix.needsUpdate = true;
  }

  update(time: number, cx: number, cz: number, night: number, glows: Glows): void {
    const { net, state } = this;
    let changed = false;
    net.data.signals.forEach((g, i) => {
      const l = net.light(g.j, g.phase, time), v = l === 'red' ? 0 : l === 'yellow' ? 1 : 2;
      if (v !== state[i]) { state[i] = v; changed = true; }
    });
    this.heads.forEach((h, i) => {
      const v = state[h.s]!;
      if (changed) for (let k = 0; k < 3; k++) { const c = COLOURS[k]!; this.on.setXYZW(i * 3 + k, c[0], c[1], c[2], k === v ? 1 : 0); }
      const dx = cx - h.x, dz = cz - h.z, d = Math.hypot(dx, dz), face = (dx * h.nx + dz * h.nz) / (d || 1);
      if (face > 0.1 && d < 320 && !this.down.has(h.s)) { const c = COLOURS[v]!; glows.add(h.x, h.y + (1 - v) * 0.31, h.z, 0.32 + d * 0.007, c[0], c[1], c[2], face * (0.22 + night * 0.4)); }
    });
    if (changed) this.on.needsUpdate = true;
  }
}
