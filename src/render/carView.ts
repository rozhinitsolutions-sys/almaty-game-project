import * as THREE from 'three/webgpu';
import { float, uniform, vec3 } from 'three/tsl';
import type { CarSpec } from '../config';
import type { Car } from '../sim/car';
import { CAR_SHAPES, type CarShape, lampZ } from '../world/carShapes';
import type { PackedMesh } from '../world/models';
import { carMaterial, contactMaterial, type DoorInputs, glassMaterial, packedGeometry } from './cars';
import { caliperGeometry, rimOf, wheelGeometry, wheelMaterial } from './wheels';
import { Cockpit, type Panel } from './cockpit';
import type { Helm } from './helm';
import type { Glows } from './glow';
import { showParts } from './showcar';
import { SHOW } from '../world/showcar';
import { doorsOf } from '../world/carDoors';
import type { F, V3, V4 } from './light';
import type { StreetLight } from './streetLight';

/** Кузов одной из машин игрока со всем, что к нему прикреплено. */
interface Suit { shape: CarShape; group: THREE.Group; driver: THREE.Mesh; /** Насколько кресло впереди простой фигуры, м. */ ahead?: number; /** Подробный салон: строится для машины игрока. */ salon?: Cockpit; /** Створка с её стеклом. */ leaf: THREE.Group; /** У модели с отдельными дверями: левая и правая. */ doors?: readonly [THREE.Group, THREE.Group]; tread?: THREE.Material; wheel: THREE.BufferGeometry; /** Фары и фонари: вбок, вверх, вперёд. */ head: readonly [number, number, number]; tail: readonly [number, number, number] }
const middle = (p: readonly (readonly [number, number])[], x: number, y: number): readonly [number, number] => (p.length ? [p.reduce((s, q) => s + q[0], 0) / p.length, p.reduce((s, q) => s + q[1], 0) / p.length] : [x, y]);

const AXIS = new THREE.Vector3(1, 0, 0);
const ONE = new THREE.Vector3(1, 1, 1);
/** Проблесковая балка на крыше: слева синяя, справа красная. */
function lightBar(flash: { left: F; right: F }): THREE.Group {
  const g = new THREE.Group(), Y = 1.425, Z = -0.36, base = new THREE.Mesh(new THREE.BoxGeometry(1.16, 0.05, 0.24).translate(0, Y + 0.025, Z), new THREE.MeshStandardNodeMaterial({ color: 0x0c0d0f, roughness: 0.6 }));
  g.add(base);
  for (const [s, r, green, b, on] of [[1, 0.02, 0.12, 1, flash.left], [-1, 1, 0.03, 0.02, flash.right]] as const) {
    const mat = new THREE.MeshStandardNodeMaterial({ color: new THREE.Color(r * 0.3, green * 0.3, b * 0.3), roughness: 0.15 });
    mat.emissiveNode = vec3(r, green, b).mul(on.mul(9).add(0.05));
    const lens = new THREE.Mesh(new THREE.BoxGeometry(0.46, 0.085, 0.2).translate(s * 0.31, Y + 0.09, Z), mat);
    lens.castShadow = true;
    g.add(lens);
  }
  return g;
}

/** Что нужно знать о машине, чтобы её нарисовать: своя или друга по сети. */
type V3Like = { readonly x: number; readonly y: number; readonly z: number };
export type Drawn = Pick<Car, 'spec' | 'yaw' | 'roll' | 'pitch' | 'steerAngle' | 'grounded' | 'brake' | 'handbrake' | 'reversing'> & { readonly dents: Float32Array } & { readonly pos: V3Like; readonly prevPos: V3Like; readonly rot: V3Like & { readonly w: number }; readonly prevRot: V3Like & { readonly w: number }; readonly wheels: readonly { readonly lx: number; readonly lz: number; readonly front: boolean; readonly drop: number; readonly spin: number }[] };

