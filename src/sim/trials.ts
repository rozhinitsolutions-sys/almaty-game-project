import { CONFIG } from '../config';
import type { City } from '../world/city';
import { emptySpot, Route, type Router } from '../world/route';
import type { Pose } from '../world/types';
import { wrapAngle } from '../world/math';
import type { Car } from './car';
import type { Driver } from './driver';
import type { Stunts } from './stunts';
import type { Wallet } from './wallet';

const T = CONFIG.trials, STEP = CONFIG.sim.step;
export type TrialKind = keyof typeof T.kinds;
/** Ворота поперёк дороги: середина, курс и половина ширины. */
export interface Gate { x: number; y: number; z: number; yaw: number; half: number }
export interface Trial {
  readonly i: number; readonly id: string; readonly title: string; readonly kind: TrialKind;
  /** Сколько нужно на одну, две и три звезды: км/ч, очки заноса или обгоны. */
  readonly goals: readonly [number, number, number];
  readonly gate: Gate; readonly end: Gate | null; readonly length: number;
  stars: number; best: number;
}
/** Чем кончилась попытка. was и before — звёзды и рекорд до неё. */
export interface Outcome { trial: Trial; value: number; stars: number; was: number; before: number; money: number }

export const starsFor = (t: Pick<Trial, 'goals'>, value: number): number => (value >= t.goals[2] ? 3 : value >= t.goals[1] ? 2 : value >= t.goals[0] ? 1 : 0);

/** Испытания прямо на улицах: проехал ворота — началось. Радар меряет скорость, в зонах считают занос или обгоны впритирку. */
export class Trials {
  readonly list: readonly Trial[];
  /** Зона, в которой едем сейчас, её путь, очки и время. */
  active: Trial | null = null;
  readonly route = new Route();
  score = 0; time = 0;
  /** Последний итог. Интерфейс читает; version меняется с каждым. */
  result: Outcome | null = null;
  version = 0;
  /** Почему зона прервалась. Интерфейс читает и стирает. */
  broken = '';
  private readonly before: Float32Array;
  private readonly router: Router; private readonly city: City; private readonly car: Car;
  private readonly stunts: Stunts; private readonly wallet: Wallet; private readonly driver: Driver;
  private readonly a = emptySpot(); private readonly b = emptySpot();
  private readonly p = { x: 0, z: 0, tx: 0, tz: 0 };
  private was = 0;

  constructor(city: City, router: Router, car: Car, stunts: Stunts, wallet: Wallet, driver: Driver) {
    this.city = city; this.router = router; this.car = car; this.stunts = stunts; this.wallet = wallet; this.driver = driver;
    const list: Trial[] = []; this.list = list;
    for (const q of T.places) {
      // На карте без этой улицы испытания нет.
      const gate = this.gateAt(q.at[0], q.at[1], q.at[2]);
      if (!gate) continue;
      let end: Gate | null = null, length = 0;
      if (q.to) {
        if (!this.path(gate, q.to)) continue;
        const { route } = this, p = { x: 0, z: 0 }, e = { x: 0, z: 0 };
        length = route.total; route.at(length, e); route.at(Math.max(0, length - 6), p);
        end = this.gateAt(e.x, e.z, Math.atan2(e.x - p.x, e.z - p.z));
        route.clear();
      }
      list.push({ i: list.length, id: q.id, title: q.title, kind: q.kind, goals: q.goals, gate, end, length, stars: 0, best: 0 });
    }
    this.before = new Float32Array(this.list.length).fill(1);
  }

  /** Поперёк проезжей части у точки. */
  private gateAt(x: number, z: number, yaw: number): Gate | null {
    const { router, a, p } = this;
    if (!router.snap(x, z, yaw, a)) return null;
    const e = router.edges[a.edge]!; router.point(a.edge, a.s, p);
    const own = Math.atan2(p.tx * a.dir, p.tz * a.dir);
    return { x: p.x, y: this.city.roadAt(p.x, p.z, own), z: p.z, yaw: own, half: e.width / 2 + T.aside };
  }
  private path(g: Gate, to: readonly [number, number, number?]): boolean {
    const { router, a, b } = this;
    return router.snap(g.x, g.z, g.yaw, a) && router.snap(to[0], to[1], to[2] ?? null, b) && router.find(a, b, this.route);
  }

  get stars(): number { let n = 0; for (const t of this.list) n += t.stars; return n; }
  get most(): number { return this.list.length * 3; }

