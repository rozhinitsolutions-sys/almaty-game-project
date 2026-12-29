import { CONFIG } from '../config';
import { clamp, damp, smoothstep, wrapAngle } from '../world/math';
import type { AirWorld, FlyInput, FlyMode } from './plane';

const C = CONFIG.heli, G = CONFIG.sim.gravity;

/** Вертолёту нужно знать ещё и на что встать: floor — земля или плоская крыша под точкой, которая на высоте y. */
export interface HeliWorld extends AirWorld { floor(x: number, z: number, y: number): number }

/** Концы полозьев: по ним видно, на что опирается машина. */
const SKIDS: readonly (readonly [number, number, number])[] = [[1.05, -C.skid, 1.5], [-1.05, -C.skid, 1.5], [1.05, -C.skid, -1.3], [-1.05, -C.skid, -1.3]];
/** Чем можно задеть стену, дерево и землю: концы винта, нос, балка, хвостовой винт. */
const R = C.rotor, D = R * 0.707;
const HULL: readonly (readonly [number, number, number])[] = [[0, 2, R], [D, 2, D], [R, 2, 0], [D, 2, -D], [0, 2, -R], [-D, 2, -D], [-R, 2, 0], [-D, 2, D], [0, -0.2, 2.5], [0, 0.5, -4.2], [0, 0.3, -6.7], [0, 1.6, -6.4]];

/**
 * Вертолёт. Тяга винта направлена вдоль его оси: наклонил машину — она поехала в ту сторону.
 * «Аркада» сама держит высоту и гасит скорость, когда клавиши отпущены. «Симулятор» оставляет игроку рычаг шага и ничего не тормозит.
 */
export class Heli {
  readonly pos = { x: 0, y: 0, z: 0 };
  readonly prev = { x: 0, y: 0, z: 0 };
  readonly vel = { x: 0, y: 0, z: 0 };
  readonly rot = { x: 0, y: 0, z: 0, w: 1 };
  readonly prevRot = { x: 0, y: 0, z: 0, w: 1 };
  /** Скорость изменения углов: тангаж, курс, крен. */
  readonly spin = { x: 0, y: 0, z: 0 };
  mode: FlyMode = 'arcade';
  /** Рычаг шага 0..1: половина удерживает машину в воздухе. */
  throttle = 0;
  /** Обороты винта 0..1. */
  rpm = 0;
  /** Двигатель работает. */
  running = false;
  onGround = true;
  crashed = false;
  /** Сколько прочности потрачено на удары, м/с. */
  damage = 0;
  /** Сила касания земли и удара о стену, м/с. Звук и камера читают и обнуляют. */
  touch = 0;
  hit = 0;
  /** Нос вверх > 0, левый борт вниз > 0, курс. */
  pitch = 0;
  bank = 0;
  yaw = 0;
  /** Отклонение ручки для рисования. */
  readonly stick = { pitch: 0, roll: 0 };
  /** Крыша машины под полозьями: её ставит симуляция. */
  prop = -Infinity;
  /** У вертолёта нет сваливания, но приборы и камера общие с самолётом. */
  readonly stall = 0;
  readonly fwd = { x: 0, y: 0, z: 1 };
  readonly up = { x: 0, y: 1, z: 0 };
  readonly left = { x: 1, y: 0, z: 0 };
  private readonly world: HeliWorld;
  private readonly at = { x: 0, y: 0, z: 0 };
  private readonly floors = [0, 0, 0, 0];

  constructor(world: HeliWorld) { this.world = world; }

  get speed(): number { return Math.hypot(this.vel.x, this.vel.y, this.vel.z); }
  /** Высота полозьев над землёй. */
  get height(): number { return this.pos.y - C.skid - this.world.ground(this.pos.x, this.pos.z); }
  /** Высота полозьев над тем, на что можно сесть. */
  get gap(): number { const { pos } = this; return pos.y - C.skid - this.world.floor(pos.x, pos.z, pos.y - C.skid); }

  /** Стоит на земле с выключенным двигателем. */
  place(x: number, z: number, yaw: number): void {
    const { pos, prev, vel, spin } = this;
    pos.x = prev.x = x; pos.z = prev.z = z; pos.y = prev.y = this.world.floor(x, z, -Infinity) + C.skid;
    vel.x = vel.y = vel.z = spin.x = spin.y = spin.z = 0;
    this.yaw = yaw; this.pitch = this.bank = 0; this.throttle = this.rpm = this.damage = this.touch = this.hit = 0; this.running = this.crashed = false; this.onGround = true; this.prop = -Infinity;
    this.turn(); Object.assign(this.prevRot, this.rot);
  }

