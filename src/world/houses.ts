import earcut from 'earcut';
import { BLD_FLAG, FACADE, ROOF, TILE, decode16, type AnyArray, type CityIndex, type Rect, type Sections } from './format';
import { clamp, makeRandom } from './math';

/** Дом. Объект один на все запросы: значения живут до следующего read(). */
export interface House {
  base: number; bottom: number; top: number;
  facade: number; roof: number; floorH: number; flags: number; seed: number;
  /** Номера цветов в палитре карты. */
  wall: number; cover: number;
  ring0: number; rings: number;
  /** Угол тайла: к нему прибавляются точки контура. */
  ox: number; oz: number;
}

/** Все дома города в компактном виде. Их читают рендер, физика и расчёт света. */
export class Houses {
  readonly outer: Rect;
  readonly wx: number;
  readonly wz: number;
  readonly total: number;
  /** Первый дом тайла; в конце общее число. */
  readonly from: Uint32Array;
  /** Первая точка контура и число точек. */
  readonly ringFrom: Uint32Array;
  readonly ringSize: AnyArray;
  /** x, z относительно угла тайла, 1/64 м. */
  readonly xz: Int16Array;
  private readonly kind: AnyArray;
  private readonly height: Int16Array;
  private readonly seed: AnyArray;
  private readonly firstRing: Uint32Array;
  private readonly view: House = { base: 0, bottom: 0, top: 0, facade: 0, roof: 0, floorH: 3, flags: 0, seed: 0, wall: 0, cover: 0, ring0: 0, rings: 0, ox: 0, oz: 0 };

  constructor(s: Sections, outer: Rect) {
    this.outer = outer;
    this.wx = outer.x1 - outer.x0 + 1;
    this.wz = outer.z1 - outer.z0 + 1;
    const counts = s.bnum!;
    this.from = new Uint32Array(counts.length + 1);
    for (let i = 0; i < counts.length; i++) this.from[i + 1] = this.from[i]! + counts[i]!;
    const n = (this.total = this.from[counts.length]!);
    this.kind = s.bkind!;
    this.height = decode16(s.bh!, 3, new Int16Array(n * 3));
    this.seed = s.bseed!;
    this.firstRing = new Uint32Array(n + 1);
    for (let i = 0; i < n; i++) this.firstRing[i + 1] = this.firstRing[i]! + this.kind[n * 5 + i]!;
    this.ringSize = s.brn!;
    this.ringFrom = new Uint32Array(this.ringSize.length + 1);
    for (let i = 0; i < this.ringSize.length; i++) this.ringFrom[i + 1] = this.ringFrom[i]! + this.ringSize[i]!;
    this.xz = decode16(s.bxz!, 2, new Int16Array(s.bxz!.length / 2));
  }

  /** Номер тайла во внешней сетке или −1. */
  tile(tx: number, tz: number): number {
    const { outer: o } = this;
    return tx < o.x0 || tz < o.z0 || tx > o.x1 || tz > o.z1 ? -1 : (tz - o.z0) * this.wx + tx - o.x0;
  }

  read(i: number, tile: number): House {
    const h = this.view, n = this.total, k = this.kind;
    h.base = this.height[i * 3]! / 50; h.bottom = this.height[i * 3 + 1]! / 50; h.top = this.height[i * 3 + 2]! / 50;
    h.facade = k[i]! & 15; h.roof = k[i]! >> 4; h.floorH = k[n + i]! / 50; h.flags = k[n * 2 + i]!; h.wall = k[n * 3 + i]!; h.cover = k[n * 4 + i]!;
    h.seed = this.seed[i]!;
    h.ring0 = this.firstRing[i]!; h.rings = this.firstRing[i + 1]! - h.ring0;
    h.ox = (this.outer.x0 + (tile % this.wx)) * TILE; h.oz = (this.outer.z0 + Math.floor(tile / this.wx)) * TILE;
    return h;
  }
  /** Точка контура в метрах города. */
  x(h: House, p: number): number { return h.ox + this.xz[p * 2]! / 64; }
  z(h: House, p: number): number { return h.oz + this.xz[p * 2 + 1]! / 64; }

