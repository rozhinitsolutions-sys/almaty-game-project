import { CONFIG } from '../config';
import type { Car } from './car';
import type { Rally } from './rally';
import type { Stunts } from './stunts';
import type { Trials } from './trials';
import type { Driver } from './driver';
import type { Wallet } from './wallet';

const Q = CONFIG.quests, STEP = CONFIG.sim.step;
export type QuestId = keyof typeof Q.kinds;
const IDS = Object.keys(Q.kinds) as QuestId[];
/** Что помнит игра между запусками. */
export interface QuestSave { day: number; count: number[]; paid: boolean[]; seen: number; spots: string[]; streak: number; last: number; set?: number }

/** Задания дня и открытие мест города. День приходит снаружи: симуляция не знает календаря. */
export class Quests {
  day = 0;
  today: QuestId[] = [];
  readonly count = [0, 0, 0];
  readonly paid = [false, false, false];
  readonly spots = new Set<string>();
  /** Сколько дней подряд выполнены все задания и какой день был последним. */
  streak = 0; last = 0;
  /** Что сказать игроку: интерфейс забирает по одному. */
  readonly news: string[] = [];
  /** Меняется, когда пора сохранить. */
  version = 0;
  /** Какие места посещены сегодня: биты по порядку списка. */
  private seen = 0;
  private prize: unknown = null;
  private stars = 0;
  private done = false;
  private tick = 0;
  private readonly car: Car; private readonly wallet: Wallet; private readonly rally: Rally; private readonly stunts: Stunts | null;
  private readonly trials: Trials | null; private readonly driver: Driver | null;

  constructor(car: Car, wallet: Wallet, rally: Rally, stunts: Stunts | null, trials: Trials | null = null, driver: Driver | null = null) { this.car = car; this.wallet = wallet; this.rally = rally; this.stunts = stunts; this.trials = trials; this.driver = driver; }

  /** Начать день. Тот же день ничего не меняет. */
  begin(day: number): void {
    if (day === this.day) return;
    this.day = day; this.seen = 0; this.count.fill(0); this.paid.fill(false); this.deal();
    if (day - this.last > 1) this.streak = 0;
    this.version++;
  }
  /** Три разных задания: в один день у всех одинаковые. */
  private deal(): void {
    const left = [...IDS];
    this.today = [];
    for (let i = 0, h = (this.day * 2654435761) >>> 0; i < 3; i++) { h = Math.imul(h ^ (h >>> 15), 2246822519) >>> 0; this.today.push(left.splice(((h ^ (h >>> 13)) >>> 0) % left.length, 1)[0]!); }
  }
  /** Прежние звёзды не считаются: вызывается после загрузки сохранения. */
  sync(): void { this.stars = this.trials?.stars ?? 0; }
  get finished(): boolean { return this.paid.every(Boolean); }

  private pay(sum: number): void { this.wallet.earn(sum); this.version++; }
  /** Добавить к заданию (или поднять до value, если best). */
  private add(id: QuestId, value: number, best = false): void {
    const i = this.today.indexOf(id);
    if (i < 0 || this.paid[i]) return;
    this.count[i] = best ? Math.max(this.count[i]!, value) : this.count[i]! + value;
    const k = Q.kinds[id];
    if (this.count[i]! < k.goal) return;
    this.count[i] = k.goal; this.paid[i] = true; this.pay(k.pay); this.driver?.add(CONFIG.driver.quest);
    this.news.push(`Задание выполнено: ${k.title}. +${k.pay.toLocaleString('ru-RU')} ₸`);
    if (!this.finished) return;
    this.streak = this.day - this.last === 1 ? this.streak + 1 : 1; this.last = this.day;
    const sum = Q.all * Math.min(this.streak, Q.streak);
    this.pay(sum);
    this.news.push(`Все задания дня${this.streak > 1 ? `, ${this.streak}-й день подряд` : ''}! +${sum.toLocaleString('ru-RU')} ₸`);
  }

  step(driving: boolean, moving: boolean, night: number, x: number, z: number): void {
    // Пока игра не назвала день, заданий и открытий нет.
    if (!this.day) return;
    const { car, stunts, rally, trials } = this;
    if (driving && car.grounded) {
      const m = car.speed * STEP;
      if (car.hit > Q.hit) this.scratch();
      this.add('road', m); this.add('clean', m); if (night > 0.5) this.add('night', m);
      this.add('speed', car.speed * 3.6, true);
    }
    // Награду за серию интерфейс читает раз в кадр, а шагов в кадре бывает несколько: считаем каждую один раз.
    const prize = stunts?.prize ?? null;
    if (prize && prize !== this.prize) { this.add('drift', prize.drift); this.add('slide', prize.drift, true); this.add('series', prize.total, true); }
    this.prize = prize;
    if (stunts?.passed) this.add('pass', stunts.passed);
    const stars = trials?.stars ?? 0;
    if (stars > this.stars) this.add('stars', stars - this.stars);
    this.stars = stars;
    const over = rally.phase === 'done' && rally.alone && rally.medal < 3;
    if (over && !this.done) this.add('medal', 1);
    this.done = over;
    if (moving && --this.tick <= 0) { this.tick = 20; this.look(x, z); }
  }
  /** Удар: чистая езда начинается сначала. */
  private scratch(): void { const i = this.today.indexOf('clean'); if (i >= 0 && !this.paid[i]) this.count[i] = 0; }
  private look(x: number, z: number): void {
    const S = Q.spots;
    for (let i = 0; i < S.length; i++) {
      const s = S[i]!;
      if (Math.abs(s.at[0] - x) > Q.near || Math.abs(s.at[1] - z) > Q.near) continue;
      if (!(this.seen & (1 << i))) { this.seen |= 1 << i; this.add('visit', 1); }
      if (this.spots.has(s.id)) continue;
      this.spots.add(s.id); this.pay(Q.found);
      this.news.push(`Новое место: ${s.title}, ${this.spots.size} из ${S.length}. +${Q.found.toLocaleString('ru-RU')} ₸`);
      if (this.spots.size === S.length) { this.pay(Q.every); this.news.push(`Открыт весь город! +${Q.every.toLocaleString('ru-RU')} ₸`); }
    }
  }

  save(): QuestSave { return { day: this.day, count: this.count.map(Math.round), paid: [...this.paid], seen: this.seen, spots: [...this.spots], streak: this.streak, last: this.last, set: IDS.length }; }
  recall(s: QuestSave): void {
    this.day = s.day; this.seen = s.seen; this.streak = s.streak; this.last = s.last; this.spots.clear();
    for (const id of s.spots) if (Q.spots.some((q) => q.id === id)) this.spots.add(id);
    // Список заданий изменился с прошлой версией: сегодняшние начинаются заново.
    const same = s.set === IDS.length;
    for (let i = 0; i < 3; i++) { this.count[i] = same ? s.count[i]! : 0; this.paid[i] = same && s.paid[i]!; }
    this.deal(); this.sync();
  }
  reset(): void { const { day } = this; this.day = this.last = this.streak = 0; this.spots.clear(); this.news.length = 0; this.sync(); this.begin(day); }
}
