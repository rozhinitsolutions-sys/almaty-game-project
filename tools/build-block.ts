// Рабочий поток сборки карты: считает один кусок (до 1 км²) и пишет его файлы. Запускает build-map.ts.
import { writeFileSync } from 'node:fs';
import { parentPort, workerData } from 'node:worker_threads';
import { gzipSync } from 'node:zlib';
import earcut from 'earcut';
import {
  BLD_FLAG, CELL, encode16, encodeIndex, FACADE, FENCE, FENCE_PAD, INST, packSections, PACK, QUANT, ROOF, SURF, SURF_COUNT, TILE, TILE_CELLS, TREE, type AnyArray, type Rect,
} from '../src/world/format.ts';
import { makeRandom } from '../src/world/math.ts';
import { laneCount } from '../src/world/net.ts';
import { along, area, buffer, clean, grow, intersect, lineLength, Near, rect, Region, shapes, slice, Sliced, subtract, toPath, touches, union, within, type Box, type Paths, type Pt } from './geo.ts';
import { footprint } from './decks.ts';
import { footPlan } from './footbridges.ts';
import { guessFloors } from './floors.ts';
import { draft, finish, footing, splitParts, tidy, type House } from './houses.ts';
import { DETAIL } from './map-config.ts';
import { park, wideLines } from './parking.ts';
import { bedOf, channels, lakes } from './water.ts';
import { CORE, lineOf, load, loadHeights, loadStreets, metres, pointOf, polysOf, WORLD, type Path2, type Street, ownGround, clearings, squareLawn } from './map-source.ts';

const quiet = () => {};
const { at: H } = loadHeights(quiet);
const all = { building: load('building'), part: load('building_part'), infra: load('infrastructure'), landUse: load('land_use'), land: load('land'), water: load('water') };
const { streets: every, walks, decks, foot } = loadStreets(all.building, H, quiet);
/** Улицы на земле. Полотно мостов и тоннелей строит игра: src/world/decks.ts. */
const streets = every.filter((s) => s.deck === undefined);
/** Земля под мостами: высоким столбам и деревьям там не место. */
const roofed = new Region(union(...decks.filter((d) => d.free.length && d.p.some((_, i) => i % 3 === 0 && d.p[i + 2]! > H(d.p[i]!, d.p[i + 1]!) + 4)).map((d) => footprint(d, 1, false)), ...foot.map((d) => footPlan(d, 1))));
const sunken = union(...decks.map((d) => footprint(d, 0.15, true)));
/** Крутые изгибы и острые перекрёстки: машина срезает их по обочине, поэтому деревья там не ставим. */
const SHARP = new Near<{ x: number; z: number; r: number; tight: boolean }>(60);
{
  const rays = new Map<string, { x: number; z: number; list: Pt[]; half: number }>();
  for (const s of streets) s.line.forEach((p, i) => {
    const key = `${Math.round(p[0] * 2)} ${Math.round(p[1] * 2)}`, node = rays.get(key) ?? rays.set(key, { x: p[0], z: p[1], list: [], half: 0 }).get(key)!;
    for (const q of [s.line[i - 1], s.line[i + 1]]) if (q) { const l = Math.hypot(q[0] - p[0], q[1] - p[1]) || 1; node.list.push([(q[0] - p[0]) / l, (q[1] - p[1]) / l]); }
    node.half = Math.max(node.half, s.width / 2);
  });
  // Чем острее развилка, тем дальше от неё расходятся колеи: в узком клине дереву места нет.
  const limit = Math.cos((62 * Math.PI) / 180), wedge = Math.cos((35 * Math.PI) / 180);
  for (const n of rays.values()) {
    let tight = -1;
    n.list.forEach((a, i) => { for (let k = i + 1; k < n.list.length; k++) tight = Math.max(tight, a[0] * n.list[k]![0] + a[1] * n.list[k]![1]); });
    if (tight < limit) continue;
    const r = n.half + (tight > wedge ? 12 : 5.5); SHARP.add({ x0: n.x, z0: n.z, x1: n.x, z1: n.z }, { x: n.x, z: n.z, r, tight: tight > wedge });
  }
}
const buildings = splitParts(all.building.filter((b) => touches(b.box, WORLD)), all.part);
guessFloors(buildings);

export interface FlatPolys { data: Int32Array }
const flatten = (p: Paths): Int32Array => { const o: number[] = []; for (const r of p) { o.push(r.length); for (const q of r) o.push(q.X, q.Y); } return Int32Array.from(o); };
export interface BlockResult {
  houses: House[];
  road: Int32Array; main: Int32Array; homes: Int32Array; wet: Int32Array; river: Int32Array;
  /** Земля для карты издалека: покрытие, трава, вода. */
  paving: Int32Array; grass: Int32Array;
  /** tx, tz, вид, x, z, размер */
  trees: Float64Array;
  /** x, z, yaw */
  lamps: Float64Array;
  report: Record<string, number>;
  svg: string;
}
const FENCES = /^(fence|wall|retaining_wall|city_wall|guard_rail)$/;
/** Растительность: в слое суши есть ещё скалы, песок и сам материк. */
const GREEN = /wood|forest|grass|scrub|shrub|heath|tree_row|wetland/;
const landmarks = ownGround('building'), clear = new Region(clearings());
const CQ = CELL * QUANT, TQ = TILE * QUANT;

