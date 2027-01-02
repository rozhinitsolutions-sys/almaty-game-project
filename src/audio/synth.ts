import { clamp, makeRandom } from '../world/math';

/** Характер мотора: цилиндры, неровность вспышек, длина выпуска в метрах, сколько хрипа и впуска. */
export interface EngineVoice { cylinders: number; uneven: number; pipe: number; rasp: number; intake: number; /** Яркость выхлопа, 0..1. */ open: number; /** Электромотор: вместо вспышек гул обмоток и свист инвертора. */ electric?: number }
type Buf = Float32Array<ArrayBuffer>;

/** Приводит звук к заданной громкости без постоянной составляющей. */
function level(buf: Buf, to: number): Buf {
  let mean = 0, peak = 1e-6;
  for (const v of buf) mean += v;
  mean /= buf.length;
  for (let i = 0; i < buf.length; i++) { buf[i]! -= mean; peak = Math.max(peak, Math.abs(buf[i]!)); }
  for (let i = 0; i < buf.length; i++) buf[i] = (buf[i]! / peak) * to;
  return buf;
}

/**
 * Петля мотора. Каждая вспышка — толчок газа в свой патрубок, дальше выпускная труба: волна ходит по ней,
 * отражается от открытого конца и глохнет в глушителе. Первый круг разгоняет трубу, второй пишется:
 * поэтому стык не слышен. Функция чистая, проверяется без браузера.
 */
export function renderEngine(voice: EngineVoice, rpm: number, load: number, rate: number): Buf {
  if (voice.electric) return renderHum(voice, rpm, load, rate);
  const cycle = 120 / rpm, cycles = Math.max(4, Math.round(1.1 / cycle)), n = Math.round(cycles * cycle * rate), C = voice.cylinders, shots = cycles * C;
  const rnd = makeRandom(Math.round(rpm) * 7 + C + (load > 0.5 ? 1 : 0)), push = new Float32Array(n), noise = new Float32Array(n), out = new Float32Array(n);
  // Толчки: быстрый подъём, спад и короткое разрежение, сила у каждого цилиндра своя.
  const own = Array.from({ length: C }, (_, c) => 1 - voice.uneven * 0.5 * rnd() - (c % 2) * voice.uneven * 0.3), late = Array.from({ length: C }, () => (rnd() * 0.35 + 0.1) * 0.004);
  const wide = clamp(cycle / C * 1.5, 0.0035, 0.016);
  for (let f = 0; f < shots; f++) {
    const c = f % C, power = own[c]! * (0.94 + rnd() * 0.12 * (1 + (1 - load))), start = (f / shots) * n + (late[c]! + (rnd() - 0.5) * 0.0004 + voice.uneven * (c % 4 === 1 ? 0.0012 : 0)) * rate;
    for (let i = 0, len = Math.round(wide * 3 * rate); i < len; i++) {
      const t = i / rate, x = t / wide, v = x < 0.12 ? x / 0.12 : Math.exp(-(x - 0.12) * 3.2) - 0.16 * Math.exp(-((x - 1.35) ** 2) * 9);
      push[(Math.round(start) + i) % n]! += v * power;
    }
  }
  for (let i = 0; i < n; i++) noise[i] = rnd() * 2 - 1;
  const whole = (m: number) => Math.max(2, Math.round((m / 480) * rate)), A = whole(voice.pipe), B = whole(voice.pipe * 0.37), D = whole(0.34);
  const pipe = new Float32Array(A), side = new Float32Array(B), box = new Float32Array(D);
  let pa = 0, pb = 0, pd = 0, la = 0, lb = 0, ld = 0, air = 0, air2 = 0, soft = 0, dull = 0, was = 0, deep = 0;
  const bright = clamp((0.1 + voice.open * 0.34 + load * 0.16) * (44100 / rate), 0.05, 0.8), hiss = (0.1 + load * 0.34) * voice.rasp, suck = voice.intake * load;
  for (let i = 0; i < 2 * n; i++) {
    const k = i % n, p = push[k]!, gas = Math.max(0, p);
    // Газ шумит, только пока летит.
    air += (noise[k]! - air) * 0.42; const turb = air * gas * hiss * 1.6, x = p * (0.55 + load * 0.45) + turb;
    const ra = pipe[pa]!, rb = side[pb]!, rd = box[pd]!;
    la += (ra - la) * 0.55; lb += (rb - lb) * 0.5; ld += (rd - ld) * 0.38;
    pipe[pa] = x - la * 0.66; side[pb] = x - lb * 0.52; const mid = ra * 0.62 + rb * 0.38 + x * 0.22; box[pd] = mid + ld * 0.34;
    if (++pa === A) pa = 0; if (++pb === B) pb = 0; if (++pd === D) pd = 0;
    const tail = mid * 0.72 + rd * 0.4; soft += (tail - soft) * bright; dull += (soft - dull) * 0.012;
    // Впуск рычит на полном газу, клапаны и ремни еле слышны.
    air2 += (noise[(k * 3) % n]! - air2) * 0.09; const roar = air2 * (0.35 + push[(k + Math.round(wide * 0.8 * rate)) % n]!) * suck * 0.9;
    const v = Math.tanh((soft - dull) * (1.05 + load * 0.9)) + roar, click = (p - was) * 0.05 + noise[k]! * 0.006; was = p;
    // Низ приглушён, середина поднята: иначе на динамиках ноутбука мотора почти не слышно.
    const z = v + click; deep += (z - deep) * (1 - Math.exp((-2 * Math.PI * 260) / rate));
    if (i >= n) out[k] = deep * 0.5 + (z - deep) * 1.7;
  }
  return level(out, 0.8);
}

