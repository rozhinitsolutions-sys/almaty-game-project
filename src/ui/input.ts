import { CONFIG } from '../config';
import { emptyInput, type DriveInput } from '../sim/car';
import { emptyFly, type FlyInput } from '../sim/plane';
import type { Mode } from '../sim/simulation';
import { emptyWalk, type WalkInput } from '../sim/walker';

export type Action = 'recover' | 'camera' | 'stats' | 'menu' | 'mute' | 'door' | 'yes' | 'more' | 'no' | 'gear' | 'flaps' | 'radio' | 'lights' | 'talk' | 'cycle' | 'map' | 'photo';
import type { Held } from './touch';

const ACTIONS: Record<string, Action> = { KeyR: 'recover', KeyV: 'camera', F3: 'stats', Escape: 'menu', KeyM: 'map', KeyP: 'photo', KeyK: 'mute', KeyE: 'door', KeyN: 'radio', KeyL: 'lights', KeyC: 'talk', KeyB: 'cycle', KeyG: 'gear', KeyF: 'flaps', Digit1: 'yes', Digit2: 'more', Digit3: 'no', Numpad1: 'yes', Numpad2: 'more', Numpad3: 'no' };
const HELD = new Set(['KeyW', 'KeyA', 'KeyS', 'KeyD', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Space', 'ShiftLeft', 'ShiftRight', 'KeyT', 'KeyH', 'KeyQ']);
const PAD_ACTIONS: readonly (readonly [number, Action])[] = [[3, 'door'], [1, 'recover'], [2, 'camera'], [9, 'menu'], [12, 'yes'], [15, 'more'], [13, 'no'], [14, 'radio']];

/** Клавиатура (по физическим клавишам, раскладка не важна), мышь и геймпад. */
export class Input {
  readonly drive: DriveInput = emptyInput();
  readonly walk: WalkInput = emptyWalk();
  readonly fly: FlyInput = emptyFly();
  mode: Mode = 'foot';
  /** Кнопки на экране телефона. */
  readonly touch: Held = { x: 0, y: 0, gas: false, brake: false, stop: false, boost: false, horn: false, left: false, right: false };
  /** Под героем два колеса: рычажок вверх только едет, жать изо всех сил — отдельная кнопка. */
  riding = false;
  private finger = -1; private fx = 0; private fy = 0;
  /** Стрелка вниз поднимает нос, как у настоящего штурвала; иначе наоборот. */
  stick = true;
  /** Вертолёт всегда летит туда, куда показывает стрелка. */
  private get nose(): number { return this.stick || this.mode === 'heli' ? 1 : -1; }
  /** Клавиша перемотки времени зажата. */
  hurry = false;
  /** Режим фото: мышь остаётся свободной, Q опускает камеру. */
  photo = false; lower = false;
  /** Накопленный поворот камеры за кадр, радианы. */
  lookX = 0;
  lookY = 0;
  onAction: (a: Action) => void = () => {};
  onGesture: () => void = () => {};
  private readonly keys = new Set<string>();
  private readonly padDown = new Map<number, boolean>();
  private dragging = false;
  /** Мышь захвачена: камера вращается без зажатой кнопки. */
  private locked = false;
  private releasing = false;
  private readonly surface: HTMLElement;

  constructor(surface: HTMLElement) {
    this.surface = surface;
    addEventListener('keydown', (e) => {
      this.onGesture();
      // Пока вписывают имя, буквы остаются буквами.
      if (e.target instanceof HTMLInputElement && e.target.type === 'text' && e.code !== 'Escape') return;
      const action = ACTIONS[e.code];
      if (action || HELD.has(e.code)) {
        // На кнопках меню пробел и стрелки работают как обычно.
        const onControl = e.target instanceof HTMLElement && e.target.closest('dialog, #start, #photo') !== null;
        if (!onControl || action) e.preventDefault();
      }
      if (e.repeat) return;
      if (action) this.onAction(action);
      this.keys.add(e.code);
    });
    addEventListener('keyup', (e) => this.keys.delete(e.code));
    addEventListener('blur', () => { this.keys.clear(); this.dragging = false; });
    surface.addEventListener('pointerdown', (e) => {
      this.onGesture();
      if (this.locked) return;
      if (e.pointerType === 'touch') { if (this.finger >= 0) return; this.finger = e.pointerId; this.fx = e.clientX; this.fy = e.clientY; }
      this.dragging = true;
      try { surface.setPointerCapture(e.pointerId); } catch { /* указатель уже отпущен */ }
    });
    const stop = () => { this.dragging = false; this.finger = -1; };
    surface.addEventListener('pointerup', (e) => { if (e.pointerType === 'touch' && e.pointerId !== this.finger) return; stop(); if (e.pointerType === 'mouse' && !this.photo) this.grab(); });
    surface.addEventListener('pointercancel', stop);
    surface.addEventListener('pointermove', (e) => {
      if (!this.dragging && !this.locked) return;
      if (e.pointerType === 'touch') {
        if (e.pointerId !== this.finger) return;
        const k = CONFIG.camera.mouseSensitivity * 2.2;
        this.lookX += (e.clientX - this.fx) * k; this.lookY += (e.clientY - this.fy) * k; this.fx = e.clientX; this.fy = e.clientY;
        return;
      }
      this.lookX += e.movementX * CONFIG.camera.mouseSensitivity;
      this.lookY += e.movementY * CONFIG.camera.mouseSensitivity;
    });
    surface.addEventListener('contextmenu', (e) => e.preventDefault());
    document.addEventListener('pointerlockchange', () => {
      const was = this.locked;
      this.locked = document.pointerLockElement === surface;
      // Esc браузер забирает себе и только отпускает мышь: открываем меню сами.
      if (was && !this.locked && !this.releasing) this.onAction('menu');
      this.releasing = false;
    });
  }

  /** Захватить мышь. Если браузер не разрешил, остаётся вращение с зажатой кнопкой. */
  grab(): void {
    if (this.locked || !this.surface.requestPointerLock) return;
    try { void Promise.resolve(this.surface.requestPointerLock()).catch(() => {}); } catch { /* запрещено страницей */ }
  }
  release(): void {
    if (!this.locked) return;
    this.releasing = true;
    document.exitPointerLock();
  }

  poll(dt: number): void {
    const k = this.keys, d = this.drive, w = this.walk;
    const on = (a: string, b: string) => (k.has(a) || k.has(b) ? 1 : 0);
    d.throttle = on('KeyW', 'ArrowUp');
    d.brake = on('KeyS', 'ArrowDown');
    d.steer = on('KeyA', 'ArrowLeft') - on('KeyD', 'ArrowRight');
    d.handbrake = k.has('Space');
    w.z = d.throttle - d.brake;
    w.x = -d.steer; w.ring = k.has('KeyH');
    w.run = on('ShiftLeft', 'ShiftRight') === 1;
    w.jump = d.handbrake;
    d.boost = w.run; d.horn = k.has('KeyH');
    this.hurry = k.has('KeyT'); this.lower = k.has('KeyQ');
    // Самолёт: W и S двигают рычаг газа, стрелки штурвал, A и D педали. С клавиш рули отклоняются не рывком.
    const f = this.fly, h = (a: string) => (k.has(a) ? 1 : 0), ease = dt * 5, to = (v: number, want: number) => v + Math.max(-ease, Math.min(ease, want - v));
    f.lever = h('KeyW') - h('KeyS'); f.stop = k.has('Space');
    let pitch = (h('ArrowDown') - h('ArrowUp')) * this.nose, roll = h('ArrowLeft') - h('ArrowRight'), yaw = h('KeyA') - h('KeyD');

    const t = this.touch;
    if (t.x || t.y || t.gas || t.brake || t.stop || t.boost || t.horn || t.left || t.right) {
      if (t.x) { d.steer = -t.x; w.x = t.x; roll = -t.x; }
      if (t.y) { w.z = -t.y; w.run = this.riding ? t.boost : Math.hypot(t.x, t.y) > 0.85; pitch = t.y * this.nose; }
      if (t.gas) { d.throttle = 1; w.z = Math.max(w.z, this.mode === 'cabin' ? 1 : w.z); }
      if (t.brake) { d.brake = 1; if (this.mode === 'cabin') w.z = -1; }
      if (t.gas !== t.brake) f.lever = t.gas ? 1 : -1;
      if (t.stop) { d.handbrake = w.jump = f.stop = true; }
      d.boost ||= t.boost; d.horn ||= t.horn; w.ring ||= t.horn;
      if (t.left !== t.right) yaw = t.left ? 1 : -1;
    }
    for (const pad of navigator.getGamepads?.() ?? []) {
      if (!pad || !pad.connected || pad.mapping !== 'standard') continue;
      const axis = (i: number) => {
        const v = pad.axes[i] ?? 0;
        const a = Math.max(0, (Math.abs(v) - 0.12) / 0.88);
        return Math.sign(v) * Math.pow(a, 1.35);
      };
      const held = (i: number) => pad.buttons[i]?.pressed ?? false;
      d.throttle = Math.max(d.throttle, pad.buttons[7]?.value ?? 0);
      d.brake = Math.max(d.brake, pad.buttons[6]?.value ?? 0);
      if (axis(0) !== 0) { d.steer = -axis(0); w.x = axis(0); }
      if (axis(1) !== 0) w.z = -axis(1);
      w.run ||= held(10) || (pad.buttons[7]?.value ?? 0) > 0.3;
      if (held(0)) d.handbrake = w.jump = true;
      if (held(5)) d.boost = true;
      if (held(11)) d.horn = true;
      if (axis(0) !== 0) roll = -axis(0);
      if (axis(1) !== 0) pitch = axis(1) * this.nose;
      if (held(4) || held(5)) yaw = (held(4) ? 1 : 0) - (held(5) ? 1 : 0);
      const lever = (pad.buttons[7]?.value ?? 0) - (pad.buttons[6]?.value ?? 0);
      if (Math.abs(lever) > 0.05) f.lever = lever;
      f.stop ||= held(0);
      this.lookX += axis(2) * dt * 2.6;
      this.lookY += axis(3) * dt * 1.6;
      for (const [button, action] of PAD_ACTIONS) {
        const now = held(button);
        // В самолёте крестовина управляет шасси и закрылками, а не карточкой.
        if (now && !this.padDown.get(button)) this.onAction(this.mode !== 'plane' ? action : button === 12 ? 'gear' : button === 13 ? 'flaps' : action);
        this.padDown.set(button, now);
      }
      break;
    }
    f.pitch = to(f.pitch, pitch); f.roll = to(f.roll, roll); f.yaw = to(f.yaw, yaw);
  }
}
