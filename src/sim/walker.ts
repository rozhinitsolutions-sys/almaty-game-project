import { CONFIG } from '../config';
import { stepOf } from '../world/gait';
import { clamp, damp, wrapAngle } from '../world/math';
import { Cycle, type CycleKind } from './cycle';
import { RAPIER, type PhysicsWorld } from './physics';

/** x вправо, z вперёд относительно камеры; yaw — куда она смотрит. */
export interface WalkInput { /** Звонок. */ ring?: boolean; x: number; z: number; run: boolean; jump: boolean; yaw: number }
export const emptyWalk = (): WalkInput => ({ x: 0, z: 0, run: false, jump: false, yaw: 0 });

const { walker: C } = CONFIG;
const HALF = C.height / 2 - C.radius;
const ALL = 0xffffffff;
/** Всё, кроме земли: свободно ли место рядом с машиной. */
const NOT_GROUND = (0xffff << 16) | 0xfffe;
const NO_SPIN = { x: 0, y: 0, z: 0, w: 1 };

/** Герой пешком: капсула, которая сама взбирается на бордюры и съезжает по склонам. */
export class Walker {
  on = false;
  /** Ступни. */
  readonly pos = { x: 0, y: 0, z: 0 };
  readonly prev = { x: 0, y: 0, z: 0 };
  readonly vel = { x: 0, y: 0, z: 0 };
  yaw = 0;
  gait = 0;
  speed = 0;
  grounded = true;
  /** 0 стоит, 1 лежит после удара машиной. */
  fall = 0;
  fallYaw = 0;
  /** Сколько ещё лежать и вставать. */
  down = 0;
  /** Сила удара для звука и тряски камеры, интерфейс обнуляет. */
  impact = 0;
  landed = 0;
  /** Велосипед или самокат под героем, 0 — пешком. */
  mount: 0 | CycleKind = 0;
  readonly cycle = new Cycle();
  /** Подъём по ходу и трава под колёсами: узнаёт симуляция. */
  slope = 0; loose = false;
  ring = false;
  /** Жмёт изо всех сил: встаёт на педали. */
  standing = false;
  /** Упал с велосипеда: его надо оставить рядом. */
  spilled = false;
  private readonly ray = new RAPIER.Ray({ x: 0, y: 0, z: 0 }, { x: 0, y: 0, z: 1 });
  private readonly body: RAPIER.RigidBody;
  private readonly collider: RAPIER.Collider;
  private readonly control: RAPIER.KinematicCharacterController;
  private readonly shape = new RAPIER.Capsule(HALF, C.radius);
  private readonly physics: PhysicsWorld;
  private readonly want = { x: 0, y: 0, z: 0 };
  private readonly at = { x: 0, y: 0, z: 0 };

  constructor(physics: PhysicsWorld) {
    this.physics = physics;
    const { world } = physics;
    this.body = world.createRigidBody(RAPIER.RigidBodyDesc.kinematicPositionBased());
    // В решателе не участвует: толкаться с машинами капсула не должна.
    this.collider = world.createCollider(RAPIER.ColliderDesc.capsule(HALF, C.radius).setCollisionGroups(0), this.body);
    this.control = world.createCharacterController(0.02);
    // В горах координаты большие, и точности чисел не хватает: с обычным зазором 0,0001 герой прилипает к полу.
    this.control.setNormalNudgeFactor(0.005);
    this.control.setUp({ x: 0, y: 1, z: 0 });
    this.control.setMaxSlopeClimbAngle((52 * Math.PI) / 180);
    this.control.setMinSlopeSlideAngle((58 * Math.PI) / 180);
    this.control.enableAutostep(0.42, 0.12, true);
    this.control.enableSnapToGround(0.4);
    this.body.setEnabled(false);
  }

  /** Свободно ли место для человека. */
  fits(x: number, y: number, z: number, ignore: RAPIER.RigidBody): boolean {
    this.at.x = x; this.at.y = y + C.height / 2 + 0.25; this.at.z = z;
    return this.physics.world.intersectionWithShape(this.at, NO_SPIN, this.shape, undefined, NOT_GROUND, this.collider, ignore) === null;
  }

  place(x: number, y: number, z: number, yaw: number): void {
    this.on = true;
    this.body.setEnabled(true);
    const { pos, prev, vel } = this;
    pos.x = prev.x = x; pos.y = prev.y = y; pos.z = prev.z = z;
    vel.x = vel.y = vel.z = 0;
    this.yaw = yaw; this.fall = this.down = this.speed = this.mount = 0; this.grounded = true;
    this.at.x = x; this.at.y = y + C.height / 2; this.at.z = z;
    this.body.setTranslation(this.at, false);
  }
  /** Сбит с ног: лежит и потом встаёт. */
  tumble(yaw: number, power: number): void { this.spill(); this.down = 2.2; this.fallYaw = yaw; this.impact = power; }
  leave(): void { this.on = false; this.mount = 0; this.body.setEnabled(false); }

