import { streetPlates } from './plates';
import { CONFIG } from '../config';
import { INST, decode16, KERB, PACK, TILE, type AnyArray, type CityIndex, type GraphEdge, type Rect, type Sections } from './format';
import { Houses, type BlockMesh } from './houses';
import { laneCount, type Net, type NetSignal } from './net';
import type { Land, Region } from './region';
import { Decks, type DeckPart } from './decks';
import { footPart } from './footbridges';
import { buildRivers, Lakes, type RiverPart } from './rivers';
import { buildLandmarks, type LandmarkSet } from './landmarks';
import type { Gorge, OnRoad } from './gorge';
import { THING_STRIDE, gridHeight, readGrid, type HeightGrid, type TileMesh } from './tile';
import type { Pose, StaticBox, WorldModel } from './types';

/** Откуда берутся куски карты: в игре Web Worker, в тестах чтение с диска. */
export interface TileSource {
  tile(tx: number, tz: number): Promise<TileMesh>;
  /** Дома квартала 1×1 км. */
  block(id: number): Promise<BlockMesh>;
}

/** Деревья, разложенные по тайлам подробной части. */
export interface Trees {
  /** Первое дерево тайла; в конце общее число. */
  from: Uint32Array;
  /** x, z относительно угла тайла, 1/256 м. */
  xz: Uint16Array;
  /** Все породы подряд, затем все размеры (1/128). */
  kind: AnyArray;
}
/** Фонари всего города: x, z, 1/4 м и направление, 1/256 оборота. */
export interface Lamps { xz: Int16Array; yaw: AnyArray; count: number }
export interface CityFiles { index: CityIndex; sections: Sections; grid: HeightGrid; houses: Houses; trees: Trees; lamps: Lamps; far: AnyArray | null; /** Земля вокруг: от аэропорта до предгорий. */ land: Land | null }

const metres = (r: Rect): Rect => ({ x0: r.x0 * TILE, z0: r.z0 * TILE, x1: (r.x1 + 1) * TILE, z1: (r.z1 + 1) * TILE });

export function cityFiles(index: CityIndex, s: Sections, far: AnyArray | null = null, land: Land | null = null): CityFiles {
  const o = metres(index.outer);
  const from = new Uint32Array(s.tnum!.length + 1);
  for (let i = 0; i < s.tnum!.length; i++) from[i + 1] = from[i]! + s.tnum![i]!;
  const count = s.lyaw!.length;
  return {
    index, sections: s, far, land,
    grid: readGrid(s.grid!, o.x0, o.z0, (o.x1 - o.x0) / 10, (o.z1 - o.z0) / 10),
    houses: new Houses(s, index.outer),
    trees: { from, xz: decode16(s.txz!, 2, new Uint16Array(from[from.length - 1]! * 2)), kind: s.tkind! },
    lamps: { xz: decode16(s.lxz!, 2, new Int16Array(count * 2)), yaw: s.lyaw!, count },
  };
}

/** Кварталы домов: 4×4 тайла. */
export const BLOCK_TILES = 4;
export function blockOf(houses: Houses, id: number): { x: number; z: number; tiles: number[] } {
  const { outer, wx, wz } = houses, cols = Math.ceil(wx / BLOCK_TILES), bx = id % cols, bz = Math.floor(id / cols), tiles: number[] = [];
  for (let k = bz * BLOCK_TILES; k < Math.min(wz, (bz + 1) * BLOCK_TILES); k++) for (let i = bx * BLOCK_TILES; i < Math.min(wx, (bx + 1) * BLOCK_TILES); i++) tiles.push(k * wx + i);
  return { x: (outer.x0 + bx * BLOCK_TILES) * TILE, z: (outer.z0 + bz * BLOCK_TILES) * TILE, tiles };
}
export const blockCount = (houses: Houses): number => Math.ceil(houses.wx / BLOCK_TILES) * Math.ceil(houses.wz / BLOCK_TILES);

/** В каком файле лежит тайл и под каким номером. */
export function packOf(detail: Rect, tx: number, tz: number): { name: string; slot: number } {
  const px = Math.floor((tx - detail.x0) / PACK), pz = Math.floor((tz - detail.z0) / PACK);
  return { name: `p_${px}_${pz}.bin`, slot: (tz - detail.z0 - pz * PACK) * PACK + tx - detail.x0 - px * PACK };
}

