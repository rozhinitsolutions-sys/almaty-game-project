// Рисует веточки с листвой: четыре рисунка в одной картинке с прозрачностью, листва вдвое крупнее веток; tilt.webp — куда повёрнут каждый лист. Запуск: node tools/build-leaves.ts [--sheet]
import { mkdirSync } from 'node:fs';
import sharp from 'sharp';

const CELL = 512, S = CELL * 2;
/** Рядом с каждым листом тот же контур, залитый его наклоном: по нему листья блестят и темнеют порознь. */
const tilts: string[] = ['', '', ''];
let layer = 0;
let seed = 1;
const rnd = (): number => { seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0; return seed / 4294967296; };
const between = (a: number, b: number) => a + (b - a) * rnd();
type P = [number, number];
type RGB = [number, number, number];
const f = (v: number) => v.toFixed(1);

/** Половина листа: ширина по длине от черешка до кончика. */
const SHAPES: Record<string, P[]> = {
  elm: [[0, 0], [0.08, 0.1], [0.22, 0.2], [0.42, 0.245], [0.62, 0.215], [0.82, 0.11], [0.94, 0.03], [1, 0]],
  oak: [[0, 0], [0.1, 0.045], [0.2, 0.15], [0.27, 0.095], [0.4, 0.24], [0.48, 0.14], [0.62, 0.3], [0.71, 0.17], [0.84, 0.21], [0.95, 0.09], [1, 0]],
  birch: [[0, 0], [0.05, 0.12], [0.16, 0.27], [0.3, 0.32], [0.5, 0.24], [0.7, 0.13], [0.88, 0.045], [1, 0]],
};
/** Плавная кривая через точки. */
function smooth(p: P[]): string {
  let s = '';
  for (let i = 0; i + 1 < p.length; i++) {
    const a = p[Math.max(0, i - 1)]!, b = p[i]!, c = p[i + 1]!, d = p[Math.min(p.length - 1, i + 2)]!;
    s += `C${f(b[0] + (c[0] - a[0]) / 6)},${f(b[1] + (c[1] - a[1]) / 6)} ${f(c[0] - (d[0] - b[0]) / 6)},${f(c[1] - (d[1] - b[1]) / 6)} ${f(c[0])},${f(c[1])}`;
  }
  return s;
}
const rgb = (c: RGB, k: number) => `rgb(${c.map((v) => Math.round(Math.min(255, Math.max(0, v * k)))).join(',')})`;

/** Лист: две половины разной яркости, жилка и прожилки. dir — куда растёт, wide — насколько развёрнут к зрителю. */
function leaf(shape: P[], x: number, y: number, dir: number, len: number, wide: number, c: RGB, light: number): string {
  const s = Math.sin(dir), k = -Math.cos(dir), bend = between(-0.12, 0.12);
  const at = (t: number, w: number): P => { const b = bend * t * t * len; return [x + s * t * len + k * w * len * wide * -1 + -k * b, y + k * t * len + s * w * len * wide + s * b]; };
  const right = shape.map(([t, w]) => at(t, w)), left = shape.map(([t, w]) => at(t, -w)), mid: P[] = [0, 0.35, 0.7, 1].map((t) => at(t, 0));
  const half = (side: P[], shade: number) => `<path d="M${f(side[0]![0])},${f(side[0]![1])}${smooth(side)}${smooth([...mid].reverse()).replace(/^C/, 'C')}Z" fill="${rgb(c, light * shade)}"/>`;
  // Половинки листа сложены вдоль жилки, а сам лист повёрнут как придётся.
  const tx = between(-0.75, 0.75), ty = between(-0.75, 0.75), turned = (side: P[], q: number) => `<path d="M${f(side[0]![0])},${f(side[0]![1])}${smooth(side)}${smooth([...mid].reverse())}Z" fill="rgb(${Math.round(127.5 + 127.5 * Math.max(-1, Math.min(1, tx + k * q * -0.28)))},${Math.round(127.5 + 127.5 * Math.max(-1, Math.min(1, ty + s * q * 0.28)))},128)"/>`;
  tilts[layer] += turned(right, 1) + turned(left, -1);
  let out = half(right, 1.07) + half(left, 0.9);
  out += `<path d="M${f(mid[0]![0])},${f(mid[0]![1])}${smooth(mid)}" fill="none" stroke="${rgb([c[0] + 40, c[1] + 38, c[2] + 26], light)}" stroke-width="1" stroke-opacity="0.7"/>`;
  for (const t of [0.24, 0.42, 0.6]) for (const q of [1, -1]) { const a = at(t, 0), b = at(t + 0.15, q * 0.19); out += `<path d="M${f(a[0])},${f(a[1])}L${f(b[0])},${f(b[1])}" stroke="${rgb([c[0] + 26, c[1] + 26, c[2] + 16], light)}" stroke-width="0.6" stroke-opacity="0.5"/>`; }
  return out;
}

