// Весь город для вида с самолёта: рельеф, дома коробками, дороги лентами, карта поверхностей, аэропорт, горы вокруг.
// tools/raw/region → public/data/land.bin и region.bin. Запуск: npm run region:build
import { writeFileSync } from 'node:fs';
import { gzipSync } from 'node:zlib';
import earcut from 'earcut';
import sharp from 'sharp';
import { BLD_FLAG, encode16, FACADE, MOUNTAINS, packSections, ROOF } from '../src/world/format.ts';
import { boxStyle, LAND_STEP, LAND_UNIT, LINE, REGION_CELL, SPOT, type Airfield, type RegionInfo } from '../src/world/regionFormat.ts';
import { slabs } from './boxes.ts';
import { guessFloors } from './floors.ts';
import { buildGorge, dam, overPad, ownRoad } from './gorge.ts';
import { lineLength, slice, within, type Pt } from './geo.ts';
import { draft } from './houses.ts';
import { lonLatToMeters, metersToLonLat, REGION as R } from './map-config.ts';
import { CORE, lineOf, load, loadDem, loadHeights, polygonsOf, WORLD, type Row } from './map-source.ts';

const t0 = Date.now(), log = (...a: unknown[]) => console.log(`${((Date.now() - t0) / 1000).toFixed(1)}с`, ...a);
const W = R.x1 - R.x0, D = R.z1 - R.z0, clamp = (v: number, a: number, b: number) => Math.min(b, Math.max(a, v)), ease = (t: number) => { t = clamp(t, 0, 1); return t * t * (3 - 2 * t); };

// ───────── Аэропорт ─────────
const infra = load('region/infrastructure');
const airfield: Airfield = (() => {
  // Обе полосы аэропорта Алматы в OSM нанесены отрезками: каждая собирается в одну прямую.
  const parts = infra.filter((r) => r.class === 'runway' && r.box.x0 > 5000).flatMap((r) => { const l = lineOf(r); return [l[0]!, l[l.length - 1]!]; });
  const ux = 0.828, uz = -0.561, side = (p: Pt) => p[0] * -uz + p[1] * ux, middle = (Math.min(...parts.map(side)) + Math.max(...parts.map(side))) / 2;
  const make = (list: Pt[], width: number, marks: [string, string], paved: 'concrete' | 'asphalt') => { list.sort((a, b) => a[0] - b[0]); const a = list[0]!, b = list[list.length - 1]!; return { ax: a[0], az: a[1], bx: b[0], bz: b[1], width, marks, paved }; };
  const runways = [make(parts.filter((p) => side(p) > middle), 60, ['05R', '23L'], 'concrete'), make(parts.filter((p) => side(p) <= middle), 45, ['05L', '23R'], 'concrete')];
  const old = infra.find((r) => r.class === 'runway' && r.box.x0 < -4000)!, ol = lineOf(old);
  runways.push({ ax: ol[0]![0], az: ol[0]![1], bx: ol[ol.length - 1]![0], bz: ol[ol.length - 1]![1], width: 45, marks: ['01', '19'], paved: 'asphalt' });
  const near = (r: Row) => within({ x0: 4800, z0: -12700, x1: 11400, z1: -8000 }, r.box.x0, r.box.z0) || within({ x0: -5700, z0: -10900, x1: -4100, z1: -8700 }, r.box.x0, r.box.z0);
  const round = (v: number) => Math.round(v * 10) / 10;
  const taxiways = infra.filter((r) => r.class === 'taxiway' && r.t === 'LineString' && near(r)).map((r) => ({ line: lineOf(r).flatMap((p) => p.map(round)), width: 20 }));
  const aprons = infra.filter((r) => (r.class === 'apron' || r.class === 'taxiway') && r.t !== 'LineString' && near(r)).flatMap((r) => polygonsOf(r).map((p) => p[0]!.slice(0, -1).flatMap((q) => q.map(round))));
  // Самолёт игрока стоит на полосе 23L носом к городу: до юго-западного торца остаётся разбег с запасом.
  const m = runways[0]!, len = Math.hypot(m.bx - m.ax, m.bz - m.az), dx = (m.ax - m.bx) / len, dz = (m.az - m.bz) / len, run = 1500;
  const gates = infra.filter((r) => r.class === 'airport_gate' && r.t === 'Point' && near(r)).map((r) => lineOf(r)[0]!);
  const stands = gates.map(([x, z]) => ({ x: round(x), z: round(z), yaw: 0 }));
  return { runways, taxiways, aprons, start: { x: round(m.ax - dx * run), z: round(m.az - dz * run), yaw: Math.atan2(dx, dz) }, stands };
})();
log('аэропорт: полос', airfield.runways.length, 'рулёжек', airfield.taxiways.length, 'перронов', airfield.aprons.length, 'стоянок', airfield.stands.length, 'длина', airfield.runways.map((r) => Math.hypot(r.bx - r.ax, r.bz - r.az).toFixed(0)).join(' '));

