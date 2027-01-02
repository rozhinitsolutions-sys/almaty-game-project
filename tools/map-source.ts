// Исходники карты: чтение tools/raw, рельеф, улицы и дорожки. Общее для главного потока и рабочих.
import { FOUNTAIN, LETTERS, LEVELS, PARK_IDS, RAILS, WHEEL } from '../src/world/parkPlan.ts';
import { TOWER_IDS } from '../src/world/towerPlans.ts';
import { BIG_IDS, BILLBOARDS, METRO, PLANS } from '../src/world/bigPlans.ts';
import { ART } from '../src/world/artPlan.ts';
import { SQUARE, squareAt } from '../src/world/squarePlan.ts';
import { readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { CELL, QUANT, TILE, type Rect } from '../src/world/format.ts';
import type { DeckData } from '../src/world/decks.ts';
import type { FootData } from '../src/world/footbridges.ts';
import { inZone, raise } from './decks.ts';
import { findFootbridges, layFootbridges } from './footbridges.ts';
import { carveLakes, floodLakes } from './water.ts';
import { grow, along, area, boxOf, lineLength, Near, Region, slice, subtract, toPath, touches, union, within, type Box, type Path, type Paths, type Pt } from './geo.ts';
import { DETAIL, lonLatToMeters, OUTER, unpackLine } from './map-config.ts';
import type { WalkLine } from './traffic-net.ts';

export interface Row { id?: number; subtype?: string; class?: string; subclass?: string; name?: string; t: string; g: any; box: Box; [k: string]: any }
export const read = <T>(name: string): T => JSON.parse(gunzipSync(readFileSync(new URL(`raw/${name}.json.gz`, import.meta.url))).toString()) as T;
const isPoly = (r: Row) => r.t === 'Polygon' || r.t === 'MultiPolygon';
export const lineOf = (r: Row): Pt[] => unpackLine(r.g);
export const pointOf = (r: Row): Pt => unpackLine(r.g)[0]!;
/** Многоугольники: первый контур внешний, остальные дырки. */
export const polygonsOf = (r: Row): Pt[][][] => (r.t === 'Polygon' ? [r.g.map(unpackLine)] : r.t === 'MultiPolygon' ? r.g.map((p: any) => p.map(unpackLine)) : []);
/** Смотровая площадка у верхней станции канатки. */
export const VIEW = { x: 2618, z: 3052, r: 15 };
/** Узнаваемые здания: для них есть свои модели, src/world/landmarks.ts. */
const OWN = /^ЦУМ$|^Акимат города Алматы$|^Дворец Республики$|^Театр оперы и балета имени Абая$|^Казахстанско-Британский Технический Университет$|^Вознесенский Собор$|^Гостиница Казахстан$|^Алматинская Телебашня|^Канатная дорога на Кок-Тобе$|^Верхняя станция канатной дороги$|^Ледовый Каток Медеу$/;
/** Памятники, которые в OSM нанесены безымянными домиками: монумент Независимости и Абай. */
/** Снесённое: резиденция на проспекте Назарбаева, на её месте сквер. */
const GONE = 71;
const OWN_TOWERS = new Set([...TOWER_IDS, ...PARK_IDS, ...BIG_IDS, GONE]);
const STATUES = new Set([877, 152938]);
const isOwn = (r: Row): boolean => OWN.test(r.name ?? '') || STATUES.has(r.id ?? -1) || OWN_TOWERS.has(r.id ?? -1);
const crossesPond = (l: Pt[]): boolean => l.some((p, i) => {
  if (!i || Math.abs(p[0] - SQUARE.x) + Math.abs(p[1] - SQUARE.z) > 400) return false;
  const q = l[i - 1]!; for (let k = 0; k <= 20; k++) if (Math.hypot(q[0] + ((p[0] - q[0]) * k) / 20 - SQUARE.x, q[1] + ((p[1] - q[1]) * k) / 20 - SQUARE.z) < SQUARE.b) return true;
  return false;
});
export function load(name: string): Row[] {
  let rows = read<Row[]>(name);
  if (name.endsWith('building')) rows = rows.filter((r) => !(name === 'building' ? isOwn(r) : OWN.test(r.name ?? '')));
  // Старый проезд резиденции шёл там, где теперь пруд.
  if (name === 'segment') rows = rows.filter((r) => r.t !== 'LineString' || !crossesPond(lineOf(r)));
  for (const r of rows) r.box = boxOf(isPoly(r) ? polygonsOf(r).flatMap((p) => p[0]!) : unpackLine(r.g));
  return rows;
}
/** Опоры канатки на Кок-Тобе. */
export const PYLONS: Pt[] = [[1331, 2205], [1460, 2290], [1585, 2375], [1784, 2508], [2196, 2786], [2509, 2996]];
/** Станции канатки со ступенями и автосалон: середина, курс, пределы вправо-влево и вперёд. Совпадает с src/world/landmarks.ts. */
const LOTS: [number, number, number, number, number, number, number][] = [[1301, 2184, 0.979, -10, 10, -18, 12], [1301, 2184, 0.979, -17, 17, 7, 11], [2653, 3093, 0.979 + Math.PI, -10, 10, -18, 24], [362, 496, 0, -14, 14, -9, 20], [196.3, 2604.6, 0.087, -12, 12, -12, 12], [196.3, 2604.6, 0.087, -72, 72, -3, 21], [1177.1, 2098.3, 0.087, -6, 6, -6, 6], [221, 2855, 0.087, -20, 20, -52, -38], [231, 1481, 0.087, -34, 24, -66, -50], [10, 695, 0.087, -34, 36, 55, 70], [1331, 2084, 0.068, -64, 60, -50, 50]];
/** Просека под горками. */
const rails = (w: number): Paths => { const o: Paths = [], n = RAILS.length / 2; for (let i = 0; i < n; i++) { const j = (i + 1) % n, ax = RAILS[i * 2]!, az = RAILS[i * 2 + 1]!, bx = RAILS[j * 2]!, bz = RAILS[j * 2 + 1]!, l = Math.hypot(bx - ax, bz - az) || 1, dx = (bx - ax) / l, dz = (bz - az) / l, e = w * 0.4; o.push(toPath([[ax - dx * e - dz * w, az - dz * e + dx * w], [bx + dx * e - dz * w, bz + dz * e + dx * w], [bx + dx * e + dz * w, bz + dz * e - dx * w], [ax - dx * e + dz * w, az - dz * e - dx * w]])); } return union(...o.map((q) => [q])); };
/** Земля под узнаваемыми зданиями и опорами: деревьев, машин и киосков там нет. */
export function ownGround(name: string): Paths {
  const rows = read<Row[]>(name).filter(isOwn), round = (x: number, z: number, r: number): Pt[] => Array.from({ length: 12 }, (_, i) => [x + Math.cos((i / 6) * Math.PI) * r, z + Math.sin((i / 6) * Math.PI) * r]);
  const lots = LOTS.map(([x, z, yaw, u0, u1, v0, v1]) => { const s = Math.sin(yaw), c = Math.cos(yaw); return toPath(([[u0, v0], [u1, v0], [u1, v1], [u0, v1]] as Pt[]).map(([u, v]) => [x + v * s + u * c, z + v * c - u * s] as Pt)); });
  for (const [x, z, yaw, w, d] of [...METRO.map((q) => [q.x, q.z, q.yaw, 6, 12] as const), ...BILLBOARDS.map((q) => [q[0], q[1], q[2], 1.6, 1.6] as const)]) { const c = Math.cos(yaw), k = Math.sin(yaw); lots.push(toPath(([[-w / 2, -d / 2], [w / 2, -d / 2], [w / 2, d / 2], [-w / 2, d / 2]] as Pt[]).map(([u, v]) => [x + v * k + u * c, z + v * c - u * k] as Pt))); }
  return union(polysOf(rows.filter((r) => r.id !== GONE && !BIG_IDS.includes(r.id as number))), Object.values(PLANS).map((p) => toPath([...p.ring])), lots, PYLONS.map(([x, z]) => toPath(round(x, z, 3.4))), [toPath(round(VIEW.x, VIEW.z, VIEW.r + 2)), toPath(round(WHEEL.x, WHEEL.z, WHEEL.r + 3)), toPath(round(FOUNTAIN.x, FOUNTAIN.z, 8)), toPath(round(LETTERS.x, LETTERS.z, 10))], rails(5));
}
const patch = (t0: number, t1: number, o0: number, o1: number): Path => toPath([squareAt(t0, o0), squareAt(t1, o0), squareAt(t1, o1), squareAt(t0, o1)] as Pt[]);
/** Газон сквера на месте резиденции. */
export const squareLawn = (): Paths => [patch(-SQUARE.long, SQUARE.long, -SQUARE.wide, SQUARE.wide)];
/** Пруд и дорожки сквера. */
const squarePaving = (): Paths => { const { a, b, path, long, wide } = SQUARE, w = path / 2 + 1.2; return union([toPath(Array.from({ length: 32 }, (_, i) => squareAt(Math.cos((i / 16) * Math.PI) * (a + path + 3), Math.sin((i / 16) * Math.PI) * (b + path + 3))) as Pt[])], [patch(-long, long, -w, w)], [patch(-w, w, -wide, wide)], [patch(-36, -24, 5, 13)]); };
/** Где не сажать деревья и не ставить машины: перед входами больших зданий, на террасах и на поле стадиона. */
export function clearings(): Paths {
  const front = (x: number, z: number, nx: number, nz: number, half: number, deep: number): Path => toPath([[x - nz * half, z + nx * half], [x + nz * half, z - nx * half], [x + nz * half + nx * deep, z - nx * half + nz * deep], [x - nz * half + nx * deep, z + nx * half + nz * deep]]);
  return union(Object.values(PLANS).flatMap((p) => p.doors.map(([x, z, nx, nz, deep, half]) => front(x - nx, z - nz, nx, nz, half + 3, deep + 1))), grow([toPath([...PLANS.stadium.ring])], 9), [...BILLBOARDS.map((b) => [b[0], b[1], 9] as const), ...METRO.map((m) => [m.x, m.z, 7.5] as const), ...ART.map((m) => [m.x, m.z, m.r] as const)].map(([x, z, r]) => toPath(Array.from({ length: 12 }, (_, i) => [x + Math.cos((i / 6) * Math.PI) * r, z + Math.sin((i / 6) * Math.PI) * r] as Pt))),
    [front(-2033.5, 2313.1, 0.088, 0.996, 38, 22), front(4.4, 2257, -0.083, -0.997, 32, 16), front(-2087.6, 2500, 0, -1, 13, 13), front(-1341.5, 2392, -0.085, -0.996, 13, 13), ...squarePaving()]);
}
const orient = (p: Path, positive: boolean) => (area([p]) > 0 === positive ? p : [...p].reverse());
/** Полигоны OSM в контуры Clipper с правильным направлением дырок. */
export const polysOf = (rows: Row[]): Paths => union(...rows.flatMap((r) => polygonsOf(r).map((rings) => {
  const p = rings.map((x) => toPath(x.slice(0, -1)));
  return p.length > 1 ? subtract([orient(p[0]!, true)], p.slice(1).map((h) => orient(h, true))) : [orient(p[0]!, true)];
})));

export const metres = (r: Rect): Rect => ({ x0: r.x0 * TILE, z0: r.z0 * TILE, x1: (r.x1 + 1) * TILE, z1: (r.z1 + 1) * TILE });
export const CORE = metres(DETAIL);
export const WORLD = metres(OUTER);

// ───────── Рельеф ─────────
interface Dem { lon0: number; lat0: number; dLon: number; dLat: number; width: number; height: number; data: number[] }
export function loadDem(name: string, scale: number): Dem {
  const d = read<Dem>(name);
  for (let j = 0; j < d.height; j++) for (let i = 1; i < d.width; i++) d.data[j * d.width + i]! += d.data[j * d.width + i - 1]!;
  for (let i = 0; i < d.data.length; i++) d.data[i]! *= scale;
  return d;
}
const ease = (t: number): number => { t = Math.min(1, Math.max(0, t)); return t * t * (3 - 2 * t); };
/** Дороги на склонах врезаны полками: поперёк ровно, вдоль без ступенек. */
function terrace(grid: Float32Array, nx: number, nz: number, at: (x: number, z: number) => number, log: (...a: unknown[]) => void): void {
  const sum = new Float32Array(grid.length), mass = new Float32Array(grid.length), most = new Float32Array(grid.length), STEP = 5, FULL = 8, GONE = 19;
  let metres = 0;
  for (const s of load('segment')) {
    if (s.subtype !== 'road' || /footway|steps|path|cycleway|track|bridleway|pedestrian/.test(s.class ?? '') || !touches(s.box, WORLD)) continue;
    const line = lineOf(s), len = lineLength(line), n = Math.max(1, Math.round(len / STEP)), h: number[] = [];
    for (let i = 0; i <= n; i++) { const p = along(line, (len * i) / n); h.push(at(p.x, p.z)); }
    for (let i = 0; i <= n; i++) {
      const p = along(line, (len * i) / n);
      if (!within(WORLD, p.x, p.z, 30)) continue;
      const steep = Math.hypot(at(p.x + 20, p.z) - at(p.x - 20, p.z), at(p.x, p.z + 20) - at(p.x, p.z - 20)) / 40, k = ease((steep - 0.08) / 0.07);
      if (k <= 0) continue;
      let y = 0, m = 0;
      // Концы не сдвигаются: там с этой дорогой сходятся другие.
      const r = Math.min(6, i, n - i);
      for (let q = -r; q <= r; q++) { const g = Math.exp(-0.5 * (q / 3) ** 2); y += h[i + q]! * g; m += g; }
      y /= m; metres += STEP;
      const gx = (p.x - WORLD.x0) / CELL, gz = (p.z - WORLD.z0) / CELL;
      for (let b = Math.floor(gz) - 1; b <= Math.floor(gz) + 2; b++) for (let a = Math.floor(gx) - 1; a <= Math.floor(gx) + 2; a++) {
        if (a < 0 || b < 0 || a > nx || b > nz) continue;
        const d = Math.hypot(a - gx, b - gz) * CELL, w = k * (1 - ease((d - FULL) / (GONE - FULL))), g = Math.exp(-0.5 * (d / 5) ** 2) * k;
        if (w <= 0) continue;
        const o = b * (nx + 1) + a;
        sum[o] = sum[o]! + y * g; mass[o] = mass[o]! + g; most[o] = Math.max(most[o]!, w);
      }
    }
  }
  for (let o = 0; o < grid.length; o++) if (most[o]! > 0) grid[o] = grid[o]! + (sum[o]! / mass[o]! - grid[o]!) * most[o]!;
  log(`дорог на склонах ${(metres / 1000).toFixed(1)} км`);
}
export interface Heights { grid: Float32Array; nx: number; nz: number; at(x: number, z: number): number; zero: number }
/** Copernicus — модель поверхности: в ней есть крыши и кроны. Берём низкий процентиль окна, это уровень улиц. */
export function loadHeights(log: (...a: unknown[]) => void): Heights {
  const dem = loadDem('dem', 0.1);
  const { width: w, height: h, data } = dem;
  const [demX0, demZ0] = lonLatToMeters(dem.lon0, dem.lat0);
  const [demX1, demZ1] = lonLatToMeters(dem.lon0 + dem.dLon, dem.lat0 + dem.dLat);
  const dx = demX1 - demX0, dz = demZ1 - demZ0;
  const low = new Float64Array(w * h);
  // Сначала снимаем общий уклон, иначе процентиль на склоне сдвинется.
  let sx = 0, sz = 0, sh = 0, sxx = 0, szz = 0, sxh = 0, szh = 0, n = 0;
  for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) { const x = i * dx, z = j * dz, v = data[j * w + i]!; sx += x; sz += z; sh += v; sxx += x * x; szz += z * z; sxh += x * v; szh += z * v; n++; }
  const kx = (sxh - (sx * sh) / n) / (sxx - (sx * sx) / n);
  const kz = (szh - (sz * sh) / n) / (szz - (sz * sz) / n);
  const plane = (i: number, j: number) => kx * i * dx + kz * j * dz;
  const s = new Float64Array(35);
  for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) {
    let c = 0;
    for (let b = -2; b <= 2; b++) for (let a = -3; a <= 3; a++) { const p = i + a, q = j + b; if (p >= 0 && q >= 0 && p < w && q < h) s[c++] = data[q * w + p]! - plane(p, q); }
    low[j * w + i] = s.subarray(0, c).sort()[Math.floor(c * 0.2)]!;
  }
  const blur = (src: Float64Array, sigma: number, step: number, stride: number, count: number, lines: number, lineStride: number) => {
    const out = new Float64Array(src.length);
    const r = Math.ceil((sigma * 3) / step);
    for (let l = 0; l < lines; l++) for (let i = 0; i < count; i++) {
      let v = 0, k = 0;
      for (let a = -r; a <= r; a++) { const c = i + a; if (c < 0 || c >= count) continue; const g = Math.exp(-0.5 * ((a * step) / sigma) ** 2); v += src[l * lineStride + c * stride]! * g; k += g; }
      out[l * lineStride + i * stride] = v / k;
    }
    return out;
  };
  const soft = (src: Float64Array, sigma: number) => blur(blur(src, sigma, Math.abs(dx), 1, w, h, w), sigma, Math.abs(dz), w, h, w, 1);
  const surface = soft(low, 75);
  for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) surface[j * w + i]! += plane(i, j);
  // На холмах крыш почти нет, зато есть сам склон: там сглаживаем слабее.
  const hill = soft(Float64Array.from(data), 30), wide = soft(Float64Array.from(data), 150);
  for (let j = 1; j < h - 1; j++) for (let i = 1; i < w - 1; i++) {
    const o = j * w + i, steep = Math.hypot((wide[o + 1]! - wide[o - 1]!) / (2 * dx), (wide[o + w]! - wide[o - w]!) / (2 * dz)), t = ease((steep - 0.1) / 0.1);
    surface[o] = surface[o]! * (1 - t) + hill[o]! * t;
  }
  const demAt = (x: number, z: number): number => {
    const gx = (x - demX0) / dx, gz = (z - demZ0) / dz;
    const i = Math.floor(gx), j = Math.floor(gz), fx = gx - i, fz = gz - j;
    const v = (a: number, b: number) => surface[b * w + a]!;
    return (v(i, j) * (1 - fx) + v(i + 1, j) * fx) * (1 - fz) + (v(i, j + 1) * (1 - fx) + v(i + 1, j + 1) * fx) * fz;
  };
  const zero = demAt(0, 0);
  const nx = (WORLD.x1 - WORLD.x0) / CELL, nz = (WORLD.z1 - WORLD.z0) / CELL;
  const grid = new Float32Array((nx + 1) * (nz + 1));
  for (let k = 0; k <= nz; k++) for (let i = 0; i <= nx; i++) grid[k * (nx + 1) + i] = demAt(WORLD.x0 + i * CELL, WORLD.z0 + k * CELL) - zero;
  for (const l of LEVELS) for (let k = 0; k <= nz; k++) for (let i = 0; i <= nx; i++) {
    const x = WORLD.x0 + i * CELL, z = WORLD.z0 + k * CELL, o = k * (nx + 1) + i, h = grid[o]!, w = 1 - ease(Math.hypot(Math.max(l.x0 - x, 0, x - l.x1), Math.max(l.z0 - z, 0, z - l.z1)) / l.edge);
    if (w > 0 && (l.fill || h > l.y)) grid[o] = h + (l.y + (h - l.y) * 0.12 - h) * w;
  }
  carveLakes(grid, nx, nz, log);
  const level = grid.slice();
  terrace(grid, nx, nz, (x, z) => { const fx = Math.min(nx - 1e-6, Math.max(0, (x - WORLD.x0) / CELL)), fz = Math.min(nz - 1e-6, Math.max(0, (z - WORLD.z0) / CELL)), i = fx | 0, k = fz | 0, u = fx - i, v = fz - k, o = k * (nx + 1) + i; return x > 2500 && z > 2900 && z < 3400 ? (level[o]! * (1 - u) + level[o + 1]! * u) * (1 - v) + (level[o + nx + 1]! * (1 - u) + level[o + nx + 2]! * u) * v : demAt(x, z) - zero; }, log);
  floodLakes(grid);
  // Сантиметры: столько хранит файл карты.
  for (let i = 0; i < grid.length; i++) grid[i] = Math.round(grid[i]! * 50) / 50;
  log(`рельеф: уклон ${(kz * 100).toFixed(1)} м на 100 м к югу, центр на высоте ${zero.toFixed(0)} м`);
  /** Высота на треугольниках сетки: так же считает игра. */
  const at = (x: number, z: number): number => {
    const gx = Math.min(nx - 1e-6, Math.max(0, (x - WORLD.x0) / CELL)), gz = Math.min(nz - 1e-6, Math.max(0, (z - WORLD.z0) / CELL));
    const i = Math.floor(gx), k = Math.floor(gz), fx = gx - i, fz = gz - k, o = k * (nx + 1) + i, d = o + nx + 1;
    return fx + fz <= 1 ? grid[o]! + (grid[o + 1]! - grid[o]!) * fx + (grid[d]! - grid[o]!) * fz
      : grid[d + 1]! + (grid[d]! - grid[d + 1]!) * (1 - fx) + (grid[o + 1]! - grid[d + 1]!) * (1 - fz);
  };
  return { grid, nx, nz, at, zero };
}

