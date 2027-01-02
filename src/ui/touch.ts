import type { Mode } from '../sim/simulation';
import type { Action, Input } from './input';

/** Кнопка на экране: что держит или какое действие вызывает. */
interface Key { id: string; text: string; title: string; hold?: keyof Held; act?: Action; big?: boolean }
export interface Held { x: number; y: number; gas: boolean; brake: boolean; stop: boolean; boost: boolean; horn: boolean; left: boolean; right: boolean }
const DRIVE: Key[] = [{ id: 'gas', text: 'Газ', title: 'Газ', hold: 'gas', big: true }, { id: 'brake', text: 'Тормоз', title: 'Тормоз и задний ход', hold: 'brake', big: true }, { id: 'hand', text: 'Ручник', title: 'Ручной тормоз', hold: 'stop' }, { id: 'boost', text: 'Азот', title: 'Закись азота', hold: 'boost' }, { id: 'horn', text: 'Гудок', title: 'Гудок', hold: 'horn' }, { id: 'out', text: 'Выйти', title: 'Выйти из машины', act: 'door' }];
const AIR: Key[] = [{ id: 'up', text: 'Выше', title: 'Прибавить газ, вверх', hold: 'gas', big: true }, { id: 'down', text: 'Ниже', title: 'Убавить газ, вниз', hold: 'brake', big: true }, { id: 'left', text: '⟲', title: 'Повернуть налево', hold: 'left' }, { id: 'right', text: '⟳', title: 'Повернуть направо', hold: 'right' }, { id: 'stop', text: 'Стоп', title: 'Остановиться', hold: 'stop' }];
const SETS: Record<Mode, Key[]> = {
  car: DRIVE, heli: AIR, plane: [...AIR, { id: 'gear', text: 'Шасси', title: 'Шасси', act: 'gear' }, { id: 'flaps', text: 'Закрылки', title: 'Закрылки', act: 'flaps' }],
  foot: [{ id: 'jump', text: 'Прыжок', title: 'Прыжок', hold: 'stop', big: true }, { id: 'cycle', text: 'Велосипед', title: 'Взять велосипед или самокат', act: 'cycle' }], fall: [], ride: [], cabin: [{ id: 'free', text: 'Быстрее', title: 'Отпустить тормоз', hold: 'gas', big: true }, { id: 'slow', text: 'Тише', title: 'Притормозить', hold: 'brake', big: true }],
};
const CYCLE: Key[] = [{ id: 'sprint', text: 'Сильнее', title: 'Крутить изо всех сил', hold: 'boost', big: true }, { id: 'hop', text: 'Подскок', title: 'Подскок', hold: 'stop' }, { id: 'swap', text: 'Сменить', title: 'Велосипед или самокат', act: 'cycle' }, { id: 'bell', text: 'Звонок', title: 'Звонок', hold: 'horn' }];
const TOP: Key[] = [{ id: 'menu', text: 'Меню', title: 'Меню', act: 'menu' }, { id: 'cam', text: 'Камера', title: 'Сменить камеру', act: 'camera' }, { id: 'back', text: 'На дорогу', title: 'Вернуть на дорогу или подогнать машину', act: 'recover' }];

export const isTouch = (): boolean => matchMedia('(pointer: coarse)').matches && !matchMedia('(any-pointer: fine)').matches;

/** Управление пальцами: слева рычажок, справа кнопки по тому, чем сейчас управляют. */
export class Touch {
  private readonly held: Held;
  private readonly keys = document.createElement('div');
  private readonly stick = document.createElement('div');
  private readonly knob = document.createElement('i');
  private mode: Mode | '' = '';
  private readonly act: (a: Action) => void;

  constructor(input: Input, act: (a: Action) => void) {
    this.held = input.touch; this.act = act;
    const root = document.createElement('div'), top = document.createElement('div');
    root.id = 'touch'; this.stick.id = 'touch-stick'; this.keys.id = 'touch-keys'; top.id = 'touch-top';
    this.stick.setAttribute('role', 'application'); this.stick.setAttribute('aria-label', 'Рычажок: руль и ходьба');
    this.stick.append(this.knob); top.append(...TOP.map((k) => this.button(k))); root.append(this.stick, this.keys, top);
    document.getElementById('dash')!.before(root);
    document.body.classList.add('touch');
    this.steer();
    // Подсказку «сесть в машину» можно нажать.
    document.getElementById('prompt')!.addEventListener('click', () => act('door'));
    // Палец держит кнопку, а не вызывает меню браузера.
    root.addEventListener('contextmenu', (e) => e.preventDefault());
    addEventListener('blur', () => this.free());
  }
  private button(k: Key): HTMLButtonElement {
    const b = document.createElement('button');
    b.type = 'button'; b.textContent = k.text; b.dataset.key = k.id; b.setAttribute('aria-label', k.title);
    if (k.big) b.className = 'big';
    b.addEventListener('pointerdown', (e) => { e.preventDefault(); try { b.setPointerCapture(e.pointerId); } catch { /* палец уже убрали */ } b.classList.add('on'); if (k.hold) (this.held[k.hold] as boolean) = true; });
    const up = () => { b.classList.remove('on'); if (k.hold) (this.held[k.hold] as boolean) = false; };
    b.addEventListener('pointerup', up); b.addEventListener('pointercancel', up); b.addEventListener('lostpointercapture', up);
    if (k.act) b.addEventListener('click', () => this.act(k.act!));
    return b;
  }
  private steer(): void {
    const { stick, knob, held } = this;
    let finger = -1;
    const move = (e: PointerEvent) => {
      if (e.pointerId !== finger) return;
      const r = stick.getBoundingClientRect(), R = r.width / 2, dx = (e.clientX - r.left - R) / (R * 0.72), dy = (e.clientY - r.top - R) / (R * 0.72), l = Math.max(1, Math.hypot(dx, dy)), dead = (v: number) => Math.sign(v) * Math.max(0, (Math.abs(v) - 0.12) / 0.88);
      held.x = dead(dx / l); held.y = dead(dy / l);
      knob.style.transform = `translate(${(dx / l) * R * 0.6}px, ${(dy / l) * R * 0.6}px)`;
    };
    const end = (e: PointerEvent) => { if (e.pointerId !== finger) return; finger = -1; held.x = held.y = 0; knob.style.transform = ''; };
    stick.addEventListener('pointerdown', (e) => { if (finger >= 0) return; finger = e.pointerId; e.preventDefault(); try { stick.setPointerCapture(finger); } catch { /* палец уже убрали */ } move(e); });
    stick.addEventListener('pointermove', move); stick.addEventListener('pointerup', end); stick.addEventListener('pointercancel', end);
  }
  private free(): void { Object.assign(this.held, { x: 0, y: 0, gas: false, brake: false, stop: false, boost: false, horn: false, left: false, right: false }); this.knob.style.transform = ''; }
  /** Сменились режим или машина. */
  private cycling = false;
  show(mode: Mode, nitro: boolean, cycling = false): void {
    if (cycling !== this.cycling) { this.cycling = cycling; this.mode = mode; this.free(); this.keys.replaceChildren(...(cycling ? CYCLE : SETS[mode]).map((k) => this.button(k))); }
    if (mode !== this.mode) { this.mode = mode; this.free(); this.keys.replaceChildren(...SETS[mode].map((k) => this.button(k))); }
    const b = this.keys.querySelector<HTMLElement>('[data-key="boost"]');
    if (b && b.hidden === nitro) b.hidden = !nitro;
  }
}
