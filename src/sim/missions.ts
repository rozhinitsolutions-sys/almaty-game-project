import { CONFIG } from '../config';
import type { City } from '../world/city';
import { emptySpot, Route, type Router } from '../world/route';
import type { Pose } from '../world/types';
import type { Car, DriveInput } from './car';
import type { Driver } from './driver';
import type { Friend, Friends } from './friends';
import { Guide } from './guide';
import { type Line, type MissionPlan, MISSIONS, type StepPlan } from './missionPlans';
import type { Parked } from './parked';
import type { PhysicsWorld } from './physics';
import type { Police } from './police';
import { Rival } from './rival';
import type { Stunts } from './stunts';
import type { Theft } from './theft';
import type { Traffic } from './traffic';
import type { Wallet } from './wallet';

const M = CONFIG.missions, STEP = CONFIG.sim.step;
/** idle: миссии нет, run: идёт, fail: сорвалась и ждёт ответа, won: пройдена. */
export type MissionPhase = 'idle' | 'run' | 'fail' | 'won';
/** Что миссии нужно знать об игре вокруг. */
export interface Stage {
  readonly mode: string;
  readonly player: { x: number; y: number; z: number };
  readonly height: number;
  readonly heli: { readonly crashed: boolean } | null;
}
/** Что о миссии уходит по сети. Номера фаз менять нельзя. */
export const GO = 1, FAILED = 2, WON = 3;
export interface MissionInfo {
  /** Чья миссия (когда её хозяин вошёл в игру) и какая у него по счёту. */
  host: number; n: number;
  plan: number;
  /** Какая попытка и какой шаг: вместе они только растут, поэтому опоздавшая весть ничего не ломает. */
  tries: number; step: number;
  phase: number;
  /** От хозяина: сколько секунд осталось (−1 — без срока) и где соперник: сколько ему ехать, м, скорость и место. */
  left: number; rival: [number, number, number, number, number] | null;
}
const finite = (v: unknown, lo: number, hi: number): v is number => typeof v === 'number' && Number.isFinite(v) && v >= lo && v <= hi, whole = (v: unknown, lo: number, hi: number): v is number => finite(v, lo, hi) && Number.isInteger(v);
/** Чужие данные о миссии: негодные не считаются. */
export function parseMission(x: unknown, y: unknown): MissionInfo | null {
  if (!Array.isArray(x) || x.length !== 7) return null;
  const [host, n, plan, tries, step, phase, left] = x as unknown[];
  if (!finite(host, 1, 1e14) || !whole(n, 0, 1e6) || !whole(plan, 0, MISSIONS.length - 1) || !whole(tries, 0, 1e6) || !whole(step, 0, MISSIONS[plan]!.steps.length - 1) || !whole(phase, GO, WON) || !finite(left, -1, 3600)) return null;
  const r = Array.isArray(y) && y.length === 5 && finite(y[0], 0, 6e4) && finite(y[1], 0, 120) && finite(y[2], -6e4, 6e4) && finite(y[3], -6e4, 6e4) && finite(y[4], -7, 7) ? (y as [number, number, number, number, number]) : null;
  return { host, n, plan, tries, step, phase, left, rival: r };
}
export const packMission = (m: MissionInfo): { i: number[]; o?: number[] } => {
  const i = [m.host, m.n, m.plan, m.tries, m.step, m.phase, Math.round(m.left * 10) / 10];
  return m.rival ? { i, o: m.rival.map((v, k) => Math.round(v * (k === 4 ? 1000 : 10)) / (k === 4 ? 1000 : 10)) } : { i };
};

export interface MissionState { readonly i: number; readonly plan: MissionPlan; readonly start: Pose; readonly marks: readonly (Pose | null)[]; stars: number; best: number }
export interface MissionResult { mission: MissionState; stars: number; was: number; time: number; hits: number; money: number; swift: boolean; clean: boolean; together: boolean }
interface Check { step: number; pose: Pose; time: number; hits: number; cargo: number; heli: boolean }