  /** Самая длинная стена: по ней отличаем фасад от торца. */
  longest(h: House): number {
    let m = 0;
    const a = this.ringFrom[h.ring0]!, n = this.ringSize[h.ring0]!;
    for (let i = 0; i < n; i++) { const p = a + i, q = a + ((i + 1) % n); m = Math.max(m, Math.hypot(this.x(h, q) - this.x(h, p), this.z(h, q) - this.z(h, p))); }
    return m;
  }
}

/** Как устроен фасад: шаг окон, окно долями ячейки (ширина, высота, подоконник), как часто балконы. */
interface Style { bay: number; win: readonly [number, number, number]; balconies: number }
const STYLES: Record<number, Style> = {
  [FACADE.khrushchevka]: { bay: 3, win: [0.5, 0.52, 0.3], balconies: 0.55 },
  [FACADE.panel]: { bay: 3.2, win: [0.52, 0.52, 0.28], balconies: 0.6 },
  [FACADE.stalinka]: { bay: 3.3, win: [0.4, 0.58, 0.23], balconies: 0.16 },
  [FACADE.modern]: { bay: 3.3, win: [0.62, 0.62, 0.2], balconies: 0.4 },
  [FACADE.glass]: { bay: 1.5, win: [0.95, 0.93, 0.04], balconies: 0 },
  [FACADE.house]: { bay: 3.4, win: [0.36, 0.44, 0.31], balconies: 0 },
  [FACADE.service]: { bay: 4, win: [0, 0, 0], balconies: 0 },
  [FACADE.canopy]: { bay: 4, win: [0, 0, 0], balconies: 0 },
  [FACADE.public]: { bay: 3.1, win: [0.66, 0.56, 0.25], balconies: 0 },
  [FACADE.shed]: { bay: 6, win: [0, 0, 0], balconies: 0 },
};
/** Рисунок балконов: какие из восьми соседних столбцов окон их имеют. */
const MASKS = [0b01100110, 0b00100100, 0b10011001, 0b00111100, 0b01000010, 0b01011010, 0b11011011, 0b00010001] as const;
/** Признаки стены для шейдера. */
export const WALL = { shop: 1, blind: 2, homes: 4, doors: 8 } as const;

export interface WallPlan { bays: number; width: number; flags: number; mask: number; win: readonly [number, number, number] }
const NO_WINDOW = [0, 0, 0] as const;
/** Разбивка стены на окна и балконы. Одна и та же для стены и для балконов перед ней. */
export function planWall(h: House, len: number, longest: number, side: number): WallPlan {
  const st = STYLES[h.facade]!;
  const homes = h.facade === FACADE.khrushchevka || h.facade === FACADE.panel;
  // Торцы панелек и хрущёвок обычно глухие.
  const blind = len < 1.7 || (homes && len < 14.5 && longest > 24);
  const bays = Math.max(1, Math.round(len / st.bay));
  const shop = (h.flags & BLD_FLAG.shop) !== 0 && !blind;
  const pick = (h.seed * 31 + side * 7) >>> 0;
  const some = st.balconies > 0 && !blind && len > 7 && ((pick * 0x9e3779b1) >>> 0) / 4294967296 < st.balconies + (homes ? 0.35 : 0.1);
  return {
    bays, width: len / bays, win: blind ? NO_WINDOW : st.win,
    flags: (shop ? WALL.shop : 0) | (blind ? WALL.blind : 0) | (h.flags & BLD_FLAG.homes ? WALL.homes : 0) | (!shop && !blind && len > 8 ? WALL.doors : 0),
    mask: some ? MASKS[pick % MASKS.length]! : 0,
  };
}