// ───────── Дороги ─────────
// Ширины по классу: на случай, если число полос в OpenStreetMap не указано.
const ROADS: Record<string, { rank: number; width: number; oneway: number }> = {
  primary: { rank: 0, width: 15, oneway: 14 }, secondary: { rank: 1, width: 14, oneway: 11 }, tertiary: { rank: 2, width: 8, oneway: 7.1 },
  residential: { rank: 3, width: 8, oneway: 7 }, unclassified: { rank: 3, width: 8, oneway: 6.5 }, living_street: { rank: 3, width: 6, oneway: 5.5 },
  unknown: { rank: 4, width: 4.5, oneway: 4.5 }, service: { rank: 4, width: 4.8, oneway: 4.2 },
};
/** Ширина одной полосы по классу улицы, м: 3,5 на магистралях, уже на местных. К ним полоса у бордюра. */
const LANE = [3.6, 3.5, 3.3, 3.1], EDGE = 0.5;
/** Настоящее число полос из OpenStreetMap (tools/fetch-lanes.mjs) для каждого отрезка улицы. */
function laneTable(rows: Row[]): Map<Row, number> {
  const tags = JSON.parse(gunzipSync(readFileSync(new URL('./raw/lanes.json.gz', import.meta.url))).toString()) as Record<string, Record<string, string>>;
  const out = new Map<Row, number>(), near = new Near<Row>(), read = (s: Row) => { const n = parseInt(tags[String(s.id)]?.lanes ?? '', 10); return n > 0 && n < 9 ? n : 0; };
  const main = rows.filter((s) => s.subtype === 'road' && (ROADS[s.class!]?.rank ?? 9) < 4 && !(s.flags ?? []).includes('is_link'));
  for (const s of main) near.add(s.box, s);
  for (const s of main) {
    const n = read(s), len = lineLength(lineOf(s));
    // Короткий карман у светофора и отрезок без данных берут то, что у той же улицы вокруг.
    if (n && len > 90) { out.set(s, n); continue; }
    const votes = new Map<number, number>();
    if (s.name) for (const o of near.query(s.box, n ? 260 : 900)) { const v = o.name === s.name && !!o.oneway === !!s.oneway ? read(o) : 0; if (v) votes.set(v, (votes.get(v) ?? 0) + lineLength(lineOf(o))); }
    const best = [...votes].sort((a, b) => b[1] - a[1])[0]?.[0] ?? n;
    if (best) out.set(s, best);
  }
  return out;
}
const laneWidth = (n: number, rank: number, oneway: boolean): number => (n === 1 ? (oneway ? 4.5 : 5.5) : Math.round((n * LANE[rank]! + EDGE) * 10) / 10);
const PATHS: Record<string, number> = { footway: 2.2, pedestrian: 7, cycleway: 2, path: 1.6, steps: 2.6 };

