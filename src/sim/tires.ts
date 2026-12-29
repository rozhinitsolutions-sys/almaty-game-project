import type { CarSpec } from '../config';
import { clamp } from '../world/math';

/**
 * Плоская велосипедная модель: две оси, боковая сила от угла увода, общий предел сцепления.
 * Оси машины: вперёд vx, влево vy, поворот налево положительный.
 */
export interface PlanarState { vx: number; vy: number; yawRate: number }

export interface PlanarInput {
  steer: number;
  /** Сила двигателя на колёсах, со знаком. */
  drive: number;
  /** 0..1 */
  brake: number;
  handbrake: boolean;
  /** Сцепление покрытия под осью с учётом того, касаются ли колёса земли. */
  gripFront: number;
  gripRear: number;
  /** Множитель бокового сцепления сзади (занос под газом). */
  rearLateral: number;
  /** Сопротивление качению, Н. */
  drag: number;
  /** Помощь в заносе: желаемая угловая скорость и сила помощи, 1/с. */
  yawTarget: number;
  yawAssist: number;
  /** Ограничивать ли угол заноса. */
  holdDrift: boolean;
}

export interface PlanarOutput {
  /** Продольное и поперечное ускорение от шин. */
  ax: number;
  ay: number;
  /** Скорость скольжения резины по дороге, м/с. */
  slipFront: number;
  slipRear: number;
  /** 0..1, насколько тяга превышает сцепление. */
  wheelspin: number;
}

/** Нормированная кривая сцепления: растёт, достигает 1 и плавно падает в скольжении. */
export function gripCurve(slipAngle: number, stiffness: number, shape: number): number {
  return Math.sin(shape * Math.atan(stiffness * slipAngle));
}

