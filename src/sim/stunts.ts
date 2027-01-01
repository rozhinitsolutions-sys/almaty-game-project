import { CONFIG } from '../config';
import { emptySpot, type Router } from '../world/route';
import type { Car } from './car';
import { DRIVE, type Vehicle } from './traffic';
import type { Wallet } from './wallet';

const S = CONFIG.stunts, STEP = CONFIG.sim.step;
export type Trick = 'drift' | 'pass' | 'oncoming' | 'jump' | 'speed';
/** Закрытая серия: очки без множителя, множитель, деньги, очки заноса и число обгонов впритирку в ней. */
export interface Prize { points: number; mult: number; total: number; money: number; drift: number; passes: number }

/** Серия трюков: занос, обгон впритирку, встречная полоса, прыжок и скорость копят очки и множитель. Удар сжигает всё, спокойная езда превращает в деньги. Ещё закись азота. */
export class Stunts {
  /** Очки серии без множителя и сколько раз множитель вырос (с долями). */
  points = 0; steps = 0;
  /** Сколько осталось до конца серии: 1 только что был трюк, 0 серия закрыта. */
  left = 0;
  /** Последний трюк и его очки. n меняется с каждым новым. */
  last: Trick = 'drift'; lastPoints = 0; n = 0;
  /** Последняя награда. Интерфейс читает и стирает. */
  prize: Prize | null = null;
  /** Сколько очков сгорело от удара. Интерфейс читает и стирает. */
  burnt = 0;
  best = 0;
  /** Очки заноса и обгоны впритирку за последний шаг: их считают испытания. */
  slid = 0; passed = 0;
  /** Баллон: 0 пустой, 1 полный. Горит ли сейчас. */
  gas = 1; burning = false;
  /** Едем по встречной. */
  against = false;
  private drift = 0; private passes = 0;
  private air = 0; private tick = 0;
  /** С какой стороны была каждая машина потока: 1 впереди, −1 позади, 0 далеко. */
  private readonly side = new Int8Array(512);
  private readonly spot = emptySpot();
  private readonly p = { x: 0, z: 0, tx: 0, tz: 0 };
  private readonly car: Car; private readonly wallet: Wallet;
  private readonly cars: readonly Vehicle[]; private readonly router: Router | null;
  constructor(car: Car, wallet: Wallet, cars: readonly Vehicle[] = [], router: Router | null = null) { this.car = car; this.wallet = wallet; this.cars = cars; this.router = router; }

  get on(): boolean { return this.points > 0; }
  get mult(): number { return Math.min(S.mult, 1 + Math.floor(this.steps)); }
  get total(): number { return Math.round(this.points) * this.mult; }

  /** Засчитать трюк. Длинный трюк приходит по кусочкам и остаётся одной записью. */
  private add(what: Trick, points: number, steps: number): void {
    if (this.last !== what || what === 'pass' || what === 'jump' || this.left < 0.7 || !this.on) { this.lastPoints = 0; this.n++; }
    this.last = what; this.lastPoints += points;
    this.points += points; this.steps += steps; this.left = 1;
  }