// ───────── Рельеф ─────────
let fineAt: (x: number, z: number) => number;
const city = loadHeights(log), nx = W / LAND_STEP, nz = D / LAND_STEP, land = new Float32Array((nx + 1) * (nz + 1));
{
  const dem = loadDem('region/dem', 0.1), { width: w, height: h, data } = dem, raw = Float32Array.from(data);
  const [x0, z0] = lonLatToMeters(dem.lon0, dem.lat0), [x1, z1] = lonLatToMeters(dem.lon0 + dem.dLon, dem.lat0 + dem.dLat), dx = x1 - x0, dz = z1 - z0;
  const blur = (src: Float32Array, sigma: number): Float32Array => {
    const pass = (a: Float32Array, st: number, n: number, lines: number, ls: number, step: number) => {
      const o = new Float32Array(a.length), r = Math.ceil((sigma * 2.5) / step), g = Array.from({ length: r + 1 }, (_, i) => Math.exp(-0.5 * ((i * step) / sigma) ** 2));
      for (let l = 0; l < lines; l++) for (let i = 0; i < n; i++) { let v = 0, k = 0; for (let q = Math.max(-r, -i); q <= Math.min(r, n - 1 - i); q++) { const e = g[Math.abs(q)]!; v += a[l * ls + (i + q) * st]! * e; k += e; } o[l * ls + i * st] = v / k; }
      return o;
    };
    return pass(pass(src, 1, w, h, w, dx), w, h, w, 1, dz);
  };
  const smooth = blur(raw, 170), low = new Float32Array(w * h), s = new Float32Array(35);
  // Крыши и кроны: низкий процентиль того, что торчит над сглаженной поверхностью.
  for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) {
    let c = 0;
    for (let b = -2; b <= 2; b++) for (let a = -3; a <= 3; a++) { const p = i + a, q = j + b; if (p >= 0 && q >= 0 && p < w && q < h) s[c++] = raw[q * w + p]! - smooth[q * w + p]!; }
    low[j * w + i] = smooth[j * w + i]! + s.subarray(0, c).sort()[Math.floor(c * 0.2)]!;
  }
  const town = blur(low, 75), hill = blur(raw, 24), steep = new Float32Array(w * h);
  for (let j = 1; j < h - 1; j++) for (let i = 1; i < w - 1; i++) steep[j * w + i] = Math.hypot((smooth[j * w + i + 1]! - smooth[j * w + i - 1]!) / (2 * dx), (smooth[(j + 1) * w + i]! - smooth[(j - 1) * w + i]!) / (2 * dz));
  const at = (a: Float32Array, x: number, z: number): number => { const gx = clamp((x - x0) / dx, 0, w - 1.001), gz = clamp((z - z0) / dz, 0, h - 1.001), i = Math.floor(gx), j = Math.floor(gz), p = gx - i, q = gz - j, o = j * w + i; return (a[o]! * (1 - p) + a[o + 1]! * p) * (1 - q) + (a[o + w]! * (1 - p) + a[o + w + 1]! * p) * q; };
  const natural = (x: number, z: number): number => {
    const cx = clamp(x, WORLD.x0, WORLD.x1), cz = clamp(z, WORLD.z0, WORLD.z1), d = Math.hypot(x - cx, z - cz), m = ease(d / 700);
    if (d === 0) return city.at(x, z);
    const t = ease((at(steep, x, z) - 0.09) / 0.12), own = at(town, x, z) * (1 - t) + at(hill, x, z) * t - city.zero;
    return m < 1 ? city.at(cx, cz) * (1 - m) + (own - (at(town, cx, cz) - city.zero - city.at(cx, cz)) * (1 - m)) * m : own;
  };
  fineAt = (x, z) => Math.max(natural(x, z), dam(x, z));
  for (let k = 0; k <= nz; k++) for (let i = 0; i <= nx; i++) land[k * (nx + 1) + i] = fineAt(R.x0 + i * LAND_STEP, R.z0 + k * LAND_STEP);
}
const ground = (x: number, z: number): number => {
  const gx = clamp((x - R.x0) / LAND_STEP, 0, nx - 1e-6), gz = clamp((z - R.z0) / LAND_STEP, 0, nz - 1e-6), i = Math.floor(gx), k = Math.floor(gz), a = gx - i, b = gz - k, w = nx + 1, o = k * w + i;
  return a + b <= 1 ? land[o]! + (land[o + 1]! - land[o]!) * a + (land[o + w]! - land[o]!) * b : land[o + w + 1]! + (land[o + w]! - land[o + w + 1]!) * (1 - a) + (land[o + 1]! - land[o + w + 1]!) * (1 - b);
};
// Полосы строят ровными: вдоль оси плавная дуга, поперёк лёгкий уклон.
for (const pair of [airfield.runways.slice(0, 2), airfield.runways.slice(2)]) {
  const m = pair[0]!, len = Math.hypot(m.bx - m.ax, m.bz - m.az), ux = (m.bx - m.ax) / len, uz = (m.bz - m.az) / len;
  const st = (x: number, z: number): [number, number] => [((x - m.ax) * ux + (z - m.az) * uz) / len, ((x - m.ax) * -uz + (z - m.az) * ux) / len];
  // Наименьшие квадраты: 1, s, s², t.
  const A = Array.from({ length: 4 }, () => new Float64Array(5)), wide = pair.length > 1 ? 320 : 100;
  for (let s = -0.03; s <= 1.03; s += 0.01) for (let q = -wide; q <= wide; q += 40) { const x = m.ax + ux * s * len - uz * q, z = m.az + uz * s * len + ux * q, f = [1, s, s * s, q / len], y = ground(x, z); for (let i = 0; i < 4; i++) { for (let j = 0; j < 4; j++) A[i]![j]! += f[i]! * f[j]!; A[i]![4]! += f[i]! * y; } }
  for (let i = 0; i < 4; i++) for (let j = 0; j < 4; j++) if (i !== j) { const k = A[j]![i]! / A[i]![i]!; for (let q = 0; q < 5; q++) A[j]![q]! -= k * A[i]![q]!; }
  const c = A.map((r, i) => r[4]! / r[i]!);
  for (let k = 0; k <= nz; k++) for (let i = 0; i <= nx; i++) {
    const x = R.x0 + i * LAND_STEP, z = R.z0 + k * LAND_STEP;
    let d = Infinity;
    for (const r of pair) { const l = Math.hypot(r.bx - r.ax, r.bz - r.az), vx = (r.bx - r.ax) / l, vz = (r.bz - r.az) / l, a = (x - r.ax) * vx + (z - r.az) * vz, q = Math.abs((x - r.ax) * -vz + (z - r.az) * vx); d = Math.min(d, Math.hypot(Math.max(0, -120 - a, a - l - 120), q)); }
    const f = 1 - ease((d - 150) / 350);
    if (f > 0) { const [s, t] = st(x, z), y = c[0]! + c[1]! * s + c[2]! * s * s + c[3]! * t, o = k * (nx + 1) + i; land[o]! += (y - land[o]!) * f; }
  }
  log(`полоса ${m.marks.join('/')}: высота ${ground(m.ax, m.az).toFixed(1)} … ${ground(m.bx, m.bz).toFixed(1)} м от центра`);
}

