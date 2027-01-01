import { Panes } from './panes';
import { cleanName } from '../sim/friends';
import { CONFIG, type CarId } from '../config';
import { CARS, choice, dresser } from './garage';
import type { Car } from '../sim/car';
import type { Chute } from '../sim/chute';
import type { Heli } from '../sim/heli';
import type { Plane } from '../sim/plane';
import type { Mode } from '../sim/simulation';
import { saveSettings, type Settings } from './settings';

const $ = <T extends HTMLElement>(id: string): T => {
  const el = document.getElementById(id);
  if (!el) throw new Error(`Нет элемента #${id}`);
  return el as T;
};

export interface Stats {
  backend: string; fps: number; frameMs: number; worstMs: number; simMs: number;
  calls: number; triangles: number; scale: number; tiles: number; tier: number; even?: boolean;
}

export class Hud {
  private readonly speed = $('speed');
  private readonly gear = $('gear');
  private readonly rpm = $('rpm');
  private readonly stats = $('stats');
  private readonly hints = $('hints');
  private readonly note = $('note');
  readonly menu = $<HTMLDialogElement>('menu');
  private readonly street = $('street');
  private readonly time = $('time');
  private readonly prompt = $('prompt');
  private readonly promptText = $('prompt-text');
  private shownPrompt = '';
  private shownTime = '';
  private shownStreet = '';
  private shownSpeed = -1;
  private shownGear = '';
  private shownRpm = -1;
  private noteTimer = 0;
  statsVisible = false;
  /** Отметить в меню машину, на которой игрок. */
  private garage: (id: CarId) => void = () => {};
  private now: () => CarId = () => 'cab';
  private dress: (hero: Settings['hero']) => void = () => {};
  /** Настройку поменяли не в меню: отметить её и там. */
  reflect(settings: Settings): void { this.dress(settings.hero); for (const input of this.menu.querySelectorAll('input')) if (input.type === 'text') input.value = settings.name; else if (input.type === 'radio') input.checked = String(settings[input.name as keyof Settings]) === input.value; }

  constructor(settings: Settings, on: { change: () => void; restart: () => void; wipe: () => void; plane: () => void; heli: () => void; bench: () => void; close: () => void; car: (id: CarId) => void; now: () => CarId; places: readonly { title: string }[]; go: (i: number) => void }) {
    for (const input of this.menu.querySelectorAll('input')) {
      const key = input.name as keyof Settings;
      if (input.type === 'text') { input.value = settings.name; input.addEventListener('input', () => { settings.name = cleanName(input.value); saveSettings(settings); }); continue; }
      if (input.type === 'radio') input.checked = String(settings[key]) === input.value;
      else input.value = String(settings[key]);
      input.addEventListener('input', () => {
        // Значения записаны в разметке меню, поэтому лишних быть не может.
        Object.assign(settings, { [key]: input.type === 'range' || key === 'fpsLimit' ? Number(input.value) : input.value });
        if (key === 'hero') this.dress(settings.hero);
        saveSettings(settings);
        on.change();
      });
    }
    this.dress = dresser($('menu-wear'), settings.wear, () => { saveSettings(settings); on.change(); });
    this.dress(settings.hero);
    this.garage = choice($('menu-cars'), CARS, 'cab', (id) => { this.menu.close(); on.car(id); });
    this.now = on.now;
    $('places').hidden = on.places.length === 0;
    on.places.forEach((p, i) => { const b = document.createElement('button'); b.type = 'button'; b.textContent = p.title; b.addEventListener('click', () => { this.menu.close(); on.go(i); }); $('places').append(b); });
    $('resume').addEventListener('click', () => this.menu.close());
    $('to-bench').addEventListener('click', () => { this.menu.close(); on.bench(); });
    $('to-help').addEventListener('click', () => this.showHelp());
    $('help-close').addEventListener('click', () => this.help.close());
    $('to-credits').addEventListener('click', () => { this.credits.showModal(); this.credits.scrollTop = 0; });
    $('credits-close').addEventListener('click', () => this.credits.close());
    this.credits.addEventListener('cancel', (e) => e.preventDefault());
    this.help.addEventListener('cancel', (e) => e.preventDefault());
    $('restart').addEventListener('click', () => { on.restart(); this.menu.close(); });
    const plane = $<HTMLButtonElement>('to-plane');
    plane.addEventListener('click', () => { on.plane(); this.menu.close(); });
    $('to-heli').addEventListener('click', () => { on.heli(); this.menu.close(); });
    // Стирание прогресса подтверждается вторым нажатием на ту же кнопку.
    const wipe = $<HTMLButtonElement>('wipe'), note = $('wipe-note');
    const calm = () => { note.hidden = true; wipe.textContent = 'Начать с нуля'; };
    wipe.addEventListener('click', () => { if (note.hidden) { note.hidden = false; wipe.textContent = 'Да, стереть всё'; return; } calm(); on.wipe(); this.menu.close(); });
    this.menu.addEventListener('close', () => { calm(); on.close(); });
    this.menu.addEventListener('cancel', (e) => e.preventDefault());
  }

