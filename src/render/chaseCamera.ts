import * as THREE from 'three/webgpu';
import { CONFIG } from '../config';
import type { Car } from '../sim/car';
import type { Chute } from '../sim/chute';

import type { Mode } from '../sim/simulation';
import type { Walker } from '../sim/walker';
import { clamp, damp, smoothstep, wrapAngle } from '../world/math';
import type { WorldModel } from '../world/types';

const C = CONFIG.camera, W = CONFIG.camera.walk;
/** Что камере нужно знать о самолёте или вертолёте. */
export interface Craft { readonly yaw: number; readonly pitch: number; readonly bank: number; readonly speed: number; readonly stall: number; readonly onGround: boolean }
/** Доля отрезка, свободная от стен. */
export type ClearFraction = (ax: number, ay: number, az: number, bx: number, by: number, bz: number) => number;
export type CameraMode = 'near' | 'far' | 'cab' | 'hood';
const MODES: readonly CameraMode[] = ['near', 'far', 'cab', 'hood'];

/** Камера преследования: отстаёт при разгоне, смотрит в сторону движения, расширяет угол на скорости. Пешком идёт за плечом. */
/** За чем едет камера: своя машина или машина друга. */
type Followed = Pick<Car, 'pos' | 'yaw' | 'speed' | 'vx' | 'driftAngle' | 'grounded' | 'spec'> & { readonly wheels: readonly { readonly loose: boolean }[] };

export class ChaseCamera {
  readonly camera = new THREE.PerspectiveCamera(C.fov, 1, 0.12, CONFIG.render.far);
  mode: CameraMode = 'near';
  private yaw = 0;
  private y = 0;
  private smoothSpeed = 0;
  private orbitYaw = 0;
  private orbitPitch = 0;
  private idle = 99;
  private shake = 0;
  private time = 0;
  private wasYaw = 0;
  private readonly look = new THREE.Vector3();
  private readonly tmp = new THREE.Vector3();
  private readonly model: WorldModel;
  private readonly clear: ClearFraction;
  /** Доля полной дистанции: у стены камера подъезжает ближе. */
  private near = 1;
  private onFoot = false;
  /** Ближняя граница кадра: в полёте отодвинута, иначе далёким домам не хватает точности глубины. */
  private static readonly NEAR = 0.12;
  /** Плавный переход между видом из машины и пешим: 1 сразу после смены. */
  private blend = 0;
  private readonly from = new THREE.Vector3();
  private readonly fromLook = new THREE.Vector3();
  private readonly seen = new THREE.Vector3();

  constructor(model: WorldModel, clear: ClearFraction) { this.model = model; this.clear = clear; }

  /** wheel: игрок за рулём машины, только там есть вид с места водителя отдельно от капота. */
  next(wheel = true): void { do this.mode = MODES[(MODES.indexOf(this.mode) + 1) % MODES.length]!; while (!wheel && this.mode === 'cab'); }
  /** Камера внутри: в кабине, в салоне, на сиденье. */
  get inside(): boolean { return this.mode === 'hood' || this.mode === 'cab'; }
  private sway = 0;
  private nod = 0;
  /** Куда смотрит камера по горизонтали: по ней идёт герой. */
  get heading(): number { return this.yaw + this.orbitYaw; }

  orbit(dx: number, dy: number): void {
    if (dx === 0 && dy === 0) return;
    this.orbitYaw = wrapAngle(this.orbitYaw - dx);
    this.orbitPitch = clamp(this.orbitPitch + dy, this.onFoot || this.free ? -0.95 : -0.35, this.free ? 1.45 : 1.1);
    this.idle = 0;
  }

  kick(strength: number): void { this.shake = Math.min(0.5, Math.max(this.shake, strength)); }

  snap(car: Followed): void {
    this.onFoot = this.free = false; this.camera.up.set(0, 1, 0);
    this.yaw = car.yaw;
    this.y = car.pos.y;
    this.smoothSpeed = car.speed;
    this.near = 1;
    this.orbitYaw = this.orbitPitch = this.blend = 0;
  }
  snapWalk(w: Walker, yaw = w.yaw): void {
    this.onFoot = true; this.free = false; this.camera.up.set(0, 1, 0);
    this.yaw = yaw; this.y = w.pos.y; this.near = 1;
    this.orbitYaw = this.orbitPitch = this.blend = 0;
  }
  /** В воздухе можно посмотреть прямо под себя. */
  private free = false;
  /** Камера внутри самолёта. */
  get inCockpit(): boolean { return this.inside; }
  snapPlane(p: Craft): void {
    this.onFoot = false; this.free = true; this.yaw = p.yaw; this.near = 1; this.smoothSpeed = p.speed;
    this.orbitYaw = this.orbitPitch = this.blend = 0;
  }