export interface LoadedTile { key: number; mesh: TileMesh; distance: number }
/** Размер клетки, в которой ищем ближайшую улицу, м. */
export const STREET_CELL = 60;

/** Модель города: высоты, граф дорог и загруженные тайлы. Рендер и физика читают её, но не меняют. */
/** Дорога на Медеу продолжает граф улиц: по нему ищутся маршруты и называются улицы. */
function joinGorge(graph: CityIndex['graph'], g: Gorge): void {
  const { nodes, edges } = graph, w = g.ways, p = g.points, line = (k: number): number[] => { const o: number[] = []; for (let i = 0; i < w[k]!.n; i++) o.push(p[(w[k]!.from + i) * 3]!, p[(w[k]!.from + i) * 3 + 2]!); return o; };
  if (edges[edges.length - 1]!.name === w[w.length - 1]!.name) return;
  let gate = 0, best = Infinity;
  for (let i = 0; i < nodes.length; i += 2) { const d = Math.hypot(nodes[i]! - p[0]!, nodes[i + 1]! - p[2]!); if (d < best) { best = d; gate = i / 2; } }
  const up = line(0), foot = nodes.length / 2, dam = foot + 1, peak = foot + 2, over = line(1), high = line(3);
  nodes.push(up[up.length - 2]!, up[up.length - 1]!, over[over.length - 2]!, over[over.length - 1]!, high[high.length - 2]!, high[high.length - 1]!);
  const add = (a: number, b: number, l: number[], k: number) => edges.push({ a, b, line: l, width: w[k]!.width, oneway: 0, rank: 1, name: w[k]!.name });
  add(gate, foot, [nodes[gate * 2]!, nodes[gate * 2 + 1]!, ...up], 0); add(foot, dam, over, 1); add(foot, dam, line(2), 2); add(dam, peak, high, 3);
}

export class City implements WorldModel {
  readonly kind = 'city';
  readonly files: CityFiles;
  readonly tiles = new Map<number, LoadedTile>();
  /** Готовые кварталы домов: рендер забирает их и очищает список. */
  readonly blocks: BlockMesh[] = [];
  readonly barriers: StaticBox[];
  readonly props = [];
  readonly spawn: Pose;
  /** Где начинается эта игра: у Арбата или там, где машину оставили в прошлый раз. */
  readonly start: Pose;
  readonly bounds: Rect;
  readonly signals: readonly NetSignal[];
  /** Указатели с названиями улиц: строятся при первом обращении. */
  private signs: ReturnType<typeof streetPlates> | null = null;
  get plates(): ReturnType<typeof streetPlates> { return (this.signs ??= streetPlates(this.files.index.graph, (x, z) => this.inside(x, z) && !this.onRoad(x, z, 0.5))); }
  /** Меняется при загрузке и выгрузке: подписчики сверяют число. */
  version = 0;
  failed = 0;
  /** Полосы, светофоры и тротуары. Без них город пустой: так его проверяет автопилот. */
  readonly net: Net | null;
  private readonly source: TileSource;
  private readonly pending = new Map<number, Promise<void>>();
  private readonly retryAt = new Map<number, number>();
  private readonly blockState: Uint8Array;
  private blocksBusy = 0;
  private clock = 0;
  /** Улицы по клеткам STREET_CELL. */
  readonly streets = new Map<number, number[]>();
  /** Мосты и тоннели развязок. */
  readonly decks: Decks;
  readonly deckParts: readonly DeckPart[];
  /** Русла рек кусками и озёра. */
  readonly riverParts: readonly RiverPart[];
  readonly lakes: Lakes;
  /** Телебашня, собор, канатка и другие узнаваемые места. */
  readonly landmarks: LandmarkSet | null = null;

