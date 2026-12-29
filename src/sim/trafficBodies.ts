import { CONFIG } from '../config';
import { RAPIER, type PhysicsWorld } from './physics';
import { DRIVE, LOOSE, type Traffic, type Vehicle, type Viewer } from './traffic';

const { traffic: T } = CONFIG;
/** Пока машина едет сама, её касается только подвижное (игрок и другие разбитые). После удара — всё. */
const DRIVEN = (0x0010 << 16) | 0x0008, FREE = (0x0008 << 16) | 0xffff, SKID_OFF = 0, SKID_ON = (0x0008 << 16) | 0x0001;
const CLEAR = 0.24, SLOTS = 28, RANGE = 80;

interface Slot { body: RAPIER.RigidBody; hull: RAPIER.Collider; skid: RAPIER.Collider; car: Vehicle | null; h0: number; vx: number; vy: number; vz: number; rest: number }

/** Тела для машин рядом с игроком. Дальние едут по графу и в физике не участвуют. */
export class TrafficBodies {
  private readonly slots: Slot[] = [];
  private readonly traffic: Traffic;
  private timer = 0;
  /** Сила последнего удара по чужой машине: звук читает и обнуляет. */
  crash = 0;
  /** Последняя сбитая машина: номер удара и место. */
  readonly struck = { n: 0, x: 0, z: 0 };
  private readonly v = { x: 0, y: 0, z: 0 };
  private readonly q = { x: 0, y: 0, z: 0, w: 1 };

  constructor(physics: PhysicsWorld, traffic: Traffic) {
    this.traffic = traffic;
    for (let i = 0; i < SLOTS; i++) {
      const body = physics.world.createRigidBody(RAPIER.RigidBodyDesc.dynamic().setGravityScale(0).setCanSleep(false).setTranslation(0, -200, i * 8).setCcdEnabled(false));
      const hull = physics.world.createCollider(RAPIER.ColliderDesc.cuboid(0.9, 0.6, 2.2).setMass(900).setFriction(0.25).setRestitution(0.12), body);
      const skid = physics.world.createCollider(RAPIER.ColliderDesc.cuboid(0.7, 0.12, 1.6).setMass(500).setFriction(0.05), body);
      body.setEnabled(false);
      this.slots.push({ body, hull, skid, car: null, h0: 0, vx: 0, vy: 0, vz: 0, rest: 0 });
    }
  }

  get active(): number { let n = 0; for (const s of this.slots) if (s.car) n++; return n; }

  /** До шага физики: тело догоняет место, куда его ведёт поток. */
  before(dt: number, eye: Viewer): void {
    if ((this.timer -= dt) <= 0) { this.timer = 0.2; this.assign(eye); }
    const { v } = this;
    for (const s of this.slots) {
      const c = s.car;
      if (!c) continue;
      if (!c.on) { this.free(s); continue; }
      if (c.mode === LOOSE) { this.slide(s, c, dt); continue; }
      s.body.translation(v);
      s.vx = (c.x - v.x) / dt; s.vy = (c.y + s.h0 - v.y) / dt; s.vz = (c.z - v.z) / dt;
      const far = s.vx * s.vx + s.vz * s.vz > 60 * 60;
      if (far) { this.snap(s, c); s.vx = s.vy = s.vz = 0; }
      v.x = s.vx; v.y = s.vy; v.z = s.vz;
      s.body.setRotation(c.q, false);
      s.body.setLinvel(v, true);
      v.x = v.y = v.z = 0;
      s.body.setAngvel(v, false);
    }
  }

  /** После шага: если скорость вышла не той, что задали, в машину въехали. */
  after(dt: number): void {
    const { v } = this;
    for (const s of this.slots) {
      const c = s.car;
      if (!c || !c.on) continue;
      s.body.linvel(v);
      if (c.mode === DRIVE) {
        const hit = Math.hypot(v.x - s.vx, v.y - s.vy, v.z - s.vz);
        if (hit > 0.7) this.loosen(s, c, hit); else { this.snap(s, c); continue; }
      }
      const speed = Math.hypot(v.x, v.y, v.z);
      this.readBack(s, c);
      c.v = speed;
      s.rest = speed < 0.25 ? s.rest + dt : 0;
      const up = 1 - 2 * (c.q.x * c.q.x + c.q.z * c.q.z);
      if (s.rest > 2.4 && up > 0.94) {
        if (this.traffic.rejoin(c)) this.steer(s); else s.rest = -1.5;
      }
    }
  }

