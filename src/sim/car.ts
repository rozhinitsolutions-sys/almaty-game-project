import { CONFIG, type CarSpec } from '../config';
import { clamp, damp, smoothstep } from '../world/math';
import type { Pose, SurfaceKind } from '../world/types';
import { Drivetrain } from './engine';
import { RAPIER, WHEEL_RAY, type PhysicsWorld } from './physics';
import { stepPlanar, type PlanarInput, type PlanarOutput, type PlanarState } from './tires';

/** Ввод игрока. steer: плюс налево. */
export interface DriveInput { throttle: number; brake: number; steer: number; handbrake: boolean; /** Закись азота и гудок. */ boost?: boolean; horn?: boolean }
export const emptyInput = (): DriveInput => ({ throttle: 0, brake: 0, steer: 0, handbrake: false, boost: false, horn: false });

export interface WheelState {
  /** Точка крепления в осях кузова. */
  lx: number; lz: number;
  front: boolean;
  grounded: boolean;
  surface: SurfaceKind;
  /** Рыхлое покрытие: пыль вместо дыма, нет визга шин. */
  loose: boolean;
  /** Смещение центра колеса вниз от точки крепления. */
  drop: number;
  /** Во сколько раз колесо прижато сильнее, чем в покое. */
  load: number;
  spin: number;
  slip: number;
  /** Точка касания в мире. */
  cx: number; cy: number; cz: number;
  nx: number; ny: number; nz: number;
}

interface V3 { x: number; y: number; z: number }
interface Q4 extends V3 { w: number }

const rotate = (q: Q4, x: number, y: number, z: number, out: V3): V3 => {
  const tx = 2 * (q.y * z - q.z * y);
  const ty = 2 * (q.z * x - q.x * z);
  const tz = 2 * (q.x * y - q.y * x);
  out.x = x + q.w * tx + q.y * tz - q.z * ty;
  out.y = y + q.w * ty + q.z * tx - q.x * tz;
  out.z = z + q.w * tz + q.x * ty - q.y * tx;
  return out;
};
const dot = (a: V3, b: V3): number => a.x * b.x + a.y * b.y + a.z * b.z;

export class Car {
  spec!: CarSpec;
  readonly body: RAPIER.RigidBody;
  drivetrain!: Drivetrain;
  /** Левое и правое переднее, левое и правое заднее. */
  readonly wheels: WheelState[];

  readonly pos: V3 = { x: 0, y: 0, z: 0 };
  readonly rot: Q4 = { x: 0, y: 0, z: 0, w: 1 };
  readonly prevPos: V3 = { x: 0, y: 0, z: 0 };
  readonly prevRot: Q4 = { x: 0, y: 0, z: 0, w: 1 };
  readonly vel: V3 = { x: 0, y: 0, z: 0 };

  /** Продольная и поперечная скорость в осях машины. */
  vx = 0;
  vy = 0;
  yawRate = 0;
  steerAngle = 0;
  throttle = 0;
  brake = 0;
  handbrake = false;
  reversing = false;
  roll = 0;
  pitch = 0;
  wheelspin = 0;
  slipFront = 0;
  slipRear = 0;
  /** Сила последнего удара, м/с. Звук читает и обнуляет. */
  impact = 0;
  /** Удар именно на этом шаге. */
  hit = 0;
  airTime = 0;

  /** Насколько битые перед, зад, левый и правый борт, 0..1. У каждой машины гаража свой список. */
  dents: Float32Array = new Float32Array(4);
  /** Бьётся ли: у патруля и соперников кузов вечный. */
  frail = false;
  /** Какая доля силы мотора осталась. */
  get health(): number { const D = CONFIG.damage; return 1 - D.weak[1]! * smoothstep(D.weak[0]!, 1, this.dents[0]!); }
  /** Общая битость, 0..1. */
  get wear(): number { const d = this.dents; return Math.min(1, d[0]! * 0.45 + d[1]! * 0.25 + (d[2]! + d[3]!) * 0.2); }

  /** 0..1, занос под газом. */
  powerSlide = 0;

