import { CONFIG } from '../config';
import { emptySpot, Route, type Router } from '../world/route';
import type { Friend, Friends } from './friends';
import type { Guide } from './guide';
import type { Purse } from './taxi';

const H = CONFIG.hail, T = CONFIG.taxi, STEP = CONFIG.sim.step;
/** Ход заказа у пассажира. Номера уходят по сети, порядок не менять. */
export const NONE = 0, CALL = 1, GO = 2, RIDE = 3, DONE = 4, OFF = 5;
/** Что пассажир рассказывает о заказе. */
export interface HailInfo {
  /** Какой по счёту заказ, где он сейчас, куда ехать (номер в CONFIG.hail.places и точка на дороге) и сколько метров. */
  n: number; phase: number; place: number; x: number; z: number; metres: number;
  /** Цена, а в конце сколько заплачено, и чаевые. */
  price: number; tip: number;
  /** Кто везёт и чью цену отклонили последней: когда они вошли в игру. 0 — никто. */
  driver: number; no: number;
}
/** Что отвечает водитель: чей заказ, какой по счёту, за сколько повезёт. on=false — отказался. */
export interface TakeInfo { client: number; n: number; price: number; on: boolean }

const finite = (v: unknown, lo: number, hi: number): v is number => typeof v === 'number' && Number.isFinite(v) && v >= lo && v <= hi;
const whole = (v: unknown, lo: number, hi: number): v is number => finite(v, lo, hi) && Number.isInteger(v);
/** Чужие данные о заказе: негодные не считаются. */
export function parseHail(v: unknown): HailInfo | null {
  if (!Array.isArray(v) || v.length !== 10) return null;
  const [n, phase, place, x, z, metres, price, tip, driver, no] = v as unknown[];
  if (!whole(n, 0, 1e6) || !whole(phase, NONE, OFF) || !whole(place, 0, H.places.length - 1) || !finite(x, -6e4, 6e4) || !finite(z, -6e4, 6e4) || !finite(metres, 0, 1e5) || !whole(price, 0, H.most) || !whole(tip, 0, H.most) || !finite(driver, 0, 1e14) || !finite(no, 0, 1e14)) return null;
  return { n, phase, place, x, z, metres, price, tip, driver, no };
}
export const packHail = (h: HailInfo): number[] => [h.n, h.phase, h.place, Math.round(h.x), Math.round(h.z), Math.round(h.metres), h.price, h.tip, h.driver, h.no];
export function parseTake(v: unknown): TakeInfo | null {
  if (!Array.isArray(v) || v.length !== 4) return null;
  const [client, n, price, on] = v as unknown[];
  return finite(client, 1, 1e14) && whole(n, 0, 1e6) && whole(price, 0, H.most) ? { client, n, price, on: on === 1 } : null;
}
export const packTake = (t: TakeInfo): number[] => [t.client, t.n, t.price, t.on ? 1 : 0];

const round = (v: number): number => Math.round(v / T.round) * T.round;
/** Чем занят водитель: ждёт согласия, едет за пассажиром, везёт его. */
export type Duty = '' | 'bid' | 'fetch' | 'ride';

/** Такси для друзей. Пассажир сам решает, кто его везёт и когда приехали, водитель ведёт машину и получает плату. */
export class Hail {
  /** Заказ этого игрока и его ответ на чужой: то, что уходит по сети. */
  mine: HailInfo | null = null;
  take: TakeInfo | null = null;
  duty: Duty = '';
  /** Что сказать игроку. Интерфейс читает и сбрасывает. */
  news = '';
  /** Сколько прибавилось в кошельке: пора сохраниться. */
  earned = 0;
  tips = 0;
  /** Поездка закончена, можно оставить чаевые. */
  thanks = false;
  private n = 0;
  private wait = 0;
  private tick = 0;
  private fromX = 0; private fromZ = 0;
  /** Кому уже заплатили за нас: заказ, за который деньги получены, и сколько из них чаевых. */
  private paid = false;
  private tipped = 0;
  /** Куда навигатор уже ведёт. */
  private aimX = Infinity; private aimZ = 0;
  private readonly refused = new Set<string>();
  private readonly friends: Friends;
  private readonly router: Router;
  private readonly guide: Guide;
  private readonly purse: Purse;
  private readonly route = new Route();
  private readonly a = emptySpot();
  private readonly b = emptySpot();
  /** Ночь и дождь: ехать дороже. */
  night = 0; rain = 0;

  constructor(friends: Friends, router: Router, guide: Guide, purse: Purse) { this.friends = friends; this.router = router; this.guide = guide; this.purse = purse; }