/** Готовый меш домов одного квартала. Координаты относительно угла квартала. */
export interface BlockMesh {
  x: number; z: number;
  position: Float32Array;
  /** Нормаль и вид: 0 стена, 1 плоская крыша, 2 скатная, 3 карниз. */
  normal: Int8Array;
  /** Номер окна вдоль стены и этаж, 1/256. */
  uv: Int16Array;
  /** Окно: ширина, высота, подоконник долями ячейки; тип фасада. */
  win: Uint8Array;
  /** Зерно дома (два байта), признаки стены, рисунок балконов. */
  mat: Uint8Array;
  /** Цвет; этажей в доме. */
  tint: Uint8Array;
  /** Ширина ячейки и высота этажа, 1/40 м; высота стены над землёй целиком, м; запас. */
  size: Uint8Array;
  index: Uint32Array;
}

class Mesh {
  readonly p: number[] = []; readonly n: number[] = []; readonly uv: number[] = []; readonly w: number[] = []; readonly m: number[] = []; readonly t: number[] = []; readonly s: number[] = []; readonly i: number[] = [];
  /** Общее для всех вершин текущей грани. */
  kind = 0; color = 0;
  readonly win = [0, 0, 0, 0]; readonly mat = [0, 0, 0, 0]; readonly size = [0, 0, 0, 0]; floors = 0;
  readonly nrm = [0, 1, 0];
  vert(x: number, y: number, z: number, u: number, v: number): number {
    this.p.push(x, y, z);
    this.n.push(this.nrm[0]! * 127, this.nrm[1]! * 127, this.nrm[2]! * 127, this.kind);
    this.uv.push(clamp(u * 256, -32768, 32767), clamp(v * 256, -32768, 32767));
    this.w.push(this.win[0]!, this.win[1]!, this.win[2]!, this.win[3]!);
    this.m.push(this.mat[0]!, this.mat[1]!, this.mat[2]!, this.mat[3]!);
    this.t.push((this.color >> 16) & 255, (this.color >> 8) & 255, this.color & 255, this.floors);
    this.s.push(this.size[0]!, this.size[1]!, this.size[2]!, this.size[3]!);
    return this.p.length / 3 - 1;
  }
  /** Многоугольник, нормаль которого смотрит в сторону (hx, hy, hz). */
  face(q: readonly (readonly [number, number, number])[], hx: number, hy: number, hz: number, uv?: readonly (readonly [number, number])[]): void {
    const [a, b, c] = [q[0]!, q[1]!, q[2]!];
    const ex = b[0] - a[0], ey = b[1] - a[1], ez = b[2] - a[2], fx = c[0] - a[0], fy = c[1] - a[1], fz = c[2] - a[2];
    let nx = ey * fz - ez * fy, ny = ez * fx - ex * fz, nz = ex * fy - ey * fx;
    const flip = nx * hx + ny * hy + nz * hz < 0, l = (Math.hypot(nx, ny, nz) || 1) * (flip ? -1 : 1);
    nx /= l; ny /= l; nz /= l;
    this.nrm[0] = nx; this.nrm[1] = ny; this.nrm[2] = nz;
    const p = this.p.length / 3;
    q.forEach((v, i) => this.vert(v[0], v[1], v[2], uv ? uv[i]![0] : 0, uv ? uv[i]![1] : 0));
    for (let i = 2; i < q.length; i++) if (flip) this.i.push(p, p + i, p + i - 1); else this.i.push(p, p + i - 1, p + i);
  }
}

const inset = (a: readonly [number, number], b: readonly [number, number], t: number): [number, number] => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];