/** Миссии: сюжет записан в missionPlans, здесь только правила. Один и тот же ход идёт у одного игрока и у компании друзей. */
export class Missions {
  readonly list: readonly MissionState[];
  phase: MissionPhase = 'idle';
  active: MissionState | null = null;
  step = 0;
  /** Сколько длится миссия и сколько осталось на шаг, с. Infinity — без срока. */
  time = 0; left = Infinity;
  /** Целость груза, удары и ход шага: погоня, трюки, запас хода. */
  cargo = 1; hits = 0; meter = 0;
  /** Отсчёт перед гонкой, с. */
  count = 0;
  /** Сколько раз подряд сорвался этот шаг: после нескольких становится легче. */
  fails = 0;
  why = '';
  result: MissionResult | null = null;
  /** Реплики по очереди и звук. Интерфейс читает и стирает. */
  readonly lines: Line[] = [];
  chime: '' | 'step' | 'fail' | 'won' | 'beep' | 'go' = '';
  broken = '';
  /** Куда игра должна поставить игрока: сначала догрузит место, потом вызовет arrive. */
  travel: { pose: Pose; heli: boolean } | null = null;
  /** Идёт перенос: он миссию не отменяет. */
  moving = false;
  version = 0;
  readonly rival: Rival;
  /** Ведёт к цели шага. */
  readonly guide: Guide;
  /** Когда вошли мы сами: задаёт сеть. */
  me = 0;
  /** Чья миссия. Своя, пока не присоединились к другу. */
  host = 0;
  private n = 0;
  private tries = 0;
  private friend: Friend | null = null;
  private readonly check: Check = { step: 0, pose: { x: 0, y: 0, z: 0, yaw: 0 }, time: 0, hits: 0, cargo: 1, heli: false };
  private readonly course = new Route();
  private readonly here = emptySpot(); private readonly there = emptySpot();
  private readonly pose: Pose = { x: 0, y: 0, z: 0, yaw: 0 };
  private low = 0; private armed = false; private wanted = false; private settled = 0; private was = ''; private lost = 0; private bump = 0; private nudge = 0; private beeped = 0;

  private readonly city: City; private readonly router: Router; private readonly car: Car; private readonly stunts: Stunts;
  private readonly wallet: Wallet; private readonly driver: Driver; private readonly police: Police; private readonly theft: Theft; private readonly friends: Friends;

  constructor(city: City, physics: PhysicsWorld, router: Router, traffic: Traffic, parked: Parked, car: Car, stunts: Stunts, wallet: Wallet, driver: Driver, police: Police, theft: Theft, friends: Friends) {
    this.city = city; this.router = router; this.car = car; this.stunts = stunts; this.wallet = wallet; this.driver = driver; this.police = police; this.theft = theft; this.friends = friends;
    this.rival = new Rival(city, physics, router, traffic, parked); this.guide = new Guide(router, car, city.start, 4);
    const list: MissionState[] = []; this.list = list;
    for (const plan of MISSIONS) {
      const start = this.onRoad(plan.at), marks = plan.steps.map((s) => (s.at ? (s.do === 'foot' ? this.beside(s.at) : this.onRoad(s.at)) : null));
      list.push({ i: list.length, plan, start, marks, stars: 0, best: 0 });
    }
  }
  /** Ближайшее место на настоящей улице. */
  private onRoad(at: readonly [number, number, number?]): Pose { const out = { x: 0, y: 0, z: 0, yaw: 0 }; this.city.nearestRoadPose(at[0], at[1], at[2] ?? 0, out); return out; }
  /** Тротуар справа от дороги. */
  private beside(at: readonly [number, number, number?]): Pose {
    const p = this.onRoad(at), { router, here } = this;
    router.snap(p.x, p.z, p.yaw, here);
    const off = (router.edges[here.edge]?.width ?? 6) / 2 + 2.4 - here.off;
    p.x -= Math.cos(p.yaw) * off; p.z += Math.sin(p.yaw) * off;
    return p;
  }

