import { clamp, wrapAngle } from '../world/math';
import { CONFIG } from '../config';
import type { Route } from '../world/route';
import { type Car, emptyInput } from './car';
import type { Traffic } from './traffic';

const STEP = CONFIG.sim.step, P = CONFIG.pilot;

/** Водитель чужой машины: держит курс на точку, объезжает поток, сдаёт назад, если упёрся. Им ездят патруль и соперники. */
export class Pilot {
  /** Куда целимся. */
  readonly aim = { x: 0, z: 0 };
  /** Сколько раз подряд пришлось сдавать назад. */
  tries = 0;
  private readonly car: Car;
  private readonly traffic: Traffic;
  private readonly input = emptyInput();
  private readonly p = { x: 0, z: 0 };
  private readonly q = { x: 0, z: 0 };
  private stuck = 0;
  private back = 0;
  private dodge = 0;

  constructor(car: Car, traffic: Traffic) { this.car = car; this.traffic = traffic; }
  /** Снова на дороге: попытки выбраться помним. */
  ready(): void { this.stuck = this.back = this.dodge = 0; }
  reset(): void { this.stuck = this.back = this.dodge = this.tries = 0; }
  /** Перевернулся или не может выбраться: пора поставить заново. */
  get hopeless(): boolean { return this.car.upright < 0.35 || this.tries > 3; }

  /** Самая большая скорость, с которой впишемся в повороты впереди, м/с. grip: сколько бокового ускорения берём, м/с². */
  bend(route: Route, top: number, grip: number): number {
    const { p, q } = this, { done, total } = route, w = P.arc;
    let best = top;
    for (const d of P.ahead) {
      if (done + d + w > total) break;
      route.at(done + d, p); const mx = p.x, mz = p.z;
      route.at(Math.max(0, done + d - w), p); route.at(done + d + w, q);
      const turn = Math.abs(wrapAngle(Math.atan2(q.x - mx, q.z - mz) - Math.atan2(mx - p.x, mz - p.z)));
      if (turn < 0.04) continue;
      // Успеем ли притормозить: скорость в повороте и путь до него.
      const v2 = (grip * w) / turn;
      best = Math.min(best, Math.sqrt(v2 + 2 * P.brake * Math.max(0, d - w)));
    }
    return best;
  }

  /** Один шаг за рулём. want: желаемая скорость, м/с; 0 — встать. */
  drive(want: number): void {
    const { car, input, aim } = this, { pos } = car;
    this.avoid();
    const s = Math.sin(car.yaw), c = Math.cos(car.yaw), tx = aim.x + c * this.dodge, tz = aim.z - s * this.dodge, a = want === 0 ? 0 : wrapAngle(Math.atan2(tx - pos.x, tz - pos.z) - car.yaw);
    input.handbrake = false;
    if (this.back > 0) {
      this.back -= STEP;
      input.throttle = 0; input.brake = 0.75; input.steer = clamp(-a * 2.4, -1, 1);
    } else {
      if (Math.abs(a) > 1.7 && want > 0 && car.speed < 5) this.back = 1.1;
      if (Math.abs(a) > 0.9) want = Math.min(want, 7);
      const over = want - Math.max(0, car.vx);
      input.throttle = car.reversing ? 1 : clamp(over * 0.45, 0, 1); input.brake = car.reversing ? 0 : clamp(-over * 0.3, 0, 1); input.steer = clamp(a * 2.5, -1, 1);
      if (want === 0 && car.speed < 1) { input.throttle = input.brake = 0; input.handbrake = true; }
    }
    this.stuck = want > 2 && car.speed < 0.9 && this.back <= 0 ? this.stuck + STEP : Math.max(0, this.stuck - STEP * 0.5);
    if (this.stuck > 1.5) { this.stuck = 0; this.back = 1.3; this.tries++; }
    car.update(input, STEP);
  }

  /** Объезжает ближайшую машину потока впереди. */
  private avoid(): void {
    const { car, traffic } = this, { pos } = car, s = Math.sin(car.yaw), c = Math.cos(car.yaw);
    let best = 8 + car.speed * 0.9, side = 0;
    for (const o of traffic.cars) {
      if (!o.on || Math.abs(o.x - pos.x) > 34 || Math.abs(o.z - pos.z) > 34) continue;
      const dx = o.x - pos.x, dz = o.z - pos.z, along = dx * s + dz * c, lat = dx * c - dz * s;
      if (along > 1 && along < best && Math.abs(lat) < 2.3) { best = along; side = lat > 0.4 ? -3.1 + lat : 3.1 + lat; }
    }
    this.dodge += (side - this.dodge) * Math.min(1, STEP * 5);
  }
}