/** Машина игрока: кузов качается на подвеске, колёса ходят отдельно. */
export class CarView {
  readonly group = new THREE.Group();
  /** Сглаженное положение для камеры и света. */
  readonly position = new THREE.Vector3();
  readonly quaternion = new THREE.Quaternion();
  private readonly shell = new THREE.Group();
  private readonly wheels: { pivot: THREE.Group; mesh: THREE.Mesh; brake: THREE.Mesh }[] = [];
  private readonly lamps = { brake: uniform(0), left: uniform(0), right: uniform(0), head: uniform(0), reverse: uniform(0) };
  /** Битость на экране догоняет настоящую за мгновение: кузов мнётся, а не щёлкает. */
  private readonly hurt = uniform(new THREE.Vector4());
  private readonly aim = new THREE.Vector4();
  /** Открытая дверь: одна на машину, пассажирская или водительская. */
  private readonly gate = { side: uniform(1), row: uniform(0), on: uniform(0) };
  private pulse = 9;
  private away = true;
  private readonly suits = new Map<string, Suit>();
  private suit!: Suit;
  private readonly paint = uniform(new THREE.Color(0x66140f));
  private readonly models: Map<string, PackedMesh>;
  private readonly noise: THREE.Texture;
  private readonly contact: THREE.Mesh;
  private readonly q2 = new THREE.Quaternion();
  private readonly p2 = new THREE.Vector3();
  private readonly car: Drawn;
  /** Проблесковые огни патруля. */
  private readonly sign: THREE.Object3D | null;
  private readonly patrol: boolean;
  private readonly rich: boolean;
  private readonly within = uniform(0);
  private readonly flash = { left: uniform(0), right: uniform(0) };
  private clock = 0;
  /** За рулём настоящий герой: простая фигура водителя не нужна. */
  hero = false;
  private readonly m = new THREE.Matrix4();
  private readonly m2 = new THREE.Matrix4();
  private roll = 0;
  private pitch = 0;

