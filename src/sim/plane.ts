import { CONFIG } from '../config';
import { clamp, wrapAngle } from '../world/math';

const C = CONFIG.plane, G = CONFIG.sim.gravity;

/** Всё от −1 до 1. pitch > 0 нос вверх, roll > 0 крен влево, yaw > 0 нос влево, lever двигает рычаг газа. */
export interface FlyInput { lever: number; pitch: number; roll: number; yaw: number; /** Тормоз колёс. */ stop: boolean }
export const emptyFly = (): FlyInput => ({ lever: 0, pitch: 0, roll: 0, yaw: 0, stop: false });
export type FlyMode = 'arcade' | 'simulator';

/** Что окружает самолёт: высота земли и крыши под точкой. */
export interface AirWorld { ground(x: number, z: number): number; /** Верх дома над точкой или −Infinity. */ roof(x: number, z: number): number; /** Верх кроны, если точка внутри дерева. */ tree(x: number, z: number): number }

/** Точки корпуса, которыми самолёт задевает землю и дома: нос, концы крыльев, хвост, брюхо, киль. */
const HULL: readonly (readonly [number, number, number])[] = [[0, 0, 3.1], [5.3, 0.95, 0.2], [-5.3, 0.95, 0.2], [0, 0.2, -4.9], [0, -0.72, 0.5], [0, 1.6, -4.7]];
const BELLY = 4;

/**
 * Лёгкий винтовой самолёт: подъёмная сила и сопротивление крыла, сваливание, закрылки, шасси на пружинах.
 * Силы одинаковы в обоих режимах. «Аркада» сама держит крен и угол набора и не даёт сорваться, «Симулятор» отдаёт рули игроку.
 */
export class Plane {
  readonly pos = { x: 0, y: 0, z: 0 };
  readonly prev = { x: 0, y: 0, z: 0 };
  readonly vel = { x: 0, y: 0, z: 0 };
  /** Поворот корпуса в мир: сейчас и на прошлом шаге. */
  readonly rot = { x: 0, y: 0, z: 0, w: 1 };
  readonly prevRot = { x: 0, y: 0, z: 0, w: 1 };
  /** Угловые скорости в осях корпуса: x тангаж (нос вниз > 0), y рыскание влево, z крен (правое крыло вниз > 0). */
  readonly spin = { x: 0, y: 0, z: 0 };
  mode: FlyMode = 'arcade';
  throttle = 0;
  /** Обороты винта 0..1: отстают от рычага. */
  rpm = 0.12;
  /** Положение закрылков 0..2 и насколько они вышли. */
  flaps = 0;
  flapsAt = 0;
  gearDown = true;
  /** 1 шасси выпущено, 0 убрано. */
  gear = 1;
  /** Отклонение рулей для рисования, −1..1. */
  readonly surface = { elevator: 0, aileron: 0, rudder: 0 };
  /** Обжатие колёс, м, и их вращение. */
  readonly squash = [0, 0, 0];
  roll = 0;
  onGround = true;
  /** Насколько близко срыв, 0..1, и сорвались ли. */
  stall = 0;
  stalled = false;
  crashed = false;
  /** Сила последнего касания полосы, м/с. Звук и камера читают и обнуляют. */
  touch = 0;
  /** Углы для приборов: тангаж, крен (> 0 левое крыло вниз), курс. */
  pitch = 0;
  bank = 0;
  yaw = 0;
  /** Высота, которую «Аркада» держит, когда рули отпущены. */
  private hold = 0;
  private level = false;
  private wingDrop = 1;
  private time = 0;
  // Оси корпуса в мире.
  readonly fwd = { x: 0, y: 0, z: 1 };
  readonly up = { x: 0, y: 1, z: 0 };
  readonly left = { x: 1, y: 0, z: 0 };
  private readonly world: AirWorld;

  constructor(world: AirWorld) { this.world = world; }

  get speed(): number { return Math.hypot(this.vel.x, this.vel.y, this.vel.z); }
  /** Высота над землёй. */
  get height(): number { return this.pos.y - this.world.ground(this.pos.x, this.pos.z); }

