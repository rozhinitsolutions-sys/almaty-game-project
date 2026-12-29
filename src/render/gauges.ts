import * as THREE from 'three/webgpu';

import { clamp } from '../world/math';

const W = 1024, H = 420, INK = '#f2f1ea', TAU = Math.PI * 2;
/** Что показывают приборы: у самолёта и вертолёта общее. */
export interface Dials { readonly speed: number; readonly pos: { y: number }; readonly vel: { y: number }; readonly spin: { y: number }; readonly rpm: number; readonly bank: number; readonly pitch: number; readonly yaw: number }
/** Приборная доска в кабине: живые стрелки на холсте. Перерисовывается, только пока камера внутри. */
export class Gauges {
  readonly texture: THREE.CanvasTexture;
  private readonly g: CanvasRenderingContext2D;
  private readonly face: HTMLCanvasElement;
  private timer = 0;
  private vario = 0;

  private readonly name: string;
  constructor(name: string) {
    this.name = name;
    const cv = document.createElement('canvas'); cv.width = W; cv.height = H;
    this.g = cv.getContext('2d')!;
    this.face = document.createElement('canvas'); this.face.width = W; this.face.height = H;
    this.dials(this.face.getContext('2d')!);
    this.g.drawImage(this.face, 0, 0);
    this.texture = new THREE.CanvasTexture(cv);
    this.texture.colorSpace = THREE.SRGBColorSpace; this.texture.anisotropy = 4;
  }

  private dials(g: CanvasRenderingContext2D): void {
    g.fillStyle = '#1b1c1e'; g.fillRect(0, 0, W, H);
    g.textAlign = 'center'; g.textBaseline = 'middle';
    const round = (x: number, y: number, r: number, name: string) => {
      g.fillStyle = '#0a0a0b'; g.beginPath(); g.arc(x, y, r + 7, 0, TAU); g.fill();
      g.strokeStyle = '#3a3b3e'; g.lineWidth = 4; g.stroke();
      g.fillStyle = '#8d8e8a'; g.font = '600 13px Arial, sans-serif'; g.fillText(name, x, y + r * 0.42);
    };
    const scale = (x: number, y: number, r: number, from: number, to: number, n: number, text: (i: number) => string, sub = 5) => {
      g.strokeStyle = g.fillStyle = INK; g.font = '700 17px Arial, sans-serif';
      for (let i = 0; i <= n * sub; i++) { const a = from + ((to - from) * i) / (n * sub), big = i % sub === 0, s = Math.sin(a), c = -Math.cos(a); g.lineWidth = big ? 3 : 1.5; g.beginPath(); g.moveTo(x + s * r, y + c * r); g.lineTo(x + s * (r - (big ? 14 : 8)), y + c * (r - (big ? 14 : 8))); g.stroke(); if (big) g.fillText(text(i / sub), x + s * (r - 27), y + c * (r - 27)); }
    };
    const arc = (x: number, y: number, r: number, a: number, b: number, c: string) => { g.strokeStyle = c; g.lineWidth = 6; g.beginPath(); g.arc(x, y, r, a - Math.PI / 2, b - Math.PI / 2); g.stroke(); };
    round(130, 110, 88, 'КМ/Ч'); scale(130, 110, 88, 0.3, 5.9, 7, (i) => String(i * 50));
    arc(130, 110, 84, SPEED(100), SPEED(270), '#3f9a52'); arc(130, 110, 84, SPEED(270), SPEED(330), '#d8b23a'); arc(130, 110, 84, SPEED(330), SPEED(338), '#cf3a2c');
    round(530, 110, 88, 'ВЫСОТА, М'); scale(530, 110, 88, 0, TAU, 10, (i) => (i < 10 ? String(i) : ''));
    round(130, 312, 80, 'КРЕН'); g.fillStyle = INK; g.fillText('Л', 78, 350); g.fillText('П', 182, 350);
    round(530, 312, 80, 'М/С'); scale(530, 312, 80, -Math.PI / 2 - 2.6, -Math.PI / 2 + 2.6, 4, (i) => String(Math.abs(i * 5 - 10)));
    round(730, 110, 88, 'ОБ/МИН ×100'); scale(730, 110, 88, -2.3, 2.3, 6, (i) => String(i * 5)); arc(730, 110, 84, 1.5, 1.95, '#3f9a52'); arc(730, 110, 84, 2.18, 2.3, '#cf3a2c');
    // Радио и тумблеры: без настоящих марок.
    for (const [y, t] of [[214, '118.30  121.70'], [270, '110.90   7000']] as const) { g.fillStyle = '#101012'; g.fillRect(636, y, 200, 46); g.strokeStyle = '#3a3b3e'; g.lineWidth = 2; g.strokeRect(636, y, 200, 46); g.fillStyle = '#ff9d42'; g.font = '700 24px "Courier New", monospace'; g.fillText(t, 736, y + 25); }
    g.fillStyle = '#101012'; g.fillRect(636, 330, 340, 60);
    ['МАСТЕР', 'НАСОС', 'МАЯК', 'АНО', 'ФАРА'].forEach((t, i) => { const x = 672 + i * 66; g.fillStyle = '#c9c9c4'; g.fillRect(x - 9, 340, 18, 26); g.fillStyle = '#8d8e8a'; g.font = '600 12px Arial, sans-serif'; g.fillText(t, x, 379); });
    g.fillStyle = '#e9e7de'; g.fillRect(866, 40, 118, 44); g.fillStyle = '#17181a'; g.font = '700 22px Arial, sans-serif'; g.fillText(this.name, 925, 63);
  }

