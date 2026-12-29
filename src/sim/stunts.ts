import { CONFIG } from '../config';
import type { Car } from './car';
import type { Purse } from './taxi';
import type { Part } from './tuning';

const S = CONFIG.stunts, STEP = CONFIG.sim.step;

/** Занос на улицах за деньги и закись азота. */
export class Stunts {
  /** Очки заноса, который ещё не закончен. */
  chain = 0;
  /** Последняя награда: очки и деньги. Интерфейс читает и стирает. */
  prize: { points: number; money: number } | null = null;
  /** Занос сорван ударом. */
  broken = false;
  best = 0;
  /** Баллон: 0 пустой, 1 полный. Горит ли сейчас. */
  gas = 1; burning = false;
  private calm = 0;
  private readonly car: Car; private readonly purse: Purse;
  constructor(car: Car, purse: Purse) { this.car = car; this.purse = purse; }

  /** До шага машины. want: кнопка зажата; level: какой стоит баллон; free: можно ли копить очки. */
  step(want: boolean, level: number, driving: boolean, free: boolean): void {
    const { car } = this;
    this.burning = driving && want && level > 0 && this.gas > 0 && car.grounded && car.throttle > 0.2 && !car.reversing && (this.burning || this.gas > 0.12);
    if (this.burning) { this.gas = Math.max(0, this.gas - STEP / S.burn[level]!); car.push = S.push * Math.max(0, 1 - car.vx / S.top); }
    else { car.push = 0; this.gas = Math.min(1, this.gas + STEP / S.refill); }
    if (!driving || !free) { this.chain = 0; return; }
    if (car.impact > 2.2 && this.chain > 0) { this.broken = this.chain > S.least; this.chain = 0; this.calm = 0; return; }
    const angle = Math.abs(car.driftAngle);
    if (car.grounded && angle > S.angle && car.vx > S.slow) { this.chain += Math.min(angle, 1) * car.speed * S.rate * STEP; this.calm = S.calm; }
    else if (this.chain > 0 && (this.calm -= STEP) <= 0) {
      const points = Math.round(this.chain);
      this.chain = 0;
      if (points < S.least) return;
      const money = Math.min(S.most, Math.round((points * S.pay) / 10) * 10);
      this.best = Math.max(this.best, points); this.purse.money += money; this.prize = { points, money };
    }
  }
  reset(): void { this.chain = 0; this.gas = 1; this.burning = false; this.car.push = 0; }
}
export type { Part };