/** Петля электромотора: кратные частоты вала, шестерни редуктора и тихий шум. Все тона укладываются в петлю целое число раз. */
function renderHum(voice: EngineVoice, rpm: number, load: number, rate: number): Buf {
  const n = Math.round(rate * 1.2), out = new Float32Array(n), rnd = makeRandom(Math.round(rpm) + 31), turn = Math.max(1, Math.round((rpm / 60) * 1.2));
  // Вал крутится до 260 раз в секунду: слышны полюса мотора, зубья и слабая несущая выше.
  const tones = [[1, 0.3], [2, 0.22], [4, 0.26 + load * 0.2], [6, 0.12], [voice.pipe > 1.2 ? 9 : 11, 0.1 + load * 0.16], [voice.pipe > 1.2 ? 14 : 17, 0.05 + load * 0.07]] as const;
  let low = 0, air = 0;
  for (const [k, a] of tones) { const f = turn * k; if (f / 1.2 > rate * 0.3) continue; const w = (Math.PI * 2 * f) / n, p = rnd() * 6.28, slow = Math.PI * 2 / n; for (let i = 0; i < n; i++) out[i]! += Math.sin(w * i + p + 0.35 * Math.sin(slow * i * 3)) * a; }
  // Шум дороги в редукторе: начало и конец петли сшиты.
  const hiss = new Float32Array(n); for (let i = 0; i < n * 2; i++) { const v = makeNoise(rnd); low += (v - low) * 0.2; air += (low - air) * 0.03; if (i >= n) hiss[i - n] = low - air; }
  const seam = Math.round(rate * 0.05); for (let i = 0; i < seam; i++) { const k = i / seam; hiss[i] = hiss[i]! * k + hiss[n - seam + i]! * (1 - k); }
  for (let i = 0; i < n - seam; i++) out[i]! += hiss[i]! * 0.22; for (let i = n - seam; i < n; i++) out[i]! += hiss[i]! * 0.22;
  return level(out, 0.36 + load * 0.16);
}
const makeNoise = (rnd: () => number): number => rnd() * 2 - 1;

/** Обороты петель — доли красной черты: у каждого мотора свои. */
export const ENGINE_STEPS = [0.14, 0.26, 0.42, 0.66, 0.95] as const;

/** Громкость каждой петли: соседние по оборотам плавно перетекают, мощность постоянна. k — доля красной черты. */
export function loopWeights(k: number, out: Float32Array): void {
  const L = ENGINE_STEPS;
  out.fill(0);
  if (k <= L[0]) { out[0] = 1; return; }
  if (k >= L[L.length - 1]!) { out[L.length - 1] = 1; return; }
  for (let i = 0; i < L.length - 1; i++) {
    if (k > L[i + 1]!) continue;
    const t = clamp(Math.log(k / L[i]!) / Math.log(L[i + 1]! / L[i]!), 0, 1);
    out[i] = Math.cos((t * Math.PI) / 2);
    out[i + 1] = Math.sin((t * Math.PI) / 2);
    return;
  }
}

/** Плавная случайная кривая, которая замыкается: n отсчётов, points узлов. */
function wander(n: number, points: number, rnd: () => number): (i: number) => number {
  const v = Array.from({ length: points }, () => rnd() * 2 - 1);
  return (i) => { const u = (i / n) * points, k = Math.floor(u), f = u - k, s = f * f * (3 - 2 * f); return v[k % points]! * (1 - s) + v[(k + 1) % points]! * s; };
}

/** Визг шины: резина цепляется и срывается много раз в секунду, высота плавает, поверх — шорох. Петля две секунды. */
export function renderSqueal(rate: number): Buf {
  const n = rate * 2, out = new Float32Array(n), rnd = makeRandom(77);
  for (const [base, power, drift] of [[642, 1, 0.035], [655, 0.8, 0.05], [958, 0.5, 0.04], [1310, 0.22, 0.05]] as const) {
    const bend = wander(n, 22, rnd), loud = wander(n, 34, rnd);
    let turns = 0; const step = new Float32Array(n);
    for (let i = 0; i < n; i++) { step[i] = (base * (1 + bend(i) * drift)) / rate; turns += step[i]!; }
    // Целое число колебаний на петлю: стык не щёлкает.
    const fit = Math.round(turns) / turns; let ph = 0;
    for (let i = 0; i < n; i++) { ph += step[i]! * fit; const s = Math.sin(ph * 2 * Math.PI); out[i]! += power * (0.62 + 0.38 * loud(i)) * (Math.tanh(s * 2.2) * 0.6 + s * 0.4); }
  }
  let a = 0, b = 0; const grit = Float32Array.from({ length: n }, () => rnd() * 2 - 1);
  for (let i = 0; i < 2 * n; i++) { const x = grit[i % n]!; a += (x - a) * 0.3; b += (a - b) * 0.05; if (i >= n) out[i - n]! += (a - b) * 1.5; }
  return level(out, 0.8);
}

