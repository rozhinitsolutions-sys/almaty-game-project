import { CONFIG } from '../config';
import type { City } from '../world/city';
import type { Net } from '../world/net';
import { stepOf } from '../world/gait';
import { clamp, makeRandom, wrapAngle } from '../world/math';
import { ofStreet, Places, type Stop } from '../world/places';
import { emptySpot, Route, wayOf, type Step } from '../world/route';
import type { Car } from './car';
import { askMore, line, makeClient, starsFor, startHaggle, tipFor, type Client, type Haggle, type Say } from './clients';
import { DODGE, FALLEN, STAND, WALK, type People, type Person } from './people';

const { taxi: T, cargo: G } = CONFIG, STEP = CONFIG.sim.step;

/** free: ждём заказа, offer: торг, pickup: едем за пассажиром, boarding: он садится, ride: везём, done: расчёт. */
export type Phase = 'free' | 'offer' | 'pickup' | 'boarding' | 'ride' | 'done';
/** Что должно прозвучать. Звук забирает и обнуляет. */
export type Chime = '' | 'ring' | 'deal' | 'door' | 'cash' | 'fail';

const GOODS = ['Коробка с посудой', 'Телевизор', 'Свадебный торт', 'Ящик апорта', 'Рассада и цветы', 'Аквариум', 'Комод в разборе', 'Домбра в футляре'];
/** Одна поездка: кто, откуда, куда и за сколько. */
export interface Job {
  client: Client; from: Stop; to: Stop;
  /** Длина поездки по улицам, м. */
  metres: number;
  /** Сколько ехать до пассажира, м. */
  reach: number;
  haggle: Haggle;
  /** Голосует у дороги, а не звонит. */
  street: boolean;
  /** Что везём вместо пассажира. Пусто — обычная поездка. */
  cargo: string;
  price: number;
  person: Person | null;
  /** Путь поездки для карты в приложении: x, z подряд. */
  path: Float32Array;
  /** Сколько ещё заказ висит в ленте, с. */
  left: number;
  /** Проверили ли, что на месте пассажира никто не припарковался: это видно, только когда квартал загружен. */
  checked: boolean;
}
/** Чем кончилась поездка. */
export interface Receipt { to: string; name: string; price: number; tip: number; stars: number; note: string; money: number }
/** Накопленное за игру: это и сохраняется. */
export interface Purse { money: number; trips: number; rating: number; best: number }
export const emptyPurse = (): Purse => ({ money: 0, trips: 0, rating: T.rating, best: 0 });

/** Такси с торгом. Живёт в шаге симуляции, интерфейс только читает поля и зовёт accept, ask и refuse. */
export class Taxi {
  phase: Phase = 'free';
  job: Job | null = null;
  /** Голосующий у дороги, которого ещё не взяли. */
  hailer: Job | null = null;
  readonly route = new Route();
  readonly purse: Purse = emptyPurse();
  receipt: Receipt | null = null;
  /** Другие заказы в приложении: на них можно переключиться, пока идёт торг. */
  readonly feed: Job[] = [];
  /** Законченные поездки, последняя первой, и заработок с начала смены. */
  readonly history: Receipt[] = [];
  readonly day = { money: 0, trips: 0, tips: 0 };
  private more = 0;
  /** Последняя реплика: кто сказал, что и сколько ещё держать на экране, с. */
  readonly speech = { who: '', text: '', t: 0, id: 0 };
  chime: Chime = '';
  /** Принимать ли заказы. */
  open = true;
  /** Есть ли на чём возить грузы: тогда среди заказов бывает доставка. */
  hauls = false;
  /** Меняется с каждым изменением того, что показывает карточка. */
  version = 0;
  /** Растёт, когда изменились деньги или счёт поездок: пора сохранять. */
  saved = 0;
  /** Сколько осталось на ответ, с, и ждём ли ответа пассажира. */
  wait = 0;
  waitFull = 1;
  thinking = 0;
  /** Настроение пассажира 0..1 и время в пути, с. */
  mood = 1;
  time = 0;
  readonly places: Places;
  private readonly city: City;
  private readonly people: People;
  private readonly car: Car;
  private readonly ground: (x: number, z: number) => number;
  private readonly taken: (x: number, z: number) => boolean;
  private readonly rnd: () => number;
  private readonly here = emptySpot();
  private readonly scratch = new Route();
  /** Вышедшие идут к тротуару. */
  private readonly leaving: { p: Person; stop: Stop; t: number; wait: number }[] = [];
  private timer: number = T.first;
  private hailTimer: number = T.hailEvery[0];
  private idle = 0;
  private away = 0;
  private lost = 0;
  private quiet = 0;
  private spoken = -1;
  private jolt = 0;
  private against = 0;
  private g = 0;
  private vx = 0;
  private vz = 0;
  private scared = 0;
  private hits = 0;
  private slowSaid = false;
  private stood = 0;
  /** Подряд не вышло придумать заказ: с каждым разом ищем дальше. */
  private misses = 0;
  private sinceNice = 0;
  private seed: number;

