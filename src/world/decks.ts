import { KERB } from './format.ts';

/** Полотно моста или тоннеля: дорога на своей высоте. Лежит в index.bin, считает tools/decks.ts. */
export interface DeckData {
  /** x, z, y подряд по оси. */
  p: number[];
  /** Ширина проезжей части, м. */
  w: number;
  /** Участки, где остаются оба этажа: тоннель под улицей или пролёт над ней, от и до по оси, м. */
  free: [number, number][];
  /** Места опор под пролётом, м по оси. */
  piers: number[];
  name: string;
}
export const DECK = { wall: 0.3, parapet: 0.85, slab: 0.8, cut: 0.15, floor: 0.2, step: 4 } as const;

type Height = (x: number, z: number) => number;
export interface DeckMesh { position: number[]; normal: number[]; index: number[]; /** Закрыто ли сверху (0…1) и место по оси, м. */ info: number[] }
const empty = (): DeckMesh => ({ position: [], normal: [], index: [], info: [] });
/** Кусок полотна для рендера и физики. */
export interface DeckPart { x: number; z: number; r: number; road: DeckMesh; walls: DeckMesh; /** Разметка: u, v, вид рядом с каждой точкой. */ paint: DeckMesh; /** Светильники тоннеля. */ lamps: DeckMesh; /** Скат лестницы только для физики и ступени только для вида. */ ramp?: DeckMesh; steps?: DeckMesh }
interface Spot { s: number; lat: number; tx: number; tz: number; y: number }

export class Deck {
  readonly data: DeckData; readonly half: number; readonly at: number[] = [0]; readonly length: number;
  readonly x0: number; readonly z0: number; readonly x1: number; readonly z1: number;
  private readonly ground: Height;
  constructor(data: DeckData, ground: Height) {
    this.data = data; this.half = data.w / 2; this.ground = ground;
    const { p } = data;
    let x0 = Infinity, z0 = Infinity, x1 = -Infinity, z1 = -Infinity;
    for (let i = 0; i < p.length; i += 3) {
      if (i) this.at.push(this.at[this.at.length - 1]! + Math.hypot(p[i]! - p[i - 3]!, p[i + 1]! - p[i - 2]!));
      x0 = Math.min(x0, p[i]!); x1 = Math.max(x1, p[i]!); z0 = Math.min(z0, p[i + 1]!); z1 = Math.max(z1, p[i + 1]!);
    }
    const pad = this.half + 1;
    this.x0 = x0 - pad; this.z0 = z0 - pad; this.x1 = x1 + pad; this.z1 = z1 + pad; this.length = this.at[this.at.length - 1]!;
  }
  /** Ближайшее место на оси, если точка над полотном (с запасом pad). */
  spot(x: number, z: number, out: Spot, pad = 0): boolean {
    if (x < this.x0 || x > this.x1 || z < this.z0 || z > this.z1) return false;
    const { p } = this.data, reach = this.half + pad;
    let best = reach * reach;
    let hit = false;
    for (let i = 3; i < p.length; i += 3) {
      const ax = p[i - 3]!, az = p[i - 2]!, ex = p[i]! - ax, ez = p[i + 1]! - az, l2 = ex * ex + ez * ez;
      if (l2 < 1e-6) continue;
      const raw = ((x - ax) * ex + (z - az) * ez) / l2, t = raw < 0 ? 0 : raw > 1 ? 1 : raw;
      // За торцами полотна уже обычная земля.
      if ((i === 3 && raw < -0.002) || (i === p.length - 3 && raw > 1.002)) continue;
      const dx = x - ax - ex * t, dz = z - az - ez * t, d = dx * dx + dz * dz;
      if (d > best) continue;
      best = d; hit = true;
      const l = Math.sqrt(l2), k = i / 3 - 1;
      out.tx = ex / l; out.tz = ez / l; out.s = this.at[k]! + l * t; out.lat = dx * out.tz - dz * out.tx; out.y = p[i - 1]! + (p[i + 2]! - p[i - 1]!) * t;
    }
    return hit;
  }
  /** Точка оси: место, направление, высота. */
  point(s: number, out: { x: number; z: number; y: number; tx: number; tz: number }): void {
    const { p } = this.data, { at } = this;
    let k = 1;
    while (k < at.length - 1 && at[k]! < s) k++;
    const i = k * 3, l = at[k]! - at[k - 1]! || 1, t = Math.min(1, Math.max(0, (s - at[k - 1]!) / l));
    out.x = p[i - 3]! + (p[i]! - p[i - 3]!) * t; out.z = p[i - 2]! + (p[i + 1]! - p[i - 2]!) * t; out.y = p[i - 1]! + (p[i + 2]! - p[i - 1]!) * t;
    // Направление плавное: стенки на изгибах не рвутся.
    const a = Math.max(0, k - 2) * 3, b = Math.min(at.length - 1, k + 1) * 3, near = (j: number, n: number): number => p[j + 3 + n]! - p[j + n]!;
    const u = t < 0.5 ? a : (k - 1) * 3, v = t < 0.5 ? (k - 1) * 3 : b - 3, w = t < 0.5 ? t + 0.5 : t - 0.5;
    const n = (j: number): [number, number] => { const x = near(j, 0), z = near(j, 1), q = Math.hypot(x, z) || 1; return [x / q, z / q]; }, [ax, az] = n(u), [bx, bz] = n(v), x = ax + (bx - ax) * w, z = az + (bz - az) * w, q = Math.hypot(x, z) || 1;
    out.tx = x / q; out.tz = z / q;
  }
  /** Поперёк дорога повторяет склон у концов и становится ровной там, где ушла от земли. */
  lay(x: number, z: number, q: Spot): number {
    const cx = x - q.lat * q.tz, cz = z + q.lat * q.tx, c = this.ground(cx, cz), k = 1 - Math.min(1, Math.abs(q.y - c) / 1.2);
    return k > 0 ? q.y + (this.ground(x, z) - c) * k : q.y;
  }
  free(s: number, pad = 0): boolean { for (const [a, b] of this.data.free) if (s > a - pad && s < b + pad) return true; return false; }
}

