/**
 * Двоичный формат карты. Общий для сборщика (tools/build-map.ts) и игры, поэтому без импортов.
 * Файл: магия, число секций, таблица (id, тип, смещение, длина), затем массивы с выравниванием 4 байта. Поверх него gzip.
 */
import type { DeckData } from './decks.ts';
import type { FootData } from './footbridges.ts';
import type { LakeData, RiverData } from './rivers.ts';

export const TILE = 250;
/** Шаг сетки рельефа, м. Земля всех видов лежит ровно на треугольниках этой сетки. */
export const CELL = 10;
export const TILE_CELLS = TILE / CELL;
/** Координаты внутри тайла хранятся целыми: 1/256 м. */
export const QUANT = 256;
/** Тайлов в одном файле по каждой стороне. */
export const PACK = 2;

/** Виды поверхности. Число лежит в вершинах земли. */
export const SURF = { road: 0, paving: 1, kerb: 2, ground: 3, grass: 4, ditch: 5, river: 6 } as const;
export const SURF_COUNT = 7;
/** Высота поверхности над сеткой рельефа. Квартал приподнят над проезжей частью на бордюр. */
export const KERB = 0.12;
export const DITCH_DEPTH = 0.46;
/** Дно речки у тайла ниже бетонного русла из rivers.ts: его не видно. */
export const RIVER_DEPTH = 3.4;
export const SURF_LEVEL: readonly number[] = [0, KERB, KERB, KERB, KERB, KERB - DITCH_DEPTH, KERB - RIVER_DEPTH];

export const FACADE = { khrushchevka: 0, panel: 1, stalinka: 2, modern: 3, glass: 4, house: 5, service: 6, canopy: 7, public: 8, shed: 9 } as const;
export type FacadeName = keyof typeof FACADE;
export const ROOF = { flat: 0, hip: 1, gable: 2, pyramid: 3, dome: 4 } as const;

export const TREE = { poplar: 0, elm: 1, oak: 2, birch: 3, spruce: 4, apple: 5 } as const;
export const TREE_COUNT = 6;
export const INST = { lamp: 0, bench: 1, bin: 2, bollard: 3, busstop: 4, car: 5, bikes: 6, scooters: 7, rack: 8, planter: 9, poster: 10 } as const;
/** Поля здания: base, bottom, top, facade, высота этажа, seed, rings start, rings count, flags, roof, цвет стены, цвет крыши */
export const BLD_STRIDE = 12;
export const BLD_FLAG = { shop: 1, homes: 2, arch: 4 } as const;
/** Заборы: решётка, стена, профлист, перила. */
export const FENCE = { grid: 0, wall: 1, hoarding: 2, rail: 3 } as const;
export const FENCE_HEIGHT: readonly number[] = [1.5, 1.2, 2, 1.05];
/** Запас вокруг тайла для концов забора, м. */
export const FENCE_PAD = 16;

/** Горы и степь за городом: круг высот вокруг центра, шаг растёт с расстоянием, м. */
export const MOUNTAINS = { cols: 900, rows: 150, near: 13000, far: 50000 } as const;

export type AnyArray = Float32Array | Uint32Array | Int32Array | Uint16Array | Uint8Array | Int16Array;
const TYPES = [Float32Array, Uint32Array, Int32Array, Uint16Array, Uint8Array, Int16Array] as const;
const MAGIC = 0x32544c41; // ALT2

export function packSections(sections: Record<string, AnyArray>): Uint8Array<ArrayBuffer> {
  const names = Object.keys(sections);
  let size = 8 + names.length * 20;
  const at = names.map((n) => { const o = size; size += (sections[n]!.byteLength + 3) & ~3; return o; });
  const out = new Uint8Array(size);
  const v = new DataView(out.buffer);
  v.setUint32(0, MAGIC, true);
  v.setUint32(4, names.length, true);
  names.forEach((n, i) => {
    const a = sections[n]!;
    const h = 8 + i * 20;
    if (n.length > 8) throw new Error(`Имя секции длиннее 8 букв: ${n}`);
    for (let k = 0; k < 8; k++) out[h + k] = n.charCodeAt(k) || 0;
    v.setUint32(h + 8, TYPES.findIndex((T) => a instanceof T), true);
    v.setUint32(h + 12, at[i]!, true);
    v.setUint32(h + 16, a.length, true);
    out.set(new Uint8Array(a.buffer, a.byteOffset, a.byteLength), at[i]!);
  });
  return out;
}

