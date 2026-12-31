import { CONFIG } from '../config';
import { makeRandom } from '../world/math';

export const CUES = ['hover', 'pick', 'turn', 'open', 'back', 'go', 'buy', 'no', 'warn'] as const;
export type Cue = (typeof CUES)[number];

/** Щипок: когда, с, высота, Гц, за сколько затихает, с, сила. */
type Pluck = readonly [at: number, tone: number, fade: number, power: number];
// Тона из одного ряда (соль, ре, ля), поэтому звуки не спорят, если идут подряд. Строй домбры: ре и соль.
const G3 = 196, A3 = 220, D4 = 293.7, G4 = 392, A4 = 440, D5 = 587.3;
const SCORE: Record<Cue, readonly Pluck[]> = {
  hover: [[0, D5, 0.035, 1]],
  pick: [[0, G4, 0.09, 1]],
  turn: [[0, D4, 0.11, 1]],
  open: [[0, G3, 0.3, 0.8], [0.05, D4, 0.34, 1]],
  back: [[0, D4, 0.2, 1], [0.05, G3, 0.26, 0.8]],
  go: [[0, G3, 0.4, 0.8], [0.055, D4, 0.45, 0.9], [0.11, G4, 0.55, 1]],
  buy: [[0, D4, 0.3, 0.8], [0.07, A4, 0.35, 0.9], [0.14, D5, 0.6, 1]],
  no: [[0, A3, 0.07, 1], [0.1, G3, 0.09, 1]],
  warn: [[0, G3 / 2, 0.35, 1], [0.012, 103.8, 0.35, 0.6]],
};

/**
 * Звук меню: приглушённая струна и стук по дереву (способ Карплуса и Стронга). Функция чистая, проверяется без браузера.
 * Начало и конец сведены к нулю, чтобы не щёлкало.
 */
export function renderCue(cue: Cue, rate: number): Float32Array<ArrayBuffer> {
  const score = SCORE[cue], rnd = makeRandom(7 + CUES.indexOf(cue));
  const n = Math.ceil(Math.max(...score.map(([at, , fade]) => at + fade * 1.6)) * rate), out = new Float32Array(n);
  for (const [at, tone, fade, power] of score) {
    const start = Math.round(at * rate), size = rate / tone, len = Math.ceil(size) + 2, line = new Float32Array(len);
    // Мягкий щипок подушечкой пальца: шум без верхов.
    // Второй проход по кругу сглаживает и стык петли.
    for (let i = 0; i < len; i++) line[i] = rnd() * 2 - 1;
    for (let pass = 0; pass < 2; pass++) for (let i = 0, soft = line[len - 1]!; i < 2 * len; i++) { soft += (line[i % len]! - soft) * 0.2; if (i >= len) line[i - len] = soft; }
    // Усреднение соседей задерживает на полшага, поэтому линия на полшага короче.
    const back = size - 0.5, keep = Math.exp(-6.9 / (fade * tone)), whole = Math.floor(back), part = back - whole;
    for (let i = 0; i + start < n; i++) {
      const at0 = (((i - whole) % len) + len) % len, at1 = (at0 - 1 + len) % len, at2 = (at0 - 2 + len) % len;
      const a = line[at0]! * (1 - part) + line[at1]! * part, b = line[at1]! * (1 - part) + line[at2]! * part;
      const v = keep * 0.5 * (a + b), t = i / rate;
      line[i % len] = v;
      out[start + i]! += power * (v + 0.05 * Math.sin(2 * Math.PI * tone * 0.5 * t) * Math.exp(-t * 60)) * Math.min(1, t * 700);
    }
  }
  let peak = 1e-6;
  const tail = Math.round(n * 0.2);
  for (let i = 0; i < n; i++) { if (n - 1 - i < tail) out[i]! *= (n - 1 - i) / tail; peak = Math.max(peak, Math.abs(out[i]!)); }
  const level = CONFIG.audio.cues[cue] / peak;
  for (let i = 0; i < n; i++) out[i]! *= level;
  return out;
}