  get on(): boolean { return this.phase === 'run' || this.phase === 'fail'; }
  get running(): boolean { return this.phase === 'run' && !this.moving; }
  get plan(): StepPlan | null { return this.on ? this.active!.plan.steps[this.step]! : null; }
  get mark(): Pose | null { return this.running ? this.active!.marks[this.step]! : null; }
  /** Мы ведём миссию, а не помогаем другу. */
  get lead(): boolean { return this.host === this.me; }
  get stars(): number { let n = 0; for (const m of this.list) n += m.stars; return n; }
  get passed(): number { let n = 0; for (const m of this.list) if (m.stars) n++; return n; }
  /** Открыто сразу несколько миссий: можно выбирать и обойти трудную. */
  open(i: number): boolean { return i < this.passed + M.ahead || this.list[i]!.stars > 0; }
  /** Первая непройденная. */
  get next(): MissionState | null { return this.list.find((m) => !m.stars) ?? null; }
  /** На этих шагах штрафуют как обычно, на остальных патруль не мешает. */
  get lawful(): boolean { const d = this.plan?.do; return !this.on || d === 'steal' || d === 'escape'; }
  /** Машина ждёт отсчёта. */
  get held(): boolean { return this.running && this.count > 0; }
  hold(input: DriveInput): void { input.throttle = 0; input.brake = 0; input.handbrake = true; input.boost = false; }
  /** Доля машин на улицах: в погоне и гонке свободнее. */
  get crowd(): number { const d = this.plan?.do; return d === 'race' || d === 'catch' || d === 'keep' ? M.crowd : 1; }
  /** Можно пропустить шаг: он не даётся много раз подряд. */
  get skippable(): boolean { return this.phase === 'fail' && this.lead && this.fails >= M.skip; }
  /** Во сколько раз легче: срок длиннее, соперник медленнее. */
  private get ease(): number { return Math.min(M.ease * Math.max(0, this.fails - 1), M.most); }

  /** Миссия, в круге начала которой стоит игрок. */
  near(x: number, z: number): MissionState | null {
    if (this.phase !== 'idle') return null;
    for (const m of this.list) if (this.open(m.i) && Math.hypot(m.start.x - x, m.start.z - z) < M.near) return m;
    return null;
  }

  // ── Начало и конец ──
  /** Начать. Если игрок далеко, его сначала перенесут. */
  begin(i: number, here: { x: number; z: number }, seated: boolean): void {
    const m = this.list[i]!;
    this.quit('');
    this.active = m; this.host = this.me; this.friend = null; this.n++; this.tries = 0;
    this.reset(m.start);
    this.phase = 'run'; this.version++;
    if (!seated || Math.hypot(m.start.x - here.x, m.start.z - here.z) > M.near * 2 || m.plan.steps[0]!.do === 'race') this.go(m.start, false); else { this.mend(); this.enter(0); }
  }
  private reset(start: Pose): void { this.time = this.hits = this.fails = this.step = 0; this.cargo = 1; this.result = null; Object.assign(this.check, { step: 0, time: 0, hits: 0, cargo: 1, heli: false }); Object.assign(this.check.pose, start); }
  /** Миссию и повтор начинают на целой машине: иначе после аварии срок уже не выдержать. */
  private mend(): void { this.car.dents.fill(0); }
  private go(pose: Pose, heli: boolean): void { this.mend(); this.moving = true; this.rival.stop(); this.guide.stop(); this.travel = { pose: { ...pose }, heli }; }
  /** Игрок на месте. */
  arrive(): void { this.travel = null; this.moving = false; if (this.phase === 'run') this.enter(this.step); }
  /** Закончить. Пустая причина — молча. */
  quit(why: string): void {
    if (this.phase === 'idle') return;
    const on = this.on;
    this.phase = 'idle'; this.active = null; this.friend = null; this.moving = false; this.travel = null; this.lines.length = 0; this.count = 0;
    this.rival.stop(); this.guide.stop(); this.version++;
    if (on) this.broken = why;
  }
  /** Ещё раз с последней отметки или с начала. */
  again(fresh: boolean): void {
    if (!this.on || !this.lead) return;
    const { check, active } = this, fails = this.fails;
    if (fresh) { this.reset(active!.start); this.fails = fails; }
    this.step = check.step; this.time = check.time; this.hits = check.hits; this.cargo = check.cargo;
    this.tries++; this.phase = 'run'; this.version++;
    this.go(check.pose, check.heli);
  }
  skip(): void {
    if (!this.skippable) return;
    const { steps } = this.active!.plan;
    this.phase = 'run'; this.fails = 0; this.version++;
    // Шаги, связанные с этим, без него не имеют смысла: пропускаем и их.
    let k = this.step + 1; while (k < steps.length && steps[k]!.chain) k++;
    // Пропуск стоит звёзд за время и чистоту.
    this.time += this.active!.plan.swift; this.hits += 99;
    this.cargo = Math.max(this.cargo, 0.5);
    if (k >= steps.length) this.win(); else { this.tries++; this.enter(k); }
  }