interface Kind { shape: keyof typeof SHAPES; colour: RGB; len: [number, number]; gap: number; twigs: number; angle: [number, number]; droop: number; petiole: number; wide: number }
/** Ветка лиственного дерева: побеги заполняют овал, листья лежат в три слоя по глубине. */
function spray(k: Kind, bare = false): string {
  const layers: string[] = ['', '', ''], wood: string[] = [], edge = 14;
  const twig = (x0: number, y0: number, dir: number, len: number, level: number, depth: number) => {
    const n = Math.max(3, Math.round(len / k.gap)), pts: P[] = [[x0, y0]], every = Math.max(1, Math.round(n / k.twigs));
    let x = x0, y = y0, d = dir;
    const turn = level ? between(-0.03, 0.03) : 0;
    for (let i = 1; i <= n; i++) {
      d += turn + between(-0.045, 0.045) + (level ? k.droop * Math.sign(Math.sin(d) || 1) * 0.02 : -Math.sin(d) * 0.05);
      x += Math.sin(d) * k.gap; y -= Math.cos(d) * k.gap;
      if (x < edge || x > CELL - edge || y < (level ? 30 : 44)) break;
      pts.push([x, y]);
      const side = i % 2 ? 1 : -1, t = i / n;
      // Побеги вдоль ветки: длина повторяет овал листвы.
      if (level === 0 && t > 0.1 && i < n && i % every === 0) for (const q of [1, -1]) twig(x, y, d + q * (between(...k.angle) + 0.35 * (1 - t)), CELL * k.wide * Math.sin(Math.PI * (0.2 + 0.77 * t)) * (rnd() < 0.3 ? between(0.4, 0.7) : between(0.85, 1.25)), 1, Math.floor(between(0, 3)));
      if (level === 1 && i > 2 && i < n - 1 && i % 4 === 0) for (const q of [1, -1]) twig(x, y, d + q * between(0.5, 0.9), k.gap * between(4, 7.5), 2, depth);
      if (level === 0 && t < 0.16) continue;
      for (let j = 0; j < 2; j++) {
        const z = level === 0 ? 1 : Math.min(2, Math.max(0, depth + Math.floor(between(-0.6, 1.6)))), lx = x + between(-3, 3), ly = y + between(-3, 3);
        const old = rnd() < 0.05 ? 1 : 0, c: RGB = [k.colour[0] * between(0.86, 1.12) + old * 30, k.colour[1] * between(0.92, 1.07) + old * 12, k.colour[2] * between(0.8, 1.15)];
        const dl = d + side * (j ? -1 : 1) * between(0.5, 1.2), px = lx + Math.sin(dl) * k.petiole, py = ly - Math.cos(dl) * k.petiole;
        // Зимой на месте листа остаётся короткий побег с почкой.
        if (bare) { const l = k.gap * (0.9 + (i % 3) * 0.5), ex = lx + Math.sin(dl) * l, ey = ly - Math.cos(dl) * l; wood.push(`<path d="M${f(x)},${f(y)}L${f(ex)},${f(ey)}" stroke="rgb(104,88,66)" stroke-width="2" stroke-linecap="round"/><circle cx="${f(ex)}" cy="${f(ey)}" r="1.9" fill="rgb(96,72,50)"/>`); }
        layer = z; layers[z] += leaf(SHAPES[k.shape]!, px, py, dl, between(...k.len) * (1 - t * 0.12), between(0.45, 1.08), c, [0.5, 0.78, 1.04][z]! * between(0.9, 1.1));
      }
    }
    layer = 2; layers[2] += leaf(SHAPES[k.shape]!, x, y, d, between(...k.len), 0.95, [k.colour[0] * 1.06, k.colour[1] * 1.05, k.colour[2]], 1);
    wood.push(`<path d="M${pts.map((p) => `${f(p[0])},${f(p[1])}`).join('L')}" fill="none" stroke="rgb(${level ? '92,78,52' : '84,68,48'})" stroke-width="${(bare ? [6, 3.4, 2.4] : [4, 1.8, 1.1])[level]}" stroke-linecap="round" stroke-linejoin="round"/>`);
  };
  twig(CELL / 2, CELL - 4, 0, CELL * 0.86, 0, 1);
  return bare ? wood.join('') : layers[0]! + wood.join('') + layers[1]! + layers[2]!;
}
/** Лапа тянь-шаньской ели: хвоя вокруг каждой веточки. */
function needles(): string {
  const layers: string[] = ['', '', ''];
  const twig = (x0: number, y0: number, dir: number, len: number, level: number) => {
    let x = x0, y = y0, d = dir;
    const step = 1.9, n = Math.max(4, Math.round(len / step)), pts: P[] = [[x, y]];
    for (let i = 1; i <= n; i++) {
      d += between(-0.012, 0.012) + (level ? 0.003 * Math.sign(Math.sin(d) || 1) : 0);
      x += Math.sin(d) * step; y -= Math.cos(d) * step; pts.push([x, y]);
      const t = i / n;
      if (level === 0 && i % 13 === 0 && t > 0.05 && t < 0.95) for (const q of [1, -1]) twig(x, y, d + q * between(0.78, 1.0), CELL * 0.5 * Math.min(1, 0.6 + t * 1.7) * (1.04 - t * 0.92) * between(0.82, 1.1), 1);
      if (level === 1 && i % 10 === 5 && t < 0.86) for (const q of [1, -1]) twig(x, y, d + q * between(0.55, 0.8), between(18, 40) * (1 - t * 0.5), 2);
      for (const q of [1, -1, 0]) {
        const a = d + q * between(0.45, 0.9) + (q ? 0 : between(-0.4, 0.4)), l = between(7, 11.5) * (1 - t * 0.2), z = q ? Math.floor(between(0, 3)) : 2, g = between(0.84, 1.16), young = level && t > 0.8 ? 1.25 : 1, c: RGB = [54 * g * young, 71 * g * young, 53 * g];
        layers[z] += `<path d="M${f(x)},${f(y)}L${f(x + Math.sin(a) * l)},${f(y - Math.cos(a) * l)}" stroke="${rgb(c, [0.48, 0.78, 1.12][z]!)}" stroke-width="1.25" stroke-linecap="round"/>`;
        if (z === 2) tilts[2] += `<path d="M${f(x)},${f(y)}L${f(x + Math.sin(a) * l)},${f(y - Math.cos(a) * l)}" stroke="rgb(${Math.round(127 + Math.sin(a) * 90)},${Math.round(127 + between(-70, 70))},128)" stroke-width="2.4"/>`;
      }
    }
    layers[1] += `<path d="M${pts.map((p) => `${f(p[0])},${f(p[1])}`).join('L')}" fill="none" stroke="rgb(86,66,46)" stroke-width="${[4, 2, 1.2][level]}"/>`;
  };
  twig(CELL / 2, CELL - 4, 0, CELL * 0.92, 0);
  return layers.join('');
}

