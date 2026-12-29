import { decode16, MOUNTAINS, ROOF, type AnyArray, type Sections } from './format';
import { Gorge } from './gorge';
import { LAND_STEP, LAND_UNIT, REGION_CELL, SPOT, type RegionInfo } from './regionFormat';

/** Байты хранились разностями, все числа одного вида подряд. */
const planes = (a: AnyArray, n: number): Uint8Array<ArrayBuffer> => {
  const o = new Uint8Array(a.length), m = a.length / n;
  for (let c = 0; c < n; c++) for (let i = 0, v = 0; i < m; i++) o[i * n + c] = v = (v + a[c * m + i]!) & 255;
  return o;
};

/** Земля всего города от аэропорта до предгорий: высоты, поверхности, вода, горы вокруг. */
export class Land {
  readonly info: RegionInfo;
  readonly nx: number;
  readonly nz: number;
  /** Высоты над центром города, м, строками с севера на юг. */
  readonly heights: Float32Array;
  /** Дорога и зелень в каждой точке карты. */
  readonly fine: Uint8Array<ArrayBuffer>;
  /** Мощение, кроны, крыши и плотность застройки: вдвое грубее. */
  readonly coarse: Uint8Array<ArrayBuffer>;
  readonly fan: Int16Array;
  readonly water: Float32Array;
  /** Дорога на Медеу: рельеф под ней подробнее общего. */
  readonly gorge: Gorge;

  constructor(s: Sections) {
    const info = (this.info = JSON.parse(new TextDecoder().decode(s.info as Uint8Array)) as RegionInfo);
    this.nx = (info.x1 - info.x0) / LAND_STEP; this.nz = (info.z1 - info.z0) / LAND_STEP;
    const w = this.nx + 1, raw = decode16(s.land!, 1, new Int16Array(w * (this.nz + 1)));
    for (let i = w; i < raw.length; i++) raw[i] = raw[i]! + raw[i - w]!;
    this.heights = Float32Array.from(raw, (v) => v * LAND_UNIT);
    this.fine = planes(s.map!, 2); this.coarse = planes(s.more!, 4);
    this.fan = decode16(s.fan!, 1, new Int16Array(MOUNTAINS.cols * MOUNTAINS.rows));
    this.water = s.water as Float32Array;
    this.gorge = new Gorge(s, info);
  }

  inside(x: number, z: number, pad = 0): boolean { const i = this.info; return x > i.x0 + pad && x < i.x1 - pad && z > i.z0 + pad && z < i.z1 - pad; }

  /** Высота земли: те же треугольники, что рисуются вблизи. */
  heightAt(x: number, z: number): number {
    const cell = this.gorge.cellAt(x, z);
    return cell < 0 ? this.coarseAt(x, z) : this.gorge.heightIn(cell, x, z);
  }
  /** Земля вместе с полотном дороги на Медеу. */
  topAt(x: number, z: number): number {
    const cell = this.gorge.cellAt(x, z);
    return cell < 0 ? this.coarseAt(x, z) : Math.max(this.gorge.heightIn(cell, x, z), this.gorge.deck(x, z));
  }
  /** Та же земля без уточнения у дороги: сетка 50 м. */
  coarseAt(x: number, z: number): number {
    const { info, nx, nz, heights: h } = this, gx = Math.min(nx - 1e-6, Math.max(0, (x - info.x0) / LAND_STEP)), gz = Math.min(nz - 1e-6, Math.max(0, (z - info.z0) / LAND_STEP));
    const i = Math.floor(gx), k = Math.floor(gz), a = gx - i, b = gz - k, w = nx + 1, o = k * w + i;
    return a + b <= 1 ? h[o]! + (h[o + 1]! - h[o]!) * a + (h[o + w]! - h[o]!) * b : h[o + w + 1]! + (h[o + w]! - h[o + w + 1]!) * (1 - a) + (h[o + 1]! - h[o + w + 1]!) * (1 - b);
  }
  /** Дорога под точкой, 0..1. */
  roadAt(x: number, z: number): number {
    const { map, x0, z0 } = this.info, i = Math.floor((x - x0) / map.texel), k = Math.floor((z - z0) / map.texel);
    return i < 0 || k < 0 || i >= map.w || k >= map.h ? 0 : this.fine[(k * map.w + i) * 2]! / 255;
  }
  /** Доля крон в точке, 0..1, и крыш. */
  crownAt(x: number, z: number): number { return this.rough(x, z, 1); }
  roofAt(x: number, z: number): number { return this.rough(x, z, 2); }
  private rough(x: number, z: number, c: number): number {
    const { map, x0, z0 } = this.info, w = map.w / 2, i = Math.floor((x - x0) / map.texel / 2), k = Math.floor((z - z0) / map.texel / 2);
    return i < 0 || k < 0 || i >= w || k >= map.h / 2 ? 0 : this.coarse[(k * w + i) * 4 + c]! / 255;
  }
}

