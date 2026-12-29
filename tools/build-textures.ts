// Собирает поверхности города в две картинки: цвет и высота. Запуск: npm run textures:build [имя…] [-- --sheet]
// Фотоматериалы CC0 лежат в tools/raw/textures, остальное рисуется здесь.
import { existsSync, mkdirSync } from 'node:fs';
import sharp from 'sharp';
import { SURFACES, SURFACE_SIZE as N } from '../src/world/surfaces.ts';

const RAW = 'tools/raw/textures/', OUT = 'public/textures/';
type Img = { c: Float32Array; h: Float32Array };
const blank = (): Img => ({ c: new Float32Array(N * N * 3), h: new Float32Array(N * N) });
const clamp = (v: number, a = 0, b = 1) => Math.min(b, Math.max(a, v));
const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
const ss = (a: number, b: number, v: number) => { const t = clamp((v - a) / (b - a)); return t * t * (3 - 2 * t); };
const wrap = (v: number, n: number) => ((v % n) + n) % n;
/** Случайное число по целым координатам. */
const rnd = (x: number, y: number, s: number): number => { let h = Math.imul(x + 374761393, 668265263) ^ Math.imul(y + 1274126177, 2246822519) ^ Math.imul(s + 97, 3266489917); h = Math.imul(h ^ (h >>> 13), 1274126177); h ^= h >>> 16; return (h >>> 0) / 4294967296; };
/** Гладкий шум, повторяющийся через cells клеток. */
function noise(u: number, v: number, cells: number, s: number): number {
  const x = u * cells, y = v * cells, i = Math.floor(x), k = Math.floor(y), a = x - i, b = y - k, f = a * a * (3 - 2 * a), g = b * b * (3 - 2 * b), w = (p: number) => wrap(p, cells);
  return lerp(lerp(rnd(w(i), w(k), s), rnd(w(i + 1), w(k), s), f), lerp(rnd(w(i), w(k + 1), s), rnd(w(i + 1), w(k + 1), s), f), g);
}
const fbm = (u: number, v: number, cells: number, oct: number, s: number): number => { let a = 0.5, sum = 0, all = 0; for (let o = 0; o < oct; o++) { sum += noise(u, v, cells << o, s + o * 17) * a; all += a; a *= 0.55; } return sum / all; };
/** Ближайшее зерно: расстояние в долях клетки, до второго, номер. */
const W = { f1: 0, f2: 0, id: 0 };
function worley(u: number, v: number, cells: number, s: number, jitter = 1): typeof W {
  const x = u * cells, y = v * cells, i = Math.floor(x), k = Math.floor(y);
  W.f1 = W.f2 = 9;
  for (let q = -1; q <= 1; q++) for (let p = -1; p <= 1; p++) {
    const ci = wrap(i + p, cells), ck = wrap(k + q, cells), px = i + p + 0.5 + (rnd(ci, ck, s) - 0.5) * jitter, py = k + q + 0.5 + (rnd(ci, ck, s + 1) - 0.5) * jitter, d = Math.hypot(px - x, py - y);
    if (d < W.f1) { W.f2 = W.f1; W.f1 = d; W.id = ci * 7919 + ck; } else if (d < W.f2) W.f2 = d;
  }
  return W;
}
const lin = (v: number) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4), srgb = (v: number) => (v <= 0.0031308 ? v * 12.92 : 1.055 * v ** (1 / 2.4) - 0.055);
const put = (m: Img, o: number, r: number, g: number, b: number, h: number) => { m.c[o * 3] = r; m.c[o * 3 + 1] = g; m.c[o * 3 + 2] = b; m.h[o] = h; };
const each = (f: (u: number, v: number, o: number, x: number, y: number) => void) => { for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) f((x + 0.5) / N, (y + 0.5) / N, y * N + x, x, y); };