// ───────── Дома ─────────
interface Box { x: number; z: number; w: number; d: number; yaw: number; top: number; style: number; wall: number; cover: number; key: number }
const palette: number[] = [], known = new Map<number, number>();
const paint = (c: number): number => {
  let i = known.get(c);
  if (i !== undefined) return i;
  if (palette.length < 255) { palette.push(c); i = palette.length - 1; } else {
    let best = Infinity; i = 0;
    palette.forEach((p, k) => { const e = ((p >> 16) - (c >> 16)) ** 2 + (((p >> 8) & 255) - ((c >> 8) & 255)) ** 2 + ((p & 255) - (c & 255)) ** 2; if (e < best) { best = e; i = k; } });
  }
  known.set(c, i!);
  return i!;
};
const cols = W / REGION_CELL, rows = D / REGION_CELL;
const big: Box[][] = Array.from({ length: cols * rows }, () => []), small: Box[][] = Array.from({ length: cols * rows }, () => []);
const TEXEL = 12.5, mw = Math.ceil(W / TEXEL), mh = Math.ceil(D / TEXEL), roofs = new Float32Array(mw * mh);
{
  const list = load('region/building');
  list.forEach((b, i) => { b.id = i; });
  log('домов', list.length, JSON.stringify(guessFloors(list)));
  // Чередование бит x и z: соседние в файле дома стоят рядом.
  const spread = (v: number) => { v = (v | (v << 8)) & 0xff00ff; v = (v | (v << 4)) & 0xf0f0f0f; v = (v | (v << 2)) & 0x33333333; return (v | (v << 1)) & 0x55555555; };
  let kept = 0, tiny = 0, own = 0;
  for (const row of list) {
    const p = polygonsOf(row);
    const d = draft(row);
    if (!d || !p.length || d.size < 22) { tiny++; continue; }
    const seen = d.cx > R.x0 && d.cx < R.x1 && d.cz > R.z0 && d.cz < R.z1;
    if (!seen) continue;
    const parts = p.flatMap((rings) => slabs(rings.map((r) => r.slice(0, -1)), Math.max(9, d.size / p.length)));
    for (const s of parts) {
      const n = Math.max(1, Math.round((s.w * s.d) / 20)), sn = Math.sin(s.yaw), cs = Math.cos(s.yaw), nw = Math.max(1, Math.round(s.w / 4.5)), nd = Math.max(1, Math.round(s.d / 4.5));
      for (let i = 0; i < nw; i++) for (let j = 0; j < nd; j++) { const a = ((j + 0.5) / nd - 0.5) * s.d, b = ((i + 0.5) / nw - 0.5) * s.w, tx = Math.floor((s.x + sn * a + cs * b - R.x0) / TEXEL), tz = Math.floor((s.z + cs * a - sn * b - R.z0) / TEXEL); if (n && tx >= 0 && tz >= 0 && tx < mw && tz < mh) roofs[tz * mw + tx]! += (s.w * s.d) / (nw * nd) / (TEXEL * TEXEL); }
    }
    // Там, где дома есть целиком, коробки не нужны.
    if (within(WORLD, d.cx, d.cz)) { own++; continue; }
    const single = parts.length === 1, roof = single && d.roof !== ROOF.dome ? d.roof : ROOF.flat, homes = (d.flags & BLD_FLAG.homes) !== 0;
    const to = d.size > 230 || d.height > 9 ? big : small;
    for (const s of parts) {
      const cx = clamp(Math.floor((s.x - R.x0) / REGION_CELL), 0, cols - 1), cz = clamp(Math.floor((s.z - R.z0) / REGION_CELL), 0, rows - 1);
      const mx = clamp(Math.floor(s.x - R.x0 - cx * REGION_CELL), 0, 999), mz = clamp(Math.floor(s.z - R.z0 - cz * REGION_CELL), 0, 999);
      to[cz * cols + cx]!.push({ ...s, top: d.height, style: boxStyle(d.canopy ? FACADE.canopy : d.facade, roof, homes), wall: paint(d.wall), cover: paint(d.cover), key: spread(mx) | (spread(mz) << 1) });
      kept++;
    }
  }
  for (const c of [...big, ...small]) c.sort((a, b) => a.key - b.key);
  log(`коробок ${kept}, из них крупных ${big.reduce((s, c) => s + c.length, 0)}; мелочи пропущено ${tiny}, в подробной части ${own}, цветов ${palette.length}`);
}