  private fail(why: string): void {
    if (this.phase !== 'run') return;
    this.phase = 'fail'; this.why = why; this.fails++; this.chime = 'fail'; this.lines.length = 0; this.count = 0; this.version++;
    this.rival.stop(); this.guide.stop();
    if (this.police.chasing || this.police.fine) this.police.reset();
  }
  private win(): void {
    const m = this.active!, { plan } = m, was = m.stars, swift = this.time <= plan.swift, clean = this.hits <= plan.hits, together = !this.lead || this.party() > 0;
    const stars = 1 + (swift ? 1 : 0) + (clean ? 1 : 0), fresh = Math.max(0, stars - was);
    let money = was ? 0 : plan.pay;
    money += Math.round((plan.pay * M.star * (fresh - (was ? 0 : 1))) / 100) * 100;
    if (!money) money = Math.round((plan.pay * M.repeat) / 100) * 100;
    if (together) money = Math.round((money * M.together) / 100) * 100;
    m.stars = Math.max(was, stars); if (this.lead && (!m.best || this.time < m.best)) m.best = this.time;
    this.wallet.earn(money); this.driver.add(fresh * M.xp);
    this.phase = 'won'; this.chime = 'won'; this.lines.length = 0; this.lines.push(plan.end); this.rival.stop(); this.guide.stop();
    this.result = { mission: m, stars, was, time: this.time, hits: this.hits, money, swift, clean, together };
    this.version++;
  }
  /** Итог прочитан. */
  close(): void { if (this.phase === 'won') this.quit(''); }

  // ── Шаги ──
  private enter(k: number): void {
    const m = this.active!, s = m.plan.steps[k]!, mark = m.marks[k]!, { car, check, guide, course } = this, again = this.fails > 0 && k === check.step;
    this.step = k; this.meter = 0; this.low = this.lost = this.nudge = 0; this.armed = this.wanted = false; this.left = Infinity; this.was = ''; this.settled = this.police.settled; this.bump = 0;
    this.rival.stop(); guide.stop(); course.clear();
    if (!s.chain && k !== check.step) {
      this.fails = 0;
      check.step = k; check.time = this.time; check.hits = this.hits; check.cargo = this.cargo; check.heli = false;
      this.city.nearestRoadPose(car.pos.x, car.pos.z, car.yaw, check.pose);
    }
    if (!again && s.say) this.lines.push(...s.say);
    if (mark && s.do !== 'foot' && s.do !== 'fly' && s.do !== 'land' && s.do !== 'catch') guide.lead({ id: 'mission', title: s.title ?? '', x: mark.x, z: mark.z, yaw: s.at![2] });
    if (s.pace) this.left = (guide.route.total / s.pace + M.slack) * (1 + this.ease);
    if (s.time) this.left = s.time * (1 + this.ease);
    if (s.do === 'race' || s.do === 'catch') {
      if (this.lead) { this.rolling(s, mark!); if (s.do === 'race') { this.count = M.count; this.beeped = Math.ceil(M.count) + 1; } }
    } else if (s.do === 'escape' && this.lead && this.police.fine < CONFIG.police.call) this.police.charge(CONFIG.police.call, 'theft');
    this.version++;
  }
  /** Соперник: в гонке рядом с игроком, вор — впереди по улице. */
  private rolling(s: StepPlan, to: Pose): void {
    const { car, pose, rival, course, router, here, there } = this, sin = Math.sin(car.yaw), cos = Math.cos(car.yaw), x = car.pos.x, z = car.pos.z;
    if (s.do === 'race') { pose.x = x + sin * 1.5 + cos * M.beside; pose.z = z + cos * 1.5 - sin * M.beside; pose.yaw = car.yaw; } else {
      const real = (e: { a: number; b: number }): boolean => router.core[e.a] === 1 && router.core[e.b] === 1;
      if (router.snap(x, z, car.yaw, here, real) && router.snap(to.x, to.z, null, there, real) && router.find(here, there, course)) { course.at(Math.min(course.total, M.start), pose); course.at(Math.min(course.total, M.start + 4), this.p); pose.yaw = Math.atan2(this.p.x - pose.x, this.p.z - pose.z); } else { pose.x = x + sin * M.start; pose.z = z + cos * M.start; pose.yaw = car.yaw; }
    }
    pose.y = this.city.roadAt(pose.x, pose.z, pose.yaw);
    if (!rival.begin(CONFIG.cars[s.car!], s.paint!, pose, to)) this.quit('Здесь миссия не получится');
  }
  private readonly p = { x: 0, z: 0 };

