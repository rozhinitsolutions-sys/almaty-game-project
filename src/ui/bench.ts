import { CONFIG } from '../config';

const $ = <T extends HTMLElement = HTMLElement>(id: string): T => document.getElementById(id) as T;
export interface Scene { title: string; tier: number; hour: number; at: readonly [number, number, number]; speed: number; fly?: number }
export interface Result { title: string; tier: number; fps: number; low: number; hitches: number; work: number; calls: number }

/** Записывает время кадров одной сцены. Место выделено заранее: сам замер кадры не тормозит. */
export class Probe {
  on = false;
  n = 0;
  readonly gaps = new Float32Array(CONFIG.bench.most);
  readonly work = new Float32Array(CONFIG.bench.most);
  begin(): void { this.n = 0; this.on = true; }
  /** gap: сколько прошло с прошлого кадра, work: сколько из этого считал процессор, мс. */
  add(gap: number, work: number): void { if (this.on && gap > 0 && this.n < this.gaps.length) { this.gaps[this.n] = gap; this.work[this.n++] = work; } }
  end(scene: { title: string; tier: number }, calls: number): Result {
    this.on = false;
    const { n } = this, gaps = this.gaps.slice(0, n).sort(), sum = (a: Float32Array) => a.reduce((x, y) => x + y, 0), worst = gaps.slice(n - Math.max(1, Math.round(n / 100)));
    const mean = (a: Float32Array) => (a.length ? sum(a) / a.length : 0), rate = (ms: number) => (ms > 0 ? 1000 / ms : 0);
    return { title: scene.title, tier: scene.tier, fps: rate(mean(gaps)), low: rate(mean(worst)), hitches: gaps.filter((g) => g > CONFIG.bench.hitch).length, work: mean(this.work.slice(0, n)), calls };
  }
}

/** Браузер и система одним словом: длинная строка userAgent в отчёте не нужна. */
export function browserName(ua: string): string {
  const v = (re: RegExp) => re.exec(ua)?.[1];
  const edge = v(/Edg\/(\d+)/), opera = v(/OPR\/(\d+)/), chrome = v(/Chrome\/(\d+)/), firefox = v(/Firefox\/(\d+)/), safari = v(/Version\/([\d.]+).*Safari/);
  const name = edge ? `Edge ${edge}` : opera ? `Opera ${opera}` : chrome ? `Chrome ${chrome}` : firefox ? `Firefox ${firefox}` : safari ? `Safari ${safari}` : 'неизвестный браузер';
  return `${name}, ${/Mac OS X/.test(ua) ? 'macOS' : /Windows/.test(ua) ? 'Windows' : /Android/.test(ua) ? 'Android' : /Linux/.test(ua) ? 'Linux' : 'другая система'}`;
}

export interface About { browser: string; backend: string; width: number; height: number; dpr: number; load: number; stages: string; memory: number; hidden: boolean }
const num = (v: number, k = 0): string => v.toFixed(k).replace('.', ',');
export function report(list: readonly Result[], about: About): string {
  const out = [`Алматы, замер скорости`, `${about.browser}, ${about.backend}, окно ${about.width}×${about.height}, плотность ${num(about.dpr, 2)}`, `Загрузка до меню: ${num(about.load, 1)} с${about.memory ? `, память скриптов: ${num(about.memory)} МБ` : ''}`, `Этапы, с: ${about.stages}`, ''];
  for (const r of list) out.push(`${r.title}, ступень ${r.tier}: ${num(r.fps)} FPS, худшие ${num(r.low)}, рывков ${r.hitches}, процессор ${num(r.work, 1)} мс, вызовов ${r.calls}`);
  if (about.hidden) out.push('', 'Вкладка уходила с экрана: замер неточный.');
  return out.join('\n');
}
/** Вывод простыми словами. */
export function verdict(list: readonly Result[]): string {
  const usual = list.filter((r) => r.tier === CONFIG.render.autoTier);
  if (!usual.length) return 'Замер не получился';
  const bad = usual.reduce((a, b) => (b.fps < a.fps ? b : a));
  return bad.fps >= 55 ? 'Игра идёт плавно везде' : bad.fps >= 30 ? `Играть можно, медленнее всего: ${bad.title}, ${num(bad.fps)} FPS` : `Слишком медленно: ${bad.title}, ${num(bad.fps)} FPS`;
}

/** Строка поверх игры во время замера и окно с результатом. */
export class BenchView {
  private readonly dialog = $<HTMLDialogElement>('bench');
  private readonly text = $<HTMLTextAreaElement>('bench-text');
  constructor(close: () => void) {
    $('bench-close').addEventListener('click', close);
    this.dialog.addEventListener('cancel', (e) => { e.preventDefault(); close(); });
    $('bench-copy').addEventListener('click', () => { void this.copy(); });
  }
  note(text: string): void { $('bench-note').textContent = text; $('bench-note').hidden = !text; }
  show(title: string, text: string): void {
    this.note('');
    $('bench-verdict').textContent = title; this.text.value = text;
    this.dialog.showModal(); this.dialog.scrollTop = this.text.scrollTop = 0; $('bench-copy').focus({ preventScroll: true });
  }
  private async copy(): Promise<void> {
    let done = false;
    try { await navigator.clipboard.writeText(this.text.value); done = true; } catch { this.text.focus(); this.text.select(); done = document.execCommand('copy'); }
    $('bench-copy').textContent = done ? 'Скопировано' : 'Нажмите ⌘C';
  }
}