/** Высота плоской крыши, на которой можно стоять, или −Infinity: скаты, арки и навесы не годятся. */
export function deckOf(H: Houses, h: House): number {
  if (h.flags & BLD_FLAG.arch || h.facade === FACADE.canopy || h.roof === ROOF.dome || (h.roof !== ROOF.flat && h.rings === 1 && H.ringSize[h.ring0] === 4)) return -Infinity;
  // Плоская крыша утоплена за парапет.
  return Math.max(1, Math.round((h.top - h.base - 0.5) / h.floorH)) >= 3 ? h.top - PARAPET : h.top;
}
const PARAPET = 0.45;

/** Дома нескольких тайлов одним мешем. На окраинах, куда не проехать, без карнизов и подшивки крыш. */
export function buildBlock(H: Houses, tiles: readonly number[], index: CityIndex, x0: number, z0: number): BlockMesh {
  const M = new Mesh(), { palette, detail: d } = index;
  for (const tile of tiles) { const tx = H.outer.x0 + (tile % H.wx), tz = H.outer.z0 + Math.floor(tile / H.wx), fine = tx >= d.x0 && tx <= d.x1 && tz >= d.z0 && tz <= d.z1; for (let b = H.from[tile]!; b < H.from[tile + 1]!; b++) {
    const h = H.read(b, tile);
    const longest = H.longest(h), floors = Math.max(1, Math.round((h.top - h.base - 0.5) / h.floorH));
    const wall = palette[h.wall]!, cover = palette[h.cover]!;
    M.mat[0] = h.seed & 255; M.mat[1] = h.seed >> 8;
    M.floors = Math.min(255, floors);
    M.win[3] = h.facade;
    M.size[1] = Math.min(255, h.floorH * 40); M.size[2] = clamp(h.top - h.base, 0, 255);
    const flat: number[] = [], holes: number[] = [];
    let size = 0;
    for (let r = h.ring0; r < h.ring0 + h.rings; r++) {
      const s = H.ringFrom[r]!, n = H.ringSize[r]!;
      if (r > h.ring0) holes.push(flat.length / 2);
      for (let i = 0; i < n; i++) {
        const p = s + i, q = s + ((i + 1) % n);
        const ax = H.x(h, p) - x0, az = H.z(h, p) - z0, bx = H.x(h, q) - x0, bz = H.z(h, q) - z0;
        flat.push(ax, az);
        size += (ax * bz - bx * az) / 2;
        const len = Math.hypot(bx - ax, bz - az);
        if (len < 0.02) continue;
        const plan = planWall(h, len, longest, i + (r - h.ring0) * 64);
        M.kind = 0; M.color = wall;
        M.win[0] = plan.win[0] * 255; M.win[1] = plan.win[1] * 255; M.win[2] = plan.win[2] * 255;
        M.mat[2] = plan.flags; M.mat[3] = plan.mask;
        M.size[0] = Math.min(255, plan.width * 40);
        M.nrm[0] = (bz - az) / len; M.nrm[1] = 0; M.nrm[2] = -(bx - ax) / len;
        const vb = (h.bottom - h.base) / h.floorH, vt = (h.top - h.base) / h.floorH;
        const k = M.vert(ax, h.bottom, az, 0, vb);
        M.vert(ax, h.top, az, 0, vt); M.vert(bx, h.top, bz, plan.bays, vt); M.vert(bx, h.bottom, bz, plan.bays, vb);
        M.i.push(k, k + 1, k + 2, k, k + 2, k + 3);
      }
    }
    size = Math.abs(size);
    M.win[0] = M.win[1] = M.win[2] = 0; M.mat[2] = M.mat[3] = 0; M.size[0] = 0;
    // Карниз опоясывает сталинки и общественные здания: без него верх дома кажется срезанным.
    if (fine && (h.facade === FACADE.stalinka || h.facade === FACADE.public) && h.roof === ROOF.flat && !(h.flags & BLD_FLAG.arch) && floors >= 2 && size > 120) cornice(M, H, h, x0, z0, wall);
    if (h.roof !== ROOF.flat && h.roof !== ROOF.dome && flat.length === 8) { pitched(M, flat, h, cover, wall, fine); continue; }
    if (h.roof === ROOF.dome) dome(M, flat, h, cover);
    const tri = earcut(flat, holes);
    const deck = h.facade !== FACADE.canopy && floors >= 3 && !(h.flags & BLD_FLAG.arch) ? h.top - PARAPET : h.top;
    const cap = (y: number, up: boolean) => {
      M.kind = 1; M.color = up ? cover : wall;
      M.nrm[0] = 0; M.nrm[1] = up ? 1 : -1; M.nrm[2] = 0;
      const p = M.p.length / 3;
      for (let i = 0; i < flat.length; i += 2) M.vert(flat[i]!, y, flat[i + 1]!, 0, 0);
      for (let i = 0; i < tri.length; i += 3) {
        const [a, c, d] = [tri[i]!, tri[i + 1]!, tri[i + 2]!];
        const s = (flat[c * 2]! - flat[a * 2]!) * (flat[d * 2 + 1]! - flat[a * 2 + 1]!) - (flat[c * 2 + 1]! - flat[a * 2 + 1]!) * (flat[d * 2]! - flat[a * 2]!);
        if (s > 0 === up) M.i.push(p + a, p + d, p + c); else M.i.push(p + a, p + c, p + d);
      }
    };
    if (!(h.flags & BLD_FLAG.arch)) cap(deck, true);
    if (h.bottom > h.base + 2) cap(h.bottom, false);
  } }
  return {
    x: x0, z: z0, position: Float32Array.from(M.p), normal: Int8Array.from(M.n), uv: Int16Array.from(M.uv), win: Uint8Array.from(M.w), mat: Uint8Array.from(M.m), tint: Uint8Array.from(M.t), size: Uint8Array.from(M.s), index: Uint32Array.from(M.i),
  };
}
export const blockBuffers = (b: BlockMesh): ArrayBuffer[] => [b.position, b.normal, b.uv, b.win, b.mat, b.tint, b.size, b.index].map((a) => a.buffer as ArrayBuffer);

