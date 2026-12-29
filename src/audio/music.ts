import { makeRandom } from '../world/math';

/** Музыка трёх станций сочиняется на ходу: здесь только ноты и звуки инструментов, без Web Audio. */
export type Ins = 'dombra' | 'drum' | 'drone' | 'keys' | 'bass' | 'bell' | 'kick' | 'snare' | 'hat' | 'synth' | 'pad' | 'arp' | 'clap';
/** t и len в долях такта по четверти, p — номер ноты MIDI, v — громкость. */
export interface Note { t: number; ins: Ins; p: number; v: number; len: number }
export interface Station { name: string; bpm: number; /** Четвертей в такте. */ beats: number; bar: (n: number) => Note[] }

const RATE = 32000;
export const SAMPLE_RATE = RATE;
export const hz = (p: number): number => 440 * 2 ** ((p - 69) / 12);
/** Записанная высота каждого инструмента: остальные ноты получаются скоростью проигрывания. */
export const BASE: Record<Ins, number> = { dombra: 57, drum: 45, drone: 45, keys: 60, bass: 36, bell: 72, kick: 36, snare: 38, hat: 42, synth: 36, pad: 57, arp: 69, clap: 39 };

/** Звук инструмента на его основной ноте. */
export function sample(ins: Ins): Float32Array<ArrayBuffer> {
  const rnd = makeRandom(ins.length * 97 + ins.charCodeAt(0)), f = hz(BASE[ins]), noise = () => rnd() * 2 - 1;
  const make = (sec: number, fn: (t: number, i: number) => number) => { const o = new Float32Array(Math.floor(sec * RATE)); let top = 1e-6; for (let i = 0; i < o.length; i++) { o[i] = fn(i / RATE, i); top = Math.max(top, Math.abs(o[i]!)); } const end = Math.min(o.length, 400); for (let i = 0; i < o.length; i++) o[i] = (o[i]! / top) * Math.min(1, (o.length - i) / end); return o; };
  const wave = (t: number, q: number) => { const x = (t * q) % 1; return 2 * x - 1; };
  switch (ins) {
    case 'dombra': {
      // Щипок нейлоновой струны: короткий шум бегает по кольцу и глохнет, корпус добавляет низ.
      const n = Math.round(RATE / f), ring = new Float32Array(n);
      let y = 0;
      for (let i = 0; i < n; i++) { y += (noise() - y) * 0.55; ring[i] = y; }
      const pick = Math.round(n * 0.18), src = ring.slice();
      for (let i = 0; i < n; i++) ring[i] = src[i]! - src[(i + pick) % n]! * 0.8;
      let k = 0, body = 0, body2 = 0;
      return make(1.6, (t) => { const a = ring[k]!, b = ring[(k + 1) % n]!; ring[k] = (a * 0.52 + b * 0.48) * 0.9945; k = (k + 1) % n; body += (a - body) * 0.09; body2 += (body - body2) * 0.09; return a * 0.8 + (body - body2) * 2.4 + noise() * Math.exp(-t * 420) * 0.25; });
    }
    case 'drum': return make(0.5, (t) => Math.sin(2 * Math.PI * (78 * t + 26 * (1 - Math.exp(-t * 30)))) * Math.exp(-t * 9) + noise() * Math.exp(-t * 90) * 0.22);
    case 'drone': { let y = 0; return make(4, (t) => { const v = wave(t, f * (1 + 0.003 * Math.sin(t * 5.2 * 2 * Math.PI))) + wave(t, f * 1.004) * 0.6; y += (v - y) * 0.13; return y * Math.min(1, t * 2.5) * Math.min(1, (4 - t) * 1.4); }); }
    case 'keys': return make(2.8, (t) => { const m = Math.sin(2 * Math.PI * f * 1.001 * t) * 1.5 * Math.exp(-t * 3.2) + Math.sin(2 * Math.PI * f * 14 * t) * 0.18 * Math.exp(-t * 26); return Math.sin(2 * Math.PI * f * t + m) * Math.exp(-t * 1.7) * (1 + 0.14 * Math.sin(2 * Math.PI * 4.6 * t)) * Math.min(1, t * 260); });
    case 'bass': return make(1.4, (t) => (Math.sin(2 * Math.PI * f * t) + 0.32 * Math.sin(4 * Math.PI * f * t) + 0.1 * Math.sin(6 * Math.PI * f * t)) * Math.exp(-t * 2.1) * Math.min(1, t * 160));
    case 'bell': return make(2.2, (t) => (Math.sin(2 * Math.PI * f * t) + 0.35 * Math.sin(2 * Math.PI * f * 2.76 * t) * Math.exp(-t * 5) + 0.15 * Math.sin(2 * Math.PI * f * 5.4 * t) * Math.exp(-t * 12)) * Math.exp(-t * 2.4) * Math.min(1, t * 400));
    case 'kick': return make(0.42, (t) => Math.sin(2 * Math.PI * (46 * t + 5.2 * (1 - Math.exp(-t * 34)))) * Math.exp(-t * 8.5) + noise() * Math.exp(-t * 300) * 0.3);
    case 'snare': { let y = 0; return make(0.3, (t) => { const n = noise(); y += (n - y) * 0.35; return (n - y * 0.7) * Math.exp(-t * 17) + Math.sin(2 * Math.PI * 186 * t) * Math.exp(-t * 26) * 0.8; }); }
    case 'hat': { let y = 0; return make(0.12, (t) => { const n = noise(); y += (n - y) * 0.7; return (n - y) * Math.exp(-t * 55); }); }
    case 'clap': { let y = 0; return make(0.3, (t) => { const n = noise(); y += (n - y) * 0.3; const e = [0, 0.011, 0.023].reduce((s, d) => s + (t >= d ? Math.exp(-(t - d) * 160) : 0), 0) + (t > 0.03 ? Math.exp(-(t - 0.03) * 17) * 0.8 : 0); return (n - y) * e; }); }
    case 'synth': { let a = 0, b = 0; return make(0.6, (t) => { const v = wave(t, f) + wave(t, f * 1.006) * 0.8 + (wave(t, f / 2) > 0 ? 0.5 : -0.5), k = 0.05 + 0.3 * Math.exp(-t * 11); a += (v - a) * k; b += (a - b) * k; return b * Math.exp(-t * 3.2) * Math.min(1, t * 300); }); }
    case 'pad': { let a = 0, b = 0; return make(4.4, (t) => { let v = 0; for (const d of [-0.007, -0.002, 0.003, 0.008]) v += wave(t + d * 3, f * (1 + d)); const k = 0.055 + 0.03 * Math.sin(t * 1.3); a += (v - a) * k; b += (a - b) * k; return b * Math.min(1, t * 1.3) * Math.min(1, (4.4 - t) * 0.9); }); }
    case 'arp': { let a = 0; return make(0.5, (t) => { const v = (wave(t, f) > -0.2 ? 0.8 : -0.8) + wave(t, f * 1.004) * 0.5; a += (v - a) * (0.12 + 0.4 * Math.exp(-t * 14)); return a * Math.exp(-t * 8.5) * Math.min(1, t * 500); }); }
  }
}