export interface Street { id: string; line: Pt[]; box: Box; cls: string; sub: string | null; rank: number; width: number; oneway: boolean; name: string; passage: boolean; nodes: { t: number; id: string; at?: Pt }[];
  /** Этаж из OSM: этаж и участок, доли длины. Только у развязок, которые строятся в два этажа. */ levels?: [number, number, number][] | undefined;
  /** Номер полотна со своей высотой: на земле такого куска улицы нет. */ deck?: number | undefined; tag?: string }
/** Прогулочные дорожки у воды: шире обычных, с фонарями и скамейками. */
const PROMENADE = /Терренкур|набережная/i;
export type Path2 = WalkLine & { cls: string; box: Box; stroll?: boolean };
export interface Streets { streets: Street[]; walks: Path2[]; banned: [string, string][]; decks: DeckData[]; foot: FootData[] }

/** Улицы и дорожки подробной части. Мосты и развязки положены на землю: пересечения стали перекрёстками. */
/** Границы скрытых отрезков по порядку. Отрезки могут лежать внахлёст. */
const mergeCuts = (hidden: [number, number][]): number[] => [...new Set([0, ...hidden.flat(), 1])].sort((a, b) => a - b);
export function loadStreets(buildings: Row[], H: (x: number, z: number) => number, log: (...a: unknown[]) => void): Streets {
  const streets: Street[] = [];
  const walks: Path2[] = [];
  const banned: [string, string][] = [];
  const inHouse = new Region(polysOf(buildings.filter((b) => (b.level ?? 0) >= 0 && b.class !== 'roof' && b.class !== 'carport' && touches(b.box, CORE, 100))));
  /** Арка сквозь дом помечена в OSM слоем −1, как тоннель. Отличаем её по длине и по дому сверху. */
  const isPassage = (line: Pt[]): boolean => {
    const len = lineLength(line);
    if (len > 60) return false;
    let inside = 0;
    for (let i = 0; i < 20; i++) { const p = along(line, (len * (i + 0.5)) / 20); if (inHouse.inside(p.x, p.z)) inside++; }
    return inside >= 9;
  };
  const insideBig = new Region(grow(Object.values(PLANS).map((p) => toPath([...p.ring])), -0.8));
  let passageWays = 0, laid = 0;
  const lifted: Street[] = [];
  const rows = load('segment'), lanes = laneTable(rows);
  const high = findFootbridges(rows.filter((r) => r.subtype === 'road' && r.t === 'LineString') as never, lineOf as never, (r) => touches(r.box, CORE, -60));
  let measured = 0;
  for (const s of rows) {
    if (s.subtype !== 'road' || !touches(s.box, CORE, 400)) continue;
    const spec = ROADS[s.class!];
    if (!spec && !PATHS[s.class!]) continue;
    const full = lineOf(s), flags: string[] = s.flags ?? [], link = flags.includes('is_link');
    const levels = ((s.levels ?? []) as [number, number?, number?][]).filter((l) => l[0] !== 0).map(([v, a, b]) => ({ v, t: [a ?? 0, b ?? 1] as [number, number] }));
    const part = ([p, q]: [number, number]) => (p === 0 && q === 1 ? full : slice(full, p, q));
    const big = spec && spec.rank < 4;
    // Мост через речку и проезд сквозь дом остаются на земле, тоннель съезда и подземный паркинг вырезаем.
    const arches = !spec || spec.rank < 2 ? [] : levels.filter((l) => isPassage(part(l.t))).map((l) => l.t);
    const kept = levels.filter((l) => arches.includes(l.t) || (big ? !(link && l.v < 0) : l.v > 0 && lineLength(part(l.t)) < 45)).map((l) => l.t);
    // Развязка в два этажа: полотно получит свою высоту, вырезать нечего.
    const tall = big ? levels.filter((l) => { const m = along(full, ((l.t[0] + l.t[1]) / 2) * lineLength(full)); return inZone(m.x, m.z); }) : [];
    const hidden = levels.filter((l) => !tall.includes(l)).map((l) => l.t).filter((t) => !kept.includes(t));
    passageWays += arches.length;
    if (big && kept.length > arches.length) laid++;
    const gone = high.taken.get(String(s.id));
    if (gone) { if (gone[0] === 0 && gone[1] === 1) continue; hidden.push(gone); }
    // Крытый въезд внутрь большого здания кончается у стены: внутри у нас сплошной дом.
    if (spec && spec.rank > 3) { const len = lineLength(full), n = Math.ceil(len); let from = -1; for (let i = 0; i <= n + 1; i++) { const p = along(full, Math.min(len, i)), into = i <= n && insideBig.inside(p.x, p.z); if (into && from < 0) from = i; if (!into && from >= 0) { if (i - from > 5) hidden.push([Math.max(0, (from - 3) / len), Math.min(1, (i + 3) / len)]); from = -1; } } }
    const cuts = mergeCuts(hidden);
    for (const t of s.banned ?? []) if (t !== s.id) banned.push([String(s.id), String(t)]);
    for (let i = 1; i < cuts.length; i++) {
      const a = cuts[i - 1]!, b = cuts[i]!;
      if (b - a < 1e-6 || hidden.some(([p, q]) => (a + b) / 2 > p && (a + b) / 2 < q)) continue;
      const line = a === 0 && b === 1 ? full : slice(full, a, b);
      if (line.length < 2) continue;
      const nodes = (s.connectors as [number, number][]).filter((c) => c[1] >= a - 1e-9 && c[1] <= b + 1e-9).map((c) => ({ t: (c[1] - a) / (b - a), id: String(c[0]) }));
      if (spec) {
        const oneway = !!s.oneway;
        const n = lanes.get(s);
        if (n) measured++;
        const width = n ? laneWidth(n, spec.rank, oneway) : s.width > 2.5 && spec.rank >= 3 && s.width < 12 ? s.width : s.subclass === 'parking_aisle' ? 5.5 : s.subclass === 'driveway' ? 4 : link && spec.rank < 4 ? (oneway ? 6.5 : 8) : oneway ? spec.oneway : spec.width;
        const street: Street = {
          id: String(s.id), line, box: boxOf(line), cls: s.class!, sub: s.subclass ?? null, rank: spec.rank, width, oneway, name: s.name ?? '',
          passage: arches.length > 0 || (spec.rank > 2 && (flags.includes('is_tunnel') || flags.includes('is_covered'))), nodes,
        };
        if (tall.length) street.levels = tall.filter((l) => l.t[1] > a && l.t[0] < b).map((l) => [l.v, Math.max(0, (l.t[0] - a) / (b - a)), Math.min(1, (l.t[1] - a) / (b - a))]);
        streets.push(street);
        if (big && levels.length > tall.length) lifted.push(street);
      } else walks.push({ id: `${s.id}:${i}`, nodes, line, width: s.subclass === 'sidewalk' ? 2.8 : PROMENADE.test(s.name ?? '') ? 4 : PATHS[s.class!]!, ...(PROMENADE.test(s.name ?? '') ? { stroll: true } : {}), cls: s.class!, sub: s.subclass ?? null, box: boxOf(line) });
    }
  }
  log(`отрезков с настоящим числом полос ${measured}`);
  part(streets, log);
  narrow(streets, log);
  const decks = raise(streets, H, log), foot = layFootbridges(high, streets, H, (x, z) => inHouse.inside(x, z) || inHouse.nearest(x, z, 1.8) !== null, log);
  crossings(streets, lifted.filter((s) => streets.includes(s)), log);
  trimGarages(streets, inHouse, log);
  log(`улиц и проездов ${streets.length}, дорожек ${walks.length}, проездов сквозь дома ${passageWays}, мостов положено на землю ${laid}`);
  return { streets, walks, banned, decks, foot };
}