  toggleMenu(): boolean {
    if (this.credits.open) { this.credits.close(); return this.menu.open; }
    if (this.help.open) { this.help.close(); return this.menu.open; }
    if (this.menu.open) this.menu.close();
    else { this.garage(this.now()); this.menu.showModal(); this.panes.open(); }
    return this.menu.open;
  }
  private readonly panes = new Panes(this.menu);
  private readonly credits = $<HTMLDialogElement>('credits');
  private readonly help = $<HTMLDialogElement>('help');
  showHelp(): void { this.help.showModal(); this.help.scrollTop = 0; }
  /** До начала игры в меню только настройки. */
  before(on: boolean): void {
    this.menu.classList.toggle('before', on); this.panes.show(on ? 'set' : 'trip');
    $('menu-title').textContent = on ? 'Настройки' : 'Пауза'; $('resume').textContent = on ? 'Готово' : 'Продолжить';
  }

  toggleStats(): void {
    this.statsVisible = !this.statsVisible;
    this.stats.hidden = !this.statsVisible;
  }

  /** Пешком подсказки и приборы другие. */
  mode(mode: Mode): void { document.body.dataset.mode = mode === 'foot' ? 'walk' : mode === 'car' ? 'drive' : mode; this.hints.classList.remove('gone'); this.shownSpeed = this.shownRpm = -1; this.rpm.classList.remove('hot'); }
  hideHints(): void { this.hints.classList.add('gone'); }

  /** Что сделает E прямо сейчас. Пустая строка убирает подсказку. */
  offer(text: string): void {
    if (text === this.shownPrompt) return;
    this.shownPrompt = text;
    if (text) this.promptText.textContent = text;
    this.prompt.classList.toggle('on', text !== '');
  }
  showTime(text: string): void { if (text !== this.shownTime) this.time.textContent = this.shownTime = text; }

  say(text: string, ms = 1600): void {
    this.note.textContent = text;
    this.note.classList.add('on');
    clearTimeout(this.noteTimer);
    this.noteTimer = window.setTimeout(() => this.note.classList.remove('on'), ms);
  }

  private goalText = '';
  /** Строка сверху: куда лететь на облёте. */
  goal(text: string): void { if (text !== this.goalText) $('goal').textContent = this.goalText = text; }
  private radioTimer = 0;
  /** Название станции появляется на несколько секунд. */
  station(name: string): void { const el = $('radio'); el.textContent = name; el.classList.add('on'); clearTimeout(this.radioTimer); this.radioTimer = window.setTimeout(() => el.classList.remove('on'), 5000); }

  /** Убирает подсказку: она была про прошлое дело. */
  private comboText = ''; private gasShown = -2;
  /** Занос за деньги и баллон закиси: gas 0…1, −1 — баллона нет. */
  combo(text: string, gas: number, burning: boolean): void {
    if (text !== this.comboText) { this.comboText = text; const e = document.getElementById('combo')!; e.classList.toggle('on', text !== ''); if (text) e.textContent = text; }
    const g = gas < 0 ? -1 : Math.round(gas * 60) + (burning ? 1000 : 0);
    if (g === this.gasShown) return;
    this.gasShown = g;
    const bar = document.getElementById('nitro')!;
    bar.hidden = gas < 0; bar.classList.toggle('burning', burning); (bar.firstElementChild as HTMLElement).style.transform = `scaleX(${Math.max(0, gas)})`;
  }
  hush(): void { this.note.classList.remove('on'); clearTimeout(this.noteTimer); }

  showStreet(name: string): void {
    if (name === this.shownStreet) return;
    this.shownStreet = name;
    this.street.textContent = name;
  }

  /** DOM трогаем, только если число изменилось. */
  /** Пассажиру видна только скорость. */
  ride(speed: number): void { const v = Math.round(speed * 3.6); if (v !== this.shownSpeed) this.speed.textContent = String((this.shownSpeed = v)); }
  update(car: Car): void {
    const v = Math.round(Math.abs(car.speed) * 3.6);
    if (v !== this.shownSpeed) this.speed.textContent = String((this.shownSpeed = v));
    const g = car.reversing ? 'R' : car.speed < 0.5 && car.throttle < 0.05 ? 'N' : String(car.drivetrain.gear + 1);
    if (g !== this.shownGear) this.gear.textContent = this.shownGear = g;
    const r = Math.round((car.drivetrain.rpm / car.spec.engine.redlineRpm) * 100);
    if (r !== this.shownRpm) {
      this.shownRpm = r;
      this.rpm.style.transform = `scaleX(${Math.min(1, r / 100)})`;
      this.rpm.classList.toggle('hot', r > 86);
    }
  }

