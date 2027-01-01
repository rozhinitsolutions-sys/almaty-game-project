import { CONFIG } from '../config';
import type { Wallet } from './wallet';

const D = CONFIG.driver;
/** Сколько опыта набрано к началу уровня n. */
export const xpAt = (n: number): number => (n - 1) * D.first + ((n - 1) * (n - 2) * D.grow) / 2;

export const levelOf = (xp: number): number => { let n = 1; while (n < D.top && xp >= xpAt(n + 1)) n++; return n; };

/** Уровень водителя: растёт от серий трюков, звёзд и медалей. За каждый новый платят, за второй дарят закись азота. */
export class Driver {
  xp = 0;
  level = 1;
  /** Что сказать игроку: интерфейс забирает по одному. */
  readonly news: string[] = [];
  /** Подарок второго уровня: закись на все машины. */
  gift: () => void = () => {};
  private readonly wallet: Wallet;
  constructor(wallet: Wallet) { this.wallet = wallet; }

  get title(): string { let t = ''; for (const [n, name] of D.titles) if (this.level >= n) t = name; return t; }
  /** Доля пути до следующего уровня. */
  get share(): number { const a = xpAt(this.level), b = xpAt(this.level + 1); return Math.min(1, (this.xp - a) / (b - a)); }

  add(xp: number): void {
    if (!(xp > 0)) return;
    const was = this.title;
    this.xp += Math.round(xp); this.wallet.saved++;
    while (this.level < D.top && this.xp >= xpAt(this.level + 1)) {
      this.level++;
      const sum = D.pay * this.level;
      this.wallet.earn(sum);
      if (this.level === D.nitro) this.gift();
      this.news.push(`Уровень ${this.level}${this.title !== was ? `: теперь вы «${this.title}»` : ''}. +${sum.toLocaleString('ru-RU')} ₸${this.level === D.nitro ? ', закись азота в подарок: Shift' : ''}`);
    }
  }
  recall(xp: number): void { this.xp = Math.max(0, Math.round(xp)); this.level = levelOf(this.xp); }
}
