import { CONFIG } from '../config';
import { clamp, damp } from '../world/math';
import type { WalkInput } from './walker';

/** На чём едет герой: номера уходят по сети, порядок не менять. */
export const ON_FOOT = 0, BICYCLE = 1, SCOOTER = 2;
export type CycleKind = 1 | 2;
const C = CONFIG.cycle, G = CONFIG.sim.gravity;

/**
 * Два колеса под героем. Велосипед разгоняет сила ног: чем быстрее едешь, тем меньше её остаётся на разгон,
 * в гору скорость падает, с горы катится сам. Самокат тянет мотор, и он же не даёт ехать быстрее положенного.
 */
export class Cycle {
  kind: CycleKind = BICYCLE;
  /** Скорость вдоль рамы, м/с. Назад — отталкиваясь ногой. */
  v = 0;
  /** Поворот руля, рад, плюс влево. */
  steer = 0;
  /** Наклон в повороте и по склону, рад. */
  lean = 0;
  pitch = 0;
  /** 0..1: крутит педали или держит газ. */
  effort = 0;
  /** Пройдено рамой, м: по этому крутятся колёса. */
  rolled = 0;
  /** Курс руля за шаг, рад. */
  turn = 0;

  start(kind: CycleKind): void { this.kind = kind; this.v = this.steer = this.lean = this.pitch = this.effort = this.turn = this.rolled = 0; }

  /** Один шаг: новая скорость и поворот. slope — тангенс подъёма по ходу, loose — трава под колёсами. */
  step(input: WalkInput, slope: number, loose: boolean, grounded: boolean, dt: number): void {
    const S = this.kind === BICYCLE ? C.bicycle : C.scooter, { v } = this, go = Math.max(0, input.z), stop = Math.max(0, -input.z), fast = Math.abs(v);
    let a = 0;
    if (grounded) {
      const rise = slope / Math.hypot(1, slope);
      a -= G * rise + Math.sign(v) * Math.min(fast / dt, G * (loose ? S.soft : S.roll)) + v * fast * S.drag;
      let pull = go * Math.min(S.force, (input.run ? S.sprint : S.power) / Math.max(fast, 0.5)) / S.mass;
      // Мотор держит предел: выше него не тянет, а под гору притормаживает.
      if (this.kind === SCOOTER) { pull *= clamp((S.top - v) * 2, 0, 1); if (v > S.top) a -= Math.min(2.2, (v - S.top) * 3); }
      a += pull;
      if (stop > 0) a -= v > 0.15 ? Math.min(stop * S.brake, v / dt) : v > -S.back ? 1.6 : 0;
      // Стоящего держит нога: с горы не скатывается.
      if (!go && !stop && fast < 0.35) { a = -v / dt; }
    }
    this.v = v + a * dt;
    this.effort += ((go > 0 && grounded ? go : 0) - this.effort) * damp(9, dt);
    // На скорости руль почти не поворачивают: дугу держит наклон.
    const most = Math.min(S.lock, Math.atan((S.corner * S.base) / Math.max(1, v * v))), want = clamp(-input.x, -1, 1) * most;
    this.steer += clamp(want - this.steer, -S.hand * dt, S.hand * dt);
    // Почти на месте раму переставляют ногами.
    const pivot = fast < 0.8 ? -clamp(input.x, -1, 1) * 1.5 * (1 - fast / 0.8) : 0, rate = (this.v * Math.tan(this.steer)) / S.base;
    this.turn = (grounded ? rate + pivot : rate) * dt;
    this.lean += (clamp(Math.atan((this.v * rate) / G), -0.62, 0.62) * (this.kind === SCOOTER ? 0.8 : 1) - this.lean) * damp(7, dt);
    this.pitch += (Math.atan(slope) - this.pitch) * damp(8, dt);
    this.rolled += this.v * dt;
  }

  /** Насколько за шаг повернулись педали, рад: человек сам переключает передачи и крутит около 80 раз в минуту. */
  pedal(dt: number): number { return this.kind === BICYCLE && this.effort > 0.08 && this.v > 0.1 ? (this.v / clamp(this.v * 0.75, 2.2, 7.5)) * Math.PI * 2 * dt * Math.min(1, this.effort * 1.4) : 0; }
}