  private constructor(files: CityFiles, source: TileSource, net: Net | null, signals: readonly NetSignal[]) {
    this.files = files;
    this.net = net;
    this.source = source;
    this.signals = signals;
    this.decks = new Decks(files.index.decks ?? [], (x, z) => gridHeight(files.grid, x, z));
    this.deckParts = [...this.decks.build((w) => laneCount(w, true)), ...(files.index.foot ?? []).map(footPart)];
    const terrain = (x: number, z: number): number => gridHeight(files.grid, x, z);
    this.riverParts = buildRivers(files.index.rivers ?? [], terrain, files.index.graph.edges); this.lakes = new Lakes(files.index.lakes ?? [], terrain);
    const { index } = files, b = metres(index.detail);
    this.bounds = { x0: b.x0 + 3, z0: b.z0 + 3, x1: b.x1 - 3, z1: b.z1 - 3 };
    const s = index.spawn;
    this.spawn = { x: s.x, y: this.heightAt(s.x, s.z), z: s.z, yaw: s.yaw };
    this.start = { ...this.spawn };
    // Дорога на Медеу за краем карты продолжается: блоков поперёк неё нет.
    const g = files.land?.gorge.points, gate = (x: number, z: number) => g !== undefined && Math.hypot(x - g[0]!, z - g[2]!) < 26;
    this.barriers = index.barriers.filter((q) => !gate(q.x, q.z)).map((q) => ({ kind: 'barrier', x: q.x, y: gridHeight(files.grid, q.x, q.z) + 0.42, z: q.z, hx: 0.24, hy: 0.42, hz: 1.02, yaw: q.yaw }));
    this.blockState = new Uint8Array(blockCount(files.houses));
    if (files.land) { const rink = files.land.gorge.pads.find((q) => !q.paved)!; this.landmarks = buildLandmarks((x, z) => this.heightAt(x, z), rink.yaw, rink.y); }
    if (files.land) joinGorge(index.graph, files.land.gorge);
    index.graph.edges.forEach((e, i) => {
      const l = e.line, seen = new Set<number>();
      for (let k = 2; k < l.length; k += 2) {
        const pad = 12, c = (v: number) => Math.floor(v / STREET_CELL);
        for (let z = c(Math.min(l[k - 1]!, l[k + 1]!) - pad); z <= c(Math.max(l[k - 1]!, l[k + 1]!) + pad); z++) for (let x = c(Math.min(l[k - 2]!, l[k]!) - pad); x <= c(Math.max(l[k - 2]!, l[k]!) + pad); x++) seen.add((x + 512) * 1024 + z + 512);
      }
      for (const key of seen) { const q = this.streets.get(key); if (q) q.push(i); else this.streets.set(key, [i]); }
    });
  }

  static async create(files: CityFiles, source: TileSource, net: Net | null = null, signals: readonly NetSignal[] = net?.data.signals ?? [], at: { x: number; z: number; yaw: number } | null = null): Promise<City> {
    const city = new City(files, source, net, signals);
    if (at) city.nearestRoadPose(at.x, at.z, at.yaw, city.start);
    await city.ensure(city.start.x, city.start.z, 160);
    return city;
  }

  /** Весь город простыми объёмами: догружается сразу после первого кадра. */
  region: Region | null = null;

  /** За краем подробной карты рельеф крупнее: теми же треугольниками он и рисуется. */
  heightAt(x: number, z: number, y?: number): number { const { land, grid } = this.files; return land && !this.inside(x, z, -3) ? land.topAt(x, z) : this.decks.height(x, z, gridHeight(grid, x, z), y); }
  /** Высота дороги, которая идёт этим курсом: на развязке их две. */
  roadAt(x: number, z: number, yaw: number): number { return this.inside(x, z, -3) ? this.decks.along(x, z, Math.sin(yaw), Math.cos(yaw), this.terrainAt(x, z)) : this.heightAt(x, z); }
  /** Рельеф без выемок и насыпей развязок. */
  terrainAt(x: number, z: number): number { return gridHeight(this.files.grid, x, z); }
  /** Можно ли сюда приехать: подробная карта или дорога на Медеу. */
  /** Стоит ли рядом стойка проката: 1 — велосипеды, 2 — самокаты, 0 — ничего. */
  rental(x: number, z: number, reach: number): 0 | 1 | 2 {
    let best = reach * reach, kind: 0 | 1 | 2 = 0;
    for (const t of this.tiles.values()) {
      const px = x - t.mesh.tx * TILE, pz = z - t.mesh.tz * TILE, a = t.mesh.things;
      if (px < -5 || pz < -5 || px > TILE + 5 || pz > TILE + 5) continue;
      for (let i = 0; i < a.length; i += THING_STRIDE) {
        if (a[i] !== INST.bikes && a[i] !== INST.scooters) continue;
        const dx = a[i + 1]! - px, dz = a[i + 3]! - pz, q = dx * dx + dz * dz;
        if (q < best) { best = q; kind = a[i] === INST.bikes ? 1 : 2; }
      }
    }
    return kind;
  }
  roams(x: number, z: number): boolean { return this.inside(x, z, -3.01) || (this.gorge?.cellAt(x, z) ?? -1) >= 0; }
  get gorge(): Gorge | null { return this.files.land?.gorge ?? null; }
  /** Верх тротуара: камера не должна уходить ниже. */
  topAt(x: number, z: number): number { return this.heightAt(x, z) + KERB; }
  inside(x: number, z: number, pad = 0): boolean { const b = this.bounds; return x > b.x0 + pad && x < b.x1 - pad && z > b.z0 + pad && z < b.z1 - pad; }