  private loosen(s: Slot, c: Vehicle, hit: number): void {
    this.traffic.knock(c);
    this.crash = Math.max(this.crash, hit);
    this.struck.n++; this.struck.x = c.x; this.struck.z = c.z;
    s.rest = 0;
    s.hull.setCollisionGroups(FREE); s.skid.setCollisionGroups(SKID_ON);
    s.body.setGravityScale(1, true);
  }
  /** Толкает чужую машину: дальше она скользит, как после столкновения. */
  shove(c: Vehicle, vx: number, vz: number): boolean {
    const s = this.slots.find((q) => q.car === c);
    if (!s || c.mode !== DRIVE) return false;
    this.loosen(s, c, Math.hypot(vx, vz));
    s.body.setLinvel({ x: vx, y: 0, z: vz }, true);
    return true;
  }

  /** Колёса заторможены, но вбок скользят хуже, чем вперёд. */
  private slide(s: Slot, c: Vehicle, dt: number): void {
    const { v } = this;
    const up = 1 - 2 * (c.q.x * c.q.x + c.q.z * c.q.z);
    if (up < 0.7) return;
    s.body.linvel(v);
    const sn = Math.sin(c.yaw), cs = Math.cos(c.yaw);
    let along = v.x * sn + v.z * cs, side = v.x * cs - v.z * sn;
    along -= Math.sign(along) * Math.min(Math.abs(along), 5 * dt);
    side -= Math.sign(side) * Math.min(Math.abs(side), 8.5 * dt);
    v.x = along * sn + side * cs; v.z = along * cs - side * sn;
    s.body.setLinvel(v, true);
    s.body.angvel(v);
    v.y -= Math.sign(v.y) * Math.min(Math.abs(v.y), 3.2 * dt);
    s.body.setAngvel(v, true);
  }

  private readBack(s: Slot, c: Vehicle): void {
    const { v, q } = this;
    s.body.translation(v);
    s.body.rotation(q);
    c.q.x = q.x; c.q.y = q.y; c.q.z = q.z; c.q.w = q.w;
    // Низ кузова: центр тела минус высота вдоль его оси.
    c.x = v.x - 2 * (q.x * q.y - q.w * q.z) * s.h0;
    c.y = v.y - (1 - 2 * (q.x * q.x + q.z * q.z)) * s.h0;
    c.z = v.z - 2 * (q.y * q.z + q.w * q.x) * s.h0;
    c.yaw = Math.atan2(2 * (q.x * q.z + q.w * q.y), 1 - 2 * (q.x * q.x + q.y * q.y));
  }

  private snap(s: Slot, c: Vehicle): void {
    const { v } = this;
    v.x = c.x; v.y = c.y + s.h0; v.z = c.z;
    s.body.setTranslation(v, false);
    s.body.setRotation(c.q, false);
  }

  private steer(s: Slot): void {
    s.hull.setCollisionGroups(DRIVEN); s.skid.setCollisionGroups(SKID_OFF);
    s.body.setGravityScale(0, false);
    s.rest = 0;
  }

  private free(s: Slot): void {
    if (s.car) s.car.body = -1;
    s.car = null;
    s.body.setEnabled(false);
  }

  private assign(eye: Viewer): void {
    for (const s of this.slots) {
      const c = s.car;
      if (!c) continue;
      const d = (c.x - eye.x) ** 2 + (c.z - eye.z) ** 2;
      if (!c.on) this.free(s);
      else if (c.mode === DRIVE && d > (RANGE + 12) ** 2) this.free(s);
      // Разбитая машина за пределами земли в физике провалилась бы.
      else if (c.mode === LOOSE && d > 135 ** 2) { this.traffic.remove(c); this.free(s); }
    }
    for (const c of this.traffic.cars) {
      if (!c.on || c.body >= 0 || c.mode !== DRIVE || (c.x - eye.x) ** 2 + (c.z - eye.z) ** 2 > RANGE * RANGE) continue;
      const i = this.slots.findIndex((s) => !s.car);
      if (i < 0) return;
      const s = this.slots[i]!, spec = T.kinds[c.kind]!;
      s.car = c;
      c.body = i;
      const hy = (spec.height - CLEAR) / 2 - 0.06;
      s.h0 = CLEAR + hy;
      this.v.x = c.wide - 0.03; this.v.y = hy; this.v.z = c.half - 0.05;
      s.hull.setHalfExtents(this.v);
      s.hull.setMass(spec.mass * 0.55);
      this.v.x = c.wide - 0.2; this.v.y = 0.12; this.v.z = c.half - 0.55;
      s.skid.setHalfExtents(this.v);
      s.skid.setMass(spec.mass * 0.45);
      this.v.x = 0; this.v.y = 0.12 - s.h0; this.v.z = 0;
      s.skid.setTranslationWrtParent(this.v);
      this.steer(s);
      s.body.setEnabled(true);
      this.snap(s, c);
    }
  }
}
