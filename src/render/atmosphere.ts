/** Рассеяние света в воздухе: по высоте солнца даёт цвет неба, прямого света и дымки. Чистая математика, без Three.js. */
type V3 = [number, number, number];
const R0 = 6360e3, R1 = 6460e3, HR = 8000, HM = 1300, EYE = 300;
/** Рассеяние воздухом, пылью и поглощение озоном: красный, зелёный, синий. Воздух над Алматы слегка пыльный. */
const BR: V3 = [5.8e-6, 13.5e-6, 33.1e-6], BM = 26e-6, BO: V3 = [0.65e-6, 1.881e-6, 0.085e-6];
const G = 0.78, SUN = 12;
const TW = 64, TH = 24;
export const SKY_W = 48, SKY_H = 40;

const ozone = (h: number) => Math.max(0, 1 - Math.abs(h - 25e3) / 15e3);
const toTop = (r: number, mu: number) => -r * mu + Math.sqrt(Math.max(0, r * r * (mu * mu - 1) + R1 * R1));
const hitsGround = (r: number, mu: number) => mu < 0 && r * r * (mu * mu - 1) + R0 * R0 > 0;

/** Доля света, дошедшая из космоса до высоты под углом: считается один раз. */
const table = (() => {
  const t = new Float32Array(TW * TH * 3);
  for (let j = 0; j < TH; j++) for (let i = 0; i < TW; i++) {
    const r = R0 + 60e3 * (j / (TH - 1)) ** 2 + 1, mu = -0.25 + 1.25 * (i / (TW - 1)) ** 1.5;
    const len = toTop(r, mu), n = 48;
    let a = 0, b = 0, c = 0;
    for (let s = 0; s < n; s++) {
      const d = len * ((s + 0.5) / n) ** 1.6, w = len * (((s + 1) / n) ** 1.6 - (s / n) ** 1.6);
      const h = Math.max(-2000, Math.sqrt(r * r + d * d + 2 * r * d * mu) - R0);
      a += Math.exp(-h / HR) * w; b += Math.exp(-h / HM) * w; c += ozone(h) * w;
    }
    // Земля закрывает солнце не резко: у диска есть размер.
    const dip = -Math.sqrt(Math.max(0, 1 - (R0 / r) ** 2)), vis = Math.min(1, Math.max(0, (mu - dip) / 0.012 + 0.5));
    for (let k = 0; k < 3; k++) t[(j * TW + i) * 3 + k] = vis * Math.exp(-(BR[k]! * a + BM * 1.1 * b + BO[k]! * c));
  }
  return t;
})();
function transmit(h: number, mu: number, out: V3): V3 {
  const y = Math.min(TH - 1.001, Math.sqrt(Math.max(0, h) / 60e3) * (TH - 1)), x = Math.min(TW - 1.001, Math.pow(Math.max(0, (mu + 0.25) / 1.25), 1 / 1.5) * (TW - 1));
  const i = Math.floor(x), j = Math.floor(y), a = x - i, b = y - j, o = (j * TW + i) * 3, p = o + TW * 3;
  for (let k = 0; k < 3; k++) out[k] = (table[o + k]! * (1 - a) + table[o + 3 + k]! * a) * (1 - b) + (table[p + k]! * (1 - a) + table[p + 3 + k]! * a) * b;
  return out;
}

const T: V3 = [0, 0, 0];
/** Цвет неба: el — высота над горизонтом, az — угол от солнца, оба в радианах; sy — синус высоты солнца. */
export function skyColor(el: number, az: number, sy: number, out: V3): V3 {
  const r = R0 + EYE, mu = Math.sin(el), cs = Math.sqrt(1 - sy * sy);
  const cos = Math.cos(el) * Math.cos(az) * cs + mu * sy;
  const len = hitsGround(r, mu) ? -r * mu - Math.sqrt(Math.max(0, r * r * (mu * mu - 1) + R0 * R0)) : toTop(r, mu);
  const pr = 0.0596831 * (1 + cos * cos), pm = (0.1193662 * (1 - G * G) * (1 + cos * cos)) / ((2 + G * G) * Math.pow(1 + G * G - 2 * G * cos, 1.5));
  out[0] = out[1] = out[2] = 0;
  let a = 0, b = 0, c = 0;
  const n = 20;
  for (let s = 0; s < n; s++) {
    const d = len * ((s + 0.5) / n) ** 2, w = len * (((s + 1) / n) ** 2 - (s / n) ** 2);
    const q = Math.sqrt(r * r + d * d + 2 * r * d * mu), h = Math.max(0, q - R0);
    const dr = Math.exp(-h / HR) * w, dm = Math.exp(-h / HM) * w;
    a += dr / 2; b += dm / 2; c += ozone(h) * w * 0.5;
    transmit(h, (r * sy + d * cos) / q, T);
    // Многократное рассеяние: слабый ровный свет со всех сторон.
    for (let k = 0; k < 3; k++) {
      const att = Math.exp(-(BR[k]! * a + BM * 1.1 * b + BO[k]! * c));
      const day = Math.max(0, sy + 0.12) * 0.055;
      out[k]! += SUN * att * (T[k]! * (BR[k]! * dr * pr + BM * dm * pm) + day * (BR[k]! * dr + BM * dm * 0.7));
    }
    a += dr / 2; b += dm / 2; c += ozone(h) * w * 0.5;
  }
  // У горизонта свет рассеян много раз и белеет, зеленоватый оттенок одной встречи с пылью уходит.
  out[1] *= 0.95;
  const white = 0.42 * Math.exp(-el * 4.5), l = out[0] * 0.25 + out[1] * 0.6 + out[2] * 0.15;
  out[0] += (l * 0.95 - out[0]) * white; out[1] += (l * 0.97 - out[1]) * white; out[2] += (l * 1.08 - out[2]) * white;
  return out;
}
/** Цвет прямого солнечного света у земли. */
export const sunColor = (sy: number, out: V3): V3 => transmit(EYE, sy, out);

/** Высота над горизонтом для строки таблицы: у горизонта строки гуще. */
export const rowElevation = (j: number) => { const v = j / (SKY_H - 1); return (v * v * Math.PI) / 2; };