const MAKE: Record<string, () => Img | Promise<Img>> = {
  /** Старый городской асфальт, на снимке он светлее нашего. */
  asphalt: () => shot('asphalt', [0.1, 0.098, 0.094], 1.35, 0.5),
  /** Плитка «волна» с редкими светлыми камнями. */
  paving: () => shot('paving', [0.225, 0.207, 0.186], 1.1, 0.12),
  concrete: () => shot('concrete', [0.42, 0.415, 0.395], 0.9, 0.55),
  /** Двор: сухая земля с камешками и редкой травой. */
  async soil() {
    const p = await photo('ground'), m = blank();
    each((u, v, o) => {
      const r = p.c[o * 3]!, g = p.c[o * 3 + 1]!, b = p.c[o * 3 + 2]!, l = r * 0.4 + g * 0.45 + b * 0.15, green = clamp((g - r) * 7), dry = fbm(u, v, 5, 4, 3), peb = worley(u, v, 84, 5), size = rnd(peb.id, 1, 6), stone = size > 0.72 ? 1 - ss(0.1, 0.13 + (size - 0.72) * 0.9, peb.f1) : 0, tone = 0.42 + rnd(peb.id, 2, 7) * 0.22;
      const k = l * 1.12 + 0.05, keep = green * ss(0.5, 0.68, dry) * 0.75;
      let R = lerp(k * 1.02, r * 0.82, keep), G = lerp(k * 0.9, g * 0.8, keep), B = lerp(k * 0.72, b * 0.75, keep);
      R = lerp(R, tone, stone); G = lerp(G, tone * 0.97, stone); B = lerp(B, tone * 0.9, stone);
      put(m, o, R, G, B, clamp(p.h[o]! * 0.7 + stone * 0.4));
    });
    return m;
  },
  async grass() {
    const p = await photo('grass'), m = blank();
    // Газон в городе суше и пыльнее, чем на снимке.
    each((u, v, o) => { const r = p.c[o * 3]!, g = p.c[o * 3 + 1]!, b = p.c[o * 3 + 2]!, dry = fbm(u, v, 4, 4, 9), l = (r + g + b) / 3, k = ss(0.35, 0.75, dry) * 0.6; put(m, o, lerp(r * 1.02, l * 1.42, k), lerp(g * 0.94, l * 1.22, k), lerp(b * 0.95, l * 0.72, k), clamp(l * 1.9)); });
    return m;
  },
  async plaster() { const p = await photo('plaster'); each((u, v, o) => { const k = 0.86 + fbm(u, v, 3, 5, 4) * 0.2 + (fbm(u, v * 0.2, 24, 3, 5) - 0.5) * 0.07; for (let i = 0; i < 3; i++) p.c[o * 3 + i]! *= k; }); return p; },
  brick: () => shot('brick', [0.42, 0.41, 0.395], 1.5, 0.3),
  /** Облицовка: плиты светлого камня. */
  stone: () => shot('stone', [0.42, 0.405, 0.385], 1, 0.1),
  /** Рулонная кровля: полосы внахлёст, посыпка, лужи засохшей пыли. */
  bitumen() {
    const m = blank();
    each((u, v, o) => {
      const strip = u * 4, k = Math.floor(strip), f = strip - k, edge = Math.min(f, 1 - f) * 1000 + (fbm(u, v, 40, 2, 3) - 0.5) * 9, seam = 1 - ss(2, 11, edge), g = rnd(Math.floor(u * N), Math.floor(v * N), 2), dust = ss(0.42, 0.74, fbm(u, v, 3, 5, 4)), l = 0.36 * (0.95 + rnd(k, 0, 5) * 0.09) + (g - 0.5) * 0.1, a = lerp(l, 0.5 + (g - 0.5) * 0.05, dust * 0.6) - seam * 0.1;
      put(m, o, a * 1.02, a, a * 0.96, clamp(0.5 + (g - 0.5) * 0.4 + (f < 0.09 ? 0.2 : 0) - seam * 0.2));
    });
    return m;
  },
  /** Крашеный профлист и фальц: волна через 25 см, потёки. */
  metal() {
    const m = blank();
    each((u, v, o) => {
      const f = (u * 8) % 1, rib = ss(0.0, 0.08, f) * (1 - ss(0.2, 0.28, f)), rust = ss(0.7, 0.82, fbm(u, v * 0.3, 18, 4, 2) * 0.7 + fbm(u, v, 5, 3, 3) * 0.32) * 0.8, dirt = fbm(u, v * 0.25, 20, 4, 4), sheet = Math.abs(((v * 2) % 1) - 0.5) > 0.493 ? 0.1 : 0, l = 0.62 * (0.84 + dirt * 0.26) - sheet;
      put(m, o, lerp(l, 0.4, rust), lerp(l, 0.29, rust), lerp(l, 0.21, rust), clamp(0.25 + rib * 0.6 - sheet));
    });
    return m;
  },
  /** Кора карагачей и дубов: в сухом городе серая, мха почти нет. */
  async bark() { const p = await photo('bark'); for (let i = 0; i < N * N; i++) { const l = p.c[i * 3]! * 0.36 + p.c[i * 3 + 1]! * 0.5 + p.c[i * 3 + 2]! * 0.14; for (let k = 0; k < 3; k++) p.c[i * 3 + k] = lerp(p.c[i * 3 + k]!, l * [1.08, 1, 0.9][k]!, 0.76); } return p; },
  birch: () => photo('birch'),
};