/** Ниже этого перепада дорога обходится без парапета, м. */
const LOW = 0.3;
const CELL = 20, NONE: readonly number[] = [];
/** Все полотна города. */
export class Decks {
  readonly list: Deck[];
  private readonly ground: Height;
  private readonly cells = new Map<number, number[]>();
  private readonly q: Spot = { s: 0, lat: 0, tx: 0, tz: 1, y: 0 };
  constructor(data: readonly DeckData[], ground: Height) {
    this.ground = ground;
    this.list = data.map((d) => new Deck(d, ground));
    this.list.forEach((d, i) => { for (let s = 0; s <= d.length; s += CELL / 4) { const o = { x: 0, z: 0, y: 0, tx: 0, tz: 1 }; d.point(s, o); const r = Math.ceil((d.half + 2) / CELL); const cx = Math.floor(o.x / CELL), cz = Math.floor(o.z / CELL); for (let b = -r; b <= r; b++) for (let a = -r; a <= r; a++) { const key = (cx + a + 4096) * 8192 + cz + b + 4096, l = this.cells.get(key); if (!l) this.cells.set(key, [i]); else if (!l.includes(i)) l.push(i); } } });
  }
  private near(x: number, z: number): readonly number[] | undefined { return this.cells.get((Math.floor(x / CELL) + 4096) * 8192 + Math.floor(z / CELL) + 4096); }

