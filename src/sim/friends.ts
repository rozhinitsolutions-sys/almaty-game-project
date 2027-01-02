import { cleanWear } from '../world/wardrobe';
import { type Note, parseNotes } from './chat';
import { CONFIG, type CarId, type CarSpec } from '../config';
import { KIND_SPECS } from '../world/kindSpecs';
import { clamp, wrapAngle } from '../world/math';
import { RAPIER, type PhysicsWorld } from './physics';
import { type CallInfo, packCall, parseCall } from './calls';
import { type MissionInfo, packMission, parseMission } from './missions';
import { packRally, parseRally, type RallyInfo } from './rally';
import { makeObstacle, type Obstacle } from './traffic';

const O = CONFIG.online, STEP = CONFIG.sim.step;
/** Чем занят друг: номера уходят по сети, поэтому порядок не менять. */
export const CAR = 0, FOOT = 1, PLANE = 2, HELI = 3, FALL = 4;
/** Флажки машины. */
export const BRAKE = 1, HAND = 2, BACK = 4, HIGH = 8, DARK = 16, HORN = 32;
const VERSION = 1, POSE = 12, BODY = 8, KEEP = 12;

/** Что один игрок рассказывает о себе. Всё чужое сначала проходит через parseState. */
export interface FriendState {
  /** Время отправителя, мс, и когда он вошёл. */
  t: number; j: number;
  name: string; woman: boolean; mode: number;
  /** Одежда: номер из src/world/wardrobe.ts. */
  wear?: number;
  /** Своя машина или номер угнанной модели, краска. */
  car: CarId | number; paint: number; flags: number;
  /** Кузов: x, y, z, кватернион, скорость, руль, запас. */
  pose: Float32Array;
  /** Пешком: x, y, z, курс, шаг, скорость, падение, прыжок. В воздухе: x, y, z, кватернион, обороты. С парашютом: x, y, z, курс, купол, нырок, крен, качание. */
  body: Float32Array;
  /** Битость машины: четыре цифры от 0 до 9, перед, зад, левый и правый борт. */
  hurt?: number;
  /** Сказанная фраза: какая по счёту и номер в CONFIG.online.phrases. */
  said: number; phrase: number;
  /** Лучший круг на Медеу, с. 0 — нет. */
  best: number;
  /** Едет пассажиром: когда вошёл в игру водитель (его j) и место. 0 — не едет. */
  host: number; seat: number;
  /** Пешком едет на велосипеде (1) или самокате (2). */
  ride?: number;
  hours: number; rain: number;
  /** Общая гонка: где в ней этот игрок. */
  race: RallyInfo | null;
  /** Миссия, которую он проходит: сам или с друзьями. */
  mission?: MissionInfo | null;
  /** Вызов города: поле g. */
  call?: CallInfo | null;
  /** Последние сообщения в чат. */
  notes?: readonly Note[];
}

const nums = (v: unknown, n: number): Float32Array | null => {
  if (!Array.isArray(v) || v.length !== n) return null;
  const out = new Float32Array(n);
  for (let i = 0; i < n; i++) { const q: unknown = v[i]; if (typeof q !== 'number' || !Number.isFinite(q) || Math.abs(q) > 60000) return null; out[i] = q; }
  return out;
};
const num = (v: unknown, lo: number, hi: number, other: number): number => (typeof v === 'number' && Number.isFinite(v) ? clamp(v, lo, hi) : other);
const turn = (a: Float32Array, o: number): boolean => { const l = Math.hypot(a[o]!, a[o + 1]!, a[o + 2]!, a[o + 3]!); if (l < 0.5) return false; for (let k = 0; k < 4; k++) a[o + k]! /= l; return true; };
/** Имя от другого человека: без переносов и невидимых знаков, не длиннее положенного. */
export const cleanName = (v: unknown): string => (typeof v === 'string' ? [...v.replace(/\s+/g, ' ').replace(/\p{C}/gu, '').trim()].slice(0, O.name).join('') : '');