  /** Водитель занят: свои заказы, гонки и переносы ждут. */
  get driving(): boolean { return this.duty !== ''; }
  /** У пассажира открыт заказ. */
  get waiting(): boolean { const p = this.mine?.phase ?? NONE; return p === CALL || p === GO || p === RIDE; }
  get on(): boolean { return this.driving || this.waiting; }
  /** Кто нас везёт. */
  get driver(): Friend | null { return this.mine?.driver ? this.friends.driver(this.mine.driver) : null; }
  /** Кого везём мы. */
  get client(): Friend | null { return this.take ? this.friends.driver(this.take.client) : null; }

  fare(metres: number): number {
    return Math.min(H.most, round(Math.max(T.least, T.start + (metres / 1000) * T.perKm) * (1 + (T.nightRate - 1) * this.night) * (1 + (T.rainRate - 1) * this.rain)));
  }

  // ── Пассажир ──
  /** Вызвать друга. false: на машине туда не проехать. */
  order(place: number, x: number, z: number): boolean {
    const { router, a, b, route } = this, p = H.places[place]!, { core } = router, real = (e: { a: number; b: number }) => core[e.a] === 1 && core[e.b] === 1;
    // Машина подъедет с любой стороны улицы: берём направление, с которого ближе.
    const course = Math.atan2(p.at[0] - x, p.at[1] - z);
    let best = Infinity, ex = 0, ez = 0;
    for (const from of [course, course + Math.PI]) for (const to of [course, course + Math.PI]) {
      if (!router.snap(x, z, from, a, real) || !router.snap(p.at[0], p.at[1], to, b, real) || !router.find(a, b, route) || route.total >= best) continue;
      best = route.total; ex = route.x[route.n - 1]!; ez = route.z[route.n - 1]!;
    }
    if (best === Infinity) return false;
    const fare = this.fare(best);
    // Денег меньше — предлагаем, сколько есть: другу решать, везти ли так.
    this.mine = { n: ++this.n, phase: CALL, place, x: ex, z: ez, metres: best, price: Math.min(fare, Math.floor(this.purse.money / T.round) * T.round), tip: 0, driver: 0, no: 0 };
    this.wait = H.wait; this.thanks = false;
    return true;
  }
  /** Друг, который просит больше, чем мы предложили. */
  get bidder(): Friend | null {
    const m = this.mine;
    if (m?.phase !== CALL) return null;
    for (const f of this.friends.list) if (this.offers(f) && f.state.take!.price > m.price) return f;
    return null;
  }
  /** Едет ли этот друг за нами или готов поехать. */
  private offers(f: Friend): boolean { const t = f.on && !f.away ? f.state.take : null, m = this.mine!; return !!t && t.on && t.client === this.friends.me && t.n === m.n && f.state.j !== m.no; }
  /** Согласиться на цену друга. */
  agree(): boolean {
    const f = this.bidder;
    if (!f || f.state.take!.price > this.purse.money) return false;
    this.settle(f);
    return true;
  }
  decline(): void { const f = this.bidder; if (f) this.mine!.no = f.state.j; }
  private settle(f: Friend): void { const m = this.mine!; m.driver = f.state.j; m.price = f.state.take!.price; m.phase = GO; this.news = 'taken'; }
  cancel(): void { if (this.mine && this.waiting && this.mine.phase !== RIDE) this.mine.phase = OFF; }
  /** Чаевые после поездки. */
  tip(): number {
    const m = this.mine, sum = this.tipSum;
    this.thanks = false;
    if (!m || sum <= 0) return 0;
    m.tip = sum; this.purse.money -= sum;
    return sum;
  }
  get tipSum(): number { const m = this.mine; return m?.phase === DONE ? Math.min(Math.max(T.round, round(m.price * H.tip)), this.purse.money) : 0; }

  /** host — в чьей машине едем (0: ни в чьей), speed — её скорость. */
  private ask(host: number, speed: number, x: number, z: number): void {
    const m = this.mine;
    if (this.thanks && (this.wait -= STEP) <= 0) this.thanks = false;
    if (!m || !this.waiting) return;
    if (m.phase === CALL) {
      for (const f of this.friends.list) if (this.offers(f) && f.state.take!.price <= m.price) { this.settle(f); return; }
      if ((this.wait -= STEP) <= 0) { m.phase = OFF; this.news = 'nobody'; }
      return;
    }
    const left = Math.hypot(m.x - x, m.z - z);
    if (m.phase === GO) {
      if (host && host === m.driver) { m.phase = RIDE; this.fromX = x; this.fromZ = z; this.news = 'aboard'; return; }
      const f = this.driver;
      // Водитель передумал или пропал: ищем другого по той же цене.
      if (!f || f.away || !this.offers(f)) { m.driver = 0; m.phase = CALL; this.wait = H.wait; this.news = 'lost'; }
      return;
    }
    const there = left < H.reach;
    if (host === m.driver && !(there && speed < H.still)) return;
    // Вышли раньше: платим за ту часть пути, которую проехали.
    const whole = Math.hypot(m.x - this.fromX, m.z - this.fromZ), part = there ? 1 : Math.min(1, Math.max(0, 1 - left / Math.max(1, whole)));
    m.price = Math.min(this.purse.money, round(m.price * part)); m.phase = DONE;
    this.purse.money -= m.price;
    this.news = there ? 'arrived' : 'early';
    this.thanks = there && this.tipSum > 0 && m.price > 0; this.wait = H.thank;
  }

