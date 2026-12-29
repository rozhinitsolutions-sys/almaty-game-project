// Дорога на Медеу: настоящая ось из OSM, полка на склоне, отбойники, лес вокруг. Результат кладётся в land.bin.
import { FINE, FINE_BASE, FINE_UNIT, type Pad } from '../src/world/regionFormat.ts';
import { type Pt } from './geo.ts';
import { GONDOLA, SUMMIT } from '../src/world/cableway.ts';
import { lineOf, load, type Row } from './map-source.ts';

/** Точки оси через столько метров. */
export const STEP = 4;
export interface Way { name: string; width: number; pts: Pt[]; y: number[] }

const dist = (a: Pt, b: Pt) => Math.hypot(a[0] - b[0], a[1] - b[1]);
const ease = (t: number) => { t = Math.min(1, Math.max(0, t)); return t * t * (3 - 2 * t); };

/** Кратчайший путь по отрезкам OSM между двумя точками. */
function chain(rows: Row[], from: Pt, to: Pt): Pt[] {
  const nodes: Pt[] = [], links: { to: number; line: Pt[]; len: number }[][] = [];
  const node = (p: Pt) => { let i = nodes.findIndex((q) => dist(p, q) < 1.5); if (i < 0) { i = nodes.length; nodes.push(p); links.push([]); } return i; };
  for (const r of rows) {
    const l = lineOf(r), a = node(l[0]!), b = node(l[l.length - 1]!), len = l.reduce((s, p, i) => (i ? s + dist(p, l[i - 1]!) : 0), 0);
    links[a]!.push({ to: b, line: l, len }); links[b]!.push({ to: a, line: [...l].reverse(), len });
  }
  const pick = (p: Pt) => nodes.reduce((m, q, i) => (dist(p, q) < dist(p, nodes[m]!) ? i : m), 0), s = pick(from), t = pick(to);
  const best = nodes.map(() => Infinity), back: ({ from: number; line: Pt[] } | null)[] = nodes.map(() => null), open = new Set([s]);
  best[s] = 0;
  while (open.size) {
    let u = -1;
    for (const i of open) if (u < 0 || best[i]! < best[u]!) u = i;
    open.delete(u);
    for (const e of links[u]!) if (best[u]! + e.len < best[e.to]!) { best[e.to] = best[u]! + e.len; back[e.to] = { from: u, line: e.line }; open.add(e.to); }
  }
  if (best[t] === Infinity) throw new Error(`Нет пути ${from} → ${to}`);
  const parts: Pt[][] = [];
  for (let i = t; i !== s; i = back[i]!.from) parts.unshift(back[i]!.line);
  return parts.flatMap((l, i) => (i ? l.slice(1) : l));
}

/** Углы скругляются, точки встают через равные шаги. */
function even(line: Pt[], rounds = 3): Pt[] {
  let l = line;
  for (let r = 0; r < rounds; r++) { const o: Pt[] = [l[0]!]; for (let i = 1; i < l.length; i++) { const a = l[i - 1]!, b = l[i]!; if (i > 1) o.push([a[0] * 0.75 + b[0] * 0.25, a[1] * 0.75 + b[1] * 0.25]); if (i < l.length - 1) o.push([a[0] * 0.25 + b[0] * 0.75, a[1] * 0.25 + b[1] * 0.75]); } o.push(l[l.length - 1]!); l = o; }
  let total = 0;
  for (let i = 1; i < l.length; i++) total += dist(l[i - 1]!, l[i]!);
  const n = Math.max(2, Math.round(total / STEP)), out: Pt[] = [];
  let i = 1, d = 0;
  for (let k = 0; k <= n; k++) {
    const want = (total * k) / n;
    while (i < l.length - 1 && d + dist(l[i - 1]!, l[i]!) < want) d += dist(l[i - 1]!, l[i++]!);
    const s = dist(l[i - 1]!, l[i]!) || 1, t = Math.min(1, Math.max(0, (want - d) / s));
    out.push([l[i - 1]![0] + (l[i]![0] - l[i - 1]![0]) * t, l[i - 1]![1] + (l[i]![1] - l[i - 1]![1]) * t]);
  }
  return out;
}

