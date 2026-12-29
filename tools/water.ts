// Реки и озёра: настоящая ширина русла, высота дна по порогам, чаши озёр. Общее для рельефа, кусков карты и игры.
import type { LakeData, RiverData } from '../src/world/rivers.ts';
import { CELL } from '../src/world/format.ts';
import { along, area, boxOf, buffer, intersect, lineLength, Near, Region, subtract, toPath, touches, union, type Box, type Paths, type Pt } from './geo.ts';
import { CORE, lineOf, load, polysOf, WORLD, type Row } from './map-source.ts';

/** Ширина, если рядом нет ни одного порога из OSM, м. Для больших рек — средняя по их же порогам. */
const USUAL: readonly [RegExp, number][] = [[/Есентай/, 12.6], [/Малая Алма/, 6.8], [/Большая Алма/, 10]];
const usual = (r: Row): number => USUAL.find(([n]) => n.test(r.name ?? ''))?.[1] ?? (r.class === 'river' ? 4.4 : r.class === 'canal' ? 2.4 : 1.8);
/** Глубина русла от берега до гребня порога, м. Измерений в открытых данных нет, это оценка. */
const depthOf = (w: number): number => (w > 5.5 ? 2.1 : w > 3 ? 1.6 : 1.1);
const STEP = 4, REACH = 420, FALL = 0.85;

/** Русло: ось, половина ширины в каждой точке и пороги, м по оси. */
export interface Channel { name: string; line: Pt[]; box: Box; s: number[]; half: number[]; weirs: number[]; depth: number }
let cache: Channel[] | null = null;
export function channels(): Channel[] {
  if (cache) return cache;
  const rows = load('water').filter((r) => r.t === 'LineString' && /river|canal|stream/.test(r.class ?? '') && !/culvert|yes/.test(r.tags?.tunnel ?? '') && touches(r.box, CORE, 40));
  const weirs = load('infrastructure').filter((r) => r.class === 'weir' && r.t === 'LineString' && touches(r.box, CORE, 500)).map(lineOf);
  const near = new Near<{ a: Pt; b: Pt }>(60);
  for (const l of weirs) near.add(boxOf(l), { a: l[0]!, b: l[l.length - 1]! });
  // Замеры одной реки общие для всех её кусков: у куска без порогов ширина соседнего.
  const known = new Map<string, { x: number; z: number; w: number }[]>();
  const raw = rows.map((r) => {
    const line = lineOf(r), len = lineLength(line), marks: { s: number; w: number; off: number }[] = [], seen = new Set<object>();
    for (let s = 0; s <= len; s += 1) {
      const p = along(line, s);
      for (const q of near.query({ x0: p.x, z0: p.z, x1: p.x, z1: p.z }, 2)) {
        if (seen.has(q)) continue;
        const mx = (q.a[0] + q.b[0]) / 2 - p.x, mz = (q.a[1] + q.b[1]) / 2 - p.z, ex = q.b[0] - q.a[0], ez = q.b[1] - q.a[1];
        if (Math.abs(mx * p.tx + mz * p.tz) > 0.7 || Math.hypot(mx, mz) > 6) continue;
        const w = Math.abs(ex * p.tz - ez * p.tx);
        if (w < 2 || w > 32) continue;
        seen.add(q); marks.push({ s, w, off: mx * p.tz - mz * p.tx });
        if (r.name) (known.get(r.name) ?? known.set(r.name, []).get(r.name)!).push({ x: p.x, z: p.z, w });
      }
    }
    return { r, line, len, marks };
  });
  cache = raw.filter((q) => q.len > 8).map(({ r, line, len, marks }) => {
    const base = usual(r), n = Math.max(1, Math.round(len / STEP)), s: number[] = [], half: number[] = [], pts: Pt[] = [];
    for (let i = 0; i <= n; i++) {
      const at = (len * i) / n, p = along(line, at);
      let w = 0, off = 0, k = 0;
      const lo = marks.filter((m) => m.s <= at).at(-1), hi = marks.find((m) => m.s > at);
      if (lo && hi && hi.s - lo.s < REACH) { const t = (at - lo.s) / (hi.s - lo.s); w = lo.w + (hi.w - lo.w) * t; off = lo.off + (hi.off - lo.off) * t; }
      else {
        for (const q of known.get(r.name ?? '') ?? []) { const d = Math.hypot(q.x - p.x, q.z - p.z); if (d < REACH) { const g = 1 / (d + 6) ** 2; w += q.w * g; k += g; } }
        w = k ? w / k : base;
        const m = lo && hi ? (at - lo.s < hi.s - at ? lo : hi) : lo ?? hi;
        if (m) off = m.off * Math.max(0, 1 - Math.abs(m.s - at) / 60);
      }
      s.push(at); half.push(w / 2); pts.push([p.x + p.tz * off, p.z - p.tx * off]);
    }
    return { name: r.name ?? '', line: pts, box: boxOf(pts), s, half, weirs: marks.map((m) => m.s), depth: depthOf(half.reduce((a, b) => a + b, 0) / half.length * 2) };
  });
  return cache;
}
/** Русло сверху: полоса переменной ширины. */
export function bedOf(c: Channel): Paths {
  const out: Paths = [];
  for (let i = 1; i < c.line.length; i++) out.push(...buffer([toPath([c.line[i - 1]!, c.line[i]!])], (c.half[i - 1]! + c.half[i]!) / 2, true));
  return union(out);
}

