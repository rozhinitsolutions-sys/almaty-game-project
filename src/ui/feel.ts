import type { Cue } from '../audio/cues';

/** Кнопки, которые куда-то ведут: в игру, к месту, в заезд. */
const GO = '#start-play, #start-fresh, #start-again, #places button, #to-plane, #to-heli, #restart, #menu-cars button, #tasks-race button, #tasks-trials button, #to-bench, #online-race';
const BACK = '#resume, #help-close, #credits-close, #bench-close, #shop-close';
/** Управление на стекле телефона молчит: там жмут без остановки. Покупку в салоне озвучивает сам салон. */
const QUIET = '#touch, #shop button:not(#shop-close)';
/** Один жест даёт один звук: кнопка «Продолжить» ещё и закрывает окно. */
const APART = 90;
const HOVER_APART = 45;

/** Отклик меню: звук и короткая дрожь телефона на каждое действие. Слушает весь документ, поэтому новые кнопки подхватывает сам. */
export class Feel {
  private readonly sound: (cue: Cue, rate?: number) => void;
  private readonly on: () => boolean;
  private last = -1e9;
  private lastHover = -1e9;
  private over: Element | null = null;

  constructor(sound: (cue: Cue, rate?: number) => void, on: () => boolean) {
    this.sound = sound; this.on = on;
    // Нажатие слушаем до самой кнопки: её обработчик может закрыть меню.
    document.addEventListener('click', (e) => {
      const b = (e.target as Element).closest?.('button, summary');
      if (!b || b.matches(QUIET)) return;
      this.play(b.matches(GO) ? 'go' : b.matches(BACK) ? 'back' : b.id === 'wipe' ? 'warn' : b.matches('[role="tab"], [data-tab], #to-help, #start-settings, #start-help, #to-credits') ? 'turn' : 'pick');
      if ((e as PointerEvent).pointerType === 'touch') this.shake(8);
    }, true);
    document.addEventListener('change', (e) => { if (e.target instanceof HTMLSelectElement || (e.target instanceof HTMLInputElement && e.target.type === 'radio')) this.play('pick'); });
    document.addEventListener('input', (e) => {
      const r = e.target; if (!(r instanceof HTMLInputElement) || r.type !== 'range') return;
      this.graze(0.8 + 0.6 * (Number(r.value) - Number(r.min)) / (Number(r.max) - Number(r.min)));
    });
    document.addEventListener('pointerover', (e) => {
      if (e.pointerType !== 'mouse') return;
      const b = (e.target as Element).closest?.('button:not(:disabled), #menu label, select, summary') ?? null;
      if (b === this.over) return;
      this.over = b; if (b) this.graze(1);
    });
    document.addEventListener('close', () => this.play('back'), true);
    new MutationObserver((list) => { if (list.some((m) => m.target instanceof HTMLDialogElement && m.target.open)) this.play('open'); })
      .observe(document.body, { subtree: true, attributes: true, attributeFilter: ['open'] });
  }

  play(cue: Cue): void {
    const now = performance.now();
    if (!this.on() || now - this.last < APART) return;
    this.last = now; this.sound(cue);
  }
  /** Еле слышное касание: указатель нашёл кнопку, ползунок прошёл деление. */
  private graze(rate: number): void {
    const now = performance.now();
    if (!this.on() || now - this.last < APART || now - this.lastHover < HOVER_APART) return;
    this.lastHover = now; this.sound('hover', rate);
  }
  private shake(ms: number): void { if (this.on()) try { navigator.vibrate?.(ms); } catch { /* рамка страницы может запрещать */ } }
}