/** Чужие данные могут быть любыми: негодное отбрасываем целиком. */
export function parseState(raw: unknown): FriendState | null {
  if (typeof raw !== 'object' || raw === null) return null;
  const r = raw as Record<string, unknown>;
  if (r.v !== VERSION || typeof r.t !== 'number' || !Number.isFinite(r.t)) return null;
  const pose = nums(r.k, POSE), mode = num(r.m, 0, FALL, -1);
  if (!pose || !turn(pose, 3) || !Number.isInteger(mode)) return null;
  const body = mode === CAR ? new Float32Array(BODY) : nums(r.b, BODY);
  if (!body || ((mode === PLANE || mode === HELI) && !turn(body, 3))) return null;
  const car = typeof r.c === 'string' && Object.hasOwn(CONFIG.cars, r.c) ? (r.c as CarId) : typeof r.c === 'number' && KIND_SPECS[r.c] ? r.c : null;
  if (car === null) return null;
  return {
    t: r.t, j: num(r.j, 0, 1e14, 1e14), name: cleanName(r.n), woman: r.h === 1, wear: cleanWear(r.h === 1 ? 'woman' : 'man', r.e), mode, car, paint: Math.floor(num(r.p, 0, 0xffffff, 0x777777)), flags: Math.floor(num(r.f, 0, 63, 0)), hurt: Math.floor(num(r.y, 0, 9999, 0)), pose, body,
    said: Math.floor(num(r.s, 0, 1e9, 0)), phrase: Math.floor(num(r.q, 0, O.phrases.length - 1, 0)), best: num(r.l, 0, 3600, 0), host: mode === FOOT ? num(r.u, 0, 1e14, 0) : 0, seat: Math.floor(num(r.d, 0, 2, 0)), ride: mode === FOOT ? Math.floor(num(r.z, 0, 2, 0)) : 0, hours: num(r.w, 0, 24, 12), rain: num(r.r, 0, 1, 0), race: r.x === undefined ? null : parseRally(r.x, r.y), notes: parseNotes(r.a), mission: r.i === undefined ? null : parseMission(r.i, r.o), call: parseCall(r.g),
  };
}
const short = (a: Float32Array, from: number): number[] => Array.from(a, (v, i) => Math.round(v * (i >= from && i < from + 4 ? 1e4 : 100)) / (i >= from && i < from + 4 ? 1e4 : 100));
/** То же в коротком виде для отправки. */
export function packState(s: FriendState): Record<string, unknown> {
  const out: Record<string, unknown> = { v: VERSION, t: Math.round(s.t), j: s.j, n: s.name, h: s.woman ? 1 : 0, m: s.mode, c: s.car, p: s.paint, f: s.flags, k: short(s.pose, 3), s: s.said, q: s.phrase, l: Math.round(s.best * 100) / 100, w: Math.round(s.hours * 1000) / 1000, r: Math.round(s.rain * 100) / 100 };
  if (s.wear) out.e = s.wear;
  if (s.hurt) out.y = s.hurt;
  if (s.host) { out.u = s.host; out.d = s.seat; }
  if (s.ride) out.z = s.ride;
  if (s.race) Object.assign(out, packRally(s.race));
  if (s.mission) Object.assign(out, packMission(s.mission));
  if (s.call) out.g = packCall(s.call);
  if (s.notes?.length) out.a = s.notes;
  if (s.mode !== CAR) out.b = short(s.body, 3);
  return out;
}

