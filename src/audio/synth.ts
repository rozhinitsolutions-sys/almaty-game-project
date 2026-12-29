import { clamp, makeRandom } from '../world/math';

/**
 * Петля звука четырёхцилиндрового мотора. Вспышки складываются в кольцевой буфер,
 * поэтому стык петли не слышен. Функция чистая: проверяется тестом без браузера.
 */
export function renderEngineLoop(rpm: number, load: number, sampleRate: number): Float32Array<ArrayBuffer> {
  const cycle = 120 / rpm; // два оборота, четыре вспышки
  const cycles = Math.max(4, Math.round(0.9 / cycle));
  const n = Math.round(cycles * cycle * sampleRate);
  const buf = new Float32Array(n);
  const rnd = makeRandom(Math.round(rpm) + (load > 0.5 ? 1 : 0));
  const uneven = [1, 0.86, 0.95, 0.8];
  const firings = cycles * 4;
  for (let f = 0; f < firings; f++) {
    const start = Math.round((f / firings) * n + (rnd() - 0.5) * 0.0006 * sampleRate);
    const amp = uneven[f % 4]! * (0.9 + rnd() * 0.2);
    const body = 82 + (f % 2) * 7;
    const len = Math.min(n, Math.round(sampleRate * 0.055));
    let hiss = 0;
    for (let i = 0; i < len; i++) {
      const t = i / sampleRate;
      const attack = Math.min(1, t * 1400);
      let v = Math.sin(2 * Math.PI * body * t) * Math.exp(-t * 52);
      v += 0.6 * Math.sin(2 * Math.PI * body * 2.03 * t + 0.4) * Math.exp(-t * 75);
      v += (0.18 + load * 0.34) * Math.sin(2 * Math.PI * 415 * t) * Math.exp(-t * 130);
      hiss += ((rnd() * 2 - 1) - hiss) * (0.12 + load * 0.2);
      v += hiss * (0.35 + load * 0.75) * Math.exp(-t * 95);
      const at = (((start + i) % n) + n) % n;
      buf[at] = buf[at]! + v * amp * attack;
    }
  }
  let mean = 0;
  for (let i = 0; i < n; i++) mean += buf[i]!;
  mean /= n;
  let peak = 1e-6;
  const drive = 0.8 + load * 0.9;
  for (let i = 0; i < n; i++) {
    buf[i] = Math.tanh((buf[i]! - mean) * drive);
    peak = Math.max(peak, Math.abs(buf[i]!));
  }
  for (let i = 0; i < n; i++) buf[i] = (buf[i]! / peak) * 0.8;
  return buf;
}

export const ENGINE_LOOP_RPM = [900, 1600, 2600, 3900, 5600] as const;

/** Громкость каждой петли: соседние по оборотам плавно перетекают, мощность постоянна. */
export function loopWeights(rpm: number, out: Float32Array): void {
  const L = ENGINE_LOOP_RPM;
  out.fill(0);
  if (rpm <= L[0]) { out[0] = 1; return; }
  if (rpm >= L[L.length - 1]!) { out[L.length - 1] = 1; return; }
  for (let i = 0; i < L.length - 1; i++) {
    if (rpm > L[i + 1]!) continue;
    const t = clamp(Math.log(rpm / L[i]!) / Math.log(L[i + 1]! / L[i]!), 0, 1);
    out[i] = Math.cos((t * Math.PI) / 2);
    out[i + 1] = Math.sin((t * Math.PI) / 2);
    return;
  }
}