// ───────── Дороги, рельсы, реки ─────────
interface Strip { pts: Pt[]; kind: number; width: number; own?: boolean }
const strips: Strip[] = [];
/** Убирает точки, без которых линия меняется меньше чем на t метров. */
const thin = (l: Pt[], t: number): Pt[] => {
  if (l.length < 3) return l;
  const a = l[0]!, b = l[l.length - 1]!, len = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1e-6;
  let far = 0, at = 0;
  for (let i = 1; i < l.length - 1; i++) { const p = l[i]!, d = len < 1e-3 ? Math.hypot(p[0] - a[0], p[1] - a[1]) : Math.abs((b[0] - a[0]) * (p[1] - a[1]) - (b[1] - a[1]) * (p[0] - a[0])) / len; if (d > far) { far = d; at = i; } }
  return far <= t ? [a, b] : [...thin(l.slice(0, at + 1), t).slice(0, -1), ...thin(l.slice(at), t)];
};
{
  const ROAD: Record<string, [number, number, number]> = { motorway: [LINE.highway, 22, 12], trunk: [LINE.highway, 20, 12], primary: [LINE.main, 15, 12], secondary: [LINE.main, 13, 10], tertiary: [LINE.middle, 10, 8.5], residential: [LINE.street, 7, 6], unclassified: [LINE.street, 7, 6], living_street: [LINE.street, 5.5, 5], service: [LINE.yard, 4.5, 4], unknown: [LINE.yard, 4.5, 4] };
  const add = (line: Pt[], kind: number, width: number, own = false) => {
    const n = Math.max(1, Math.ceil(lineLength(line) / 420));
    for (let i = 0; i < n; i++) { const pts = thin(n === 1 ? line : slice(line, i / n, (i + 1) / n), kind <= LINE.main ? 0.4 : 0.8); if (pts.length > 1 && lineLength(pts) > 6 && pts.every((p) => within(R, p[0], p[1], -5))) strips.push({ pts, kind, width, own }); }
  };
  /** Кроме того, что попало на стоянки и каток: там своё покрытие. */
  const clear = (line: Pt[], kind: number, width: number, wide: number, own = false) => {
    const over = (p: Pt) => overPad(p[0], p[1], wide), fine: Pt[] = [];
    for (let i = 1; i < line.length; i++) { const [ax, az] = line[i - 1]!, [bx, bz] = line[i]!, n = Math.max(1, Math.ceil(Math.hypot(bx - ax, bz - az) / 4)); for (let k = 0; k < n; k++) fine.push([ax + ((bx - ax) * k) / n, az + ((bz - az) * k) / n]); }
    fine.push(line[line.length - 1]!);
    if (!fine.some(over)) { add(line, kind, width, own); return; }
    // Короткий обрезок никуда не ведёт: не нужен.
    let run: Pt[] = [];
    const put = () => { if (run.length > 1 && lineLength(run) > 40) add(run, kind, width, own); run = []; };
    for (const p of fine) if (!over(p)) run.push(p); else put();
    put();
  };
  for (const s of load('region/segment')) {
    if (s.subtype === 'rail') { if (s.class === 'standard_gauge') add(lineOf(s), LINE.rail, 4); continue; }
    const q = ROAD[s.class!];
    if (!q || (s.levels ?? []).some((l: number[]) => l[0]! < 0)) continue;
    clear(lineOf(s), q[0], s.oneway ? q[2] : q[1], -1, ownRoad(s));
  }
  for (const w of load('region/water')) if (w.t === 'LineString' && /river|canal/.test(w.class ?? '')) {
    clear(lineOf(w), LINE.water, w.class === 'canal' ? 9 : 6, 6);
  }
  log('лент', strips.length, 'точек', strips.reduce((s, l) => s + l.pts.length, 0));
}
const byCell: Strip[][] = Array.from({ length: cols * rows }, () => []);
for (const s of strips) if (!s.own) { const m = s.pts[Math.floor(s.pts.length / 2)]!; byCell[clamp(Math.floor((m[1] - R.z0) / REGION_CELL), 0, rows - 1) * cols + clamp(Math.floor((m[0] - R.x0) / REGION_CELL), 0, cols - 1)]!.push(s); }