  /** Стоит на колёсах, двигатель на малом газу. */
  place(x: number, z: number, yaw: number): void {
    const { pos, prev, vel, rot, prevRot, spin } = this;
    pos.x = prev.x = x; pos.z = prev.z = z; pos.y = prev.y = this.world.ground(x, z) + 1.26;
    vel.x = vel.y = vel.z = spin.x = spin.y = spin.z = 0;
    rot.x = rot.z = 0; rot.y = Math.sin(yaw / 2); rot.w = Math.cos(yaw / 2);
    Object.assign(prevRot, rot);
    this.throttle = 0; this.rpm = 0.12; this.flaps = this.flapsAt = 1; this.gearDown = true; this.gear = 1; this.crashed = this.stalled = false; this.stall = 0; this.onGround = true;
    this.squash.fill(0);
    this.axes();
  }

  private axes(): void {
    const { x, y, z, w } = this.rot, { fwd, up, left } = this;
    fwd.x = 2 * (x * z + w * y); fwd.y = 2 * (y * z - w * x); fwd.z = 1 - 2 * (x * x + y * y);
    up.x = 2 * (x * y - w * z); up.y = 1 - 2 * (x * x + z * z); up.z = 2 * (y * z + w * x);
    left.x = 1 - 2 * (y * y + z * z); left.y = 2 * (x * y + w * z); left.z = 2 * (x * z - w * y);
    this.pitch = Math.asin(clamp(fwd.y, -1, 1)); this.yaw = Math.atan2(fwd.x, fwd.z);
    this.bank = Math.atan2(-left.y, up.y);
  }

  /** Точка корпуса в мире. */
  point(b: readonly [number, number, number] | readonly number[], out: { x: number; y: number; z: number }): void {
    const { pos, fwd, up, left } = this, [a, c, d] = b as readonly [number, number, number];
    out.x = pos.x + left.x * a + up.x * c + fwd.x * d; out.y = pos.y + left.y * a + up.y * c + fwd.y * d; out.z = pos.z + left.z * a + up.z * c + fwd.z * d;
  }

  step(input: FlyInput, dt: number): void {
    const { pos, prev, rot, prevRot } = this;
    prev.x = pos.x; prev.y = pos.y; prev.z = pos.z;
    prevRot.x = rot.x; prevRot.y = rot.y; prevRot.z = rot.z; prevRot.w = rot.w;
    this.time += dt;
    this.throttle = clamp(this.throttle + input.lever * C.lever * dt, 0, 1);
    this.rpm += ((this.crashed ? 0 : 0.12 + this.throttle * 0.88) - this.rpm) * Math.min(1, dt * 2.4);
    this.gear = clamp(this.gear + (this.gearDown ? dt : -dt) / C.gearTime, 0, 1);
    const flap = C.lift.flaps.length - 1, want = clamp(this.flaps, 0, flap);
    this.flapsAt += clamp(want - this.flapsAt, -dt / C.flapTime, dt / C.flapTime);
    if (this.crashed) { this.wreck(dt); return; }
    this.fly(input, dt / 2); this.fly(input, dt / 2);
    this.collide();
  }

  private readonly force = { x: 0, y: 0, z: 0 };
  private readonly torque = { x: 0, y: 0, z: 0 };
  private readonly at = { x: 0, y: 0, z: 0 };