const NATURAL = [0, 2, 3, 5, 7, 8, 10], DORIAN = [0, 2, 3, 5, 7, 9, 10], MIXO = [0, 2, 4, 5, 7, 9, 10];
const step = (scale: readonly number[], i: number): number => scale[((i % 7) + 7) % 7]! + 12 * Math.floor(i / 7);

/** Мотив: случайная прогулка по ладу, которая кончается на устое. */
function motif(rnd: () => number, n: number, from: number, wide: number): number[] {
  const out = [from];
  for (let i = 1; i < n; i++) { const r = rnd(), d = r < 0.3 ? 1 : r < 0.6 ? -1 : r < 0.72 ? 2 : r < 0.84 ? -2 : r < 0.93 ? 0 : 4; out.push(Math.max(-2, Math.min(wide, out[i - 1]! + d))); }
  return out;
}

/** Домбра: две струны, правая рука скачет «та, та-та», мелодия поднимается к кульминации и возвращается. */
function steppe(n: number): Note[] {
  const piece = Math.floor(n / 48), at = n % 48, own = makeRandom(piece * 173 + 11), scale = own() < 0.5 ? DORIAN : own() < 0.6 ? MIXO : NATURAL, root = 50 + Math.floor(own() * 4), out: Note[] = [];
  const part = Math.floor(at / 8), lift = [0, 0, 4, 7, 4, 0][part]!, r = makeRandom(piece * 173 + [1, 1, 2, 3, 2, 1][part]! * 31 + (at % 4 < 2 ? at % 2 : 2 + (at % 2)) * 7), hits = part === 3 ? [0, 0.5, 0.75, 1, 1.25, 1.5, 1.75] : r() < 0.5 ? [0, 0.5, 0.75, 1, 1.5, 1.75] : [0, 0.25, 0.5, 1, 1.5, 1.75];
  const line = motif(r, hits.length, lift + (at % 4 === 3 ? 0 : Math.floor(r() * 3)), lift + 6);
  if (at % 8 === 7) line[line.length - 1] = lift; if (at === 47) line.fill(0);
  hits.forEach((t, i) => {
    const strong = t % 1 === 0, v = strong ? 1 : t % 0.5 === 0 ? 0.74 : 0.56;
    out.push({ t: t + 0.022, ins: 'dombra', p: root + 5 + step(scale, line[i]!), v, len: 1.1 }, { t, ins: 'dombra', p: root + (part === 2 || part === 4 ? 5 : 0), v: v * 0.62, len: 1 });
  });
  if (at >= 8 && at < 46) { out.push({ t: 0, ins: 'drum', p: 45, v: 0.8, len: 1 }, { t: 1, ins: 'drum', p: 50, v: 0.5, len: 1 }); if (part >= 2) out.push({ t: 1.5, ins: 'drum', p: 53, v: 0.36, len: 1 }, { t: 0.75, ins: 'drum', p: 55, v: 0.24, len: 1 }); }
  if (at % 4 === 0) out.push({ t: 0, ins: 'drone', p: root - 12 + (part === 2 ? 5 : 0), v: 0.42, len: 8 }, { t: 0, ins: 'drone', p: root - 5, v: 0.24, len: 8 });
  return out;
}

