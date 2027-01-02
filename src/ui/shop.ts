import { CONFIG, type CarId } from '../config';
import { CAR_IDS, type Career, type Deal } from '../sim/career';
import { PARTS, type Part } from '../sim/tuning';
import { tenge } from '../sim/wallet';
import type { Wallet } from '../sim/wallet';
import { ABOUT } from './garage';
import { CAR_SHAPES } from '../world/carShapes';

const S = CONFIG.shop, $ = <T extends HTMLElement = HTMLElement>(id: string): T => document.getElementById(id) as T;
const PART: Record<Part, [string, string]> = { engine: ['Мотор', 'Резвее разгон'], tires: ['Шины', 'Крепче держат в повороте'], brakes: ['Тормоза', 'Короче тормозной путь'], nitro: ['Закись азота', 'Рывок по Shift, баллон наполняется сам'] };
const css = (hex: number) => `#${hex.toString(16).padStart(6, '0')}`;

/** Силуэт машины сбоку, из тех же контуров, что и модель. */
function profile(id: CarId, paint: number): string {
  const c = CAR_SHAPES.find((q) => q.id === CONFIG.cars[id].look.shape)!, k = 58, X = (z: number) => (150 + z * k).toFixed(1), Y = (y: number) => (112 - y * k).toFixed(1), line = (p: readonly (readonly [number, number])[]) => p.map(([z, y], i) => `${i ? 'L' : 'M'}${X(z)} ${Y(y)}`).join('');
  const wheels = c.axles.map((z) => `<circle cx="${X(z)}" cy="${Y(c.wheel)}" r="${c.wheel * k}" fill="#0d1014"/><circle cx="${X(z)}" cy="${Y(c.wheel)}" r="${c.wheel * k * 0.62}" fill="#aab3b8"/>`).join('');
  return `<svg viewBox="6 6 288 110" aria-hidden="true"><path d="${line(c.side)}Z" fill="${css(paint)}" stroke="#ffffff40" stroke-width="1.5" stroke-linejoin="round"/>${c.windows.map((w) => `<path d="${line(w)}Z" fill="#9fb9c8"/>`).join('')}${wheels}</svg>`;
}

/** Окно автосалона: машины, краски и лётная лицензия. */
export class ShopUi {
  /** Итог покупки на слух: получилось или не хватает денег. */
  heard: (cue: 'buy' | 'pick' | 'no') => void = () => {};
  readonly dialog = $<HTMLDialogElement>('shop');
  private readonly career: Career;
  private readonly purse: Wallet;
  private readonly bought: (what: string) => void;

  constructor(career: Career, purse: Wallet, bought: (what: string) => void, closed: () => void) {
    this.career = career; this.purse = purse; this.bought = bought;
    $('shop-close').addEventListener('click', () => this.dialog.close());
    this.dialog.addEventListener('close', closed);
    $('shop-licence').addEventListener('click', () => this.done(career.learn(), S.licence, 'Лицензия ваша. Облёты ждут у самолёта на полосе'));
    $('shop-fix').addEventListener('click', () => { const price = career.bill(CONFIG.damage.shop); this.done(career.repair(CONFIG.damage.shop), price, 'Машина как новая'); });
    $('shop-paint-price').textContent = `по ${tenge(S.paint)}`;
  }
  open(): void { this.note(''); this.draw(); this.dialog.showModal(); }

  private note(text: string): void { $('shop-note').textContent = text; }
  private done(r: Deal, price: number, text: string): void {
    this.note(r === 'ok' ? text : r === 'poor' ? `Не хватает ${tenge(price - this.purse.money)}` : '');
    this.heard(r !== 'ok' ? 'no' : price > 0 ? 'buy' : 'pick');
    if (r === 'ok') this.bought(text);
    this.draw();
  }

  private draw(): void {
    const { career, purse } = this, focus = document.activeElement?.id;
    $('shop-money').textContent = tenge(purse.money);
    $('shop-cars').replaceChildren(...CAR_IDS.map((id) => {
      const el = document.createElement('article'), now = career.current === id, { name } = CONFIG.cars[id];
      el.className = 'mine';
      el.innerHTML = `${profile(id, S.paints[career.paint[id]]![1])}<h2></h2><p></p><button type="button" id="shop-${id}"></button>`;
      el.querySelector('h2')!.textContent = name; el.querySelector('p')!.textContent = ABOUT[id][1];
      const b = el.querySelector('button')!;
      b.textContent = now ? 'Вы на ней' : 'Пересесть'; b.disabled = now;
      b.addEventListener('click', () => this.done(career.take(id), 0, `Теперь вы на «${name}»`));
      return el;
    }));
    $('shop-paints').replaceChildren(...S.paints.map(([name, hex], i) => {
      const b = document.createElement('button');
      b.type = 'button'; b.id = `shop-paint-${i}`; b.style.background = css(hex); b.title = name; b.setAttribute('aria-label', name); b.setAttribute('aria-pressed', String(career.paint[career.current] === i));
      if (i === S.gold && !career.golden()) { b.disabled = true; b.title = `${name}: за все золотые яблоки`; b.setAttribute('aria-label', b.title); b.style.opacity = '0.3'; }
      b.addEventListener('click', () => this.done(career.respray(i), S.paint, `Покрасили: ${name.toLowerCase()}`));
      return b;
    }));
    const fix = $<HTMLButtonElement>('shop-fix'), whole = career.wear <= 0; fix.disabled = whole; fix.textContent = whole ? 'Машина цела' : `Починить за ${tenge(career.bill(CONFIG.damage.shop))}`;
    $('shop-parts').replaceChildren(...PARTS.map((p) => {
      const el = document.createElement('div'), price = career.next(p), level = career.tune[career.current][p], [name, about] = PART[p];
      el.innerHTML = `<p><b></b><span></span></p><i aria-label="Уровень ${level} из 3">${'●'.repeat(level)}${'○'.repeat(3 - level)}</i><button type="button" id="shop-part-${p}"></button>`;
      el.querySelector('b')!.textContent = name; el.querySelector('span')!.textContent = about;
      const b = el.querySelector('button')!;
      b.textContent = price === null ? 'Лучше некуда' : tenge(price); b.disabled = price === null;
      b.addEventListener('click', () => this.done(career.upgrade(p), price ?? 0, `${name}: уровень ${level + 1}`));
      return el;
    }));
    const l = $<HTMLButtonElement>('shop-licence');
    l.textContent = career.licence ? 'Лицензия есть' : `Купить за ${tenge(S.licence)}`; l.disabled = career.licence;
    if (focus) document.getElementById(focus)?.focus();
  }
}