  private fly(input: FlyInput, dt: number): void {
    const { pos, vel, rot, spin, fwd, up, left, force, torque, surface } = this, { lift, drag, inertia } = C;
    const v = Math.max(0.1, this.speed), u = vel.x * fwd.x + vel.y * fwd.y + vel.z * fwd.z, w = vel.x * up.x + vel.y * up.y + vel.z * up.z, s = vel.x * left.x + vel.y * left.y + vel.z * left.z;
    // Угол атаки и скольжения.
    const alpha = Math.atan2(-w, Math.max(0.5, Math.abs(u))), beta = Math.atan2(s, Math.max(0.5, Math.abs(u)));
    const rho = C.air * Math.exp(-pos.y / C.airFall), q = 0.5 * rho * v * v, k = Math.floor(this.flapsAt), t = this.flapsAt - k, level = (a: readonly number[]) => a[k]! + ((a[k + 1] ?? a[k]!) - a[k]!) * t;
    const edge = lift.stall - this.flapsAt * 0.02, bonus = level(lift.flaps);
    // До критического угла сила растёт прямо, за ним поток отрывается и крыло держит как плоская доска.
    const line = lift.zero + bonus + lift.slope * alpha, plate = 1.05 * Math.sin(2 * alpha), over = clamp((Math.abs(alpha) - edge) / 0.09, 0, 1), keep = 1 - over * over * (3 - 2 * over);
    // У самой земли крыло держит лучше.
    const height = this.height, near = Math.max(0, 1 - Math.max(0, height - 1) / C.span), cl = line * keep + plate * (1 - keep), cd = drag.body + drag.induced * cl * cl * (1 - 0.35 * near) + level(drag.flaps) + drag.gear * this.gear + (1 - keep) * 1.3 * Math.sin(alpha) ** 2 + 0.25 * beta * beta;
    this.stalled = over > 0.35 && v > 12 && !this.onGround;
    this.stall = this.onGround ? 0 : clamp((alpha - edge + 0.075) / 0.075, 0, 1);
    const L = q * C.area * cl, D = q * C.area * cd, thrust = Math.min(C.pull, (C.power * this.rpm) / Math.max(20, u)) * this.rpm * this.rpm * (rho / C.air);
    // Подъёмная сила поперёк потока в плоскости симметрии: поток × лево.
    let lx = (vel.y * left.z - vel.z * left.y) / v, ly = (vel.z * left.x - vel.x * left.z) / v, lz = (vel.x * left.y - vel.y * left.x) / v;
    const ll = Math.hypot(lx, ly, lz) || 1; lx /= ll; ly /= ll; lz /= ll;
    const side = -q * C.area * drag.side * beta;
    force.x = lx * L - (vel.x / v) * D + fwd.x * thrust + left.x * side;
    force.y = ly * L - (vel.y / v) * D + fwd.y * thrust + left.y * side - C.mass * G;
    force.z = lz * L - (vel.z / v) * D + fwd.z * thrust + left.z * side;

    // Рули. Их сила растёт со скоростным напором.
    const auth = clamp(q / 900, 0, 1.7), air = auth * keep;
    let el = input.pitch, ail = input.roll, rud = input.yaw;
    if (this.onGround || this.mode !== 'arcade') this.level = false;
    if (this.mode === 'arcade') {
      const { bank, climb, dive } = C.arcade;
      // Ось x корпуса смотрит влево: крен влево это вращение вокруг носа в минус.
      const wantBank = this.onGround ? 0 : clamp(input.roll + input.yaw, -1, 1) * bank, path = Math.asin(clamp(vel.y / v, -1, 1));
      ail = clamp((wantBank - this.bank) * C.arcade.aileron + spin.z * C.arcade.calm, -1, 1);
      if (this.onGround) el = input.pitch > 0 && v > 24 ? 0.55 * input.pitch : 0;
      else {
        // Держим угол траектории, а не носа: отпустил рычаг, самолёт выровнялся и дальше держит эту высоту.
        if (Math.abs(input.pitch) > 0.04) this.level = false; else if (!this.level && Math.abs(path) < 0.05) { this.level = true; this.hold = pos.y; }
        this.hold = this.level ? clamp(this.hold, pos.y - 30, pos.y + 30) : pos.y;
        const goal = Math.abs(input.pitch) <= 0.04 ? (this.level ? clamp((this.hold - pos.y) * 0.012, -0.1, 0.1) : path * -C.arcade.even) : input.pitch > 0 ? input.pitch * climb * clamp((v - 27) / 14, 0.12, 1) : input.pitch * dive;
        const need = clamp((goal - path) * C.arcade.pitch, -C.arcade.push, C.arcade.pull) / Math.max(0.35, Math.cos(this.bank));
        // Угол атаки, который даёт нужную перегрузку; до срыва остаётся запас.
        const g = (C.mass * G * Math.max(0.35, Math.cos(path)) * (1 / Math.max(0.42, Math.cos(this.bank)) + need * clamp(v / 45, 0.3, 1.5))) / Math.max(200, q * C.area);
        const a = clamp((g - lift.zero - bonus) / lift.slope, -0.2, edge - 0.045);
        // В вираже нос всё время идёт по кругу вверх: эту скорость вращения и устойчивость крыла руль перекрывает заранее.
        const turn = (G * Math.tan(Math.abs(this.bank)) * Math.sin(Math.abs(this.bank))) / Math.max(25, v);
        const ahead = ((a - 0.03) * 7.5 * 0.35 * auth + turn * 3.4 * Math.sqrt(auth)) / (2.9 * (auth + this.rpm * 0.12) || 1);
        el = clamp(ahead + (a - alpha) * 7.5 + (spin.x + turn) * 0.9, -1, 1);
      }
      // Педали сами гасят скольжение; на земле они поворачивают носовое колесо.
      rud = this.onGround ? clamp(input.roll + input.yaw, -1, 1) : clamp(beta * 3 + input.yaw * 0.5, -1, 1);
    }
    const quick = Math.min(1, dt * (this.mode === 'arcade' ? C.arcade.servo : 9));
    surface.elevator += (el - surface.elevator) * quick; surface.aileron += (ail - surface.aileron) * quick; surface.rudder += (rud - surface.rudder) * quick;
    // Моменты: устойчивость, рули, гашение вращения воздухом. Обдув винта помогает хвосту на малой скорости.
    const tail = auth + this.rpm * 0.12, trim = this.mode === 'simulator' ? 0.035 : 0;
    torque.x = inertia.pitch * (-(surface.elevator + trim) * (this.mode === 'arcade' ? 2.9 : 2.1) * tail * (0.35 + 0.65 * keep) + (alpha - 0.03) * 7.5 * auth * (this.mode === 'arcade' ? 0.35 : 1) - spin.x * 3.4 * Math.sqrt(auth));
    // Лево корпуса это +X: положительный момент по x опускает нос.
    torque.y = inertia.yaw * (surface.rudder * 1.5 * tail + beta * 4.2 * auth - spin.y * 1.7 * Math.sqrt(auth) + (this.mode === 'simulator' ? surface.aileron * -0.12 * air : 0));
    torque.z = inertia.roll * (-surface.aileron * (this.mode === 'arcade' ? C.arcade.roll : 6.2) * air - spin.z * 4.6 * Math.sqrt(auth) + (this.bank * 0.12 + beta * 1.1) * auth);
    // Срыв: одно крыло перестаёт держать раньше другого, нос падает сам.
    if (over > 0.2 && !this.onGround) { if (over < 0.3) this.wingDrop = Math.sin(this.time * 7.3) > 0 ? 1 : -1; torque.z += inertia.roll * this.wingDrop * over * (this.mode === 'simulator' ? 2.6 : 0.5); torque.x += inertia.pitch * over * 1.5; }
    this.wheels(input, v, dt);

    vel.x += (force.x / C.mass) * dt; vel.y += (force.y / C.mass) * dt; vel.z += (force.z / C.mass) * dt;
    pos.x += vel.x * dt; pos.y += vel.y * dt; pos.z += vel.z * dt;
    spin.x += (torque.x / inertia.pitch) * dt; spin.y += (torque.y / inertia.yaw) * dt; spin.z += (torque.z / inertia.roll) * dt;
    spin.x = clamp(spin.x, -3, 3); spin.y = clamp(spin.y, -3, 3); spin.z = clamp(spin.z, -4, 4);
    // Поворот: угловая скорость задана в осях корпуса.
    const hx = spin.x * dt * 0.5, hy = spin.y * dt * 0.5, hz = spin.z * dt * 0.5, { x, y, z, w: rw } = rot;
    rot.x = x + rw * hx + y * hz - z * hy; rot.y = y + rw * hy + z * hx - x * hz; rot.z = z + rw * hz + x * hy - y * hx; rot.w = rw - x * hx - y * hy - z * hz;
    const n = 1 / Math.hypot(rot.x, rot.y, rot.z, rot.w);
    rot.x *= n; rot.y *= n; rot.z *= n; rot.w *= n;
    this.axes();
  }