export type Sections = Record<string, AnyArray>;
export function unpackSections(buffer: ArrayBuffer): Sections {
  const v = new DataView(buffer);
  if (buffer.byteLength < 8 || v.getUint32(0, true) !== MAGIC) throw new Error('Повреждён файл карты');
  const out: Sections = {};
  for (let i = 0; i < v.getUint32(4, true); i++) {
    const h = 8 + i * 20;
    let name = '';
    for (let k = 0; k < 8; k++) { const c = v.getUint8(h + k); if (c) name += String.fromCharCode(c); }
    out[name] = new TYPES[v.getUint32(h + 8, true)]!(buffer, v.getUint32(h + 12, true), v.getUint32(h + 16, true));
  }
  return out;
}

/** Распаковка gzip. Несжатые данные возвращает как есть: сервер мог распаковать их сам. */
export async function inflate(b: ArrayBuffer): Promise<ArrayBuffer> {
  const h = new Uint8Array(b, 0, Math.min(2, b.byteLength));
  if (h[0] !== 0x1f || h[1] !== 0x8b) return b;
  return new Response(new Blob([b]).stream().pipeThrough(new DecompressionStream('gzip'))).arrayBuffer();
}

/**
 * Целые до 16 бит: разность с прошлым значением той же колонки, зигзаг, младшие и старшие байты отдельно.
 * После этого gzip сжимает координаты втрое лучше.
 */
export function encode16(v: ArrayLike<number>, stride: number): Uint8Array<ArrayBuffer> {
  const n = v.length, rows = n / stride, out = new Uint8Array(n * 2);
  for (let c = 0, o = 0; c < stride; c++, o += rows * 2) for (let i = 0, last = 0; i < rows; i++) {
    const x = v[i * stride + c]!, d = ((x - last) << 16) >> 16, z = ((d << 1) ^ (d >> 31)) & 0xffff;
    out[o + i] = z & 255; out[o + rows + i] = z >> 8;
    last = x;
  }
  return out;
}
export function decode16<T extends Uint16Array | Int16Array>(b: AnyArray, stride: number, out: T): T {
  const n = b.length / 2, rows = n / stride;
  for (let c = 0, o = 0; c < stride; c++, o += rows * 2) for (let i = 0, last = 0; i < rows; i++) {
    const z = b[o + i]! | (b[o + rows + i]! << 8);
    out[i * stride + c] = last = (last + ((z >>> 1) ^ -(z & 1))) & 0xffff;
  }
  return out;
}
/** Номера вершин в порядке первого появления: пишем, на сколько отстали от самой новой. Почти всегда один байт. */
export function encodeIndex(idx: ArrayLike<number>): Uint8Array<ArrayBuffer> {
  const out: number[] = [];
  let high = 0;
  for (let i = 0; i < idx.length; i++) {
    let d = high - idx[i]!;
    if (d < 0) throw new Error('Вершины не в порядке появления');
    if (d === 0) high++;
    for (; d > 127; d >>>= 7) out.push((d & 127) | 128);
    out.push(d);
  }
  return Uint8Array.from(out);
}
export function decodeIndex(b: AnyArray, count: number): Uint32Array {
  const out = new Uint32Array(count);
  for (let i = 0, p = 0, high = 0; i < count; i++) {
    let d = 0, s = 0, x: number;
    do { x = b[p++]!; d |= (x & 127) << s; s += 7; } while (x > 127);
    out[i] = high - d;
    if (d === 0) high++;
  }
  return out;
}

/** Прямоугольник. В описании карты это номера тайлов включительно, в игре метры. */
export interface Rect { x0: number; z0: number; x1: number; z1: number }

export interface CityGraph {
  /** Узлы: x, z подряд. */
  nodes: number[];
  edges: GraphEdge[];
}
export interface GraphEdge {
  a: number;
  b: number;
  /** x, z подряд, от a к b. */
  line: number[];
  width: number;
  /** 1 — только от a к b. */
  oneway: 0 | 1;
  /** 0 магистраль … 3 жилая, 4 дворовый проезд. */
  rank: number;
  name: string;
}
export interface CityIndex {
  /** Тайлы с подробной землёй и вместе с окраинами, где только рельеф и дома. */
  detail: Rect;
  outer: Rect;
  spawn: { x: number; z: number; yaw: number };
  barriers: { x: number; z: number; yaw: number }[];
  /** Цвета домов из OSM и обычные. */
  palette: number[];
  /** Карта поверхностей издалека: точек на сторону и метров в точке. */
  far: { w: number; h: number; texel: number };
  graph: CityGraph;
  /** Мосты и тоннели развязок. */
  decks: DeckData[];
  /** Надземные переходы. */
  foot?: FootData[];
  rivers: RiverData[];
  lakes: LakeData[];
}