  /** Сел или вышел: камера перелетает, а не прыгает. */
  handover(mode: Mode, y: number): void {
    const onFoot = mode === 'foot';
    this.free = mode === 'plane' || mode === 'heli' || mode === 'fall' || mode === 'cabin';
    this.camera.up.set(0, 1, 0);
    this.from.copy(this.camera.position); this.fromLook.copy(this.look);
    this.yaw = this.heading; this.orbitYaw = 0; this.orbitPitch = onFoot ? 0.02 : 0;
    this.onFoot = onFoot; this.y = y; this.blend = 1; this.near = 1; this.idle = onFoot ? 0 : 99;
    if (mode === 'fall') { this.orbitPitch = 0.5; this.idle = 0; }
    if (mode === 'cabin') { this.orbitPitch = 0.12; this.idle = 0; }
  }

  /** Долгий спуск с высоты к герою: look — куда камера смотрела. */
  dive(look: THREE.Vector3, y: number): void { this.look.copy(look); const { yaw } = this; this.handover('foot', y); this.yaw = yaw; this.span = CONFIG.start.dive; }
  /** За сколько секунд камера перелетает. */
  private span = 0.55;

  /** eye: глаза пассажира, если смотрим из салона. */
  update(car: Followed, pos: THREE.Vector3, quat: THREE.Quaternion, dt: number, eye: THREE.Vector3 | null = null): void {
    const cam = this.camera;
    this.tick(dt);
    if (this.idle > C.mouseReturnDelay && car.speed > 3) {
      const k = damp(2.6, dt);
      this.orbitYaw -= this.orbitYaw * k;
      this.orbitPitch -= this.orbitPitch * k;
    }
    const speed = Math.max(0, car.vx);
    const fov = C.fov + C.fovSpeedGain * smoothstep(0, 1, speed / C.fovSpeed);
    cam.fov += (fov - cam.fov) * damp(4, dt);

    if (eye) {
      // Голова поворачивается за рулём и чуть отстаёт от машины, в зеркала и назад можно посмотреть мышью.
      const lead = clamp(car.yaw - this.wasYaw, -0.2, 0.2) / Math.max(dt, 1e-3); this.wasYaw = car.yaw;
      this.sway += (clamp(lead * 0.16, -0.16, 0.16) * smoothstep(1, 6, car.speed) - this.sway) * damp(3.2, dt);
      this.nod += (clamp((car.speed - this.smoothSpeed) * 0.004, -0.025, 0.025) - this.nod) * damp(5, dt); this.smoothSpeed += (car.speed - this.smoothSpeed) * damp(1.6, dt);
      const turn = clamp(this.orbitYaw + this.sway, -2.7, 2.7), tip = clamp(-0.16 - this.orbitPitch * 0.8 + this.nod, -1.1, 0.7);
      cam.near = 0.05; cam.fov += (C.cabFov + 7 * smoothstep(0, 1, speed / C.fovSpeed) - cam.fov) * damp(9, dt);
      cam.position.copy(eye); cam.up.set(0, 1, 0).applyQuaternion(quat);
      this.look.set(Math.sin(turn) * Math.cos(tip), Math.sin(tip), Math.cos(turn) * Math.cos(tip)).applyQuaternion(quat).multiplyScalar(20).add(cam.position);
    } else if (this.inside) {
      cam.up.set(0, 1, 0);
      this.tmp.set(0, car.spec.look.hood[0], car.spec.look.hood[1]).applyQuaternion(quat); cam.position.copy(pos).add(this.tmp);
      this.look.set(Math.sin(this.orbitYaw), -0.04 - this.orbitPitch * 0.6, Math.cos(this.orbitYaw)).applyQuaternion(quat).multiplyScalar(20).add(cam.position);
    } else {
      cam.up.set(0, 1, 0);
      // Половина угла заноса: видно и бок машины, и куда она едет.
      const toward = car.vx > 2 ? car.driftAngle * 0.55 * smoothstep(2, 9, car.speed) : 0;
      this.yaw = wrapAngle(this.yaw + wrapAngle(car.yaw + toward - this.yaw) * damp(C.yawFollow, dt));
      this.smoothSpeed += (car.speed - this.smoothSpeed) * damp(1.6, dt);
      const lag = clamp((car.speed - this.smoothSpeed) * 0.22 + this.smoothSpeed * C.positionLag * 0.35, -0.7, C.maxLag);
      const tall = Math.max(0, car.spec.roof - 1.42), base = ((this.mode === 'far' ? C.farDistance : C.distance) + tall * 1.6) * clamp(C.narrow / cam.aspect, 1, 1.5);
      const dist = base + lag;
      this.y += (pos.y - this.y) * damp(11, dt);
      const yaw = this.yaw + this.orbitYaw;
      const pitch = this.orbitPitch;
      const height = C.height * (base / C.distance) + Math.sin(pitch) * dist;
      const flat = dist * Math.cos(pitch);
      cam.position.set(pos.x - Math.sin(yaw) * flat, this.y + height, pos.z - Math.cos(yaw) * flat);
      cam.position.y += tall * 0.5;
      this.keepClear(pos.x, this.y + 1.1, pos.z, 0.12, dt);
      const ahead = C.lookAhead * Math.max(0, Math.cos(this.orbitYaw));
      this.look.set(pos.x + Math.sin(yaw) * ahead, this.y + C.lookHeight, pos.z + Math.cos(yaw) * ahead);
    }
    // Дрожь от ударов и от езды по траве.
    this.finish(car.wheels[2]!.loose && car.grounded ? smoothstep(4, 25, car.speed) * 0.02 : 0);
  }