  // ── Водитель ──
  /** Кто сейчас просит подвезти. */
  get call(): Friend | null {
    if (this.on) return null;
    for (const f of this.friends.list) { const h = f.on && !f.away ? f.state.hail : null; if (h?.phase === CALL && !this.refused.has(`${f.state.j}.${h.n}`)) return f; }
    return null;
  }
  /** Сколько попросить сверху. */
  more(price: number): number { return Math.min(H.most, Math.max(T.least, round(price * (1 + H.more)))); }
  /** Взять заказ за цену price. */
  accept(f: Friend, price: number): void {
    const h = f.state.hail;
    if (!h) return;
    this.take = { client: f.state.j, n: h.n, price, on: true };
    this.duty = 'bid'; this.paid = false; this.tipped = 0; this.tick = 0; this.aimX = Infinity;
  }
  refuse(f: Friend): void { this.refused.add(`${f.state.j}.${f.state.hail!.n}`); }
  /** Водитель отказался, пока пассажир не в машине. */
  quit(): void { if (this.duty === 'bid' || this.duty === 'fetch') { this.refused.add(`${this.take!.client}.${this.take!.n}`); this.free(); } }
  private free(news = ''): void {
    if (this.duty === 'fetch' || this.duty === 'ride') this.guide.stop();
    this.duty = ''; if (this.take) this.take.on = false;
    if (news) this.news = news;
  }

  private drive(car: { x: number; z: number }, driving: boolean): void {
    const t = this.take;
    if (!t) return;
    const f = this.client, h = f?.state.hail;
    // Деньги и чаевые приходят и после того, как мы уже свободны.
    if (h && h.n === t.n && h.driver === this.friends.me && h.phase === DONE) {
      if (!this.paid && this.duty) { this.paid = true; const sum = Math.min(h.price, t.price); this.purse.money += sum; this.earned += sum; this.free('paid'); }
      const tip = Math.min(h.tip, Math.round(t.price * H.tip) + T.round);
      if (this.paid && tip > this.tipped) { this.purse.money += tip - this.tipped; this.tips += tip - this.tipped; this.tipped = tip; this.news = 'tip'; }
      return;
    }
    if (!this.duty) return;
    if (!f || !h || h.n !== t.n || h.phase === OFF || h.phase === NONE) { this.free('gone'); return; }
    if (this.duty === 'bid') {
      if (h.driver === this.friends.me) { this.duty = 'fetch'; this.news = 'hired'; } else if (h.no === this.friends.me) { this.refuse(f); this.free('declined'); } else if (h.driver) this.free('other');
      return;
    }
    // Пассажир нас отпустил и ищет другого: так бывает, если у нас пропадала связь.
    if (h.driver !== this.friends.me) { this.free('gone'); return; }
    if (this.duty === 'fetch' && h.phase === RIDE) { this.duty = 'ride'; this.guide.stop(); this.tick = 0; this.aimX = Infinity; this.news = 'boarded'; }
    if (!driving || (this.tick -= STEP) > 0) return;
    this.tick = H.aim;
    const ride = this.duty === 'ride', far = Math.hypot(this.aimX - car.x, this.aimZ - car.z) > H.back, x = ride ? h.x : f.at.x, z = ride ? h.z : f.at.z, { goal } = this.guide;
    // Пассажир ходит: точка встречи идёт за ним.
    if (Math.hypot(this.aimX - x, this.aimZ - z) <= H.reach && (goal || !far)) return;
    this.aimX = x; this.aimZ = z;
    this.guide.lead({ id: 'hail', title: ride ? H.places[h.place]!.title : `пассажир ${f.state.name || 'друг'}`, x, z });
  }

  /** Бросить всё: игрока переставили или он начал заново. */
  stop(): void {
    if (this.mine && this.waiting) this.mine.phase = OFF;
    if (this.duty) this.free();
    this.thanks = false;
  }
  step(host: number, speed: number, at: { x: number; z: number }, car: { x: number; z: number }, driving: boolean): void { this.ask(host, speed, at.x, at.z); this.drive(car, driving); }
}
