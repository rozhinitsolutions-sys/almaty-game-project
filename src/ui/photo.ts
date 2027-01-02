import { CONFIG } from '../config';
import type { View } from '../render/view';
import type { Simulation } from '../sim/simulation';
import type { Input } from './input';

const P = CONFIG.photo;
const $ = <T extends HTMLElement>(id: string): T => document.getElementById(id) as T;
interface Downloads { save(file: { filename: string; data: Blob }): Promise<unknown> }

/** Режим фото: время стоит, камера летает вокруг игрока, снимок уходит в окно, откуда его сохраняют. */
export class PhotoMode {
  open = false;
  private readonly sim: Simulation; private readonly view: View; private readonly input: Input;
  private readonly closed: () => void; private readonly shutter: () => void;
  private readonly shot = $<HTMLDialogElement>('shot');
  private look = 0; private hours = 0; private want = false; private url = ''; private file: Blob | null = null; private cockpit = false;
  private pinch = 0; private readonly fingers = new Map<number, [number, number]>();
  constructor(sim: Simulation, view: View, input: Input, surface: HTMLElement, shutter: () => void, closed: () => void) {
    this.sim = sim; this.view = view; this.input = input; this.shutter = shutter; this.closed = closed;
    const { free } = view, looks = $('photo-looks'), time = $<HTMLInputElement>('photo-time'), zoom = $<HTMLInputElement>('photo-zoom');
    looks.replaceChildren(...P.looks.map((l, i) => { const b = document.createElement('button'); b.type = 'button'; b.textContent = l.title; b.addEventListener('click', () => this.paint(i)); return b; }));
    time.addEventListener('input', () => { this.sim.clock.set(Number(time.value)); view.daylight.update(0, true); this.label(); });
    zoom.min = String(P.zoom[0]); zoom.max = String(P.zoom[1]); zoom.addEventListener('input', () => { free.fov = P.zoom[0] + P.zoom[1] - Number(zoom.value); });
    // Стрелки после ползунка снова двигают камеру.
    for (const e of [time, zoom]) for (const type of ['pointerup', 'change']) e.addEventListener(type, () => e.blur());
    surface.addEventListener('wheel', (e) => { if (!this.open) return; e.preventDefault(); free.zoom(Math.exp(e.deltaY * 0.0012)); this.label(); }, { passive: false });
    // Двумя пальцами приближают.
    surface.addEventListener('pointerdown', (e) => { if (this.open && e.pointerType === 'touch') { this.fingers.set(e.pointerId, [e.clientX, e.clientY]); this.pinch = 0; } });
    addEventListener('pointermove', (e) => {
      if (!this.fingers.has(e.pointerId)) return;
      this.fingers.set(e.pointerId, [e.clientX, e.clientY]); if (this.fingers.size !== 2) return;
      const [a, b] = [...this.fingers.values()] as [[number, number], [number, number]], d = Math.hypot(a[0] - b[0], a[1] - b[1]);
      if (this.pinch) { free.zoom(this.pinch / d); this.label(); } this.pinch = d;
    });
    for (const type of ['pointerup', 'pointercancel'] as const) addEventListener(type, (e) => { this.fingers.delete(e.pointerId); this.pinch = 0; });
    $('photo-snap').addEventListener('click', () => this.snap()); $('photo-close').addEventListener('click', () => this.hide());
    $('photo-turn').addEventListener('click', () => this.turn());
    $('shot-again').addEventListener('click', () => this.shot.close()); $('shot-save').addEventListener('click', () => { void this.save(); }); $('shot-share').addEventListener('click', () => { void this.share(); });
    this.shot.addEventListener('close', () => { URL.revokeObjectURL(this.url); this.url = ''; this.file = null; $<HTMLImageElement>('shot-img').removeAttribute('src'); });
  }

  show(): void {
    const { sim, view } = this, p = sim.player, inside = (sim.inCar && (view.chase.mode === 'cab' || view.chase.mode === 'hood')) || (sim.craft !== null && view.chase.inCockpit);
    this.open = true; this.hours = sim.clock.hours; this.input.photo = true;
    this.cockpit = document.body.classList.contains('cockpit'); document.body.classList.remove('cockpit');
    view.free.open(view.chase.camera, { x: p.x, y: p.y + (sim.onFoot ? 1.5 : 1), z: p.z }, inside, sim.craft ? sim.craft.yaw : sim.car.yaw, sim.height > 15);
    document.body.classList.add('photo'); $('photo').hidden = false; $('photo-turn').hidden = !sim.onFoot || sim.walker.mount !== 0;
    this.paint(0); this.label(); $<HTMLInputElement>('photo-time').value = String(sim.clock.hours);
  }
  hide(): void {
    if (!this.open) return;
    if (this.shot.open) this.shot.close();
    this.open = false; this.input.photo = false; this.view.free.on = false; this.paint(0); this.fingers.clear();
    if (this.sim.clock.hours !== this.hours) { this.sim.clock.set(this.hours); this.view.daylight.update(0, true); }
    document.body.classList.remove('photo'); document.body.classList.toggle('cockpit', this.cockpit); $('photo').hidden = true; this.closed();
  }
  /** Esc: сначала закрывает снимок, потом весь режим. */
  back(): void { if (this.shot.open) this.shot.close(); else this.hide(); }

