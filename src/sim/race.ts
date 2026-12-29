import { CONFIG } from '../config';
import { wrapAngle } from '../world/math';
import type { Track } from '../world/track';
import type { Car, DriveInput } from './car';

const R = CONFIG.race, STEP = CONFIG.sim.step;
/** idle: гонки нет, count: отсчёт на старте, run: едем, done: итог на экране. */
export type RacePhase = 'idle' | 'count' | 'run' | 'done';
/** Лучший заезд: время, очки и путь машины, по четыре числа на запись: x, y, z в дециметрах и курс в сотых. */
export interface Best { time: number; drift: number; path: Int16Array | null; car: string }
export interface RaceResult { time: number; drift: number; medal: number; prize: number; record: boolean; before: number; /** Приз уже в кошельке. */ paid: boolean }

/** Заезд по серпантину Медеу: время, очки за занос и призрак лучшего круга. */
export class Race {
  phase: RacePhase = 'idle';
  /** Машина стоит у линии старта: можно начинать. */
  ready = false;
  count = 0;
  time = 0;
  drift = 0;
  /** Очки за занос, который идёт сейчас: пропадают при ударе. */
  chain = 0;
  best: Best | null = null;
  /** Лучшая медаль: 0 золото … 2 бронза, 3 ещё нет. */
  medal = 3;
  result: RaceResult | null = null;
  /** Сколько проехали от старта и какой длины круг, м. */
  done = 0;
  readonly length: number;
  /** Отстаём от призрака, с. Меньше нуля — опережаем. */
  gap = 0;
  /** Почему заезд прерван. Интерфейс читает и сбрасывает. */
  broken = '';
  /** Звук забирает и обнуляет: beep отсчёт, go старт, end финиш. */
  chime: '' | 'beep' | 'go' | 'end' = '';
  readonly ghost = { on: false, x: 0, y: 0, z: 0, yaw: 0 };
  readonly start = { x: 0, y: 0, z: 0, yaw: 0 };
  readonly track: Track;
  private readonly car: Car;
  private readonly tape = new Int16Array(R.longest * R.ghost * 4);
  private samples = 0;
  private s = 0;
  private calm = 0;
  /** Отметки времени призрака через каждые 25 м: по ним считается отрыв. */
  private readonly marks: Float32Array;
  private readonly own: Float32Array;

  constructor(track: Track, car: Car) {
    this.track = track; this.car = car;
    track.at(R.start, this.start);
    this.length = track.total - R.start - R.finish;
    this.marks = new Float32Array(Math.ceil(this.length / 25) + 2); this.own = new Float32Array(this.marks.length);
  }
  get on(): boolean { return this.phase === 'count' || this.phase === 'run'; }

  /** Поставить машину ровно на старт и начать отсчёт. */
  begin(): boolean {
    if (!this.ready || this.on) return false;
    const { start } = this;
    this.car.teleport({ x: start.x - Math.cos(start.yaw) * 2.1, y: start.y, z: start.z + Math.sin(start.yaw) * 2.1, yaw: start.yaw });
    Object.assign(this, { phase: 'count', count: R.count, time: 0, drift: 0, chain: 0, done: 0, gap: 0, samples: 0, s: R.start, result: null, chime: 'beep' });
    return true;
  }
  stop(why = ''): void { if (this.on) { this.phase = 'idle'; this.broken = why; } this.ghost.on = false; }
  /** Сошёл с дороги и вернулся клавишей R. */
  penalty(): void { if (this.phase === 'run') { this.time += R.reset; this.chain = 0; } }

  /** Во время отсчёта машина стоит. */
  hold(input: DriveInput): void { if (this.phase === 'count') { input.throttle = Math.min(input.throttle, 0); input.brake = 0; input.handbrake = true; } }

