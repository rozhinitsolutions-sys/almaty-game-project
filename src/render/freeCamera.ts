import * as THREE from 'three/webgpu';
import { CONFIG } from '../config';
import type { ClearFraction } from './chaseCamera';

const P = CONFIG.photo, clamp = THREE.MathUtils.clamp;
/** Свободная камера фотографа: летит куда смотрит, не уходит далеко от игрока, не проходит сквозь стены и землю. */
export class FreeCamera {
  on = false;
  yaw = 0; pitch = 0; fov: number = P.fov;
  readonly pos = new THREE.Vector3();
  private readonly home = new THREE.Vector3(); private readonly dir = new THREE.Vector3(); private readonly to = new THREE.Vector3(); private readonly was = new THREE.Vector3(); private reach: number = P.reach[0];
  private readonly clear: ClearFraction; private readonly ground: (x: number, z: number) => number;
  constructor(clear: ClearFraction, ground: (x: number, z: number) => number) { this.clear = clear; this.ground = ground; }

  /** from: где камера сейчас; home: кого снимаем, на уровне глаз. inside: камера была в салоне, выходим наружу. */
  open(from: THREE.Camera, home: THREE.Vector3Like, inside: boolean, yaw: number, high: boolean): void {
    this.on = true; this.home.set(home.x, home.y, home.z); this.reach = P.reach[high ? 1 : 0]; this.fov = P.fov;
    if (inside) {
      this.pos.copy(this.home); this.slide(-Math.sin(yaw) * 5.5 + Math.cos(yaw) * 2, 1, -Math.cos(yaw) * 5.5 - Math.sin(yaw) * 2);
      this.face();
    } else { this.pos.copy(from.position); from.getWorldDirection(this.dir); this.yaw = Math.atan2(this.dir.x, this.dir.z); this.pitch = Math.asin(clamp(this.dir.y, -1, 1)); }
  }
  /** Повернуться к тому, кого снимаем. */
  face(): void { const d = this.dir.copy(this.home).sub(this.pos); this.yaw = Math.atan2(d.x, d.z); this.pitch = Math.atan2(d.y, Math.hypot(d.x, d.z)); }

  /** z вперёд по взгляду, x вправо, up вверх: от −1 до 1. */
  move(x: number, z: number, up: number, fast: boolean, lookX: number, lookY: number, dt: number): void {
    const slow = this.fov / P.fov;
    this.yaw -= lookX * slow; this.pitch = clamp(this.pitch - lookY * slow, -1.45, 1.45);
    if (!x && !z && !up) return;
    const v = P.speed * (this.reach > P.reach[0] ? 3 : 1) * (fast ? 3 : 1) * dt, s = Math.sin(this.yaw), c = Math.cos(this.yaw), f = Math.cos(this.pitch);
    this.slide((s * f * z - c * x) * v, (Math.sin(this.pitch) * z + up) * v, (c * f * z + s * x) * v);
  }
  zoom(k: number): void { this.fov = clamp(this.fov * k, P.zoom[0], P.zoom[1]); }

  /** Сдвиг до первой стены; в стену под углом скользит вдоль осей. */
  private slide(dx: number, dy: number, dz: number): void {
    const was = this.was.copy(this.pos);
    this.step(dx, 0, 0); this.step(0, dy, 0); this.step(0, 0, dz);
    const { pos, home, to } = this, d = to.copy(pos).sub(home), n = d.length();
    if (n > this.reach) pos.copy(home).addScaledVector(d, this.reach / n);
    pos.y = Math.max(pos.y, this.ground(pos.x, pos.z) + 0.25);
    // Срезать угол дома нельзя: прямой путь тоже должен быть свободен.
    if (this.clear(was.x, was.y, was.z, pos.x, pos.y, pos.z) < 1) pos.copy(was);
  }
  private step(dx: number, dy: number, dz: number): void {
    const n = Math.abs(dx + dy + dz); if (n < 1e-6) return;
    const { pos } = this, far = (n + P.skin) / n, k = Math.max(0, Math.min(1, this.clear(pos.x, pos.y, pos.z, pos.x + dx * far, pos.y + dy * far, pos.z + dz * far) * far - P.skin / n));
    pos.x += dx * k; pos.y += dy * k; pos.z += dz * k;
  }
  aim(camera: THREE.PerspectiveCamera): void {
    const { pos, yaw, pitch } = this, f = Math.cos(pitch);
    camera.position.copy(pos); camera.fov = this.fov; camera.updateProjectionMatrix();
    camera.lookAt(pos.x + Math.sin(yaw) * f, pos.y + Math.sin(pitch), pos.z + Math.cos(yaw) * f); camera.updateMatrixWorld();
  }
}