/** Выступ по верху стен. */
function cornice(M: Mesh, H: Houses, h: House, x0: number, z0: number, color: number): void {
  const s = H.ringFrom[h.ring0]!, n = H.ringSize[h.ring0]!, out = 0.36, tall = 0.42;
  const px = (i: number) => H.x(h, s + ((i + n) % n)) - x0, pz = (i: number) => H.z(h, s + ((i + n) % n)) - z0;
  const o: [number, number][] = [];
  for (let i = 0; i < n; i++) {
    const [ax, az, bx, bz, cx, cz] = [px(i - 1), pz(i - 1), px(i), pz(i), px(i + 1), pz(i + 1)];
    const l1 = Math.hypot(bx - ax, bz - az) || 1, l2 = Math.hypot(cx - bx, cz - bz) || 1;
    const n1x = (bz - az) / l1, n1z = -(bx - ax) / l1, n2x = (cz - bz) / l2, n2z = -(cx - bx) / l2;
    const k = out / Math.max(0.35, 1 + n1x * n2x + n1z * n2z);
    o.push([bx + (n1x + n2x) * k, bz + (n1z + n2z) * k]);
  }
  M.kind = 3; M.color = color;
  for (let i = 0; i < n; i++) {
    const j = (i + 1) % n, [ax, az, bx, bz] = [px(i), pz(i), px(j), pz(j)], len = Math.hypot(bx - ax, bz - az);
    if (len < 0.4) continue;
    const nx = (bz - az) / len, nz = -(bx - ax) / len, [p, q] = [o[i]!, o[j]!], y1 = h.top + 0.04, y0 = y1 - tall;
    M.face([[p[0], y0, p[1]], [p[0], y1, p[1]], [q[0], y1, q[1]], [q[0], y0, q[1]]], nx, 0, nz);
    M.face([[ax, y0 - 0.12, az], [p[0], y0, p[1]], [q[0], y0, q[1]], [bx, y0 - 0.12, bz]], 0, -1, 0);
    M.face([[ax, y1, az], [p[0], y1, p[1]], [q[0], y1, q[1]], [bx, y1, bz]], 0, 1, 0);
  }
}

