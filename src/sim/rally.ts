import { CONFIG } from '../config';
import { wrapAngle } from '../world/math';
import { emptySpot, Route, type Router, type Step } from '../world/route';
import type { Pose } from '../world/types';
import type { Car, DriveInput } from './car';
import type { Friend, Friends } from './friends';

const R = CONFIG.rally, STEP = CONFIG.sim.step;
/** idle: гонки нет, ask: едем на старт, grid: стоим и ждём, count: отсчёт, run: гонка, done: итоги. */
export type RallyPhase = 'idle' | 'ask' | 'grid' | 'count' | 'run' | 'done';
/** Что о гонке уходит по сети. Номера менять нельзя. */
export const NO = 0, ASK = 1, GRID = 2, RUN = 3, END = 4, OUT = 5;
export interface RallyInfo {
  /** Чья гонка (когда хозяин вошёл в игру) и какая у него по счёту. */
  host: number; n: number;
  course: number; phase: number;
  /** Миг старта по часам отправителя, мс. 0 — ещё не назначен. */
  start: number;
  /** Проехали, м, и время на финише, с. */
  done: number; time: number;
  /** От хозяина: участники по порядку мест на решётке и разница часов, мс. */
  list: [number, number][];
}
const FINISH = { title: 'финиш' };
const finite = (v: unknown, lo: number, hi: number): v is number => typeof v === 'number' && Number.isFinite(v) && v >= lo && v <= hi;
/** Чужие данные о гонке: негодные не считаются. */
export function parseRally(x: unknown, y: unknown): RallyInfo | null {
  if (!Array.isArray(x) || x.length !== 7) return null;
  const [host, n, course, phase, start, done, time] = x as unknown[];
  if (!finite(host, 1, 1e14) || !finite(n, 0, 1e6) || !finite(course, 0, R.courses.length - 1) || !Number.isInteger(course) || !finite(phase, NO, OUT) || !Number.isInteger(phase) || !finite(start, 0, 1e13) || !finite(done, 0, 1e5) || !finite(time, 0, 1e5)) return null;
  const list: [number, number][] = [];
  if (Array.isArray(y)) for (const q of (y as unknown[]).slice(0, CONFIG.online.most)) if (Array.isArray(q) && finite(q[0], 1, 1e14) && finite(q[1], -1e13, 1e13)) list.push([q[0], q[1]]);
  return { host, n, course, phase, start, done, time, list };
}
export const packRally = (r: RallyInfo): { x: number[]; y?: [number, number][] } => {
  const x = [r.host, r.n, r.course, r.phase, Math.round(r.start), Math.round(r.done), Math.round(r.time * 100) / 100];
  return r.list.length ? { x, y: r.list } : { x };
};

export interface Standing { name: string; me: boolean; time: number; done: number; out: boolean; slot: number }