const CHORDS: readonly (readonly (readonly [number, readonly number[]])[])[] = [
  [[2, [0, 3, 7, 10, 14]], [7, [0, 4, 10, 14]], [0, [0, 4, 7, 11]], [9, [0, 3, 7, 10]]],
  [[9, [0, 3, 7, 10]], [2, [0, 3, 7, 10, 14]], [5, [0, 4, 7, 11]], [4, [0, 4, 7, 10]]],
  [[5, [0, 4, 7, 11]], [4, [0, 3, 7, 10]], [2, [0, 3, 7, 10]], [7, [0, 4, 10, 14]]],
];
/** Ночной город: мягкие клавиши, ленивые барабаны, редкие колокольчики. */
function midnight(n: number): Note[] {
  const piece = Math.floor(n / 40), at = n % 40, own = makeRandom(piece * 331 + 5), key = 57 + Math.floor(own() * 6) - 12, prog = CHORDS[Math.floor(own() * CHORDS.length)]!, r = makeRandom(piece * 331 + (at % 8) * 13 + 2), out: Note[] = [];
  const [deg, tones] = prog[at % 4]!, root = key + ((deg + 5) % 12) - 5, swing = 0.17, beat = at >= 4 && at < 36, late = 0.02;
  tones.forEach((d, i) => { out.push({ t: 0.01 * i, ins: 'keys', p: root + 12 + d, v: 0.5 - i * 0.035, len: 4 }); if (at % 2) out.push({ t: 2.5 + swing + 0.008 * i, ins: 'keys', p: root + 12 + d, v: 0.27, len: 1.4 }); });
  if (at >= 2) out.push({ t: 0, ins: 'bass', p: root - 12, v: 0.8, len: 1.7 }, { t: 2.5 + swing, ins: 'bass', p: root - 12 + (r() < 0.5 ? 7 : 0), v: 0.6, len: 1.1 });
  if (beat) {
    out.push({ t: 0, ins: 'kick', p: 36, v: 0.85, len: 1 }, { t: 2.5 + swing, ins: 'kick', p: 36, v: 0.62, len: 1 }, { t: 1 + late, ins: 'snare', p: 38, v: 0.42, len: 1 }, { t: 3 + late, ins: 'snare', p: 38, v: 0.46, len: 1 });
    for (let i = 0; i < 8; i++) out.push({ t: i / 2 + (i % 2 ? swing : 0), ins: 'hat', p: 42, v: (i % 2 ? 0.13 : 0.2) + own() * 0.03, len: 0.2 });
    if (at % 4 === 3) out.push({ t: 3.5 + swing, ins: 'kick', p: 36, v: 0.4, len: 1 });
  }
  if (at >= 8 && at % 8 < 6 && at < 38) {
    const penta = [0, 2, 4, 7, 9], line = motif(r, 5, 2 + Math.floor(r() * 3), 8);
    [0.5, 1, 1.75, 2.5, 3.25].forEach((t, i) => { if (r() < 0.62) out.push({ t: t + (t % 1 ? swing * 0.6 : 0), ins: 'bell', p: key + 17 + penta[((line[i]! % 5) + 5) % 5]! + 12 * Math.floor(line[i]! / 5), v: 0.2 + r() * 0.08, len: 1.5 }); });
  }
  return out;
}

