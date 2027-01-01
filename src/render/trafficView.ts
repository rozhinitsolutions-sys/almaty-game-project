import * as THREE from 'three/webgpu';
import { lampZ } from '../world/carShapes';
import { attribute, max as larger } from 'three/tsl';
import type { F } from './light';
import { CONFIG } from '../config';
import { POSE, type Parked } from '../sim/parked';
import type { Traffic } from '../sim/traffic';
import { TILE } from '../world/format';
import { RARE } from '../world/kindSpecs';
import type { PackedMesh } from '../world/models';
import { CAR_SHAPES, carMaterial, contactMaterial, glassMaterial, packedGeometry, paintOf } from './cars';
import { rimOf, RIMS, wheelGeometry, wheelMaterial } from './wheels';
import type { Glows } from './glow';
import type { StreetLight } from './streetLight';

const LOD = [30, 95] as const, PARKED_LOD = [17, 60] as const, WHEELS_FAR = 150, STRIDE = 7, NEAR = 48;
const { kinds } = CONFIG.traffic;

/** Колёс одного рисунка вблизи, не больше. */
const RIM_MAX = 96;
function pool(g: THREE.BufferGeometry, m: THREE.Material, max: number, cast: boolean): THREE.InstancedMesh {
  const mesh = new THREE.InstancedMesh(g, m, max);
  mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  mesh.castShadow = cast; mesh.receiveShadow = true; mesh.frustumCulled = false; mesh.count = 0; mesh.visible = false;
  return mesh;
}

/** Чужие машины: по одному вызову отрисовки на модель и детализацию. */
export class TrafficView {
  readonly group = new THREE.Group();
  private readonly bodies: { mesh: THREE.InstancedMesh; paint: THREE.InstancedBufferAttribute; lamp: THREE.InstancedBufferAttribute }[][] = [];
  private readonly glass: THREE.InstancedMesh[] = [];
  /** Водители отдельно: в припаркованных машинах никого нет. */
  private readonly drivers: { mesh: THREE.InstancedMesh; paint: THREE.InstancedBufferAttribute; lamp: THREE.InstancedBufferAttribute }[] = [];
  /** Случайное число машины для стекла: дворники у всех ходят вразнобой. */
  private readonly seeds: THREE.InstancedBufferAttribute[] = [];
  /** Вблизи у каждого рисунка диска своя сетка, вдали одна на всех. */
  private readonly wheels: THREE.InstancedMesh[];
  private readonly rims = CAR_SHAPES.map((c) => Math.max(0, (RIMS as readonly string[]).indexOf(rimOf(c.id))));
  private readonly contact: THREE.InstancedMesh;
  private readonly traffic: Traffic;
  private readonly parked: Parked | null;
  private readonly prev: Float32Array;
  private readonly cur: Float32Array;
  private readonly m = new THREE.Matrix4();
  private readonly w = new THREE.Matrix4();
  private readonly p = new THREE.Vector3();
  private readonly q = new THREE.Quaternion();
  private readonly q2 = new THREE.Quaternion();
  private readonly e = new THREE.Euler();
  private readonly s = new THREE.Vector3(1, 1, 1);
  private readonly paint = new THREE.Color();