// ───────── Озёра ─────────
export interface Lake { name: string; polys: Paths; region: Region; box: Box; level: number; deep: number; nodes: number[]; rim: { o: number; y: number }[] }
let pools: Lake[] | null = null;
/** Вода, которой хватает на чашу со своим уровнем. Молы и дорожки поверх воды из неё вырезаны. */
export function lakes(): Lake[] {
  if (pools) return pools;
  const water = load('water').filter((r) => /Polygon/.test(r.t) && r.class !== 'river' && !/pool|fountain/.test(`${r.class} ${r.subtype}`) && touches(r.box, CORE)), moles = load('infrastructure').filter((r) => r.class === 'breakwater' && r.t === 'LineString');
  pools = [];
  const beds = union(...channels().map(bedOf));
  for (const r of water) {
    const polys = polysOf([r]);
    if (area(polys) < 1200) continue;
    // Разлив самой реки, обведённый контуром, — это русло, а не озеро.
    if (area(intersect(polys, beds)) > area(polys) * 0.25) continue;
    const cut = moles.filter((m) => touches(m.box, r.box)).map((m) => toPath(lineOf(m))), shape = cut.length ? subtract(polys, buffer(cut, 6)) : polys;
    pools.push({ name: r.name ?? '', polys: shape, region: new Region(shape), box: r.box, level: NaN, nodes: [], rim: [], deep: /Сайран/.test(r.name ?? '') ? 6 : 1.4 });
  }
  return pools;
}
/** Чаша, пологий берег и плотина в сетке высот. Заодно запоминает уровень воды. */
export function carveLakes(grid: Float32Array, nx: number, nz: number, log: (...a: unknown[]) => void): void {
  const dams = load('infrastructure').filter((r) => r.class === 'dam' && /Polygon/.test(r.t));
  for (const l of lakes()) {
    const { box } = l, big = area(l.polys) > 50000, at: { o: number; x: number; z: number }[] = [];
    // Пруд меняет землю только у самой воды, иначе на соседней улице выходит бугор.
    const PAD = big ? 70 : 10, RIM = big ? 90 : PAD;
    for (let k = Math.max(0, Math.floor((box.z0 - RIM - WORLD.z0) / CELL)); k <= Math.min(nz, Math.ceil((box.z1 + RIM - WORLD.z0) / CELL)); k++) for (let i = Math.max(0, Math.floor((box.x0 - RIM - WORLD.x0) / CELL)); i <= Math.min(nx, Math.ceil((box.x1 + RIM - WORLD.x0) / CELL)); i++) at.push({ o: k * (nx + 1) + i, x: WORLD.x0 + i * CELL, z: WORLD.z0 + k * CELL });
    // Радар видит саму воду: уровень большого озера — низкий процентиль внутри контура.
    const h = at.filter((p) => (big ? l.region.inside(p.x, p.z) : l.region.inside(p.x, p.z) || l.region.nearest(p.x, p.z, 8))).map((p) => grid[p.o]!).sort((a, b) => a - b);
    if (!h.length) continue;
    l.level = +(h[Math.floor(h.length * (big ? 0.12 : 0.4))]! - (big ? 0 : 0.3)).toFixed(2);
    const wall = big ? new Region(polysOf(dams.filter((d) => touches(d.box, box, 40)))) : null;
    for (const p of at) {
      const e = l.region.nearest(p.x, p.z, RIM), d = e ? e.d : RIM, L = l.level, dam = !!wall && (wall.inside(p.x, p.z) || !!wall.nearest(p.x, p.z, 6));
      if (l.region.inside(p.x, p.z)) { l.nodes.push(p.o); grid[p.o] = L - Math.min(l.deep, 0.35 + d * 0.3); continue; }
      if (big && !dam && d < RIM) l.rim.push({ o: p.o, y: L + 0.9 + Math.max(0, d - 8) * 0.32 });
      if (d >= PAD) continue;
      const far = Math.max(0, d - 4), v = grid[p.o]!, top = L + Math.min(1.1, 0.25 + d * 0.3);
      // К краю полосы берег сходится с настоящим рельефом.
      const u = d / PAD, y = v + (Math.min(top + far * 0.24, Math.max(top - far * 0.2, v)) - v) * (1 - u * u * (3 - 2 * u));
      grid[p.o] = dam ? Math.max(L + 2, Math.min(y, L + 3)) : y;
    }
    log(`озеро ${l.name || 'без названия'}: ${(area(l.polys) / 1e4).toFixed(1)} га, уровень ${l.level}, до ${(box.x1 - box.x0).toFixed(0)}×${(box.z1 - box.z0).toFixed(0)} м`);
  }
}
/** Дороги на склонах выравнивают землю вокруг себя: под водой она снова ниже уровня, а откос над берегом не круче, чем проедет машина. */
export function floodLakes(grid: Float32Array): void {
  for (const l of lakes()) {
    for (const { o, y } of l.rim) grid[o] = Math.min(grid[o]!, y);
    for (const o of l.nodes) grid[o] = Math.min(grid[o]!, l.level - 0.35);
  }
}
export const lakeData = (): LakeData[] => lakes().filter((l) => l.level === l.level).map((l) => ({ name: l.name, y: l.level, x0: Math.floor(l.box.x0), z0: Math.floor(l.box.z0), x1: Math.ceil(l.box.x1), z1: Math.ceil(l.box.z1), shore: l.polys.flatMap((p) => [p.map((q) => [Math.round(q.X / 102.4), Math.round(q.Y / 102.4)]).flat()]) }));

