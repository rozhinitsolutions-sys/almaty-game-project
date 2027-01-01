/** Сумма с разрядами и знаком тенге. */
export const tenge = (v: number): string => `${String(Math.round(v)).replace(/\B(?=(\d{3})+$)/g, '\u00a0')}\u00a0₸`;

/** Кошелёк игрока: сюда платят за трюки, испытания, заезды и рейсы. */
export class Wallet {
  money = 0;
  /** Меняется, когда пора сохранить игру. */
  saved = 0;
  earn(sum: number): void { if (sum > 0) this.money += sum; this.saved++; }
}