  constructor(traffic: Traffic, parked: Parked | null, models: Map<string, PackedMesh>, noise: THREE.Texture) {
    this.traffic = traffic;
    this.parked = parked;
    const max = traffic.cars.length, all = max + CONFIG.parked.max;
    this.prev = new Float32Array(max * STRIDE);
    this.cur = new Float32Array(max * STRIDE).fill(1e9);
    const lamp = attribute<'vec4'>('iLamp', 'vec4'), paint = attribute<'vec4'>('iPaint', 'vec4');
    kinds.forEach((_, k) => {
      // У спорткара свой рисунок: src/render/showcar.ts.
      if (k === RARE) return;
      const c = CAR_SHAPES[k]!;
      const inputs = { paint: paint.rgb, seed: paint.a, brake: larger(lamp.x, 0) as unknown as F, snow: larger(lamp.x.negate(), 0) as unknown as F, left: lamp.y, right: lamp.z, head: lamp.w }, near = carMaterial(c, noise, inputs, true), mat = carMaterial(c, noise, inputs, false);
      const panes = packedGeometry(models.get(`${c.id}g`)!), seeds = this.seeds[k] = new THREE.InstancedBufferAttribute(new Float32Array(NEAR), 1).setUsage(THREE.DynamicDrawUsage) as THREE.InstancedBufferAttribute;
      panes.setAttribute('iSeed', seeds);
      this.glass[k] = pool(panes, glassMaterial(c, noise, undefined, false, attribute<'float'>('iSeed', 'float') as unknown as F), NEAR, false);
      this.glass[k]!.renderOrder = 5;
      this.group.add(this.glass[k]!);
      const make = (part: string, mat: THREE.Material, all: number, cast: boolean) => {
        const g = packedGeometry(models.get(`${c.id}${part}`)!);
        const a = new THREE.InstancedBufferAttribute(new Float32Array(all * 4), 4).setUsage(THREE.DynamicDrawUsage) as THREE.InstancedBufferAttribute, b = new THREE.InstancedBufferAttribute(new Float32Array(all * 4), 4).setUsage(THREE.DynamicDrawUsage) as THREE.InstancedBufferAttribute;
        g.setAttribute('iPaint', a); g.setAttribute('iLamp', b);
        const mesh = pool(g, mat, all, cast);
        this.group.add(mesh);
        return { mesh, paint: a, lamp: b };
      };
      this.bodies[k] = [0, 1, 2].map((lod) => make(String(lod), lod ? mat : near, all, lod < 2));
      this.drivers[k] = make('d', near, NEAR, false);
    });
    const wm = wheelMaterial(noise);
    this.wheels = [...RIMS.map((r) => pool(wheelGeometry(1, r), wm, RIM_MAX, true)), pool(wheelGeometry(0), wm, all * 4, false)];
    this.contact = pool(new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2), contactMaterial(), all, false);
    this.contact.renderOrder = 1;
    this.group.add(...this.wheels, this.contact);
  }

  /** После каждого шага симуляции: прошлое и текущее положение для интерполяции. */
  step(): void {
    const { prev, cur } = this;
    prev.set(cur);
    for (const c of this.traffic.cars) {
      const o = c.id * STRIDE;
      if (!c.on) { cur[o] = 1e9; continue; }
      const jump = Math.abs(cur[o]! - c.x) + Math.abs(cur[o + 2]! - c.z) > 6;
      cur[o] = c.x; cur[o + 1] = c.y; cur[o + 2] = c.z; cur[o + 3] = c.q.x; cur[o + 4] = c.q.y; cur[o + 5] = c.q.z; cur[o + 6] = c.q.w;
      if (jump) for (let k = 0; k < STRIDE; k++) prev[o + k] = cur[o + k]!;
    }
  }

  /** В салоне есть зеркала: машины позади тоже нужны. */
  behind = false;
  update(alpha: number, camera: THREE.Camera, night: number, glows: Glows, light: StreetLight): void {
    const { prev, cur, m, w, p, q, q2, s, e } = this;
    for (const b of this.bodies) for (const l of b) l.mesh.count = 0;
    for (const g of this.glass) g.count = 0;
    for (const d of this.drivers) d.mesh.count = 0;
    for (const r of this.wheels) r.count = 0;
    this.contact.count = 0;
    const cam = camera.position, f = camera.matrixWorld.elements, fx = -f[8]!, fz = -f[10]!;
    const lights = night > 0.25 ? 1 : 0, t = this.traffic.time;
    for (const c of this.traffic.cars) {
      const o = c.id * STRIDE;
      if (!c.on || cur[o]! > 1e8) continue;
      p.set(prev[o]! + (cur[o]! - prev[o]!) * alpha, prev[o + 1]! + (cur[o + 1]! - prev[o + 1]!) * alpha, prev[o + 2]! + (cur[o + 2]! - prev[o + 2]!) * alpha);
      q.set(prev[o + 3]!, prev[o + 4]!, prev[o + 5]!, prev[o + 6]!).slerp(q2.set(cur[o + 3]!, cur[o + 4]!, cur[o + 5]!, cur[o + 6]!), alpha);
      const dx = p.x - cam.x, dz = p.z - cam.z, d = Math.hypot(dx, dz), ahead = dx * fx + dz * fz;
      const shape = CAR_SHAPES[c.kind]!, k = kinds[c.kind]!;
      const sin = Math.sin(c.yaw), cos = Math.cos(c.yaw);
      if (lights && c.mode === 0) light.beam(p.x, p.z, sin, cos, k.length / 2);
      // За спиной камеры машину видно только по тени.
      if (d > 26 && ahead < -8 && !(this.behind && d < CONFIG.render.mirrors.cars && ahead < d * -0.55)) continue;
      m.compose(p, q, s);
      const g = this.glass[c.kind]!, close = d < LOD[0] && g.count < NEAR;
      if (close) { this.seeds[c.kind]!.setX(g.count, (c.id * 0.381) % 1); g.setMatrixAt(g.count++, m); }
      const b = this.bodies[c.kind]![close ? 0 : d < LOD[1] ? 1 : 2]!, i = b.mesh.count++;
      b.mesh.setMatrixAt(i, m);
      this.paint.set(paintOf(c.colour, c.kind));
      if (close) { const v = this.drivers[c.kind]!, n = v.mesh.count++; v.mesh.setMatrixAt(n, m); v.paint.setXYZW(n, this.paint.r, this.paint.g, this.paint.b, (c.colour * 0.137) % 1); v.lamp.setXYZW(n, 0, 0, 0, 0); }
      b.paint.setXYZW(i, this.paint.r, this.paint.g, this.paint.b, (c.colour * 0.137) % 1);
      const flash = (t * 1.45 + c.id * 0.37) % 1 < 0.55 ? 1 : 0, left = c.blink > 0 || c.hazard ? flash : 0, right = c.blink < 0 || c.hazard ? flash : 0;
      // Снег на крыше: у части едущих его остатки, у стоящих целая шапка.
      b.lamp.setXYZW(i, c.brake ? 1 : c.colour % 3 ? 0 : -0.55, left, right, lights);
      if (d < 220 && c.mode === 0) { w.makeScale(k.width * 1.22, 1, k.length * 1.13).setPosition(0, 0.03, 0).premultiply(m); this.contact.setMatrixAt(this.contact.count++, w); }
      if (d < WHEELS_FAR) {
        const rim = this.wheels[this.rims[c.kind]!]!, mesh = d < 26 && rim.count <= RIM_MAX - 4 ? rim : this.wheels[RIMS.length]!, track = shape.front[3]![0] - 0.115;
        for (let n = 0; n < 4; n++) {
          const front = n < 2;
          e.set(c.spin, front ? c.steer : 0, 0, 'YXZ');
          w.makeRotationFromEuler(e); w.scale(this.w0.setScalar(shape.wheel)); w.setPosition(n % 2 ? track : -track, shape.wheel, shape.axles[front ? 0 : 1]);
          mesh.setMatrixAt(mesh.count++, w.premultiply(m));
        }
      }
      if (lights || c.brake) {
        // Со стороны, обращённой к камере, видны либо фары, либо фонари.
        const facing = -(dx * sin + dz * cos);
        const list = facing > 0 ? shape.head : shape.tail, along = Math.abs(facing) / (d || 1);
        if (facing > 0 && !lights) continue;
        let lx = 0, ly = 0; for (const v of list) { lx += v[0] / list.length; ly += v[1] / list.length; }
        const end = facing > 0 ? lampZ(shape, lx, 1) + 0.05 : lampZ(shape, lx, -1) - 0.05;
        const power = facing > 0 ? along ** 3 * night * 1.5 : along * (c.brake ? 0.55 + night * 0.35 : night * 0.35);
        for (const side of [1, -1]) {
          const gx = p.x + sin * end + cos * lx * side, gz = p.z + cos * end - sin * lx * side;
          if (facing > 0) glows.add(gx, p.y + ly, gz, 0.55 + d * 0.012, 1, 0.93, 0.78, power); else glows.add(gx, p.y + ly, gz, 0.4 + d * 0.006, 1, 0.07, 0.03, power);
        }
      }
    }
    if (this.parked) this.still(this.parked, alpha, cam, fx, fz);
    for (const l of this.bodies) for (const b of l) flush(b.mesh, b.paint, b.lamp);
    for (const v of this.drivers) flush(v.mesh, v.paint, v.lamp);
    for (let k = 0; k < RARE; k++) flush(this.glass[k]!, this.seeds[k]!);
    for (const r of this.wheels) flush(r);
    flush(this.contact);
  }
  private readonly w0 = new THREE.Vector3();

  /** Припаркованные: те же модели, но без огней, и подробность нужна ближе. */
  private still(parked: Parked, alpha: number, cam: THREE.Vector3, fx: number, fz: number): void {
    const { m, w, p, q, q2, s, e } = this, far = CONFIG.parked.view;
    let left = CONFIG.parked.max;
    // Два прохода: ближние важнее, если машин больше предела.
    for (let pass = 0; pass < 2; pass++) for (const t of parked.tiles) {
      const tx = Math.max(t.tx * TILE - cam.x, 0, cam.x - (t.tx + 1) * TILE), tz = Math.max(t.tz * TILE - cam.z, 0, cam.z - (t.tz + 1) * TILE);
      if (tx * tx + tz * tz > far * far) continue;
      for (let i = 0; i < t.n && left > 0; i++) {
        const o = i * POSE, a = t.prev, b = t.pose, dx = b[o]! - cam.x, dz = b[o + 2]! - cam.z, d2 = dx * dx + dz * dz;
        if (t.gone[i] || t.kind[i] === RARE || d2 > far * far || (d2 < 95 * 95) === (pass > 0)) continue;
        const ahead = dx * fx + dz * fz, d = Math.sqrt(d2);
        // Вне поля зрения и слишком далеко, чтобы бросить тень в кадр.
        if (d > 16 && ahead < d * 0.35 && !(this.behind && d < CONFIG.render.mirrors.cars * 0.6 && ahead < d * -0.55)) continue;
        p.set(a[o]! + (b[o]! - a[o]!) * alpha, a[o + 1]! + (b[o + 1]! - a[o + 1]!) * alpha, a[o + 2]! + (b[o + 2]! - a[o + 2]!) * alpha);
        q.set(a[o + 3]!, a[o + 4]!, a[o + 5]!, a[o + 6]!);
        if (t.body[i]! >= 0) q.slerp(q2.set(b[o + 3]!, b[o + 4]!, b[o + 5]!, b[o + 6]!), alpha);
        m.compose(p, q, s);
        left--;
        const kind = t.kind[i]!, shape = CAR_SHAPES[kind]!, k = kinds[kind]!, g = this.glass[kind]!, close = d < PARKED_LOD[0] && g.count < NEAR;
        if (close) { this.seeds[kind]!.setX(g.count, (t.colour[i]! * 0.137) % 1); g.setMatrixAt(g.count++, m); }
        const body = this.bodies[kind]![close ? 0 : d < PARKED_LOD[1] ? 1 : 2]!, n = body.mesh.count++;
        body.mesh.setMatrixAt(n, m);
        this.paint.set(paintOf(t.colour[i]!, t.kind[i]!));
        body.paint.setXYZW(n, this.paint.r, this.paint.g, this.paint.b, (t.colour[i]! * 0.137) % 1);
        body.lamp.setXYZW(n, -1, 0, 0, 0);
        w.makeScale(k.width * 1.22, 1, k.length * 1.13).setPosition(0, 0.03, 0).premultiply(m); this.contact.setMatrixAt(this.contact.count++, w);
        if (d > 90) continue;
        const rim = this.wheels[this.rims[kind]!]!, mesh = d < 17 && rim.count <= RIM_MAX - 4 ? rim : this.wheels[RIMS.length]!, track = shape.front[3]![0] - 0.115;
        for (let c = 0; c < 4; c++) {
          e.set(t.colour[i]! % 6, 0, 0, 'YXZ');
          w.makeRotationFromEuler(e); w.scale(this.w0.setScalar(shape.wheel)); w.setPosition(c % 2 ? track : -track, shape.wheel, shape.axles[c < 2 ? 0 : 1]);
          mesh.setMatrixAt(mesh.count++, w.premultiply(m));
        }
      }
    }
  }
}

/** Отправляет в видеопамять только занятую часть пула. */
export function flush(mesh: THREE.InstancedMesh, ...more: THREE.InstancedBufferAttribute[]): void {
  mesh.visible = mesh.count > 0;
  if (!mesh.count) return;
  for (const a of [mesh.instanceMatrix, ...more]) { a.clearUpdateRanges(); a.addUpdateRange(0, mesh.count * a.itemSize); a.needsUpdate = true; }
}