// ───────── Вода ─────────
const water: number[] = [];
{
  let n = 0;
  for (const r of load('region/water')) {
    if (!/Polygon/.test(r.t) || /swimming|wastewater/.test(r.class ?? '')) continue;
    // Внутри подробной карты реки и озёра строит сама игра (src/world/rivers.ts).
    if ((r.box.x0 + r.box.x1) / 2 > CORE.x0 && (r.box.x0 + r.box.x1) / 2 < CORE.x1 && (r.box.z0 + r.box.z1) / 2 > CORE.z0 && (r.box.z0 + r.box.z1) / 2 < CORE.z1) continue;
    for (const rings of polygonsOf(r)) {
      const outer = rings[0]!.slice(0, -1);
      if (outer.length < 3 || !outer.every((p) => within(R, p[0], p[1], -60)) || Math.abs(outer.reduce((s, p, i) => { const q = outer[(i + 1) % outer.length]!; return s + p[0] * q[1] - q[0] * p[1]; }, 0)) / 2 < 500) continue;
      const flat: number[] = [], holes: number[] = [];
      rings.forEach((ring, i) => { if (i) holes.push(flat.length / 2); for (const p of thin(ring.slice(0, -1), 1.2)) flat.push(p[0], p[1]); });
      const level = r.class === 'river' ? null : Math.max(...outer.map((p) => ground(p[0], p[1]))) + 0.15;
      for (const i of earcut(flat, holes)) { const x = flat[i * 2]!, z = flat[i * 2 + 1]!; water.push(x, level ?? ground(x, z) + 0.4, z); }
      n++;
    }
  }
  log('водоёмов', n, 'треугольников', water.length / 9);
}