/** Профиль дна и места, где река уходит под улицу. open — открыто ли русло в точке. */
export function profile(H: (x: number, z: number) => number, open: (x: number, z: number) => boolean, log: (...a: unknown[]) => void): RiverData[] {
  const out: RiverData[] = [];
  let metres = 0, own = 0, made = 0, gates = 0;
  for (const c of channels()) {
    const { line, s, half, depth: D } = c, len = s[s.length - 1]!, spot = (at: number) => { const f = Math.min(s.length - 1 - 1e-6, Math.max(0, (at / len) * (s.length - 1))), i = f | 0, t = f - i, a = line[i]!, b = line[i + 1]!, l = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1; return { x: a[0] + (b[0] - a[0]) * t, z: a[1] + (b[1] - a[1]) * t, tx: (b[0] - a[0]) / l, tz: (b[1] - a[1]) / l, half: half[i]! + (half[i + 1]! - half[i]!) * t }; };
    /** Нижний из двух берегов: стенка нигде не ниже воды. */
    const bank = (at: number) => { const p = spot(at), o = p.half + 0.5; return Math.min(H(p.x, p.z), H(p.x + p.tz * o, p.z - p.tx * o), H(p.x - p.tz * o, p.z + p.tx * o)); };
    // Пороги из OSM; где между ними падение больше FALL, добавляем свои.
    const given = [0, ...c.weirs.filter((w) => w > 3 && w < len - 3), len], stops: number[] = [0];
    for (let i = 1; i < given.length; i++) {
      const a = given[i - 1]!, b = given[i]!;
      if (b - stops[stops.length - 1]! < 4) continue;
      const n = Math.max(1, Math.min(Math.floor((b - a) / 7), Math.round((bank(a) - bank(b)) / FALL)));
      for (let k = 1; k <= n; k++) stops.push(a + ((b - a) * k) / n);
      made += n - 1;
    }
    own += c.weirs.length; metres += len;
    const p: number[] = [], put = (at: number, y: number) => { const q = spot(at); p.push(+q.x.toFixed(2), +q.z.toFixed(2), +q.half.toFixed(2), +y.toFixed(2)); };
    let crest = bank(0) - D;
    for (let i = 1; i < stops.length; i++) {
      const a = stops[i - 1]!, b = stops[i]!, end = Math.min(crest, bank(b) - D), n = Math.max(1, Math.round((b - a) / 8)), rise = Math.min(0.005 * (b - a), crest - end);
      let y = i > 1 ? Infinity : crest;
      // Берег между порогами может просесть: дно остаётся ниже него и дальше не поднимается.
      for (let k = 0; k <= n; k++) { const at = a + ((b - a) * k) / n; y = Math.min(y, end + rise * (1 - k / n), bank(at) - D * 0.72); put(at, y); }
      crest = y;
    }
    // Порталы: где ось входит под улицу и выходит из-под неё.
    const doors: number[] = [];
    let was = open(...xy(spot(0.5)));
    for (let at = 1; at < len; at += 0.5) {
      const now = open(...xy(spot(at)));
      if (now === was) continue;
      const edge = (side: number): Pt => {
        const l = (v: number): Pt => { const q = spot(v), o = side * Math.max(0.3, q.half * 0.82); return [q.x + q.tz * o, q.z - q.tx * o]; };
        for (let d = 0; d < half[0]! * 2 + 8; d += 0.25) for (const v of [at - d, at + d]) if (v > 0.5 && v < len && open(...l(v)) === now && open(...l(v - 0.5)) === was) return l(v - 0.25);
        return l(at - 0.25);
      };
      const l = edge(1), r = edge(-1);
      // Обход: лицом к открытому руслу.
      doors.push(...(was ? [...r, ...l] : [...l, ...r]).map((v) => +v.toFixed(2)), +(p[nearest(p, spot(at)) + 3]!).toFixed(2));
      gates++; was = now;
    }
    out.push({ name: c.name, p, doors });
  }
  log(`русла ${(metres / 1000).toFixed(1)} км: порогов из OSM ${own}, добавлено по уклону ${made}, порталов под улицами ${gates}`);
  return out;
}
const xy = (p: { x: number; z: number }): [number, number] => [p.x, p.z];
function nearest(p: number[], q: { x: number; z: number }): number { let b = 0, d = Infinity; for (let i = 0; i < p.length; i += 4) { const e = Math.hypot(p[i]! - q.x, p[i + 1]! - q.z); if (e <= d) { d = e; b = i; } } return b; }