  /** Углы → поворот и оси корпуса. */
  private turn(): void {
    const { rot, fwd, up, left } = this, sy = Math.sin(this.yaw / 2), cy = Math.cos(this.yaw / 2), sp = Math.sin(-this.pitch / 2), cp = Math.cos(this.pitch / 2), sb = Math.sin(-this.bank / 2), cb = Math.cos(this.bank / 2);
    const x0 = cy * sp, y0 = sy * cp, z0 = -sy * sp, w0 = cy * cp;
    rot.x = x0 * cb + y0 * sb; rot.y = y0 * cb - x0 * sb; rot.z = z0 * cb + w0 * sb; rot.w = w0 * cb - z0 * sb;
    const { x, y, z, w } = rot;
    fwd.x = 2 * (x * z + w * y); fwd.y = 2 * (y * z - w * x); fwd.z = 1 - 2 * (x * x + y * y);
    up.x = 2 * (x * y - w * z); up.y = 1 - 2 * (x * x + z * z); up.z = 2 * (y * z + w * x);
    left.x = 1 - 2 * (y * y + z * z); left.y = 2 * (x * y + w * z); left.z = 2 * (x * z - w * y);
  }
  point(b: readonly [number, number, number], out: { x: number; y: number; z: number }): void {
    const { pos, fwd, up, left } = this, [a, c, d] = b;
    out.x = pos.x + left.x * a + up.x * c + fwd.x * d; out.y = pos.y + left.y * a + up.y * c + fwd.y * d; out.z = pos.z + left.z * a + up.z * c + fwd.z * d;
  }

  private remember(): void {
    const { pos, prev, rot, prevRot } = this;
    prev.x = pos.x; prev.y = pos.y; prev.z = pos.z;
    prevRot.x = rot.x; prevRot.y = rot.y; prevRot.z = rot.z; prevRot.w = rot.w;
  }

  step(input: FlyInput, dt: number): void {
    const { pos, vel, spin, fwd, left, up, stick } = this;
    this.remember();
    this.rpm = clamp(this.rpm + (this.running && !this.crashed ? dt / C.spool : -dt / (this.crashed ? 1 : C.wind)), 0, 1);
    if (this.crashed) { this.wreck(dt); return; }
    const easy = this.mode === 'arcade', ready = smoothstep(C.lift - 0.12, C.lift, this.rpm), flat = Math.hypot(fwd.x, fwd.z) || 1;
    const u = (vel.x * fwd.x + vel.z * fwd.z) / flat, s = (vel.x * left.x + vel.z * left.z) / (Math.hypot(left.x, left.z) || 1), run = Math.abs(u);
    if (!easy) this.throttle = clamp(this.throttle + input.lever * C.lever * dt, 0, 1);
    const lift = easy ? input.lever : (this.throttle - 0.5) * 2, resting = this.onGround && (lift <= 0.02 || ready < 1);

    // Куда наклониться. Отпустили ручку — «Аркада» сама гасит скорость, пробел тормозит сильнее.
    let pitch = input.pitch > 0 ? input.pitch * C.brake : input.pitch * C.tilt, bank = input.roll * C.bank;
    if (easy || input.stop) {
      const force = input.stop ? 0.06 : 0.022, most = input.stop ? C.brake : 0.16;
      if (Math.abs(input.pitch) < 0.05 || input.stop) pitch = clamp(u * force, -most, most);
      if (Math.abs(input.roll) < 0.05 || input.stop) bank = clamp(-s * force * 1.4, -most, most);
    }
    if (resting) { pitch = Math.atan2((this.floors[0]! + this.floors[1]! - this.floors[2]! - this.floors[3]!) / 2, 2.8); bank = Math.atan2((this.floors[1]! + this.floors[3]! - this.floors[0]! - this.floors[2]!) / 2, 2.1); pitch = clamp(pitch, -0.4, 0.4); bank = clamp(bank, -0.4, 0.4); }
    // Пружина с гашением: машина тяжёлая и отвечает не сразу.
    const k = C.ease * (resting ? 3 : 1), a = k * k;
    spin.x += ((pitch - this.pitch) * a - spin.x * k * 1.9) * dt; spin.z += ((bank - this.bank) * a - spin.z * k * 1.9) * dt;
    const slow = 1 - 0.65 * smoothstep(12, 45, run), arc = resting ? 0 : ((easy ? 1.6 : 1) * (G * Math.tan(this.bank)) / Math.max(14, run)) * smoothstep(5, 18, u);
    spin.y += ((resting ? 0 : input.yaw * C.turn * slow * ready + arc) - spin.y) * damp(resting ? 9 : 3.4, dt);
    this.pitch += spin.x * dt; this.bank += spin.z * dt; this.yaw = wrapAngle(this.yaw + spin.y * dt);
    stick.pitch += (input.pitch - stick.pitch) * damp(9, dt); stick.roll += (input.roll - stick.roll) * damp(9, dt);
    this.turn();

    // Тяга вдоль оси винта. Столько, чтобы вертикальная скорость пришла к заданной.
    const thin = smoothstep(C.ceiling + 300, C.ceiling - 500, pos.y);
    let pull = 0;
    if (!resting) {
      if (easy) {
        const want = lift > 0 ? lift * C.climb * thin : lift * C.sink * (this.gap < 12 ? 0.22 + 0.78 * clamp(this.gap / 12, 0, 1) : 1) - (1 - thin) * 2;
        pull = (G + clamp((want - vel.y) * C.pull, -G * 0.7, G * 0.75)) / Math.max(0.6, up.y);
        this.throttle += (clamp(pull / G / 2, 0, 1) - this.throttle) * damp(4, dt);
      } else pull = this.throttle * 2 * G * (0.75 + 0.25 * thin) * (1 + 0.12 * smoothstep(6, 22, run) + 0.1 * smoothstep(6, 0, this.gap));
      pull *= ready;
    } else if (easy) this.throttle += (0 - this.throttle) * damp(4, dt);
    const v = this.speed, drag = C.drag * v, side = C.side * smoothstep(4, 20, run) + (easy ? 0.05 : 0.02);
    vel.x += (up.x * pull - vel.x * drag - left.x * s * side) * dt; vel.z += (up.z * pull - vel.z * drag - left.z * s * side) * dt;
    vel.y += (up.y * pull - G - vel.y * (drag + (easy ? 0 : 0.08))) * dt;
    pos.x += vel.x * dt; pos.y += vel.y * dt; pos.z += vel.z * dt;
    this.stand(dt);
    this.collide();
  }