  /** driving: за рулём и не в заезде. */
  step(driving: boolean): void {
    const { car, list, before } = this, { x, y, z } = car.pos;
    if (!driving) { if (this.active) this.stop(''); before.fill(1); return; }
    for (const t of list) {
      const g = t.gate, dx = x - g.x, dz = z - g.z;
      if (Math.abs(dx) > 60 || Math.abs(dz) > 60) { before[t.i] = 1; continue; }
      const s = Math.sin(g.yaw), c = Math.cos(g.yaw), f = dx * s + dz * c, was = before[t.i]!;
      before[t.i] = f;
      if (was >= 0 || f < 0 || Math.abs(dx * c - dz * s) > g.half + 1 || Math.abs(y - g.y) > 5 || Math.abs(wrapAngle(car.yaw - g.yaw)) > 1 || car.speed < 3) continue;
      if (t.kind === 'radar') this.finish(t, Math.round(car.speed * 3.6)); else this.begin(t);
    }
    const t = this.active;
    if (!t) return;
    const { route, stunts } = this;
    this.time += STEP;
    route.follow(x, z, car.yaw);
    const gain = t.kind === 'drift' ? stunts.slid : stunts.passed;
    this.score += gain;
    if (car.hit > CONFIG.stunts.crash && this.time - this.was > 1) { this.was = this.time; this.score = t.kind === 'drift' ? this.score * (1 - T.crash) : Math.max(0, this.score - 1); }
    if (route.left < 4) { this.active = null; this.finish(t, Math.round(this.score)); route.clear(); }
    else if (route.off > T.lost) this.stop('Вы уехали из зоны');
    else if (this.time > T.longest) this.stop('Время зоны вышло');
  }
  private begin(t: Trial): void {
    const end = t.end!;
    if (!this.path(t.gate, [end.x, end.z, end.yaw])) return;
    this.active = t; this.score = this.time = 0; this.was = -9; this.result = null; this.version++;
  }
  /** Прервать зону. Пустая причина — молча. */
  stop(why: string): void { if (!this.active) return; this.active = null; this.route.clear(); this.broken = why; this.version++; }

  private finish(t: Trial, value: number): void {
    const stars = starsFor(t, value), was = t.stars, before = t.best;
    let money = 0;
    for (let k = was; k < stars; k++) { money += T.prize[k]!; }
    if (!money && before && value > before) money = T.better;
    const fresh = Math.max(0, stars - was);
    t.stars = Math.max(was, stars); t.best = Math.max(before, value);
    if (money) this.wallet.earn(money);
    this.result = { trial: t, value, stars, was, before, money }; this.version++;
    if (fresh) this.driver.add(fresh * T.xp);
  }

  /** Ближайшее испытание, где ещё не все звёзды. Почти пройденные уступают новым. */
  next(x: number, z: number, except = -1): Trial | null {
    let best = Infinity, found: Trial | null = null;
    for (const t of this.list) {
      if (t.i === except || t.stars === 3) continue;
      const d = Math.hypot(t.gate.x - x, t.gate.z - z) + t.stars * T.repeat;
      if (d < best) { best = d; found = t; }
    }
    return found;
  }
  /** Куда поставить машину для новой попытки: на той же улице перед воротами, с разгоном. */
  line(t: Trial, out: Pose): void {
    const { gate: g } = t, { router, city, a, b, route } = this, s = Math.sin(g.yaw), c = Math.cos(g.yaw);
    for (const d of t.kind === 'radar' ? T.run : T.near) {
      city.nearestRoadPose(g.x - s * d, g.z - c * d, g.yaw, out);
      // Годится, если оттуда до ворот прямо, а не вокруг квартала.
      if (Math.abs(wrapAngle(out.yaw - g.yaw)) < 0.9 && router.snap(out.x, out.z, out.yaw, a) && router.snap(g.x, g.z, g.yaw, b) && router.find(a, b, route) && route.total < d * 1.3 + 12) break;
    }
    if (!this.active) route.clear();
  }

  save(): Record<string, [number, number]> { const o: Record<string, [number, number]> = {}; for (const t of this.list) if (t.best) o[t.id] = [t.stars, t.best]; return o; }
  recall(s: Record<string, [number, number]>): void { for (const t of this.list) { const q = s[t.id]; t.best = q?.[1] ?? 0; t.stars = t.best ? Math.max(starsFor(t, t.best), q![0]) : 0; } this.version++; }
}