/** Скатная крыша на четырёхугольном доме, со свесом. */
function pitched(M: Mesh, flat: readonly number[], h: House, cover: number, wall: number, fine: boolean): void {
  const P = [0, 1, 2, 3].map((i) => [flat[i * 2]!, flat[i * 2 + 1]!] as [number, number]);
  const cx = (P[0]![0] + P[1]![0] + P[2]![0] + P[3]![0]) / 4, cz = (P[0]![1] + P[1]![1] + P[2]![1] + P[3]![1]) / 4;
  const d = (i: number, k: number) => Math.hypot(P[i]![0] - P[k]![0], P[i]![1] - P[k]![1]);
  const s = d(0, 1) >= d(1, 2) ? 0 : 1;
  const W = [P[s]!, P[(s + 1) % 4]!, P[(s + 2) % 4]!, P[(s + 3) % 4]!];
  const long = d(s, (s + 1) % 4), short = d((s + 1) % 4, (s + 2) % 4), over = h.facade === FACADE.house ? 0.45 : 0.55;
  const E = W.map((p): [number, number] => { const kx = p[0] - cx, kz = p[1] - cz, l = Math.hypot(kx, kz) || 1; return [p[0] + (kx / l) * over * 1.35, p[1] + (kz / l) * over * 1.35]; });
  const [A, B, C, D] = E as [[number, number], [number, number], [number, number], [number, number]];
  const rise = Math.min(4.2, short * (h.facade === FACADE.house ? 0.3 : 0.22)), low = h.top - 0.12, ridge = h.top + rise;
  const share = h.roof === ROOF.gable ? 0 : h.roof === ROOF.pyramid ? 0.5 : Math.min(0.5, short / 2 / long);
  const m0 = inset(A, D, 0.5), m1 = inset(B, C, 0.5), r0 = inset(m0, m1, share), r1 = inset(m1, m0, share);
  const at = (p: readonly [number, number], y: number): [number, number, number] => [p[0], y, p[1]];
  M.kind = 2; M.color = cover;
  const slope = Math.hypot(rise, short / 2);
  M.face([at(A, low), at(B, low), at(r1, ridge), at(r0, ridge)], 0, 1, 0, [[0, 0], [long, 0], [long * (1 - share), slope], [long * share, slope]]);
  M.face([at(C, low), at(D, low), at(r0, ridge), at(r1, ridge)], 0, 1, 0, [[0, 0], [long, 0], [long * (1 - share), slope], [long * share, slope]]);
  if (share > 0) {
    M.face([at(B, low), at(C, low), at(r1, ridge)], 0, 1, 0, [[0, 0], [short, 0], [short / 2, slope]]);
    M.face([at(D, low), at(A, low), at(r0, ridge)], 0, 1, 0, [[0, 0], [short, 0], [short / 2, slope]]);
  } else {
    // Фронтон в плоскости стены.
    M.kind = 3; M.color = wall;
    const g0 = inset(W[0]!, W[3]!, 0.5), g1 = inset(W[1]!, W[2]!, 0.5);
    M.face([at(W[1]!, h.top - 0.05), at(W[2]!, h.top - 0.05), at(g1, ridge - 0.06)], g1[0] - cx, 0, g1[1] - cz);
    M.face([at(W[3]!, h.top - 0.05), at(W[0]!, h.top - 0.05), at(g0, ridge - 0.06)], g0[0] - cx, 0, g0[1] - cz);
  }
  if (!fine) return;
  // Подшивка свеса.
  M.kind = 3; M.color = 0x8d867a;
  for (let i = 0; i < 4; i++) { const j = (i + 1) % 4; M.face([at(W[i]!, low), at(E[i]!, low), at(E[j]!, low), at(W[j]!, low)], 0, -1, 0); }
}