  /** До шага машины. want: кнопка зажата; level: какой стоит баллон; free: можно ли копить очки. */
  step(want: boolean, level: number, driving: boolean, free: boolean): void {
    const { car } = this;
    this.slid = this.passed = 0;
    this.burning = driving && want && level > 0 && this.gas > 0 && car.grounded && car.throttle > 0.2 && !car.reversing && (this.burning || this.gas > 0.12);
    if (this.burning) { this.gas = Math.max(0, this.gas - STEP / S.burn[level]!); car.push = S.push * Math.max(0, 1 - car.vx / S.top); }
    else { car.push = 0; this.gas = Math.min(1, this.gas + STEP / S.refill); }
    if (!driving) { this.drop(); return; }
    const { vx } = car, crash = car.hit > S.crash, angle = Math.abs(car.driftAngle);
    if (!crash) {
      if (car.grounded && angle > S.angle && vx > S.slow) this.slid = Math.min(angle, 1) * car.speed * S.rate * STEP;
      this.overtake();
    }
    if (!free) { this.drop(); return; }
    if (crash) { if (this.on) { this.burnt = this.total; this.drop(); } this.air = 0; return; }
    if (this.slid) { this.drift += this.slid; this.add('drift', this.slid, this.slid / S.drift); }
    if (this.passed) { this.passes++; this.gas = Math.min(1, this.gas + S.pass.gas); this.add('pass', S.pass.points * (this.close < S.pass.near ? 1.5 : 1) * (this.facing ? 1.5 : 1), 1); }
    if (--this.tick <= 0) { this.tick = 12; this.against = vx > S.fast && car.grounded && this.wrongSide(); }
    if (this.against && !this.slid) this.add('oncoming', vx * STEP * S.oncoming.rate, (vx * STEP) / S.oncoming.step);
    if (car.grounded) {
      if (this.air > S.jump.least && car.speed > S.slow) this.add('jump', this.air * S.jump.rate, 1);
      this.air = 0;
    } else this.air = car.speed > S.slow ? this.air + STEP : 0;
    if (!this.slid && !this.against && vx > S.speed.from && car.grounded) this.add('speed', (vx - S.speed.from) * S.speed.rate * STEP, (vx * STEP) / S.speed.step);
    else if (this.on && (this.left -= STEP / S.calm) <= 0) this.bank();
  }
  private close = 0; private facing = false;
  /** Проехали мимо машины потока вплотную и не задели её. */
  private overtake(): void {
    const { car, side } = this, { x, z } = car.pos, s = Math.sin(car.yaw), c = Math.cos(car.yaw), P = S.pass;
    for (const v of this.cars) {
      const dx = v.x - x, dz = v.z - z, f = dx * s + dz * c, l = Math.abs(dx * c - dz * s);
      if (!v.on || l > 5 || Math.abs(f) > 16 || Math.abs(v.y - car.pos.y) > 3) { side[v.id] = 0; continue; }
      const now = f > 0 ? 1 : -1, was = side[v.id]!;
      side[v.id] = now;
      if (was !== 1 || now !== -1 || v.mode !== DRIVE || car.vx < S.fast) continue;
      const turn = v.yaw - car.yaw, along = Math.cos(turn), gap = l - car.spec.halfSize.x - Math.abs(along) * v.wide - Math.abs(Math.sin(turn)) * v.half;
      if (gap > P.gap || gap < -0.4 || car.vx - v.v * along < P.faster) continue;
      this.passed++; this.close = gap; this.facing = along < -0.5;
    }
  }
  /** По улице с разделённым движением навстречу или левее оси двусторонней. */
  private wrongSide(): boolean {
    const { router, spot, p, car } = this;
    if (!router?.snap(car.pos.x, car.pos.z, null, spot)) return false;
    const e = router.edges[spot.edge]!;
    if (e.rank === 4 || e.width < 5.5 || spot.off > e.width / 2 + 0.5) return false;
    router.point(spot.edge, spot.s, p);
    const along = p.tx * Math.sin(car.yaw) + p.tz * Math.cos(car.yaw);
    if (Math.abs(along) < 0.85) return false;
    if (e.oneway) return along < 0;
    const k = Math.sign(along);
    return (car.pos.x - p.x) * -p.tz * k + (car.pos.z - p.z) * p.tx * k < -S.oncoming.over;
  }
  /** Серия закончилась спокойно: очки становятся деньгами. */
  private bank(): void {
    const { total, mult } = this, points = Math.round(this.points);
    if (total >= S.least) {
      const money = Math.min(S.most, Math.round((total * S.pay) / 10) * 10);
      this.best = Math.max(this.best, total); this.wallet.earn(money);
      this.prize = { points, mult, total, money, drift: Math.round(this.drift), passes: this.passes };
    }
    this.drop();
  }
  private drop(): void { this.points = this.steps = this.left = this.drift = this.passes = this.lastPoints = 0; this.against = false; }
  reset(): void { this.drop(); this.gas = 1; this.burning = false; this.air = 0; this.side.fill(0); this.car.push = 0; }
}