  /** Пешком: камера за правым плечом, мышь поворачивает её, а сама она мягко заходит за спину. */
  walk(w: Walker, pos: THREE.Vector3, dt: number): void {
    const cam = this.camera;
    this.tick(dt);
    if (this.idle > W.returnDelay && w.speed > 0.6) {
      this.orbitYaw += wrapAngle(w.yaw - this.heading) * damp(W.follow * Math.min(1, w.speed / 3), dt);
      this.orbitPitch -= this.orbitPitch * damp(0.8, dt);
    }
    const fov = W.fov + (w.speed > 3 ? 4 : 0);
    cam.fov += (fov - cam.fov) * damp(4, dt);
    this.y += (pos.y - this.y) * damp(14, dt);
    const yaw = this.heading, pitch = this.orbitPitch + 0.1, s = Math.sin(yaw), c = Math.cos(yaw), flat = Math.cos(pitch) * W.distance;
    // Точка у плеча: право камеры это (−cos, sin).
    const ax = pos.x - c * W.shoulder, az = pos.z + s * W.shoulder, ay = this.y + W.height;
    cam.position.set(ax - s * flat, ay + Math.sin(pitch) * W.distance, az - c * flat);
    this.keepClear(pos.x, ay, pos.z, 0.16, dt);
    this.look.set(ax + s * 6 * Math.cos(pitch), ay - Math.sin(pitch) * 6, az + c * 6 * Math.cos(pitch));
    this.finish(0);
  }

  /** За велосипедом и самокатом: камера идёт следом, на ходу отстаёт, в повороте чуть кренится. */
  cycle(w: Walker, pos: THREE.Vector3, dt: number): void {
    const cam = this.camera, R = CONFIG.cycle.camera, v = w.cycle.v;
    this.tick(dt);
    if (this.idle > W.returnDelay && v > 0.8) { this.orbitYaw += wrapAngle(w.yaw - this.heading) * damp(R.follow * Math.min(1, v / 4), dt); this.orbitPitch -= this.orbitPitch * damp(1.2, dt); }
    cam.fov += (W.fov + 12 * smoothstep(3, 16, v) - cam.fov) * damp(3, dt);
    this.y += (pos.y - this.y) * damp(12, dt);
    const yaw = this.heading, pitch = this.orbitPitch + 0.12, s = Math.sin(yaw), c = Math.cos(yaw), far = R.distance, flat = Math.cos(pitch) * far, ay = this.y + R.height;
    cam.position.set(pos.x - s * flat, ay + Math.sin(pitch) * far, pos.z - c * flat);
    this.keepClear(pos.x, ay, pos.z, 0.2, dt);
    this.look.set(pos.x + s * 7 * Math.cos(pitch), ay - 0.25 - Math.sin(pitch) * 7, pos.z + c * 7 * Math.cos(pitch));
    this.finish(Math.max(0, v - 9) * 0.0004);
  }