  private steerInput = 0;
  /** Скорость руля: он трогается и останавливается плавно. */
  private steerRate = 0;
  /** Насколько нажаты педали. */
  private gas = 0;
  private pedal = 0;
  private rollVel = 0;
  private pitchVel = 0;
  private readonly physics: PhysicsWorld;
  private readonly world: RAPIER.World;
  private readonly ray = new RAPIER.Ray({ x: 0, y: 0, z: 0 }, { x: 0, y: -1, z: 0 });
  private readonly planar: PlanarState = { vx: 0, vy: 0, yawRate: 0 };
  private readonly pIn: PlanarInput = { steer: 0, drive: 0, brake: 0, handbrake: false, gripFront: 1, gripRear: 1, rearLateral: 1, drag: 0, yawTarget: 0, yawAssist: 0, holdDrift: true };
  private readonly pOut: PlanarOutput = { ax: 0, ay: 0, slipFront: 0, slipRear: 0, wheelspin: 0 };
  readonly fwd: V3 = { x: 0, y: 0, z: 1 };
  readonly left: V3 = { x: 1, y: 0, z: 0 };
  private readonly up: V3 = { x: 0, y: 1, z: 0 };
  private readonly tmp: V3 = { x: 0, y: 0, z: 0 };
  private readonly tmp2: V3 = { x: 0, y: 0, z: 0 };
  private readonly ang: V3 = { x: 0, y: 0, z: 0 };
  private readonly expected: V3 = { x: 0, y: 0, z: 0 };
  /** Высота точки крепления подвески над центром кузова. */
  private readonly mountY = 0.1;

  constructor(physics: PhysicsWorld, spawn: Pose, spec: CarSpec) {
    const { world } = physics;
    this.world = world;
    this.physics = physics;
    this.body = world.createRigidBody(RAPIER.RigidBodyDesc.dynamic().setCanSleep(false).setCcdEnabled(true));
    const wheel = (front: boolean): WheelState =>
      ({ lx: 0, lz: 0, front, grounded: false, surface: 'asphalt', loose: false, drop: 0.3, load: 1, spin: 0, slip: 0, cx: 0, cy: 0, cz: 0, nx: 0, ny: 1, nz: 0 });
    this.wheels = [wheel(true), wheel(true), wheel(false), wheel(false)];
    this.fit(spec);
    this.teleport(spawn);
  }

  /** Пересесть на другую машину: тот же объект с другими кузовом, мотором и колёсами. Высоту после этого выправит teleport. */
  fit(spec: CarSpec): void {
    const { body, world } = this, s = spec.halfSize, r = 0.12;
    this.spec = spec;
    this.drivetrain = new Drivetrain(spec);
    while (body.numColliders() > 0) world.removeCollider(body.collider(0), false);
    body.setAdditionalMassProperties(spec.mass, { x: 0, y: spec.cgHeight - spec.rideHeight, z: 0 }, { x: spec.yawInertia * 0.95, y: spec.yawInertia, z: spec.yawInertia * 0.34 }, { x: 0, y: 0, z: 0, w: 1 }, true);
    world.createCollider(RAPIER.ColliderDesc.roundCuboid(s.x - r, s.y - r, s.z - r, r).setTranslation(0, 0.02, 0).setDensity(0).setFriction(0.12).setRestitution(0.12), body);
    // Кабина: от верха кузова до крыши.
    const low = s.y - 0.1, high = spec.roof - spec.rideHeight;
    world.createCollider(RAPIER.ColliderDesc.roundCuboid(s.x - 0.25, (high - low) / 2 - 0.08, 0.75, 0.08).setTranslation(0, (high + low) / 2, -0.25).setDensity(0).setFriction(0.3), body);
    this.wheels.forEach((w, i) => { w.lx = i % 2 ? -spec.halfTrack : spec.halfTrack; w.lz = w.front ? spec.cgToFront : -spec.cgToRear; });
  }

  get speed(): number { return Math.hypot(this.vel.x, this.vel.y, this.vel.z); }
  get yaw(): number { return Math.atan2(this.fwd.x, this.fwd.z); }
  get upright(): number { return this.up.y; }
  get accelX(): number { return this.pOut.ax; }
  get accelY(): number { return this.pOut.ay; }
  /** Угол между носом и направлением движения. */
  get driftAngle(): number { return Math.abs(this.vx) + Math.abs(this.vy) > 3 ? Math.atan2(this.vy, Math.abs(this.vx)) : 0; }
  /** Сколько колёс провалилось в арык. */
  get wheelsInDitch(): number { let n = 0; for (const w of this.wheels) if (w.grounded && w.surface === 'ditch') n++; return n; }
  get grounded(): boolean { return this.wheels.some((w) => w.grounded); }