/** Гонка с друзьями по улицам. Судьи нет: каждый считает себя, а миг старта общий, потому что разница часов известна. */
export class Rally {
  phase: RallyPhase = 'idle';
  course = 0;
  /** Кто я: когда вошёл в игру. Задаёт сеть. */
  me = 0;
  host = false;
  time = 0;
  count = 0;
  /** Моё место сейчас и сколько всего едет. */
  place = 1;
  field = 1;
  /** Кто прямо впереди (или сзади, если я первый) и на сколько метров. */
  rival: Friend | null = null;
  gap = 0;
  /** Время на финише. 0 — не доехал. */
  finish = 0;
  prize = 0;
  paid = true;
  /** Одиночный заезд на время: без друзей, за медаль. 0 золото … 3 без медали. */
  alone = false;
  medal = 3;
  /** Побит ли свой рекорд и каким он был. */
  record = false; before = 0;
  /** Лучшее время и медаль на каждой трассе. */
  readonly records: ({ time: number; medal: number } | null)[] = R.courses.map(() => null);
  chime: '' | 'beep' | 'go' | 'end' = '';
  /** Что сказать игроку. Интерфейс читает и сбрасывает. */
  broken = '';
  /** Пора ставить машину на решётку: игра догружает место и зовёт arrive. */
  travel = false;
  /** Идёт перенос на старт: он гонку не отменяет. */
  moving = false;
  readonly route = new Route();
  readonly line: Pose = { x: 0, y: 0, z: 0, yaw: 0 };
  readonly end: Pose = { x: 0, y: 0, z: 0, yaw: 0 };
  /** Меняется вместе с трассой: ворота переезжают. */
  version = 0;
  /** Что рассказываем о себе. Одиночный заезд друзьям не виден. */
  get shared(): RallyInfo | null { return this.alone ? null : this.wire; }
  wire: RallyInfo | null = null;
  private n = 0;
  private slot = 0;
  private startAt = 0;
  private leader: Friend | null = null;
  private settle = 0;
  private against = 0;
  private tick = 0;
  private readonly refused = new Set<string>();
  private readonly friends: Friends;
  private readonly router: Router;
  private readonly car: Car;
  private readonly height: (x: number, z: number, yaw: number) => number;
  private readonly p = { x: 0, z: 0 };

  constructor(friends: Friends, router: Router, car: Car, height: (x: number, z: number, yaw: number) => number) { this.friends = friends; this.router = router; this.car = car; this.height = height; }

  /** Занят гонкой: патруль и поток машин ждут. */
  get on(): boolean { return this.phase !== 'idle' && this.phase !== 'done'; }
  get racing(): boolean { return this.phase === 'run'; }
  /** Для стрелки поворотов: то же, что у навигатора. */
  get goal(): { title: string } | null { return this.racing ? FINISH : null; }
  get turn(): Step | null { return this.route.next; }
  get title(): string { return R.courses[this.course]!.title; }
  /** Длина от линии старта до финиша, м. */
  get length(): number { return this.route.total - R.line - R.tail; }
  get done(): number { return Math.max(0, this.route.done - R.line); }
  get wrongWay(): boolean { return this.against > 0.5; }

  /** Прокладывает трассу. У всех она одна: карта одна и та же. */
  private lay(course: number): boolean {
    const { router, route } = this, c = R.courses[course]!, a = emptySpot(), b = emptySpot(), real = (e: { a: number; b: number }) => router.core[e.a] === 1 && router.core[e.b] === 1;
    if (!router.snap(c.from[0], c.from[1], c.from[2], a, real) || !router.snap(c.to[0], c.to[1], null, b, real) || !router.find(a, b, route)) return false;
    this.course = course; this.version++;
    this.spot(R.line, 0, this.line); this.spot(route.total - R.tail, 0, this.end);
    return true;
  }
  /** Точка трассы на расстоянии s, левее оси на side. */
  private spot(s: number, side: number, out: Pose): void {
    const { route, p } = this;
    let i = 1;
    while (i < route.n - 1 && route.d[i]! < s) i++;
    const x0 = route.x[i - 1]!, z0 = route.z[i - 1]!, l = route.d[i]! - route.d[i - 1]! || 1, t = Math.min(1, Math.max(0, (s - route.d[i - 1]!) / l));
    out.yaw = Math.atan2(route.x[i]! - x0, route.z[i]! - z0);
    p.x = x0 + (route.x[i]! - x0) * t + Math.cos(out.yaw) * side; p.z = z0 + (route.z[i]! - z0) * t - Math.sin(out.yaw) * side;
    out.x = p.x; out.z = p.z; out.y = this.height(p.x, p.z, out.yaw);
  }
  /** Место на решётке: по двое в ряд. */
  grid(out: Pose): void { this.spot(R.line - 5 - (this.slot >> 1) * R.row, this.slot % 2 ? -R.side : R.side, out); }
  /** Последнее место на трассе: сюда возвращает R. */
  back(out: Pose): boolean { if (this.phase !== 'run') return false; this.spot(Math.max(R.line, this.route.done), 0, out); return true; }

