/** Распаковывает поверхности: цвет со средней яркостью и рельеф, превращённый в нормали. */
import { SURFACE_SIZE as N, SURFACES } from '../world/surfaces';

async function pixels(url: string): Promise<Uint8ClampedArray> {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`Не загрузилась текстура ${url}`);
  const bitmap = await createImageBitmap(await res.blob(), { colorSpaceConversion: 'none' });
  if (scope.WorkerGlobalScope) scope.postMessage({ got: url.slice(url.lastIndexOf('/') + 1) });
  const canvas = new OffscreenCanvas(bitmap.width, bitmap.height), x = canvas.getContext('2d', { willReadFrequently: true })!;
  x.drawImage(bitmap, 0, 0);
  bitmap.close();
  return x.getImageData(0, 0, canvas.width, canvas.height).data;
}

export interface SurfaceData { color: Uint8Array; normal: Uint8Array; leaves?: LeafLevel[]; tilt?: Uint8Array; twigs?: LeafLevel[]; people?: Uint8Array }
/** normal: r и g наклон, b высота, a затенение в углублениях. */
export async function unpackSurfaces(base: string): Promise<SurfaceData> {
  const [c, h] = await Promise.all([pixels(`${base}surfaces.webp`), pixels(`${base}heights.webp`)]);
  const normal = new Uint8Array(N * N * SURFACES.length * 4), color = new Uint8Array(c.buffer as ArrayBuffer);
  SURFACES.forEach((s, k) => {
    const from = k * N * N, scale = (s.relief / 255) * (N / s.metres) * 0.5, m = N - 1;
    for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) {
      const at = (i: number, j: number) => h[(from + (j & m) * N + (i & m)) * 4]!, o = from + y * N + x, v = at(x, y);
      const dx = (at(x + 1, y) - at(x - 1, y)) * scale, dy = (at(x, y + 1) - at(x, y - 1)) * scale, l = 1 / Math.sqrt(1 + dx * dx + dy * dy);
      const around = (at(x + 3, y) + at(x - 3, y) + at(x, y + 3) + at(x, y - 3)) / 4;
      normal[o * 4] = 127.5 - dx * l * 127.5; normal[o * 4 + 1] = 127.5 - dy * l * 127.5; normal[o * 4 + 2] = v;
      normal[o * 4 + 3] = Math.max(0, Math.min(255, 235 - (around - v) * 1.5));
    }
  });
  return { color, normal };
}

const CELLS = 2;
export interface LeafLevel { data: Uint8Array<ArrayBuffer>; width: number; height: number }
/** Листва с уменьшенными копиями. Просветов в кроне издалека столько же, сколько вблизи: порог подбирается для каждой копии. */
export async function unpackLeaves(url: string): Promise<LeafLevel[]> {
  const p = await pixels(url), lin = Float32Array.from({ length: 256 }, (_, i) => (i / 255) ** 2.2);
  // Рисунок хранится столбиком: сверху цвет, снизу маска, поэтому сторона — корень из половины точек.
  const LEAF = Math.sqrt(p.length / 8);
  let w = LEAF, now = new Float32Array(w * w * 4);
  for (let i = 0; i < w * w; i++) { for (let k = 0; k < 3; k++) now[i * 4 + k] = lin[p[i * 4 + k]!]!; now[i * 4 + 3] = p[(i + w * w) * 4]! / 255; }
  const out: LeafLevel[] = [], want: number[] = [];
  for (;;) {
    const half = w / CELLS, data = new Uint8Array(w * w * 4), list = new Float32Array(half * half);
    for (let cell = 0; cell < CELLS * CELLS; cell++) {
      const x0 = (cell % CELLS) * half, y0 = Math.floor(cell / CELLS) * half;
      for (let y = 0, o = 0; y < half; y++) for (let x = 0; x < half; x++) list[o++] = now[((y0 + y) * w + x0 + x) * 4 + 3]!;
      let edge = 0.5;
      if (w === LEAF) { let n = 0; for (const v of list) if (v > 0.5) n++; want[cell] = n / list.length; } else { list.sort(); edge = Math.max(0.12, list[Math.min(list.length - 1, Math.floor(list.length * (1 - want[cell]!)))]!); }
      for (let y = 0; y < half; y++) for (let x = 0; x < half; x++) {
        const o = ((y0 + y) * w + x0 + x) * 4;
        for (let k = 0; k < 3; k++) data[o + k] = 255 * now[o + k]! ** (1 / 2.2);
        data[o + 3] = 255 * Math.min(1, Math.max(0, 0.5 + (now[o + 3]! - edge) * (w === LEAF ? 1 : 1.5)));
      }
    }
    out.push({ data, width: w, height: w });
    if (w <= 8) return out;
    const n = w / 2, next = new Float32Array(n * n * 4);
    for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) for (let k = 0; k < 4; k++) next[(y * n + x) * 4 + k] = (now[(y * 2 * w + x * 2) * 4 + k]! + now[(y * 2 * w + x * 2 + 1) * 4 + k]! + now[((y * 2 + 1) * w + x * 2) * 4 + k]! + now[((y * 2 + 1) * w + x * 2 + 1) * 4 + k]!) / 4;
    now = next; w = n;
  }
}

/** Куда повёрнут каждый лист: r по ширине веточки, g по длине. */
async function unpackTilt(url: string): Promise<Uint8Array> {
  const p = await pixels(url), n = p.length / 2, out = new Uint8Array(n).fill(255);
  for (let i = 0; i < n; i += 4) { out[i] = p[i]!; out[i + 1] = p[i + n]!; }
  return out;
}

/** Рисунки людей: цвет и рядом, в отдельном файле, прозрачность волос. */
async function unpackPeople(base: string): Promise<Uint8Array> {
  const [c, m] = await Promise.all([pixels(`${base}people.webp`), pixels(`${base}people-mask.webp`)]);
  for (let i = 3; i < c.length; i += 4) c[i] = m[i - 3]!;
  return new Uint8Array(c.buffer as ArrayBuffer);
}

const scope = globalThis as unknown as { WorkerGlobalScope?: unknown; onmessage: unknown; postMessage(m: unknown, t?: Transferable[]): void };
if (scope.WorkerGlobalScope) scope.onmessage = (e: MessageEvent<string>) => {
  Promise.all([unpackSurfaces(e.data), unpackLeaves(`${e.data}leaves.webp`), unpackPeople(e.data), unpackLeaves(`${e.data}twigs.webp`), unpackTilt(`${e.data}tilt.webp`)]).then(([d, leaves, people, twigs, tilt]) => scope.postMessage({ ...d, leaves, people, twigs, tilt }, [people.buffer, tilt.buffer, d.color.buffer, d.normal.buffer, ...leaves.map((l) => l.data.buffer)] as Transferable[]), (error: unknown) => scope.postMessage({ error: String(error) }));
};