/** Снимок с картой высот: средний цвет приводится к mean (линейный), контраст вокруг него меняется в power раз, зерно снимка добавляется в рельеф. */
async function shot(name: string, mean: readonly [number, number, number], power: number, grain: number): Promise<Img> {
  const m = await photo(name), n = N * N, was = [0, 0, 0];
  for (let i = 0; i < n * 3; i++) was[i % 3]! += lin(m.c[i]!) / n;
  const grey = Float32Array.from({ length: n }, (_, i) => (lin(m.c[i * 3]!) / was[0]! + lin(m.c[i * 3 + 1]!) / was[1]! + lin(m.c[i * 3 + 2]!) / was[2]!) / 3);
  const sorted = Float32Array.from(m.h).sort(), lo = sorted[Math.floor(n * 0.01)]!, hi = sorted[Math.floor(n * 0.99)]!;
  for (let i = 0; i < n; i++) {
    const g = grey[i]!, k = Math.max(0.05, 1 + (g - 1) * power) / Math.max(0.05, g);
    for (let j = 0; j < 3; j++) m.c[i * 3 + j] = srgb(clamp(mean[j]! * (lin(m.c[i * 3 + j]!) / was[j]!) * k));
    m.h[i] = clamp(lerp((m.h[i]! - lo) / (hi - lo), 0.5 + (g - 1) * 0.8, grain));
  }
  return m;
}