  /** Положение сразу после перестановки, не дожидаясь шага физики. */
  snap(): void { this.afterStep(); this.afterStep(); }
  teleport(p: Pose): void {
    this.body.setTranslation({ x: p.x, y: p.y + this.spec.rideHeight + 0.05, z: p.z }, true);
    this.body.setRotation({ x: 0, y: Math.sin(p.yaw / 2), z: 0, w: Math.cos(p.yaw / 2) }, true);
    this.body.setLinvel({ x: 0, y: 0, z: 0 }, true);
    this.body.setAngvel({ x: 0, y: 0, z: 0 }, true);
    this.drivetrain.reset();
    for (const w of this.wheels) w.load = 1;
    this.gas = this.pedal = this.steerInput = this.steerRate = this.steerAngle = this.roll = this.pitch = this.rollVel = this.pitchVel = this.powerSlide = 0;
    this.pOut.ax = this.pOut.ay = 0;
    this.expected.x = this.expected.y = this.expected.z = 0;
    this.reversing = false;
    this.read();
    Object.assign(this.prevPos, this.pos);
    Object.assign(this.prevRot, this.rot);
  }

  /** Добавочное ускорение от закиси азота, м/с². */
  push = 0;
  /** Сцепление от времени года: зимой меньше единицы. */
  hold = 1;