  update(p: Dials, zero: number, dt: number): void {
    this.vario += (p.vel.y - this.vario) * Math.min(1, dt * 3);
    if ((this.timer -= dt) > 0) return;
    this.timer = 0.07;
    const { g } = this, needle = (x: number, y: number, a: number, long: number, w: number, c = INK) => { const s = Math.sin(a), q = -Math.cos(a); g.strokeStyle = c; g.lineWidth = w; g.lineCap = 'round'; g.beginPath(); g.moveTo(x - s * long * 0.18, y - q * long * 0.18); g.lineTo(x + s * long, y + q * long); g.stroke(); g.fillStyle = '#2c2d30'; g.beginPath(); g.arc(x, y, 7, 0, TAU); g.fill(); };
    g.drawImage(this.face, 0, 0);
    needle(130, 110, SPEED(p.speed * 3.6), 66, 5);
    const h = Math.max(0, p.pos.y + zero);
    needle(530, 110, ((h % 10000) / 10000) * TAU, 40, 8); needle(530, 110, ((h % 1000) / 1000) * TAU, 68, 4);
    needle(530, 312, -Math.PI / 2 + clamp(this.vario, -10, 10) * 0.26, 58, 5);
    needle(730, 110, -2.3 + p.rpm * 27 * (4.6 / 30), 66, 5);
    // Авиагоризонт.
    g.save(); g.beginPath(); g.arc(330, 110, 88, 0, TAU); g.clip(); g.translate(330, 110); g.rotate(p.bank);
    const shift = clamp(p.pitch, -0.7, 0.7) * 150;
    g.fillStyle = '#3c86c4'; g.fillRect(-140, -300 + shift, 280, 300); g.fillStyle = '#6b4a2b'; g.fillRect(-140, shift, 280, 300);
    g.strokeStyle = INK; g.lineWidth = 3; g.beginPath(); g.moveTo(-140, shift); g.lineTo(140, shift); g.stroke(); g.lineWidth = 2;
    for (let i = -3; i <= 3; i++) if (i) { const y = shift - i * 26, w = i % 2 ? 16 : 32; g.beginPath(); g.moveTo(-w, y); g.lineTo(w, y); g.stroke(); }
    g.restore();
    g.strokeStyle = '#ffc65c'; g.lineWidth = 5; g.beginPath(); g.moveTo(280, 110); g.lineTo(314, 110); g.lineTo(330, 122); g.lineTo(346, 110); g.lineTo(380, 110); g.stroke();
    g.strokeStyle = '#3a3b3e'; g.lineWidth = 8; g.beginPath(); g.arc(330, 110, 91, 0, TAU); g.stroke();
    // Указатель курса: шкала крутится, самолётик стоит.
    g.save(); g.translate(330, 312); g.fillStyle = '#0a0a0b'; g.beginPath(); g.arc(0, 0, 87, 0, TAU); g.fill(); g.strokeStyle = '#3a3b3e'; g.lineWidth = 4; g.stroke();
    g.rotate(-(Math.PI - p.yaw)); g.strokeStyle = g.fillStyle = INK; g.font = '700 18px Arial, sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle';
    for (let i = 0; i < 36; i++) { g.lineWidth = i % 3 ? 1.5 : 3; g.beginPath(); g.moveTo(0, -80); g.lineTo(0, i % 3 ? -72 : -66); g.stroke(); if (i % 3 === 0) g.fillText(['С', '3', '6', 'В', '12', '15', 'Ю', '21', '24', 'З', '30', '33'][i / 3]!, 0, -52); g.rotate(TAU / 36); }
    g.restore();
    g.strokeStyle = '#ffc65c'; g.lineWidth = 4; g.beginPath(); g.moveTo(330, 286); g.lineTo(330, 340); g.moveTo(306, 312); g.lineTo(354, 312); g.moveTo(320, 336); g.lineTo(340, 336); g.stroke();
    // Скольжение: шарик и крен.
    g.save(); g.translate(130, 306); g.rotate(clamp(-p.spin.y * 2.2, -0.7, 0.7)); g.strokeStyle = INK; g.lineWidth = 6; g.beginPath(); g.moveTo(-54, 0); g.lineTo(54, 0); g.moveTo(0, 0); g.lineTo(0, -20); g.stroke(); g.restore();
    this.texture.needsUpdate = true;
  }
}
/** Угол стрелки скорости, км/ч. */
function SPEED(v: number): number { return 0.3 + (clamp(v, 0, 350) / 350) * 5.6; }
