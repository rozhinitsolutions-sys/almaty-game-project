import { CONFIG } from '../config';
import type { Plane } from './plane';

const T = CONFIG.tour;
/** Облёт города: пройти над точками по порядку и сесть обратно на полосу. */
export class Tour {
  /** −1: не летим. Номер следующей точки; после последней — посадка. */
  next = -1;
  result: { pay: number } | null = null;
  /** Точку прошли. Интерфейс читает и сбрасывает. */
  passed = '';
  broken = false;
  private readonly home: { x: number; z: number };
  private hard = 0;
  private aloft = false;
  constructor(home: { x: number; z: number }) { this.home = home; }

  get on(): boolean { return this.next >= 0; }
  get landing(): boolean { return this.next >= T.points.length; }
  /** Куда лететь сейчас. */
  get x(): number { return this.landing ? this.home.x : T.points[Math.max(0, this.next)]![1]; }
  get z(): number { return this.landing ? this.home.z : T.points[Math.max(0, this.next)]![2]; }
  get title(): string { return this.landing ? 'Посадка на полосу' : T.points[Math.max(0, this.next)]![0]; }

  begin(): void { this.next = 0; this.result = null; this.hard = 0; this.aloft = false; this.broken = false; }
  stop(): void { if (this.on) { this.next = -1; this.broken = true; } }

  step(plane: Plane, flying: boolean): void {
    if (!this.on) return;
    if (!flying || plane.crashed) { this.stop(); return; }
    if (!plane.onGround) this.aloft = true;
    if (plane.touch > 0) this.hard = Math.max(this.hard, plane.touch);
    const d = Math.hypot(plane.pos.x - this.x, plane.pos.z - this.z);
    if (!this.landing) { const [name, , , r, top] = T.points[this.next]!; if (d < r && plane.height < top) { this.next++; this.passed = name; this.hard = 0; } return; }
    if (this.aloft && plane.onGround && plane.speed < 3 && d < 4000) { this.result = { pay: T.pay + (this.hard < 1.5 ? T.bonus : 0) }; this.next = -1; }
  }
}