  /** Стойки шасси: пружина, гашение, сцепление вбок, качение и тормоз. Без шасси самолёт скользит на брюхе. */
  private wheels(input: FlyInput, v: number, dt: number): void {
    const { at, vel, spin, fwd, left, up, force, torque, squash } = this, down = this.gear > 0.95;
    let touching = false;
    for (let i = 0; i < 3; i++) {
      const p = C.wheels[i]!;
      this.point(down ? p : i ? [p[0]! * 0.45, -0.72, -1.2] : BELLY_NOSE, at);
      const deep = this.world.ground(at.x, at.z) - at.y;
      if (deep <= 0) { squash[i] = 0; continue; }
      touching = true;
      const rx = at.x - this.pos.x, ry = at.y - this.pos.y, rz = at.z - this.pos.z;
      // Скорость точки касания: корпус ещё и вращается.
      const wx = left.x * spin.x + up.x * spin.y + fwd.x * spin.z, wy = left.y * spin.x + up.y * spin.y + fwd.y * spin.z, wz = left.z * spin.x + up.z * spin.y + fwd.z * spin.z;
      const px = vel.x + wy * rz - wz * ry, py = vel.y + wz * rx - wx * rz, pz = vel.z + wx * ry - wy * rx;
      if (squash[i] === 0 && py < -0.4) { this.touch = Math.max(this.touch, -py); if (-py > C.hard + (this.mode === 'arcade' ? 2.5 : 0)) this.crash(); }
      squash[i] = Math.min(0.35, deep);
      const N = Math.max(0, C.spring * Math.min(deep, 0.4) - C.damper * py);
      // Направление качения. Носовое колесо поворачивают педали, сильнее на малой скорости.
      const steer = i === 0 && down ? this.surface.rudder * 0.55 * clamp(1 - v / 38, 0.05, 1) : 0, cs = Math.cos(steer), sn = Math.sin(steer), flat = Math.hypot(fwd.x, fwd.z) || 1;
      const fx = fwd.x / flat, fz = fwd.z / flat, dx = fx * cs + fz * sn, dz = fz * cs - fx * sn, along = px * dx + pz * dz, across = px * dz - pz * dx;
      const stop = down ? C.roll + (input.stop && i ? C.brake : 0) + (input.stop && v < 1.5 ? 0.3 : 0) : 0.45, lim = N * (down ? C.grip : 0.5);
      const fa = -clamp(along * (C.mass / 3 / dt) * 0.5, -N * stop, N * stop), fc = -clamp(across * (C.mass / 3 / dt) * 0.22, -lim, lim);
      const X = dx * fa + dz * fc, Z = dz * fa - dx * fc;
      force.x += X; force.y += N; force.z += Z;
      const tx = ry * Z - rz * N, ty = rz * X - rx * Z, tz = rx * N - ry * X;
      torque.x += tx * left.x + ty * left.y + tz * left.z; torque.y += tx * up.x + ty * up.y + tz * up.z; torque.z += tx * fwd.x + ty * fwd.y + tz * fwd.z;
      if (down) this.roll = along; else if (v > 3) this.touch = Math.max(this.touch, 0.8);
    }
    this.onGround = touching;
  }

