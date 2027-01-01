import type { Driver } from '../sim/driver';
import { tenge, type Wallet } from '../sim/wallet';

const $ = (id: string): HTMLElement => document.getElementById(id)!;

/** Деньги, которые добегают до новой суммы, и уровень водителя с полоской до следующего. */
export class WalletHud {
  private readonly wallet: Wallet; private readonly driver: Driver;
  private readonly gain = $('gain');
  private shown: number; private known: number;
  private timer = 0; private sum = 0;
  private money = ''; private level = '';
  constructor(wallet: Wallet, driver: Driver) { this.wallet = wallet; this.driver = driver; this.shown = this.known = wallet.money; $('wallet').hidden = false; }
  /** После загрузки сохранения деньги показываются сразу, без счётчика. */
  settle(): void { this.shown = this.known = this.wallet.money; }
  /** true: денег прибавилось. */
  update(dt: number): boolean {
    const { wallet, driver, gain } = this, d = wallet.money - this.known;
    if (d) {
      this.known = wallet.money;
      this.sum = this.timer > 2 && this.sum * d > 0 ? this.sum + d : d;
      gain.textContent = `${this.sum > 0 ? '+' : '−'}${tenge(Math.abs(this.sum))}`; gain.classList.add('on'); this.timer = 3.2;
    }
    if (this.timer > 0 && (this.timer -= dt) <= 0) gain.classList.remove('on');
    if (this.shown !== wallet.money) { const k = wallet.money - this.shown; this.shown = Math.abs(k) < 5 ? wallet.money : this.shown + k * Math.min(1, dt * 5); }
    const text = tenge(Math.round(this.shown / 5) * 5);
    if (text !== this.money) $('money').textContent = this.money = text;
    const share = driver.share.toFixed(2), level = `${driver.level}|${share}`;
    if (level !== this.level) { this.level = level; $('rank').textContent = `${driver.level} уровень, ${driver.title}`; $('rank-bar').style.transform = `scaleX(${share})`; }
    return d > 0;
  }
}