interface V3 { x: number; y: number; z: number }
interface Q4 extends V3 { w: number }
/** Машина друга для рисования: то же, что видно у своей, но без мотора и подвески. */
export class Puppet {
  spec: CarSpec = CONFIG.cars.cab;
  readonly pos: V3 = { x: 0, y: -500, z: 0 }; readonly prevPos: V3 = { x: 0, y: -500, z: 0 }; readonly vel: V3 = { x: 0, y: 0, z: 0 };
  readonly rot: Q4 = { x: 0, y: 0, z: 0, w: 1 }; readonly prevRot: Q4 = { x: 0, y: 0, z: 0, w: 1 };
  readonly wheels = [true, true, false, false].map((front) => ({ lx: 0, lz: 0, front, drop: 0.3, spin: 0, loose: false }));
  readonly dents = new Float32Array(4);
  roll = 0; pitch = 0; steerAngle = 0; brake = 0; handbrake = false; reversing = false; grounded = true;
  get yaw(): number { const { x, y, z, w } = this.rot; return Math.atan2(2 * (x * z + w * y), 1 - 2 * (x * x + y * y)); }
  get speed(): number { return Math.hypot(this.vel.x, this.vel.y, this.vel.z); }
  /** Скорость вдоль кузова и занос: по ним едет камера пассажира. */
  get vx(): number { const { yaw } = this; return this.vel.x * Math.sin(yaw) + this.vel.z * Math.cos(yaw); }
  readonly driftAngle = 0;
  fit(spec: CarSpec): void {
    this.spec = spec;
    this.wheels.forEach((w, i) => { w.lx = i % 2 ? -spec.halfTrack : spec.halfTrack; w.lz = w.front ? spec.cgToFront : -spec.cgToRear; w.drop = 0.1 + spec.rideHeight - spec.wheelRadius; });
  }
}

/** Битость одним числом для отправки и обратно. */
export const packDents = (d: ArrayLike<number>): number => { let n = 0; for (let i = 0; i < 4; i++) n = n * 10 + Math.round(d[i]! * 9); return n; };
export const unpackDents = (n: number, out: Float32Array): void => { for (let i = 3; i >= 0; i--) { out[i] = (n % 10) / 9; n = Math.floor(n / 10); } };

/** Один друг: последние положения по сети и плавное движение между ними. */
export class Friend {
  readonly slot: number;
  id = '';
  on = false;
  state!: FriendState;
  readonly car = new Puppet();
  /** Тело сейчас и шаг назад: те же восемь чисел, что в FriendState.body. */
  readonly now = new Float32Array(BODY);
  readonly was = new Float32Array(BODY);
  /** Чем занят в показываемый миг: отстаёт от сети вместе с движением. */
  mode = CAR;
  /** Давно молчит: вкладка свёрнута или пропала связь. */
  away = false;
  /** Сидит в чьей-то машине. */
  get riding(): boolean { return this.mode === FOOT && this.state.host > 0; }
  /** Место друга для меток и карты. */
  readonly at: V3 = { x: 0, y: 0, z: 0 };
  /** Сквозь него пока можно проехать: появился прямо на нас. */
  ghost = true;
  private readonly times = new Float64Array(KEEP);
  private readonly poses = new Float32Array(KEEP * POSE);
  private readonly bodies = new Float32Array(KEEP * BODY);
  private readonly modes = new Uint8Array(KEEP);
  private n = 0;
  /** Разница часов: насколько наши впереди. Берём самую быструю доставку, тогда рывки связи не сбивают ход. */
  private offset = 0;
  /** То же, но плывёт к новой оценке понемногу: иначе машина дёргалась бы. */
  private drift = 0;
  /** Насколько мои часы впереди его, мс, вместе с задержкой связи. */
  get lag(): number { return this.offset; }
  heard = 0;
  body: RAPIER.RigidBody | null = null;
  hull: RAPIER.Collider | null = null;

  constructor(slot: number) { this.slot = slot; }

  join(id: string, s: FriendState, now: number): void { this.id = id; this.on = this.ghost = true; this.away = false; this.n = 0; this.offset = this.drift = now - s.t; this.take(s, now); this.fresh = true; }
  private fresh = true;