  /** Высота полотна i в точке. Там, где сходятся съезды, поверхности соседей сливаются в одну. NaN вне полотна. */
  surface(i: number, x: number, z: number, pad = 0): number {
    const d = this.list[i]!, { q } = this;
    if (!d.spot(x, z, q, pad)) return NaN;
    const own = d.lay(x, z, q), wo = Math.max(0.02, d.half + pad - Math.abs(q.lat));
    let y = own * wo, w = wo;
    for (const k of this.near(x, z) ?? NONE) {
      if (k === i) continue;
      const o = this.list[k]!;
      if (!o.spot(x, z, q, pad)) continue;
      const v = o.lay(x, z, q);
      if (Math.abs(v - own) > 1.6) continue;
      const wk = Math.max(0.02, o.half + pad - Math.abs(q.lat));
      y += v * wk; w += wk;
    }
    return y / w;
  }
  /**
   * Верх земли или полотна в точке. y — откуда смотрим: берётся ближайшая поверхность не выше него.
   * Без y на пролёте отвечает улица на земле, а в выемке и на насыпи — само полотно: другой поверхности там нет.
   */
  height(x: number, z: number, top: number, y = NaN): number {
    const near = this.near(x, z);
    if (!near) return top;
    let best = NaN, open = false, lowest = top;
    for (const i of near) {
      const d = this.list[i]!;
      if (!d.spot(x, z, this.q)) continue;
      const free = d.free(this.q.s), v = this.surface(i, x, z);
      if (!free) open = true;
      if (free && !(y === y)) continue;
      lowest = Math.min(lowest, v);
      if (y === y ? v <= y + 1.6 && !(best > v) : !(best > v)) best = v;
    }
    if (!open && (y === y ? top <= y + 1.6 : true) && !(best > top)) best = top;
    return best === best ? best : lowest;
  }
  /** Идёт ли путь (x, z подряд) по полотну, а не через него. */
  follows(p: readonly number[]): boolean {
    let on = 0, off = 0;
    for (let i = 2; i < p.length; i += 2) {
      const ex = p[i]! - p[i - 2]!, ez = p[i + 1]! - p[i - 1]!, l = Math.hypot(ex, ez), n = Math.max(1, Math.round(l / 4));
      if (l < 0.05) continue;
      for (let k = 0; k < n; k++) {
        const t = (k + 0.5) / n, x = p[i - 2]! + ex * t, z = p[i - 1]! + ez * t;
        for (const j of this.near(x, z) ?? NONE) { const d = this.list[j]!; if (!d.spot(x, z, this.q)) continue; if (Math.abs(ex * this.q.tx + ez * this.q.tz) / l > 0.94) on++; else off++; }
      }
    }
    return on > off;
  }
  /** Высота дороги, которая идёт по курсу (tx, tz): вдоль полотна это оно само, поперёк — улица на земле. */
  along(x: number, z: number, tx: number, tz: number, top: number): number {
    for (const i of this.near(x, z) ?? NONE) if (this.list[i]!.spot(x, z, this.q) && Math.abs(tx * this.q.tx + tz * this.q.tz) > 0.94) return this.surface(i, x, z);
    return this.height(x, z, top);
  }
  /** Лежит ли здесь полотно, идущее по курсу (tx, tz). */
  aligned(x: number, z: number, tx: number, tz: number): boolean {
    for (const i of this.near(x, z) ?? NONE) if (this.list[i]!.spot(x, z, this.q) && Math.abs(tx * this.q.tx + tz * this.q.tz) > 0.94) return true;
    return false;
  }
  /** Рядом ли какое-нибудь полотно. */
  close(x: number, z: number, pad: number): boolean { for (const i of this.near(x, z) ?? NONE) if (this.list[i]!.spot(x, z, this.q, pad)) return true; return false; }
  /** На каком-нибудь пролёте или в тоннеле, где есть и второй этаж. */
  split(x: number, z: number): boolean { for (const i of this.near(x, z) ?? NONE) { const d = this.list[i]!; if (d.spot(x, z, this.q, 0.6) && d.free(this.q.s, 1)) return true; } return false; }
  /** Лежит ли точка на чужом полотне: там парапет не нужен. */
  private foreign(i: number, x: number, z: number, y: number): boolean {
    for (const k of this.near(x, z) ?? NONE) if (k !== i && this.list[k]!.spot(x, z, this.q, 0.4) && Math.abs(this.q.y - y) < 2.5) return true;
    return false;
  }

  /** Полотно кусками примерно по 60 м. lanes — число полос для разметки. */
  build(lanes: (w: number) => number): DeckPart[] {
    const out: DeckPart[] = [];
    this.list.forEach((d, i) => { const n = Math.max(1, Math.round(d.length / 60)); for (let k = 0; k < n; k++) out.push(this.part(d, i, (d.length * k) / n, (d.length * (k + 1)) / n, lanes(d.data.w))); });
    return out;
  }