  /** ground — высота под ногами, taken — стоит ли там припаркованная машина. */
  constructor(city: City, net: Net, people: People, car: Car, ground: (x: number, z: number) => number, taken: (x: number, z: number) => boolean, seed = 1) {
    this.city = city; this.people = people; this.car = car; this.ground = ground; this.taken = taken;
    this.rnd = makeRandom(seed * 7919 + 13);
    this.seed = Math.floor(this.rnd() * 1e6);
    this.places = new Places(city, net);
  }

  /** Куда сейчас ведёт маршрут. */
  get target(): Stop | null { const j = this.job; return !j ? null : this.phase === 'pickup' || this.phase === 'boarding' ? j.from : this.phase === 'ride' ? j.to : null; }
  /** Ближайший поворот и сколько до него. */
  get turn(): Step | null { return this.phase === 'pickup' || this.phase === 'ride' ? this.route.next : null; }
  /** Машина смотрит против маршрута: надо развернуться. */
  get wrongWay(): boolean { return this.against > 0.4; }
  /** Время в пути к обычному. */
  get pace(): number { return this.time / Math.max(20, this.route.par); }
  /** С какой стороны сидит пассажир: 1 слева, −1 справа. */
  get side(): number { return this.door.side; }
  /** Где сейчас машина. */
  get place0(): { x: number; z: number } { return this.car.pos; }
  /** Рядом ли машина с местом остановки. */
  get near(): boolean { const t = this.target; return t !== null && Math.hypot(t.x - this.car.pos.x, t.z - this.car.pos.z) < T.reach; }

  // ── Ответы водителя ──
  accept(): boolean {
    const j = this.job;
    if (this.phase !== 'offer' || !j || this.thinking > 0) return false;
    this.strike(j, j.haggle.offer, 'accept');
    return true;
  }
  /** Просит больше. Без цены — столько, сколько предлагает приложение. */
  ask(price = 0): boolean {
    const j = this.job;
    if (this.phase !== 'offer' || !j || this.thinking > 0) return false;
    if (price > j.haggle.offer) j.haggle.ask = Math.round(price / T.round) * T.round;
    this.thinking = T.think;
    this.version++;
    return true;
  }
  /** Открывает другой заказ из ленты. Прежний остаётся в ней и ждёт дальше. */
  pick(i: number): boolean {
    const j = this.job, k = this.feed[i];
    if (this.phase !== 'offer' || !j || !k || j.street || this.thinking > 0) return false;
    j.left = this.wait; this.feed[i] = j;
    this.show(k);
    return true;
  }
  private show(j: Job): void {
    this.job = j; this.phase = 'offer'; this.wait = j.left; this.waitFull = Math.max(T.answer, j.left); this.thinking = 0;
    this.say(j.client, j.cargo ? 'parcel' : 'call', j.to.of, j.haggle.offer);
    this.version++;
  }
  /** Лента живёт своей жизнью: заказы приходят и уходят к другим водителям. */
  private browse(night: number, x: number, z: number): void {
    const { feed } = this;
    for (let i = feed.length - 1; i >= 0; i--) if ((feed[i]!.left -= STEP) <= 0) { feed.splice(i, 1); this.version++; }
    if (this.job!.street || this.purse.trips === 0 || feed.length >= T.feed || (this.more -= STEP) > 0) return;
    const j = this.plan(false, false, night, x, z);
    if (!j) { this.misses++; return; }
    this.misses = 0; this.more = this.between(T.feedEvery); j.left = this.between(T.feedLife);
    feed.push(j); this.version++;
  }
  refuse(): boolean {
    const j = this.job;
    if (!j || (this.phase !== 'offer' && this.phase !== 'pickup') || this.thinking > 0) return false;
    // Согласился и передумал: это портит оценку, а простой отказ нет.
    if (this.phase === 'pickup') this.rate(2);
    this.say(j.client, this.phase === 'pickup' ? 'cancel' : 'refused');
    this.drop();
    return true;
  }
  /** Приём заказов включён или нет. */
  setOpen(on: boolean): void {
    if (on === this.open) return;
    this.open = on; this.version++;
    if (!on) this.feed.length = 0;
    if (!on && this.phase === 'offer') this.drop();
    if (!on && this.hailer) this.forget(this.hailer);
    if (!on) this.hailer = null;
    this.timer = T.first;
  }

