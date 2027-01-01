import { CONFIG } from '../config';
import type { Stunts, Trick } from '../sim/stunts';
import { tenge } from '../sim/wallet';

const $ = (id: string): HTMLElement => document.getElementById(id)!;
const NAMES: Record<Trick, string> = { drift: 'Занос', pass: 'Впритирку', oncoming: 'По встречной', jump: 'Прыжок', speed: 'Скорость' };
const num = (v: number): string => Math.round(v).toLocaleString('ru-RU');
export type Cheer = (what: 'trick' | 'burn' | 'coins', k?: number) => void;

/** Серия трюков крупно над дорогой: множитель, очки, что сделано и сколько времени осталось до конца серии. */
export class ComboHud {
  private readonly stunts: Stunts; private readonly cheer: Cheer;
  private readonly root = $('combo'); private readonly mult = $('combo-mult'); private readonly score = $('combo-score'); private readonly what = $('combo-what'); private readonly bar = $('combo-bar');
  private state = ''; private wasMult = 1; private wasN = -1; private hold = 0;
  private text = ['', '', ''];
  constructor(stunts: Stunts, cheer: Cheer) { this.stunts = stunts; this.cheer = cheer; this.wasN = stunts.n; }
  private look(state: string): void { if (state !== this.state) { this.state = state; this.root.className = state; } }
  private put(i: 0 | 1 | 2, e: HTMLElement, t: string): void { if (this.text[i] !== t) { this.text[i] = t; e.textContent = t; } }
  /** Короткий толчок: новый трюк или множитель. */
  private pop(e: HTMLElement): void { e.classList.remove('pop'); void e.offsetWidth; e.classList.add('pop'); }

  update(dt: number, driving: boolean): void {
    const { stunts: s } = this;
    if (s.prize) {
      const p = s.prize; s.prize = null;
      this.put(0, this.mult, ''); this.put(1, this.score, `+${tenge(p.money)}`); this.put(2, this.what, `Серия ${num(p.points)} × ${p.mult}`);
      this.look('on paid'); this.hold = 1.9; this.cheer('coins');
    } else if (s.burnt) {
      const lost = s.burnt; s.burnt = 0;
      if (lost >= CONFIG.stunts.least * 2) { this.put(0, this.mult, ''); this.put(1, this.score, `−${num(lost)}`); this.put(2, this.what, 'Удар: серия сгорела'); this.look('on burnt'); this.hold = 1.5; this.cheer('burn'); }
    }
    const live = driving && s.on && s.total >= CONFIG.stunts.least;
    if (live) {
      this.hold = 0; this.look('on');
      this.put(0, this.mult, `×${s.mult}`); this.put(1, this.score, num(s.total)); this.put(2, this.what, `${NAMES[s.last]} +${num(s.lastPoints)}`);
      this.bar.style.transform = `scaleX(${s.left.toFixed(2)})`;
      if (s.n !== this.wasN) this.pop(this.what);
      if (s.mult > this.wasMult) { this.pop(this.mult); this.cheer('trick', s.mult); } else if (s.n !== this.wasN && s.last === 'pass') this.cheer('trick', s.mult);
      this.wasN = s.n; this.wasMult = s.mult;
      return;
    }
    if (!s.on) this.wasMult = 1;
    if (this.hold > 0) { this.hold -= dt; return; }
    this.look('');
  }
}