  private part(d: Deck, id: number, s0: number, s1: number, lanes: number): DeckPart {
    const road = empty(), walls = empty(), paint = empty(), lamps = empty(), o = { x: 0, z: 0, y: 0, tx: 0, tz: 1 }, G = this.ground;
    d.point((s0 + s1) / 2, o);
    const cx = o.x, cz = o.z;
    const stops = new Set<number>([s0, s1]);
    for (let s = Math.ceil(s0 / 2.5) * 2.5; s < s1; s += 2.5) if (s - s0 > 0.4 && s1 - s > 0.4) stops.add(s);
    for (const f of d.data.free) for (const s of f) if (s > s0 && s < s1) stops.add(s);
    const at = [...stops].sort((a, b) => a - b);
    const quad = (m: DeckMesh, a: number[], b: number[], c: number[], e: number[], info: [number, number, number, number, number, number, number, number]): void => {
      const u = [b[0]! - a[0]!, b[1]! - a[1]!, b[2]! - a[2]!], v = [c[0]! - a[0]!, c[1]! - a[1]!, c[2]! - a[2]!], n = [u[1]! * v[2]! - u[2]! * v[1]!, u[2]! * v[0]! - u[0]! * v[2]!, u[0]! * v[1]! - u[1]! * v[0]!], l = Math.hypot(n[0]!, n[1]!, n[2]!) || 1, k = m.position.length / 3;
      for (const q of [a, b, c, e]) { m.position.push(q[0]! - cx, q[1]!, q[2]! - cz); m.normal.push(n[0]! / l, n[1]! / l, n[2]! / l); }
      m.info.push(...info); m.index.push(k, k + 1, k + 2, k, k + 2, k + 3);
    };
    /** Срез полотна в месте s. */
    const slice = (s: number) => {
      d.point(s, o);
      const { x, z, tx, tz, y } = o, spot = (lat: number): [number, number] => [x + tz * lat, z - tx * lat];
      const top = (lat: number): number => { const [px, pz] = spot(lat), v = this.surface(id, px, pz, 0.5); return v === v ? v : y; };
      return { s, y, tx, tz, spot, top };
    };
    type Cut = ReturnType<typeof slice>;
    const cuts = at.map(slice), N = Math.max(2, Math.round(d.data.w / 3)), edge = d.half + DECK.floor;
    // Асфальт.
    cuts.forEach((c, i) => {
      for (let k = 0; k <= N; k++) {
        const lat = -edge + (2 * edge * k) / N, [x, z] = c.spot(lat);
        road.position.push(x - cx, c.top(lat), z - cz); road.normal.push(0, 1, 0); road.info.push(cover(d, c.s, c.y - G(x, z)), c.s);
        if (i && k) { const b = i * (N + 1) + k, a = b - N - 1; road.index.push(a - 1, b - 1, a, a, b - 1, b); }
      }
    });
    // Стены и парапеты: одна коробка вдоль края, от нижней поверхности до верха парапета.
    const box = (a: Cut, b: Cut, side: number, ya: [number, number], yb: [number, number], capA: boolean, capB: boolean, dark: [number, number]): void => {
      const i0 = side * d.half, i1 = side * (d.half + DECK.wall), P = (c: Cut, lat: number, y: number): number[] => { const [x, z] = c.spot(lat); return [x, y, z]; }, info = (k = 0): [number, number, number, number, number, number, number, number] => [dark[0], a.s, dark[1], b.s, dark[1], b.s, dark[0], a.s].map((v) => v + k) as [number, number, number, number, number, number, number, number];
      const face = (p: number[], q: number[], r: number[], t: number[], f: typeof info extends () => infer R ? R : never, flip: boolean) => { if (flip) quad(walls, q, p, t, r, [f[2], f[3], f[0], f[1], f[6], f[7], f[4], f[5]]); else quad(walls, p, q, r, t, f); };
      const f = info(), left = side > 0;
      face(P(a, i0, ya[0]), P(b, i0, yb[0]), P(b, i0, yb[1]), P(a, i0, ya[1]), f, !left); // к дороге
      face(P(b, i1, yb[0]), P(a, i1, ya[0]), P(a, i1, ya[1]), P(b, i1, yb[1]), [0, b.s, 0, a.s, 0, a.s, 0, b.s], !left); // наружу
      face(P(a, i0, ya[1]), P(b, i0, yb[1]), P(b, i1, yb[1]), P(a, i1, ya[1]), f, !left);
      face(P(b, i0, yb[0]), P(a, i0, ya[0]), P(a, i1, ya[0]), P(b, i1, yb[0]), f, !left);
      if (capA) face(P(a, i1, ya[0]), P(a, i0, ya[0]), P(a, i0, ya[1]), P(a, i1, ya[1]), f, !left);
      if (capB) face(P(b, i0, yb[0]), P(b, i1, yb[0]), P(b, i1, yb[1]), P(b, i0, yb[1]), f, !left);
    };
    for (const side of [1, -1]) {
      let was = false;
      for (let i = 1; i < cuts.length; i++) {
        const a = cuts[i - 1]!, b = cuts[i]!, mid = (a.s + b.s) / 2, free = d.free(mid), lat = side * (d.half + DECK.wall / 2);
        const span = (c: Cut): [number, number] => {
          const [x, z] = c.spot(lat), g = G(x, z), y = c.top(side * d.half);
          if (free) return y < g ? [y - 0.3, g - 0.05] : [y - DECK.slab, y + DECK.parapet];
          // У самого конца полотна ограждения нет: сюда сбоку вливаются съезды.
          if (Math.abs(y - g) < LOW) return [Math.min(y, g) - 0.5, Math.max(y, g) - 0.01];
          return [Math.min(y, g) - 0.5, Math.max(y, g + KERB) + DECK.parapet];
        };
        const [mx, mz] = slice(mid).spot(side * (d.half + DECK.wall)), my = a.top(side * d.half), off = my - G(mx, mz);
        const need = free || (Math.abs(off) > 0.08 && !this.foreign(id, mx, mz, my));
        if (need) box(a, b, side, span(a), span(b), !was, false, [cover(d, a.s + 0.01, -9), cover(d, b.s - 0.01, -9)]);
        if ((!need || i === cuts.length - 1) && (was || need)) { const c = need ? b : a, y = span(c); box(c, c, side, y, y, false, true, [0, 0]); }
        was = need;
      }
    }
    // Перекрытие тоннеля или низ пролёта.
    for (let i = 1; i < cuts.length; i++) {
      const a = cuts[i - 1]!, b = cuts[i]!;
      if (!d.free((a.s + b.s) / 2)) continue;
      const under = (c: Cut, lat: number): number[] => { const [x, z] = c.spot(lat), g = G(x, z), y = c.top(Math.max(-d.half, Math.min(d.half, lat))); return [x, c.y < g ? g - DECK.slab : y - DECK.slab, z]; }, dark: [number, number, number, number, number, number, number, number] = [1, a.s, 1, a.s, 1, b.s, 1, b.s];
      for (const [l0, l1] of [[-edge, 0], [0, edge]] as const) quad(walls, under(a, l0), under(a, l1), under(b, l1), under(b, l0), dark);
      const [mx, mz] = a.spot(0);
      if (a.y > G(mx, mz)) continue;
      // Светильники двумя рядами: горят и днём.
      for (const l of [-0.45, 0.45]) { const w = 0.14, u = l * d.half, dip = (q: number[]): number[] => [q[0]!, q[1]! - 0.06, q[2]!]; if (Math.floor(b.s / 5) !== Math.floor(a.s / 5)) quad(lamps, dip(under(a, u - w)), dip(under(a, u + w)), dip(under(b, u + w)), dip(under(b, u - w)), dark); }
    }
    // Торцы: портал тоннеля с парапетом наверху, устой под пролётом.
    for (const [f0, f1] of d.data.free) for (const [s, dir] of [[f0, -1], [f1, 1]] as const) {
      if (s < s0 || s >= s1 || s < 1 || s > d.length - 1) continue;
      const c = slice(s), e = slice(s + dir * DECK.wall), P = (q: Cut, lat: number, y: number): number[] => { const [x, z] = q.spot(lat); return [x, y, z]; }, lo = -d.half - DECK.wall, hi = d.half + DECK.wall, dark: [number, number, number, number, number, number, number, number] = [0, s, 0, s, 0, s, 0, s];
      const g = (lat: number): number => { const [x, z] = c.spot(lat); return G(x, z); }, low = c.y < g(0);
      const yb = (lat: number): number => (low ? g(lat) - DECK.slab : g(lat) - 0.6), yt = (lat: number): number => (low ? g(lat) + KERB + DECK.parapet : c.top(Math.max(-d.half, Math.min(d.half, lat))) - 0.06);
      // Две грани поперёк дороги, верх и низ. Обход зависит от того, с какой стороны торец.
      const both = (p: number[], q: number[], r: number[], t: number[], flip: boolean) => { if (flip) quad(walls, q, p, t, r, dark); else quad(walls, p, q, r, t, dark); };
      both(P(e, hi, yb(hi)), P(e, lo, yb(lo)), P(e, lo, yt(lo)), P(e, hi, yt(hi)), dir > 0);
      both(P(c, lo, yb(lo)), P(c, hi, yb(hi)), P(c, hi, yt(hi)), P(c, lo, yt(lo)), dir > 0);
      both(P(e, hi, yt(hi)), P(e, lo, yt(lo)), P(c, lo, yt(lo)), P(c, hi, yt(hi)), dir > 0);
      both(P(e, lo, yb(lo)), P(e, hi, yb(hi)), P(c, hi, yb(hi)), P(c, lo, yb(lo)), dir > 0);
    }
    for (const s of d.data.piers) {
      if (s < s0 || s >= s1) continue;
      const c = slice(s), n = d.data.w > 9 ? 2 : 1, R = 0.55;
      for (let k = 0; k < n; k++) {
        const [px, pz] = c.spot(n === 1 ? 0 : (k - 0.5) * d.data.w * 0.52), y0 = G(px, pz) - 0.4, y1 = c.y - DECK.slab + 0.02;
        for (let j = 0; j < 10; j++) { const a = (j / 10) * Math.PI * 2, b = ((j + 1) / 10) * Math.PI * 2, A = [px + Math.cos(a) * R, pz + Math.sin(a) * R], B = [px + Math.cos(b) * R, pz + Math.sin(b) * R]; quad(walls, [B[0]!, y0, B[1]!], [A[0]!, y0, A[1]!], [A[0]!, y1, A[1]!], [B[0]!, y1, B[1]!], [0, s, 0, s, 0, s, 0, s]); }
      }
    }
    // Разметка: пунктир между полосами и сплошная у краёв. u, v нужны материалу краски.
    const line = (from: number, to: number, lat: number, w: number): void => {
      const n = Math.max(1, Math.ceil((to - from) / 2.5));
      for (let k = 0; k < n; k++) {
        const a = slice(from + ((to - from) * k) / n), b = slice(from + ((to - from) * (k + 1)) / n), P = (c: Cut, l: number): number[] => { const [x, z] = c.spot(l); return [x, c.top(l) + 0.014, z]; }, da = cover(d, a.s, c0(a)), db = cover(d, b.s, c0(b));
        quad(paint, P(a, lat - w), P(b, lat - w), P(b, lat + w), P(a, lat + w), [da, a.s, db, b.s, db, b.s, da, a.s]);
      }
    };
    const c0 = (c: Cut): number => { const [x, z] = c.spot(0); return c.y - G(x, z); };
    for (let k = 1; k < lanes; k++) for (let s = Math.ceil(s0 / 6) * 6; s + 2.4 <= s1; s += 6) line(s, s + 2.4, (k / lanes - 0.5) * d.data.w, 0.06);
    if (lanes > 1) for (const side of [1, -1]) line(s0, s1, side * (d.half - 0.32), 0.06);
    let r = 0;
    for (let i = 0; i < road.position.length; i += 3) r = Math.max(r, Math.hypot(road.position[i]!, road.position[i + 2]!));
    return { x: cx, z: cz, r: r + 2, road, walls, paint, lamps };
  }
}
/** Насколько место закрыто сверху: 1 в глубине тоннеля, у портала плавно спадает. */
function cover(d: Deck, s: number, off: number): number {
  if (off > -3) return 0;
  let best = 0;
  for (const [a, b] of d.data.free) best = Math.max(best, Math.min(1, Math.max(0, (Math.min(s - a, b - s) + 3) / 11)));
  return best;
}