  /** За самолётом и вертолётом: камера чуть отстаёт в вираже и немного кренится вместе с ним. */
  fly(p: Craft, pos: THREE.Vector3, quat: THREE.Quaternion, dt: number, F: (typeof C)['plane'] | (typeof C)['heli'] = C.plane): void {
    const cam = this.camera;
    this.tick(dt);
    if (this.idle > C.mouseReturnDelay) { const k = damp(1.8, dt); this.orbitYaw -= this.orbitYaw * k; this.orbitPitch -= this.orbitPitch * k; }
    cam.fov += (F.fov + 9 * smoothstep(25, 95, p.speed) - cam.fov) * damp(3, dt);
    if (this.inside) {
      this.tmp.set(F.eye[0]!, F.eye[1]!, F.eye[2]!).applyQuaternion(quat); cam.position.copy(pos).add(this.tmp);
      this.look.set(Math.sin(this.orbitYaw), F.gaze - this.orbitPitch, Math.cos(this.orbitYaw)).applyQuaternion(quat).multiplyScalar(30).add(cam.position);
      cam.up.set(0, 1, 0).applyQuaternion(quat);
      this.finish(p.stall * 0.012 + (p.onGround ? Math.min(0.01, p.speed * 0.0003) : 0));
      return;
    }
    this.yaw = wrapAngle(this.yaw + wrapAngle(p.yaw - this.yaw) * damp(p.onGround ? 5 : F.follow, dt));
    this.smoothSpeed += (p.speed - this.smoothSpeed) * damp(0.9, dt);
    const dist = (this.mode === 'far' ? F.far : F.near) + clamp((p.speed - this.smoothSpeed) * 0.3, -1.5, 3), yaw = this.yaw + this.orbitYaw;
    // На снижении камера поднимается и смотрит туда же, куда идёт самолёт.
    const pitch = clamp(this.orbitPitch + 0.17 - p.pitch * F.tip, -1.2, 1.5), flat = Math.cos(pitch) * dist;
    cam.position.set(pos.x - Math.sin(yaw) * flat, pos.y + 0.5 + Math.sin(pitch) * dist, pos.z - Math.cos(yaw) * flat);
    this.keepClear(pos.x, pos.y + 0.6, pos.z, 0.4, dt);
    const ahead = 9 * Math.max(0, Math.cos(this.orbitYaw)) * Math.max(0, Math.cos(this.orbitPitch));
    this.look.set(pos.x + Math.sin(yaw) * ahead, pos.y + 0.9 + p.pitch * ahead * F.tip, pos.z + Math.cos(yaw) * ahead);
    const lean = p.bank * 0.24 * Math.cos(this.orbitYaw);
    cam.up.set(Math.cos(yaw) * Math.sin(lean), Math.cos(lean), -Math.sin(yaw) * Math.sin(lean));
    cam.near = p.onGround ? 0.3 : 0.7;
    this.finish(p.stall * 0.05 + (p.onGround ? Math.min(0.03, p.speed * 0.0006) : 0));
  }

  /** Кабинка канатки: снаружи по кругу, а «из салона» — от сиденья в окно. */
  ride(pos: THREE.Vector3, dt: number): void {
    const cam = this.camera, yaw = this.heading, pitch = this.orbitPitch, inside = this.inside, dist = inside ? 0 : this.mode === 'far' ? 13 : 7.5, flat = Math.cos(pitch) * dist;
    this.tick(dt);
    cam.up.set(0, 1, 0); cam.fov += (62 - cam.fov) * damp(3, dt);
    cam.position.set(pos.x - Math.sin(yaw) * flat, pos.y + 1.5 + Math.sin(pitch) * dist, pos.z - Math.cos(yaw) * flat);
    if (inside) { this.look.set(pos.x + Math.sin(yaw) * 20 * Math.cos(pitch), pos.y + 1.5 - Math.sin(pitch) * 20, pos.z + Math.cos(yaw) * 20 * Math.cos(pitch)); cam.near = 0.12; } else { this.keepClear(pos.x, pos.y + 1.5, pos.z, 0.4, dt); this.look.set(pos.x, pos.y + 1.4, pos.z); }
    this.finish(0);
  }