  /** Всё сначала: пассажиры разошлись. money=true обнуляет и накопленное. */
  reset(money: boolean): void {
    if (this.job) this.forget(this.job);
    if (this.hailer) this.forget(this.hailer);
    this.job = this.hailer = null; this.receipt = null; this.feed.length = 0;
    this.phase = 'free'; this.timer = T.first; this.route.clear(); this.speech.t = 0; this.thinking = 0; this.fedUp = false;
    if (money) { Object.assign(this.purse, emptyPurse()); this.history.length = 0; this.day.money = this.day.trips = this.day.tips = 0; this.saved++; }
    this.version++;
  }

  // ── Шаг ──
  step(driving: boolean, night: number, x: number, z: number): void {
    const { car, speech } = this;
    if (speech.t > 0) speech.t -= STEP;
    this.quiet += STEP;
    this.feel();
    this.swing(this.opening); this.opening = false;
    for (let i = this.leaving.length - 1; i >= 0; i--) if (this.walkOff(this.leaving[i]!)) this.leaving.splice(i, 1);
    if (this.hailer) this.stand(this.hailer, x, z);
    switch (this.phase) {
      case 'free': this.free(driving, night, x, z); break;
      case 'offer': this.offer(); if (this.phase === 'offer') this.browse(night, x, z); break;
      case 'pickup': this.pickup(driving, x, z); break;
      case 'boarding': this.boarding(driving); break;
      case 'ride': this.ride(driving); break;
      case 'done': if ((this.timer -= STEP) <= 0) { this.receipt = null; this.job = null; this.phase = 'free'; this.timer = this.between(T.after); this.version++; } break;
    }
    if ((this.phase === 'pickup' || this.phase === 'ride') && driving) this.steer(car.pos.x, car.pos.z);
  }

  private free(driving: boolean, night: number, x: number, z: number): void {
    if (!driving || !this.open) return;
    const first = this.purse.trips === 0;
    if (this.hailer) { this.meet(this.hailer); if (this.phase !== 'free') return; }
    // По одной попытке за шаг: поиск пути не должен быть заметен.
    if ((this.timer -= STEP) <= 0) {
      const j = this.plan(false, first, night, x, z);
      if (!j) { this.misses++; return; }
      this.misses = 0;
      this.chime = 'ring'; this.more = this.between(T.feedEvery);
      this.show(j);
      return;
    }
    if (!first && !this.hailer && this.car.speed > 3 && (this.hailTimer -= STEP) <= 0) {
      const j = this.plan(true, false, night, x, z);
      if (j) { this.hailer = j; this.hailTimer = this.between(T.hailEvery); this.version++; }
    }
  }
  private between(r: readonly [number, number]): number { return r[0] + (r[1] - r[0]) * this.rnd(); }

  /** Придумывает поездку. Не вышло — попробует на следующем шаге. */
  private plan(street: boolean, first: boolean, night: number, x: number, z: number): Job | null {
    const { places, rnd, car, scratch, here } = this, { router } = places;
    const [p0, near] = street ? T.hail : first ? T.firstPickup : T.pickup, cargo = !street && !first && this.hauls && rnd() < G.share, [r0, r1] = first ? T.firstRide : cargo ? G.ride : T.ride, p1 = near + (street ? 0 : Math.min(3000, this.misses * 4));
    let from: Stop | null;
    if (street) {
      // Голосуют впереди по ходу движения, но не на глазах.
      const a = car.yaw + (rnd() - 0.5) * 1.2, r = p0 + (p1 - p0) * rnd();
      if (!router.snap(x + Math.sin(a) * r, z + Math.cos(a) * r, car.yaw, here, (e) => e.rank > 0 && e.rank < 4 && e.name !== '')) return null;
      from = places.make(here.edge, here.s, here.dir);
    } else from = places.random(rnd, x, z, p0, p1, !first && rnd() < T.yards);
    if (!from) return null;
    if (!this.locate(x, z) || !router.find(here, from, scratch) || scratch.total > (first ? 430 + this.misses * 3 : p1 * 1.7 + 250) || (scratch.back && this.misses < 90)) return null;
    const far = scratch.total, pick = first ? 1 : rnd(), to = pick < T.landmarks ? places.landmark(rnd, from.x, from.z, r0, r1) : places.random(rnd, from.x, from.z, r0, r1, pick > 1 - T.yards && !first);
    // Начинать поездку с разворота неудобно: такие заказы редки.
    if (!to || !router.find(from, to, scratch) || (scratch.back && this.misses < 90 && (first || rnd() < 0.8))) return null;
    const metres = scratch.total, step = Math.max(1, Math.ceil(scratch.n / 60)), pts = Math.floor((scratch.n - 1) / step) + 2, path = new Float32Array(pts * 2);
    for (let i = 0; i < pts; i++) { const k = Math.min(scratch.n - 1, i * step); path[i * 2] = scratch.x[k]!; path[i * 2 + 1] = scratch.z[k]!; }
    let client = makeClient(this.next(), first);
    while (client.name === this.lastName) client = makeClient(this.next(), first);
    this.lastName = client.name;
    return { path, left: T.answer, client, from: { ...from }, to: { ...to }, metres, reach: far, checked: false, cargo: cargo ? GOODS[Math.floor(rnd() * GOODS.length)]! : '', haggle: startHaggle(client, cargo ? metres * G.rate : metres, night, this.purse.rating, rnd, this.rain), street, price: 0, person: null };
  }