  /** До шага физики. */
  update(input: DriveInput, dt: number): void {
    const { spec, planar, pIn, pOut } = this;
    Object.assign(this.prevPos, this.pos);
    Object.assign(this.prevRot, this.rot);
    this.read();

    this.suspension(dt);
    this.resolvePedals(input);
    this.press(dt);
    this.updateSteering(input.steer, dt);

    let gripF = 0;
    let gripR = 0;
    let drag = spec.rollingForce;
    let pull = 0;
    // В повороте вес уходит на внешние колёса, и ось держит чуть хуже: высокая машина сильнее.
    const D = CONFIG.driving, shift = Math.min(1, (Math.abs(pOut.ay) / CONFIG.sim.gravity) * (spec.cgHeight / spec.halfTrack)), lose = shift * shift;
    for (const w of this.wheels) {
      if (!w.grounded) continue;
      const surf = CONFIG.surfaces[w.surface];
      const grip = (surf.grip + (0.95 - surf.grip) * spec.offroad * (surf.grip < 0.95 ? 1 : 0)) * (1 - (1 - this.hold) * (1 - 0.4 * spec.offroad));
      const pressed = Math.min(D.load.most, w.load < 1 ? w.load : 1 + (w.load - 1) * D.load.gain), hold = (grip * pressed) / 2;
      if (w.front) gripF += hold * (1 - D.sideways[0] * lose); else gripR += hold * (1 - D.sideways[1] * lose);
      const own = (surf.drag * (1 - 0.8 * spec.offroad)) / 4;
      drag += own; pull += own * w.lx;
    }
    const onGround = gripF + gripR > 0;
    this.airTime = onGround ? 0 : this.airTime + dt;

    const sliding = Math.abs(this.driftAngle) > 0.28;
    pIn.drive = this.drivetrain.update(this.vx, this.throttle, this.reversing, this.wheelspin, sliding, this.powerSlide, this.handbrake, dt);
    if (this.frail) pIn.drive *= this.health;
    pIn.drive += this.push * spec.mass;
    // Газ в пол на низкой передаче удерживает уже начатый занос.
    const strain = Math.abs(pIn.drive) / (spec.mass * CONFIG.sim.gravity * 0.5);
    const slide = this.vx > 5 && !this.reversing ? smoothstep(0.09, 0.24, Math.abs(this.driftAngle)) * smoothstep(0.35, 0.7, strain) : 0;
    this.powerSlide += (slide - this.powerSlide) * damp(6, dt);
    pIn.rearLateral = 1 - spec.powerSlide.rearLoss * this.powerSlide;
    // Угол заноса задаёт руль: в поворот — глубже, прямо — мельче, контрруль — выход.
    const ps = spec.powerSlide;
    const beta = this.driftAngle;
    const dir = beta < 0 ? -1 : 1;
    const wanted = dir * Math.max(0, ps.baseAngle - dir * this.steerInput * ps.steerAngle);
    const pathRate = pOut.ay / Math.max(6, Math.hypot(this.vx, this.vy));
    const slideRate = pathRate + ps.angleGain * (beta - wanted), slideGain = ps.yawGain * this.powerSlide;
    // Пока машина не в заносе, она поворачивает за рулём и не виляет, когда его отпустили.
    const st = CONFIG.driving.steady, v = Math.max(this.vx, 1), most = (st.most * CONFIG.sim.gravity * spec.tire.frontGrip * gripF) / v;
    const steadyRate = clamp((v * Math.tan(this.steerAngle)) / (spec.cgToFront + spec.cgToRear), -most, most);
    const steadyGain = st.gain * (1 - this.powerSlide) * smoothstep(st.from[0]!, st.from[1]!, this.vx) * (1 - smoothstep(st.slide[0]!, st.slide[1]!, Math.abs(beta)));
    pIn.yawAssist = this.handbrake ? 0 : slideGain + steadyGain;
    pIn.yawTarget = pIn.yawAssist > 0 ? (slideRate * slideGain + steadyRate * steadyGain) / pIn.yawAssist : 0;
    pIn.steer = this.steerAngle;
    pIn.brake = this.brake;
    pIn.handbrake = this.handbrake;
    pIn.gripFront = gripF;
    pIn.gripRear = gripR;
    pIn.drag = onGround ? drag : 0;
    pIn.holdDrift = !this.handbrake;

    planar.vx = this.vx;
    planar.vy = this.vy;
    planar.yawRate = this.yawRate;
    if (onGround) {
      // Колёса одной стороны на траве или в пыли тянут машину туда же.
      planar.yawRate += (pull * clamp(this.vx / 4, -1, 1) * dt) / spec.yawInertia;
      stepPlanar(planar, pIn, spec, CONFIG.sim.gravity, dt, CONFIG.sim.tireSubsteps, pOut);
      // Стоим на склоне и не катимся сами.
      if (this.throttle < 0.02 && Math.abs(planar.vx) < 0.4 && Math.abs(this.vy) < 0.4) planar.vx *= 0.5;
    } else {
      pOut.ax = pOut.ay = pOut.slipFront = pOut.slipRear = pOut.wheelspin = 0;
      planar.yawRate *= 1 - 0.4 * dt;
    }
    this.wheelspin = pOut.wheelspin;
    this.slipFront = pOut.slipFront;
    this.slipRear = pOut.slipRear;

    // Передаём изменение скорости телу Rapier.
    const dvx = planar.vx - this.vx;
    const dvy = planar.vy - this.vy;
    this.body.linvel(this.vel);
    this.vel.x += this.fwd.x * dvx + this.left.x * dvy;
    this.vel.y += this.fwd.y * dvx + this.left.y * dvy;
    this.vel.z += this.fwd.z * dvx + this.left.z * dvy;
    this.body.setLinvel(this.vel, true);
    this.body.angvel(this.ang);
    const dr = planar.yawRate - this.yawRate;
    // В воздухе машина мягко выравнивается, чтобы приземляться на колёса.
    const level = onGround ? 0 : 2.4 * dt;
    this.ang.x += this.up.x * dr + -this.up.z * level - (onGround ? 0 : this.ang.x * dt);
    this.ang.y += this.up.y * dr;
    this.ang.z += this.up.z * dr + this.up.x * -level - (onGround ? 0 : this.ang.z * dt);
    if (onGround) { this.ang.x *= 1 - 1.2 * dt; this.ang.z *= 1 - 1.2 * dt; }
    this.body.setAngvel(this.ang, true);
    this.expected.x = this.vel.x;
    this.expected.y = this.vel.y;
    this.expected.z = this.vel.z;

    this.updateBodyLean(dt);
    this.updateWheels(dt);
  }

  /** После шага физики: разница с ожидаемой скоростью и есть удар. */
  afterStep(): void {
    this.body.linvel(this.vel);
    const hit = Math.hypot(this.vel.x - this.expected.x, this.vel.z - this.expected.z);
    this.hit = hit > 0.6 ? hit : 0;
    if (hit > 0.6) this.impact = Math.max(this.impact, hit);
    if (this.frail && hit > CONFIG.damage.from) this.dent(hit);
    // Столкнулись внахлёст: движок расталкивает кузова рывком вверх, а настоящие машины остаются на земле.
    const up = Math.max(this.expected.y, 0) + CONFIG.driving.hop;
    if (hit > 0.6 && this.vel.y > up) { this.vel.y = up; this.body.setLinvel(this.vel, true); }
    this.read();
  }