  static key(tx: number, tz: number): number { return (tx + 512) * 1024 + tz + 512; }
  static tileDistance(tx: number, tz: number, x: number, z: number): number {
    const dx = Math.max(tx * TILE - x, 0, x - (tx + 1) * TILE);
    const dz = Math.max(tz * TILE - z, 0, z - (tz + 1) * TILE);
    return Math.sqrt(dx * dx + dz * dz);
  }
  /** Номер тайла подробной части, по нему хранятся деревья. */
  detailTile(tx: number, tz: number): number {
    const d = this.files.index.detail;
    return tx < d.x0 || tz < d.z0 || tx > d.x1 || tz > d.z1 ? -1 : (tz - d.z0) * (d.x1 - d.x0 + 1) + tx - d.x0;
  }

  /** Перебирает тайлы подробной части ближе r. */
  private around(x: number, z: number, r: number, use: (tx: number, tz: number, d: number) => void): void {
    const { x0, z0, x1, z1 } = this.files.index.detail;
    for (let tz = Math.max(z0, Math.floor((z - r) / TILE)); tz <= Math.min(z1, Math.floor((z + r) / TILE)); tz++) {
      for (let tx = Math.max(x0, Math.floor((x - r) / TILE)); tx <= Math.min(x1, Math.floor((x + r) / TILE)); tx++) {
        const d = City.tileDistance(tx, tz, x, z);
        if (d <= r) use(tx, tz, d);
      }
    }
  }

  /** Загружены ли все тайлы в радиусе r: без этого ехать нельзя, под колёсами будет пусто. */
  ready(x: number, z: number, r: number): boolean {
    let ok = true;
    this.around(x, z, r, (tx, tz) => { ok &&= this.tiles.has(City.key(tx, tz)); });
    return ok;
  }

  async ensure(x: number, z: number, r: number): Promise<void> {
    const jobs: Promise<void>[] = [];
    this.around(x, z, r, (tx, tz) => { jobs.push(this.load(tx, tz)); });
    await Promise.all(jobs);
  }

  private bestD = Infinity;
  private bestX = 0;
  private bestZ = 0;
  private readonly consider = (tx: number, tz: number, d: number): void => {
    const key = City.key(tx, tz);
    if (d >= this.bestD || this.tiles.has(key) || this.pending.has(key) || (this.retryAt.get(key) ?? 0) > this.clock) return;
    this.bestD = d; this.bestX = tx; this.bestZ = tz;
  };

  /** Догружает ближние тайлы, выгружает дальние. */
  update(x: number, z: number, dt: number): void {
    this.clock += dt;
    for (const t of this.tiles.values()) {
      t.distance = City.tileDistance(t.mesh.tx, t.mesh.tz, x, z);
      if (t.distance > CONFIG.city.unload) { this.tiles.delete(t.key); this.version++; }
    }
    this.nextBlock(x, z);
    if (this.pending.size >= 3) return;
    this.bestD = Infinity;
    this.around(x, z, CONFIG.city.load, this.consider);
    if (this.bestD < Infinity) void this.load(this.bestX, this.bestZ).catch(() => { /* повторим позже: см. retryAt */ });
  }