/** Продольный профиль: сглажен, не круче 12%, концы на заданной высоте. */
function profile(pts: Pt[], at: (x: number, z: number) => number, first?: number, last?: number, grade = 0.12): number[] {
  const n = pts.length, h = pts.map((p) => at(p[0], p[1])), soft = (a: number[], sigma: number) => a.map((_, i) => { let v = 0, m = 0; const r = Math.min(Math.ceil((sigma * 2.5) / STEP), i, n - 1 - i); for (let q = -r; q <= r; q++) { const g = Math.exp(-0.5 * ((q * STEP) / sigma) ** 2); v += a[i + q]! * g; m += g; } return v / m; });
  let y = soft(h, 45);
  const pin = (v: number | undefined, end: number) => { if (v === undefined) return; const d = v - y[end]!; for (let i = 0; i < n; i++) y[i]! += d * (1 - ease((Math.abs(i - end) * STEP) / 160)); };
  pin(first, 0); pin(last, n - 1);
  const most = grade * STEP;
  for (let r = 0; r < 9000; r++) { let moved = 0; for (let i = 1; i < n; i++) { const d = y[i]! - y[i - 1]!, e = Math.abs(d) - most; if (e > 1e-3) { const k = Math.sign(d) * e * 0.5; if (i - 1 > 0 || first === undefined) y[i - 1]! += k; if (i < n - 1 || last === undefined) y[i]! -= k; moved = Math.max(moved, e); } } if (moved < 0.01) break; }
  const a = y[0]!, b = y[n - 1]!;
  y = soft(y, 14);
  y[0] = a; y[n - 1] = b;
  return y;
}

/** Оси: подъём от города до катка, серпантин по улице Эдельвейс, спуск по западной дороге, гребень плотины. */
export function ways(at: (x: number, z: number) => number, core: { x1: number; z1: number }): Way[] {
  const rows = load('region/segment').filter((r) => r.box.x0 > 2900 && r.box.z0 > 6500 && r.box.z1 < 14950 && r.subtype === 'road'), kerey = rows.filter((r) => /^улица Керей-Жанибек/.test(r.name ?? '') && !/service|unknown/.test(r.class ?? '')), edel = rows.filter((r) => /Эдельвейс/.test(r.name ?? ''));
  const up = even(chain(kerey, [2997, 6617], [9378, 11370]));
  // Начало за краем подробной карты: до него дорогу рисует она.
  const cut = up.findIndex((p) => p[1] > core.z1), a = up[cut - 1]!, b = up[cut]!, t = (core.z1 - a[1]) / (b[1] - a[1]), main = even([[a[0] + (b[0] - a[0]) * t, core.z1], ...up.slice(cut)], 0);
  const y0 = profile(main, at, at(main[0]![0], main[0]![1])), end = y0[y0.length - 1]!;
  const east = even(chain(edel, [9378, 11370], [9553, 12249])), y1 = profile(east, at, end), top = y1[y1.length - 1]!;
  // Западная дорога в OSM односторонняя и начинается там же.
  const west = even(chain(kerey.filter((r) => r.box.z0 > 11340 && r.box.z1 < 12500), [9378, 11370], [9553, 12249])), y2 = profile(west, at, end, top);
  // От плотины к верхней станции: у моста через Горельник и на серпантинах полка врезана в склон.
  const high = even(chain(rows.filter((r) => /^улица Керей-Жанибек/.test(r.name ?? '') && r.box.z0 > 12200), [9553, 12249], [11103, 14791])), y3 = profile(high, at, top, undefined, 0.165);
  return [{ name: 'улица Керей-Жанибек хандар', width: 10, pts: main, y: y0 }, { name: 'улица Эдельвейс', width: 8.6, pts: east, y: y1 }, { name: 'Западный серпантин', width: 8.6, pts: west, y: y2 }, { name: 'Дорога на Шымбулак', width: 8, pts: high, y: y3 }];
}