  private lastName = '';
  private next(): number { return (this.seed = (this.seed * 1103 + 12345) % 1000003); }

  private offer(): void {
    const j = this.job!;
    if (this.thinking > 0) {
      if ((this.thinking -= STEP) > 0) return;
      this.thinking = 0;
      const h = j.haggle, r = askMore(h, this.rnd);
      this.version++;
      this.wait = this.waitFull = T.answer;
      if (r === 'deal') { this.strike(j, h.offer, 'deal'); return; }
      this.say(j.client, r, '', h.offer);
      if (r === 'gone') { this.chime = 'fail'; this.drop(); }
      return;
    }
    // Уехали от человека посреди разговора.
    if (j.street && Math.hypot(this.car.pos.x - j.from.px, this.car.pos.z - j.from.pz) > T.reach + 6) { this.say(j.client, 'refused'); this.drop(); return; }
    if ((this.wait -= STEP) <= 0) { this.say(j.client, 'tired'); this.drop(); }
  }

  private strike(j: Job, price: number, said: 'accept' | 'deal'): void {
    j.price = price;
    this.phase = 'pickup'; this.away = 0; this.time = 0; this.feed.length = 0;
    this.chime = 'deal';
    this.say(j.client, said, '', price);
    j.person ??= this.place(j);
    this.aim(j.from);
    this.wait = this.waitFull = this.route.par * 2.2 + 75;
    this.version++;
  }
  /** Заказ сорвался. */
  private drop(): void {
    const j = this.job;
    if (j) this.forget(j);
    this.job = null; this.phase = 'free'; this.timer = this.between(T.refused); this.hailTimer = this.between(T.hailEvery);
    this.route.clear();
    this.version++;
    // Пассажир отпал, но в ленте есть другие.
    const next = j && !j.street ? this.feed.shift() : undefined;
    if (next) this.show(next);
  }
  private forget(j: Job): void {
    const p = j.person;
    j.person = null;
    if (!p) return;
    if (p.seat) { p.seat = false; p.on = p.held = false; return; }
    this.people.release(p, j.from.walk);
  }