  /** Полозья на земле или на крыше. */
  private stand(dt: number): void {
    const { at, pos, vel, world, floors } = this;
    let floor = this.prop, high = -1;
    for (let i = 0; i < 4; i++) {
      this.point(SKIDS[i]!, at);
      floors[i] = world.floor(at.x, at.z, pos.y - C.skid);
      if (floors[i]! > floor) { floor = floors[i]!; high = i; }
    }
    const deep = floor - (pos.y - C.skid);
    if (deep < 0) { this.onGround = false; return; }
    if (!this.onGround && vel.y < -0.25) { this.touch = Math.max(this.touch, -vel.y); if (-vel.y > C.hard) { pos.y = floor + C.skid; this.crash(); return; } }
    this.onGround = true;
    pos.y += Math.min(deep, 6 * dt + Math.max(0, -vel.y) * dt);
    vel.y = Math.max(0, vel.y);
    const k = Math.exp(-3.2 * dt); vel.x *= k; vel.z *= k;
    // Край крыши: середина висит в пустоте, машина сползает с него.
    if (high >= 0 && world.floor(pos.x, pos.z, pos.y - C.skid) < floor - 1.2) { this.point(SKIDS[high]!, at); const dx = pos.x - at.x, dz = pos.z - at.z, l = Math.hypot(dx, dz) || 1; vel.x += (dx / l) * 7 * dt; vel.z += (dz / l) * 7 * dt; }
  }

  /** Винт или корпус задел дом, дерево или склон: слабый удар отбрасывает, сильный ломает. */
  private collide(): void {
    const { at, pos, vel, world } = this;
    if (this.height > 190) return;
    for (let i = 0; i < HULL.length; i++) {
      this.point(HULL[i]!, at);
      if (at.y >= world.roof(at.x, at.z) && at.y >= world.tree(at.x, at.z) && at.y >= world.ground(at.x, at.z)) continue;
      const dx = at.x - pos.x, dz = at.z - pos.z, l = Math.hypot(dx, dz) || 1, nx = dx / l, nz = dz / l, into = vel.x * nx + vel.z * nz, power = Math.max(1, into, -vel.y);
      this.damage += power * 0.35; this.hit = Math.max(this.hit, power);
      if (power > C.wall || this.damage > C.tough) { this.crash(); return; }
      pos.x -= nx * 0.16; pos.z -= nz * 0.16;
      const back = Math.max(0, into) * 1.35 + 1.2; vel.x -= nx * back; vel.z -= nz * back; vel.y *= 0.6;
      return;
    }
  }

  crash(): void {
    if (this.crashed) return;
    this.crashed = true; this.running = false; this.touch = Math.max(this.touch, 9);
    this.vel.x *= 0.35; this.vel.z *= 0.35; this.vel.y = Math.min(0, this.vel.y * 0.3);
  }
  private wreck(dt: number): void {
    const { pos, vel, spin } = this, g = this.world.floor(pos.x, pos.z, pos.y - 0.8) + 0.95;
    vel.y -= G * dt; pos.x += vel.x * dt; pos.y += vel.y * dt; pos.z += vel.z * dt;
    this.onGround = pos.y <= g;
    if (this.onGround) { pos.y = g; vel.y = 0; const k = Math.exp(-3 * dt); vel.x *= k; vel.z *= k; }
    spin.x = spin.y = spin.z = 0;
  }
  /** Без пилота: стоящая машина глушит винт, брошенная в воздухе снижается и садится или разбивается. */
  drift(dt: number): void {
    if (this.onGround && !this.crashed) {
      this.remember();
      this.running = false; this.rpm = Math.max(0, this.rpm - dt / C.wind); this.throttle = 0;
      this.vel.x = this.vel.y = this.vel.z = 0; return;
    }
    const { mode } = this;
    AUTO.lever = -0.7; this.mode = 'arcade'; this.step(AUTO, dt); this.mode = mode;
  }
}
const AUTO: FlyInput = { lever: 0, pitch: 0, roll: 0, yaw: 0, stop: false };