const KINDS: Kind[] = [
  { shape: 'elm', colour: [88, 103, 53], len: [16, 23], gap: 7.6, twigs: 9, angle: [0.55, 0.85], droop: 0.5, petiole: 2, wide: 0.44 },
  { shape: 'oak', colour: [77, 94, 50], len: [25, 36], gap: 11, twigs: 8, angle: [0.55, 0.95], droop: 0.2, petiole: 2, wide: 0.42 },
  { shape: 'birch', colour: [101, 115, 61], len: [14, 20], gap: 7.4, twigs: 9, angle: [0.4, 0.75], droop: 1.4, petiole: 6, wide: 0.42 },
];
/** Четыре рисунка в одну картинку: сверху цвет, снизу маска. bare — те же ветки без листьев, для зимы. */
async function build(bare: boolean): Promise<void> {
const name = bare ? 'twigs' : 'leaves', W = bare ? S : S * 2, half = W / 2, turned: string[] = [];
const draw = (f: () => string): string => { tilts.fill(''); const g = f(); turned.push(tilts.join('')); return g; };
const body = [draw(() => spray((seed = 11, KINDS[0]!), bare)), draw(() => spray((seed = 23, KINDS[1]!), bare)), draw(() => spray((seed = 37, KINDS[2]!), bare)), draw(() => (seed = 5, needles()))];
// Каждая порода рисуется отдельно и одновременно с другими: вместе они занимают минуты.
const paper = (g: string, size: number, back = '') => sharp(Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 ${CELL} ${CELL}">${back}${g}</svg>`), { unlimited: true }).ensureAlpha().raw().toBuffer();
const join = (parts: Buffer[], size: number): Buffer => { const all = Buffer.alloc(size * size * 16); parts.forEach((q, i) => { for (let y = 0; y < size; y++) q.copy(all, ((Math.floor(i / 2) * size + y) * size * 2 + (i % 2) * size) * 4, y * size * 4, (y + 1) * size * 4); }); return all; };
const data = join(await Promise.all(body.map((g) => paper(g, half))), half);

// Под прозрачное подкладывается цвет соседних листьев: на уменьшенных копиях не будет светлой каймы.
let level: { w: number; c: Float32Array } = { w: W, c: new Float32Array(W * W * 4) };
for (let i = 0; i < W * W; i++) { const a = data[i * 4 + 3]! / 255; for (let k = 0; k < 3; k++) level.c[i * 4 + k] = data[i * 4 + k]! * a; level.c[i * 4 + 3] = a; }
const pyramid = [level];
while (level.w > 4) {
  const w = level.w / 2, c = new Float32Array(w * w * 4);
  for (let y = 0; y < w; y++) for (let x = 0; x < w; x++) for (let k = 0; k < 4; k++) c[(y * w + x) * 4 + k] = (level.c[(y * 2 * level.w + x * 2) * 4 + k]! + level.c[(y * 2 * level.w + x * 2 + 1) * 4 + k]! + level.c[((y * 2 + 1) * level.w + x * 2) * 4 + k]! + level.c[((y * 2 + 1) * level.w + x * 2 + 1) * 4 + k]!) / 4;
  pyramid.push((level = { w, c }));
}
const out = Buffer.alloc(W * W * 3), sheet = Buffer.alloc(W * W * 2 * 3);
for (let y = 0; y < W; y++) for (let x = 0; x < W; x++) {
  const o = (y * W + x) * 4;
  let r = 0, g = 0, b = 0, a = 0;
  for (let l = 0; l < pyramid.length && a < 0.98; l++) { const p = pyramid[l]!, q = ((y >> l) * p.w + (x >> l)) * 4, k = 1 - a; r += p.c[q]! * k; g += p.c[q + 1]! * k; b += p.c[q + 2]! * k; a += p.c[q + 3]! * k; }
  // Сверху цвет, снизу маска: у картинки без прозрачности цвет под дырками не теряется.
  const q = (y * W + x) * 3, m = q + W * W * 3;
  out[q] = sheet[q] = r / a; out[q + 1] = sheet[q + 1] = g / a; out[q + 2] = sheet[q + 2] = b / a; sheet[m] = sheet[m + 1] = sheet[m + 2] = data[o + 3]!;
}
mkdirSync('public/textures', { recursive: true });
const info = await sharp(sheet, { raw: { width: W, height: W * 2, channels: 3 } }).webp({ quality: bare ? 30 : 38, effort: 6 }).toFile(`public/textures/${name}.webp`);
const cover = [0, 0, 0, 0]; for (let y = 0; y < W; y++) for (let x = 0; x < W; x++) cover[(y >= half ? 2 : 0) + (x >= half ? 1 : 0)]! += data[(y * W + x) * 4 + 3]! / 255 / half / half;
console.log(`${name} ${(info.size / 1024).toFixed(0)} КБ, заполнение ${cover.map((v) => v.toFixed(2)).join(' ')}`);
if (process.argv.includes('--sheet')) { mkdirSync('shots', { recursive: true }); await sharp({ create: { width: W, height: W, channels: 3, background: '#9db4c8' } }).composite([{ input: data, raw: { width: W, height: W, channels: 4 } }]).png().toFile(`shots/${name}.png`); }
if (bare) return;
// Наклоны: сверху по ширине веточки, снизу по длине. Двумя серыми картинками, чтобы сжатие не путало их между собой.
const lean = join(await Promise.all(turned.map((g) => paper(g, CELL, '<rect width="100%" height="100%" fill="rgb(128,128,128)"/>'))), CELL), two = Buffer.alloc(S * S * 2 * 3);
for (let i = 0; i < S * S; i++) for (let k = 0; k < 3; k++) { two[i * 3 + k] = lean[i * 4]!; two[(i + S * S) * 3 + k] = lean[i * 4 + 1]!; }
const t = await sharp(two, { raw: { width: S, height: S * 2, channels: 3 } }).resize(S / 2, S, { kernel: 'cubic' }).webp({ quality: 22, effort: 6 }).toFile('public/textures/tilt.webp');
console.log(`tilt ${(t.size / 1024).toFixed(0)} КБ`);
}
await build(false);
await build(true);