  private done(): void {
    const { steps } = this.active!.plan;
    this.chime = 'step';
    if (this.step + 1 >= steps.length) this.win(); else this.enter(this.step + 1);
  }

  /** До шага физики: соперник за рулём. */
  before(x: number, z: number): void {
    const { rival, plan: s } = this;
    if (!rival.on || !s?.speed) return;
    const own = this.guide.goal ? this.guide.route.left : 0, near = rival.distance;
    let k = 1;
    if (this.count > 0 || this.phase !== 'run') k = 0;
    else if (s.do === 'race') k = 1 + Math.max(-1, Math.min(1, (rival.left - own) / M.band[0]!)) * M.band[1]!;
    else if (this.meter >= 1) k = 0;
    else k = near < M.flee[0]! ? M.flee[1]! : near > M.wait[0]! ? M.wait[1]! : 1;
    rival.step(x, z, s.speed * k * (1 - this.ease), s.do === 'race' ? M.grip[0]! : M.grip[1]!);
  }

  /** После шага физики. */
  after(stage: Stage): void {
    this.rival.after();
    this.follow();
    if (!this.running) return;
    const { car, rival, stunts, police, theft } = this, s = this.plan!, mark = this.active!.marks[this.step]!, { mode, player: p } = stage, driving = mode === 'car';
    if (this.count > 0) {
      const n = Math.ceil(this.count);
      if (n < this.beeped) { this.beeped = n; this.chime = 'beep'; }
      if ((this.count -= STEP) <= 0) { this.count = 0; this.chime = 'go'; }
      return;
    }
    this.time += STEP; this.bump -= STEP;
    this.guide.step(driving);
    // У самого места навигатор прощается. Если проехали мимо, ведёт снова.
    if (mark && !this.guide.goal && (s.do === 'go' || s.do === 'race' || s.do === 'keep') && (this.nudge += STEP) > 1) { this.nudge = 0; if (Math.hypot(mark.x - p.x, mark.z - p.z) > 60) this.guide.lead({ id: 'mission', title: s.title ?? '', x: mark.x, z: mark.z }); }
    if (driving && car.hit > M.touch && this.bump <= 0) {
      this.bump = 0.8; this.hits++;
      if (s.fragile && this.lead) { this.cargo = Math.max(0, this.cargo - (car.hit - M.touch) * s.fragile - M.chip); if (this.cargo <= 0) { this.fail(`${s.cargo!} не доехали целыми`); return; } }
    }
    if (this.left < Infinity && (this.left -= STEP) <= 0) { this.left = 0; if (this.lead) { this.fail('Время вышло'); return; } }
    if (s.hot && !theft.hot && this.lead) { this.fail('Угнанная машина осталась позади'); return; }
    const d = mark ? Math.hypot(mark.x - p.x, mark.z - p.z) : Infinity;
    switch (s.do) {
      case 'go': if (driving && d < (s.stop ? M.reach : M.past) && (!s.stop || car.speed < 1.5) && this.may(s)) this.done(); break;
      case 'foot': if (mode === 'foot' && d < M.touchOn) this.done(); break;
      case 'keep': {
        if (d < M.past) { this.done(); break; }
        if (!this.lead) break;
        if (!this.armed) { this.armed = car.speed > s.least! + 1; if (!this.armed && (this.low += STEP) > M.warm) this.fail('Мотор заглох, так и не разогнавшись'); else if (this.armed) this.low = 0; break; }
        this.low = car.speed < s.least! ? this.low + STEP : Math.max(0, this.low - STEP * 0.5);
        this.meter = 1 - Math.min(1, this.low / M.cough);
        if (this.low > M.cough * (1 + this.ease)) this.fail('Слишком медленно: мотор заглох');
        break;
      }
      case 'race':
        if (driving && d < M.past) this.done(); else if (rival.home && this.lead) this.fail(`${s.rival!} приехал первым`);
        break;
      case 'catch': {
        if (!rival.on) break;
        const close = rival.distance < M.close && rival.solid;
        this.meter = Math.max(0, this.meter + (close ? STEP / s.hold! : -STEP / s.hold! / 5));
        this.lost = rival.distance > M.lost ? this.lost + STEP : 0;
        if (this.meter >= 1) this.done(); else if (this.lead && this.lost > M.away) this.fail(`${s.rival!} уехал`); else if (this.lead && rival.home) this.fail(`${s.rival!} скрылся`);
        break;
      }
      case 'steal': if (theft.hot && driving && theft.starting <= 0) this.done(); break;
      case 'escape':
        if (!this.lead) break;
        if (police.chasing) this.wanted = true;
        if (police.phase === 'stop' || police.settled !== this.settled) this.fail('Патруль вас остановил'); else if (this.wanted && !police.chasing && police.fine === 0) this.done();
        break;
      case 'trick': this.meter = Math.min(1, this.meter + stunts[s.trick!] / s.goal!); if (this.meter >= 1) this.done(); break;
      case 'fly':
        if (mode === 'heli') this.meter = Math.min(1, stage.height / s.high!);
        if (mode === 'heli' && stage.heli?.crashed) { this.fail('Вертолёт разбит'); break; }
        if (mode === 'fall' && this.was === 'heli') { if (d > s.high! * 1.2) this.fail('Слишком далеко от круга'); else this.done(); }
        break;
      case 'land': if (mode === 'foot') { if (d < s.r!) this.done(); else this.fail(`Мимо круга: до него ${Math.round(d)} м`); } break;
    }
    if (mode === 'heli' && this.was !== 'heli' && s.do === 'fly') this.check.heli = true;
    this.was = mode;
  }