  ride(kind: CycleKind): void { this.cycle.start(kind); this.mount = kind; this.vel.x = this.vel.z = 0; this.gait = 0; }
  private spill(): void { if (this.mount) { this.spilled = true; this.mount = 0; } }
  /** Свободно ли перед передним колесом. */
  private ahead(dir: number): boolean {
    const { ray, pos } = this;
    ray.origin.x = pos.x; ray.origin.y = pos.y + 0.55; ray.origin.z = pos.z; ray.dir.x = Math.sin(this.yaw) * dir; ray.dir.z = Math.cos(this.yaw) * dir;
    return this.physics.world.castRay(ray, CONFIG.cycle.nose, true, undefined, ALL, this.collider, this.body) === null;
  }
  private pedal(input: WalkInput, dt: number): void {
    const { cycle: c, vel } = this;
    this.ring = input.ring === true; this.standing = input.run && input.z > 0;
    c.step(input, this.slope, this.loose, this.grounded, dt);
    this.yaw = wrapAngle(this.yaw + c.turn); this.gait += c.pedal(dt);
    if (Math.abs(c.v) > 0.05 && !this.ahead(Math.sign(c.v))) {
      if (c.v > CONFIG.cycle.crash) { const v = c.v; vel.x = Math.sin(this.yaw) * v * 0.25; vel.z = Math.cos(this.yaw) * v * 0.25; this.tumble(this.yaw, v); return; }
      c.v = 0;
    }
    vel.x = Math.sin(this.yaw) * c.v; vel.z = Math.cos(this.yaw) * c.v;
    if (input.jump && this.grounded && Math.abs(c.v) > 1) { vel.y = C.jump * 0.62; this.grounded = false; }
  }

  update(input: WalkInput, dt: number): void {
    const { pos, prev, vel, want } = this;
    prev.x = pos.x; prev.y = pos.y; prev.z = pos.z;
    if (this.down > 0) {
      this.down -= dt;
      this.fall = this.down > 0.9 ? Math.min(1, this.fall + dt * 4) : Math.max(0, this.down / 0.9);
      const k = this.grounded ? damp(3.2, dt) : 0;
      vel.x -= vel.x * k; vel.z -= vel.z * k;
    } else if (this.mount) { this.fall = 0; this.pedal(input, dt); } else {
      this.fall = 0;
      const len = Math.hypot(input.x, input.z);
      const top = (input.run ? C.run : C.walk) * Math.min(1, len);
      const s = Math.sin(input.yaw), c = Math.cos(input.yaw);
      // Право камеры: (−cos, sin).
      const dx = len > 0.05 ? (s * input.z - c * input.x) / len : 0, dz = len > 0.05 ? (c * input.z + s * input.x) / len : 0;
      // Первый шаг быстрый: иначе у ступеньки не хватает хода, чтобы на неё взойти. Дальше разгон плавный.
      const k = damp(this.grounded ? (len > 0.05 ? C.start + 5 * clamp(1.6 - Math.hypot(vel.x, vel.z), 0, 1) : C.stop) : 1.6, dt);
      vel.x += (dx * top - vel.x) * k; vel.z += (dz * top - vel.z) * k;
      if (len > 0.05) this.yaw += wrapAngle(Math.atan2(dx, dz) - this.yaw) * damp(C.turn, dt);
      if (input.jump && this.grounded) { vel.y = C.jump; this.grounded = false; }
    }
    if (this.grounded && vel.y <= 0) vel.y = -0.3; else vel.y -= CONFIG.sim.gravity * 1.25 * dt;
    want.x = vel.x * dt; want.y = vel.y * dt; want.z = vel.z * dt;
    if (vel.y > 0) this.control.disableSnapToGround(); else this.control.enableSnapToGround(0.4);
    this.control.computeColliderMovement(this.collider, want, undefined, ALL);
    const m = this.control.computedMovement();
    const was = this.grounded, fell = vel.y;
    this.grounded = this.control.computedGrounded() && vel.y <= 0;
    if (this.grounded && !was) { this.landed = -fell; vel.y = 0; }
    pos.x += m.x; pos.y += m.y; pos.z += m.z;
    // Упёрлись в стену: дальше не разгоняемся.
    const rx = m.x / dt, rz = m.z / dt;
    if (Math.hypot(rx, Math.max(0, m.y / dt), rz) < Math.hypot(vel.x, vel.z) * 0.8) { vel.x += (rx - vel.x) * 0.5; vel.z += (rz - vel.z) * 0.5; if (this.mount && Math.hypot(rx, rz) < Math.abs(this.cycle.v) * 0.6) this.cycle.v *= 0.9; }
    this.speed = Math.hypot(rx, rz);
    if (!this.mount) this.gait += (this.speed * dt * Math.PI) / stepOf(this.speed);
    this.sync();
  }

  private sync(): void {
    this.at.x = this.pos.x; this.at.y = this.pos.y + C.height / 2; this.at.z = this.pos.z;
    this.body.setTranslation(this.at, false);
  }

  /** Машина задела: либо отодвигает, либо сбивает с ног. */
  bump(x: number, z: number, yaw: number, hx: number, hz: number, vx: number, vz: number): void {
    const dx = this.pos.x - x, dz = this.pos.z - z;
    if (dx * dx + dz * dz > (hz + 1) ** 2) return;
    const s = Math.sin(yaw), c = Math.cos(yaw), r = C.radius;
    const along = dx * s + dz * c, side = dx * c - dz * s;
    if (Math.abs(along) > hz + r || Math.abs(side) > hx + r) return;
    const end = Math.abs(along) / hz > Math.abs(side) / hx;
    const toward = end ? (vx * s + vz * c) * Math.sign(along) : (vx * c - vz * s) * Math.sign(side);
    if (toward > C.knock && this.down <= 0) {
      this.spill(); this.down = 2.6; this.fallYaw = Math.atan2(vx, vz); this.impact = toward;
      this.vel.x = vx * 0.8; this.vel.z = vz * 0.8; this.vel.y = Math.min(3.5, 1 + toward * 0.2); this.grounded = false;
      return;
    }
    const push = clamp(end ? hz + r - Math.abs(along) : hx + r - Math.abs(side), 0, 0.12);
    if (end) { this.pos.x += s * Math.sign(along) * push; this.pos.z += c * Math.sign(along) * push; } else { this.pos.x += c * Math.sign(side) * push; this.pos.z -= s * Math.sign(side) * push; }
    this.sync();
  }
}
