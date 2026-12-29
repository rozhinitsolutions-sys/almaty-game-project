import type { CarId } from '../config';

/** Как машина называется в списке выбора и чем она хороша. */
export const ABOUT: Record<CarId, readonly [string, string]> = {
  cab: ['Седан', 'Рабочая машина таксиста: просторная, мягкая, передний привод. Едет спокойно и прощает ошибки.'],
  oldSedan: ['Классика', 'Старый, но свой. До сотни за 7 секунд, охотно идёт в занос.'],
  offroad: ['Внедорожник', 'Не боится арыков и бездорожья. С ним появляются заказы на доставку: дальше и дороже.'],
  sport: ['Спорткар', 'До сотни за 3,5 секунды и цепкие шины. Для Медеу то, что нужно.'],
};
/** Порядок в списках: сначала рабочая машина. */
export const CARS = (['cab', 'oldSedan', 'offroad', 'sport'] as const).map((id) => [id, ABOUT[id][0]] as const);
/** На чём начать игру. */
export type Ride = 'car' | 'plane' | 'heli';
export const RIDES = [['car', 'Машина'], ['plane', 'Самолёт'], ['heli', 'Вертолёт']] as const;
/** Чем хорош и как взлететь; откуда можно начать, кроме машины. */
export const WINGS: Record<Exclude<Ride, 'car'>, { about: string; from: readonly (readonly [string, string])[] }> = {
  plane: { about: 'Лёгкий самолёт: город и горы сверху, можно прыгнуть с парашютом.', from: [['sky', 'Сразу в небе'], ['field', 'Взлётная полоса']] },
  heli: { about: 'Взлетает с места, зависает и садится даже на крыши.', from: [['field', 'Площадка у Арбата']] },
};
export const HEROES = [['man', 'Парень'], ['woman', 'Девушка']] as const;

/** Ряд кнопок, из которых нажата одна. Возвращает функцию, которая отмечает выбранную. */
export function choice<K extends string>(root: HTMLElement, list: readonly (readonly [K, string])[], now: K, pick: (k: K) => void): (k: K) => void {
  const mark = (k: K) => { for (const b of root.children) b.setAttribute('aria-pressed', String((b as HTMLElement).dataset.id === k)); };
  root.replaceChildren(...list.map(([id, title]) => {
    const b = document.createElement('button');
    b.type = 'button'; b.textContent = title; b.dataset.id = id;
    b.addEventListener('click', () => { mark(id); pick(id); });
    return b;
  }));
  mark(now);
  return mark;
}