  pitchHint(stick: boolean): void { $('hint-pitch').textContent = stick ? 'нос вверх и вниз' : 'нос вниз и вверх'; }
  private readonly alt = $('alt');
  private readonly climb = $('climb');
  private readonly lever = $('lever');
  private readonly parts = $('parts');
  private readonly warn = $('warn');
  private shown = '';
  /** Приборы в полёте. */
  flight(p: Plane): void {
    const v = Math.round(p.speed * 3.6), h = Math.max(0, Math.round(p.height - 1.26)), up = Math.round(p.vel.y), gas = Math.round(p.throttle * 100);
    const warn = p.crashed ? 'Самолёт разбит' : p.stalled ? 'Сваливание: нос вниз' : p.stall > 0.55 ? 'Мало скорости' : !p.gearDown && h < 60 && p.vel.y < 0 && v < 200 ? 'Шасси убрано' : '';
    const key = `${v} ${h} ${up} ${gas} ${p.flaps} ${p.gear > 0.98 ? 1 : p.gear < 0.02 ? 0 : 2} ${warn}`;
    if (key === this.shown) return;
    this.shown = key;
    this.speed.textContent = String(v); this.alt.textContent = h.toLocaleString('ru-RU'); this.climb.textContent = up === 0 ? '' : `${up > 0 ? '↑' : '↓'} ${Math.abs(up)} м/с`;
    this.lever.textContent = `Газ ${gas} %`; this.rpm.style.transform = `scaleX(${gas / 100})`;
    this.parts.textContent = `Закрылки ${['убраны', '1', '2'][p.flaps]!} · шасси ${p.gear > 0.98 ? 'выпущено' : p.gear < 0.02 ? 'убрано' : '…'}`;
    this.warn.textContent = warn;
  }
  hover(p: Heli): void {
    const v = Math.round(p.speed * 3.6), h = Math.max(0, Math.round(p.height)), up = Math.round(p.vel.y), rpm = Math.round(p.rpm * 100), whole = Math.max(0, Math.round(100 - (p.damage / CONFIG.heli.tough) * 100));
    const warn = p.crashed ? 'Вертолёт разбит' : whole < 40 ? 'Машина сильно побита' : !p.onGround && p.gap < 25 && p.vel.y < -CONFIG.heli.hard ? 'Слишком быстрое снижение' : '', key = `h${v} ${h} ${up} ${rpm} ${whole} ${warn}`;
    if (key === this.shown) return;
    this.shown = key;
    this.speed.textContent = String(v); this.alt.textContent = h.toLocaleString('ru-RU'); this.climb.textContent = up === 0 ? '' : `${up > 0 ? '↑' : '↓'} ${Math.abs(up)} м/с`;
    this.lever.textContent = `Винт ${rpm} %`; this.rpm.style.transform = `scaleX(${rpm / 100})`;
    this.parts.textContent = whole < 100 ? `Прочность ${whole} %` : '';
    this.warn.textContent = warn;
  }
  falling(c: Chute): void {
    const v = Math.round(c.speed * 3.6), h = Math.max(0, Math.round(c.height)), key = `${v} ${h} ${c.opening}`;
    if (key === this.shown) return;
    this.shown = key;
    this.speed.textContent = String(v); this.alt.textContent = h.toLocaleString('ru-RU'); this.climb.textContent = '';
    this.warn.textContent = '';
  }

  showStats(s: Stats): void {
    // performance.memory есть только в Chrome.
    const mem = (performance as unknown as { memory?: { usedJSHeapSize: number } }).memory;
    this.stats.textContent = [
      `${s.backend}, масштаб ${s.scale.toFixed(2)}, ступень ${s.tier}${s.even ? ', ровные 30' : ''}`,
      `FPS            ${s.fps.toFixed(0)}`,
      `Кадр, мс       ${s.frameMs.toFixed(1)} (худший ${s.worstMs.toFixed(1)})`,
      `Симуляция, мс  ${s.simMs.toFixed(2)}`,
      `Draw calls     ${s.calls}`,
      `Треугольники   ${(s.triangles / 1000).toFixed(0)} тыс.`,
      `Память JS      ${mem ? `${(mem.usedJSHeapSize / 1048576).toFixed(0)} МБ` : 'не видна в этом браузере'}`,
      `Тайлы карты    ${s.tiles}`,
    ].join('\n');
  }
}