/** Быстрая электроника: прямая бочка, пульсирующий бас, арпеджио с нарастанием и провалом. */
function fifth(n: number): Note[] {
  const piece = Math.floor(n / 64), at = n % 64, own = makeRandom(piece * 577 + 3), key = 45 + Math.floor(own() * 6), prog = [[0, 5, 2, 6], [0, 3, 5, 4], [0, 6, 5, 6], [5, 6, 0, 0]][Math.floor(own() * 4)]!, out: Note[] = [];
  const deg = prog[Math.floor(at / 2) % 4]!, root = key + step(NATURAL, deg) - (step(NATURAL, deg) > 7 ? 12 : 0), chord = [0, 2, 4].map((i) => key + step(NATURAL, deg + i)), part = Math.floor(at / 8), calm = part === 4, full = part >= 2 && !calm, shape = makeRandom(piece * 577 + 91), order = Array.from({ length: 16 }, () => Math.floor(shape() * 4));
  if (part > 0 && !calm) for (let b = 0; b < 4; b++) { out.push({ t: b, ins: 'kick', p: 36, v: 0.95, len: 1 }); out.push({ t: b + 0.5, ins: 'hat', p: 42, v: 0.32, len: 0.2 }); if (b % 2) out.push({ t: b, ins: 'clap', p: 39, v: 0.42, len: 0.4 }); }
  if (full) for (let i = 0; i < 16; i++) if (i % 4 !== 0) out.push({ t: i / 4, ins: 'hat', p: 45, v: 0.1, len: 0.1 });
  if (!calm || at % 8 > 3) for (let i = 0; i < 16; i++) if (i % 4 || part === 0) out.push({ t: i / 4, ins: 'synth', p: root - 12 + (i % 8 === 7 ? 12 : 0), v: (i % 4 === 2 ? 0.62 : 0.44) * (part === 0 ? 0.7 : 1), len: 0.32 });
  if (part >= 1) for (let i = 0; i < 16; i++) { const k = order[i]!, v = (0.1 + 0.1 * ((at % 8) / 8)) * (calm ? 1.3 : 1); if (k < 3 || i % 2 === 0) out.push({ t: i / 4, ins: 'arp', p: chord[k % 3]! + 24 + (i % 8 > 5 && chord[k % 3]! < 60 ? 12 : 0), v, len: 0.4 }); }
  if (at % 2 === 0) for (const p of chord) out.push({ t: 0, ins: 'pad', p: p + 12, v: calm ? 0.24 : 0.13, len: 8 });
  if (part === 3 || part >= 5) { const r = makeRandom(piece * 577 + (at % 4) * 17), line = motif(r, 6, 4 + Math.floor(r() * 3), 11); [0, 0.75, 1.5, 2.25, 3, 3.5].forEach((t, i) => { if (r() < 0.8) out.push({ t, ins: 'bell', p: key + 24 + step(NATURAL, line[i]!), v: 0.22, len: 1 }); }); }
  if (at % 8 === 7) for (let i = 0; i < 8; i++) out.push({ t: 2 + i / 4, ins: 'snare', p: 38 + i / 2, v: 0.1 + i * 0.035, len: 0.3 });
  return out;
}

export const MUSIC: readonly Station[] = [
  { name: 'Степной ветер', bpm: 132, beats: 2, bar: steppe },
  { name: 'Арбат после полуночи', bpm: 76, beats: 4, bar: midnight },
  { name: 'Пятая передача', bpm: 126, beats: 4, bar: fifth },
];