  /** Сколько кварталов домов ещё не построено. */
  blocksLeft = -1;
  /** Дома строятся один раз и остаются: ближние кварталы первыми. */
  nextBlock(x: number, z: number): void {
    if (this.blocksLeft === 0 || this.blocksBusy >= 2) return;
    const { houses } = this.files, cols = Math.ceil(houses.wx / BLOCK_TILES), size = BLOCK_TILES * TILE;
    let best = -1, bd = Infinity;
    this.blocksLeft = 0;
    for (let i = 0; i < this.blockState.length; i++) {
      if (this.blockState[i] === 2) continue;
      this.blocksLeft++;
      if (this.blockState[i]) continue;
      const cx = houses.outer.x0 * TILE + ((i % cols) + 0.5) * size, cz = houses.outer.z0 * TILE + (Math.floor(i / cols) + 0.5) * size, d = Math.max(Math.abs(cx - x), Math.abs(cz - z));
      if (d < bd) { bd = d; best = i; }
    }
    if (best < 0) return;
    this.blockState[best] = 1;
    this.blocksBusy++;
    void this.source.block(best).then((b) => { this.blocks.push(b); this.blockState[best] = 2; }, () => { this.blockState[best] = 0; }).finally(() => { this.blocksBusy--; });
  }
  /** Ждёт, пока построятся дома ближе r. Нужна перед первым кадром. */
  async ensureBlocks(x: number, z: number, r: number): Promise<void> {
    const { houses } = this.files, cols = Math.ceil(houses.wx / BLOCK_TILES), size = BLOCK_TILES * TILE, jobs: Promise<void>[] = [];
    for (let i = 0; i < this.blockState.length; i++) {
      const bx = houses.outer.x0 * TILE + (i % cols) * size, bz = houses.outer.z0 * TILE + Math.floor(i / cols) * size;
      if (this.blockState[i] || Math.max(bx - x, x - bx - size) > r || Math.max(bz - z, z - bz - size) > r) continue;
      this.blockState[i] = 1;
      jobs.push(this.source.block(i).then((b) => { this.blocks.push(b); this.blockState[i] = 2; }));
    }
    await Promise.all(jobs);
  }

  private load(tx: number, tz: number): Promise<void> {
    const key = City.key(tx, tz);
    if (this.tiles.has(key)) return Promise.resolve();
    let job = this.pending.get(key);
    if (!job) this.pending.set(key, (job = this.fetchTile(key, tx, tz)));
    return job;
  }

  private async fetchTile(key: number, tx: number, tz: number): Promise<void> {
    try {
      const mesh = await this.source.tile(tx, tz);
      this.tiles.set(key, { key, mesh, distance: 0 });
      this.version++;
    } catch (error) {
      this.failed++;
      this.retryAt.set(key, this.clock + 2);
      throw error;
    } finally {
      this.pending.delete(key);
    }
  }

