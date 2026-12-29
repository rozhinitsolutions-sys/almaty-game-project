import { CONFIG } from '../config';
import { BigWheel, CABINS, emptyRide, type RidePose, type Track } from '../world/coaster';
import { WHEEL } from '../world/parkPlan';

const C = CONFIG.park, STEP = CONFIG.sim.step, G = CONFIG.sim.gravity;
const keep = (a: RidePose, b: RidePose): void => { a.x = b.x; a.y = b.y; a.z = b.z; a.yaw = b.yaw; a.pitch = b.pitch; a.roll = b.roll; };
type P3 = { x: number; y: number; z: number };

/** Парк на Кок-Тобе: горки и колесо обозрения, на которых можно прокатиться. */
export class Fairground {
  readonly track: Track; readonly wheel: BigWheel;
  /** На чём сейчас герой. */
  on: '' | 'coaster' | 'wheel' = '';
  readonly pose = emptyRide(); readonly prev = emptyRide();
  /** Сани героя: сколько проехали, м, и скорость, м/с. Пустые стоят у станции на нуле. */
  s = 0; v = 0;
  /** Рекорды поездки для сообщения в конце. */
  time = 0; top = 0;
  /** Поворот колеса, рад, и прошлый: рисунок их сглаживает. */
  turn = 0; turnWas = 0;
  /** Колесо крутится быстрее: игроку надоело. */
  fast = false;
  /** Ждём, когда подойдёт кабинка. */
  waiting = false;
  /** Приехали. Интерфейс читает и стирает. */
  done: '' | 'coaster' | 'wheel' = '';
  private seat = 0; private gone = 0;
  constructor(track: Track, wheel: BigWheel) { this.track = track; this.wheel = wheel; }

  /** Поднимается ли сейчас по цепи. */
  get climbing(): boolean { const [a, b] = this.track.lift; return this.on === 'coaster' && this.s > a && this.s < b; }
  /** Рядом с какой посадкой стоит герой. */
  near(p: P3): '' | 'coaster' | 'wheel' {
    const t = this.track.p;
    if (Math.hypot(p.x - t[0]!, p.z - t[2]!) < C.reach && Math.abs(p.y - t[1]!) < 2) return 'coaster';
    return Math.hypot(p.x - WHEEL.x, p.z - WHEEL.z) < C.reach + 2 && Math.abs(p.y - this.wheel.floor) < 1.6 ? 'wheel' : '';
  }
  board(what: 'coaster' | 'wheel'): void {
    this.fast = false; this.time = this.top = 0; this.done = '';
    if (what === 'wheel') { this.waiting = true; return; }
    this.on = 'coaster'; this.s = 0; this.v = C.push; this.track.at(0, this.pose); keep(this.prev, this.pose);
  }
  cancel(): void { this.on = ''; this.waiting = this.fast = false; this.s = this.v = 0; }
  hurry(): void { this.fast = !this.fast; }

  /** push: +1 отпустить тормоз, −1 притормозить. true — поездка закончилась. */
  step(push: number): boolean {
    this.turnWas = this.turn;
    const gap = (Math.PI * 2) / CABINS, w = ((Math.PI * 2) / C.wheel) * (this.on === 'wheel' && this.fast ? 7 : 1) * STEP;
    this.turn += w;
    if (this.waiting) {
      const past = ((this.turn % gap) + gap) % gap;
      if (past >= w) return false;
      this.waiting = false; this.on = 'wheel'; this.gone = 0; this.seat = ((-Math.round((this.turn - past) / gap) % CABINS) + CABINS) % CABINS;
      this.wheel.cabin(this.seat, this.turn, this.pose); keep(this.prev, this.pose);
      return false;
    }
    if (!this.on) return false;
    keep(this.prev, this.pose); this.time += STEP;
    if (this.on === 'wheel') {
      this.gone += w; this.wheel.cabin(this.seat, this.turn, this.pose);
      if (this.fast && this.gone > Math.PI * 1.85) this.fast = false;
      return this.gone >= Math.PI * 2;
    }
    this.slide(push);
    return this.s >= this.track.length;
  }
  private slide(push: number): void {
    const { track, pose } = this, [a, b] = track.lift;
    const left = Math.max(0, track.length - this.s), stop = Math.sqrt(C.least * C.least + 5 * left);
    if (this.s > a && this.s < b) this.v += (Math.min(this.fast ? C.chain * 3 : C.chain, stop, track.limitAt(this.s + 6)) - this.v) * STEP * 1.8;
    else {
      const want = Math.min(stop, track.limitAt(this.s + this.v * 0.3), push > 0.1 ? C.brave : push < -0.1 ? C.calm : C.cruise), pull = -Math.sin(pose.pitch) * G - C.drag * this.v * this.v - C.roll;
      this.v += pull * STEP;
      // Тормоз на санях: мягче при своей воле, жёстче перед крутым поворотом.
      if (this.v > want) this.v = Math.max(want, this.v - 7 * STEP);
      // Перед станцией сани катят ролики, на пологом месте они не застревают.
      this.v = Math.max(this.v, C.least);
    }
    this.s += this.v * STEP; this.top = Math.max(this.top, this.v);
    track.at(this.s, pose);
  }
  /** Куда герой выходит. */
  exit(what: 'coaster' | 'wheel', o: { x: number; y: number; z: number; yaw: number }): void {
    if (what === 'wheel') { const s = Math.sin(WHEEL.yaw), c = Math.cos(WHEEL.yaw); o.x = WHEEL.x + s * 3.2; o.z = WHEEL.z + c * 3.2; o.y = this.wheel.floor; o.yaw = WHEEL.yaw; return; }
    const { p } = this.track; o.x = p[0]! + 2.6; o.z = p[2]! + 0.6; o.y = p[1]! - C.deck; o.yaw = Math.PI / 2;
  }
}