/** Снимок 512×512 повторяется дважды по каждой стороне: зерно остаётся в натуральную величину. */
async function photo(name: string): Promise<Img> {
  const m = blank(), file = `${RAW}${name}.jpg`, meta = await sharp(file).metadata(), k = Math.max(1, Math.round(N / meta.width!)), s = N / k;
  const c = await sharp(file).resize(s, s).removeAlpha().raw().toBuffer(), h = existsSync(`${RAW}${name}_h.jpg`) ? await sharp(`${RAW}${name}_h.jpg`).resize(s, s).greyscale().raw().toBuffer() : null, n = h ? null : await sharp(`${RAW}${name}_n.jpg`).resize(s, s).removeAlpha().raw().toBuffer();
  const one = new Float32Array(s * s);
  if (h) for (let i = 0; i < one.length; i++) one[i] = h[i]! / 255; else if (n) {
    // Карта нормалей → высота: несколько проходов решения уравнения Пуассона.
    const gx = new Float32Array(s * s), gy = new Float32Array(s * s);
    for (let i = 0; i < s * s; i++) { gx[i] = -(n[i * 3]! / 127.5 - 1); gy[i] = n[i * 3 + 1]! / 127.5 - 1; }
    let a = one, b = new Float32Array(s * s);
    for (let it = 0; it < 90; it++) { for (let y = 0; y < s; y++) for (let x = 0; x < s; x++) { const o = y * s + x, l = y * s + wrap(x - 1, s), r = y * s + wrap(x + 1, s), t = wrap(y - 1, s) * s + x, d = wrap(y + 1, s) * s + x; b[o] = (a[l]! + a[r]! + a[t]! + a[d]! - (gx[r]! - gx[l]! + gy[d]! - gy[t]!) * 0.5) / 4; } [a, b] = [b, a]; }
    let lo = 1e9, hi = -1e9; const sorted = Float32Array.from(a).sort(); lo = sorted[Math.floor(sorted.length * 0.01)]!; hi = sorted[Math.floor(sorted.length * 0.99)]!;
    for (let i = 0; i < one.length; i++) one[i] = clamp((a[i]! - lo) / (hi - lo));
  }
  for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) { const o = y * N + x, q = (y % s) * s + (x % s); for (let i = 0; i < 3; i++) m.c[o * 3 + i] = c[q * 3 + i]! / 255; m.h[o] = one[q]!; }
  return m;
}

mkdirSync(OUT, { recursive: true });
const color = Buffer.alloc(N * N * SURFACES.length * 3), height = Buffer.alloc(N * N * SURFACES.length);
for (let k = 0; k < SURFACES.length; k++) {
  const s = SURFACES[k]!, m = await MAKE[s.name]!();
  // Стены и крыши красит палитра дома: у таких слоёв средняя яркость приводится к половине.
  let gain = 1;
  if (s.neutral) { let sum = 0; for (let i = 0; i < N * N; i++) sum += lin(clamp(m.c[i * 3]!)) * 0.3 + lin(clamp(m.c[i * 3 + 1]!)) * 0.59 + lin(clamp(m.c[i * 3 + 2]!)) * 0.11; gain = 0.42 / (sum / (N * N)); }
  for (let i = 0; i < N * N; i++) { for (let j = 0; j < 3; j++) color[(k * N * N + i) * 3 + j] = Math.round(255 * clamp(srgb(clamp(lin(clamp(m.c[i * 3 + j]!)) * gain)))); height[k * N * N + i] = Math.round(255 * clamp(m.h[i]!)); }
}
const tall = N * SURFACES.length, raw = (channels: 1 | 3) => ({ raw: { width: N, height: tall, channels } });
const a = await sharp(color, raw(3)).webp({ quality: 77, smartSubsample: true, effort: 6 }).toFile(`${OUT}surfaces.webp`);
const b = await sharp(height, raw(1)).webp({ quality: 50, effort: 6 }).toFile(`${OUT}heights.webp`);
console.log(`цвет ${(a.size / 1e6).toFixed(2)} МБ, высоты ${(b.size / 1e6).toFixed(2)} МБ`);
if (process.argv.includes('--sheet')) {
  const cell = 380, list = await Promise.all(SURFACES.map(async (_, k) => ({ input: await sharp(color, raw(3)).extract({ left: 0, top: k * N, width: N, height: N }).png().toBuffer().then((q) => sharp(q).extract({ left: 0, top: 0, width: 760, height: 760 }).resize(cell, cell).png().toBuffer()), left: (k % 5) * cell, top: Math.floor(k / 5) * cell })));
  mkdirSync('shots', { recursive: true });
  await sharp({ create: { width: cell * 5, height: cell * Math.ceil(SURFACES.length / 5), channels: 3, background: '#000' } }).composite(list).png().toFile('shots/surfaces.png');
}