  take(s: FriendState, now: number): void {
    const prev = this.n ? this.times[this.n - 1]! : -Infinity;
    this.state = s; this.heard = now; this.away = false;
    // Перезапущенные часы отправителя: начинаем заново.
    if (s.t < prev - 2000) this.n = 0; else if (s.t <= prev) return;
    const gap = now - s.t;
    this.offset = Math.abs(gap - this.offset) > 1500 ? gap : gap < this.offset ? gap : this.offset + Math.min(gap - this.offset, 2) * 0.05;
    if (this.n === KEEP) { this.times.copyWithin(0, 1); this.poses.copyWithin(0, POSE); this.bodies.copyWithin(0, BODY); this.modes.copyWithin(0, 1); this.n--; }
    this.times[this.n] = s.t; this.poses.set(s.pose, this.n * POSE); this.bodies.set(s.body, this.n * BODY); this.modes[this.n] = s.mode;
    this.n++;
    const spec = typeof s.car === 'number' ? KIND_SPECS[s.car]! : CONFIG.cars[s.car];
    if (spec !== this.car.spec || !this.car.wheels[0]!.lx) { this.car.fit(spec); this.hull?.setHalfExtents({ x: spec.halfSize.x, y: spec.halfSize.y, z: spec.halfSize.z }); }
  }

  /** Один шаг: положение на миг clock − задержка. */
  step(clock: number): void {
    const { car, times, poses, bodies, was, now } = this, { pos, prevPos, rot, prevRot, vel } = car, last = this.n - 1, slip = this.offset - this.drift, t = clock - (this.drift += Math.abs(slip) > 400 ? slip : clamp(slip, -STEP * 80, STEP * 80)) - O.delay * 1000;
    prevPos.x = pos.x; prevPos.y = pos.y; prevPos.z = pos.z; prevRot.x = rot.x; prevRot.y = rot.y; prevRot.z = rot.z; prevRot.w = rot.w; was.set(now);
    let i = last;
    while (i > 0 && times[i]! > t) i--;
    const j = Math.min(last, i + 1), span = times[j]! - times[i]!, a = i * POSE, b = j * POSE;
    let k = span > 0 ? clamp((t - times[i]!) / span, 0, 1) : 0;
    // Телепорт друга не показываем полётом через город.
    const leap = Math.hypot(poses[b]! - poses[a]!, poses[b + 2]! - poses[a + 2]!) > 6 + span * 0.09;
    if (leap) k = 1;
    // Связь запаздывает: немного едем дальше с той же скоростью.
    const on = i === last ? clamp((t - times[last]!) / 1000, 0, O.ahead) : 0;
    const at = (o: number): number => poses[a + o]! + (poses[b + o]! - poses[a + o]!) * k;
    vel.x = at(7); vel.y = at(8); vel.z = at(9);
    pos.x = at(0) + vel.x * on; pos.y = at(1) + vel.y * on; pos.z = at(2) + vel.z * on;
    if (i === last && t > times[last]! + O.ahead * 1000) vel.x = vel.y = vel.z = 0;
    spinTo(rot, poses, a + 3, b + 3, k);
    car.steerAngle = at(10);
    const jump = this.fresh || Math.hypot(pos.x - prevPos.x, pos.z - prevPos.z) > 8;
    if (jump) { prevPos.x = pos.x; prevPos.y = pos.y; prevPos.z = pos.z; prevRot.x = rot.x; prevRot.y = rot.y; prevRot.z = rot.z; prevRot.w = rot.w; this.ghost = true; }
    const { flags } = this.state, v = vel.x * Math.sin(car.yaw) + vel.z * Math.cos(car.yaw);
    for (const w of car.wheels) w.spin = (w.spin + (w.front || !car.handbrake ? v / car.spec.wheelRadius : 0) * STEP) % (Math.PI * 2);
    car.brake = flags & BRAKE ? 1 : 0; car.handbrake = (flags & HAND) !== 0; car.reversing = (flags & BACK) !== 0;

    // Тело: смешиваем только одинаковые состояния, иначе показываем новое сразу.
    const m0 = this.modes[i]!, m1 = this.modes[j]!, c = i * BODY, d = j * BODY, mode = k < 1 ? m0 : m1, same = m0 === m1 && !leap, air = mode === PLANE || mode === HELI, q = same ? k : mode === m0 && k < 1 ? 0 : 1;
    const turned = this.mode !== mode;
    this.mode = mode;
    const mix = (o: number): number => bodies[c + o]! + (bodies[d + o]! - bodies[c + o]!) * q;
    if (mode !== CAR) {
      const slope = i === last && last > 0 && this.modes[last - 1] === mode ? on / Math.max(0.02, (times[last]! - times[last - 1]!) / 1000) : 0, e = (last - 1) * BODY;
      for (let o = 0; o < 3; o++) now[o] = mix(o) + (slope ? clamp(bodies[c + o]! - bodies[e + o]!, -8, 8) * slope : 0);
      if (air) { spinTo(quat, bodies, c + 3, d + 3, q); now[3] = quat.x; now[4] = quat.y; now[5] = quat.z; now[6] = quat.w; now[7] = mix(7); } else {
        now[3] = bodies[c + 3]! + wrapAngle(bodies[d + 3]! - bodies[c + 3]!) * q;
        for (let o = 4; o < BODY; o++) now[o] = mix(o);
      }
      if (turned || jump || Math.hypot(now[0]! - was[0]!, now[2]! - was[2]!) > 8) was.set(now);
    }
    this.fresh = false;
    const p = mode === CAR ? pos : null;
    this.at.x = p ? p.x : now[0]!; this.at.y = p ? p.y : now[1]!; this.at.z = p ? p.z : now[2]!;
  }
}
const quat: Q4 = { x: 0, y: 0, z: 0, w: 1 };
function spinTo(out: Q4, q: Float32Array, a: number, b: number, k: number): void {
  const s = q[a]! * q[b]! + q[a + 1]! * q[b + 1]! + q[a + 2]! * q[b + 2]! + q[a + 3]! * q[b + 3]! < 0 ? -k : k, r = 1 - k;
  out.x = q[a]! * r + q[b]! * s; out.y = q[a + 1]! * r + q[b + 1]! * s; out.z = q[a + 2]! * r + q[b + 2]! * s; out.w = q[a + 3]! * r + q[b + 3]! * s;
  const l = Math.hypot(out.x, out.y, out.z, out.w) || 1;
  out.x /= l; out.y /= l; out.z /= l; out.w /= l;
}

