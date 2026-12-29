import { CONFIG } from '../config';
import type { CabinPose, Cableway } from '../world/cableway';

const C = CONFIG.cable, STEP = CONFIG.sim.step;
/** Поездка на канатке: ожидание кабинки, дорога, выход на другой станции. */
export class CableRide {
  /** Насколько провернулся круг, м. Кабинки стоят на нём через равные промежутки. */
  at = 0;
  /** 0 снизу вверх, 1 сверху вниз, −1 никуда. */
  from = -1;
  waiting = false;
  /** Едем быстрее: игроку надоело смотреть. */
  fast = false;
  readonly pose: CabinPose = { x: 0, y: 0, z: 0, yaw: 0, tilt: 0, up: true };
  readonly prev = { x: 0, y: 0, z: 0 };
  readonly count: number;
  readonly way: Cableway;
  private index = 0;
  private gone = 0;
  constructor(way: Cableway) { this.way = way; this.count = Math.floor(way.loop / 74); }

  /** До ближней из двух станций, м. */
  far(p: { x: number; z: number }): number { const { low, high } = this.way.spec; return Math.min(Math.hypot(p.x - low.x, p.z - low.z), Math.hypot(p.x - high.x, p.z - high.z)); }
  /** Станция, на платформе которой стоит герой: 0 нижняя, 1 верхняя, −1 нигде. */
  station(p: { x: number; y: number; z: number }): number {
    const { decks, spec: { low, high } } = this.way;
    if (Math.hypot(p.x - low.x, p.z - low.z) < C.reach && Math.abs(p.y - decks[0]) < 2) return 0;
    return Math.hypot(p.x - high.x, p.z - high.z) < C.reach && Math.abs(p.y - decks[1]) < 2 ? 1 : -1;
  }
  /** Где на круге садятся и где выходят. */
  private board(k: number): number { const { length: l, loop } = this.way; return k ? l + (loop / 2 - l) + 1.5 : 1.5; }
  private exit(k: number): number { const { length: l, loop } = this.way; return k ? loop / 2 + l - 3 : l - 3; }

  call(k: number): void { this.from = k; this.waiting = true; this.fast = false; }
  cancel(): void { this.from = -1; this.waiting = this.fast = false; }

  /** true — приехали: пора выходить. */
  step(): boolean {
    const { way, count, pose, prev } = this, gap = way.loop / count, was = this.at, v = this.from < 0 ? C.speed : this.waiting ? C.speed * 2.4 : this.fast ? C.fast : C.speed;
    this.at = (this.at + v * STEP) % way.loop;
    if (this.from < 0) return false;
    if (this.waiting) {
      // Кабинка, которая на этом шаге проходит место посадки.
      const b = this.board(this.from), a0 = (((b - was) % gap) + gap) % gap;
      if (a0 > v * STEP) return false;
      this.waiting = false; this.index = Math.round((((b - was - a0 + way.loop * 2) % way.loop) / gap)) % count; this.gone = 0;
      this.locate(); prev.x = pose.x; prev.y = pose.y; prev.z = pose.z;
      return false;
    }
    prev.x = pose.x; prev.y = pose.y; prev.z = pose.z;
    this.gone += v * STEP; this.locate();
    const need = this.exit(this.from) - this.board(this.from);
    // Перед станцией снова обычный ход.
    if (this.fast && need - this.gone < 60) this.fast = false;
    return this.gone >= need;
  }
  private locate(): void { this.way.cabin(this.at + (this.index * this.way.loop) / this.count, this.pose); }
  get share(): number { return this.from < 0 || this.waiting ? 0 : Math.min(1, this.gone / (this.exit(this.from) - this.board(this.from))); }

  /** Место на платформе, куда выходят. */
  platform(k: number, out: { x: number; y: number; z: number; yaw: number }): void {
    const { way } = this, at = k ? way.spec.high : way.spec.low, s = k ? -1 : 1, fx = way.dx * s, fz = way.dz * s;
    // Лицом к ступеням: внизу они сбоку, наверху впереди.
    const u = k ? -5.2 : 5.6;
    out.x = at.x + fx * 5.5 + fz * u; out.z = at.z + fz * 5.5 - fx * u; out.y = way.decks[k]!; out.yaw = k ? Math.atan2(fx, fz) : Math.atan2(fz, -fx);
  }
}