export interface GorgeSource {
  /** Сетка всего города: левый верхний угол, шаг, клеток по сторонам. */
  x0: number; z0: number; step: number; nx: number; nz: number;
  /** Высота той же земли, но без огрубления до 50 м, и грубая. */
  fine(x: number, z: number): number; coarse(x: number, z: number): number;
  core: { x0: number; z0: number; x1: number; z1: number };
  crown(x: number, z: number): number; roof(x: number, z: number): number; road(x: number, z: number): number;
  log(...a: unknown[]): void;
}

const mixN = (i: number, k: number, s: number) => { let h = Math.imul(i, 374761393) ^ Math.imul(k, 668265263) ^ Math.imul(s, 1274126177); h = Math.imul(h ^ (h >>> 13), 1103515245); return ((h ^ (h >>> 16)) >>> 0) / 4294967296; };
const noise = (x: number, z: number, s: number) => { const i = Math.floor(x), k = Math.floor(z), a = ease(x - i), b = ease(z - k); return (mixN(i, k, s) * (1 - a) + mixN(i + 1, k, s) * a) * (1 - b) + (mixN(i, k + 1, s) * (1 - a) + mixN(i + 1, k + 1, s) * a) * b - 0.5; };

/** Плотина Медеу: насыпь с ровным гребнем. На общей сетке рельефа она расплылась. */
const CREST: Pt[] = [[9478, 12362], [9500, 12365], [10019, 12399], [10060, 12402]], CREST_Y = 1113;
export function dam(x: number, z: number): number {
  let best = Infinity;
  for (let i = 1; i < CREST.length; i++) { const [ax, az] = CREST[i - 1]!, ex = CREST[i]![0] - ax, ez = CREST[i]![1] - az, t = Math.min(1, Math.max(0, ((x - ax) * ex + (z - az) * ez) / (ex * ex + ez * ez))); best = Math.min(best, Math.hypot(ax + ex * t - x, az + ez * t - z)); }
  return best > 420 ? -Infinity : CREST_Y - Math.max(0, best - 9) / 2.05;
}