  // ── Сбор ──
  /** Позвать всех, кто в городе. */
  invite(course: number): boolean {
    if (this.on || !this.friends.count || !this.lay(course)) return false;
    this.host = true; this.slot = 0; this.n++; this.leader = null; this.enter(this.me, this.n);
    this.travel = true;
    return true;
  }
  /** Поехать одному на время. */
  solo(course: number): boolean {
    if (this.on || !this.lay(course)) return false;
    this.enter(this.me, ++this.n);
    this.host = this.alone = this.travel = true; this.slot = 0; this.leader = null;
    return true;
  }
  /** За сколько секунд дают медаль k на этой трассе. */
  par(k: number): number { return (this.length / R.courses[this.course]!.pace) * R.medals[k]!; }
  /** Кто зовёт прямо сейчас. */
  get call(): Friend | null {
    if (this.on) return null;
    for (const f of this.friends.list) { const r = f.on && !f.away ? f.state.race : null; if (r && r.host === f.state.j && (r.phase === ASK || r.phase === GRID) && !this.refused.has(`${r.host}.${r.n}`)) return f; }
    return null;
  }
  join(f: Friend): boolean {
    const r = f.state.race;
    if (this.on || !r || !this.lay(r.course)) return false;
    this.host = false; this.slot = -1; this.leader = f; this.enter(r.host, r.n);
    return true;
  }
  refuse(f: Friend): void {
    const r = f.state.race;
    if (!r) return;
    this.refused.add(`${r.host}.${r.n}`);
    this.wire = { host: r.host, n: r.n, course: r.course, phase: NO, start: 0, done: 0, time: 0, list: [] };
  }
  private enter(host: number, n: number): void {
    this.phase = 'ask'; this.startAt = this.time = this.finish = this.prize = this.against = this.settle = 0; this.paid = true; this.place = this.field = 1; this.rival = null; this.broken = ''; this.alone = this.record = false; this.medal = 3; this.before = 0;
    this.refused.add(`${host}.${n}`);
    this.wire = { host, n, course: this.course, phase: ASK, start: 0, done: 0, time: 0, list: [] };
  }
  /** Машина стоит на решётке, место вокруг загружено. */
  arrive(): void {
    this.moving = false;
    if (this.phase !== 'ask') return;
    // На старт все выходят на целых машинах.
    this.car.dents.fill(0);
    this.phase = 'grid'; this.wire!.phase = GRID;
    this.route.follow(this.car.pos.x, this.car.pos.z, this.car.yaw);
  }
  stop(why = ''): void {
    this.travel = false;
    if (this.on) { if (this.wire) this.wire.phase = OUT; this.broken = why; }
    this.phase = 'idle';
  }

  /** Едет ли друг в этой же гонке. */
  private with(f: Friend): boolean { if (!f.on) return false; const r = f.state.race, w = this.wire; return r !== null && w !== null && r.host === w.host && r.n === w.n && r.phase !== NO; }
  /** Кто собрался и стоит на решётке, кроме меня. */
  get ready(): number { let n = 0; for (const f of this.friends.list) if (this.with(f) && f.state.race!.phase === GRID) n++; return n; }
  /** Для карточки сбора: кто едет, кто думает, кто отказался. */
  answers(): { friend: Friend; say: 'готов' | 'едет на старт' | 'думает' | 'не поедет' }[] {
    const w = this.wire!, out: ReturnType<Rally['answers']> = [];
    for (const f of this.friends.list) {
      if (!f.on || f.away) continue;
      const r = f.state.race, same = r && r.host === w.host && r.n === w.n;
      out.push({ friend: f, say: !same ? 'думает' : r.phase === GRID ? 'готов' : r.phase === ASK ? 'едет на старт' : 'не поедет' });
    }
    return out;
  }
  /** Хозяин даёт старт. */
  start(): boolean {
    if (!this.host || this.phase !== 'grid' || (!this.ready && !this.alone)) return false;
    this.startAt = this.friends.clock + R.lead * 1000;
    this.wire!.phase = RUN; this.wire!.start = this.startAt;
    this.go();
    return true;
  }
  private own = 0;
  private go(): void { this.own = -R.lead; this.phase = 'count'; this.count = Infinity; this.wire!.phase = RUN; }

