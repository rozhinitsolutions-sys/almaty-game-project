// Припаркованные машины: ряды на стоянках из OSM, карманы вдоль улиц и места у дворовых проездов.
import { makeRandom } from '../src/world/math.ts';
import { QUANT } from '../src/world/format.ts';
import { along, area, buffer, lineLength, Near, Region, shapes, toPath, touches, union, type Box, type Paths, type Pt } from './geo.ts';
import type { Street } from './map-source.ts';

export interface Place { x: number; z: number; yaw: number }
export interface Parking {
  cars: Place[];
  /** Асфальт карманов: добавляется к проезжей части. */
  pockets: Paths;
  /** Линии мест на стоянках: середина, направление, длина. */
  lines: { x: number; z: number; tx: number; tz: number; l: number }[];
}
interface Input { streets: Street[]; lots: Paths; drive: Paths; homes: Paths; paths: Paths; zebras: Paths; stops: Pt[]; fences: Pt[][]; water: Paths; box: Box }

const hash = (s: string) => { let h = 7; for (let i = 0; i < s.length; i++) h = (Math.imul(h, 31) + s.charCodeAt(i)) >>> 0; return h; };
/** Половины занимаемого места: длинная машина с зазором. */
const HL = 2.55, HW = 1.05;

export function park(o: Input): Parking {
  const out: Parking = { cars: [], pockets: [], lines: [] };
  const drive = new Region(o.drive), homes = new Region(o.homes), paths = new Region(o.paths), zebras = new Region(o.zebras), water = new Region(o.water), lots = new Region(o.lots);
  const taken = new Near<Place>(12);
  /** Точки по прямоугольнику: углы, середины сторон, центр. */
  const probe = (x: number, z: number, tx: number, tz: number, hl: number, hw: number, bad: (x: number, z: number) => boolean): boolean => {
    for (const a of [-1, -0.5, 0, 0.5, 1]) for (const b of [-1, 0, 1]) if (bad(x + tx * hl * a + tz * hw * b, z + tz * hl * a - tx * hw * b)) return true;
    return false;
  };
  const fences = new Near<[number, number, number, number]>(20);
  for (const l of o.fences) for (let i = 1; i < l.length; i++) { const [a, b] = [l[i - 1]!, l[i]!]; fences.add({ x0: Math.min(a[0], b[0]), z0: Math.min(a[1], b[1]), x1: Math.max(a[0], b[0]), z1: Math.max(a[1], b[1]) }, [a[0], a[1], b[0], b[1]]); }
  /** Проходит ли забор через место: отрезок против прямоугольника в осях машины. */
  const fenced = (x: number, z: number, tx: number, tz: number, hl: number, hw: number): boolean => {
    for (const f of fences.query({ x0: x, z0: z, x1: x, z1: z }, 4)) {
      const u0 = (f[0] - x) * tx + (f[1] - z) * tz, v0 = (f[0] - x) * tz - (f[1] - z) * tx, du = (f[2] - f[0]) * tx + (f[3] - f[1]) * tz, dv = (f[2] - f[0]) * tz - (f[3] - f[1]) * tx;
      let t0 = 0, t1 = 1;
      for (const [s, d, h] of [[u0, du, hl], [v0, dv, hw]] as const) {
        if (Math.abs(d) < 1e-9) { if (Math.abs(s) > h) t1 = -1; continue; }
        const a = (-h - s) / d, b = (h - s) / d;
        t0 = Math.max(t0, Math.min(a, b)); t1 = Math.min(t1, Math.max(a, b));
      }
      if (t0 <= t1) return true;
    }
    return false;
  };
  const crowded = (x: number, z: number, tx: number, tz: number, hl: number, hw: number): boolean => {
    for (const c of taken.query({ x0: x, z0: z, x1: x, z1: z }, 6)) {
      const dx = c.x - x, dz = c.z - z, cx = Math.sin(c.yaw), cz = Math.cos(c.yaw), k = Math.abs(cx * tx + cz * tz), s = Math.sqrt(Math.max(0, 1 - k * k));
      if (Math.abs(dx * tx + dz * tz) < hl + HL * k + HW * s && Math.abs(dx * tz - dz * tx) < hw + HL * s + HW * k) return true;
    }
    return false;
  };
  const put = (x: number, z: number, yaw: number) => { const p = { x, z, yaw }; out.cars.push(p); taken.add({ x0: x, z0: z, x1: x, z1: z }, p); };
  const blocked = (x: number, z: number) => drive.inside(x, z) || homes.inside(x, z) || paths.inside(x, z) || water.inside(x, z) || zebras.inside(x, z);

  // ── Стоянки ──
  const stall = (x: number, z: number, tx: number, tz: number, share: number, rnd: () => number): void => {
    // tx, tz — вдоль машины.
    const r = rnd(), flip = rnd() < 0.5, jx = (rnd() - 0.5) * 0.3, jl = (rnd() - 0.5) * 0.35, turn = (rnd() - 0.5) * 0.05;
    if (probe(x, z, tx, tz, HL, HW, (a, b) => !lots.inside(a, b) || blocked(a, b)) || crowded(x, z, tx, tz, HL, HW) || fenced(x, z, tx, tz, HL + 0.25, HW + 0.15)) return;
    for (const side of [1, -1]) out.lines.push({ x: x + tz * 1.3 * side, z: z - tx * 1.3 * side, tx, tz, l: 4.9 });
    if (r < share) put(x + tz * jx + tx * jl, z - tx * jx + tz * jl, Math.atan2(tx, tz) + (flip ? Math.PI : 0) + turn);
  };
  // Сначала по обе стороны проезда, который идёт через стоянку.
  for (const s of o.streets) {
    if (s.rank !== 4 || s.passage) continue;
    const len = lineLength(s.line), rnd = makeRandom(hash(s.id));
    for (const side of [1, -1]) for (let d = 4; d < len - 4; d += 2.6) {
      const p = along(s.line, d), off = side * (s.width / 2 + 0.6 + HL);
      const x = p.x + p.tz * off, z = p.z - p.tx * off;
      if (lots.inside(x, z)) stall(x, z, p.tz, -p.tx, 0.7, rnd);
    }
  }
  // Затем остаток площади рядами вдоль самой длинной стороны.
  for (const s of shapes(o.lots)) {
    if (area([s.outer]) < 40) continue;
    let best = 0, tx = 1, tz = 0, ax = 0, az = 0;
    s.outer.forEach((a, i) => { const b = s.outer[(i + 1) % s.outer.length]!, dx = (b.X - a.X) / QUANT, dz = (b.Y - a.Y) / QUANT, l = Math.hypot(dx, dz); if (l > best) { best = l; tx = dx / l; tz = dz / l; ax = a.X / QUANT; az = a.Y / QUANT; } });
    const us = s.outer.map((p) => (p.X / QUANT - ax) * tx + (p.Y / QUANT - az) * tz), vs = s.outer.map((p) => -(p.X / QUANT - ax) * tz + (p.Y / QUANT - az) * tx);
    const [u0, u1, v0, v1] = [Math.min(...us), Math.max(...us), Math.min(...vs), Math.max(...vs)], rnd = makeRandom(Math.abs(Math.round(ax * 7 + az * 13)) + 1), flip = v1 < -v0 ? -1 : 1;
    // Ряд, проезд 6 м, два ряда спина к спине, проезд и так далее.
    const deep = v1 - v0;
    for (let v = 0.35 + HL, row = 0; v < deep; v += row++ % 2 ? 5.3 : 11.3) for (let u = u0 + 1.4; u < u1; u += 2.6) {
      const w = v * flip, x = ax + tx * u - tz * w, z = az + tz * u + tx * w;
      stall(x, z, -tz, tx, 0.62, rnd);
    }
  }

  // ── Карманы вдоль улиц и во дворах ──
  const stops = new Near<Pt>(40);
  for (const p of o.stops) stops.add({ x0: p[0], z0: p[1], x1: p[0], z1: p[1] }, p);
  for (const s of o.streets) {
    if (s.rank < 1 || s.passage || s.sub === 'parking_aisle' || s.cls === 'living_street') continue;
    const yard = s.rank === 4, len = lineLength(s.line), rnd = makeRandom(hash(s.id) + 5);
    if (len < 16) continue;
    for (const side of [1, -1]) {
      // Группами: несколько машин, потом свободный участок.
      let d = 7 + rnd() * 9;
      while (d < len - 7) {
        const nose = yard && rnd() < 0.45, step = nose ? 2.55 : 5.7, count = 2 + Math.floor(rnd() * (nose ? 7 : yard ? 4 : 6)), full = yard ? 0.8 : 0.86;
        for (let i = 0; i < count && d < len - 6; i++, d += step) {
          const p = along(s.line, d), depth = nose ? 5 : 2.15, off = side * (s.width / 2 + depth / 2), r = rnd(), j = rnd(), f = rnd();
          const x = p.x + p.tz * off, z = p.z - p.tx * off, hx = nose ? HL : HW;
          if (!touches({ x0: x, z0: z, x1: x, z1: z }, o.box, 24)) continue;
          // Прямоугольник вдоль улицы, без нахлёста на полотно.
          const mx = x + p.tz * side * 0.12, mz = z - p.tx * side * 0.12, half = step / 2;
          if (probe(mx, mz, p.tx, p.tz, half + 0.25, depth / 2 - 0.08, (a, b) => blocked(a, b) || lots.inside(a, b))) continue;
          if (homes.nearest(x, z, depth / 2 + 0.7) || crowded(x, z, p.tx, p.tz, half, depth / 2) || fenced(x, z, p.tx, p.tz, half + 0.2, depth / 2 + 0.2)) continue;
          // Выезды и углы оставляем свободными: иначе из двора не видно дороги.
          const clear = yard ? 3 : 6.5;
          if ([1, -1].some((e) => drive.inside(x + p.tx * (half + clear) * e, z + p.tz * (half + clear) * e) || zebras.inside(x + p.tx * (half + 4) * e, z + p.tz * (half + 4) * e))) continue;
          if (!yard && [...stops.query({ x0: x, z0: z, x1: x, z1: z }, 16)].some((q) => Math.hypot(q[0] - x, q[1] - z) < 16)) continue;
          const a = off - side * (depth / 2 + 0.5), b = off + side * (depth / 2);
          const corner = (l: number, w: number): Pt => [p.x + p.tx * l + p.tz * w, p.z + p.tz * l - p.tx * w];
          const ring = toPath([corner(-half - 0.12, a), corner(half + 0.12, a), corner(half + 0.12, b), corner(-half - 0.12, b)]);
          out.pockets.push(area([ring]) > 0 ? ring : [...ring].reverse());
          if (r > full) { taken.add({ x0: x, z0: z, x1: x, z1: z }, { x, z, yaw: Math.atan2(p.tx, p.tz) }); continue; }
          const slip = (j - 0.5) * 0.24, along2 = nose ? 0 : (f - 0.5) * 0.5;
          // Вдоль дороги машины смотрят по ходу своей стороны, во дворах как придётся.
          const yaw = nose ? Math.atan2(p.tz * side, -p.tx * side) + (f < 0.35 ? Math.PI : 0) : Math.atan2(p.tx, p.tz) + ((yard ? f < 0.5 : side > 0 && !s.oneway) ? Math.PI : 0);
          put(x + p.tx * along2 + p.tz * slip * (hx === HL ? 0.6 : 1), z + p.tz * along2 - p.tx * slip * (hx === HL ? 0.6 : 1), yaw + (j - 0.5) * 0.05);
        }
        d += (yard ? 6 : 9) + rnd() * (yard ? 26 : 34);
      }
    }
  }
  out.pockets = union(out.pockets);
  return out;
}
export const wideLines = (list: { line: Pt[]; width: number }[], extra: number): Paths => union(...list.map((w) => buffer([toPath(w.line)], w.width / 2 + extra, false)));