/** Встречные половины одного проспекта в данных местами проведены вплотную: сдвигаем каждую вправо по ходу, чтобы полосы не ложились друг на друга. */
function part(streets: Street[], log: (...a: unknown[]) => void): void {
  const list = streets.filter((s) => s.rank < 4 && s.oneway && s.name), near = new Near<Street>(), done: [Street, Pt[]][] = [];
  for (const s of list) near.add(s.box, s);
  for (const s of list) {
    const mates = [...near.query(s.box, 16)].filter((o) => o !== s && o.name === s.name), len = lineLength(s.line);
    if (!mates.length || len < 8) continue;
    const n = Math.max(2, Math.ceil(len / 6)), push: number[] = [];
    for (let i = 0; i <= n; i++) {
      const p = along(s.line, (len * i) / n);
      let want = 0;
      for (const o of mates) for (let k = 1; k < o.line.length; k++) {
        const [ax, az] = o.line[k - 1]!, ex = o.line[k]![0] - ax, ez = o.line[k]![1] - az, l = Math.hypot(ex, ez) || 1, t = ((p.x - ax) * ex + (p.z - az) * ez) / (l * l);
        // Только встречная и почти параллельная.
        if (t < 0 || t > 1 || (ex * p.tx + ez * p.tz) / l > -0.93) continue;
        // Насколько встречная половина левее нашей: при правостороннем движении она должна быть слева на полсуммы ширин.
        const left = (ax + ex * t - p.x) * p.tz - (az + ez * t - p.z) * p.tx;
        if (left > -3 && left < 14) want = Math.max(want, Math.min(4, ((s.width + o.width) / 2 + 0.8 - left) / 2));
      }
      push.push(want);
    }
    if (!push.some((v) => v > 0.2)) continue;
    // Плавно, а у концов сходится к общему узлу.
    const soft = push.map((_, i) => (push[Math.max(0, i - 1)]! + push[i]! * 2 + push[Math.min(n, i + 1)]!) / 4);
    done.push([s, soft.map((v, i) => { const d = (len * i) / n, p = along(s.line, d), k = v * Math.min(1, d / 14, (len - d) / 14); return [p.x - p.tz * k, p.z + p.tx * k] as Pt; })]);
  }
  // Место на линии, ближайшее к точке: метры от начала.
  const project = (l: readonly Pt[], x: number, z: number): number => {
    let best = Infinity, at = 0, sum = 0;
    for (let i = 1; i < l.length; i++) {
      const [ax, az] = l[i - 1]!, ex = l[i]![0] - ax, ez = l[i]![1] - az, q = Math.hypot(ex, ez), t = q ? Math.min(1, Math.max(0, ((x - ax) * ex + (z - az) * ez) / (q * q))) : 0, d = Math.hypot(x - ax - ex * t, z - az - ez * t);
      if (d < best) { best = d; at = sum + q * t; }
      sum += q;
    }
    return at;
  };
  // Перекрёстки едут вместе с улицей: примыкающие улицы дотягиваются до нового места.
  const moved = new Map<string, Pt>();
  for (const [s, line] of done) {
    const len = lineLength(s.line), next = lineLength(line);
    for (const n of s.nodes) {
      const p = along(s.line, n.t * len), at = n.t < 1e-6 ? 0 : n.t > 1 - 1e-6 ? next : project(line, p.x, p.z), q = along(line, at);
      n.t = at / next;
      if (Math.hypot(q.x - p.x, q.z - p.z) > 0.05) moved.set(n.id, [q.x, q.z]);
    }
    s.line = line; s.box = boxOf(line);
  }
  const own = new Set(done.map(([s]) => s));
  for (const o of streets) {
    if (own.has(o) || !o.nodes.some((n) => moved.has(n.id))) continue;
    const len = lineLength(o.line), at = o.nodes.map((n) => { const p = along(o.line, n.t * len); return [p.x, p.z] as Pt; }), line = [...o.line];
    o.nodes.forEach((n, i) => { const q = moved.get(n.id); if (!q) return; at[i] = q; if (n.t < 1e-6) line.unshift(q); else if (n.t > 1 - 1e-6) line.push(q); });
    const next = lineLength(line);
    o.nodes.forEach((n, i) => { n.t = n.t < 1e-6 ? 0 : n.t > 1 - 1e-6 ? 1 : project(line, at[i]![0], at[i]![1]) / next; });
    o.line = line; o.box = boxOf(line);
  }
  log(`встречных половин раздвинуто ${done.length}`);
}

