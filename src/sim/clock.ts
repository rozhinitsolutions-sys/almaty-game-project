import { CONFIG } from '../config';

const LAT = (43.26 * Math.PI) / 180;
const { clock: C } = CONFIG;

/** Время суток и настоящее положение солнца для широты Алматы. */
export class Clock {
  /** Часы, 0..24. */
  hours: number = C.start;
  /** Во сколько раз быстрее обычного: клавиша перемотки. */
  boost = 1;
  /** Всегда день, всегда ночь или время идёт. */
  mode: 'flow' | 'day' | 'night' = 'flow';
  /** Куда светит солнце: единичный вектор на него. X восток, Y вверх, Z юг. */
  readonly sun = { x: 0, y: 1, z: 0 };

  constructor() { this.place(); }

  update(dt: number): void {
    const { hours: h } = this;
    // Ночь идёт быстрее дня.
    const night = h < 5.5 || h > 20.5;
    let rate = (night ? C.nightRate : C.dayRate) * this.boost;
    if (this.mode === 'day' && this.boost === 1) rate = h > 8.5 && h < 16.5 ? 0 : 1.4;
    if (this.mode === 'night' && this.boost === 1) rate = h > 21.7 || h < 3 ? 0 : 1.4;
    this.hours = (h + rate * dt) % 24;
    this.place();
  }

  /** Поставить часы на нужное время сразу. */
  set(hours: number): void { this.hours = ((hours % 24) + 24) % 24; this.place(); }

  private place(): void {
    // Солнце в зените около 12:50 по местному времени, склонение как в начале сентября.
    const a = ((this.hours - 12.85) / 24) * Math.PI * 2, d = C.declination;
    this.sun.x = -Math.cos(d) * Math.sin(a);
    this.sun.y = Math.sin(LAT) * Math.sin(d) + Math.cos(LAT) * Math.cos(d) * Math.cos(a);
    this.sun.z = Math.cos(d) * Math.cos(a) * Math.sin(LAT) - Math.sin(d) * Math.cos(LAT);
  }

  /** 0 днём, 1 ночью. */
  get night(): number { return Math.min(1, Math.max(0, (0.09 - this.sun.y) / 0.19)); }
  get text(): string { const m = Math.floor(this.hours * 60); return `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`; }
}