  nearestRoadPose(x: number, z: number, yaw: number, out: Pose): Pose {
    const { gorge } = this;
    if (gorge && !this.inside(x, z) && (gorge.cellAt(x, z) >= 0 || this.far(x, z) > 900)) {
      const r = this.nearestGorge(x, z), w = gorge.ways[r.way]!, back = Math.sin(yaw) * r.tx + Math.cos(yaw) * r.tz < 0 ? -1 : 1, side = -w.width / 4 * back;
      out.x = r.x + r.tz * side; out.z = r.z - r.tx * side; out.yaw = Math.atan2(r.tx * back, r.tz * back); out.y = r.y;
      return out;
    }
    const { edges } = this.files.index.graph, b = this.bounds;
    x = Math.min(b.x1 - 14, Math.max(b.x0 + 14, x)); z = Math.min(b.z1 - 14, Math.max(b.z0 + 14, z));
    const fx = Math.sin(yaw), fz = Math.cos(yaw);
    let best = Infinity;
    // Кольца клеток вокруг точки: дальше найденного искать незачем.
    const cx = Math.floor(x / STREET_CELL), cz = Math.floor(z / STREET_CELL);
    for (let ring = 0; ring < 40 && best > (ring - 1) * STREET_CELL; ring++) {
      for (let k = -ring; k <= ring; k++) for (let i = -ring; i <= ring; i += Math.abs(k) === ring ? 1 : ring * 2 || 1) {
        const list = this.streets.get((cx + i + 512) * 1024 + cz + k + 512);
        if (list) for (const id of list) {
          const e = edges[id]!, l = e.line;
          for (let q = 2; q < l.length; q += 2) {
            const ax = l[q - 2]!, az = l[q - 1]!, ex = l[q]! - ax, ez = l[q + 1]! - az;
            const len = Math.hypot(ex, ez);
            if (len < 0.5) continue;
            const t = Math.min(1, Math.max(0, ((x - ax) * ex + (z - az) * ez) / (len * len)));
            const px = ax + ex * t, pz = az + ez * t;
            if (!this.inside(px, pz, 11)) continue;
            // Настоящая улица лучше узкого проезда во дворе.
            const d = Math.hypot(px - x, pz - z) + (e.rank === 4 ? 12 : 0);
            if (d >= best) continue;
            best = d;
            const flip = !e.oneway && fx * ex + fz * ez < 0 ? -1 : 1;
            const tx = (ex / len) * flip, tz = (ez / len) * flip;
            const side = e.oneway || e.width < 6 ? 0 : -e.width / 4;
            out.x = px + tz * side; out.z = pz - tx * side;
            out.yaw = Math.atan2(tx, tz);
          }
        }
      }
    }
    out.y = this.roadAt(out.x, out.z, out.yaw);
    return out;
  }

  /** Далеко ли до подробной карты. */
  private far(x: number, z: number): number { const b = this.bounds; return Math.hypot(Math.max(b.x0 - x, 0, x - b.x1), Math.max(b.z0 - z, 0, z - b.z1)); }
  /** Точка дороги на Медеу, ближайшая к любому месту карты. */
  private nearestGorge(x: number, z: number): OnRoad {
    const g = this.gorge!, r = g.nearest(x, z);
    if (r.d < Infinity) return r;
    let best = 0, bd = Infinity;
    for (let i = 0; i < g.points.length; i += 30) { const d = (g.points[i]! - x) ** 2 + (g.points[i + 2]! - z) ** 2; if (d < bd) { bd = d; best = i; } }
    return g.nearest(g.points[best]!, g.points[best + 2]!);
  }

  /** На проезжей части ли точка, с запасом pad. */
  onRoad(x: number, z: number, pad = 0): boolean {
    for (const id of this.streets.get((Math.floor(x / STREET_CELL) + 512) * 1024 + Math.floor(z / STREET_CELL) + 512) ?? []) {
      const e = this.edges[id]!, l = e.line, r = e.width / 2 + pad;
      for (let i = 2; i < l.length; i += 2) { const ax = l[i - 2]!, az = l[i - 1]!, ex = l[i]! - ax, ez = l[i + 1]! - az, t = Math.min(1, Math.max(0, ((x - ax) * ex + (z - az) * ez) / (ex * ex + ez * ez || 1))); if ((ax + ex * t - x) ** 2 + (az + ez * t - z) ** 2 < r * r) return true; }
    }
    return false;
  }

  /** Название улицы под колёсами. Во дворе остаётся пустым. */
  streetAt(x: number, z: number): string {
    let best = Infinity, name = '';
    for (const id of this.streets.get((Math.floor(x / STREET_CELL) + 512) * 1024 + Math.floor(z / STREET_CELL) + 512) ?? []) {
      const e = this.edges[id]!;
      if (!e.name) continue;
      const l = e.line;
      for (let i = 2; i < l.length; i += 2) {
        const ax = l[i - 2]!, az = l[i - 1]!, ex = l[i]! - ax, ez = l[i + 1]! - az;
        const t = Math.min(1, Math.max(0, ((x - ax) * ex + (z - az) * ez) / (ex * ex + ez * ez || 1)));
        const d = Math.hypot(ax + ex * t - x, az + ez * t - z);
        if (d < best && d < e.width / 2 + 3) { best = d; name = e.name; }
      }
    }
    return name;
  }

  get edges(): readonly GraphEdge[] { return this.files.index.graph.edges; }
}
