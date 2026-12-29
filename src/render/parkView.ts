import * as THREE from 'three/webgpu';
import type { Fairground } from '../sim/fairground';
import { CABINS, emptyRide } from '../world/coaster';
import { GONDOLAS, gondola, rim, sled } from '../world/kokTobe';
import type { Modeller } from '../world/modeller';
import { WHEEL } from '../world/parkPlan';
import type { Glows } from './glow';

const SPARE = 3, BULBS = CABINS * 2, SEEN = 4200;
const mix = (a: number, b: number, t: number): number => a + (b - a) * t;
const turn = (a: number, b: number, t: number): number => a + Math.atan2(Math.sin(b - a), Math.cos(b - a)) * t;

/** Всё, что в парке движется: обод колеса, кабинки и сани. */
export class ParkView {
  readonly group = new THREE.Group();
  /** Сиденье героя, матрица 3×4 в мире. */
  readonly seat = new Float32Array(12);
  readonly quat = new THREE.Quaternion();
  private readonly rim: THREE.Mesh;
  private readonly cabins: THREE.InstancedMesh[];
  private readonly mine: THREE.Mesh;
  private readonly fair: Fairground;
  private readonly o = emptyRide(); private readonly m = new THREE.Matrix4(); private readonly e = new THREE.Euler(0, 0, 0, 'YXZ');

  constructor(fair: Fairground, geometry: (m: Modeller) => THREE.BufferGeometry, mat: THREE.Material) {
    this.fair = fair;
    const add = <T extends THREE.Mesh>(m: T): T => { m.castShadow = m.receiveShadow = true; this.group.add(m); return m; };
    this.rim = add(new THREE.Mesh(geometry(rim()), mat)); this.rim.position.set(WHEEL.x, fair.wheel.hub, WHEEL.z); this.rim.rotation.order = 'YXZ';
    this.cabins = GONDOLAS.map((c, k) => { const m = add(new THREE.InstancedMesh(geometry(gondola(c)), mat, Math.ceil((CABINS - k) / GONDOLAS.length))); m.frustumCulled = false; return m; });
    const car = geometry(sled());
    this.mine = add(new THREE.Mesh(car, mat)); this.mine.rotation.order = 'YXZ';
    // Свободные сани стоят за станцией, на последних метрах спуска.
    for (let i = 0; i < SPARE; i++) { const q = add(new THREE.Mesh(car, mat)), p = fair.track.at(-3 - i * 2.4, this.o); q.position.set(p.x, p.y, p.z); q.rotation.order = 'YXZ'; q.rotation.set(-p.pitch, p.yaw, -p.roll); }
  }

  update(c: THREE.Vector3, alpha: number, night: number, glows: Glows): void {
    const { fair, o, m } = this;
    this.group.visible = Math.hypot(c.x - WHEEL.x, c.z - WHEEL.z) < SEEN;
    const a = mix(fair.turnWas, fair.turn, alpha);
    if (this.group.visible) {
      this.rim.rotation.set(0, WHEEL.yaw, a);
      const K = GONDOLAS.length;
      for (let i = 0; i < CABINS; i++) { fair.wheel.cabin(i, a, o); m.makeRotationY(o.yaw).setPosition(o.x, o.y, o.z); this.cabins[i % K]!.setMatrixAt((i / K) | 0, m); }
      for (const q of this.cabins) q.instanceMatrix.needsUpdate = true;
      if (night > 0.3) for (let i = 0; i < BULBS; i++) {
        // Лампочки по ободу переливаются по кругу.
        const t = a + (i / BULBS) * Math.PI * 2, u = Math.sin(t) * WHEEL.r, k = (i + Math.floor(fair.turn * 40)) % 4;
        glows.add(WHEEL.x + u * Math.cos(WHEEL.yaw), fair.wheel.hub - Math.cos(t) * WHEEL.r, WHEEL.z - u * Math.sin(WHEEL.yaw), 1.5, k === 0 ? 1 : 0.9, k === 1 ? 0.25 : 0.62, k === 2 ? 1 : 0.25, night * 0.8);
      }
    }
    const { pose: p, prev: w } = fair, sledge = fair.on === 'coaster', sl = this.mine;
    if (sledge) { sl.position.set(mix(w.x, p.x, alpha), mix(w.y, p.y, alpha), mix(w.z, p.z, alpha)); sl.rotation.set(-mix(w.pitch, p.pitch, alpha), turn(w.yaw, p.yaw, alpha), -mix(w.roll, p.roll, alpha)); }
    else { const s = fair.track.at(0, o); sl.position.set(s.x, s.y, s.z); sl.rotation.set(-s.pitch, s.yaw, -s.roll); }
    if (!fair.on) return;
    // Герой сидит в санях или на скамье кабинки.
    if (sledge) { this.quat.copy(sl.quaternion); this.place(sl.position, 0, 0.4, -0.3); }
    else { this.e.set(0, w.yaw, 0); this.quat.setFromEuler(this.e); this.at.set(mix(w.x, p.x, alpha), mix(w.y, p.y, alpha), mix(w.z, p.z, alpha)); this.place(this.at, 0, 0.62, -0.42); }
  }
  private readonly at = new THREE.Vector3();
  private place(p: THREE.Vector3, x: number, y: number, z: number): void {
    const e = this.m.makeRotationFromQuaternion(this.quat).elements, out = this.seat;
    for (let r = 0; r < 3; r++) { out[r * 4] = e[r]!; out[r * 4 + 1] = e[r + 4]!; out[r * 4 + 2] = e[r + 8]!; out[r * 4 + 3] = e[r]! * x + e[r + 4]! * y + e[r + 8]! * z + (r === 0 ? p.x : r === 1 ? p.y : p.z); }
  }
}
