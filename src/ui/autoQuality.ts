/** Ниже HARD играть тяжело, ниже AWFUL почти нельзя: спускаемся сразу на две ступени. */
const HARD = 26, AWFUL = 14;

/**
 * Решает, когда «Авто» снижает качество. Кадры могут идти медленно не из-за картинки: экономия заряда
 * в Safari держит 30 кадров, а бывает занят процессор. Тогда снижать бесполезно, и качество возвращается.
 * Но если играть почти нельзя, спускаемся до самого низа: там меньше машин и теней, это помогает и процессору.
 */
export class AutoQuality {
  tier: number;
  /** Больше не вмешивается: снижение не помогает или ниже некуда. */
  done = false;
  private readonly last: number;
  private slow = 0;
  private sum = 0;
  /** Кадров в секунду до прошлого снижения и ступень, с которой пошли бесполезные снижения. */
  private before = 0;
  private useless = 0;
  private from: number;

  /** Ниже некуда, а кадров всё равно мало. */
  get beaten(): boolean { return this.done && this.tier === this.last; }

  constructor(first: number, last: number) { this.tier = this.from = first; this.last = last; }

  /** Вызывается раз в полсекунды. true: ступень изменилась. */
  sample(fps: number, floor: number): boolean {
    if (this.done) return false;
    if (fps >= floor) { this.slow = this.sum = this.before = this.useless = 0; this.from = this.tier; return false; }
    this.sum += fps;
    if (++this.slow < (this.sum < AWFUL * this.slow ? 3 : 4)) return false;
    const now = this.sum / this.slow, hard = now < HARD;
    this.slow = this.sum = 0;
    if (this.before > 0) {
      if (now > this.before * 1.05) { this.useless = 0; this.from = this.tier; }
      else if (!hard && ++this.useless >= 2) { this.done = true; const back = this.tier !== this.from; this.tier = this.from; return back; }
    }
    this.before = now;
    if (this.tier >= this.last) { this.done = true; return false; }
    this.tier = Math.min(this.last, this.tier + (now < AWFUL ? 2 : 1));
    return true;
  }
}

const KEY = 'almaty.tier.v1';
/** С какой ступени начать: на одну лучше прошлой, вдруг тогда мешало что-то другое. */
export function recallTier(first: number, last: number): number {
  try { const t = Number(localStorage.getItem(KEY)); return Number.isInteger(t) && t > first && t <= last ? t - 1 : first; } catch { return first; }
}
export function rememberTier(tier: number): void { try { localStorage.setItem(KEY, String(tier)); } catch { /* хранилище недоступно */ } }