  private gather(): void {
    if (this.alone) { this.start(); return; }
    const w = this.wire!;
    if (this.host) {
      // Список участников с разницей часов: по нему каждый узнаёт своё место и миг старта.
      for (let i = w.list.length - 1; i >= 0; i--) if (!this.friends.list.some((f) => this.with(f) && f.state.j === w.list[i]![0] && f.state.race!.phase !== OUT)) w.list.splice(i, 1);
      let left = 0;
      for (const f of this.friends.list) {
        if (!f.on || f.away) continue;
        if (!this.with(f)) { if (f.state.race?.host !== w.host || f.state.race.n !== w.n) left++; continue; }
        const { race, j } = f.state;
        if (race!.phase === OUT) continue;
        const own = w.list.find((q) => q[0] === j);
        if (own) own[1] = Math.round(f.lag); else w.list.push([j, Math.round(f.lag)]);
        if (race!.phase !== GRID) left++;
      }
      if (this.phase === 'grid' && !left && this.ready) this.start();
      return;
    }
    const f = this.leader!, r = f.on ? f.state.race : null;
    if (!r || r.host !== w.host || r.n !== w.n || r.phase === OUT || r.phase === NO) { this.stop('Гонку отменили'); return; }
    const i = r.list.findIndex((q) => q[0] === this.me);
    if (i < 0) return;
    if (this.slot < 0) { this.slot = i + 1; this.travel = true; }
    if (this.phase === 'grid' && r.start > 0) {
      // Разница часов без задержки связи: у меня она вошла с плюсом, у хозяина с минусом.
      this.startAt = r.start + (f.lag - r.list[i]![1]) / 2;
      w.start = 0;
      this.go();
    }
  }

  /** Машина стоит до старта, что бы ни нажимал игрок. */
  get held(): boolean { return this.phase === 'grid' || this.phase === 'count'; }
  hold(input: DriveInput): void { input.throttle = Math.min(input.throttle, 0); input.brake = 0; input.handbrake = true; }

  step(driving: boolean): void {
    if (this.phase === 'idle') return;
    if (this.phase === 'done') { this.watch(); return; }
    if (this.phase === 'ask' || this.phase === 'grid') { if (--this.tick <= 0) { this.tick = 6; this.gather(); } if (this.phase !== 'grid') return; }
    if (!driving && !this.moving) { this.stop('Вы вышли из машины и из гонки'); return; }
    if (this.phase === 'grid') return;
    const { car, route, friends } = this, now = this.alone ? (this.own += STEP) : (friends.clock - this.startAt) / 1000;
    if (this.phase === 'count') {
      const was = Math.ceil(this.count);
      this.count = -now;
      if (this.count > 0) { if (Math.ceil(this.count) < was && this.count <= 3) this.chime = 'beep'; return; }
      this.phase = 'run'; this.chime = 'go';
    }
    this.time = now;
    route.follow(car.pos.x, car.pos.z, car.yaw);
    const s = Math.sin(car.yaw), c = Math.cos(car.yaw);
    this.spot(route.done, 0, this.at);
    this.against = car.speed > 4 && Math.sin(this.at.yaw) * s + Math.cos(this.at.yaw) * c < -0.5 && Math.abs(wrapAngle(car.yaw - this.at.yaw)) > 1.9 ? this.against + STEP : 0;
    this.wire!.done = Math.min(this.length, this.done);
    this.rank();
    if (this.done >= this.length) { this.finish = this.time; this.close(END); return; }
    let first = Infinity;
    for (const f of friends.list) if (this.with(f) && f.state.race!.phase === END) first = Math.min(first, f.state.race!.time);
    if (this.time > first + R.after || this.time > R.longest) this.close(OUT);
  }
  private readonly at: Pose = { x: 0, y: 0, z: 0, yaw: 0 };