  /** Удар мнёт ту сторону, с которой пришёл: кузов отбросило назад — досталось носу. */
  private dent(hit: number): void {
    const D = CONFIG.damage, { dents: d, fwd, left, vel, expected: e } = this, k = Math.min(D.most, (hit - D.from) * D.gain);
    const a = ((vel.x - e.x) * fwd.x + (vel.z - e.z) * fwd.z) / hit, b = ((vel.x - e.x) * left.x + (vel.z - e.z) * left.z) / hit;
    const add = (i: number, v: number): void => { if (v > 0.25) d[i] = Math.min(1, d[i]! + v * k); };
    add(0, -a); add(1, a); add(2, -b); add(3, b);
  }

  private read(): void {
    this.body.translation(this.pos);
    this.body.rotation(this.rot);
    this.body.linvel(this.vel);
    this.body.angvel(this.ang);
    rotate(this.rot, 0, 0, 1, this.fwd);
    rotate(this.rot, 1, 0, 0, this.left);
    rotate(this.rot, 0, 1, 0, this.up);
    this.vx = dot(this.vel, this.fwd);
    this.vy = dot(this.vel, this.left);
    this.yawRate = dot(this.ang, this.up);
  }

  private resolvePedals(input: DriveInput): void {
    this.handbrake = input.handbrake;
    // Одна кнопка тормозит на ходу и включает заднюю после остановки.
    if (this.reversing) {
      if (input.throttle > 0.05 && this.vx > -1.5) this.reversing = false;
      else if (input.brake < 0.05 && Math.abs(this.vx) < 0.3) this.reversing = false;
    } else if (input.brake > 0.05 && input.throttle < 0.05 && this.vx < 0.6) this.reversing = true;
    if (this.reversing) {
      this.throttle = input.brake * (this.vx < -11 ? 0 : 0.75);
      this.brake = input.throttle;
    } else {
      this.throttle = input.throttle;
      this.brake = input.brake;
    }
  }

  /** Педали идут за ногой не мгновенно. */
  private press(dt: number): void {
    const D = CONFIG.driving;
    this.gas += clamp(this.throttle - this.gas, -D.gas[1] * dt, D.gas[0] * dt);
    this.pedal += clamp(this.brake - this.pedal, -D.brake[1] * dt, D.brake[0] * dt);
    this.throttle = this.gas; this.brake = this.pedal;
  }

  private updateSteering(target: number, dt: number): void {
    const { steer, tire } = this.spec;
    const returning = Math.abs(target) < Math.abs(this.steerInput) || target * this.steerInput < 0;
    const { calm } = CONFIG.driving, slow = 1 - calm.loss * clamp((this.vx - calm.from) / calm.over, 0, 1) * (1 - this.powerSlide) * (returning ? 0.5 : 1);
    // В городских поворотах руль крутят быстро, на трассе понемногу.
    const { hand } = CONFIG.driving, quick = hand.turn[0]! + (hand.turn[1]! - hand.turn[0]!) * smoothstep(hand.from[0]!, hand.from[1]!, this.vx);
    const w = (returning ? steer.returnRate * hand.back : steer.rate * quick) * slow;
    // Клавишу отпустили: рука не докручивает руль по инерции, короткое касание остаётся коротким.
    if (returning && this.steerRate * this.steerInput > 0) this.steerRate *= Math.exp(-CONFIG.driving.release * dt);
    this.steerRate += (w * w * (target - this.steerInput) - 2 * w * this.steerRate) * dt;
    this.steerInput = clamp(this.steerInput + this.steerRate * dt, -1, 1);

    const v = Math.max(this.vx, 0);
    const base = this.spec.cgToFront + this.spec.cgToRear;
    // Геометрический угол на пределе сцепления плюс запас на увод шины.
    const gripAngle = (base * CONFIG.sim.gravity * tire.frontGrip) / Math.max(v * v, 1) + steer.gripMargin + this.spec.powerSlide.extraSteer * this.powerSlide;
    let angle = this.steerInput * Math.min(steer.maxAngle, gripAngle);
    if (this.vx > 4) {
      // Колёса сами поворачиваются по ходу движения: занос ловится без рывков.
      const beta = Math.atan2(this.vy, this.vx);
      const beyond = Math.sign(beta) * Math.max(0, Math.abs(beta) - 0.06);
      angle += beyond * steer.driftAssist * clamp((this.vx - 4) / 4, 0, 1);
    }
    if (this.frail) angle += (this.dents[2]! - this.dents[3]!) * CONFIG.damage.pull * clamp(this.vx / 9, 0, 1);
    this.steerAngle = clamp(angle, -steer.maxAngle, steer.maxAngle);
  }

