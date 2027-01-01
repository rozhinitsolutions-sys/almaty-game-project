import { CONFIG } from '../config';
import type { City } from '../world/city';
import { emptySpot, Route, type Router } from '../world/route';
import type { Pose } from '../world/types';
import type { Car } from './car';
import type { Driver } from './driver';
import type { Friend, Friends } from './friends';
import { Guide } from './guide';
import type { Mode } from './simulation';
import type { Wallet } from './wallet';

const C = CONFIG.calls, STEP = CONFIG.sim.step, NONE = 200, SEEK = 300, HOME = 100;
const bits = (m: number): number => { let n = 0; for (; m; m &= m - 1) n++; return n; };
export type CallKind = keyof typeof C.kinds;
/** Дело внутри вызова: человек, груз или место, куда надо приехать. Номер у всех игроков одинаковый. */
export interface Item extends Pose { readonly i: number; street: string; found: boolean; done: boolean; /** Кто везёт: 0 — никто. */ by: number }
/** Что рассказываем друзьям: какой вызов, что найдено и сделано (по битам), что везём (тоже по битам) и сколько сделали сами. */
export interface CallInfo { slot: number; found: number; done: number; load: number; mine: number; /** К какому делу едем: номер и единица, 0 — ни к какому. */ aim: number }
export interface CallResult { kind: CallKind; level: number; done: number; all: number; money: number; mine: number; team: number }
interface Stage { readonly mode: Mode; readonly player: { x: number; y: number; z: number }; readonly heli: { onGround: boolean; speed: number } | null }