/** Сколько пассажиров помещается: у спорткара одно место рядом. */
export const seatsOf = (spec: CarSpec): number => (spec.look.shape === 'coupe' ? 1 : 3);

/** Друзья в одном городе с игроком. Каждый считает свою машину сам, остальные показывают её с небольшой задержкой. */
export class Friends {
  readonly list: readonly Friend[] = Array.from({ length: O.most }, (_, i) => new Friend(i));
  /** Их машины и они сами: поток объезжает и уступает. */
  readonly obstacles: readonly Obstacle[] = Array.from({ length: O.most * 2 }, (_, i) => makeObstacle(i % 2 === 1));
  /** Кто вошёл или вышел. Интерфейс читает и очищает. */
  readonly news: { friend: Friend; name: string; came: boolean }[] = [];
  private readonly physics: PhysicsWorld;
  /** Часы игры, мс: идут ровно и не останавливаются на паузе. */
  clock = 0;
  private readonly v = { x: 0, y: 0, z: 0 };

  constructor(physics: PhysicsWorld) { this.physics = physics; }

  get count(): number { let n = 0; for (const f of this.list) if (f.on) n++; return n; }

  /** Пришло состояние игрока id. now — наши часы, мс. */
  hear(id: string, raw: unknown, now: number): void {
    let f = this.list.find((q) => q.on && q.id === id);
    if (f && typeof raw === 'object' && raw !== null && (raw as { t?: unknown }).t === f.state.t) return;
    const s = parseState(raw);
    if (!s) return;
    if (f) { f.take(s, now); return; }
    f = this.list.find((q) => !q.on);
    if (!f) return;
    f.join(id, s, now);
    if (!f.body) this.embody(f);
    f.hull!.setHalfExtents(f.car.spec.halfSize);
    this.news.push({ friend: f, name: s.name, came: true });
  }
  leave(f: Friend): void {
    if (!f.on) return;
    f.on = false; f.body?.setEnabled(false);
    this.news.push({ friend: f, name: f.state.name, came: false });
  }
  /** Каждый кадр: часы и кто замолчал. */
  sync(now: number): void {
    this.clock = Math.abs(now - this.clock) > 150 ? now : this.clock + (now - this.clock) * 0.1;
    for (const f of this.list) if (f.on) f.away = now - f.heard > O.away * 1000;
  }