  /** Корпус задел землю, дом или дерево. */
  private collide(): void {
    const { at, world } = this, low = this.height < 190;
    if (!low) return;
    for (let i = 0; i < HULL.length; i++) {
      if (i === BELLY && this.gear < 0.95) continue;
      this.point(HULL[i]!, at);
      const g = world.ground(at.x, at.z);
      if (at.y < g - 0.05) { if (this.speed > 7) { this.crash(); return; } continue; }
      if (at.y < world.roof(at.x, at.z) || at.y < world.tree(at.x, at.z)) { this.crash(); return; }
    }
  }
  crash(): void {
    if (this.crashed) return;
    this.crashed = true; this.touch = Math.max(this.touch, 9);
    this.vel.x *= 0.35; this.vel.z *= 0.35; this.vel.y = Math.min(0, this.vel.y * 0.3);
  }
  /** Обломки падают и останавливаются. */
  private wreck(dt: number): void {
    const { pos, vel, spin } = this, g = this.world.ground(pos.x, pos.z) + 0.55;
    vel.y -= G * dt; pos.x += vel.x * dt; pos.y += vel.y * dt; pos.z += vel.z * dt;
    if (pos.y < g) { pos.y = g; vel.y = 0; const k = Math.exp(-3 * dt); vel.x *= k; vel.z *= k; }
    spin.x = spin.y = spin.z = 0;
  }
  /** Самолёт без пилота: улетает по прямой и плавно снижается. */
  drift(dt: number): void { AUTO.pitch = -0.12; AUTO.lever = this.throttle > 0.45 ? -1 : 0; const { mode } = this; this.mode = 'arcade'; this.step(AUTO, dt); this.mode = mode; }
}
const BELLY_NOSE = [0, -0.72, 1.6] as const;
const AUTO = emptyFly();
export const heading = (yaw: number): number => Math.round((((Math.PI - wrapAngle(yaw)) / Math.PI) * 180 + 360) % 360);
