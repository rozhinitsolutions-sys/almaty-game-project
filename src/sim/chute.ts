import { CONFIG } from '../config';
import { clamp, damp, wrapAngle } from '../world/math';
import type { AirWorld } from './plane';

const C = CONFIG.chute, G = CONFIG.sim.gravity;

/** x вправо, z вперёд относительно камеры (в падении) или купола; yaw — куда смотрит камера. */
export interface DiveInput { x: number; z: number; yaw: number }

/** Прыжок: свободное падение, раскрытие, полёт под куполом и касание земли. */
export class Chute {
  readonly pos = { x: 0, y: 0, z: 0 };
  readonly prev = { x: 0, y: 0, z: 0 };
  readonly vel = { x: 0, y: 0, z: 0 };
  yaw = 0;
  /** 0 сложен, 1 наполнен. */
  open = 0;
  opening = false;
  /** Наклон под куполом: крен в повороте и качание вперёд, рад. */
  bank = 0;
  swing = 0;
  /** Падающий: 0 плашмя, 1 вниз головой. */
  dive = 0;
  /** Клеванты: 0 отпущены, 1 затянуты; −1 разгон. */
  brake = 0;
  /** Стоит на крыше: купол тянет его к краю. */
  onRoof = false;
  /** Скорость касания, м/с. Больше нуля только на шаге приземления. */
  landed = 0;
  /** Купол раскрылся на этом шаге: для звука и рывка. */
  jerk = 0;
  private turn = 0;
  private readonly world: AirWorld;
  constructor(world: AirWorld) { this.world = world; }

  get height(): number { return this.pos.y - this.world.ground(this.pos.x, this.pos.z); }
  get speed(): number { return Math.hypot(this.vel.x, this.vel.y, this.vel.z); }

  start(x: number, y: number, z: number, vx: number, vy: number, vz: number, yaw: number): void {
    const { pos, prev, vel } = this;
    pos.x = prev.x = x; pos.y = prev.y = y; pos.z = prev.z = z; vel.x = vx; vel.y = vy; vel.z = vz;
    this.yaw = yaw; this.open = this.bank = this.swing = this.dive = this.brake = this.turn = this.landed = this.jerk = 0; this.opening = this.onRoof = false; this.wing = 1;
  }
  /** Старт со склона: крыло наполнено ветром ещё на земле и снижается медленнее парашюта. */
  soar(x: number, y: number, z: number, yaw: number): void {
    this.start(x, y, z, Math.sin(yaw) * 8, 1.5, Math.cos(yaw) * 8, yaw);
    this.opening = true; this.open = 1; this.wing = C.wing;
  }
  /** Во сколько раз снижение меньше обычного. */
  wing = 1;
  pull(): void { if (!this.opening) { this.opening = true; this.jerk = Math.max(this.jerk, this.speed / 6); } }

  step(input: DiveInput, dt: number): void {
    const { pos, prev, vel, world } = this;
    prev.x = pos.x; prev.y = pos.y; prev.z = pos.z;
    this.landed = 0;
    if (!this.opening && this.height < C.rescue && vel.y < -20) this.pull();
    if (this.opening) this.open = Math.min(1, this.open + dt / C.open);
    if (!this.opening) this.drop(input, dt); else this.glide(input, dt);
    // Дома: внутрь стены не войти, на крыше ноги стоят, пока купол не стащит за край.
    const nx = pos.x + vel.x * dt, nz = pos.z + vel.z * dt, ny = pos.y + vel.y * dt, roof = world.roof(nx, nz);
    this.onRoof = false;
    if (ny < roof) {
      if (pos.y >= roof - 1.4) {
        // Ступили на крышу: бежим вперёд до края.
        pos.x = nx; pos.z = nz; pos.y = Math.max(roof, ny); vel.y = Math.max(vel.y, -0.5); this.onRoof = true;
        const s = Math.sin(this.yaw), c = Math.cos(this.yaw); vel.x = s * 4.2; vel.z = c * 4.2;
      } else {
        // Стена: скользим вдоль неё вниз.
        if (pos.y >= world.roof(nx, pos.z)) pos.x = nx; else if (pos.y >= world.roof(pos.x, nz)) pos.z = nz;
        pos.y = ny; vel.x *= 0.6; vel.z *= 0.6; vel.y = Math.max(vel.y, -5);
      }
    } else { pos.x = nx; pos.y = ny; pos.z = nz; }
    const g = world.ground(pos.x, pos.z);
    if (pos.y <= g) { pos.y = g; this.landed = Math.max(0.5, -vel.y); }
  }

  private drop(input: DiveInput, dt: number): void {
    const { vel } = this, len = Math.min(1, Math.hypot(input.x, input.z)), s = Math.sin(input.yaw), c = Math.cos(input.yaw);
    // Вперёд до упора: руки к телу, вниз головой.
    this.dive += (clamp(input.z, 0, 1) - this.dive) * damp(1.6, dt);
    const top = C.flat + (C.dive - C.flat) * this.dive, tx = len > 0.05 ? (s * input.z - c * input.x) * C.track : 0, tz = len > 0.05 ? (c * input.z + s * input.x) * C.track : 0, k = damp(0.55, dt);
    vel.x += (tx - vel.x) * k; vel.z += (tz - vel.z) * k;
    vel.y -= G * (1 - Math.sign(-vel.y) * (vel.y / top) ** 2) * dt;
    if (Math.hypot(vel.x, vel.z) > 2) this.yaw += wrapAngle(Math.atan2(vel.x, vel.z) - this.yaw) * damp(1.5, dt);
    this.bank += (input.x * 0.4 - this.bank) * damp(3, dt);
  }

  private glide(input: DiveInput, dt: number): void {
    const { vel } = this, full = this.open * this.open;
    this.brake += (-input.z - this.brake) * damp(2.4, dt);
    const b = clamp(this.brake, 0, 1), f = clamp(-this.brake, 0, 1), along = C.glide[0]! + (C.slow[0]! - C.glide[0]!) * b + (C.fast[0]! - C.glide[0]!) * f;
    // Резко затянутые у земли клеванты на миг почти останавливают снижение.
    const flare = b * clamp(1 - (this.height - 1) / 7, 0, 1), sink = (C.glide[1]! + (C.slow[1]! - C.glide[1]!) * b + (C.fast[1]! - C.glide[1]!) * f) * (1 - 0.62 * flare) * this.wing + Math.abs(this.bank) * 2.2 * this.wing;
    this.turn += (-input.x * C.turn * full - this.turn) * damp(1.8, dt);
    this.yaw = wrapAngle(this.yaw + this.turn * dt);
    this.bank += (this.turn * 0.62 - this.bank) * damp(2.2, dt);
    const s = Math.sin(this.yaw), c = Math.cos(this.yaw), k = damp(0.4 + 2.6 * full, dt);
    this.swing += (clamp((Math.hypot(vel.x, vel.z) - along) * 0.05, -0.5, 0.7) - this.swing) * damp(2.5, dt);
    vel.x += (s * along * full - vel.x) * k; vel.z += (c * along * full - vel.z) * k;
    // Наполняется купол: падение гаснет за полторы секунды, а не мгновенно.
    const target = -(sink + (1 - full) * 40);
    vel.y += (target - vel.y) * damp(1.2 + 3.2 * full, dt);
  }
}