const low = (t: string): string => t.charAt(0).toLowerCase() + t.slice(1);
/** Случайные числа, одинаковые у всех игроков в один и тот же вызов. */
function dice(seed: number): () => number {
  let a = (Math.imul(seed, 0x9e3779b1) ^ 0x5bd1e995) >>> 0;
  return () => { a = (a + 0x6d2b79f5) >>> 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}
const whole = (v: unknown, lo: number, hi: number): v is number => typeof v === 'number' && Number.isSafeInteger(v) && v >= lo && v <= hi;
/** Чужие данные: негодное отбрасывается целиком. */
export function parseCall(v: unknown): CallInfo | null {
  if (!Array.isArray(v) || v.length !== 6) return null;
  const [slot, found, done, load, mine, aim] = v as unknown[], top = 2 ** C.most - 1;
  return whole(slot, 0, 1e9) && whole(found, 0, top) && whole(done, 0, top) && whole(load, 0, top) && whole(mine, 0, C.most * 2) && whole(aim, 0, C.most) ? { slot, found, done, load, mine, aim } : null;
}
export const packCall = (c: CallInfo): number[] => [c.slot, c.found, c.done, c.load, c.mine, c.aim];

/**
 * Вызовы города: раз в несколько минут в городе что-то случается, у всех одно и то же в одном и том же месте.
 * Сервера для этого не нужно: что и где, решает номер отрезка времени. Общий счёт складывается из рассказов друзей:
 * сделанное не отменяется, поэтому порядок сообщений не важен, а войти и выйти можно в любую минуту.
 */
export class Calls {
  /** Часы на стене, с. Задаёт игра. */
  now = 0;
  /** quiet — тихо или отказались; offer — зовут; on — участвуем; over — итог на экране. */
  phase: 'quiet' | 'offer' | 'on' | 'over' = 'quiet';
  slot = -1;
  kind: CallKind = 'lost';
  readonly items: Item[] = [];
  /** Куда везти и где искать. */
  readonly base: Pose = { x: 0, y: 0, z: 0, yaw: 0 };
  baseStreet = '';
  readonly area = { x: 0, z: 0, r: 0, title: '' };
  /** Что везём, по битам: в машину помещается C.room. */
  load = 0;
  mine = 0;
  /** Сколько простояли у дела, 0…1. */
  hold = 0;
  result: CallResult | null = null;
  chime: '' | 'call' | 'found' | 'take' | 'done' | 'won' = '';
  /** Слова для строки внизу. Интерфейс читает и стирает. */
  news = '';
  version = 0;
  readonly guide: Guide;
  /** Когда вошли мы сами: задаёт сеть. */
  me = 0;
  private paid = -1;
  private lead = NONE; private readonly roads = new Float64Array(C.most + 1); private asked = 0; private think = 0; private ship: Mode = 'car'; private px = 0; private pz = 0;
  private readonly city: City; private readonly router: Router; private readonly car: Car; private readonly friends: Friends; private readonly wallet: Wallet; private readonly driver: Driver;
  private readonly here = emptySpot(); private readonly there = emptySpot(); private readonly route = new Route();
  private readonly wire: CallInfo = { slot: 0, found: 0, done: 0, load: 0, mine: 0, aim: 0 };

  constructor(city: City, router: Router, car: Car, friends: Friends, wallet: Wallet, driver: Driver) {
    this.city = city; this.router = router; this.car = car; this.friends = friends; this.wallet = wallet; this.driver = driver;
    this.guide = new Guide(router, car, city.start, 4);
  }

  get plan(): (typeof C.kinds)[CallKind] { return C.kinds[this.kind]; }
  get on(): boolean { return this.phase === 'on'; }
  /** Сколько осталось этому вызову и сколько до следующего, с. */
  get left(): number { return Math.max(0, (this.slot * C.every + C.live) - this.now); }
  get next(): number { return Math.max(0, (Math.floor(this.now / C.every) + 1) * C.every - this.now); }
  get count(): number { let n = 0; for (const q of this.items) if (q.done) n++; return n; }
  get level(): number { const n = this.count; let k = 0; for (const need of this.plan.levels) if (n >= need) k++; return k; }
  /** Сколько нужно до следующей звезды. 0 — все взяты. */
  get goal(): number { return this.plan.levels[this.level] ?? 0; }
  /** Друзья, которые сейчас заняты тем же. */
  team(): number { let n = 0; for (const f of this.friends.list) { const c = this.mate(f); if (c && (c.mine > 0 || c.load)) n++; } return n; }
  /** Расстояние до ближайшего ненайденного: «теплее — холоднее». Infinity — все найдены. */
  signal(x: number, z: number): number { let best = Infinity; for (const q of this.items) if (!q.found && !q.done) best = Math.min(best, Math.hypot(q.x - x, q.z - z)); return best; }

  // ── Что случилось ──
  /** Ближайшее место на тротуаре настоящей улицы. */
  private place(x: number, z: number, yaw: number, out: Pose, aside: boolean): string {
    const { city, router, here } = this;
    city.nearestRoadPose(x, z, yaw, out); router.snap(out.x, out.z, out.yaw, here);
    const e = router.edges[here.edge];
    if (aside) { const off = (e?.width ?? 6) / 2 + 1.6 - here.off; out.x -= Math.cos(out.yaw) * off; out.z += Math.sin(out.yaw) * off; out.y = city.heightAt(out.x, out.z); }
    return e?.name ?? '';
  }
  private reach(a: Pose, b: Pose): number {
    const { router, here, there, route } = this, { core } = router, real = (e: { a: number; b: number }) => core[e.a] === 1 && core[e.b] === 1;
    return router.snap(a.x, a.z, null, here, real) && Math.abs(here.off) < 20 && router.snap(b.x, b.z, null, there, real) && Math.abs(there.off) < 20 && router.find(here, there, route) ? route.total : Infinity;
  }
  /** Собирает вызов. Одинаково у всех: только числа от номера отрезка и карта. */
  build(slot: number): void {
    const roll = dice(slot), kinds = Object.keys(C.kinds) as CallKind[], { items, base, area } = this;
    // Виды идут по очереди, чтобы один не выпадал три раза подряд; районы — случайно.
    this.slot = slot; this.kind = kinds[slot % kinds.length]!; this.load = 0; this.lead = NONE; this.mine = this.hold = 0; this.result = null; items.length = 0;
    const plan = this.plan, where = C.areas[Math.floor(roll() * C.areas.length)]!;
    area.x = where[0]; area.z = where[1]; area.title = where[2]; area.r = plan.radius;
    this.baseStreet = this.place(where[0], where[1], roll() * 6.283, base, false);
    for (let tries = 0; items.length < plan.items && tries < 90; tries++) {
      const a = roll() * Math.PI * 2, d = plan.radius * Math.sqrt(0.12 + 0.88 * roll()), q: Item = { i: items.length, x: 0, y: 0, z: 0, yaw: 0, street: '', found: !plan.hidden, done: false, by: 0 };
      q.street = this.place(area.x + Math.sin(a) * d, area.z + Math.cos(a) * d, roll() * 6.283, q, true);
      if (Math.hypot(q.x - area.x, q.z - area.z) > plan.radius * 1.15 || Math.hypot(q.x - base.x, q.z - base.z) < 140 || items.some((o) => Math.hypot(o.x - q.x, o.z - q.z) < C.apart)) continue;
      if (this.reach(base, q) > plan.radius * 3.2) continue;
      items.push(q);
    }
    this.version++;
  }

  // ── Решения игрока ──
  join(): void { if (this.phase !== 'offer') return; this.phase = 'on'; this.think = 0; this.version++; }
  refuse(): void { if (this.phase === 'offer') { this.phase = 'quiet'; this.version++; } }
  /** Присоединиться позже: из меню, пока вызов не кончился. */
  get open(): boolean { return this.phase === 'quiet' && this.slot >= 0 && this.paid !== this.slot && this.left > C.late && this.count < this.items.length && Math.floor(this.now / C.every) === this.slot; }
  again(): void { if (this.open) { this.phase = 'offer'; this.join(); } }
  leave(): void { if (this.phase !== 'on') return; this.drop(); this.phase = 'quiet'; this.guide.stop(); this.version++; }
  close(): void { if (this.phase === 'over') { this.phase = 'quiet'; this.version++; } }
  /** Игрока перенесли: пассажир остался на своём месте. */
  drop(): void { if (!this.load) return; for (const q of this.items) if (this.load & (1 << q.i)) q.by = 0; this.load = 0; this.renew(); }
  /** Положение изменилось: выбираем, куда вести, заново. */
  private renew(): void { this.think = this.asked = 0; this.lead = NONE; this.version++; }

  // ── Ход ──
  private mate(f: Friend): CallInfo | null { const c = f.on && !f.away ? f.state.call : null; return c && c.slot === this.slot ? c : null; }
  private merge(): void {
    const { items } = this;
    for (const q of items) q.by = this.load & (1 << q.i) ? this.me || 1 : 0;
    for (const f of this.friends.list) {
      const c = this.mate(f);
      if (!c) continue;
      for (const q of items) {
        const bit = 1 << q.i;
        if (!q.found && c.found & bit) { q.found = true; this.say(`${this.name(f)}: ${low(this.plan.spotted)}`, 'found'); }
        if (!q.done && c.done & bit) { q.done = q.found = true; this.say(`${this.name(f)}: ${low(this.plan.finished)}`, 'done'); this.load &= ~bit; }
        if (q.done || !(c.load & bit)) continue;
        // Оба взяли одно и то же: остаётся у того, кто раньше вошёл в город.
        if (this.load & bit && f.state.j < this.me) { this.load &= ~bit; this.say('Друг успел раньше', 'take'); }
        if (!(this.load & bit)) q.by = f.state.j;
      }
    }
  }
  private name(f: Friend): string { return f.state.name || 'Друг'; }
  private say(text: string, chime: Calls['chime']): void { if (this.phase === 'on') { this.news = text; this.chime = chime; } this.renew(); }

  /** Каждый шаг. busy: игрок занят миссией или заездом, звать его не нужно. */
  step(stage: Stage, busy: boolean): void {
    if (this.now <= 0) return;
    const slot = Math.floor(this.now / C.every), live = this.now - slot * C.every < C.live;
    if (this.phase === 'on' && (slot !== this.slot || !live)) this.finish();
    if (slot !== this.slot && this.phase !== 'over') { if (!live || busy) return; this.build(slot); this.phase = 'quiet'; if (this.items.length === this.plan.items && this.left > C.late) { this.phase = 'offer'; this.chime = 'call'; } return; }
    if (this.phase === 'offer' && (busy || this.left < C.late || this.count === this.items.length)) this.refuse();
    if (slot === this.slot) this.merge();
    if (this.phase !== 'on') return;
    if (busy) { this.leave(); return; }
    const { items, plan } = this, { mode, player: p, heli } = stage, air = mode === 'heli' || mode === 'plane' || mode === 'fall', landed = mode === 'heli' && heli!.onGround;
    for (const q of items) if (!q.found && Math.hypot(q.x - p.x, q.z - p.z) < (air ? C.sight.air : C.sight.ground)) { q.found = true; this.mine++; this.say(plan.spotted, 'found'); }
    // Пересели в другую технику или перенеслись: груз остался там, где его взяли.
    if (this.load && ((mode !== 'foot' && mode !== this.ship) || Math.hypot(p.x - this.px, p.z - this.pz) > 40)) { this.drop(); this.news = plan.dropped; }
    this.px = p.x; this.pz = p.z;
    const still = mode === 'car' ? this.car.speed < 1.6 : mode === 'foot' || landed, near = landed ? C.near.heli : mode === 'foot' ? C.near.foot : C.near.car, seat = mode === 'car' || landed;
    const room = plan.carry ? C.room - bits(this.load) : 1;
    let busyAt = false;
    if (still && seat && this.load && Math.hypot(this.base.x - p.x, this.base.z - p.z) < near + 4) {
      busyAt = true;
      if (this.wait(C.stay)) { for (const q of items) if (this.load & (1 << q.i)) { q.done = true; this.mine++; } this.load = 0; this.say(plan.finished, 'done'); }
    } else if (still && room > 0 && (seat || !plan.carry)) for (const q of items) {
      if (q.done || !q.found || q.by || Math.hypot(q.x - p.x, q.z - p.z) >= near) continue;
      busyAt = true;
      if (this.wait(C.stay)) { if (plan.carry) { this.load |= 1 << q.i; this.ship = mode; q.by = this.me || 1; this.say(plan.taken, 'take'); } else { q.done = true; this.mine++; this.say(plan.finished, 'done'); } }
      break;
    }
    if (!busyAt) this.hold = 0;
    if (this.count === items.length) { this.finish(); return; }
    this.choose(p);
    this.guide.step(mode === 'car');
  }
  private wait(t: number): boolean { this.hold = Math.min(1, this.hold + STEP / t); if (this.hold < 1) return false; this.hold = 0; return true; }

  /** Длина дороги от игрока до места; по прямой, если дороги нет. */
  private road(p: { x: number; z: number }, to: Pose): number {
    const { router, here, there, route } = this, line = Math.hypot(to.x - p.x, to.z - p.z);
    return line < 2500 && router.snap(p.x, p.z, this.car.yaw, here) && Math.abs(here.off) < 40 && router.snap(to.x, to.z, null, there) && router.find(here, there, route) ? route.total : line * 1.5;
  }
  /**
   * К чему вести: к делу, до которого ближе по дороге, но не к тому, куда уже едет друг. Выбрали одно — остаётся у вошедшего раньше.
   * Дороги считаются по одной за шаг, чтобы кадр не дёрнулся.
   */
  private choose(p: { x: number; z: number }): void {
    // Друг занял то же самое: ищем себе другое.
    if (this.lead < HOME) for (const f of this.friends.list) if (this.mate(f)?.aim === this.lead + 1 && f.state.j < this.me) { this.renew(); break; }
    if ((this.think -= STEP) > 0) return;
    const { items, roads, base, area, guide } = this, n = items.length;
    if (this.asked <= n) { const k = this.asked++, q = items[k]; roads[k] = k === n ? (this.load ? this.road(p, base) : 0) : q!.done || !q!.found || q!.by ? Infinity : this.road(p, q!); return; }
    this.asked = 0; this.think = 4;
    let best = NONE, cost = Infinity;
    if (!this.load || (bits(this.load) < C.room && this.left > roads[n]! / C.pace + C.spare)) for (const q of items) {
      if (q.done || !q.found || q.by) continue;
      // Выбранного держимся: передумываем, только если другое вдвое ближе.
      let d = roads[q.i]! * (q.i === this.lead ? 0.5 : 1);
      if (this.load && (roads[q.i]! + roads[n]!) / C.pace + C.spare > this.left) continue;
      for (const f of this.friends.list) { const c = this.mate(f); if (c?.aim === q.i + 1 && (q.i !== this.lead || f.state.j < this.me)) { d += 6000; break; } }
      if (d < cost) { cost = d; best = q.i; }
    }
    // Ничего не найдено, а до места поиска далеко: ведём к нему.
    const key = best !== NONE ? best : this.load ? HOME : Math.hypot(area.x - p.x, area.z - p.z) > area.r ? SEEK : NONE;
    if (key === this.lead && (guide.goal || key === NONE)) return;
    this.lead = key;
    if (key === NONE) { guide.stop(); return; }
    const to = key < HOME ? items[key]! : base;
    guide.lead({ id: 'call', title: key === HOME ? this.plan.to : key === SEEK ? 'район поиска' : this.plan.what, x: to.x, z: to.z });
  }
  /** К чему сейчас ведём: для метки и расстояния. */
  get mark(): Pose | null { return !this.on ? null : this.lead >= HOME && this.lead !== NONE ? this.base : this.items[this.lead] ?? null; }
  get homing(): boolean { return this.lead === HOME; }

  private finish(): void {
    const level = this.level, done = this.count, { mine } = this, team = this.team();
    this.guide.stop(); this.load = 0; this.hold = 0;
    // Помог хоть раз — плата полная, сколько бы ни сделали другие: соперничать незачем.
    const pay = mine > 0 && level > 0 && this.paid !== this.slot ? Math.round((C.pay[level - 1]! * (team > 0 ? C.together : 1)) / 100) * 100 : 0;
    this.paid = this.slot;
    if (pay) { this.wallet.earn(pay); this.driver.add(level * C.xp); }
    this.result = { kind: this.kind, level, done, all: this.items.length, money: pay, mine, team };
    this.phase = 'over'; this.chime = level ? 'won' : ''; this.version++;
  }

  /** Что рассказываем о себе. И после выхода тоже: вошедший позже не должен начинать с нуля. */
  get shared(): CallInfo | null {
    const { wire: w } = this; w.slot = this.slot; w.found = w.done = 0; w.load = this.on ? this.load : 0; w.aim = this.on && this.lead < HOME ? this.lead + 1 : 0; w.mine = this.mine;
    for (const q of this.items) { if (q.found) w.found |= 1 << q.i; if (q.done) w.done |= 1 << q.i; }
    return this.phase === 'on' || this.mine > 0 || w.done ? w : null;
  }
}
