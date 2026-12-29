import * as THREE from 'three/webgpu';
import { abs, float, max, mix, normalLocal, positionGeometry, sin, smoothstep, step, time, uniform, uv, varying, vec2, vec3 } from 'three/tsl';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import type { Simulation } from '../sim/simulation';
import type { F, V3 } from './light';

const LONG = 7.2, WIDE = 2.7, NX = 3, NZ = 9;
/** Где остановиться: карман на асфальте и метка над пассажиром или над местом. */
export class StopView {
  readonly group = new THREE.Group();
  private readonly pocket: THREE.Mesh<THREE.PlaneGeometry>;
  private readonly pin: THREE.Mesh;
  private readonly near = uniform(0);
  private readonly sim: Simulation;
  private shownX = 1e9;
  private shownZ = 1e9;
  private bob = 0;

  constructor(sim: Simulation, exposure: F) {
    this.sim = sim;
    const sun = vec3(1, 0.56, 0.1), paint = new THREE.MeshBasicNodeMaterial({ transparent: true, depthWrite: false });
    // Рамка со скруглёнными углами и бегущие уголки: куда встать носом.
    const q = varying(uv()).sub(0.5).mul(vec2(WIDE, LONG)), a = abs(q).sub(vec2(WIDE / 2 - 0.5, LONG / 2 - 0.5)), d = max(a, 0).length().add(max(a.x, a.y).min(0)).sub(0.42);
    const line = smoothstep(0.075, 0.05, abs(d)), inside = step(d, float(0)), chevron = smoothstep(0.55, 0.62, sin(q.y.sub(abs(q.x).mul(0.9)).mul(2.6).sub(time.mul(3.2)))).mul(smoothstep(0.75, 0.5, abs(q.x)));
    paint.colorNode = sun.div(exposure).mul(0.9);
    paint.opacityNode = line.mul(0.95).add(inside.mul(chevron.mul(0.5).add(0.1).add(this.near.mul(0.2))));
    paint.polygonOffset = true; paint.polygonOffsetFactor = -4; paint.polygonOffsetUnits = -4;
    this.pocket = new THREE.Mesh(new THREE.PlaneGeometry(WIDE, LONG, NX - 1, NZ - 1), paint);
    this.pocket.frustumCulled = false; this.pocket.renderOrder = 3;

    // Метка: капля остриём вниз с тёмной точкой.
    const drop = mergeGeometries([new THREE.SphereGeometry(0.3, 24, 14, 0, Math.PI * 2, 0, Math.PI * 0.62).translate(0, 0.66, 0), new THREE.CylinderGeometry(0.279, 0.012, 0.55, 24, 1, true).translate(0, 0.275, 0)])!;
    const body = new THREE.MeshBasicNodeMaterial({ fog: false }), n = normalLocal as unknown as V3, p = positionGeometry, dot = step(vec2(p.x, p.y.sub(0.66)).length(), float(0.12));
    body.colorNode = mix(sun, vec3(0.03, 0.04, 0.05), dot).mul(n.y.mul(0.22).add(0.86)).div(exposure);
    this.pin = new THREE.Mesh(drop, body);
    this.pin.frustumCulled = false;
    this.group.add(this.pocket, this.pin);
    this.group.visible = false;
  }

  /** Карман ложится по уклону дороги. */
  private lay(x: number, z: number, yaw: number): void {
    const at = this.pocket.geometry.getAttribute('position') as THREE.BufferAttribute, s = Math.sin(yaw), c = Math.cos(yaw), { model } = this.sim;
    for (let i = 0; i < NZ; i++) for (let j = 0; j < NX; j++) {
      const l = (0.5 - i / (NZ - 1)) * LONG, w = (j / (NX - 1) - 0.5) * WIDE, px = x + s * l - c * w, pz = z + c * l + s * w;
      at.setXYZ(i * NX + j, px, model.heightAt(px, pz) + 0.035, pz);
    }
    at.needsUpdate = true;
  }

  update(dt: number, camera: THREE.Camera): void {
    const { taxi } = this.sim, t = taxi?.target ?? null;
    this.group.visible = t !== null && taxi!.phase !== 'boarding';
    if (!t || !this.group.visible) { this.shownX = 1e9; return; }
    if (t.x !== this.shownX || t.z !== this.shownZ) { this.shownX = t.x; this.shownZ = t.z; this.lay(t.x, t.z, t.yaw); }
    this.near.value += ((taxi!.near ? 1 : 0) - this.near.value) * Math.min(1, dt * 6);
    this.bob += dt;
    const ride = taxi!.phase === 'ride', p = taxi!.job!.person, x = ride ? t.x : p?.x ?? t.px, z = ride ? t.z : p?.z ?? t.pz, c = camera.position, d = Math.hypot(x - c.x, z - c.z);
    // Издалека метка крупнее, иначе её не найти среди машин.
    const k = Math.min(4.2, Math.max(0.8, d / 26));
    this.pin.position.set(x, this.sim.model.heightAt(x, z) + (ride ? 2.2 : 2.35) + Math.sin(this.bob * 2.4) * 0.08 * k, z);
    this.pin.scale.setScalar(k);
    this.pin.rotation.y = Math.atan2(c.x - x, c.z - z);
    this.pin.visible = d < 700;
  }
}
