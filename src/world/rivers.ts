import { KERB } from './format.ts';

/** Русло реки. Лежит в index.bin, считает tools/water.ts. */
export interface RiverData {
  name: string;
  /** x, z, половина ширины, высота дна подряд по течению. Две точки в одном месте — порог, вода падает с него. */
  p: number[];
  /** Порталы под улицами: x, z левого края, x, z правого, высота дна. */
  doors: number[];
}
export interface LakeData { name: string; /** Уровень воды, м. */ y: number; x0: number; z0: number; x1: number; z1: number; /** Берег: контуры x, z подряд, по 0,4 м. */ shore: number[][] }
export const SHORE = 0.4;
export const FLOW = { concrete: 0, water: 1, fall: 2, dark: 3 } as const;
/** info: вид из FLOW, место по течению, место поперёк. */
export interface FlowMesh { position: number[]; normal: number[]; info: number[]; index: number[] }
export interface RiverPart { x: number; z: number; r: number; bed: FlowMesh; water: FlowMesh }

type Height = (x: number, z: number) => number;
type V = readonly [number, number, number];
const empty = (): FlowMesh => ({ position: [], normal: [], info: [], index: [] });
const PART = 120;

/** Русла кусками: бетонное дно ступенями, наклонные откосы, вода и водосливы. */
export function buildRivers(list: readonly RiverData[], ground: Height, streets: readonly Street[] = []): RiverPart[] {
  const out: RiverPart[] = [];
  for (const { p, doors } of list) {
    const n = p.length / 4, at = [0];
    for (let i = 1; i < n; i++) at.push(at[i - 1]! + Math.hypot(p[i * 4]! - p[i * 4 - 4]!, p[i * 4 + 1]! - p[i * 4 - 3]!));
    /** Направление в точке: среднее по соседям, у порога обе точки получают одно и то же. */
    const dir = (i: number): [number, number] => {
      let a = i, b = i;
      while (a > 0 && at[i]! - at[a]! < 3) a--;
      while (b < n - 1 && at[b]! - at[i]! < 3) b++;
      const x = p[b * 4]! - p[a * 4]!, z = p[b * 4 + 1]! - p[a * 4 + 1]!, l = Math.hypot(x, z) || 1;
      return [x / l, z / l];
    };
    const cut = (i: number) => {
      const x = p[i * 4]!, z = p[i * 4 + 1]!, half = p[i * 4 + 2]!, y = p[i * 4 + 3]!, [tx, tz] = dir(i), batter = Math.min(0.95, half * 0.24), foot = half - batter, depth = half > 2.7 ? 0.24 : 0.12;
      const spot = (lat: number, h: number): V => [x + tz * lat, h, z - tx * lat], top = (side: number): V => { const e = spot(side * (half + 0.06), 0); return [e[0], Math.max(y + 0.5, ground(e[0], e[2]) + KERB - 0.14), e[2]]; };
      return { s: at[i]!, y, half, foot, depth, spot, left: top(1), right: top(-1), wide: foot + (batter * depth) / 1.8 };
    };
    let part: RiverPart | null = null, from = 0;
    const open = (i: number): RiverPart => { from = at[i]!; const q = { x: p[i * 4]!, z: p[i * 4 + 1]!, r: 0, bed: empty(), water: empty() }; out.push(q); return q; };
    const quad = (m: FlowMesh, kind: number | readonly number[], a: V, b: V, c: V, d: V, uv: readonly number[]): void => {
      const o = part!, u = [b[0] - a[0], b[1] - a[1], b[2] - a[2]], v = [c[0] - a[0], c[1] - a[1], c[2] - a[2]], w = [d[0] - a[0], d[1] - a[1], d[2] - a[2]], e = u[0]! ** 2 + u[1]! ** 2 + u[2]! ** 2 > 1e-6 ? u : v, f = e === u ? v : w;
      const nx = e[1]! * f[2]! - e[2]! * f[1]!, ny = e[2]! * f[0]! - e[0]! * f[2]!, nz = e[0]! * f[1]! - e[1]! * f[0]!, l = Math.hypot(nx, ny, nz) || 1, k = m.position.length / 3;
      [a, b, c, d].forEach((q, i) => { m.position.push(q[0] - o.x, q[1], q[2] - o.z); m.normal.push(nx / l, ny / l, nz / l); m.info.push(typeof kind === 'number' ? kind : kind[i]!, uv[i * 2]!, uv[i * 2 + 1]!); o.r = Math.max(o.r, Math.hypot(q[0] - o.x, q[2] - o.z)); });
      m.index.push(k, k + 1, k + 2, k, k + 2, k + 3);
    };
    for (let i = 1; i < n; i++) {
      if (!part || at[i]! - from > PART) part = open(i - 1);
      const a = cut(i - 1), b = cut(i), { bed, water } = part;
      if (b.s - a.s < 0.02) {
        // Водослив: стенка поперёк русла и вода, которая с неё падает.
        const h = a.y - b.y;
        if (h < 0.03) continue;
        const w = a.foot + 0.2, [tx, tz] = dir(i), out = 0.09, move = (q: V): V => [q[0] + tx * out, q[1], q[2] + tz * out];
        quad(bed, FLOW.concrete, a.spot(-w, b.y - 0.05), a.spot(w, b.y - 0.05), a.spot(w, a.y), a.spot(-w, a.y), [-w, 0, w, 0, w, h, -w, h]);
        quad(water, FLOW.fall, move(a.spot(-a.wide, b.y + b.depth * 0.5)), move(a.spot(a.wide, b.y + b.depth * 0.5)), a.spot(a.wide, a.y + a.depth), a.spot(-a.wide, a.y + a.depth), [h, -w, h, w, 0, w, 0, -w]);
        continue;
      }
      const lane = (m: FlowMesh, kind: number, l0: number, r0: number, l1: number, r1: number, up: number, uw: number): void => quad(m, kind, a.spot(r0, a.y + up), a.spot(l0, a.y + up), b.spot(l1, b.y + uw), b.spot(r1, b.y + uw), [a.s, r0, a.s, l0, b.s, l1, b.s, r1]);
      lane(bed, FLOW.concrete, a.foot, -a.foot, b.foot, -b.foot, 0, 0);
      // Под водосливом вода кипит: пена сходит на нет за три метра.
      const len = b.s - a.s, k = i > 1 && at[i - 1]! - at[i - 2]! < 0.02 ? Math.min(0.9, 3 / len) : 0, mix = (p: V, q: V): V => [p[0] + (q[0] - p[0]) * k, p[1] + (q[1] - p[1]) * k, p[2] + (q[2] - p[2]) * k];
      const ar = a.spot(-a.wide, a.y + a.depth), al = a.spot(a.wide, a.y + a.depth), bl = b.spot(b.wide, b.y + b.depth), br = b.spot(-b.wide, b.y + b.depth), wide = a.wide + (b.wide - a.wide) * k, s = a.s + len * k;
      if (k) quad(water, [1.4, 1.4, 1, 1], ar, al, mix(al, bl), mix(ar, br), [a.s, -a.wide, a.s, a.wide, s, wide, s, -wide]);
      quad(water, FLOW.water, k ? mix(ar, br) : ar, k ? mix(al, bl) : al, bl, br, [s, -wide, s, wide, b.s, b.wide, b.s, -b.wide]);
      quad(bed, FLOW.concrete, a.spot(a.foot, a.y), a.left, b.left, b.spot(b.foot, b.y), [a.s, a.foot, a.s, a.foot + 2.2, b.s, b.foot + 2.2, b.s, b.foot]);
      quad(bed, FLOW.concrete, a.right, a.spot(-a.foot, a.y), b.spot(-b.foot, b.y), b.right, [a.s, -a.foot - 2.2, a.s, -a.foot, b.s, -b.foot, b.s, -b.foot - 2.2]);
    }
    // Порталы: бетонная балка и темнота под улицей.
    for (let i = 0; i < doors.length; i += 5) {
      const [lx, lz, rx, rz, y] = doors.slice(i, i + 5) as [number, number, number, number, number], w = Math.hypot(rx - lx, rz - lz);
      if (w < 0.6 || w > 60) continue;
      part = nearest(out, (lx + rx) / 2, (lz + rz) / 2)!;
      // Лицом туда, где русло открыто: обход задан при сборке карты.
      const ux = (rx - lx) / w, uz = (rz - lz) / w, nx = -uz * 0.14, nz = ux * 0.14, e = 0.13 * w, P = (side: number, h: number, k = 1): V => side < 0 ? [lx - ux * e + nx * k, h, lz - uz * e + nz * k] : [rx + ux * e + nx * k, h, rz + uz * e + nz * k];
      const roof = Math.min(ground(lx, lz), ground(rx, rz)) + KERB - 0.62;
      quad(part.bed, FLOW.dark, P(-1, y - 0.1), P(1, y - 0.1), P(1, roof), P(-1, roof), [0, 0, w, 0, w, 1, 0, 1]);
      quad(part.bed, FLOW.concrete, P(-1, roof, 1.6), P(1, roof, 1.6), P(1, roof + 0.62, 1.6), P(-1, roof + 0.62, 1.6), [0, 0, w, 0, w, 0.6, 0, 0.6]);
      if (!onStreet(streets, lx, lz, rx, rz)) parapet(quad, part.bed, [lx - ux * 0.25, ground(lx, lz) + KERB, lz - uz * 0.25], [rx + ux * 0.25, ground(rx, rz) + KERB, rz + uz * 0.25], nx / 0.14, nz / 0.14);
    }
  }
  return out;
}
interface Street { line: readonly number[]; width: number }
/** Лежит ли край русла на проезжей части: там ограду не ставим. */
export function onStreet(streets: readonly Street[], ax: number, az: number, bx: number, bz: number): boolean {
  const w = Math.hypot(bx - ax, bz - az), x0 = Math.min(ax, bx), x1 = Math.max(ax, bx), z0 = Math.min(az, bz), z1 = Math.max(az, bz);
  for (const { line: p, width } of streets) for (let i = 2; i < p.length; i += 2) {
    const px = p[i - 2]!, pz = p[i - 1]!, qx = p[i]!, qz = p[i + 1]!, h = width / 2;
    if (Math.max(px, qx) + h < x0 || Math.min(px, qx) - h > x1 || Math.max(pz, qz) + h < z0 || Math.min(pz, qz) - h > z1) continue;
    const dx = qx - px, dz = qz - pz, l = dx * dx + dz * dz || 1;
    for (let k = -0.25; k <= w + 0.25; k += 0.5) {
      const x = ax + ((bx - ax) * k) / w, z = az + ((bz - az) * k) / w, t = Math.max(0, Math.min(1, ((x - px) * dx + (z - pz) * dz) / l));
      if (Math.hypot(px + dx * t - x, pz + dz * t - z) < h - 0.25) return true;
    }
  }
  return false;
}
type Quad = (m: FlowMesh, kind: number, a: V, b: V, c: V, d: V, uv: readonly number[]) => void;
/** Ограда моста: бетонный цоколь, столбики, два бруса. От a до b по краю улицы, (nx, nz) смотрит на реку. */
export const PARAPET = { height: 1.05, step: 2.6 } as const;
function parapet(quad: Quad, m: FlowMesh, a: V, b: V, nx: number, nz: number): void {
  const w = Math.hypot(b[0] - a[0], b[2] - a[2]), n = Math.max(1, Math.round(w / PARAPET.step));
  /** Брус: вдоль от s до t, м; поперёк от o0 до o1 к реке; по высоте от y0 до y1 над улицей. */
  const box = (s: number, t: number, o0: number, o1: number, y0: number, y1: number, caps = true): void => {
    const q = (u: number, o: number, y: number): V => { const k = u / w; return [a[0] + (b[0] - a[0]) * k + nx * o, a[1] + (b[1] - a[1]) * k + y, a[2] + (b[2] - a[2]) * k + nz * o]; };
    const h = y1 - y0, d = o1 - o0;
    quad(m, FLOW.concrete, q(s, o1, y0), q(t, o1, y0), q(t, o1, y1), q(s, o1, y1), [s, 0, t, 0, t, h, s, h]);
    quad(m, FLOW.concrete, q(t, o0, y0), q(s, o0, y0), q(s, o0, y1), q(t, o0, y1), [t, 0, s, 0, s, h, t, h]);
    quad(m, FLOW.concrete, q(s, o1, y1), q(t, o1, y1), q(t, o0, y1), q(s, o0, y1), [s, 0, t, 0, t, d, s, d]);
    if (y0 > 0.1) quad(m, FLOW.concrete, q(s, o0, y0), q(t, o0, y0), q(t, o1, y0), q(s, o1, y0), [s, 0, t, 0, t, d, s, d]);
    if (!caps) return;
    quad(m, FLOW.concrete, q(s, o0, y0), q(s, o1, y0), q(s, o1, y1), q(s, o0, y1), [0, 0, d, 0, d, h, 0, h]);
    quad(m, FLOW.concrete, q(t, o1, y0), q(t, o0, y0), q(t, o0, y1), q(t, o1, y1), [0, 0, d, 0, d, h, 0, h]);
  };
  box(0, w, -0.03, 0.25, -0.35, 0.24);
  for (let i = 0; i <= n; i++) { const c = Math.min(w - 0.15, Math.max(0.15, (i / n) * w)); box(c - 0.13, c + 0.13, -0.01, 0.23, 0.24, PARAPET.height + 0.05); }
  box(0, w, 0.02, 0.2, PARAPET.height - 0.17, PARAPET.height, false);
  box(0, w, 0.06, 0.16, 0.52, 0.62, false);
}
function nearest(list: readonly RiverPart[], x: number, z: number): RiverPart | undefined { let b: RiverPart | undefined, d = Infinity; for (const q of list) { const e = Math.hypot(q.x - x, q.z - z) - q.r * 0.5; if (e < d) { d = e; b = q; } } return b; }