/** Дом-коробка. Длинная сторона d смотрит по yaw. */
export interface Box { x: number; z: number; w: number; d: number; yaw: number; top: number; roof: number; facade: number; homes: boolean; wall: number; cover: number }
export const emptyBox = (): Box => ({ x: 0, z: 0, w: 0, d: 0, yaw: 0, top: 0, roof: 0, facade: 0, homes: false, wall: 0, cover: 0 });
/** Насколько конёк выше стен. */
export const roofRise = (b: { roof: number; w: number }): number => (b.roof === ROOF.flat || b.roof === ROOF.dome ? 0 : Math.min(3.2, b.w * 0.3));

/** Один разряд домов, крупные или мелкие: клетка за клеткой. */
export class BoxSet {
  readonly from: Uint32Array;
  readonly count: number;
  private readonly xz: Uint16Array;
  private readonly size: AnyArray;
  private readonly yaw: AnyArray;
  private readonly look: AnyArray;
  private readonly x0: number;
  private readonly z0: number;
  constructor(s: Sections, p: 'b' | 's', info: RegionInfo) {
    const num = s[`${p}num`]!;
    this.from = new Uint32Array(num.length + 1);
    for (let i = 0; i < num.length; i++) this.from[i + 1] = this.from[i]! + num[i]!;
    this.count = this.from[num.length]!;
    this.xz = decode16(s[`${p}xz`]!, 2, new Uint16Array(this.count * 2));
    this.size = s[`${p}size`]!; this.yaw = s[`${p}yaw`]!; this.look = s[`${p}look`]!;
    this.x0 = info.x0; this.z0 = info.z0;
  }
  read(i: number, out: Box): Box {
    const n = this.count, style = this.look[i]!;
    out.x = wide(this.xz[i * 2]!, this.x0); out.z = wide(this.xz[i * 2 + 1]!, this.z0);
    out.w = this.size[i]! / 2; out.d = this.size[n + i]! / 2; out.top = this.size[n * 2 + i]! / 2;
    out.yaw = (this.yaw[i]! / 256) * Math.PI; out.facade = style & 15; out.roof = (style >> 4) & 7; out.homes = style > 127;
    out.wall = this.look[n + i]!; out.cover = this.look[n * 2 + i]!;
    return out;
  }
}
/** Места записаны шестнадцатью битами без знака: полный размах карты в них помещается, начало известно. */
const wide = (v: number, from: number): number => from + ((v - from / SPOT) & 0xffff) * SPOT;

/** Дороги, рельсы и реки одной лентой чисел. */
export class Ways {
  readonly from: Uint32Array;
  /** Первая точка каждой ленты. */
  readonly start: Uint32Array;
  readonly kind: AnyArray;
  readonly width: AnyArray;
  readonly points: Float32Array;
  constructor(s: Sections, info: RegionInfo) {
    const num = s.rnum!, len = s.rlen!;
    this.from = new Uint32Array(num.length + 1);
    for (let i = 0; i < num.length; i++) this.from[i + 1] = this.from[i]! + num[i]!;
    this.start = new Uint32Array(len.length + 1);
    for (let i = 0; i < len.length; i++) this.start[i + 1] = this.start[i]! + len[i]!;
    this.kind = s.rkind!; this.width = s.rwide!;
    const raw = decode16(s.rxz!, 2, new Uint16Array(this.start[len.length]! * 2));
    this.points = Float32Array.from(raw, (v, i) => wide(v, i & 1 ? info.z0 : info.x0));
  }
}