  // ── Вместе ──
  /** Дела, где груз или машина есть только у хозяина: друзья прикрывают. */
  private may(s: StepPlan): boolean { return this.lead || !(s.fragile || s.hot || s.stop); }
  /** Сколько друзей едет с нами. */
  party(): number { let n = 0; for (const f of this.friends.list) if (this.mate(f)) n++; return n; }
  private mate(f: Friend): MissionInfo | null { const m = f.on ? f.state.mission : null; return m && m.host === this.host && m.n === this.n ? m : null; }
  /** Друг, который проходит миссию и к которому можно присоединиться. */
  get call(): Friend | null { if (this.phase !== 'idle' && this.phase !== 'won') return null; for (const f of this.friends.list) { const m = f.on && !f.away ? f.state.mission : null; if (m && m.host === f.state.j && m.phase === GO && !this.declined.has(m.host + m.n)) return f; } return null; }
  private readonly declined = new Set<number>();
  refuse(f: Friend): void { const m = f.state.mission; if (m) this.declined.add(m.host + m.n); }
  /** Помогать другу: встаём позади него и делаем то же дело. */
  join(f: Friend): boolean {
    const info = f.state.mission;
    if (!f.on || !info || info.phase !== GO || info.host !== f.state.j) return false;
    this.quit('');
    this.active = this.list[info.plan]!; this.host = info.host; this.n = info.n; this.friend = f; this.tries = info.tries;
    this.reset(this.active.start); this.step = info.step; this.phase = 'run'; this.version++;
    this.toHost();
    return true;
  }
  private toHost(): void { const { at, car } = this.friend!, { pose } = this; this.city.nearestRoadPose(at.x - Math.sin(car.yaw) * M.behind, at.z - Math.cos(car.yaw) * M.behind, car.yaw, pose); this.go(pose, false); }
  /** Слушаем остальных: кто первым сделал шаг, тот сделал его за всех. */
  private follow(): void {
    if (!this.on || this.moving) return;
    if (!this.lead) {
      const f = this.friend!, m = f.on ? this.mate(f) : null;
      if (!m) { this.quit(f.on ? 'Друг закончил миссию' : 'Друг вышел из города'); return; }
      if (m.phase === WON) { this.win(); return; }
      if (m.phase === FAILED) { if (this.phase === 'run') this.fail('У друга сорвалось. Ждём, когда он начнёт снова'); return; }
      if (m.tries > this.tries) { this.tries = m.tries; this.phase = 'run'; this.step = m.step; this.fails = 0; this.version++; this.toHost(); return; }
      if (this.phase !== 'run') return;
      if (m.step > this.step) { this.chime = 'step'; this.enter(m.step); }
      if (m.left >= 0) this.left = m.left; else this.left = Infinity;
      const s = this.plan!, { rival } = this;
      if (m.rival && m.step === this.step && s.car) {
        const [left, v, x, z, yaw] = m.rival;
        if (!rival.on) { const { pose } = this; pose.x = x; pose.z = z; pose.yaw = yaw; pose.y = this.city.roadAt(x, z, yaw); rival.begin(CONFIG.cars[s.car], s.paint!, pose, this.active!.marks[this.step]!); this.heard = NaN; }
        if (this.heard !== f.heard) { this.heard = f.heard; rival.hear(left, v); }
      }
      return;
    }
    if (this.phase === 'run') for (const f of this.friends.list) { const m = this.mate(f); if (m && m.tries === this.tries && m.phase !== FAILED && (m.step > this.step || (m.phase === WON && m.step === this.step))) { if (m.phase === WON) { this.win(); return; } this.chime = 'step'; this.enter(m.step); } }
  }
  private heard = NaN;
  private readonly wire: MissionInfo = { host: 0, n: 0, plan: 0, tries: 0, step: 0, phase: GO, left: -1, rival: null };
  private readonly seen: [number, number, number, number, number] = [0, 0, 0, 0, 0];
  /** Что рассказываем о себе. */
  get shared(): MissionInfo | null {
    if (this.phase === 'idle') return null;
    const { wire: w, rival: r, seen } = this;
    w.host = this.host; w.n = this.n; w.plan = this.active!.i; w.tries = this.tries; w.step = this.step; w.phase = this.phase === 'run' ? GO : this.phase === 'fail' ? FAILED : WON;
    w.left = this.lead && this.left < 3600 ? this.left : -1; w.rival = null;
    if (this.lead && r.on) { seen[0] = r.left; seen[1] = r.speed; seen[2] = r.pos.x; seen[3] = r.pos.z; seen[4] = r.pos.yaw; w.rival = seen; }
    return w;
  }

  // ── Память ──
  save(): Record<string, [number, number]> { const o: Record<string, [number, number]> = {}; for (const m of this.list) if (m.stars) o[m.plan.id] = [m.stars, Math.round(m.best * 10) / 10]; return o; }
  recall(s: Record<string, [number, number]>): void { for (const m of this.list) { const q = s[m.plan.id]; m.stars = q ? Math.max(0, Math.min(3, Math.round(q[0]))) : 0; m.best = q?.[1] ?? 0; } this.version++; }
}