// ───────── Карта поверхностей ─────────
type Layer = Float32Array;
const px = (v: number, o: number) => ((v - o) / TEXEL).toFixed(1);
const ring = (l: readonly (readonly number[])[]) => 'M' + l.map((p) => `${px(p[0]!, R.x0)} ${px(p[1]!, R.z0)}`).join('L');
async function drawn(items: { d: string[]; fill?: number; stroke?: number; width?: number }[]): Promise<Layer> {
  const grey = (v: number) => { const c = Math.round(v * 255); return `rgb(${c},${c},${c})`; };
  // Длинные списки режутся: одну строку на десяток мегабайт разборщик не берёт.
  const body = items.flatMap((q) => Array.from({ length: Math.ceil(q.d.length / 1500) }, (_, i) => { const d = q.d.slice(i * 1500, (i + 1) * 1500).join(''); return q.stroke !== undefined ? `<path d="${d}" fill="none" stroke="${grey(q.stroke)}" stroke-width="${(q.width! / TEXEL).toFixed(2)}" stroke-linejoin="round"/>` : `<path d="${d}" fill="${grey(q.fill!)}" fill-rule="evenodd"/>`; })).join('');
  const { data, info } = await sharp(Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${mw}" height="${mh}"><rect width="100%" height="100%" fill="#000"/>${body}</svg>`), { unlimited: true }).removeAlpha().raw().toBuffer({ resolveWithObject: true });
  const out = new Float32Array(mw * mh);
  for (let i = 0; i < out.length; i++) out[i] = data[i * info.channels]! / 255;
  return out;
}
const use = load('region/land_use'), wild = load('region/land');
const poly = (rowsOf: Row[], re: RegExp) => rowsOf.filter((r) => /Polygon/.test(r.t) && re.test(r.class ?? '')).flatMap((r) => polygonsOf(r).map((p) => p.map((q) => ring(q) + 'Z').join('')));
const path = (re: RegExp) => wild.filter((r) => r.t === 'LineString' && re.test(r.class ?? '')).map((r) => ring(lineOf(r)));
const roadsOf = (k: number, w: number) => strips.filter((s) => s.kind === k && s.width === w).map((s) => ring(s.pts));
const kinds = [...new Set(strips.filter((s) => s.kind <= LINE.yard).map((s) => `${s.kind}:${s.width}`))].map((k) => k.split(':').map(Number) as [number, number]);
const RUN = airfield.runways.map((r) => ({ d: [ring([[r.ax, r.az], [r.bx, r.bz]])], stroke: 1, width: r.width }));
const air = [{ d: airfield.aprons.map((a) => ring(Array.from({ length: a.length / 2 }, (_, i) => [a[i * 2]!, a[i * 2 + 1]!])) + 'Z'), fill: 1 }, { d: airfield.taxiways.map((t) => ring(Array.from({ length: t.line.length / 2 }, (_, i) => [t.line[i * 2]!, t.line[i * 2 + 1]!]))), stroke: 1, width: 20 }, ...RUN];
const field = infra.filter((r) => /airport/.test(r.class ?? '') && r.t === 'Polygon' && r.class !== 'airport_gate').flatMap((r) => polygonsOf(r).map((p) => ring(p[0]!) + 'Z'));
const [road, green, paved, crown, open] = await Promise.all([
  drawn([...kinds.map(([k, w]) => ({ d: roadsOf(k, w), stroke: k === LINE.yard ? 0.75 : 1, width: w })), ...air]),
  drawn([{ d: field, fill: 0.8 }, { d: poly(use, /^(grass|meadow|park|garden|flowerbed|cemetery|golf_course|dog_park|orchard|allotments|recreation_ground|pitch|grave_yard)$/), fill: 0.9 }, { d: poly(wild, /wood|forest|grass|scrub|shrub|heath|wetland/), fill: 1 }]),
  drawn([{ d: poly(use, /industrial|retail|commercial|garages|brownfield|construction|landfill|quarry|railway/), fill: 0.75 }, { d: poly(use, /pedestrian|plaza|school|university|college|hospital|stadium|kindergarten/), fill: 0.35 }]),
  drawn([
    { d: poly(use, /^residential$/), fill: 0.46 }, { d: strips.filter((s) => s.kind === LINE.street).map((s) => ring(s.pts)), stroke: 0.42, width: 24 }, { d: strips.filter((s) => s.kind === LINE.middle || s.kind === LINE.main).map((s) => ring(s.pts)), stroke: 0.55, width: 34 },
    { d: poly(use, /industrial|farmland|pitch|construction|quarry|landfill|railway/), fill: 0.02 }, { d: poly(use, /^(park|garden|cemetery|dog_park|allotments|university|hospital|resort)$/), fill: 0.5 }, { d: field, fill: 0 }, { d: poly(use, /orchard/), fill: 0.7 },
    { d: poly(wild, /scrub|shrub/), fill: 0.3 }, { d: poly(wild, /wood|forest/), fill: 0.95 }, { d: path(/tree_row/), stroke: 0.9, width: 9 },
  ]),
  drawn([{ d: poly(use, /farmland|farmyard|meadow/), fill: 1 }]),
]);
const soft = (src: Layer, r: number): Layer => {
  const pass = (a: Layer, st: number, n: number, lines: number, ls: number) => { const o = new Float32Array(a.length); for (let l = 0; l < lines; l++) { let s = 0; for (let i = -r; i < n; i++) { if (i + r < n) s += a[l * ls + (i + r) * st]!; if (i - r - 1 >= 0) s -= a[l * ls + (i - r - 1) * st]!; if (i >= 0) o[l * ls + i * st] = s / (2 * r + 1); } } return o; };
  let a = src;
  for (let i = 0; i < 2; i++) a = pass(pass(a, 1, mw, mh, mw), mw, mh, mw, 1);
  return a;
};
// Дороги и зелень хранятся подробно, остальное вдвое грубее: мелкий рисунок добавляет шейдер.
const dense = soft(roofs, 8), fine = new Uint8Array(mw * mh * 2), hw = mw / 2, hh = mh / 2, rough = new Float32Array(hw * hh * 4), coarse = new Uint8Array(hw * hh * 4);
const steps = (v: number, n: number) => Math.round((Math.round(clamp(v, 0, 1) * n) / n) * 255);
for (let k = 0; k < mh; k++) for (let i = 0; i < mw; i++) {
  const o = k * mw + i, q = ((k >> 1) * hw + (i >> 1)) * 4, built = clamp(dense[o]! * 7, 0, 1), roof = Math.min(1, roofs[o]!), r = road[o]!;
  fine[o * 2] = steps(r, 7); fine[o * 2 + 1] = steps(green[o]! * (1 - r), 4);
  // Сады и дворы: где плотно стоят дома, там и деревья.
  const v = [paved[o]! * (1 - r), Math.max(crown[o]!, built * 0.52 * (1 - paved[o]!)) * (1 - r) * (1 - roof) * (1 - open[o]! * 0.9), roof, Math.max(built, paved[o]!) * (1 - open[o]! * 0.8)];
  for (let c = 0; c < 4; c++) rough[q + c]! += v[c]! / 4;
}
for (let i = 0; i < hw * hh; i++) for (let c = 0; c < 4; c++) coarse[i * 4 + c] = steps(rough[i * 4 + c]!, c === 0 ? 5 : c === 3 ? 8 : 12);
log(`карта поверхностей ${mw}×${mh}`);

// ───────── Дорога на Медеу ─────────
const texel = (a: Layer) => (x: number, z: number) => a[clamp(Math.floor((z - R.z0) / TEXEL), 0, mh - 1) * mw + clamp(Math.floor((x - R.x0) / TEXEL), 0, mw - 1)]!;
const gorge = buildGorge({ x0: R.x0, z0: R.z0, step: LAND_STEP, nx, nz, fine: fineAt!, coarse: ground, core: CORE, crown: texel(crown), roof: texel(roofs), road: texel(road), log });

// ───────── Горы вокруг ─────────
const fan = (() => {
  const dem = loadDem('mountains', 1), { cols: c, rows: r, near, far } = MOUNTAINS, out = new Int16Array(c * r), radius = (i: number) => near * Math.pow(far / near, i / (r - 1));
  const at = (x: number, z: number): number => {
    const [lon, lat] = metersToLonLat(x, z), gx = clamp((lon - dem.lon0) / dem.dLon - 0.5, 0, dem.width - 1.001), gz = clamp((lat - dem.lat0) / dem.dLat - 0.5, 0, dem.height - 1.001), i = Math.floor(gx), k = Math.floor(gz), a = gx - i, b = gz - k, o = k * dem.width + i;
    return (dem.data[o]! * (1 - a) + dem.data[o + 1]! * a) * (1 - b) + (dem.data[o + dem.width]! * (1 - a) + dem.data[o + dem.width + 1]! * a) * b - city.zero;
  };
  let top = 0;
  // Хребты не срезаем: берём высшую точку по лучу между рядами.
  for (let i = 0; i < r; i++) for (let k = 0; k < c; k++) {
    const a = (k / c) * Math.PI * 2, r0 = radius(i - 0.5), r1 = radius(i + 0.5), n = Math.max(1, Math.round((r1 - r0) / 70));
    let sum = 0, max = -Infinity;
    for (let q = 0; q < n; q++) { const d = r0 + ((r1 - r0) * (q + 0.5)) / n, y = at(Math.sin(a) * d, Math.cos(a) * d); sum += y; max = Math.max(max, y); }
    out[i * c + k] = Math.round((sum / n) * 0.35 + max * 0.65);
    top = Math.max(top, max);
  }
  log(`горы: высшая точка ${(top + city.zero).toFixed(0)} м`);
  return out;
})();

// ───────── Запись ─────────
const info: RegionInfo = { ...R, palette, map: { w: mw, h: mh, texel: TEXEL }, airfield, gorge: gorge.info };
const stepRow = (v: Int16Array, w: number) => { const o = Int16Array.from(v); for (let i = v.length - 1; i >= w; i--) o[i] = v[i]! - v[i - w]!; return o; };
const planes = (a: Uint8Array, n: number) => { const o = new Uint8Array(a.length), m = a.length / n; for (let c = 0; c < n; c++) for (let i = 0; i < m; i++) o[c * m + i] = (a[i * n + c]! - (i ? a[(i - 1) * n + c]! : 0)) & 255; return o; };
const save = (name: string, s: Record<string, Uint8Array | Uint16Array | Int16Array | Float32Array | Uint32Array>) => {
  const raw = packSections(s as never), gz = gzipSync(raw, { level: 9 });
  writeFileSync(`public/data/${name}`, gz);
  log(name, (gz.length / 1e6).toFixed(2), 'МБ:', Object.entries(s).map(([k, v]) => `${k} ${(gzipSync(new Uint8Array(v.buffer, v.byteOffset, v.byteLength)).length / 1e3).toFixed(0)}`).join(', '));
};
const text = new TextEncoder().encode(JSON.stringify(info));
save('land.bin', { info: text, land: encode16(stepRow(Int16Array.from(land, (v) => Math.round(v / LAND_UNIT)), nx + 1), 1), fan: encode16(fan, 1), map: planes(fine, 2), more: planes(coarse, 4), water: Float32Array.from(water), ...gorge.sections });
let off = 0;
for (const t of [big, small]) t.forEach((c, i) => { const left = c.filter((b) => gorge.free(b.x, b.z, b.w, b.d, b.yaw)); off += c.length - left.length; t[i] = left; });
log(`домов на дороге к Медеу убрано ${off}`);
const boxes = [big, small].map((t) => t.flat()), col = (l: Box[], f: (b: Box) => number) => Uint8Array.from(l, (b) => clamp(Math.round(f(b)), 0, 255)), turn = (y: number) => (((Math.round((y / Math.PI) * 256) % 256) + 256) % 256);
const pack = (l: Box[], cells: Box[][], p: string) => ({
  [`${p}num`]: Uint16Array.from(cells, (c) => c.length), [`${p}xz`]: encode16(l.flatMap((b) => [Math.round(b.x / SPOT), Math.round(b.z / SPOT)]), 2),
  [`${p}size`]: Uint8Array.from([...col(l, (b) => b.w * 2), ...col(l, (b) => b.d * 2), ...col(l, (b) => b.top * 2)]), [`${p}yaw`]: Uint8Array.from(l, (b) => turn(b.yaw)), [`${p}look`]: Uint8Array.from([...col(l, (b) => b.style), ...col(l, (b) => b.wall), ...col(l, (b) => b.cover)]),
});
const ways = byCell.flat();
save('region.bin', {
  ...pack(boxes[0]!, big, 'b'), ...pack(boxes[1]!, small, 's'),
  rnum: Uint16Array.from(byCell, (c) => c.length), rlen: Uint8Array.from(ways, (w) => Math.min(255, w.pts.length)), rkind: Uint8Array.from(ways, (w) => w.kind), rwide: Uint8Array.from(ways, (w) => w.width * 2),
  rxz: encode16(ways.flatMap((w) => w.pts.slice(0, 255).flatMap((p) => [Math.round(p[0] / SPOT), Math.round(p[1] / SPOT)])), 2),
});