  // ── Пассажир на улице ──
  private place(j: Job): Person | null {
    const s = j.from, dx = s.x - s.px, dz = s.z - s.pz;
    return this.people.hire(j.client.seed, s.px, this.city.topAt(s.px, s.pz), s.pz, Math.atan2(dx, dz));
  }
  /** Стоит лицом к дороге, а завидев машину, машет. */
  private stand(j: Job, x: number, z: number): void {
    const d = Math.hypot(x - j.from.px, z - j.from.pz);
    if (j === this.hailer && d > T.hailDrop) { this.forget(j); this.hailer = null; this.version++; return; }
    j.person ??= this.place(j);
    const p = j.person;
    if (!p) return;
    if (p.state >= DODGE) { if (p.state === FALLEN) this.knocked(j); return; }
    // После прыжка в сторону возвращается на место.
    const back = Math.hypot(p.x - j.from.px, p.z - j.from.pz);
    if (!j.checked && d < 170) this.shift(j, p);
    if (back > 0.5) { this.walk(p, j.from.px, j.from.pz, 1.5); p.hail = 0; return; }
    p.state = STAND; p.v = 0;
    const facing = d < 45 ? Math.atan2(this.car.pos.x - p.x, this.car.pos.z - p.z) : Math.atan2(j.from.x - p.x, j.from.z - p.z);
    p.yaw += wrapAngle(facing - p.yaw) * 0.06;
    p.hail += ((d < 110 && this.phase !== 'offer' ? 1 : 0) - p.hail) * 0.08;
    if (d < 90) p.y = this.ground(p.x, p.z);
  }
  /** Отходит от припаркованной машины вдоль улицы. */
  private shift(j: Job, p: Person): void {
    j.checked = true;
    const { from } = j, s = Math.sin(from.yaw), c = Math.cos(from.yaw), { px, pz } = from;
    for (let k = 0; k < 24; k++) {
      const o = Math.ceil(k / 2) * (k & 1 ? 1 : -1), x = px + s * o, z = pz + c * o;
      if (this.taken(x, z)) continue;
      p.x = from.px = x; p.z = from.pz = z; p.y = this.ground(x, z);
      return;
    }
  }
  private walk(p: Person, x: number, z: number, pace: number): number {
    const dx = x - p.x, dz = z - p.z, d = Math.hypot(dx, dz), step = Math.min(d, pace * STEP);
    p.state = WALK; p.v = d > 0.02 ? pace : 0;
    if (d > 1e-3) { p.x += (dx / d) * step; p.z += (dz / d) * step; p.yaw += wrapAngle(Math.atan2(dx, dz) - p.yaw) * 0.18; }
    p.gait += (step * Math.PI) / stepOf(pace);
    p.hail *= 0.9;
    const y = this.ground(p.x, p.z);
    p.y += clamp(y - p.y, -STEP * 1.8, STEP * 1.8);
    return d;
  }
  private knocked(j: Job): void {
    this.say(j.client, 'hurt');
    this.rate(1);
    this.chime = 'fail';
    if (j === this.hailer) { this.forget(j); this.hailer = null; this.version++; } else this.drop();
  }
  /** Вышел и идёт на тротуар, дальше живёт как обычный прохожий. */
  private walkOff(l: { p: Person; stop: Stop; t: number; wait: number }): boolean {
    const { p, stop } = l;
    l.t += STEP;
    if (p.state >= DODGE) return false;
    if (l.t < l.wait) { p.v = 0; return false; }
    const d = this.walk(p, stop.px, stop.pz, 1.45);
    if (d > 0.4 && l.t < 25) return false;
    p.state = STAND; p.v = 0;
    if (stop.walk >= 0) { this.people.release(p, stop.walk); return true; }
    // Во дворе тротуаров нет: человек стоит, пока мы не уедем.
    if (Math.hypot(this.car.pos.x - p.x, this.car.pos.z - p.z) < 45 && l.t < 90) return false;
    this.people.release(p, -1);
    return true;
  }

  /** Остановились рядом с голосующим: начинается разговор. */
  private meet(j: Job): void {
    if (this.car.speed > T.still * 2 || Math.hypot(this.car.pos.x - j.from.px, this.car.pos.z - j.from.pz) > T.reach) return;
    this.hailer = null; this.job = j; this.phase = 'offer'; this.wait = this.waitFull = T.answer; this.thinking = 0;
    this.say(j.client, 'hail', j.to.of, j.haggle.offer);
    this.version++;
  }

  private pickup(driving: boolean, x: number, z: number): void {
    const j = this.job!, { car } = this;
    this.time += STEP;
    this.stand(j, x, z);
    if (this.phase !== 'pickup') return;
    if ((this.wait -= STEP) <= 0) { this.say(j.client, 'late'); this.chime = 'fail'; this.drop(); return; }
    if (driving && this.near && car.speed < T.still && j.person && j.person.state < DODGE) { this.phase = 'boarding'; this.idle = 0; this.version++; }
  }

  /** Точка у задней двери с той стороны, где стоит пассажир. */
  private readonly door = { x: 0, z: 0, side: -1 };
  /** Насколько открыта пассажирская дверь, 0..1. */
  ajar = 0;
  private hold = 0;
  private opening = false;
  private swing(want: boolean): void {
    const was = this.ajar;
    this.ajar = clamp(was + (want || (this.hold -= STEP) > 0 ? STEP / T.door.open : -STEP / T.door.shut), 0, 1);
    if (was > 0 && this.ajar === 0) this.chime = 'door';
  }
  private atDoor(px: number, pz: number): void {
    const { car, door } = this, s = Math.sin(car.yaw), c = Math.cos(car.yaw), dx = px - car.pos.x, dz = pz - car.pos.z;
    const along = dx * s + dz * c, side = dx * c - dz * s;
    door.side = side > 0 ? 1 : -1;
    const { seat } = car.spec.look, hx = car.spec.halfSize.x, hz = car.spec.halfSize.z;
    let a = seat[2] - 0.08, b = door.side * (hx + 0.5);
    // В двухместной садятся только справа: с другой стороны человек обходит машину.
    if (seat[0] < 0 && side > hx * 0.4) { door.side = -1; a = (along > a ? 1 : -1) * (hz + 0.6); b = Math.abs(along) < hz + 0.25 ? hx + 0.6 : -hx - 0.6; door.x = car.pos.x + s * a + c * b; door.z = car.pos.z + c * a - s * b; return; }
    if (seat[0] < 0) { door.side = -1; b = -hx - 0.5; }
    // Человек перед машиной или за ней: сначала обходит угол.
    if (Math.abs(side) < hx + 0.25 && Math.abs(along) > hz) { a = Math.sign(along) * (car.spec.halfSize.z + 0.3); b = door.side * (car.spec.halfSize.x + 0.6); }
    door.x = car.pos.x + s * a + c * b; door.z = car.pos.z + c * a - s * b;
  }