/** Озёра: где вода и как глубоко. */
export class Lakes {
  readonly list: readonly LakeData[];
  private readonly ground: Height;
  constructor(list: readonly LakeData[], ground: Height) { this.list = list; this.ground = ground; }
  /** Уровень воды в точке. NaN там, где сухо. */
  surface(x: number, z: number): number {
    for (const l of this.list) if (x > l.x0 - 12 && x < l.x1 + 12 && z > l.z0 - 12 && z < l.z1 + 12 && this.ground(x, z) + KERB < l.y && wet(l, x, z)) return l.y;
    return NaN;
  }
  /** Глубина, м. */
  depth(x: number, z: number): number { const y = this.surface(x, z); return y === y ? y - this.ground(x, z) - KERB : 0; }
}
/** Внутри ли контура. Низина рядом с озером ниже его уровня, но сухая. */
export function wet(l: LakeData, x: number, z: number): boolean {
  const u = x / SHORE, v = z / SHORE;
  let w = 0;
  for (const p of l.shore) for (let i = 0, k = p.length - 2; i < p.length; k = i, i += 2) {
    const ay = p[k + 1]!, by = p[i + 1]!;
    if (ay <= v !== by <= v && u < p[k]! + ((v - ay) / (by - ay)) * (p[i]! - p[k]!)) w += by > ay ? 1 : -1;
  }
  return w !== 0;
}
/** Поверхность озера: клетки 10 м там, где под водой хоть один угол. В info — глубина. */
export function lakeMesh(l: LakeData, ground: Height, cell = 10): FlowMesh {
  const m = empty(), ids = new Map<number, number>(), nx = Math.ceil((l.x1 - l.x0) / cell) + 2, nz = Math.ceil((l.z1 - l.z0) / cell) + 2;
  // Узлы воды стоят на узлах рельефа.
  const x0 = Math.floor(l.x0 / cell) * cell - cell, z0 = Math.floor(l.z0 / cell) * cell - cell, W = nx + 2;
  const inside = new Uint8Array(W * (nz + 2));
  for (let k = 0; k < nz + 2; k++) for (let i = 0; i < W; i++) if (wet(l, x0 + i * cell, z0 + k * cell)) inside[k * W + i] = 1;
  const node = (i: number, k: number): number => {
    const key = k * W + i, have = ids.get(key);
    if (have !== undefined) return have;
    const x = x0 + i * cell, z = z0 + k * cell, id = m.position.length / 3;
    m.position.push(x - l.x0, l.y, z - l.z0); m.normal.push(0, 1, 0); m.info.push(l.y - ground(x, z), 0, 0); ids.set(key, id);
    return id;
  };
  for (let k = 0; k < nz + 1; k++) for (let i = 0; i < W - 1; i++) {
    if (!(inside[k * W + i]! | inside[k * W + i + 1]! | inside[(k + 1) * W + i]! | inside[(k + 1) * W + i + 1]!)) continue;
    const a = node(i, k), b = node(i, k + 1), c = node(i + 1, k + 1), d = node(i + 1, k);
    m.index.push(a, b, d, d, b, c);
  }
  return m;
}