  private close(phase: number): void {
    const w = this.wire!;
    w.phase = phase; w.time = this.finish;
    this.phase = 'done'; this.chime = 'end'; this.settle = this.alone ? STEP : R.settle; this.paid = false; this.rival = null;
    // Одному ждать некого: медаль сразу.
    if (this.alone) this.watch();
  }
  /** Итог сразу не точен: чужой финиш мог ещё идти по сети. */
  private watch(): void {
    if (this.settle <= 0) return;
    this.rank();
    if ((this.settle -= STEP) > 0 || this.paid) return;
    if (this.alone) {
      this.prize = this.finish ? this.score() : 0; this.paid = this.prize === 0;
      return;
    }
    // Время в гонке с друзьями тоже рекорд, а медали дают только за заезд в одиночку.
    if (this.finish) { const was = this.records[this.course]; if (!was || this.finish < was.time) this.records[this.course] = { time: this.finish, medal: was?.medal ?? 3 }; }
    const place = this.finish ? this.place : 9;
    this.prize = this.field > 1 && (place === 1 || place < this.field) ? (R.prize[place - 1] ?? 0) : 0;
    this.paid = this.prize === 0;
  }

  /** Медаль и рекорд. Каждая медаль на трассе оплачивается один раз, дальше платят за рекорд. */
  private score(): number {
    const was = this.records[this.course] ?? null, m = R.medals.findIndex((_, k) => this.finish <= this.par(k)), old = was?.medal ?? 3;
    this.medal = m < 0 ? 3 : m; this.record = !was || this.finish < was.time; this.before = was?.time ?? 0;
    let sum = 0;
    for (let k = this.medal; k < old; k++) sum += R.solo[k]!;
    if (!sum && this.record && this.medal < 3) sum = R.better;
    this.records[this.course] = { time: this.record ? this.finish : was!.time, medal: Math.min(old, this.medal) };
    return sum;
  }

  /** Место: сначала финишировавшие по времени, потом кто дальше проехал. */
  private rank(): void {
    const mine = this.finish ? 1e6 - this.finish : this.done;
    let place = 1, field = 1, near = Infinity, back = Infinity, rival: Friend | null = null, chaser: Friend | null = null;
    for (const f of this.friends.list) {
      if (!this.with(f)) continue;
      const r = f.state.race!;
      if (r.phase < RUN) continue;
      field++;
      if (r.phase === OUT) continue;
      const his = r.phase === END ? 1e6 - r.time : r.done;
      if (his > mine) { place++; if (his - mine < near) { near = his - mine; rival = f; } } else if (mine - his < back) { back = mine - his; chaser = f; }
    }
    this.place = place; this.field = Math.max(field, this.phase === 'done' ? this.field : field);
    this.rival = rival ?? chaser; this.gap = rival ? near : -back;
  }
  /** Таблица для карточки итогов. */
  table(): Standing[] {
    const out: Standing[] = [{ name: '', me: true, time: this.finish, done: this.wire!.done, out: this.phase === 'done' && !this.finish, slot: -1 }];
    for (const f of this.friends.list) if (this.with(f) && f.state.race!.phase >= RUN) { const r = f.state.race!; out.push({ name: f.state.name, me: false, time: r.phase === END ? r.time : 0, done: r.done, out: r.phase === OUT, slot: f.slot }); }
    const key = (s: Standing): number => (s.time ? 1e6 - s.time : s.out ? -1 : s.done);
    return out.sort((a, b) => key(b) - key(a));
  }
}