  private embody(f: Friend): void {
    const { world } = this.physics;
    f.body = world.createRigidBody(RAPIER.RigidBodyDesc.dynamic().setGravityScale(0).setCanSleep(false).setTranslation(24, -200, f.slot * 8));
    f.hull = world.createCollider(RAPIER.ColliderDesc.cuboid(0.9, 0.6, 2.2).setMass(1250).setFriction(0.2).setRestitution(0.12).setCollisionGroups((0x0010 << 16) | 0x0008), f.body);
    f.body.setEnabled(false);
  }

  /** Когда вошли мы сами: так пассажиры узнают нашу машину. */
  me = 0;
  /** Кто за рулём этой машины. */
  driver(j: number): Friend | null { for (const f of this.list) if (f.on && f.state.j === j) return f; return null; }
  /** Свободное место у друга: 0 рядом с водителем, 1 и 2 сзади. −1 — мест нет. */
  room(f: Friend): number {
    for (let k = 0; k < seatsOf(f.car.spec); k++) if (!this.list.some((q) => q.on && q !== f && q.riding && q.state.host === f.state.j && q.state.seat === k)) return k;
    return -1;
  }

  private lastX = 0; private lastZ = 0;
  /** До шага физики. x, z — где игрок; mine — его машина. */
  step(x: number, z: number, mine: V3): void {
    this.clock += STEP * 1000;
    // Нас самих переставили: чужие машины на новом месте сначала прозрачны.
    if (Math.hypot(mine.x - this.lastX, mine.z - this.lastZ) > 8) for (const f of this.list) f.ghost = true;
    this.lastX = mine.x; this.lastZ = mine.z;
    const { v } = this;
    for (const f of this.list) {
      const o = this.obstacles[f.slot * 2]!, w = this.obstacles[f.slot * 2 + 1]!;
      o.on = w.on = false;
      if (!f.on) continue;
      f.step(this.clock);
      const { car } = f, { pos, vel, rot, spec } = car, gap = Math.hypot(pos.x - mine.x, pos.z - mine.z), near = Math.hypot(pos.x - x, pos.z - z) < O.range;
      if (f.ghost && gap > O.apart) f.ghost = false;
      const solid = near && !f.ghost && !f.away, { body } = f;
      if (body!.isEnabled() !== solid) body!.setEnabled(solid);
      if (solid) {
        // Тело каждый шаг встаёт на место из сети, а удар делится по массе, как у двух настоящих машин.
        body!.setTranslation(pos, true); body!.setRotation(rot, false); body!.setLinvel(vel, true);
        v.x = v.y = v.z = 0; body!.setAngvel(v, false);
      }
      if (near && !f.away) {
        o.on = true; o.y = pos.y; o.x = pos.x; o.z = pos.z; o.yaw = car.yaw; o.hx = spec.halfSize.x; o.hz = spec.halfSize.z; o.vx = vel.x; o.vz = vel.z;
        if (f.mode === FOOT && !f.riding) { w.on = true; w.x = f.now[0]!; w.y = f.now[1]!; w.z = f.now[2]!; w.yaw = f.now[3]!; w.vx = (f.now[0]! - f.was[0]!) / STEP; w.vz = (f.now[2]! - f.was[2]!) / STEP; }
      }
    }
    // Пассажир там же, где машина, которая его везёт: своё положение он узнаёт с опозданием.
    for (const f of this.list) if (f.on && f.riding) {
      const at = f.state.host === this.me ? mine : this.driver(f.state.host)?.car.pos;
      if (at) { f.at.x = at.x; f.at.y = at.y; f.at.z = at.z; }
    }
  }

  /** Чьё время суток и погода общие: того, кто вошёл раньше всех. null — наши. */
  leader(joined: number): FriendState | null {
    let best: FriendState | null = null;
    for (const f of this.list) if (f.on && !f.away && f.state.j < (best?.j ?? joined)) best = f.state;
    return best;
  }
}