  step(driving: boolean, free: boolean): void {
    const { car, start } = this, { x, y, z } = car.pos;
    if (this.phase === 'done') { if ((this.calm -= STEP) <= 0) this.phase = 'idle'; }
    const dx = x - start.x, dz = z - start.z;
    this.ready = driving && free && !this.on && car.speed < 4 && dx * dx + dz * dz < 144 && Math.abs(wrapAngle(car.yaw - start.yaw)) < 1.2;
    if (!this.on) return;
    if (!driving) { this.stop('Заезд прерван: вы вышли из машины'); return; }
    if (this.phase === 'count') {
      const was = Math.ceil(this.count);
      this.count -= STEP;
      if (this.count <= 0) { this.phase = 'run'; this.chime = 'go'; this.ghost.on = this.best?.path != null; } else if (Math.ceil(this.count) < was) this.chime = 'beep';
      return;
    }
    // Запись места — на тех же шагах, по которым потом едет призрак.
    if (this.time * R.ghost >= this.samples && this.samples * 4 < this.tape.length) {
      const o = this.samples++ * 4, t = this.tape;
      t[o] = dx * 10; t[o + 1] = (y - start.y) * 10; t[o + 2] = dz * 10; t[o + 3] = wrapAngle(car.yaw) * 100;
    }
    this.time += STEP;
    this.replay();
    this.s = this.track.follow(x, z, this.s);
    const now = this.s - R.start;
    if (now > this.done) {
      for (let m = Math.floor(this.done / 25) + 1; m * 25 <= now; m++) { this.own[m] = this.time; if (this.ghost.on && this.marks[m]! > 0) this.gap = this.time - this.marks[m]!; }
      this.done = now;
    }
    this.score();
    if (this.track.off > R.lost) { this.stop('Заезд прерван: дорога осталась далеко'); return; }
    if (this.time > R.longest) { this.stop('Заезд прерван: слишком долго'); return; }
    if (this.done >= this.length) this.finish();
  }

  private score(): void {
    const { car } = this, angle = car.speed > 7 ? Math.abs(Math.atan2(car.vy, Math.abs(car.vx))) : 0;
    if (car.impact > 2.2) { this.chain = 0; this.calm = 0; return; }
    if (angle > R.drift && car.vx > 2 && this.track.off < 9) { this.chain += Math.min(angle, 1) * car.speed * R.rate * STEP * 0.1; this.calm = 0.7; } else if (this.chain > 0 && (this.calm -= STEP) <= 0) { this.drift += Math.round(this.chain); this.chain = 0; }
  }

  private replay(): void {
    const { ghost, best, start } = this, p = best?.path;
    if (!ghost.on || !p) return;
    const f = this.time * R.ghost, i = Math.floor(f), t = f - i, n = p.length / 4;
    if (i >= n - 1) { ghost.on = false; return; }
    const a = i * 4, b = a + 4;
    ghost.x = start.x + (p[a]! + (p[b]! - p[a]!) * t) / 10; ghost.y = start.y + (p[a + 1]! + (p[b + 1]! - p[a + 1]!) * t) / 10; ghost.z = start.z + (p[a + 2]! + (p[b + 2]! - p[a + 2]!) * t) / 10;
    ghost.yaw = p[a + 3]! / 100 + wrapAngle((p[b + 3]! - p[a + 3]!) / 100) * t;
  }

  private finish(): void {
    const { best, time } = this, drift = this.drift + Math.round(this.chain), record = !best || time < best.time, m = R.medals.findIndex((q) => time <= q), medal = m < 0 ? 3 : m;
    let prize = 0;
    // Медаль оплачивается один раз, дальше — только новые рекорды.
    for (let k = medal; k < this.medal; k++) prize += R.prize[k]!;
    if (!prize && record && medal < 3) prize = R.record;
    this.drift = drift; this.chain = 0;
    this.result = { time, drift, medal, prize, record, before: best?.time ?? 0, paid: false };
    this.medal = Math.min(this.medal, medal);
    if (record) {
      this.best = { time, drift: Math.max(drift, best?.drift ?? 0), path: this.tape.slice(0, this.samples * 4), car: this.car.spec.name };
      this.marks.set(this.own);
    } else if (best && drift > best.drift) best.drift = drift;
    this.phase = 'done'; this.calm = 9; this.chime = 'end'; this.ghost.on = false;
  }

  /** Лучший круг из сохранения: отметки времени восстанавливаются по записи. */
  recall(best: Best, medal: number): void {
    this.best = best; this.medal = medal;
    this.marks.fill(0);
    if (!best.path) return;
    let s: number = R.start, m = 1;
    for (let i = 0; i < best.path.length / 4; i++) { s = this.track.follow(this.start.x + best.path[i * 4]! / 10, this.start.z + best.path[i * 4 + 2]! / 10, s); while (m * 25 <= s - R.start && m < this.marks.length) this.marks[m++] = i / R.ghost; }
  }
}