/** Купол над зданием. */
function dome(M: Mesh, flat: readonly number[], h: House, cover: number): void {
  let cx = 0, cz = 0, r = Infinity;
  const n = flat.length / 2;
  for (let i = 0; i < n; i++) { cx += flat[i * 2]! / n; cz += flat[i * 2 + 1]! / n; }
  for (let i = 0; i < n; i++) r = Math.min(r, Math.hypot(flat[i * 2]! - cx, flat[i * 2 + 1]! - cz));
  r = Math.min(r * 0.92, 14);
  if (r < 1.5) return;
  M.kind = 2; M.color = cover;
  const N = 16, R = 5, at = (a: number, e: number): [number, number, number] => [cx + Math.sin((a / N) * Math.PI * 2) * Math.cos((e / R) * Math.PI * 0.5) * r, h.top - 0.3 + Math.sin((e / R) * Math.PI * 0.5) * r * 0.95, cz + Math.cos((a / N) * Math.PI * 2) * Math.cos((e / R) * Math.PI * 0.5) * r];
  for (let e = 0; e < R; e++) for (let a = 0; a < N; a++) {
    const m = at(a + 0.5, e + 0.5);
    M.face(e === R - 1 ? [at(a, e), at(a + 1, e), at(0, R)] : [at(a, e), at(a + 1, e), at(a + 1, e + 1), at(a, e + 1)], m[0] - cx, m[1] - h.top + 0.3, m[2] - cz);
  }
}

/** Стены домов одного тайла для столкновений. Координаты относительно угла тайла. */
export function wallColliders(H: Houses, tile: number): { vertices: Float32Array; indices: Uint32Array } | null {
  if (tile < 0) return null;
  const v: number[] = [], ix: number[] = [];
  for (let b = H.from[tile]!; b < H.from[tile + 1]!; b++) {
    const h = H.read(b, tile);
    if (h.facade === FACADE.canopy) continue;
    for (let r = h.ring0; r < h.ring0 + h.rings; r++) {
      const s = H.ringFrom[r]!, n = H.ringSize[r]!, k = v.length / 3;
      for (let i = 0; i < n; i++) {
        const x = H.xz[(s + i) * 2]! / 64, z = H.xz[(s + i) * 2 + 1]! / 64, j = (i + 1) % n;
        v.push(x, h.bottom, z, x, h.top, z);
        ix.push(k + i * 2, k + i * 2 + 1, k + j * 2 + 1, k + i * 2, k + j * 2 + 1, k + j * 2);
      }
    }
    // На плоской крыше стоят: туда садится вертолёт.
    const deck = deckOf(H, h);
    if (deck > -Infinity) {
      const flat: number[] = [], holes: number[] = [], k = v.length / 3;
      for (let r = h.ring0; r < h.ring0 + h.rings; r++) {
        if (r > h.ring0) holes.push(flat.length / 2);
        for (let i = H.ringFrom[r]!; i < H.ringFrom[r]! + H.ringSize[r]!; i++) flat.push(H.xz[i * 2]! / 64, H.xz[i * 2 + 1]! / 64);
      }
      for (let i = 0; i < flat.length; i += 2) v.push(flat[i]!, deck, flat[i + 1]!);
      for (const t of earcut(flat, holes)) ix.push(k + t);
    }
  }
  return ix.length ? { vertices: Float32Array.from(v), indices: Uint32Array.from(ix) } : null;
}