  /** Кадр, пока игра стоит. */
  frame(dt: number): void {
    const { input: i, view } = this, { walk: w, fly } = i;
    if (!this.shot.open) view.free.move(w.x, w.z, (w.jump ? 1 : 0) - (i.lower ? 1 : 0), w.run, i.lookX, i.lookY, dt);
    i.lookX = i.lookY = 0; void fly; view.update(1, 0);
  }
  /** Сразу после рисования: холст ещё хранит кадр. */
  after(): void {
    if (!this.want) return;
    this.want = false;
    const from = this.view.still(P.width), c = document.createElement('canvas'), g = c.getContext('2d')!; c.width = from.width; c.height = from.height;
    g.drawImage(from, 0, 0); this.view.settle();
    const s = c.height / 1000, pad = 26 * s, back = g.createLinearGradient(0, c.height - 110 * s, 0, c.height); back.addColorStop(0, '#0000'); back.addColorStop(1, '#0009');
    g.fillStyle = back; g.fillRect(0, c.height - 110 * s, c.width, 110 * s); g.fillStyle = '#fff'; g.textBaseline = 'alphabetic';
    const font = getComputedStyle(document.body).fontFamily; g.font = `600 ${26 * s}px ${font}`; g.fillText('Алматы: открытый мир', pad, c.height - pad);
    g.font = `400 ${18 * s}px ${font}`; g.textAlign = 'right'; g.fillText('© OpenStreetMap contributors', c.width - pad, c.height - pad);
    c.toBlob((b) => {
      if (!b || !this.open) return;
      this.file = b; this.url = URL.createObjectURL(b); $<HTMLImageElement>('shot-img').src = this.url; $('shot-note').textContent = `${c.width} × ${c.height}`;
      $('shot-share').hidden = !navigator.canShare?.({ files: [this.named(b)] }) || 'claude' in window; this.shot.showModal(); $('shot-save').focus();
    }, 'image/jpeg', 0.92);
  }
  snap(): void { if (this.shot.open || this.want) return; this.want = true; this.shutter(); const f = $('flash'); f.classList.remove('on'); void f.offsetWidth; f.classList.add('on'); }

  private named(b: Blob): File { const d = new Date(), t = (v: number): string => String(v).padStart(2, '0'); return new File([b], `almaty-${d.getFullYear()}-${t(d.getMonth() + 1)}-${t(d.getDate())}-${t(d.getHours())}${t(d.getMinutes())}${t(d.getSeconds())}.jpg`, { type: 'image/jpeg' }); }
  private async save(): Promise<void> {
    if (!this.file) return;
    const f = this.named(this.file), note = $('shot-note'), host = (window as unknown as { claude?: { use?: (n: string) => Promise<unknown> } }).claude;
    if (typeof host?.use === 'function') {
      // Внутри Claude файл отдаёт сама площадка и может спросить разрешения.
      note.textContent = 'Сохраняем…';
      try {
        const d = (await host.use('downloads')) as Downloads | null;
        if (d) { await d.save({ filename: f.name, data: f }); note.textContent = 'Снимок сохранён'; } else note.textContent = 'Здесь сохранить нельзя. Нажмите на снимок правой кнопкой или подержите палец.';
      } catch { note.textContent = 'Снимок не сохранён. Можно попробовать ещё раз.'; }
      return;
    }
    const a = document.createElement('a'); a.href = this.url; a.download = f.name; a.click(); note.textContent = 'Снимок в загрузках';
  }
  private async share(): Promise<void> { if (this.file) try { await navigator.share({ files: [this.named(this.file)] }); } catch { /* передумали */ } }

  private turn(): void { const { free } = this.view, { walker: w } = this.sim; w.yaw = Math.atan2(free.pos.x - w.pos.x, free.pos.z - w.pos.z); this.view.crowd.face(w.yaw); this.view.update(1, 0); }
  private paint(i: number): void { this.look = i; this.view.post.tint(P.looks[i]!.tone); [...$('photo-looks').children].forEach((b, k) => b.setAttribute('aria-pressed', String(k === this.look))); }
  private label(): void { $('photo-clock').textContent = this.sim.clock.text; $<HTMLInputElement>('photo-zoom').value = String(P.zoom[0] + P.zoom[1] - this.view.free.fov); }
}