  constructor(car: Drawn, models: Map<string, PackedMesh>, noise: THREE.Texture, patrol = false, rich = false) {
    this.car = car; this.rich = rich; this.models = models; this.noise = noise; this.patrol = patrol;
    this.sign = patrol ? lightBar(this.flash as unknown as { left: F; right: F }) : null;
    if (patrol) this.color(0xd9dbdc);
    this.contact = new THREE.Mesh(new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2), contactMaterial());
    this.contact.renderOrder = 2;
    this.group.add(this.shell, this.contact);
    const wheelMat = (this.rubber = wheelMaterial(noise)), caliper = caliperGeometry();
    for (let i = 0; i < 4; i++) {
      const pivot = new THREE.Group(), mesh = new THREE.Mesh(new THREE.BufferGeometry(), wheelMat);
      mesh.castShadow = mesh.receiveShadow = true;
      const brake = new THREE.Mesh(caliper, wheelMat); brake.receiveShadow = true;
      pivot.add(mesh, brake);
      this.group.add(pivot);
      this.wheels.push({ pivot, mesh, brake });
    }
    this.wear();
  }

  /** Цвет кузова. */
  color(hex: number): void { this.paint.value.setHex(hex); }

  /** Мигают ли аварийные огни: сработала сигнализация. */
  hazard = false;
  /** Готовит кузов заранее. Возвращает новую группу, если такого ещё не было. */
  prepare(id: string): THREE.Group | null { if (this.suits.has(id)) return null; return this.dress(id).group; }
  private show: Map<string, PackedMesh> | null = null;
  /** Подробный спорткар загрузился: простой кузов ему больше не нужен. Возвращает новую группу для подготовки. */
  upgrade(models: Map<string, PackedMesh>): THREE.Group {
    this.show = models; this.suits.delete('coupe');
    const { group } = this.dress('coupe');
    if (this.car.spec.look.shape === 'coupe') this.worn = null;
    return group;
  }
  /** То же для машины друга: кузов собирается, только когда понадобится. */
  lend(models: Map<string, PackedMesh>): void { this.show = models; this.suits.delete('coupe'); if (this.car.spec.look.shape === 'coupe') this.worn = null; }
  outfit(id: string): THREE.Group { return this.dress(id).group; }
  private luxury(models: Map<string, PackedMesh>, plain: THREE.Mesh, shape: CarShape): Suit {
    const parts = showParts(models, this.noise, { paint: this.paint as unknown as V3, seed: float(0.004) as unknown as F, ...this.lamps, within: this.within, hurt: this.hurt } as never), group = new THREE.Group();
    // Руль у этой машины посередине.
    plain.position.set(SHOW.driver[0], SHOW.driver[1], SHOW.driver[2]);
    group.add(...parts.body, ...parts.doors, plain);
    return { shape, group, driver: plain, ahead: 0.24, leaf: new THREE.Group(), doors: parts.doors, tread: parts.tread, wheel: parts.wheel, head: SHOW.head, tail: SHOW.tail };
  }
  private dress(id: string): Suit {
    let suit = this.suits.get(id);
    if (!suit) {
      const shape = CAR_SHAPES.find((c) => c.id === id)!, { models, noise } = this, classic = shape.id === 'classic', zs = shape.side.map((p) => p[0]), part = (n: string) => packedGeometry(models.get(shape.id + n)!);
      const gate = this.gate as unknown as DoorInputs, inputs = { paint: this.paint as unknown as V3, seed: float(this.patrol ? 0.0112 : 0.004) as unknown as F, ...this.lamps, patrol: this.patrol, ...(this.patrol ? {} : { hurt: this.hurt as unknown as V4 }) }, hurt = this.patrol ? null : this.hurt as unknown as V4, body = part('0'), panes = part('g'), leaf = new THREE.Group();
      const mat = carMaterial(shape, noise, inputs, true, gate, false, this.within as unknown as F), group = new THREE.Group(), glass = new THREE.Mesh(panes, glassMaterial(shape, noise, gate, false, undefined, hurt)), driver = new THREE.Mesh(part('d'), mat);
      if (id === 'coupe' && this.show) { driver.castShadow = driver.receiveShadow = true; suit = this.luxury(this.show, driver, shape); if (this.rich) this.furnish(suit); this.suits.set(id, suit); return suit; }
      glass.renderOrder = 5;
      for (const m of [new THREE.Mesh(body, mat), driver, glass]) { m.castShadow = m !== glass; m.receiveShadow = true; group.add(m); }
      if (!this.patrol) {
        const skin = new THREE.Mesh(body, carMaterial(shape, noise, inputs, true, gate, true, this.within as unknown as F)), pane = new THREE.Mesh(panes, glassMaterial(shape, noise, gate, true, undefined, hurt));
        skin.castShadow = skin.receiveShadow = true; pane.renderOrder = 5;
        leaf.add(skin, pane); leaf.visible = false; group.add(leaf);
      }
      const [hx, hy] = middle(shape.head, 0.51, 0.675), [tx, ty] = middle(shape.tail, 0.53, 0.715);
      suit = { shape, group, driver, leaf, wheel: wheelGeometry(1, rimOf(id)), head: [hx, hy, classic ? Math.max(...zs) + 0.03 : lampZ(shape, hx, 1) + 0.05], tail: [tx, ty, classic ? Math.min(...zs) - 0.04 : lampZ(shape, tx, -1) - 0.05] };
      if (this.rich) this.furnish(suit);
      this.suits.set(id, suit);
    }
    return suit;
  }

  private furnish(suit: Suit): Cockpit { const s = new Cockpit(suit.shape, this.noise, this.paint as unknown as V3, suit.doors ? this.show : null); s.group.visible = false; suit.group.add(s.group); suit.salon = s; return s; }
  /** Камера в салоне: простые детали прячутся, подробные видны, приборы идут. null — камера снаружи. */
  indoors(p: Panel | null, dark: number, dt: number): void {
    const { suit } = this, on = p !== null;
    this.within.value = on ? 1 : 0;
    const s = suit.salon ?? (on ? this.furnish(suit) : null);
    if (s) { s.group.visible = on; if (p) s.update(p, dark, dt); }
  }
  /** Салон, если камера в нём. */
  get cabin(): Cockpit | null { const s = this.suit.salon; return s?.group.visible ? s : null; }
  /** Глаза водителя в мире. */
  eyes(out: THREE.Vector3): void { const f = (this.suit.salon ?? this.furnish(this.suit)).fit; out.copy(f.eye); out.y -= this.car.spec.rideHeight; out.applyEuler(this.shell.rotation).applyQuaternion(this.quaternion).add(this.position); }
  /** Куда ложатся кисти: левая и правая, точки в мире. Запястье ниже и снаружи обода, при перехвате кисть отходит к водителю. */
  grips(out: Float32Array, helm: Helm): void {
    const f = (this.suit.salon ?? this.furnish(this.suit)).fit, v = this.p2;
    for (const h of helm.hands) {
      const i = h.side > 0 ? 0 : 3, a = h.at, x = Math.sin(a) * 0.182, y = Math.cos(a) * 0.182;
      v.set(x + h.side * 0.045, y - 0.045, -0.06 - helm.off(h)).applyAxisAngle(AXIS, f.tilt).add(f.wheel); v.y -= this.car.spec.rideHeight;
      v.applyEuler(this.shell.rotation).applyQuaternion(this.quaternion).add(this.position); out[i] = v.x; out[i + 1] = v.y; out[i + 2] = v.z;
    }
  }
  /** Кузов той машины, на которой игрок сейчас. */
  private wear(): void {
    const { spec } = this.car, { look } = spec, suit = this.dress(look.shape);
    this.shell.clear();
    this.suit = suit; this.worn = spec;
    suit.group.position.y = -spec.rideHeight;
    this.sign?.position.set(0, look.sign[0] - 1.425 - spec.rideHeight, look.sign[1] + 0.36);
    this.shell.add(suit.group); if (this.sign) this.shell.add(this.sign);
    this.contact.position.y = 0.035 - spec.rideHeight;
    this.contact.scale.set(spec.halfSize.x * 2.5, 1, spec.halfSize.z * 2.23);
    this.wheels.forEach((v, i) => { const w = this.car.wheels[i]!; v.mesh.geometry = suit.wheel; v.mesh.material = suit.tread ?? this.rubber; v.mesh.scale.setScalar(spec.wheelRadius); v.brake.scale.setScalar(spec.wheelRadius); v.brake.visible = !suit.tread && rimOf(suit.shape.id) !== 'steel'; v.pivot.position.set(w.lx, 0.1 - w.drop, w.lz); });
  }
  private readonly rubber: THREE.Material;
  private wink = 0;
  private worn: CarSpec | null = null;

  /** Где сидит пассажир: матрица 3×4 строками. side: 1 слева, −1 справа. */
  seat(side: number, out: Float32Array): void {
    const e = this.m.compose(this.position, this.quaternion, ONE).multiply(this.m2.makeRotationFromEuler(this.shell.rotation)).elements;
    const { look, rideHeight } = this.car.spec, [sx, sy, z] = look.seat, x = sx > 0 ? side * sx : sx, y = sy - rideHeight;
    for (let r = 0; r < 3; r++) { out[r * 4] = e[r]!; out[r * 4 + 1] = e[r + 4]!; out[r * 4 + 2] = e[r + 8]!; out[r * 4 + 3] = e[r]! * x + e[r + 4]! * y + e[r + 8]! * z + e[r + 12]!; }
  }
  /** Где сидит водитель: макушкой там же, где у простой фигуры, поэтому никто не упирается в крышу. sitting — от таза до макушки, м. */
  driverSeat(out: Float32Array, sitting: number): void {
    const { driver } = this.suit, g = driver.geometry; if (!g.boundingBox) g.computeBoundingBox();
    const b = g.boundingBox!, p = driver.position, x = (b.min.x + b.max.x) / 2 + p.x, y = b.max.y + p.y - sitting - this.car.spec.rideHeight, z = b.min.z + p.z + 0.16 + (this.suit.ahead ?? 0);
    const e = this.m.compose(this.position, this.quaternion, ONE).multiply(this.m2.makeRotationFromEuler(this.shell.rotation)).elements;
    for (let r = 0; r < 3; r++) { out[r * 4] = e[r]!; out[r * 4 + 1] = e[r + 4]!; out[r * 4 + 2] = e[r + 8]!; out[r * 4 + 3] = e[r]! * x + e[r + 4]! * y + e[r + 8]! * z + e[r + 12]!; }
  }
  /** Где сидит друг: 0 рядом с водителем, 1 сзади справа, 2 сзади слева. */
  pew(k: number, out: Float32Array, sitting: number): void {
    const { look } = this.car.spec;
    if (look.shape === 'coupe') { this.seat(-1, out); return; }
    if (k) { this.seat(k === 1 ? -1 : 1, out); if (look.seat[0] < 0 && k === 2) this.shift(out, -2 * look.seat[0]); return; }
    const g = this.suit.driver.geometry;
    this.driverSeat(out, sitting);
    this.shift(out, -(g.boundingBox!.min.x + g.boundingBox!.max.x) - 2 * this.suit.driver.position.x);
  }
  private shift(m: Float32Array, x: number): void { m[3]! += m[0]! * x; m[7]! += m[4]! * x; m[11]! += m[8]! * x; }
  /** Дверь водителя хлопает, когда он выходит или садится. */
  door(empty: boolean, dt: number): void {
    const { gate, suit } = this, { shape, leaf } = suit;
    if (empty !== this.away) { this.away = empty; this.pulse = this.clock0 ? 0 : 9; }
    this.clock0 = true; this.pulse += dt;
    const t = this.pulse, k = Math.max(0, Math.min(1, t / 0.18, (0.95 - t) / 0.35)), row = 0, at = 1;
    if (suit.doors) {
      const [hx, hz] = SHOW.hinge;
      suit.doors.forEach((d, i) => { const w = i ? -1 : 1, a = w === at ? w * -1.05 * k * k * (3 - 2 * k) : 0, s = Math.sin(a), c = Math.cos(a), x = w * hx; d.rotation.y = a; d.position.set(x - (c * x + s * hz), 0, hz - (c * hz - s * x)); });
      return;
    }
    leaf.visible = k > 0.005; gate.on.value = leaf.visible ? 1 : 0;
    if (!leaf.visible) return;
    gate.side.value = at; gate.row.value = row;
    // Поворот вокруг петли у переднего края.
    const [x, z] = doorsOf(shape)[row]!.hinge, a = at * -1.12 * k * k * (3 - 2 * k), s = Math.sin(a), c = Math.cos(a), hx = at * x;
    leaf.rotation.y = a; leaf.position.set(hx - (c * hx + s * z), 0, z - (c * z - s * hx));
  }
  private clock0 = false;

  /** Проблесковые огни: две быстрые вспышки синим, две красным. */
  blink(on: boolean, dt: number, glows: Glows): void {
    this.clock = (this.clock + dt) % 0.8;
    const t = this.clock, one = (from: number) => (t > from && t < from + 0.07) || (t > from + 0.14 && t < from + 0.21), l = on && one(0), r = on && one(0.4), { position: p } = this;
    this.flash.left.value = l ? 1 : 0; this.flash.right.value = r ? 1 : 0;
    const y = p.y + this.car.spec.look.sign[0] - this.car.spec.rideHeight + 0.09, s = Math.sin(this.car.yaw), c = Math.cos(this.car.yaw), z = this.car.spec.look.sign[1];
    if (l) glows.add(p.x + s * z + c * 0.31, y, p.z + c * z - s * 0.31, 2.4, 0.1, 0.3, 1, 0.9);
    if (r) glows.add(p.x + s * z - c * 0.31, y, p.z + c * z + s * 0.31, 2.4, 1, 0.08, 0.05, 0.9);
  }

  private lick = 0;
  /** Синие языки из-под заднего бампера, пока горит закись. */
  flames(glows: Glows, dt: number): void {
    const { car } = this, p = this.position, s = Math.sin(car.yaw), c = Math.cos(car.yaw), back = -car.spec.halfSize.z - 0.05, low = p.y - car.spec.rideHeight + 0.32;
    this.lick += dt * 40;
    for (const side of [0.42, 0.56]) for (let i = 0; i < 4; i++) { const d = back - i * (0.16 + 0.05 * Math.sin(this.lick + i)); glows.add(p.x + s * d + c * side, low, p.z + c * d - s * side, 0.32 - i * 0.05, 0.25, 0.5, 1, 0.5 - i * 0.1); }
  }

  /** lights: 0 погашены, 1 ближний, 2 дальний; empty: водитель вышел, педали отпущены. */
  update(alpha: number, dt: number, lights: number, empty: boolean, glows: Glows, light: StreetLight | null): void {
    const { car, lamps, position: p } = this;
    if (car.spec !== this.worn) this.wear();
    const { suit } = this, { rideHeight } = car.spec, { head, tail } = suit;
    p.set(car.prevPos.x, car.prevPos.y, car.prevPos.z).lerp(this.p2.set(car.pos.x, car.pos.y, car.pos.z), alpha);
    this.quaternion.set(car.prevRot.x, car.prevRot.y, car.prevRot.z, car.prevRot.w).slerp(this.q2.set(car.rot.x, car.rot.y, car.rot.z, car.rot.w), alpha);
    this.group.position.copy(p);
    this.group.quaternion.copy(this.quaternion);
    const k = 1 - Math.exp(-30 * dt);
    this.roll += (car.roll - this.roll) * k;
    this.pitch += (car.pitch - this.pitch) * k;
    this.shell.rotation.set(this.pitch, 0, this.roll);
    const d = car.dents; this.hurt.value.lerp(this.aim.set(d[0]!, d[1]!, d[2]!, d[3]!), 1 - Math.exp(-22 * dt));
    for (let i = 0; i < 4; i++) {
      const w = car.wheels[i]!, v = this.wheels[i]!, y = 0.1 - w.drop;
      v.pivot.position.y += (y - v.pivot.position.y) * k;
      v.pivot.rotation.y = w.front ? car.steerAngle : 0;
      v.mesh.rotation.x = w.spin;
    }
    this.contact.visible = car.grounded;
    suit.driver.visible = !empty && !this.hero;
    const braking = !empty && (car.brake > 0.05 || car.handbrake);
    lamps.brake.value = braking ? 1 : 0;
    lamps.head.value = Math.min(1, lights);
    lamps.left.value = lamps.right.value = this.hazard && (this.wink = (this.wink + dt) % 0.7) < 0.36 ? 1 : 0;
    lamps.reverse.value = car.reversing && !empty ? 1 : 0;
    const s = Math.sin(car.yaw), c = Math.cos(car.yaw);
    // Разбитая фара не светит: левая гаснет раньше правой.
    const shines = (v: number, side: number): boolean => v < (side > 0 ? 0.5 : 0.82);
    if (lights > 0.3 && shines(d[0]!, -1)) {
      light?.beam(p.x, p.z, s, c, 2, 1.35);
      // Дальний свет достаёт втрое дальше.
      if (lights > 1) for (const far of [15, 28]) light?.beam(p.x, p.z, s, c, far, 1.15);
      for (const side of [1, -1]) if (shines(d[0]!, side)) glows.add(p.x + s * head[2] + c * head[0] * side, p.y + head[1] - rideHeight, p.z + c * head[2] - s * head[0] * side, lights > 1 ? 1 : 0.6, 1, 0.93, 0.78, lights > 1 ? 0.8 : 0.5);
    }
    if (braking || lights > 0.3) for (const side of [1, -1]) if (shines(d[1]!, side)) glows.add(p.x + s * tail[2] + c * tail[0] * side, p.y + tail[1] - rideHeight, p.z + c * tail[2] - s * tail[0] * side, 0.42, 1, 0.07, 0.03, braking ? 0.5 : 0.22);
  }
}