  private boarding(driving: boolean): void {
    const j = this.job!, p = j.person, { car, door } = this;
    this.time += STEP; this.idle += STEP;
    if (!p) { this.drop(); return; }
    if (p.state === FALLEN) { this.knocked(j); return; }
    if (p.state >= DODGE) return;
    if (!driving || car.speed > 1.6 || !this.near) { this.phase = 'pickup'; if (car.speed > 1.6) this.say(j.client, 'wait'); this.version++; return; }
    this.atDoor(p.x, p.z);
    const d = this.walk(p, door.x, door.z, 1.9), s = Math.sin(car.yaw), c = Math.cos(car.yaw), along = (p.x - car.pos.x) * s + (p.z - car.pos.z) * c;
    const near = d < T.door.near && Math.abs(along) < 1.6;
    if (near || this.idle >= 20) this.opening = true;
    if ((d > 0.35 || Math.abs(along) > 1.2 || this.ajar < 1) && this.idle < 21) return;
    // Посылку кладут в машину, а отправитель остаётся.
    if (j.cargo) { this.leaving.push({ p, t: 0, wait: 0, stop: j.from }); j.person = null; } else { p.seat = true; p.v = 0; p.state = STAND; }
    p.hail = 0;
    this.hold = T.door.pause;
    this.phase = 'ride'; this.mood = 1; this.time = 0; this.away = 0; this.spoken = -1; this.slowSaid = false; this.sinceNice = this.stood = 0;
    this.scared = this.people.scared; this.hits = this.people.hits; this.jolt = 0;
    this.aim(j.to);
    this.say(j.client, j.cargo ? 'loaded' : this.rain > 0.5 ? 'drenched' : 'hello');
    if (this.speech.text && !j.cargo) this.speech.text += ` ${this.explain()}`;
    this.speech.t += 2.5;
    this.version++;
  }

  /** «Сначала выше по Назарбаева, потом налево по Абая». */
  private explain(): string {
    const { route, places } = this, first = route.steps[0], p = { x: 0, z: 0 }, q = { x: 0, z: 0 };
    route.at(0, p); route.at(Math.min(route.total, first ? first.at : 120), q);
    const way = wayOf(q.x - p.x, q.z - p.z), name = this.here.edge >= 0 ? places.router.edges[this.here.edge]!.name : '';
    const { yaw } = this.car, back = (q.x - p.x) * Math.sin(yaw) + (q.z - p.z) * Math.cos(yaw) < 0;
    const start = `${back ? 'развернуться и ' : ''}${way ? `${way} ` : 'прямо '}${name ? `по ${ofStreet(name, true)}` : ''}`.trim();
    if (!first) return `Тут рядом, ${start}.`;
    return `Сначала ${start}, потом ${sideOf(first)}${first.name ? ` по ${ofStreet(first.name, true)}` : ''}.`;
  }