function build(tiles: Rect, flags: { net: boolean; svg: boolean }): BlockResult {
  const R = metres(tiles), PAD = 24;
  const report: Record<string, number> = {};
  const count = (k: string, v = 1) => { report[k] = (report[k] ?? 0) + v; };
  const rnd = makeRandom((tiles.x0 + 64) * 4099 + tiles.z0 + 64);
  const near = (r: { box: Box }, pad = 60) => touches(r.box, R, pad);
  const local = streets.filter((s) => near(s));
  const paths = walks.filter((w) => near(w));
  const infra = all.infra.filter((r) => near(r)), landUse = all.landUse.filter((r) => near(r)), land = all.land.filter((r) => near(r)), water = all.water.filter((r) => near(r));
  const Q = (b: Rect, pad = 0) => rect((b.x0 - pad) * QUANT, (b.z0 - pad) * QUANT, (b.x1 + pad) * QUANT, (b.z1 + pad) * QUANT);
  const own = Q(R), whole = Q(R, PAD), cut = intersect(sunken, whole), work = cut.length ? subtract(whole, cut) : whole;
  const raised = every.filter((s) => s.deck !== undefined && near(s));

  // ───────── Полотно ─────────
  const byWidth = (list: { line: Pt[]; width: number }[], extra = 0): Paths => {
    const m = new Map<number, Paths>();
    for (const s of list) (m.get(s.width) ?? m.set(s.width, []).get(s.width)!).push(toPath(s.line));
    return union(...[...m].map(([w, l]) => buffer(l, w / 2 + extra)));
  };
  const mains = local.filter((s) => s.rank < 4);
  const straightRoad = byWidth(mains);
  /** Скругления углов на перекрёстках. Узкие разделительные полосы при этом не заливаем: берём только малые куски. */
  const corners = shapes(subtract(grow(grow(straightRoad, 6), -6), straightRoad)).filter((s) => { const a = area([s.outer]); return a > 0.4 && a < 34 && !s.holes.length; }).map((s) => s.outer);
  const mainRoad = union(straightRoad, grow(corners, 0.05));
  const sideRoad = byWidth(local.filter((s) => s.rank === 4));
  const parking = polysOf(infra.filter((r) => r.class === 'parking'));
  /** То, по чему ездят потоком: деревья и дома здесь недопустимы. */
  const drive = union(mainRoad, sideRoad);

  // ───────── Дома ─────────
  const wide = { x0: R.x0 - 160, z0: R.z0 - 160, x1: R.x1 + 160, z1: R.z1 + 160 };
  const driveClear = new Sliced(grow(drive, 0.35), wide);
  const mainClear = new Sliced(grow(byWidth([...mains.filter((s) => !s.passage), ...raised]), 0.35), wide);
  const passages = new Sliced(byWidth(local.filter((s) => s.passage), 0.15), wide);
  const streetNear = new Near<Street>(60);
  for (const s of mains) streetNear.add(s.box, s);
  const toStreet = (x: number, z: number, reach: number): { d: number; yaw: number; street: Street } | null => {
    let best: { d: number; yaw: number; street: Street } | null = null;
    for (const s of streetNear.query({ x0: x, z0: z, x1: x, z1: z }, reach)) for (let i = 1; i < s.line.length; i++) {
      const [a, b] = [s.line[i - 1]!, s.line[i]!];
      const ex = b[0] - a[0], ez = b[1] - a[1], l2 = ex * ex + ez * ez || 1;
      const t = Math.min(1, Math.max(0, ((x - a[0]) * ex + (z - a[1]) * ez) / l2));
      const px = a[0] + ex * t - x, pz = a[1] + ez * t - z, d = Math.hypot(px, pz);
      if (d < reach && (!best || d < best.d)) best = { d, yaw: Math.atan2(px, pz), street: s };
    }
    return best;
  };
  const houses: House[] = [];
  for (const b of buildings) {
    if (!touches(b.box, R, 70)) continue;
    const d = draft(b);
    if (!d) continue;
    let polys = d.polys, upper: Paths | null = null;
    if (!d.canopy) {
      // Широкая улица важнее контура: ширина улиц оценена, часть контуров неточна.
      const main = mainClear.near(polys);
      if (intersect(polys, main).length) { polys = subtract(polys, main); count('trimmed'); }
      const side = driveClear.near(polys);
      const hit = intersect(polys, side);
      if (hit.length && area(hit) > 0.05) {
        const flagged = area(intersect(polys, passages.near(polys))) > 2;
        // Арка только там, где проезд рассекает дом. Задетый угол просто подрезаем.
        const big = (ps: Paths) => shapes(ps).filter((q) => area([q.outer]) > 12).length;
        if (d.osm && d.height > 6.5 && d.min < 1 && (flagged || big(subtract(polys, side)) > big(polys))) upper = polys; else count('trimmed');
        polys = subtract(polys, side);
      }
    }
    polys = tidy(polys);
    if (!polys.length && !upper) continue;
    const street = toStreet(d.cx, d.cz, 60);
    if (street && !d.homes && !d.canopy && d.facade !== FACADE.house && d.facade !== FACADE.public && !(d.facade === FACADE.service && d.garage)) d.flags |= BLD_FLAG.shop;
    // Первые этажи жилых домов на больших улицах тоже заняты магазинами.
    if (street && d.homes && street.street.rank < 3 && d.floors >= 4 && d.seed % 3) d.flags |= BLD_FLAG.shop;
    if (polys.length !== d.polys.length || polys.some((p, i) => p.length !== d.polys[i]!.length)) d.roof = d.roof === ROOF.dome ? ROOF.dome : ROOF.flat;
    if (upper) {
      count('arches');
      // Арка: снизу дом с прорезью, сверху целый. Потолок арки совпадает с перекрытием этажа, поэтому окна двух частей сходятся.
      const f = footing(upper, H), ground = (f.base + f.high) / 2;
      const fh = Math.max(2.5, (d.height - 0.5) / d.floors);
      const lift = Math.max(1, Math.ceil((3.7 + f.high - ground) / fh)) * fh;
      const common = { facade: d.facade, seed: d.seed, base: ground, cx: d.cx, cz: d.cz, wall: d.wall, cover: d.cover };
      houses.push({ ...common, polys, bottom: f.base - 0.4, top: ground + lift, floors: (lift - 0.5) / fh, roof: ROOF.flat, flags: d.flags | BLD_FLAG.arch });
      houses.push({ ...common, polys: tidy(upper), bottom: ground + lift, top: ground + d.height, floors: d.floors, roof: ROOF.flat, flags: d.flags & ~BLD_FLAG.shop });
    } else houses.push(finish(d, polys, H));
  }
  const homesPoly = union(intersect(landmarks, work), ...houses.filter((h) => h.facade !== FACADE.canopy && h.bottom < h.base + 2).map((h) => h.polys));

  // ───────── Припаркованные машины ─────────
  const lots = subtract(parking, homesPoly);
  const parked = park({
    streets: local, lots, drive: grow(union(drive, cut), 0.12), homes: homesPoly, paths: wideLines(paths, 0.25), box: R,
    zebras: wideLines(paths.filter((w) => w.sub === 'crosswalk'), 1.6), fences: infra.filter((r) => r.t === 'LineString' && FENCES.test(r.class ?? '')).map(lineOf), stops: infra.filter((r) => /bus_stop|stop_position/.test(r.class ?? '') && r.t === 'Point').map(pointOf),
    water: union(grow(union(...channels().filter((c) => touches(c.box, R, 60)).map(bedOf)), 1), polysOf(water.filter((r) => /Polygon/.test(r.t)))),
  });

  // ───────── Слои земли ─────────
  const road = clean(intersect(union(drive, lots, parked.pockets), work));
  const plazas = polysOf(landUse.filter((r) => r.subtype === 'pedestrian' || (/playground|pitch/.test(r.class ?? '') && area(polysOf([r])) < 1500)));
  const kerb = clean(subtract(intersect(grow(union(road), 0.16), work), road), 0.01);
  const roadKerb = union(road, kerb);
  const opened = (p: Paths, r: number) => grow(grow(p, -r), r);
  const lake = union(...lakes().filter((l) => touches(l.box, R, 60)).map((l) => l.polys)), lakeRegion = new Region(lake);
  // Реки: русло настоящей ширины. Под улицами оно уходит в трубу, дорожка поперёк реки становится мостиком, а дорожка вдоль отступает.
  const flows = channels().filter((c) => touches(c.box, R, 60));
  // У выемки или насыпи река уходит в трубу чуть раньше стенки.
  const bridges = cut.length ? union(grow(roadKerb, 1.5), grow(cut, 1.5)) : grow(roadKerb, 1.5);
  const bed = subtract(intersect(union(...flows.map(bedOf)), work), union(bridges, grow(homesPoly, 0.6), lake)), bedRegion = new Region(bed);
  const over: { line: Pt[]; width: number }[] = [];
  for (const w of paths) {
    const len = lineLength(w.line);
    let from = -1, deep = 0;
    for (let d = 0; d <= len + 0.5; d += 0.5) {
      const p = along(w.line, Math.min(d, len)), inside = d <= len && bedRegion.inside(p.x, p.z);
      if (inside) { if (from < 0) { from = d; deep = 0; } deep = Math.max(deep, bedRegion.nearest(p.x, p.z, 20)?.d ?? 20); }
      // Мостик — это путь через середину русла, а не по его краю.
      else if (from >= 0) { if (deep > 0.75 && len > 1) over.push({ line: slice(w.line, Math.max(0, (from - 1.5) / len), Math.min(1, (d + 1) / len)), width: Math.max(2, w.width) }); from = -1; }
    }
  }
  const spans = byWidth(over), crossings = union(bridges, grow(spans, 0.35));
  const river = clean(opened(subtract(bed, crossings), 0.35), 0.05).filter((p) => area([p]) > 6 || area([p]) < 0);
  const paving = clean(subtract(intersect(union(subtract(union(byWidth(paths), plazas), union(grow(river, 0.5), lake)), spans), work), roadKerb));
  // Арыки: сначала из OSM, затем вдоль улиц, где их не нанесли.
  const osmDitches = water.filter((r) => r.t === 'LineString' && /ditch|drain/.test(r.class ?? '') && !/culvert|yes/.test(r.tags?.tunnel ?? '')).map(lineOf);
  const pools = polysOf([...water.filter((r) => /pond|water|reservoir/.test(r.class ?? '') && r.t !== 'LineString' && r.t !== 'Point'), ...infra.filter((r) => r.class === 'fountain' && r.t === 'Polygon')]);
  const shallow = subtract(pools, grow(lake, 0.5)), strips: Paths = [];
  for (const s of mains) {
    if (s.cls === 'living_street') continue;
    // Полоса с обеих сторон улицы: бордюр, газон 0,9 м, арык.
    strips.push(...subtract(buffer([toPath(s.line)], s.width / 2 + 1.75, false), buffer([toPath(s.line)], s.width / 2 + 1.05, true)));
  }
  const keepOut = union(grow(roadKerb, 0.45), grow(paving, 0.12), grow(homesPoly, 0.7), grow(river, 0.8));
  // В острой развилке арык уходит в трубу: машина, которая срезает угол, не повисает на нём колёсами.
  const pipes = SHARP.query(R, 20), under: Paths[] = [];
  for (const q of pipes) if (q.tight) under.push(buffer([toPath([[q.x - 0.05, q.z], [q.x + 0.05, q.z]])], q.r + 2, true));
  const ditch = clean(opened(subtract(intersect(union(buffer(osmDitches.map(toPath), 0.38, false), ...[strips], shallow), work), union(keepOut, lake, ...under)), 0.22), 0.04).filter((p) => area([p]) > 3 || area([p]) < 0);
  const wet = union(ditch, river);
  const grassSrc = polysOf([...landUse.filter((r) => /grass|park|garden|flowerbed|pitch|playground|orchard|cemetery/.test(r.class ?? '')), ...land.filter((r) => /Polygon/.test(r.t) && GREEN.test(r.class ?? ''))]), lawns = union(grassSrc, squareLawn());
  const hard = union(roadKerb, paving, wet);
  const streetGrass = union(...mains.filter((s) => s.cls !== 'living_street').map((s) => buffer([toPath(s.line)], s.width / 2 + 2.6, false)));
  const grass = clean(subtract(intersect(union(lawns, streetGrass), work), union(hard, lake)));
  const ground = clean(subtract(subtract(work, hard), grass), 0.01);
  const layers: Paths[] = [];
  layers[SURF.road] = road; layers[SURF.paving] = paving; layers[SURF.kerb] = kerb; layers[SURF.ground] = ground; layers[SURF.grass] = grass; layers[SURF.ditch] = ditch; layers[SURF.river] = river;
  for (const [n, i] of Object.entries(SURF)) count(`га ${n}`, area(intersect(layers[i]!, own)) / 1e4);
  count('арыки, км', area(intersect(ditch, own)) / 0.7 / 1000);

  // ───────── Предметы ─────────
  const roadRegion = new Region(cut.length ? union(roadKerb, grow(cut, 0.5)) : roadKerb), mainRegion = new Region(mainRoad), wetRegion = new Region(wet), homeRegion = new Region(homesPoly), pavingRegion = new Region(paving);
  const inside = (x: number, z: number) => within(R, x, z) && within(CORE, x, z, -1);
  const inst: number[][] = [];
  const add = (kind: number, x: number, z: number, yaw = 0) => inst.push([kind, x, z, yaw]);
  /** Сдвигает точку с дороги, из арыка и от стены. */
  const settle = (x: number, z: number, roadM: number, ditchM: number, wall: number): Pt | null => {
    for (let i = 0; i < 5; i++) {
      const a: Pt = [x, z];
      [x, z] = homeRegion.push(x, z, wall);
      [x, z] = wetRegion.push(x, z, ditchM);
      [x, z] = roadRegion.push(x, z, roadM);
      if (Math.hypot(a[0] - x, a[1] - z) < 0.01) break;
    }
    return !inside(x, z) || roadRegion.inside(x, z) || homeRegion.inside(x, z) ? null : [x, z];
  };
  const trees: number[] = [], lamps: number[] = [];
  const treeGrid = new Map<number, Pt[]>();
  const tree = (x: number, z: number, kind: number, spacing = 2.6, size = 1): void => {
    if (kind < 0) return;
    if (!inside(x, z) || lakeRegion.inside(x, z) || clear.inside(x, z)) return;
    let p = settle(x, z, 0.55, 0.35, 1.1);
    // Между бордюром и арыком не поместилось: сажаем за арыком.
    for (const far of [2.3, 3.2]) if (p && (wetRegion.inside(p[0], p[1]) || wetRegion.nearest(p[0], p[1], 0.15))) p = settle(p[0], p[1], far, 0.35, 1.1);
    if (p && (wetRegion.inside(p[0], p[1]) || clear.inside(p[0], p[1]))) p = null;
    if (!p) { count('деревья: нет места'); return; }
    const k = (v: number) => Math.floor(v / 5), key = (a: number, b: number) => (a + 4096) * 8192 + b + 4096;
    for (let a = -1; a <= 1; a++) for (let b = -1; b <= 1; b++) for (const q of treeGrid.get(key(k(p[0]) + a, k(p[1]) + b)) ?? []) if (Math.hypot(q[0] - p[0], q[1] - p[1]) < spacing) return;
    const at = key(k(p[0]), k(p[1]));
    (treeGrid.get(at) ?? treeGrid.set(at, []).get(at)!).push(p);
    // У стены дерево не вырастает в полный рост.
    const wall = homeRegion.nearest(p[0], p[1], 4);
    const scale = Math.min(1.45, (0.78 + rnd() * 0.5) * size * (wall ? 0.62 + wall.d * 0.09 : 1));
    for (const q of SHARP.query({ x0: p[0], z0: p[1], x1: p[0], z1: p[1] }, 20)) if (Math.hypot(q.x - p[0], q.z - p[1]) < q.r) { count('деревья: крутой поворот'); return; }
    if (roofed.nearest(p[0], p[1], 1.5) || roofed.inside(p[0], p[1])) return;
    trees.push(Math.floor(p[0] / TILE), Math.floor(p[1] / TILE), kind, p[0], p[1], scale);
    count('деревья');
  };
  const hash = (s: string) => { let h = 7; for (let i = 0; i < s.length; i++) h = (Math.imul(h, 31) + s.charCodeAt(i)) >>> 0; return h; };
  /** На улице обычно одна порода, во дворах смесь. */
  const LINES = [TREE.elm, TREE.oak, TREE.poplar, TREE.elm, TREE.birch, TREE.oak, TREE.poplar, TREE.elm] as const;
  /** Достык славится дубами. Аль-Фараби — широкая магистраль с низкими деревьями: из машины видно башни и горы. */
  const lineKind = (name: string, id: string): number => (/Достык/.test(name) ? TREE.oak : LINES[hash(name || id) % LINES.length]!);
  const FAST = /Аль-Фараби/, lowly = () => { const r = rnd(); return r < 0.42 ? TREE.birch : r < 0.74 ? TREE.apple : TREE.spruce; };
  const mixed = () => { const r = rnd(); return r < 0.34 ? TREE.elm : r < 0.58 ? TREE.oak : r < 0.72 ? TREE.poplar : r < 0.84 ? TREE.birch : r < 0.92 ? TREE.apple : TREE.spruce; };
  const species = (x: number, z: number, plain: () => number): number => { const s = toStreet(x, z, 26); if (s && FAST.test(s.street.name ?? '')) return rnd() < 0.5 ? -1 : lowly(); return s && s.d < 16 && rnd() < 0.8 ? lineKind(s.street.name ?? '', String(s.street.id)) : plain(); };
  for (const r of land) {
    if (r.t === 'Point' && r.subtype === 'tree') { const p = pointOf(r); tree(p[0], p[1], species(p[0], p[1], mixed)); }
    if (r.t === 'LineString' && r.class === 'tree_row') {
      const l = lineOf(r), len = lineLength(l), n = Math.max(1, Math.round(len / 6.5)), one = rnd() < 0.75 ? mixed() : -1;
      for (let i = 0; i <= n; i++) { const p = along(l, (len * i) / n); tree(p.x, p.z, species(p.x, p.z, () => (one < 0 ? mixed() : one)), 3.4); }
    }
  }
  const scatter = (polys: Paths, per: number, kind: () => number, spacing: number, size: number) => {
    for (const s of shapes(intersect(polys, own))) {
      const reg = new Region([s.outer, ...s.holes]);
      const xs = s.outer.map((p) => p.X / QUANT), zs = s.outer.map((p) => p.Y / QUANT);
      const [x0, x1, z0, z1] = [Math.min(...xs), Math.max(...xs), Math.min(...zs), Math.max(...zs)];
      const n = Math.round(area([s.outer, ...s.holes]) / per);
      for (let i = 0, k = 0; i < n * 20 && k < n; i++) { const x = x0 + rnd() * (x1 - x0), z = z0 + rnd() * (z1 - z0); if (reg.inside(x, z)) { k++; tree(x, z, kind(), spacing, size); } }
    }
  };
  scatter(polysOf(land.filter((r) => /wood|forest/.test(r.class ?? '') && /Polygon/.test(r.t))), 58, mixed, 4.6, 1);
  scatter(polysOf(land.filter((r) => /scrub|shrub/.test(r.class ?? '') && /Polygon/.test(r.t))), 90, () => TREE.apple, 3.5, 0.8);
  scatter(polysOf(landUse.filter((r) => /park|garden|orchard/.test(r.class ?? '') && !/dog|parking/.test(r.class ?? ''))), 240, mixed, 6, 1);
  scatter(squareLawn(), 120, mixed, 6, 1);
  // Вдоль улиц без нанесённых деревьев: между арыком и дорогой, как в городе.
  for (const s of mains) {
    if (s.cls === 'living_street') continue;
    const len = lineLength(s.line), fast = FAST.test(s.name ?? ''), kind = lineKind(s.name ?? '', String(s.id));
    for (const side of [1, -1]) for (let d = 5; d < len - 4; d += fast ? 19 : 9) {
      const p = along(s.line, d), o = side * (s.width / 2 + 2.6), x = p.x + p.tz * o, z = p.z - p.tx * o;
      if (!roadRegion.inside(x, z) && !pavingRegion.inside(x, z)) tree(x, z, fast ? lowly() : rnd() < 0.85 ? kind : mixed(), 5.5, fast ? 0.8 : 1);
    }
  }
  // Дворы: редкие деревья на свободной земле.
  scatter(shapes(ground).filter((s) => area([s.outer]) < 60000).map((s) => s.outer), 420, mixed, 7, 0.9);

  for (const s of mains) {
    const len = lineLength(s.line);
    let side = 1;
    for (let d = 12; d < len; d += s.rank < 3 ? 29 : 38) {
      const p = along(s.line, d);
      side = -side;
      let o = side * (s.width / 2 + 0.62), x = p.x + p.tz * o, z = p.z - p.tx * o;
      // Напротив кармана с машинами фонарь стоит за ним.
      if (roadRegion.inside(x, z)) { o = side * (s.width / 2 + 2.75); x = p.x + p.tz * o; z = p.z - p.tx * o; }
      if (!inside(x, z) || roadRegion.inside(x, z) || homeRegion.inside(x, z) || wetRegion.inside(x, z)) continue;
      const yaw = Math.atan2(-p.tz * side, p.tx * side);
      if (roofed.inside(x, z)) continue;
      add(INST.lamp, x, z, yaw);
      lamps.push(x, z, yaw);
    }
  }
  // Вдоль выемки фонари стоят на земле за парапетом.
  for (const s of raised) for (let len = lineLength(s.line), d = 12, side = 1; d < len; d += 29) {
    side = -side;
    const p = along(s.line, d), o = side * (s.width / 2 + 1.5), x = p.x + p.tz * o, z = p.z - p.tx * o;
    if (!inside(x, z) || roadRegion.inside(x, z) || homeRegion.inside(x, z) || wetRegion.inside(x, z)) continue;
    const yaw = Math.atan2(-p.tz * side, p.tx * side);
    add(INST.lamp, x, z, yaw); lamps.push(x, z, yaw);
  }
  // Набережная Большой Алматинки: дорожки вдоль русла становятся прогулочными, между ними и водой ряд деревьев.
  const bank = water.filter((r) => r.t === 'LineString' && /Большая Алматинка/.test(r.name ?? '')).map(lineOf);
  const toBank = (x: number, z: number): number => { let b = Infinity; for (const l of bank) for (let i = 1; i < l.length; i++) { const [ax, az] = l[i - 1]!, dx = l[i]![0] - ax, dz = l[i]![1] - az, t = Math.max(0, Math.min(1, ((x - ax) * dx + (z - az) * dz) / (dx * dx + dz * dz || 1))); b = Math.min(b, Math.hypot(ax + dx * t - x, az + dz * t - z)); } return b; };
  const beside = (w: Path2): boolean => { if (!bank.length || /sidewalk|crosswalk/.test(w.sub ?? '') || w.cls === 'steps') return false; const len = lineLength(w.line); return len > 25 && [0.1, 0.35, 0.65, 0.9].every((t) => { const p = along(w.line, len * t), d = toBank(p.x, p.z); return d > 4 && d < 26; }); };
  const embankment = new Set(paths.filter(beside));
  for (const w of embankment) for (let len = lineLength(w.line), d = 4, i = 0; d < len - 3; d += 9, i++) {
    const p = along(w.line, d), side = i % 2 ? 1 : -1, o = side * (w.width / 2 + 1.9), x = p.x + p.tz * o, z = p.z - p.tx * o;
    if (!roadRegion.inside(x, z) && !pavingRegion.inside(x, z)) tree(x, z, i % 5 === 0 ? TREE.birch : i % 3 ? TREE.elm : TREE.poplar, 6, 0.85);
  }
  // Прогулочная дорожка у воды: фонари, скамейки и урны вдоль неё.
  for (const w of paths) if (w.stroll || embankment.has(w)) for (let len = lineLength(w.line), d = 9, i = 0; d < len - 3; d += 15, i++) {
    const p = along(w.line, d), side = i % 2 ? 1 : -1, o = side * (w.width / 2 + 0.55), x = p.x + p.tz * o, z = p.z - p.tx * o, yaw = Math.atan2(-p.tz * side, p.tx * side);
    if (!inside(x, z) || roadRegion.inside(x, z) || homeRegion.inside(x, z) || wetRegion.inside(x, z) || pavingRegion.inside(x, z) || lakeRegion.inside(x, z)) continue;
    if (i % 2) { add(INST.lamp, x, z, yaw); lamps.push(x, z, yaw); } else { add(INST.bench, x, z, yaw); if (i % 4 === 0) add(INST.bin, x + p.tx * 1.5, z + p.tz * 1.5, yaw); }
    count('предметы у воды');
  }
  const driveRegion = new Region(grow(union(drive, cut), 0.45));
  for (const c of parked.cars) if (inside(c.x, c.z) && !clear.inside(c.x, c.z)) { add(INST.car, c.x, c.z, c.yaw); count('припарковано'); }
  const POINTS: Record<string, [number, number]> = { bench: [INST.bench, 0.5], waste_basket: [INST.bin, 0.4], bus_stop: [INST.busstop, 1.2], bollard: [INST.bollard, 0] };
  for (const r of infra) {
    const def = POINTS[r.class ?? ''];
    if (!def || r.t !== 'Point') continue;
    const o = pointOf(r);
    // Столбик посреди проезда закрыл бы двор: такие не ставим.
    const p = def[0] === INST.bollard ? (inside(o[0], o[1]) && !driveRegion.inside(o[0], o[1]) ? o : null) : settle(o[0], o[1], def[1], 0.35, def[0] === INST.busstop ? 1.6 : 0.5);
    if (!p) continue;
    const f = toStreet(p[0], p[1], 25);
    add(def[0], p[0], p[1], f ? f.yaw : rnd() * 6.28);
  }
  const k5 = (v: number) => Math.floor(v / 5), lampGrid = lamps.length ? lamps : [], used: Pt[] = [];
  /** Есть ли тут место: ни дерева, ни фонаря, ни арыка, ни другого предмета ближе r. */
  const roomy = (x: number, z: number, r: number): boolean => {
    if (!inside(x, z) || roadRegion.inside(x, z) || roadRegion.nearest(x, z, 0.5) || driveRegion.inside(x, z) || homeRegion.inside(x, z) || homeRegion.nearest(x, z, r * 0.7) || wetRegion.inside(x, z) || wetRegion.nearest(x, z, 0.4) || lakeRegion.inside(x, z) || clear.inside(x, z) || roofed.inside(x, z)) return false;
    for (let a = -1; a <= 1; a++) for (let b = -1; b <= 1; b++) for (const q of treeGrid.get((k5(x) + a + 4096) * 8192 + k5(z) + b + 4096) ?? []) if (Math.hypot(q[0] - x, q[1] - z) < r + 0.4) return false;
    for (let i = 0; i < lampGrid.length; i += 3) if (Math.hypot(lampGrid[i]! - x, lampGrid[i + 1]! - z) < r + 0.2) return false;
    return used.every((q) => Math.hypot(q[0] - x, q[1] - z) > r + 1);
  };
  /** Ряд машин проката поперёк тротуара: n штук через шаг gap вдоль улицы. */
  const row = (x: number, z: number, yaw: number, kind: number, n: number, gap: number): void => {
    const tx = Math.cos(yaw), tz = -Math.sin(yaw);
    for (let i = 0; i < n; i++) { const o = (i - (n - 1) / 2) * gap; add(kind, x + tx * o, z + tz * o, yaw + 0.55); }
    used.push([x, z]);
  };
  // Прокат и велопарковки из карты.
  for (const r of infra) {
    if (r.t !== 'Point' || !/^bicycle_(rental|parking)$/.test(r.class ?? '')) continue;
    const o = pointOf(r), p = settle(o[0], o[1], 1.4, 0.5, 1.2), f = p && toStreet(p[0], p[1], 40);
    if (!p || driveRegion.inside(p[0], p[1])) continue;
    const yaw = f ? f.yaw : 0; if (r.class === 'bicycle_rental') { row(p[0], p[1], yaw, INST.bikes, 5, 0.72); count('прокат'); } else if (roomy(p[0], p[1], 0.9)) { add(INST.rack, p[0], p[1], yaw); used.push(p); count('велопарковки'); }
  }
  // Три проспекта: самокаты у перекрёстков, клумбы, стенды и лишние скамьи.
  for (const s of mains) {
    if (!/Аль-Фараби|Абая|Достык/.test(s.name ?? '') || s.rank > 2) continue;
    const len = lineLength(s.line), step = 11;
    for (let d = 9, i = Math.floor(rnd() * 24); d < len - 8; d += step, i++) for (const side of [1, -1]) {
      const turn = (i + (side > 0 ? 0 : 11)) % 24, kind = turn === 3 ? INST.scooters : turn === 9 || turn === 21 ? INST.poster : turn % 4 === 1 ? INST.planter : turn === 6 || turn === 14 ? INST.bench : -1;
      if (kind < 0) continue;
      const p = along(s.line, d), yaw = Math.atan2(-p.tz * side, p.tx * side), r = kind === INST.scooters ? 1.5 : kind === INST.poster ? 0.9 : 1.1;
      for (const off of [1.5, 2.3, 3.4, 4.6, 6]) {
        const o = side * (s.width / 2 + off), x = p.x + p.tz * o, z = p.z - p.tx * o;
        if (!pavingRegion.inside(x, z) && off < 5 && rnd() < 0.3) continue;
        if (!roomy(x, z, r)) continue;
        if (kind === INST.scooters) row(x, z, yaw, kind, 4, 0.5); else { add(kind, x, z, kind === INST.poster ? yaw + Math.PI / 2 : yaw); used.push([x, z]); if (kind === INST.bench) add(INST.bin, x + p.tx * 1.35, z + p.tz * 1.35, yaw); }
        count(kind === INST.scooters ? 'самокаты' : kind === INST.poster ? 'стенды' : kind === INST.planter ? 'клумбы' : 'скамьи проспектов'); break;
      }
    }
  }
  count('предметы', inst.length);

  const fences: number[][] = [];
  const fenceClear = new Region(grow(union(drive, cut), 0.6));
  for (const r of infra) {
    if (r.t !== 'LineString' || !FENCES.test(r.class ?? '')) continue;
    const l = lineOf(r), len = lineLength(l), n = Math.max(1, Math.round(len / 2.5));
    const kind = r.class === 'fence' ? FENCE.grid : r.class === 'guard_rail' ? FENCE.rail : FENCE.wall;
    // Секции по 2,5 м; над проездом и дорожкой оставляем проём.
    for (let i = 0; i < n; i++) {
      const a = along(l, (len * i) / n), b = along(l, (len * (i + 1)) / n), m = along(l, (len * (i + 0.5)) / n);
      if (!inside(m.x, m.z) || [a, b, m].some((p) => fenceClear.inside(p.x, p.z) || homeRegion.inside(p.x, p.z)) || pavingRegion.inside(m.x, m.z)) continue;
      fences.push([a.x, a.z, b.x, b.z, kind]);
    }
  }
  // Перила моста: край русла, который образован дорогой.
  const bridgeRegion = new Region(crossings);
  for (const p of river) for (let i = 0; i < p.length; i++) {
    const [a, b] = [p[i]!, p[(i + 1) % p.length]!], ax = a.X / QUANT, az = a.Y / QUANT, bx = b.X / QUANT, bz = b.Y / QUANT, len = Math.hypot(bx - ax, bz - az);
    const m: Pt = [(ax + bx) / 2, (az + bz) / 2], e = bridgeRegion.nearest(m[0], m[1], 0.12);
    if (!e || len < 0.5 || !inside(m[0], m[1])) continue;
    const n = Math.max(1, Math.round(len / 2.5));
    for (let k = 0; k < n; k++) fences.push([ax + ((bx - ax) * k) / n, az + ((bz - az) * k) / n, ax + ((bx - ax) * (k + 1)) / n, az + ((bz - az) * (k + 1)) / n, FENCE.rail]);
    count('перила');
  }
  // Перила вдоль русла Большой Алматинки: по кромке, кроме мостов и проездов.
  if (bank.length) { const channel = new Region(river); for (const p of river) for (let i = 0; i < p.length; i++) {
    const [a, b] = [p[i]!, p[(i + 1) % p.length]!], ax = a.X / QUANT, az = a.Y / QUANT, dx = b.X / QUANT - ax, dz = b.Y / QUANT - az, len = Math.hypot(dx, dz), n = Math.max(1, Math.round(len / 2.5));
    if (len < 0.6 || bridgeRegion.nearest(ax + dx / 2, az + dz / 2, 0.12)) continue;
    const s = channel.inside(ax + dx / 2 + (dz / len) * 0.3, az + dz / 2 - (dx / len) * 0.3) ? -1 : 1, ox = (dz / len) * 0.4 * s, oz = (-dx / len) * 0.4 * s;
    for (let k = 0; k < n; k++) {
      const q = (t: number): Pt => [ax + (dx * t) / n + ox, az + (dz * t) / n + oz], u = q(k), v = q(k + 1), m = q(k + 0.5);
      if (!inside(m[0], m[1]) || toBank(m[0], m[1]) > 14 || [u, v, m].some((e) => channel.inside(e[0], e[1]) || roadRegion.inside(e[0], e[1]) || homeRegion.inside(e[0], e[1]) || pavingRegion.inside(e[0], e[1]))) continue;
      fences.push([...u, ...v, FENCE.rail]); count('перила у русла');
    }
  } }
  // Отбойник на Аль-Фараби: со стороны встречной половины.
  for (const s of mains) {
    if (!FAST.test(s.name ?? '') || !s.oneway || s.rank > 1) continue;
    const len = lineLength(s.line), n = Math.floor(len / 2.5);
    for (let i = 0; i < n; i++) {
      const q = (d: number, o: number): Pt => { const p = along(s.line, d); return [p.x + p.tz * o, p.z - p.tx * o]; }, o = s.width / 2 + 1, a = q(i * 2.5, o), b = q((i + 1) * 2.5, o), m = q((i + 0.5) * 2.5, o), far = toStreet(...q((i + 0.5) * 2.5, o + 5), 26);
      if (!far || far.street === s || !inside(m[0], m[1]) || !mains.some((t) => t !== s && t.oneway && FAST.test(t.name ?? '') && touches(t.box, { x0: m[0], z0: m[1], x1: m[0], z1: m[1] }, 32))) continue;
      if ([a, b, m].some((e) => fenceClear.inside(e[0], e[1]) || homeRegion.inside(e[0], e[1]) || wetRegion.inside(e[0], e[1]) || pavingRegion.inside(e[0], e[1]))) continue;
      fences.push([...a, ...b, FENCE.rail]); count('отбойник');
    }
  }
  // Граница района: строительный забор по всему периметру. На улицах вместо него бетонные блоки.
  const rim = { x0: CORE.x0 + 7, z0: CORE.z0 + 7, x1: CORE.x1 - 7, z1: CORE.z1 - 7 };
  const run = (x0: number, z0: number, x1: number, z1: number) => {
    const len = Math.hypot(x1 - x0, z1 - z0), n = Math.round(len / 2.5);
    for (let i = 0; i < n; i++) {
      const p = (t: number): Pt => [x0 + ((x1 - x0) * t) / n, z0 + ((z1 - z0) * t) / n], a = p(i), b = p(i + 1), m = p(i + 0.5);
      if (!within(R, m[0], m[1]) || [a, b, m].every((q) => homeRegion.inside(q[0], q[1])) || roadRegion.inside(m[0], m[1])) continue;
      fences.push([...a, ...b, FENCE.hoarding]);
    }
  };
  run(rim.x0, rim.z0, rim.x1, rim.z0); run(rim.x0, rim.z1, rim.x1, rim.z1); run(rim.x0, rim.z0, rim.x0, rim.z1); run(rim.x1, rim.z0, rim.x1, rim.z1);
  count('секции забора', fences.length);

  // ───────── Разметка ─────────
  const marks: Pt[][] = [];
  const strip = (x: number, z: number, tx: number, tz: number, l: number, w: number) => {
    const [hx, hz, wx, wz] = [(tx * l) / 2, (tz * l) / 2, (tz * w) / 2, (-tx * w) / 2];
    marks.push([[x - hx + wx, z - hz + wz], [x + hx + wx, z + hz + wz], [x + hx - wx, z + hz - wz], [x - hx - wx, z - hz - wz]]);
  };
  const zebraLines = paths.filter((w) => w.sub === 'crosswalk');
  const zebraRegion = new Region(byWidth(zebraLines.map((w) => ({ line: w.line, width: 5.4 }))));
  for (const w of zebraLines) {
    const len = lineLength(w.line);
    let any = false;
    for (let d = 0.5; d < len; d += 1) {
      const p = along(w.line, d);
      if (!inside(p.x, p.z) || !mainRegion.inside(p.x, p.z) || mainRegion.nearest(p.x, p.z, 0.4)) continue;
      any = true;
      strip(p.x, p.z, p.tz, -p.tx, 3.4, 0.5);
    }
    if (any) count('зебры');
  }
  /** Перекрёсток: точка лежит на полотне другой улицы. */
  const crossing = (s: Street, x: number, z: number): boolean => {
    for (const o of streetNear.query({ x0: x, z0: z, x1: x, z1: z }, 9)) {
      if (o === s || (o.name || o.id) === (s.name || s.id)) continue;
      const reach = o.width / 2 + 1.2;
      for (let i = 1; i < o.line.length; i++) {
        const [ax, az] = o.line[i - 1]!, ex = o.line[i]![0] - ax, ez = o.line[i]![1] - az, t = Math.min(1, Math.max(0, ((x - ax) * ex + (z - az) * ez) / (ex * ex + ez * ez || 1)));
        if (Math.hypot(ax + ex * t - x, az + ez * t - z) < reach) return true;
      }
    }
    return false;
  };
  for (const s of mains) {
    if (s.width < 7 || s.cls === 'living_street') continue;
    const len = lineLength(s.line), lanes = laneCount(s.width, s.oneway);
    for (let k = 1; k < lanes; k++) {
      const off = (k / lanes - 0.5) * s.width;
      const double = !s.oneway && k === lanes / 2 && lanes > 2;
      const [dash, gap] = double ? [3, 0] : [2.4, 3.6];
      for (let d = 0.4; d + dash <= len; d += dash + gap) {
        const p = along(s.line, d + dash / 2), x = p.x + p.tz * off, z = p.z - p.tx * off;
        if (!inside(x, z) || crossing(s, x, z) || zebraRegion.inside(x, z) || zebraRegion.nearest(x, z, dash / 2)) continue;
        if (double) { strip(x + p.tz * 0.14, z - p.tx * 0.14, p.tx, p.tz, dash + 0.05, 0.11); strip(x - p.tz * 0.14, z + p.tx * 0.14, p.tx, p.tz, dash + 0.05, 0.11); } else strip(x, z, p.tx, p.tz, dash, 0.12);
      }
    }
  }
  for (const l of parked.lines) if (inside(l.x, l.z)) strip(l.x, l.z, l.tx, l.tz, l.l, 0.09);
  count('полосы разметки', marks.length);

  // ───────── Тайлы ─────────
  if (!flags.net) writeTiles(tiles, layers, marks, inst, fences, count, cut);
  if (cut.length) { count('улица наползла на выемку, м²', area(intersect(intersect(mainRoad, own), cut))); for (const s of mains) { const a = area(intersect(byWidth([s]), intersect(cut, own))); if (a > 4) report[`  ${s.name || 'съезд'} ${s.id}${s.tag ?? ''}`] = a; } }
  const mine = houses.filter((h) => within(R, h.cx, h.cz));
  count('дома', mine.length);
  const clip = (p: Paths) => flatten(intersect(p, own));
  return {
    houses: mine, road: clip(roadKerb), main: clip(mainRoad), homes: clip(homesPoly), wet: clip(lake.length ? union(wet, intersect(lake, work)) : wet), river: clip(river), paving: clip(paving), grass: clip(grass),
    trees: Float64Array.from(trees), lamps: Float64Array.from(lamps), report, svg: flags.svg ? drawPlan(layers.map((l) => intersect(l, own)), marks, mine, trees, inst, fences) : '',
  };
}