/** Каток и стоянка перед ним: середина, полуразмеры, курс. */
const STATIONS = [GONDOLA, SUMMIT].flatMap(({ low, high }) => { const yaw = Math.atan2(high.x - low.x, high.z - low.z); return [{ ...low, a: 17, b: 12, yaw }, { ...high, a: 17, b: 12, yaw }]; });
const RINK = { x: 9419, z: 11591, a: 142, b: 96, yaw: 0.68 }, LOT = { x: 9405, z: 11448, a: 46, b: 25, yaw: 1.25 }, TOP = { x: 11149, z: 14803, a: 47, b: 23, yaw: 1.37 };
/** Площадки на пути реки: там она идёт в трубе. */
export const overPad = (x: number, z: number, wide = 6): boolean => [RINK, LOT, TOP].some((p) => { const s = Math.sin(p.yaw), c = Math.cos(p.yaw), dx = x - p.x, dz = z - p.z; return Math.abs(dx * s + dz * c) < p.a + wide && Math.abs(dx * c - dz * s) < p.b + wide; });
export function buildGorge(q: GorgeSource) {
  const { step, core } = q, list = ways(q.fine, core), sub = step / FINE;
  // Каток: чаша в долине; перед ним стоянка на высоте дороги.
  const level = list[0]!.y[list[0]!.y.length - 1]!, pads: Pad[] = [{ ...RINK, y: level + 2, paved: false }, { ...LOT, y: level + 0.6, paved: true }, { ...TOP, y: list[3]!.y[list[3]!.y.length - 1]!, paved: true }, ...STATIONS.map((s) => ({ ...s, y: q.fine(s.x, s.z), paved: false }))];
  /** Насколько точка внутри площадки: 1 на ней, 0 дальше полосы откоса. */
  const onPad = (p: Pad, x: number, z: number, slope = 22): number => { const s = Math.sin(p.yaw), c = Math.cos(p.yaw), dx = x - p.x, dz = z - p.z, u = Math.abs(dx * s + dz * c) - p.a, v = Math.abs(dx * c - dz * s) - p.b, d = Math.hypot(Math.max(0, u), Math.max(0, v)); return 1 - ease(d / slope); };

  // ── Какие клетки уточняются ──
  const near = 105, cells = new Set<number>(), key = (i: number, k: number) => k * q.nx + i;
  const take = (x: number, z: number, r: number) => { const i0 = Math.floor((x - r - q.x0) / step), i1 = Math.floor((x + r - q.x0) / step), k0 = Math.floor((z - r - q.z0) / step), k1 = Math.floor((z + r - q.z0) / step); for (let k = k0; k <= k1; k++) for (let i = i0; i <= i1; i++) { const cx = q.x0 + (i + 0.5) * step, cz = q.z0 + (k + 0.5) * step; if (Math.hypot(cx - x, cz - z) < r && !inCore(cx, cz)) cells.add(key(i, k)); } };
  const inCore = (x: number, z: number) => x > core.x0 && x < core.x1 && z > core.z0 && z < core.z1;
  for (const w of list) w.pts.forEach((p, i) => { if (i % 5 === 0) take(p[0], p[1], near + 30); });
  for (const p of pads) take(p.x, p.z, p.a + 90);
  // Наверху, на 2850 м, можно выйти и пройтись.
  take(SUMMIT.high.x, SUMMIT.high.z, 100);
  for (let i = 0; i <= 20; i++) take(CREST[0]![0] + ((CREST[3]![0] - CREST[0]![0]) * i) / 20, CREST[0]![1] + ((CREST[3]![1] - CREST[0]![1]) * i) / 20 - 30, 115);
  const own = (i: number, k: number) => cells.has(key(i, k)) || inCore(q.x0 + (i + 0.5) * step, q.z0 + (k + 0.5) * step);

  // ── Высоты ──
  const B = 30, samples = new Map<number, { x: number; z: number; y: number; half: number }[]>(), bucket = (x: number, z: number) => Math.floor((x - q.x0) / B) * 4096 + Math.floor((z - q.z0) / B);
  for (const w of list) w.pts.forEach((p, i) => { const b = bucket(p[0], p[1]); (samples.get(b) ?? samples.set(b, []).get(b)!).push({ x: p[0], z: p[1], y: w.y[i]!, half: w.width / 2 }); });
  const around = (x: number, z: number, f: (s: { x: number; z: number; y: number; half: number }, d: number) => void) => { for (let b = -1; b <= 1; b++) for (let a = -1; a <= 1; a++) for (const s of samples.get(bucket(x + a * B, z + b * B)) ?? []) f(s, Math.hypot(s.x - x, s.z - z)); };
  const node = (gi: number, gk: number): number => {
    const x = q.x0 + gi * sub, z = q.z0 + gk * sub, i = Math.floor(gi / FINE), k = Math.floor(gk / FINE);
    // До ближайшей неуточнённой клетки: у неё высота обязана лечь на грубую сетку.
    let edge = 40;
    for (let b = -1; b <= 1; b++) for (let a = -1; a <= 1; a++) { if (own(i + a, k + b)) continue; const lx = q.x0 + (i + a) * step, lz = q.z0 + (k + b) * step; edge = Math.min(edge, Math.hypot(Math.max(lx - x, 0, x - lx - step), Math.max(lz - z, 0, z - lz - step))); }
    const low = q.coarse(x, z), t = ease(edge / 40), steep = Math.min(1, Math.hypot(q.fine(x + 12, z) - q.fine(x - 12, z), q.fine(x, z + 12) - q.fine(x, z - 12)) / 8), calm = z < core.z1 + 1000 && x < core.x1 + 1000 ? 0 : 1;
    let h = low + (q.fine(x, z) + (noise(x / 38, z / 38, 1) * 3.4 + noise(x / 13, z / 13, 2) * 1.1) * steep * calm - low) * t;
    for (const p of pads) { const f = onPad(p, x, z) * t; h += (p.y - (p.paved ? 0.3 : 0) - h) * f; }
    let y = 0, m = 0, gap = Infinity, cap = Infinity;
    around(x, z, (s, d) => { const g = 1 / (d * d + 1) ** 2; y += s.y * g; m += g; gap = Math.min(gap, d - s.half); if (d < s.half + 5.6) cap = Math.min(cap, s.y - 0.35); });
    if (m) { const f = (1 - ease((gap - 3.5) / 15)) * (edge > 0 ? 1 : 0); h += (y / m - 0.35 - h) * f; if (edge > 0) h = Math.min(h, cap); }
    return h;
  };
  const known = new Map<number, number>(), at = (gi: number, gk: number) => { const id = gk * 8192 + gi; let h = known.get(id); if (h === undefined) known.set(id, (h = Math.round(node(gi, gk) / FINE_UNIT) * FINE_UNIT)); return h; };
  const ids = [...cells].sort((a, b) => a - b), side = FINE + 1, heights = new Int16Array(ids.length * side * side);
  ids.forEach((id, n) => { const i = id % q.nx, k = Math.floor(id / q.nx); for (let b = 0; b < side; b++) for (let a = 0; a < side; a++) heights[(n * side + b) * side + a] = Math.round((at(i * FINE + a, k * FINE + b) - FINE_BASE) / FINE_UNIT); });
  const ground = (x: number, z: number): number => { const gx = (x - q.x0) / sub, gz = (z - q.z0) / sub, i = Math.floor(gx), k = Math.floor(gz), a = gx - i, b = gz - k; return (at(i, k) * (1 - a) + at(i + 1, k) * a) * (1 - b) + (at(i, k + 1) * (1 - a) + at(i + 1, k + 1) * a) * b; };

  // ── Отбойники там, где за обочиной обрыв ──
  const rails: number[] = [];
  let railed = 0;
  list.forEach((w, self) => {
    const n = w.pts.length, raw = [new Uint8Array(n), new Uint8Array(n)], half = w.width / 2;
    w.pts.forEach((p, i) => {
      const a = w.pts[Math.max(0, i - 1)]!, b = w.pts[Math.min(n - 1, i + 1)]!, l = dist(a, b) || 1, lx = (b[1] - a[1]) / l, lz = -(b[0] - a[0]) / l;
      for (const s of [0, 1]) { const k = s ? -1 : 1, d = (half + 11) * k; if (w.y[i]! - ground(p[0] + lx * d, p[1] + lz * d) > 2.4) for (let e = Math.max(0, i - 3); e <= Math.min(n - 1, i + 3); e++) raw[s]![e] = 1; }
    });
    w.pts.forEach((p, i) => {
      let v = 0;
      // Там, где сходятся две дороги, проезд открыт.
      const shared = list.some((o, k) => k !== self && o.pts.some((c, j) => (j < 12 || j > o.pts.length - 13) && dist(c, p) < o.width / 2 + half + 5));
      if (!shared && pads.every((e) => !e.paved || onPad(e, p[0], p[1], 8) < 0.5)) v = raw[0]![i]! | (raw[1]![i]! << 1);
      rails.push(v); if (v) railed++;
    });
  });

  // ── Лес ──
  const trees: number[][] = [], count: number[] = [], CELL = 6.25;
  for (const id of ids) {
    const x0 = q.x0 + (id % q.nx) * step, z0 = q.z0 + Math.floor(id / q.nx) * step, from = trees.length;
    for (let b = 0; b < step / CELL; b++) for (let a = 0; a < step / CELL; a++) {
      const gi = Math.round(x0 / CELL) + a, gk = Math.round(z0 / CELL) + b, x = x0 + (a + mixN(gi, gk, 5)) * CELL, z = z0 + (b + mixN(gi, gk, 6)) * CELL;
      let gap = Infinity;
      around(x, z, (s, d) => { gap = Math.min(gap, d - s.half); });
      if (gap < 4.2 || q.roof(x, z) > 0.04 || q.road(x, z) > 0.35 && gap > 16 || pads.some((p) => onPad(p, x, z, 10) > 0)) continue;
      // Ель держится на северных склонах, на южных только кусты и одиночные деревья.
      const y = ground(x, z);
      if (dam(x, z) > y - 2.5) continue;
      const sx = (ground(x + 6, z) - ground(x - 6, z)) / 12, sz = (ground(x, z + 6) - ground(x, z - 6)) / 12, north = Math.min(1, Math.max(0, sz * 1.6 + 0.12)), high = ease((y - 420) / 260), group = noise(x / 46, z / 46, 9) + 0.5;
      const want = Math.min(0.85, q.crown(x, z) * 0.5 * (0.5 + group) + north * high * 0.75 * group * 1.4 + (1 - high) * 0.1 * group) * (Math.hypot(sx, sz) > 1.1 ? 0.3 : 1);
      if (mixN(gi, gk, 7) > want) continue;
      // Выше плотины растёт тянь-шаньская ель, из лиственных только редкая берёза и рябина.
      const alp = ease((y - 960) / 160), r = mixN(gi, gk, 8), kind = r < alp * 0.93 ? 4 : alp > 0.5 ? (r < 0.97 ? 3 : 5) : r < 0.12 + high * 0.6 * (0.35 + north) ? 4 : r < 0.62 ? 3 : r < 0.78 ? 5 : r < 0.9 ? 1 : 0, size = kind === 4 ? 0.75 + mixN(gi, gk, 10) * 1.05 : 0.6 + mixN(gi, gk, 10) * 0.55;
      trees.push([Math.min(255, Math.floor(((x - x0) / step) * 256)), Math.min(255, Math.floor(((z - z0) / step) * 256)), kind, Math.round(size * 128)]);
    }
    count.push(Math.min(255, trees.length - from));
  }
  q.log(`ущелье: клеток ${ids.length}, дорог ${(list.reduce((s, w) => s + w.pts.length * STEP, 0) / 1000).toFixed(1)} км, отбойников ${((railed * STEP) / 1000).toFixed(1)} км, деревьев ${trees.length}, каток на ${(level + 2).toFixed(0)} м от центра`);
  const delta = Int16Array.from(heights, (v, i) => (i % side ? v - heights[i - 1]! : i % (side * side) ? v - heights[i - side]! : v));
  /** Свободен ли участок: дома из карты иногда заходят на полотно. */
  const free = (x: number, z: number, w: number, d: number, yaw: number): boolean => {
    if (!cells.has(key(Math.floor((x - q.x0) / step), Math.floor((z - q.z0) / step)))) return true;
    const sn = Math.sin(yaw), cs = Math.cos(yaw), nw = Math.ceil(w / 5), nd = Math.ceil(d / 5);
    for (let i = 0; i <= nw; i++) for (let j = 0; j <= nd; j++) {
      const a = (j / nd - 0.5) * d, b = (i / nw - 0.5) * w, px = x + sn * a + cs * b, pz = z + cs * a - sn * b;
      let gap = Infinity;
      around(px, pz, (s, e) => { gap = Math.min(gap, e - s.half); });
      if (gap < 3.4 || pads.some((p) => onPad(p, px, pz, 4) > 0.2)) return false;
    }
    return true;
  };
  return {
    ground, free, info: { step: STEP, ways: list.map((w) => ({ name: w.name, width: w.width, n: w.pts.length })), pads },
    sections: { gid: Uint32Array.from(ids), gh: delta, gp: Float32Array.from(list.flatMap((w) => w.pts.flatMap((p, i) => [p[0], w.y[i]!, p[1]]))), gr: Uint8Array.from(rails), gtn: Uint8Array.from(count), gt: Uint8Array.from([0, 1, 2, 3].flatMap((c) => trees.map((t) => t[c]!))) },
  };
}
/** Участок этой дороги рисуется своей лентой, общая ему не нужна. */
export const ownRoad = (r: Row): boolean => /Керей-Жанибек|Эдельвейс/.test(r.name ?? '') && !/service/.test(r.class ?? '') && r.box.x0 > 2900 && r.box.z0 > 6500 && r.box.z1 < 14800;
