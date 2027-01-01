import { CONFIG, type CarId } from '../config';
import { ABOUT, CARS, choice, dresser, HEROES, RIDES, WINGS, type Ride } from './garage';
import type { Settings } from './settings';
import { rivalOf } from './share';
import { progress } from '../world/progress';
import type { Save } from './save';
import { tenge } from '../sim/wallet';
import { levelOf } from '../sim/driver';

const $ = <T extends HTMLElement = HTMLElement>(id: string): T => document.getElementById(id) as T;
export type Trouble = 'network' | 'graphics' | 'lost' | 'other';
const TROUBLE: Record<Trouble, string> = {
  network: 'Не загрузились файлы игры. Проверьте интернет и попробуйте ещё раз.',
  graphics: 'Браузер не дал запустить 3D-графику. Обновите его и проверьте, что включено аппаратное ускорение. Подойдут Chrome, Edge, Safari 17 и Firefox.',
  lost: 'Видеокарта перестала отвечать. Ваш заработок сохранён, осталось запустить игру заново.',
  other: 'Игра не запустилась. Попробуйте ещё раз, а если не поможет, обновите браузер.',
};

/** Экран старта: ход загрузки, потом меню поверх живого города. */
export class StartScreen {
  private readonly root = $('start');
  private readonly bar = $('start-bar');
  private readonly state = $('start-state');
  private readonly menu = $('start-menu');
  private shown = -1;

  constructor() {
    progress.onChange = () => this.show();
    $('start-again').addEventListener('click', () => location.reload());
    if (matchMedia('(pointer: coarse)').matches && !matchMedia('(any-pointer: fine)').matches) $('start-touch').hidden = false;
    this.show();
  }

  private show(): void {
    const share = Math.floor(progress.share * 100);
    if (share !== this.shown) { this.shown = share; this.bar.setAttribute('aria-valuenow', String(share)); (this.bar.firstElementChild as HTMLElement).style.transform = `scaleX(${share / 100})`; }
    const text = progress.loaded < progress.total - 0.01 ? `Загружаем город: ${progress.loaded.toFixed(0)} из ${progress.total.toFixed(0)} МБ` : progress.text;
    if (text !== this.state.textContent) this.state.textContent = text;
  }

  ready(save: Save | null, look: { name: string; hero: Settings['hero']; wear: Settings['wear']; car: CarId }, on: { name: (text: string) => void; hero: (id: Settings['hero']) => void; wear: () => void; car: (id: CarId) => void; play: (place: string, ride: Ride) => void; fresh: (place: string, ride: Ride) => void; settings: () => void; help: () => void }): void {
    const play = $<HTMLButtonElement>('start-play'), fresh = $<HTMLButtonElement>('start-fresh'), note = $('start-saved');
    this.root.classList.add('ready');
    this.menu.hidden = false;
    const had = save !== null && (save.xp > 0 || save.money > 0 || save.licence);
    play.textContent = had ? 'Продолжить' : 'Играть';
    fresh.hidden = !had;
    const calm = had ? `Уровень ${levelOf(save.xp)}, ${tenge(save.money)}` : 'Другое место можно выбрать выше: начнёте за рулём';
    note.textContent = calm;
    // Откуда начать: у кого есть сохранение, тот по умолчанию продолжает на прежнем месте.
    const where = $<HTMLSelectElement>('start-place');
    let ride: Ride = 'car', now = look.car;
    const about = $('start-about');
    const mount = (r: Ride) => {
      ride = r; $('start-cars').hidden = r !== 'car';
      where.replaceChildren();
      if (r === 'car') {
        if (had) where.add(new Option('Где остановились', ''));
        for (const p of CONFIG.start.places) where.add(new Option(p.title, p.id));
      } else for (const [id, title] of WINGS[r].from) where.add(new Option(title, id));
      if (!had) note.textContent = r === 'car' ? calm : '';
      about.textContent = r === 'car' ? ABOUT[now][1] : WINGS[r].about;
    };
    choice($('start-ride'), RIDES, ride, mount);
    mount(ride);
    // Герой и машина: камера подходит к ним, как только игрок начал выбирать.
    const dress = dresser($('start-wear'), look.wear, on.wear);
    dress(look.hero);
    choice($('start-hero'), HEROES, look.hero, (id) => { dress(id); on.hero(id); });
    const car = (id: CarId) => { now = id; about.textContent = ABOUT[id][1]; };
    choice($('start-car'), CARS, look.car, (id) => { car(id); on.car(id); });
    car(look.car);
    const rival = rivalOf(location.search);
    if (rival) { where.value = 'medeu'; const e = $('start-rival'); e.hidden = false; e.textContent = `Вас вызвали на заезд: обгоните ${Math.floor(rival / 60)}:${(rival % 60).toFixed(1).padStart(4, '0').replace('.', ',')} на серпантине Медеу. Старт рядом с катком.`; }
    play.addEventListener('click', () => on.play(where.value, ride));
    // Стирание подтверждается вторым нажатием.
    let sure = false;
    fresh.addEventListener('click', () => {
      if (sure) { on.fresh(where.value, ride); return; }
      sure = true; fresh.textContent = 'Да, начать с нуля'; note.textContent = 'Заработок, машины и рекорды сотрутся';
    });
    fresh.addEventListener('blur', () => { sure = false; fresh.textContent = 'Начать с нуля'; note.textContent = calm; });
    $('start-settings').addEventListener('click', () => on.settings());
    $('start-help').addEventListener('click', () => on.help());
    const name = $<HTMLInputElement>('start-name');
    name.value = look.name; name.addEventListener('input', () => on.name(name.value));
    name.addEventListener('keydown', (e) => { if (e.key === 'Enter') play.click(); });
    play.focus({ preventScroll: true });
  }

  /** Браузер рисует без видеокарты: игра пойдёт рывками, и чинится это в его настройках. */
  slow(): void { $('start-slow').hidden = false; }

  /** Выбранное место догружается. */
  wait(title: string): void { $('start-saved').textContent = `${title}: готовим место`; for (const b of this.menu.querySelectorAll<HTMLButtonElement | HTMLSelectElement | HTMLInputElement>('button, select, input')) b.disabled = true; }

  hide(): void { this.root.classList.add('gone'); this.root.inert = true; (document.activeElement as HTMLElement | null)?.blur(); }

  /** Всё остановилось: объясняем причину и предлагаем запустить заново. */
  fail(why: Trouble): void {
    // Остальные файлы ещё могут докачиваться: их ход больше не показываем.
    progress.onChange = () => {};
    this.root.classList.remove('gone', 'ready'); this.root.inert = false;
    this.root.classList.add('failed');
    this.menu.hidden = true; this.bar.hidden = true;
    this.state.textContent = TROUBLE[why];
    $('start-again').hidden = false; $('start-again').focus();
  }
}