  private suspension(dt: number): void {
    const { spec, tmp, tmp2, ray } = this;
    const su = spec.suspension;
    const mass = spec.mass / 4;
    const omega = 2 * Math.PI * su.frequency;
    const k = mass * omega * omega;
    const c = 2 * su.damping * mass * omega;
    // Длина в покое такая, чтобы под собственным весом кузов стоял на rideHeight.
    const sag = CONFIG.sim.gravity / (omega * omega);
    const rest = spec.rideHeight + this.mountY - spec.wheelRadius + sag;
    const lift = 0.35;
    for (const w of this.wheels) {
      rotate(this.rot, w.lx, this.mountY + lift, w.lz, tmp);
      ray.origin.x = this.pos.x + tmp.x;
      ray.origin.y = this.pos.y + tmp.y;
      ray.origin.z = this.pos.z + tmp.z;
      ray.dir.x = -this.up.x; ray.dir.y = -this.up.y; ray.dir.z = -this.up.z;
      const hit = this.world.castRayAndGetNormal(ray, lift + rest + spec.wheelRadius, true, RAPIER.QueryFilterFlags.EXCLUDE_DYNAMIC, WHEEL_RAY, undefined, this.body);
      if (!hit || this.up.y < 0.2) {
        w.grounded = false; w.load = 0;
        w.drop += (rest - w.drop) * damp(18, dt);
        continue;
      }
      const dist = hit.timeOfImpact;
      w.grounded = true;
      w.cx = ray.origin.x + ray.dir.x * dist;
      w.cy = ray.origin.y + ray.dir.y * dist;
      w.cz = ray.origin.z + ray.dir.z * dist;
      w.nx = hit.normal.x; w.ny = hit.normal.y; w.nz = hit.normal.z;
      w.surface = this.physics.surfaceOf(hit.collider, w.cx, w.cz);
      w.loose = w.surface === 'grass' || w.surface === 'ground' || w.surface === 'ditch';
      const length = dist - lift - spec.wheelRadius;
      w.drop = Math.max(length, rest - su.travel);
      // Мелкие неровности: на траве и земле машину потряхивает, на асфальте нет.
      const x = rest - length + CONFIG.surfaces[w.surface].rough * Math.sin(w.cx * 2.3 + 1.7 * Math.sin(w.cz * 1.9)) * Math.sin(w.cz * 2.7 + w.cx * 0.6);
      this.body.velocityAtPoint(ray.origin, tmp2);
      const vUp = tmp2.x * w.nx + tmp2.y * w.ny + tmp2.z * w.nz;
      let f = k * x - c * vUp;
      // Отбойник в конце хода.
      const over = x - su.travel;
      if (over > 0) f += k * 6 * over;
      f = clamp(f, 0, mass * CONFIG.sim.gravity * 9);
      w.load += (f / (mass * CONFIG.sim.gravity) - w.load) * damp(CONFIG.driving.load.rate, dt);
      f *= dt;
      tmp2.x = w.nx * f; tmp2.y = w.ny * f; tmp2.z = w.nz * f;
      this.body.applyImpulseAtPoint(tmp2, ray.origin, true);
    }
  }

  private updateBodyLean(dt: number): void {
    const b = this.spec.body;
    const w = 2 * Math.PI * b.frequency;
    const g = CONFIG.sim.gravity;
    // В левом повороте кузов валится вправо, при торможении клюёт носом.
    const rollTarget = (this.pOut.ay / g) * b.rollPerG;
    const pitchTarget = (-this.pOut.ax / g) * b.pitchPerG;
    this.rollVel += ((rollTarget - this.roll) * w * w - 2 * b.damping * w * this.rollVel) * dt;
    this.pitchVel += ((pitchTarget - this.pitch) * w * w - 2 * b.damping * w * this.pitchVel) * dt;
    this.roll += this.rollVel * dt;
    this.pitch += this.pitchVel * dt;
  }

  private updateWheels(dt: number): void {
    for (const w of this.wheels) {
      let v = this.vx;
      if (!w.front) v = this.handbrake ? 0 : v + this.wheelspin * 9 * (this.reversing ? -1 : 1);
      w.spin = (w.spin + (v / this.spec.wheelRadius) * dt) % (Math.PI * 2);
      w.slip = w.grounded ? (w.front ? this.slipFront : this.slipRear) : 0;
    }
  }
}
