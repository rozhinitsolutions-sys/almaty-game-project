/** Карточка с делом и клавишами 1, 2, 3: заезд, штраф, облёт, автосалон. DOM меняется, только когда меняется текст. */
export interface Deal { kind: string; title: string; text: string; price: string; keys: readonly [string, string, string] }
export const emptyDeal = (): Deal => ({ kind: '', title: '', text: '', price: '', keys: ['', '', ''] });

const $ = <T extends HTMLElement = HTMLElement>(id: string): T => document.getElementById(id) as T;

export class Panels {
  private shown = '';
  private race = '';
  private fine = -1;
  private readonly deal = $('deal');
  private readonly keys: HTMLButtonElement[];
  constructor(act: (k: 0 | 1 | 2) => void) {
    this.keys = ['deal-1', 'deal-2', 'deal-3'].map((id) => $<HTMLButtonElement>(id));
    this.keys.forEach((b, i) => b.addEventListener('click', () => { act(i as 0 | 1 | 2); b.blur(); }));
  }
  show(d: Deal | null): void {
    const key = d ? [d.kind, d.title, d.text, d.price, ...d.keys].join('\n') : '';
    if (key === this.shown) return;
    this.shown = key;
    this.deal.hidden = !d;
    document.body.classList.toggle('dealing', d !== null);
    if (!d) return;
    this.deal.dataset.kind = d.kind;
    $('deal-title').textContent = d.title; $('deal-text').textContent = d.text; $('deal-price').textContent = d.price;
    $('deal-price').hidden = d.price === '';
    this.keys.forEach((b, i) => { b.hidden = d.keys[i] === ''; b.lastElementChild!.textContent = d.keys[i]!; });
  }

  /** Секундомер заезда. Пустой big убирает его. */
  clock(big: string, gap: string, behind: boolean, drift: string, share: number): void {
    const key = `${big}|${gap}|${drift}`;
    if (key !== this.race) {
      this.race = key;
      $('race').classList.toggle('on', big !== '');
      document.body.classList.toggle('racing', big !== '');
      $('race-time').textContent = big; $('race-gap').textContent = gap; $('race-gap').classList.toggle('hot', behind); $('race-drift').textContent = drift;
    }
    if (big) $('race-bar').style.transform = `scaleX(${share.toFixed(3)})`;
  }

  /** Накопленный штраф под кошельком. chased: патруль уже едет. */
  penalty(sum: number, chased: boolean): void {
    const v = Math.round(sum / 50) * 50, key = chased ? -v - 1 : v;
    if (key === this.fine) return;
    this.fine = key;
    const el = $('fine');
    el.hidden = v === 0 && !chased; el.classList.toggle('chased', chased);
    el.textContent = `Штраф ${String(v).replace(/\B(?=(\d{3})+$)/g, '\u00a0')}\u00a0₸${chased ? ', за вами патруль' : ''}`;
  }
}