// ───────── Нарезка на тайлы ─────────
class Verts {
  readonly xz: number[] = [];
  readonly idx: number[] = [];
  private readonly map = new Map<number, number>();
  id(x: number, z: number): number {
    const key = x * 70000 + z;
    let i = this.map.get(key);
    if (i === undefined) { this.map.set(key, (i = this.xz.length / 2)); this.xz.push(x, z); }
    return i;
  }
  tri(a: Pt, b: Pt, c: Pt): void {
    const s = (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
    if (Math.abs(s) < 4) return;
    // Нормаль вверх при X вправо и Z вниз: обход против направления площади.
    this.idx.push(this.id(...a), ...(s > 0 ? [this.id(...c), this.id(...b)] : [this.id(...b), this.id(...c)]));
  }
}
/** Режет слой до ячейки рельефа и её треугольников. Целиком покрытые ячейки не режутся. */
function drape(polys: Paths, ox: number, oz: number, x0: number, z0: number, w: number, h: number, out: Verts): void {
  if (!polys.length) return;
  const full = polys.length === 1 && Math.abs(area(polys) * QUANT * QUANT - w * h * CQ * CQ) < 8;
  if (full) {
    for (let k = 0; k < h; k++) for (let i = 0; i < w; i++) {
      const [a, b] = [x0 + i * CQ - ox, z0 + k * CQ - oz];
      out.tri([a, b], [a + CQ, b], [a, b + CQ]);
      out.tri([a + CQ, b], [a + CQ, b + CQ], [a, b + CQ]);
    }
    return;
  }
  if (w > 1 || h > 1) {
    const [w1, h1] = w >= h ? [w >> 1, h] : [w, h >> 1];
    drape(intersect(polys, rect(x0, z0, x0 + w1 * CQ, z0 + h1 * CQ)), ox, oz, x0, z0, w1, h1, out);
    if (w >= h) drape(intersect(polys, rect(x0 + w1 * CQ, z0, x0 + w * CQ, z0 + h * CQ)), ox, oz, x0 + w1 * CQ, z0, w - w1, h, out);
    else drape(intersect(polys, rect(x0, z0 + h1 * CQ, x0 + w * CQ, z0 + h * CQ)), ox, oz, x0, z0 + h1 * CQ, w, h - h1, out);
    return;
  }
  const [a, b, c, d] = [{ X: x0, Y: z0 }, { X: x0 + CQ, Y: z0 }, { X: x0 + CQ, Y: z0 + CQ }, { X: x0, Y: z0 + CQ }];
  for (const t of [[a, b, d], [b, c, d]]) {
    for (const s of shapes(intersect(polys, [t as Paths[number]]))) {
      const flat: number[] = [], holes: number[] = [];
      for (const ring of [s.outer, ...s.holes]) { if (flat.length) holes.push(flat.length / 2); for (const p of ring) flat.push(p.X - ox, p.Y - oz); }
      const tri = earcut(flat, holes);
      const at = (i: number): Pt => [flat[tri[i]! * 2]!, flat[tri[i]! * 2 + 1]!];
      for (let i = 0; i < tri.length; i += 3) out.tri(at(i), at(i + 1), at(i + 2));
    }
  }
}
/** Режет отрезок линиями сетки и диагоналями: стенка точно повторяет излом земли. */
function cutSegment(x0: number, z0: number, x1: number, z1: number): Pt[] {
  const ts = [0, 1];
  const cross = (a: number, b: number) => { if (a === b) return; const lo = Math.ceil(Math.min(a, b) / CQ), hi = Math.floor(Math.max(a, b) / CQ); for (let k = lo; k <= hi; k++) { const t = (k * CQ - a) / (b - a); if (t > 1e-6 && t < 1 - 1e-6) ts.push(t); } };
  cross(x0, x1); cross(z0, z1); cross(x0 + z0, x1 + z1);
  return ts.sort((a, b) => a - b).map((t) => [Math.round(x0 + (x1 - x0) * t), Math.round(z0 + (z1 - z0) * t)]);
}

function writeTiles(tiles: Rect, layers: Paths[], marks: Pt[][], inst: number[][], fences: number[][], count: (k: string, v?: number) => void, cut: Paths): void {
  // Стенки: бордюр, берег арыка, берег речки. Подряд идущие куски делят точку, поэтому пишутся цепочкой.
  const rim = cut.length ? new Region(cut) : null;
  const walls = new Map<string, number[][]>();
  const KINDS: [Paths, number][] = [[layers[SURF.road]!, 0], [layers[SURF.ditch]!, 1], [layers[SURF.river]!, 2]];
  for (const [polys, kind] of KINDS) for (const p of polys) for (let i = 0; i < p.length; i++) {
    const a = p[i]!, b = p[(i + 1) % p.length]!;
    // На въезде в выемку асфальт переходит в полотно без бордюра.
    if (rim && rim.nearest((a.X + b.X) / 2 / QUANT, (a.Y + b.Y) / 2 / QUANT, 0.06)) continue;
    const c = cutSegment(a.X, a.Y, b.X, b.Y);
    for (let k = 1; k < c.length; k++) {
      const [p0, p1] = [c[k - 1]!, c[k]!];
      if (p0[0] === p1[0] && p0[1] === p1[1]) continue;
      const tx = Math.floor((p0[0] + p1[0]) / 2 / TQ), tz = Math.floor((p0[1] + p1[1]) / 2 / TQ);
      if (tx < tiles.x0 || tx > tiles.x1 || tz < tiles.z0 || tz > tiles.z1) continue;
      const key = `${tx},${tz}`, set = walls.get(key) ?? walls.set(key, [[], [], []]).get(key)!;
      const u = (v: number, o: number) => Math.min(TQ, Math.max(0, v - o * TQ));
      set[kind]!.push(u(p0[0], tx), u(p0[1], tz), u(p1[0], tx), u(p1[1], tz));
    }
  }
  const markPolys = marks.map((m) => ({ path: toPath(m), x: m.reduce((s, p) => s + p[0], 0) / 4, z: m.reduce((s, p) => s + p[1], 0) / 4 }));
  const packs = new Map<string, Record<string, AnyArray>>();
  for (let tz = tiles.z0; tz <= tiles.z1; tz++) for (let tx = tiles.x0; tx <= tiles.x1; tx++) {
    const [ox, oz] = [tx * TQ, tz * TQ];
    const box = rect(ox, oz, ox + TQ, oz + TQ);
    const xz: number[] = [], idx: number[] = [], verts: number[] = [], tris: number[] = [];
    for (let s = 0; s < SURF_COUNT; s++) {
      const v = new Verts();
      drape(intersect(layers[s]!, box), ox, oz, ox, oz, TILE_CELLS, TILE_CELLS, v);
      const base = xz.length / 2;
      verts.push(v.xz.length / 2);
      tris.push(v.idx.length);
      for (const c of v.xz) xz.push(c);
      for (const i of v.idx) idx.push(base + i);
    }
    const mv = new Verts();
    for (const m of markPolys) {
      if (Math.floor(m.x / TILE) !== tx || Math.floor(m.z / TILE) !== tz) continue;
      const xs = m.path.map((p) => p.X), zs = m.path.map((p) => p.Y);
      const [i0, i1, k0, k1] = [Math.floor(Math.min(...xs) / CQ), Math.floor(Math.max(...xs) / CQ), Math.floor(Math.min(...zs) / CQ), Math.floor(Math.max(...zs) / CQ)];
      for (let k = k0; k <= k1; k++) for (let i = i0; i <= i1; i++) drape(intersect([m.path], intersect(rect(i * CQ, k * CQ, (i + 1) * CQ, (k + 1) * CQ), box)), ox, oz, i * CQ, k * CQ, 1, 1, mv);
    }
    const mine = (x: number, z: number) => Math.floor(x / TILE) === tx && Math.floor(z / TILE) === tz;
    const things = inst.filter((i) => mine(i[1]!, i[2]!)).sort((a, b) => a[0]! - b[0]! || a[1]! - b[1]!);
    const fence = fences.filter((f) => mine((f[0]! + f[2]!) / 2, (f[1]! + f[3]!) / 2)).sort((a, b) => a[4]! - b[4]!);
    const w = walls.get(`${tx},${tz}`) ?? [[], [], []];
    count('треугольники земли', idx.length / 3);
    const [px, pz] = [Math.floor((tx - DETAIL.x0) / PACK), Math.floor((tz - DETAIL.z0) / PACK)];
    const slot = (tz - DETAIL.z0 - pz * PACK) * PACK + tx - DETAIL.x0 - px * PACK;
    const pack = packs.get(`${px}_${pz}`) ?? packs.set(`${px}_${pz}`, {}).get(`${px}_${pz}`)!;
    const q = (v: number) => Math.round(v * QUANT), fq = (v: number, o: number) => Math.min(65535, Math.max(0, Math.round((v - o * TILE + FENCE_PAD) * 128)));
    pack[`${slot}count`] = Uint32Array.from([...verts, ...tris, ...w.map((l) => l.length / 4)]);
    pack[`${slot}gxz`] = encode16(Uint16Array.from(xz), 2);
    pack[`${slot}gidx`] = encodeIndex(idx);
    // Начало куска — сдвиг от конца прошлого, конец — сдвиг от начала: в цепочке первый сдвиг ноль.
    const flat = w.flat(), chain = new Int16Array(flat.length);
    for (let i = 0; i < flat.length; i += 4) { chain[i] = flat[i]! - (i ? flat[i - 2]! : 0); chain[i + 1] = flat[i + 1]! - (i ? flat[i - 1]! : 0); chain[i + 2] = flat[i + 2]! - flat[i]!; chain[i + 3] = flat[i + 3]! - flat[i + 1]!; }
    pack[`${slot}walls`] = planes(chain, 4);
    pack[`${slot}mxz`] = encode16(Uint16Array.from(mv.xz), 2);
    pack[`${slot}midx`] = encodeIndex(mv.idx);
    pack[`${slot}mcount`] = Uint32Array.from([mv.idx.length]);
    pack[`${slot}ixz`] = encode16(Uint16Array.from(things.flatMap((i) => [q(i[1]! - tx * TILE), q(i[2]! - tz * TILE)])), 2);
    pack[`${slot}ikind`] = Uint8Array.from(things.flatMap((i) => [i[0]!, Math.round((i[3]! / (Math.PI * 2)) * 256) & 255]));
    pack[`${slot}fxz`] = encode16(Uint16Array.from(fence.flatMap((f) => [fq(f[0]!, tx), fq(f[1]!, tz), fq(f[2]!, tx), fq(f[3]!, tz)])), 4);
    pack[`${slot}fkind`] = Uint8Array.from(fence.map((f) => f[4]!));
  }
  for (const [name, sections] of packs) {
    const z = gzipSync(packSections(sections), { level: 9 });
    writeFileSync(`public/data/p_${name}.bin`, z);
    count('МБ тайлов', z.length / 1e6);
  }
}
/** Готовые разности: зигзаг и раскладка по байтам. */
function planes(d: Int16Array, stride: number): Uint8Array<ArrayBuffer> {
  const rows = d.length / stride, out = new Uint8Array(d.length * 2);
  for (let c = 0, o = 0; c < stride; c++, o += rows * 2) for (let i = 0; i < rows; i++) { const v = d[i * stride + c]!, z = ((v << 1) ^ (v >> 31)) & 0xffff; out[o + i] = z & 255; out[o + rows + i] = z >> 8; }
  return out;
}

const COLORS = ['#4a4c52', '#c9bfae', '#e8e4da', '#a99c80', '#7f9a55', '#1c6f8c', '#0c4f8c'];
function drawPlan(layers: Paths[], marks: Pt[][], houses: House[], trees: number[], inst: number[][], fences: number[][]): string {
  const d = (ps: Paths) => ps.map((p) => `M${p.map((q) => `${(q.X / QUANT).toFixed(1)} ${(q.Y / QUANT).toFixed(1)}`).join('L')}Z`).join('');
  let dots = '';
  for (let i = 0; i < trees.length; i += 6) dots += `<circle cx="${trees[i + 3]!.toFixed(1)}" cy="${trees[i + 4]!.toFixed(1)}" r="1.6" fill="#2f5a2288"/>`;
  return `${layers.map((l, i) => `<path fill="${COLORS[i]}" d="${d(l)}"/>`).join('')}<path fill="#fff" d="${marks.map((m) => `M${m.map((p) => p.map((v) => v.toFixed(1)).join(' ')).join('L')}Z`).join('')}"/>${houses.map((h) => `<path fill="${h.facade === FACADE.canopy ? '#d8a' : '#8d4b3a'}" fill-opacity=".85" d="${d(h.polys)}"/>`).join('')}${dots}${inst.map((i) => `<circle cx="${i[1]!.toFixed(1)}" cy="${i[2]!.toFixed(1)}" r=".5" fill="#f0c"/>`).join('')}<path stroke="#f22" stroke-width=".4" d="${fences.map((f) => `M${f[0]!.toFixed(1)} ${f[1]!.toFixed(1)}L${f[2]!.toFixed(1)} ${f[3]!.toFixed(1)}`).join('')}"/>`;
}

if (parentPort) {
  const flags = workerData as { net: boolean; svg: boolean };
  parentPort.on('message', (m: Rect | null) => {
    if (!m) { parentPort!.close(); return; }
    parentPort!.postMessage(build(m, flags));
  });
  parentPort.postMessage('ready');
}