/** Мелочи на фасадах рядом с игроком: балконы, кондиционеры, козырьки, вывески. */
export const DETAIL_KIND = { balcony: 0, loggia: 1, aircon: 2, porch: 3, sign: 4, awning: 5 } as const;
/** kind, x, y, z, yaw наружу, ширина, высота, случайное число 0..1 */
export const DETAIL_STRIDE = 8;
export function facadeDetails(H: Houses, tile: number): Float32Array {
  const out: number[] = [];
  if (tile < 0) return new Float32Array();
  for (let b = H.from[tile]!; b < H.from[tile + 1]!; b++) {
    const h = H.read(b, tile), longest = H.longest(h), rnd = makeRandom(h.seed * 977 + b);
    if (h.facade === FACADE.canopy || h.facade === FACADE.shed) continue;
    const floors = Math.floor((h.top - h.base - 0.4) / h.floorH + 0.02), first = Math.max(0, Math.ceil((h.bottom - h.base) / h.floorH - 0.05));
    for (let r = h.ring0; r < h.ring0 + h.rings; r++) {
      const s = H.ringFrom[r]!, n = H.ringSize[r]!;
      for (let i = 0; i < n; i++) {
        const p = s + i, q = s + ((i + 1) % n), ax = H.x(h, p), az = H.z(h, p), bx = H.x(h, q), bz = H.z(h, q), len = Math.hypot(bx - ax, bz - az);
        if (len < 2.5) continue;
        const plan = planWall(h, len, longest, i + (r - h.ring0) * 64);
        if (plan.flags & WALL.blind) continue;
        const nx = (bz - az) / len, nz = -(bx - ax) / len, yaw = Math.atan2(nx, nz);
        const put = (kind: number, bay: number, y: number, off: number, w: number, tall: number) => { const t = bay / plan.bays; out.push(kind, ax + (bx - ax) * t + nx * off, y, az + (bz - az) * t + nz * off, yaw, w, tall, rnd()); };
        const glazed = h.facade === FACADE.panel || h.facade === FACADE.modern;
        for (let c = 0; c < plan.bays; c++) {
          const has = (plan.mask >> (c & 7)) & 1;
          for (let f = first; f < floors; f++) {
            const y = h.base + f * h.floorH;
            if (has && f >= 1) put(rnd() < (glazed ? 0.8 : 0.45) ? DETAIL_KIND.loggia : DETAIL_KIND.balcony, c + 0.5, y, 0, Math.min(plan.width * 0.92, 3.1), h.floorH);
            else if (plan.win[0] > 0 && f >= 1 && h.facade !== FACADE.glass && rnd() < (plan.flags & WALL.homes ? 0.16 : 0.09)) put(DETAIL_KIND.aircon, c + (rnd() < 0.5 ? 0.12 : 0.88), y + h.floorH * plan.win[2] - 0.1, 0.02, 0.8, 0.55);
          }
        }
        if (h.bottom > h.base + 1) continue;
        if (plan.flags & WALL.shop && len > 4) {
          // Вывеска над витринами: одна на два-три окна.
          for (let c = 0; c < plan.bays;) { const take = Math.min(plan.bays - c, 2 + Math.floor(rnd() * 2)); if (rnd() < 0.82) put(DETAIL_KIND.sign, c + take / 2, h.base + h.floorH * 0.84, 0.06, Math.min(6.5, take * plan.width * 0.86), 0.62); if (rnd() < 0.35) put(DETAIL_KIND.awning, c + take / 2, h.base + h.floorH * 0.74, 0.02, take * plan.width * 0.9, 0.9); c += take; }
        } else if (plan.flags & WALL.doors && plan.flags & WALL.homes) for (let c = doorAt(h.seed); c < plan.bays; c += DOOR_STEP) put(DETAIL_KIND.porch, c + 0.5, h.base + 2.35, 0, 2.2, 0.12);
      }
    }
  }
  return Float32Array.from(out);
}
/** Подъезды: каждая шестая ячейка первого этажа. Шейдер считает так же. */
export const DOOR_STEP = 6;
export const doorAt = (seed: number): number => 1 + (seed % 4);