/** Ширина оценена по классу. Если соседняя улица идёт рядом ближе, чем позволяет сумма ширин, обе сужаем. */
function narrow(streets: Street[], log: (...a: unknown[]) => void): void {
  const near = new Near<Street>(), list = streets.filter((s) => s.rank < 4);
  for (const s of list) near.add(s.box, s);
  const scale = new Map<Street, number>();
  for (const s of list) {
    const len = lineLength(s.line), found: number[] = [];
    const mates = [...near.query(s.box, 16)].filter((o) => o !== s).map((o) => ({ o, joint: o.nodes.filter((n) => s.nodes.some((m) => m.id === n.id)).map((n) => along(o.line, n.t * lineLength(o.line))) }));
    if (!mates.length) continue;
    let steps = 0;
    for (let d = 2; d < len; d += 6) {
      const p = along(s.line, d);
      let worst = 1;
      steps++;
      // Возле общего перекрёстка улицы и должны сходиться.
      for (const { o, joint } of mates) if (!joint.some((q) => Math.hypot(q.x - p.x, q.z - p.z) < 38)) for (let i = 1; i < o.line.length; i++) {
        const [ax, az] = o.line[i - 1]!, ex = o.line[i]![0] - ax, ez = o.line[i]![1] - az, l = Math.hypot(ex, ez) || 1, t = ((p.x - ax) * ex + (p.z - az) * ez) / (l * l);
        if (t < 0 || t > 1 || Math.abs((ex * p.tz - ez * p.tx) / l) > 0.3) continue;
        const gap = Math.abs((p.x - ax) * ez - (p.z - az) * ex) / l;
        if (gap > 2.5) worst = Math.min(worst, (gap - 0.7) / ((s.width + o.width) / 2));
      }
      if (worst < 1) found.push(worst);
    }
    // Одна точка сближения у развязки не повод сужать всю улицу.
    if (found.length > steps * 0.3) scale.set(s, Math.max(0.55, found.sort((a, b) => a - b)[Math.floor(found.length * 0.25)]!));
  }
  for (const [s, k] of scale) s.width = Math.max(3.4, Math.round(s.width * k * 10) / 10);
  log(`улиц сужено из-за соседней ${scale.size}`);
}

