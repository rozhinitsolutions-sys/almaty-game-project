import type { CarSpec } from '../config';
import { clamp, damp } from '../world/math';

/** Двигатель и автоматическая коробка. gear: -1 задняя, 0.. передние (0 = первая). */
export class Drivetrain {
  gear = 0;
  rpm: number;
  private shiftTimer = 0;
  private readonly spec: CarSpec;

  constructor(spec: CarSpec) {
    this.spec = spec;
    this.rpm = spec.engine.idleRpm;
  }

  get shifting(): boolean { return this.shiftTimer > 0; }

  reset(): void {
    this.gear = 0;
    this.rpm = this.spec.engine.idleRpm;
    this.shiftTimer = 0;
  }

  /** Момент по оборотам: ровная полка в середине, спад к отсечке. */
  static torqueCurve(rpm: number, redline: number): number {
    const x = rpm / redline;
    if (x >= 1) return 0;
    const t = x - 0.62;
    return clamp(1 - t * t * 1.35, 0.35, 1);
  }

  /** Возвращает силу на ведущих колёсах, Н (со знаком). */
  update(vx: number, throttle: number, reverse: boolean, wheelspin: number, sliding: boolean, slide: number, handbrake: boolean, dt: number): number {
    const e = this.spec.engine;
    if (reverse) this.gear = -1;
    else if (this.gear < 0) this.gear = 0;

    if (e.electric) return this.hum(vx, throttle, reverse, wheelspin, handbrake, e.electric, dt);
    const ratio = (this.gear < 0 ? e.reverseGear : e.gears[this.gear]!) * e.finalDrive;
    const wheelRpm = ((Math.abs(vx) / this.spec.wheelRadius) * 60) / (2 * Math.PI);
    // Пробуксовка поднимает обороты выше скорости дороги.
    const slipBoost = handbrake ? 0 : Math.max(wheelspin, slide * 0.9) * 0.45 * throttle;
    // Сцепление буксует на старте: двигатель не глохнет и сразу тянет.
    const launch = e.idleRpm + throttle * 2100;
    let target = Math.max(wheelRpm * ratio * (1 + slipBoost) + slipBoost * 1200, launch);
    if (handbrake) target = Math.max(e.idleRpm, throttle * e.redlineRpm * 0.93);
    target = Math.min(target, e.redlineRpm);

    if (this.shiftTimer > 0) {
      this.shiftTimer -= dt;
      target = Math.min(target, this.rpm);
    } else if (this.gear >= 0 && !handbrake) {
      const roadRpm = wheelRpm * ratio;
      if (roadRpm > e.upshiftRpm - (1 - throttle) * 1900 && this.gear < e.gears.length - 1 && !sliding) this.shift(1);
      // В заносе под газом держим вторую: на третьей тяги не хватит.
      else if (sliding && throttle > 0.7 && this.gear > 1 && roadRpm * (e.gears[this.gear - 1]! / e.gears[this.gear]!) < e.redlineRpm * 0.85) this.shift(-1);
      else if (this.gear > 0 && roadRpm < (e.downshiftRpm + throttle * 600) * (sliding ? 0.6 : 1)) this.shift(-1);
    }
    this.rpm += (target - this.rpm) * damp(this.rpm < target ? 14 : 9, dt);

    if (handbrake || this.shiftTimer > 0) return 0;
    const sign = this.gear < 0 ? -1 : 1;
    const drive = throttle * e.peakTorque * Drivetrain.torqueCurve(Math.max(wheelRpm * ratio, launch), e.redlineRpm);
    const force = (drive * ratio * e.efficiency) / this.spec.wheelRadius;
    const coast = (1 - throttle) * e.coastBrake * clamp(vx / 3, -1, 1);
    return sign * force - coast;
  }

  /** Электромотор: тяга сразу, без сцепления и передач; отпустил педаль — тормозит и заряжает батарею. */
  private hum(vx: number, throttle: number, reverse: boolean, wheelspin: number, handbrake: boolean, base: number, dt: number): number {
    const e = this.spec.engine, wheel = ((Math.abs(vx) / this.spec.wheelRadius) * 60) / (2 * Math.PI), road = wheel * e.finalDrive, target = Math.min(e.redlineRpm, Math.max(e.idleRpm, road * (1 + wheelspin * 0.35 * throttle)));
    this.rpm += (target - this.rpm) * damp(16, dt);
    if (handbrake) return 0;
    const torque = road >= e.redlineRpm ? 0 : e.peakTorque * Math.min(1, base / Math.max(road, 1));
    return ((reverse ? -1 : 1) * throttle * torque * e.finalDrive * e.efficiency) / this.spec.wheelRadius - (1 - throttle) * e.coastBrake * clamp(vx / 3, -1, 1);
  }

  private shift(dir: 1 | -1): void {
    this.gear += dir;
    this.shiftTimer = this.spec.engine.shiftTime * (dir > 0 ? 1 : 0.6);
  }
}