  private ride(driving: boolean): void {
    const j = this.job!, { car, people } = this, c = j.client;
    this.time += STEP;
    if (j.cargo) { this.haul(j, driving); return; }
    if (!driving) {
      if (this.away === 0) this.say(c, 'away');
      if ((this.away += STEP) > T.alone) { this.leave(j, 0, 0, 'Пассажир не дождался и ушёл', 2); }
      return;
    }
    this.away = 0;
    // Настроение: удары, резкая езда, тротуары, люди.
    if (this.jolt > 0) { this.mood -= Math.min(0.5, this.jolt * 0.055) * (0.7 + c.care * 0.6); if (this.jolt > 1.2) this.remark(c, 'crash', 2.5); this.jolt = 0; }
    const over = Math.hypot(this.gx, this.gz) - T.comfort * (1.25 - c.care * 0.4);
    if (over > 0) { this.mood -= over * STEP * 0.05 * (0.5 + c.care); this.g += STEP; if (this.g > 0.45) { this.remark(c, 'rough', 7); this.g = 0; } } else this.g = Math.max(0, this.g - STEP * 0.5);
    let kerb = 0;
    for (const w of car.wheels) if (w.grounded && w.surface !== 'asphalt') kerb++;
    if (kerb >= 3 && car.speed > 5) { this.mood -= STEP * 0.045; this.remark(c, 'kerb', 9); }
    if (people.hits !== this.hits) { this.mood -= 0.4; this.hits = people.hits; this.remark(c, 'people', 0); }
    if (people.scared !== this.scared) { this.mood -= 0.06; this.scared = people.scared; this.remark(c, 'people', 6); }
    if (this.mood < 1) this.mood += STEP * 0.0022;
    // Терпение кончилось: выйдет, как только машина остановится.
    if (this.mood <= 0 && !this.fedUp) { this.fedUp = true; this.say(c, 'bail'); this.version++; }
    if (this.fedUp) { this.mood = 0; if (car.speed < T.still * 2) this.leave(j, 0, 0, 'Пассажир вышел и не заплатил', 1); return; }
    // Долго стоим не у места. Обычный красный свет короче.
    this.stood = car.speed < 0.8 ? this.stood + STEP : 0;
    if (this.stood > 45) { this.stood = 20; this.mood -= 0.05 + 0.08 * c.hurry; this.say(c, 'left'); }
    const { pace } = this;
    this.sinceNice += STEP;
    if (c.hurry > 0.5 && pace > 0.75 && !this.slowSaid && this.route.left > 500 && this.time > 40) { this.slowSaid = true; this.remark(c, 'slow', 4); }
    else if (this.mood > 0.93 && this.sinceNice > 55 && this.route.left > 300 && car.speed > 6) { this.sinceNice = 0; this.remark(c, 'nice', 10); }
    this.guide(c);
    if (this.near && car.speed < T.still) {
      const price = j.price, tip = tipFor(c, price, this.mood, pace), stars = starsFor(c, this.mood, pace);
      const drove = this.mood > 0.85, fast = pace < 1;
      this.leave(j, price, tip, fast && drove ? 'Быстро и аккуратно' : drove ? 'Аккуратно, но неспешно' : fast ? 'Быстро, но резковато' : 'Резковато и небыстро', stars);
    }
  }
  /** Везём посылку: важны только удары, тряска и время. */
  private haul(j: Job, driving: boolean): void {
    const { car } = this, c = j.client, hurt = this.jolt;
    this.jolt = 0;
    if (!driving) return;
    if (hurt > 0) { this.mood -= Math.min(0.6, hurt * 0.07); if (hurt > 1.2 && this.quiet > 2.5) this.tell({ ...c, name: j.cargo }, hurt > 4 ? 'Хрусть!' : 'Что-то звякнуло.'); }
    if (Math.hypot(this.gx, this.gz) > T.comfort * 1.1) this.mood -= STEP * 0.03;
    if (this.mood <= 0) { this.mood = 0; this.leave(j, 0, 0, 'Груз разбит, доставлять нечего', 1); return; }
    if (!this.near || car.speed >= T.still) return;
    const { pace } = this, whole = this.mood > 0.85, fast = pace < 1;
    this.leave(j, j.price, tipFor(c, j.price, this.mood, pace), whole ? (fast ? 'Груз цел, и быстро' : 'Груз цел') : 'Груз помят, но довезли', starsFor(c, this.mood, pace));
  }
  /** Пассажир требует остановить. */
  fedUp = false;

  /** Пассажир выходит: с оплатой или без. */
  private leave(j: Job, price: number, tip: number, note: string, stars: number): void {
    const { purse, car } = this, p = j.person, c = j.client;
    if (p) {
      this.atDoor(j.to.px, j.to.pz);
      const s = Math.sin(car.yaw), k = Math.cos(car.yaw), side = this.door.side * (car.spec.halfSize.x + 0.5), back = car.spec.look.seat[2] - 0.08;
      p.seat = false; p.state = WALK; p.x = car.pos.x + s * back + k * side; p.z = car.pos.z + k * back - s * side; p.y = this.ground(p.x, p.z); p.yaw = car.yaw + this.door.side * 1.5;
      const at = { x: p.x, z: p.z }, paid = price > 0, walk = paid ? j.to.walk : this.places.walkNear(p.x, p.z, 8, at);
      this.hold = T.door.open + T.door.pause;
      this.leaving.push({ p, t: 0, wait: T.door.open + T.door.pause, stop: paid ? j.to : { ...j.to, px: at.x, pz: at.z, walk } });
      j.person = null;
    }
    purse.money += price + tip;
    if (price > 0) { purse.trips++; purse.best = Math.max(purse.best, price + tip); }
    this.rate(stars);
    this.receipt = { to: j.to.title, name: c.name, price, tip, stars, note, money: purse.money };
    this.history.unshift(this.receipt); if (this.history.length > T.history) this.history.pop();
    this.day.money += price + tip; this.day.tips += tip; if (price > 0) this.day.trips++;
    if (j.cargo) { this.say(c, price === 0 ? 'broken' : 'received'); } else this.say(c, price === 0 ? 'bail' : stars >= 5 ? 'thanks' : stars >= 3 ? 'fine' : 'bad');
    if (price === 0) this.speech.t = Math.min(this.speech.t, 2);
    this.chime = price > 0 ? 'cash' : 'fail';
    this.phase = 'done'; this.timer = 7; this.fedUp = false; this.route.clear();
    this.saved++; this.version++;
  }
  private rate(stars: number): void { this.purse.rating += (stars - this.purse.rating) * T.learn; this.saved++; }