/** Развязки, ставшие перекрёстками: без светофора две магистрали не разъедутся. */
export const LEVELLED: Pt[] = [];

/** Где положенный на землю мост пересекает улицу под ним, нужен общий узел: это теперь перекрёсток. */
function crossings(streets: Street[], lifted: Street[], log: (...a: unknown[]) => void): void {
  const near = new Near<Street>();
  for (const s of streets) near.add(s.box, s);
  let n = 0;
  const done = new Set<string>();
  for (const a of lifted) for (const b of [...near.query(a.box)]) {
    if (a === b || b.rank > 3) continue;
    const [la, lb] = [lineLength(a.line), lineLength(b.line)];
    let sa = 0;
    for (let i = 1; i < a.line.length; i++) {
      const [ax, az] = a.line[i - 1]!, ux = a.line[i]![0] - ax, uz = a.line[i]![1] - az, ul = Math.hypot(ux, uz);
      let sb = 0;
      for (let k = 1; k < b.line.length; k++) {
        const [bx, bz] = b.line[k - 1]!, vx = b.line[k]![0] - bx, vz = b.line[k]![1] - bz, vl = Math.hypot(vx, vz), c = ux * vz - uz * vx;
        if (Math.abs(c) > 1e-9) {
          const t = ((bx - ax) * vz - (bz - az) * vx) / c, q = ((bx - ax) * uz - (bz - az) * ux) / c;
          if (t >= 0 && t <= 1 && q >= 0 && q <= 1) {
            const da = sa + t * ul, db = sb + q * vl, x = ax + ux * t, z = az + uz * t, id = `x${Math.round(x)}:${Math.round(z)}`;
            const has = (s: Street, d: number, len: number) => s.nodes.some((o) => Math.abs(o.t * len - d) < 1.5);
            if (!done.has(`${a.id}|${b.id}|${id}`) && !(has(a, da, la) && has(b, db, lb))) {
              done.add(`${b.id}|${a.id}|${id}`);
              a.nodes.push({ t: da / la, id, at: [x, z] });
              b.nodes.push({ t: db / lb, id, at: [x, z] });
              if (a.rank < 3 && b.rank < 3) LEVELLED.push([x, z]);
              n++;
            }
          }
        }
        sb += vl;
      }
      sa += ul;
    }
  }
  log(`развязок и мостов ${lifted.length}, новых пересечений на одном уровне ${n}`);
}

