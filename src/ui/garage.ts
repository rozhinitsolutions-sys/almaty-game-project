import type { CarId } from '../config';
import { STEP, wardrobe, type HeroId } from '../world/wardrobe';

/** Как машина называется в списке выбора и чем она хороша. */
export const ABOUT: Record<CarId, readonly [string, string]> = {
  cab: ['Седан', 'Рабочая лошадка: просторная, мягкая, передний привод. Едет спокойно и прощает ошибки.'],
  oldSedan: ['Классика', 'Старый, но свой. До сотни за 7 секунд, охотно идёт в занос.'],
  offroad: ['Внедорожник', 'Не боится арыков и бездорожья. С ним можно съезжать с дороги: дальше и дороже.'],
  falcon: ['Деловой седан', 'Шесть цилиндров и восемь передач. Тихий, ровный, быстрый на трассе.'],
  volt: ['Электролифтбек', 'Тянет сразу и без звука мотора. Отпустили газ — сам притормаживает.'],
  breeze: ['Электрокроссовер', 'Высокая посадка и мягкий ход. Городской, тихий, не боится бордюров.'],
  sport: ['Спорткар', 'До сотни за 3,5 секунды и цепкие шины. Для Медеу то, что нужно.'],
};
/** Порядок в списках: сначала рабочая машина. */
export const CARS = (['cab', 'falcon', 'volt', 'breeze', 'oldSedan', 'offroad', 'sport'] as const).map((id) => [id, ABOUT[id][0]] as const);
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

/** Комплекты кнопками и цвета кружками. Возвращает функцию, которая перерисовывает выбор для другого героя. */
export function dresser(root: HTMLElement, wear: Record<HeroId, number>, pick: () => void): (hero: HeroId) => void {
  const sets = document.createElement('div'), dots = document.createElement('div');
  sets.className = 'pick'; dots.className = 'dots';
  root.replaceChildren(sets, dots);
  const show = (hero: HeroId) => {
    const list = wardrobe(hero), now = Math.floor(wear[hero] / STEP);
    choice(sets, list.map((w, i) => [String(i), w.title] as const), String(now), (i) => { wear[hero] = Number(i) * STEP; show(hero); (sets.children[Number(i)] as HTMLElement).focus(); pick(); });
    dots.replaceChildren(...list[now]!.colours.map(([name, top], k) => {
      const b = document.createElement('button');
      b.type = 'button'; b.title = name; b.setAttribute('aria-label', name); b.setAttribute('aria-pressed', String(wear[hero] % STEP === k));
      b.style.setProperty('--dye', `#${top.toString(16).padStart(6, '0')}`);
      b.addEventListener('click', () => { wear[hero] = now * STEP + k; for (const o of dots.children) o.setAttribute('aria-pressed', String(o === b)); pick(); });
      return b;
    }));
  };
  return show;
}