export function stepPlanar(
  s: PlanarState, c: PlanarInput, spec: CarSpec, gravity: number, dt: number, substeps: number, out: PlanarOutput,
): void {
  const { mass: m, yawInertia: I, cgToFront: a, cgToRear: b, tire } = spec;
  const h = dt / substeps;
  const L = a + b;
  const effF = 1 / (1 / m + (a * a) / I);
  const effR = 1 / (1 / m + (b * b) / I);
  const cosD = Math.cos(c.steer);
  const sinD = Math.sin(c.steer);
  let heading = 0;
  let ax = out.ax;
  let sumAx = 0;
  let sumAy = 0;
  out.wheelspin = 0;

  for (let i = 0; i < substeps; i++) {
    // Перенос веса: при торможении нагружен перёд, при разгоне зад.
    const shift = clamp((m * ax * spec.cgHeight) / L, -0.3 * m * gravity, 0.3 * m * gravity);
    const loadF = Math.max(0, (m * gravity * b) / L - shift);
    const loadR = Math.max(0, (m * gravity * a) / L + shift);
    const maxF = loadF * tire.frontGrip * c.gripFront;
    const maxR = loadR * tire.rearGrip * c.gripRear;

    // Скорость каждой оси в осях её колёс.
    const fy = s.vy + a * s.yawRate;
    const fLong = s.vx * cosD + fy * sinD;
    const fLat = -s.vx * sinD + fy * cosD;
    const rLong = s.vx;
    const rLat = s.vy - b * s.yawRate;

    const dirF = Math.abs(fLong) < 0.3 ? fLong / 0.3 : Math.sign(fLong);
    const dirR = Math.abs(rLong) < 0.3 ? rLong / 0.3 : Math.sign(rLong);
    // Тормоза не дают колёсам заблокироваться полностью: руль продолжает работать.
    const brakeF = Math.min(c.brake * spec.brakeForce * spec.brakeFrontShare, maxF * 0.93);
    const brakeR = Math.min(c.brake * spec.brakeForce * (1 - spec.brakeFrontShare), maxR * 0.8);

    let FxF = c.drive * spec.driveFront - brakeF * dirF;
    let FxR = c.drive * (1 - spec.driveFront) - brakeR * dirR;
    let latF = 1;
    let latR = 1;
    const useF = maxF > 1 ? Math.abs(FxF) / maxF : 0;
    const useR = maxR > 1 ? Math.abs(FxR) / maxR : 0;
    // Эллипс сцепления: чем больше тяги, тем меньше держит вбок.
    latF = Math.max(tire.slideGrip, Math.sqrt(Math.max(0, 1 - useF * useF)));
    latR = Math.max(tire.slideGrip, Math.sqrt(Math.max(0, 1 - useR * useR)));
    if (useF > 1) FxF /= useF;
    if (useR > 1) FxR /= useR;
    if (maxR > 1) out.wheelspin = Math.max(out.wheelspin, clamp((useR - 0.95) * 1.6, 0, 1));

    let FyF = -maxF * latF * gripCurve(Math.atan2(fLat, Math.abs(fLong) + 0.4), tire.frontStiffness, tire.shape);
    let FyR = -maxR * latR * c.rearLateral * gripCurve(Math.atan2(rLat, Math.abs(rLong) + 0.4), tire.rearStiffness, tire.shape);

    if (c.handbrake) {
      // Заблокированное колесо тормозит строго против скольжения и почти не держит вбок.
      const v = Math.hypot(rLong, rLat);
      const k = (maxR * tire.handbrakeGrip) / Math.max(v, 0.6);
      FxR = -rLong * k + (useR > 0 ? FxR * 0.25 : 0);
      FyR = -rLat * k;
    }

    // На малой скорости сила не может быть больше той, что гасит скольжение за шаг.
    FyF = clamp(FyF, (-Math.abs(fLat) * effF * 0.6) / h, (Math.abs(fLat) * effF * 0.6) / h);
    FyR = clamp(FyR, (-Math.abs(rLat) * effR * 0.6) / h, (Math.abs(rLat) * effR * 0.6) / h);

    const speed = Math.hypot(s.vx, s.vy);
    const resist = (spec.dragCoef * speed * speed + c.drag * Math.min(1, speed)) / Math.max(speed, 0.5);

    const Fx = FxF * cosD - FyF * sinD + FxR;
    const Fy = FxF * sinD + FyF * cosD + FyR;
    let torque = a * (FxF * sinD + FyF * cosD) - b * FyR;

    torque += (c.yawTarget - s.yawRate) * c.yawAssist * I * Math.min(1, c.gripRear);
    if (c.holdDrift && s.vx > 4) {
      // Мягкий упор: занос держится, но не превращается в волчок.
      const beta = Math.atan2(s.vy, s.vx);
      const excess = Math.abs(beta) - spec.maxDriftAngle;
      if (excess > 0) torque += (Math.sign(beta) * excess * spec.driftHold - s.yawRate * Math.min(1, excess * 4) * 2) * I * Math.min(1, c.gripRear);
    }

    ax = Fx / m;
    const ay = Fy / m;
    sumAx += ax;
    sumAy += ay;
    const nvx = s.vx + (ax - (resist * s.vx) / m + s.yawRate * s.vy) * h;
    const nvy = s.vy + (ay - (resist * s.vy) / m - s.yawRate * s.vx) * h;
    s.vx = nvx;
    s.vy = nvy;
    s.yawRate += (torque / I) * h;
    heading += s.yawRate * h;

    if (i === substeps - 1) {
      out.slipFront = maxF > 1 ? Math.abs(fLat) : 0;
      const spin = out.wheelspin * 7;
      out.slipRear = maxR > 1 ? Math.hypot(rLat, c.handbrake ? rLong : spin) : 0;
    }
  }
  // Возвращаем скорость в оси начала шага: ориентацию тела поворачивает физический движок.
  const ch = Math.cos(heading);
  const sh = Math.sin(heading);
  const vx = s.vx * ch - s.vy * sh;
  s.vy = s.vx * sh + s.vy * ch;
  s.vx = vx;
  out.ax = sumAx / substeps;
  out.ay = sumAy / substeps;
}