  /** На горках: сзади и сверху или глазами седока. Мышью можно оглядеться. */
  coast(pos: THREE.Vector3, quat: THREE.Quaternion, yaw: number, speed: number, dt: number): void {
    const cam = this.camera, inside = this.inside;
    this.tick(dt);
    if (this.idle > C.mouseReturnDelay) { const k = damp(2.2, dt); this.orbitYaw -= this.orbitYaw * k; this.orbitPitch -= this.orbitPitch * k; }
    cam.fov += (64 + 16 * smoothstep(4, 17, speed) - cam.fov) * damp(3, dt);
    if (inside) {
      this.tmp.set(0, 0.66, 0.12).applyQuaternion(quat); cam.position.copy(pos).add(this.tmp);
      this.look.set(Math.sin(this.orbitYaw), -0.1 - this.orbitPitch, Math.cos(this.orbitYaw)).applyQuaternion(quat).multiplyScalar(20).add(cam.position);
      cam.up.set(0, 1, 0).applyQuaternion(quat); this.yaw = yaw;
    } else {
      this.yaw = wrapAngle(this.yaw + wrapAngle(yaw - this.yaw) * damp(3.4, dt));
      const far = this.mode === 'far' ? 7.5 : 4.2, h = this.heading, pitch = this.orbitPitch + 0.3, flat = Math.cos(pitch) * far;
      cam.up.set(0, 1, 0); cam.position.set(pos.x - Math.sin(h) * flat, pos.y + 0.7 + Math.sin(pitch) * far, pos.z - Math.cos(h) * flat);
      this.keepClear(pos.x, pos.y + 0.8, pos.z, 0.2, dt);
      this.look.set(pos.x + Math.sin(h) * 3, pos.y + 0.6, pos.z + Math.cos(h) * 3);
    }
    this.finish(smoothstep(6, 17, speed) * 0.012);
  }

  /** За парашютистом: в падении близко, под куполом дальше, чтобы был виден и он, и купол. */
  sky(c: Chute, pos: THREE.Vector3, dt: number): void {
    const cam = this.camera, o = c.open * c.open * (3 - 2 * c.open), F = C.plane;
    this.tick(dt);
    cam.up.set(0, 1, 0);
    if (this.idle > C.mouseReturnDelay && c.opening) { this.orbitYaw += wrapAngle(c.yaw - this.heading) * damp(1.4 * o, dt); this.orbitPitch += (0.3 - this.orbitPitch) * damp(0.9 * o, dt); }
    cam.fov += (F.fov + 14 * (1 - o) * smoothstep(20, 60, c.speed) - cam.fov) * damp(2.5, dt);
    const yaw = this.heading, pitch = this.orbitPitch, dist = 4.4 + 8.2 * o, flat = Math.cos(pitch) * dist, up = 1 + 2.3 * o;
    cam.position.set(pos.x - Math.sin(yaw) * flat, pos.y + up + Math.sin(pitch) * dist, pos.z - Math.cos(yaw) * flat);
    this.keepClear(pos.x, pos.y + 1.2, pos.z, 0.25, dt);
    this.look.set(pos.x, pos.y + up, pos.z);
    cam.near = 0.3;
    this.finish((1 - o) * smoothstep(25, 60, c.speed) * 0.02);
  }
  private tick(dt: number): void {
    this.camera.near = ChaseCamera.NEAR;
    this.time += dt; this.idle += dt;
    this.shake *= Math.exp(-6 * dt);
    this.blend = Math.max(0, this.blend - dt / this.span);
    if (this.blend === 0) this.span = 0.55;
  }

  /** За стеной дома героя не видно: подтягиваем камеру быстро, отпускаем плавно. */
  private keepClear(x: number, y: number, z: number, least: number, dt: number): void {
    const cam = this.camera, { x: cx, y: cy, z: cz } = cam.position;
    const free = Math.max(least, this.clear(x, y, z, x + (cx - x) * 1.08, y + (cy - y) * 1.08, z + (cz - z) * 1.08) - 0.06);
    this.near = free < this.near ? free : this.near + (Math.min(1, free) - this.near) * damp(3, dt);
    if (this.near < 0.93) cam.position.set(x + (cx - x) * this.near, y + (cy - y) * this.near, z + (cz - z) * this.near);
    const ground = this.model.heightAt(cam.position.x, cam.position.z, cam.position.y) + C.minGround;
    if (cam.position.y < ground) cam.position.y = ground;
  }

  private finish(rough: number): void {
    const cam = this.camera, amp = this.shake * 0.35 + rough;
    if (amp > 0.0005) {
      cam.position.y += Math.sin(this.time * 47) * amp;
      cam.position.x += Math.sin(this.time * 39 + 1) * amp * 0.6;
    }
    this.seen.copy(this.look);
    if (this.blend > 0) {
      const k = this.blend * this.blend * (3 - 2 * this.blend);
      cam.position.lerp(this.from, k); this.seen.lerp(this.fromLook, k);
    }
    cam.lookAt(this.seen);
    cam.updateProjectionMatrix();
    cam.updateMatrixWorld();
  }
}