const BUCKET = 50, SIDE = REGION_CELL / BUCKET;
/** Весь город простыми объёмами. Грузится после первого кадра и остаётся в памяти: в полёте ничего не догружается. */
export class Region {
  readonly land: Land;
  readonly cols: number;
  readonly rows: number;
  readonly big: BoxSet;
  readonly small: BoxSet;
  readonly ways: Ways;
  /** По клетке 50 м: какие дома её задевают. Строится, когда рядом пролетает игрок. */
  private readonly buckets = new Map<number, Uint32Array[]>();
  private readonly b = emptyBox();

  constructor(land: Land, s: Sections) {
    const { info } = (this.land = land);
    this.cols = (info.x1 - info.x0) / REGION_CELL; this.rows = (info.z1 - info.z0) / REGION_CELL;
    this.big = new BoxSet(s, 'b', info); this.small = new BoxSet(s, 's', info); this.ways = new Ways(s, info);
  }
  cellAt(x: number, z: number): number {
    const { info } = this.land, i = Math.floor((x - info.x0) / REGION_CELL), k = Math.floor((z - info.z0) / REGION_CELL);
    return i < 0 || k < 0 || i >= this.cols || k >= this.rows ? -1 : k * this.cols + i;
  }

  private sorted(cell: number): Uint32Array[] {
    let list = this.buckets.get(cell);
    if (list) return list;
    const lists: number[][] = Array.from({ length: SIDE * SIDE }, () => []), { info } = this.land, { b } = this, cx = cell % this.cols, cz = Math.floor(cell / this.cols), x0 = info.x0 + cx * REGION_CELL, z0 = info.z0 + cz * REGION_CELL;
    // Дом из соседней клетки может заходить в эту.
    for (let dz = -1; dz <= 1; dz++) for (let dx = -1; dx <= 1; dx++) {
      if (cx + dx < 0 || cz + dz < 0 || cx + dx >= this.cols || cz + dz >= this.rows) continue;
      const id = (cz + dz) * this.cols + cx + dx;
      for (const [set, mark] of [[this.big, 0], [this.small, 1]] as const) for (let i = set.from[id]!; i < set.from[id + 1]!; i++) {
        set.read(i, b);
        const s = Math.abs(Math.sin(b.yaw)), c = Math.abs(Math.cos(b.yaw)), hx = (b.d * s + b.w * c) / 2, hz = (b.d * c + b.w * s) / 2;
        const i0 = Math.max(0, Math.floor((b.x - hx - x0) / BUCKET)), i1 = Math.min(SIDE - 1, Math.floor((b.x + hx - x0) / BUCKET)), k0 = Math.max(0, Math.floor((b.z - hz - z0) / BUCKET)), k1 = Math.min(SIDE - 1, Math.floor((b.z + hz - z0) / BUCKET));
        for (let k = k0; k <= k1; k++) for (let q = i0; q <= i1; q++) lists[k * SIDE + q]!.push(i * 2 + mark);
      }
    }
    list = lists.map((l) => Uint32Array.from(l));
    if (this.buckets.size > 12) this.buckets.delete(this.buckets.keys().next().value!);
    this.buckets.set(cell, list);
    return list;
  }
  /** Дома, задевающие клетку 50 м вокруг точки. Читать через pick. */
  near(x: number, z: number): Uint32Array {
    const cell = this.cellAt(x, z);
    if (cell < 0) return NONE;
    const { info } = this.land, i = Math.floor((x - info.x0) / BUCKET) % SIDE, k = Math.floor((z - info.z0) / BUCKET) % SIDE;
    return this.sorted(cell)[k * SIDE + i]!;
  }
  pick(id: number, out: Box): Box { return (id & 1 ? this.small : this.big).read(id >> 1, out); }
  /** Крыша над точкой, м от центра города; −Infinity, если дома нет. */
  /** flat: только плоские крыши, на которых можно стоять. */
  roofAt(x: number, z: number, flat = false): number {
    let top = -Infinity;
    const list = this.near(x, z), { b } = this;
    for (let i = 0; i < list.length; i++) {
      this.pick(list[i]!, b);
      if (flat && b.roof !== ROOF.flat) continue;
      const s = Math.sin(b.yaw), c = Math.cos(b.yaw), dx = x - b.x, dz = z - b.z;
      if (Math.abs(dx * s + dz * c) < b.d / 2 && Math.abs(dx * c - dz * s) < b.w / 2) top = Math.max(top, this.land.heightAt(b.x, b.z) + b.top);
    }
    return top;
  }
}
const NONE = new Uint32Array(0);