  // ── Дорога ──
  /** На какой улице стоит машина. Обрывок, с которого никуда не уехать, не годится: берётся ближайшая настоящая улица. */
  private locate(x: number, z: number): boolean {
    const { router } = this.places, { here, car } = this, { core } = router, real = (e: { a: number; b: number }) => core[e.a] === 1 && core[e.b] === 1;
    if (!router.snap(x, z, car.yaw, here)) return false;
    const e = router.edges[here.edge]!;
    return core[e.a] || core[e.b] ? true : router.snap(x, z, car.yaw, here, real);
  }
  private readonly p1 = { x: 0, z: 0 };
  private readonly p2 = { x: 0, z: 0 };
  /** Прокладывает путь от машины до места. */
  private aim(to: Stop): void {
    const { car, here } = this;
    if (!this.locate(car.pos.x, car.pos.z) || !this.places.router.find(here, to, this.route)) this.route.clear();
    this.lost = 0; this.spoken = -1;
  }
  private steer(x: number, z: number): void {
    const { route } = this;
    if (route.n < 2) { if ((this.lost += STEP) > 1 && this.target) this.aim(this.target); return; }
    route.follow(x, z, this.car.yaw);
    route.at(route.done, this.p1); route.at(Math.min(route.total, route.done + 8), this.p2);
    const dx = this.p2.x - this.p1.x, dz = this.p2.z - this.p1.z;
    this.against = route.left > 25 && dx * Math.sin(this.car.yaw) + dz * Math.cos(this.car.yaw) < -0.6 * Math.hypot(dx, dz) ? this.against + STEP : 0;
    // Свернули не туда: через секунду маршрут строится заново.
    this.lost = route.off > 24 ? this.lost + STEP : 0;
    if (this.lost > 0.9 && this.target) { const { par } = route; this.aim(this.target); if (this.phase === 'ride') route.par = Math.max(par, this.time * 0.6 + route.par); }
  }
  /** Подсказки пассажира перед поворотом. */
  private guide(c: Client): void {
    const s = this.route.next;
    if (this.route.left < 70 && this.spoken !== -2) { this.spoken = -2; this.say(c, 'stop'); return; }
    if (!s || s.at - this.route.done > 95 || s.at === this.spoken || s.at - this.route.done < 25) return;
    this.spoken = s.at;
    if (this.quiet < 4) return;
    this.tell(c, `${cap(sideOf(s))}${s.name ? ` по ${ofStreet(s.name, true)}` : ' во двор'}${s.way && s.name ? `, ${s.way}` : ''}.`);
  }

  /** Толчки и перегрузки кузова: удар виден по скачку скорости за шаг. */
  private gx = 0;
  private gz = 0;
  private feel(): void {
    const { car } = this, dx = car.vel.x - this.vx, dz = car.vel.z - this.vz, hit = Math.hypot(dx, dz);
    this.vx = car.vel.x; this.vz = car.vel.z;
    if (hit > 0.55) { if (hit < 40) this.jolt = Math.max(this.jolt, hit); return; }
    const k = 1 - Math.exp(-STEP * 7);
    this.gx += (dx / STEP - this.gx) * k; this.gz += (dz / STEP - this.gz) * k;
  }
  /** Машину переставили: это не удар. */
  settle(): void { this.vx = this.car.vel.x; this.vz = this.car.vel.z; this.jolt = this.gx = this.gz = 0; if (this.target && this.phase !== 'boarding') this.aim(this.target); }

  // ── Речь ──
  private tell(c: Client, text: string): void { const { speech } = this; speech.who = c.name; speech.text = text; speech.t = 2.2 + text.length * 0.055; speech.id++; this.quiet = 0; }
  /** Льёт ли дождь, 0..1: ставит симуляция. */
  rain = 0;
  private say(c: Client, what: Say, to = '', price = 0): void {
    let text = line(what, c, this.rnd, to, price);
    // Одно и то же два раза подряд не говорят.
    for (let i = 0; i < 4 && text === this.speech.text; i++) text = line(what, c, this.rnd, to, price);
    this.tell(c, text);
  }
  /** Замечание в пути: не чаще, чем раз в every секунд. */
  private remark(c: Client, what: Say, every: number): void { if (this.quiet >= every) this.say(c, what); }
}
const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
export const sideOf = (s: Step): string => (Math.abs(s.turn) > 2.5 ? 'разворот' : s.turn > 0 ? 'налево' : 'направо');