/** Качение по асфальту: низкий гул протектора и зернистый шорох. Петля три секунды. */
export function renderRoll(rate: number): Buf {
  const n = rate * 3, out = new Float32Array(n), rnd = makeRandom(31), x = Float32Array.from({ length: n }, () => rnd() * 2 - 1), heave = wander(n, 19, rnd);
  let a = 0, b = 0, c = 0, d = 0;
  for (let i = 0; i < 2 * n; i++) { const v = x[i % n]!; a += (v - a) * 0.11; b += (a - b) * 0.11; c += (b - c) * 0.006; d += (v - d) * 0.5; if (i >= n) out[i - n] = (b - c) * (2.6 + heave(i - n) * 0.5) + (v - d) * 0.05; }
  return level(out, 0.8);
}

/** Удар машины: глухой толчок, мнущийся металл, звон панелей, при сильном — стекло. size 0..1. */
export function renderCrash(size: number, seed: number, rate: number): Buf {
  const long = 0.35 + size * 1.1, n = Math.round(long * rate), out = new Float32Array(n), rnd = makeRandom(seed * 131 + 5), TAU = Math.PI * 2;
  for (let i = 0; i < n; i++) { const t = i / rate; out[i] = Math.sin(TAU * (48 * t + 3.2 * (1 - Math.exp(-t * 32)))) * Math.exp(-t * (15 - size * 6)) * 0.9; }
  // Складки мнутся пачкой коротких тресков, всё реже и тише.
  for (let k = 0, m = Math.round(5 + size * 26); k < m; k++) {
    const at = Math.round((rnd() ** 2.2) * 0.3 * (0.35 + size) * rate), power = (0.3 + rnd() * 0.7) * (1 - 0.6 * (k / m)), fall = 60 + rnd() * 160, cut = 0.1 + rnd() * 0.4; let y = 0;
    for (let i = 0; i + at < n && i < rate * 0.09; i++) { y += (rnd() * 2 - 1 - y) * cut; out[at + i]! += y * power * Math.exp((-i / rate) * fall) * 1.5; }
  }
  // Панели кузова: негармонические тона.
  for (let k = 0; k < 11; k++) { const f = 150 * 1.31 ** k * (0.93 + rnd() * 0.14), at = Math.round(rnd() * 0.02 * rate), fall = 9 + k * 2.6 + rnd() * 5, power = (0.16 + size * 0.1) / (1 + k * 0.28), ph = rnd() * TAU; for (let i = 0; i + at < n; i++) { const t = i / rate; out[at + i]! += Math.sin(TAU * f * t + ph) * Math.exp(-t * fall) * power * Math.min(1, t * 900); } }
  if (size > 0.6) for (let k = 0; k < 46; k++) { const at = Math.round((0.03 + rnd() ** 1.6 * 0.75 * long) * rate), f = 2600 + rnd() * 5200, fall = 40 + rnd() * 90, power = 0.07 + rnd() * 0.09; for (let i = 0; i + at < n && i < rate * 0.1; i++) { const t = i / rate; out[at + i]! += Math.sin(TAU * f * t) * Math.exp(-t * fall) * power; } }
  for (let i = 0; i < n; i++) out[i] = Math.tanh(out[i]! * 1.3) * Math.min(1, (n - i) / (0.06 * rate));
  return level(out, 0.9);
}

/** Отзвук: первые отражения от домов и хвост. wet — секунды хвоста, канал — своё расположение стен. */
export function renderEcho(seconds: number, first: number, channel: number, rate: number): Buf {
  const n = Math.round(seconds * 1.2 * rate), out = new Float32Array(n), rnd = makeRandom(channel * 91 + Math.round(seconds * 10));
  let y = 0;
  for (let i = Math.round(first * rate); i < n; i++) { const t = i / rate; y += (rnd() * 2 - 1 - y) * (0.5 * Math.exp(-t * 1.6) + 0.08); out[i] = y * Math.exp((-6.9 * t) / seconds) * 0.5; }
  for (let k = 0; k < 7; k++) { const at = Math.round((first + rnd() * first * 3) * rate); for (let i = 0; i < 24 && at + i < n; i++) out[at + i]! += (1 - i / 24) * (k % 2 ? -0.5 : 0.6) / (1 + k * 0.5); }
  let sum = 0;
  for (const v of out) sum += v * v;
  const k = 1 / Math.sqrt(sum);
  for (let i = 0; i < n; i++) out[i]! *= k;
  return out;
}