/** Проезд, который кончается внутри дома, ведёт в подземный паркинг. Обрываем его у стены, иначе выйдет тупиковая арка. */
function trimGarages(streets: Street[], inHouse: Region, log: (...a: unknown[]) => void): void {
  const uses = new Map<string, number>();
  for (const s of streets) for (const n of s.nodes) uses.set(n.id, (uses.get(n.id) ?? 0) + 1);
  let cut = 0;
  for (let i = streets.length - 1; i >= 0; i--) {
    const s = streets[i]!;
    if (s.rank !== 4) continue;
    const total = lineLength(s.line);
    const dead = (t: number) => !s.nodes.some((n) => Math.abs(n.t - t) < 1e-6 && uses.get(n.id)! > 1);
    const enter = (from: 0 | 1): number => {
      let d = 0;
      const at = (q: number) => along(s.line, from ? total - q : q);
      if (!dead(from) || !inHouse.inside(at(0).x, at(0).z)) return 0;
      while (d < total && inHouse.inside(at(d).x, at(d).z)) d += 0.25;
      return d + s.width / 2 + 0.6;
    };
    const a = enter(0), b = enter(1);
    if (!a && !b) continue;
    cut++;
    if (a + b > total - 1) { streets.splice(i, 1); continue; }
    const [t0, t1] = [a / total, 1 - b / total];
    s.line = slice(s.line, t0, t1);
    s.box = boxOf(s.line);
    s.nodes = s.nodes.filter((n) => n.t >= t0 && n.t <= t1).map((n) => ({ ...n, t: (n.t - t0) / (t1 - t0) }));
  }
  log(`заездов в подземные паркинги обрезано ${cut}`);
}

/** Линия разреза между кусками сборки. */
export const onSeam = (blocks: readonly Rect[]) => {
  const xs = new Set(blocks.flatMap((b) => [b.x0 * QUANT, b.x1 * QUANT])), zs = new Set(blocks.flatMap((b) => [b.z0 * QUANT, b.z1 * QUANT]));
  return (a: { X: number; Y: number }, b: { X: number; Y: number }) => (a.X === b.X && xs.has(a.X)) || (a.Y === b.Y && zs.has(a.Y));
};
