import RAPIER from '@dimforge/rapier3d-compat';
import { CONFIG } from '../config';
import { City } from '../world/city';
import { INST, SURF_COUNT, TILE, TREE } from '../world/format';
import { wallColliders } from '../world/houses';
import { emptyBox } from '../world/region';
import { railWall, ribbon, roadPieces } from '../world/gorge';
import { FINE, LAND_STEP } from '../world/regionFormat';
import { FENCE_OUT, THING_STRIDE, type TileMesh } from '../world/tile';
import type { SurfaceKind, TestgroundModel } from '../world/types';

export { RAPIER };

export const PROP_SIZE = {
  cone: { hy: 0.33, r: 0.2, mass: 2.5 },
  crate: { h: 0.45, mass: 9 },
} as const;
export const TREE_TRUNK = { r: 0.22, h: 2 } as const;

const yawQuat = (yaw: number) => ({ x: 0, y: Math.sin(yaw / 2), z: 0, w: Math.cos(yaw / 2) });

/** Точки клина трамплина в его осях. Их же берёт рендер. */
export function rampPoints(width: number, length: number, height: number): Float32Array {
  const w = width / 2;
  const l = length / 2;
  // Нижние точки утоплены, чтобы въезд был без ступеньки.
  return new Float32Array([-w, -0.3, -l, w, -0.3, -l, -w, 0, -l, w, 0, -l, -w, -0.3, l, w, -0.3, l, -w, height, l, w, height, l]);
}

/**
 * Группы столкновений. Неподвижное отзывается только подвижному (бит 8), друг с другом не проверяется.
 * Луч камеры видит только стены домов.
 */
const MOVING = 0x0008;
const GROUND = (0x0001 << 16) | MOVING;
const WALLS = (0x0002 << 16) | MOVING;
export const THINGS = (0x0004 << 16) | MOVING;
export const CAMERA_RAY = (0xffff << 16) | 0x0002;
const NO_MESH = { position: [] as number[], index: [] as number[] };
/** Колёса опираются на землю и трамплины, но не на стены и столбы. */
export const WHEEL_RAY = (0xffff << 16) | 0x0001;

export interface PhysicsWorld {
  world: RAPIER.World;
  props: RAPIER.RigidBody[];
  surfaceOf(collider: RAPIER.Collider, x: number, z: number): SurfaceKind;
  /** Подгружает и убирает столкновения вокруг точки. */
  stream(x: number, z: number): void;
  /** Есть ли земля вокруг точки. */
  solid(x: number, z: number): boolean;
  colliderTiles: number;
  /** Предметы улицы в квадрате карты; нет, если он не загружен. */
  posts(tx: number, tz: number): Post[] | undefined;
  /** Убирает столкновение сбитого предмета. */
  fell(p: Post): void;
  /** Предмет снова стоит: появится при следующей догрузке. */
  raise(id: number): void;
}

let ready: Promise<void> | null = null;
export const initPhysics = (): Promise<void> => (ready ??= RAPIER.init() as Promise<void>);

const KINDS: readonly SurfaceKind[] = ['asphalt', 'paving', 'paving', 'ground', 'grass', 'ditch', 'ditch', 'paving'];
/** Радиус и высота столба для предметов города. */
const POSTS: Record<number, readonly [number, number]> = {
  [INST.lamp]: [0.09, 5], [INST.bin]: [0.24, 0.9], [INST.bollard]: [0.11, 0.8],
};
/** Скамья, стойка, клумба, стенд и прокат: половины сторон. */
const BOXES: Record<number, [number, number, number]> = { [INST.bench]: [0.8, 0.4, 0.28], [INST.rack]: [0.95, 0.4, 0.2], [INST.planter]: [0.75, 0.38, 0.75], [INST.poster]: [0.66, 1.3, 0.11], [INST.bikes]: [0.14, 0.5, 0.8], [INST.scooters]: [0.12, 0.5, 0.5] };
/** Светофор в общем списке того, что можно сбить; yaw у него — номер светофора. */
export const SIGNAL = 100;
/** Указатель с названиями улиц; yaw — его номер. */
export const PLATE = 101;
/** Предмет, который стоит на улице сам по себе. */
export interface Post { id: number; kind: number; x: number; y: number; z: number; yaw: number; collider: RAPIER.Collider }
/** Толщина стволов по породам. */
const TRUNKS: Record<number, number> = { [TREE.poplar]: 0.26, [TREE.elm]: 0.24, [TREE.oak]: 0.25, [TREE.birch]: 0.15, [TREE.spruce]: 0.18, [TREE.apple]: 0.12 };

/** Столкновения города: кусками, чтобы создание тайла не занимало целый кадр. */
class CityColliders {
  /** Полотна развязок: номер куска и его столкновения. */
  private readonly decks = new Map<number, RAPIER.Collider[]>();
  /** Дно и откосы рек: номер куска и его столкновение. */
  private readonly rivers = new Map<number, RAPIER.Collider>();
  private readonly world: RAPIER.World;
  private readonly city: City;
  readonly kinds = new Map<number, SurfaceKind>();
  readonly tiles = new Map<number, { step: number; list: RAPIER.Collider[]; posts: Post[]; tx: number; tz: number }>();
  /** Что сбито: эти предметы при догрузке не встают. */
  readonly down = new Set<number>();

  constructor(world: RAPIER.World, city: City) {
    this.world = world;
    this.city = city;
  }

  stream(x: number, z: number): void {
    this.streamDecks(x, z); this.streamRivers(x, z);
    for (const [key, t] of this.tiles) {
      if (City.tileDistance(t.tx, t.tz, x, z) < CONFIG.city.dropColliders) continue;
      for (const c of t.list) { this.kinds.delete(c.handle); this.world.removeCollider(c, false); }
      this.tiles.delete(key);
    }
    let budget = 1;
    for (const t of this.city.tiles.values()) {
      const d = City.tileDistance(t.mesh.tx, t.mesh.tz, x, z);
      if (d > CONFIG.city.colliders) continue;
      let c = this.tiles.get(t.key);
      if (!c) this.tiles.set(t.key, (c = { step: 0, list: [], posts: [], tx: t.mesh.tx, tz: t.mesh.tz }));
      while (c.step < STEPS && (d < CONFIG.city.urgent || budget > 0)) { this.build(t.mesh, c); c.step++; budget--; }
    }
  }

  private streamDecks(x: number, z: number): void {
    const { deckParts } = this.city, { colliders, dropColliders, urgent } = CONFIG.city;
    let budget = 1;
    deckParts.forEach((p, i) => {
      const d = Math.hypot(p.x - x, p.z - z) - p.r, have = this.decks.get(i);
      if (have) {
        if (d < dropColliders) return;
        for (const c of have) { this.kinds.delete(c.handle); this.world.removeCollider(c, false); }
        this.decks.delete(i);
      } else if (d < colliders && (d < urgent || budget > 0)) {
        budget--;
        const list = ([[p.road, GROUND, 0.4], [p.walls, WALLS, 0.15], [p.ramp ?? NO_MESH, GROUND, 0.4]] as const).filter(([m]) => m.index.length).map(([m, group, friction]) => this.world.createCollider(RAPIER.ColliderDesc.trimesh(Float32Array.from(m.position), Uint32Array.from(m.index), group === GROUND ? RAPIER.TriMeshFlags.FIX_INTERNAL_EDGES : undefined).setTranslation(p.x, 0, p.z).setCollisionGroups(group).setFriction(friction)));
        this.kinds.set(list[0]!.handle, 'asphalt');
        this.decks.set(i, list);
      }
    });
  }

  private streamRivers(x: number, z: number): void {
    const { riverParts } = this.city, { colliders, dropColliders, urgent } = CONFIG.city;
    let budget = 1;
    for (let i = 0; i < riverParts.length; i++) {
      const p = riverParts[i]!, d = Math.hypot(p.x - x, p.z - z) - p.r, have = this.rivers.get(i);
      if (have) {
        if (d < dropColliders) continue;
        this.kinds.delete(have.handle); this.world.removeCollider(have, false); this.rivers.delete(i);
      } else if (d < colliders && (d < urgent || budget > 0)) {
        budget--;
        const c = this.world.createCollider(RAPIER.ColliderDesc.trimesh(Float32Array.from(p.bed.position), Uint32Array.from(p.bed.index)).setTranslation(p.x, 0, p.z).setCollisionGroups(GROUND).setFriction(0.4));
        this.kinds.set(c.handle, 'paving'); this.rivers.set(i, c);
      }
    }
  }

  solid(x: number, z: number): boolean {
    const { deckParts } = this.city;
    for (let i = 0; i < deckParts.length; i++) { const p = deckParts[i]!; if ((p.x - x) ** 2 + (p.z - z) ** 2 < p.r * p.r && !this.decks.has(i)) return false; }
    const t = this.tiles.get(City.key(Math.floor(x / TILE), Math.floor(z / TILE)));
    return t !== undefined && t.step >= STEPS;
  }

  private build(m: TileMesh, t: { step: number; list: RAPIER.Collider[]; posts: Post[] }): void {
    const ox = m.tx * TILE, oz = m.tz * TILE;
    const add = (d: RAPIER.ColliderDesc, group: number, friction: number) => {
      const c = this.world.createCollider(d.setCollisionGroups(group).setFriction(friction));
      t.list.push(c);
      return c;
    };
    if (t.step <= SURF_COUNT) {
      const start = m.ranges[t.step * 2]!, count = m.ranges[t.step * 2 + 1]!;
      if (!count) return;
      const { vertices, indices } = compact(m.position, m.index.subarray(start, start + count));
      const c = add(RAPIER.ColliderDesc.trimesh(vertices, indices, RAPIER.TriMeshFlags.FIX_INTERNAL_EDGES).setTranslation(ox, 0, oz), GROUND, 0.4);
      this.kinds.set(c.handle, KINDS[t.step]!);
    } else if (t.step === SURF_COUNT + 1) {
      const { houses } = this.city.files, b = wallColliders(houses, houses.tile(m.tx, m.tz));
      if (b) add(RAPIER.ColliderDesc.trimesh(b.vertices, b.indices).setTranslation(ox, 0, oz), WALLS, 0.15);
    } else if (t.step === SURF_COUNT + 2) {
      const { from, xz, kind } = this.city.files.trees, n = kind.length / 2, at = this.city.detailTile(m.tx, m.tz);
      for (let i = from[at]!; i < from[at + 1]!; i++) {
        const x = ox + xz[i * 2]! / 256, z = oz + xz[i * 2 + 1]! / 256, r = TRUNKS[kind[i]!]! * (kind[n + i]! / 128);
        add(RAPIER.ColliderDesc.cylinder(1.4, r).setTranslation(x, this.city.topAt(x, z) + 1.4, z), THINGS, 0.2);
      }
    } else {
      const a = m.things, { down } = this, key = City.key(m.tx, m.tz);
      const post = (i: number, kind: number, x: number, y: number, z: number, yaw: number, d: RAPIER.ColliderDesc, friction = 0.2): void => {
        const id = key * 8192 + i;
        if (!down.has(id)) t.posts.push({ id, kind, x, y, z, yaw, collider: add(d, THINGS, friction) });
      };
      for (let i = 0; i < a.length; i += THING_STRIDE) {
        const kind = a[i]!, x = a[i + 1]! + ox, y = a[i + 2]!, z = a[i + 3]! + oz, yaw = a[i + 4]!, n = i / THING_STRIDE;
        const round = POSTS[kind], flat = BOXES[kind];
        if (round) post(n, kind, x, y, z, yaw, RAPIER.ColliderDesc.cylinder(round[1] / 2, round[0]).setTranslation(x, y + round[1] / 2, z));
        else if (flat) post(n, kind, x, y, z, yaw, RAPIER.ColliderDesc.cuboid(flat[0], flat[1], flat[2]).setTranslation(x, y + flat[1], z).setRotation(yawQuat(yaw)), 0.3);
        else if (kind === INST.busstop) add(RAPIER.ColliderDesc.cuboid(1.7, 1.2, 0.06).setTranslation(x - Math.sin(yaw) * 0.62, y + 1.2, z - Math.cos(yaw) * 0.62).setRotation(yawQuat(yaw)), THINGS, 0.2);
      }
      this.city.signals.forEach((s, i) => {
        if (Math.floor(s.x / TILE) !== m.tx || Math.floor(s.z / TILE) !== m.tz) return;
        const y = this.city.topAt(s.x, s.z); post(4096 + (i % 2048), SIGNAL, s.x, y, s.z, i, RAPIER.ColliderDesc.cylinder(1.7, 0.09).setTranslation(s.x, y + 1.7, s.z));
      });
      this.city.plates.list.forEach((s, i) => {
        if (Math.floor(s.x / TILE) !== m.tx || Math.floor(s.z / TILE) !== m.tz) return;
        const y = this.city.topAt(s.x, s.z); post(6144 + (i % 2048), PLATE, s.x, y, s.z, i, RAPIER.ColliderDesc.cylinder(1.5, 0.05).setTranslation(s.x, y + 1.5, s.z));
      });
      const f = m.fences;
      for (let i = 0; i < f.length; i += FENCE_OUT) {
        const dx = f[i + 3]! - f[i]!, dz = f[i + 5]! - f[i + 2]!, h = f[i + 6]!;
        add(RAPIER.ColliderDesc.cuboid(0.05, h / 2, Math.hypot(dx, dz) / 2).setTranslation(ox + (f[i]! + f[i + 3]!) / 2, (f[i + 1]! + f[i + 4]!) / 2 + h / 2, oz + (f[i + 2]! + f[i + 5]!) / 2).setRotation(yawQuat(Math.atan2(dx, dz))), THINGS, 0.15);
      }
    }
  }
}
const STEPS = SURF_COUNT + 4;

/** Земля, дорога на Медеу и дома за подробной картой: плитками 250 м рядом с игроком. */
class WildColliders {
  private readonly world: RAPIER.World;
  private readonly city: City;
  private readonly kinds: Map<number, SurfaceKind>;
  private readonly tiles = new Map<number, { list: RAPIER.Collider[]; tx: number; tz: number; woods: boolean }>();
  constructor(world: RAPIER.World, city: City, kinds: Map<number, SurfaceKind>) { this.world = world; this.city = city; this.kinds = kinds; }

  stream(x: number, z: number): void {
    const { land } = this.city.files;
    if (!land || this.city.inside(x, z, 90)) { if (this.tiles.size) this.drop(x, z, -1); return; }
    this.drop(x, z, 190);
    const tx = Math.floor(x / TILE), tz = Math.floor(z / TILE);
    let woods = -1;
    for (let k = tz - 1; k <= tz + 1; k++) for (let i = tx - 1; i <= tx + 1; i++) {
      const key = City.key(i, k), d = City.tileDistance(i, k, x, z);
      if (d > 110 || this.city.detailTile(i, k) >= 0 || !land.inside((i + 0.5) * TILE, (k + 0.5) * TILE, TILE / 2 - 1)) continue;
      const t = this.tiles.get(key);
      if (t) { if (!t.woods && (woods < 0 || d === 0)) woods = key; continue; }
      this.build(i, k, key);
      if (d > 0) return;
    }
    // Стволы и отбойники следующим шагом: одна плитка леса занимает целый кадр.
    if (woods >= 0) this.furnish(this.tiles.get(woods)!);
  }
  private drop(x: number, z: number, far: number): void {
    for (const [key, t] of this.tiles) {
      if (City.tileDistance(t.tx, t.tz, x, z) <= far) continue;
      for (const c of t.list) { this.kinds.delete(c.handle); this.world.removeCollider(c, false); }
      this.tiles.delete(key);
    }
  }
  solid(x: number, z: number): boolean { return !this.city.files.land || this.tiles.has(City.key(Math.floor(x / TILE), Math.floor(z / TILE))); }
  private add(list: RAPIER.Collider[], d: RAPIER.ColliderDesc, group: number, kind?: SurfaceKind, friction = 0.4): void {
    const c = this.world.createCollider(d.setCollisionGroups(group).setFriction(friction));
    list.push(c);
    if (kind) this.kinds.set(c.handle, kind);
  }

  private build(tx: number, tz: number, key: number): void {
    const { files, region } = this.city, land = files.land!, { gorge } = land, ox = tx * TILE, oz = tz * TILE, n = TILE / LAND_STEP, v: number[] = [], ix: number[] = [], list: RAPIER.Collider[] = [];
    // Те же узлы и диагонали, что у Land.heightAt: у дороги клетка делится мельче.
    for (let k = 0; k < n; k++) for (let i = 0; i < n; i++) {
      const cx = i * LAND_STEP, cz = k * LAND_STEP, cell = gorge.cellAt(ox + cx + 1, oz + cz + 1), m = cell < 0 ? 1 : FINE, s = LAND_STEP / m, from = v.length / 3;
      for (let b = 0; b <= m; b++) for (let a = 0; a <= m; a++) { const x = cx + a * s, z = cz + b * s; v.push(x, cell < 0 ? land.coarseAt(ox + x, oz + z) : gorge.heightIn(cell, ox + x, oz + z), z); }
      for (let b = 0; b < m; b++) for (let a = 0; a < m; a++) { const q = from + b * (m + 1) + a; ix.push(q, q + m + 1, q + 1, q + 1, q + m + 1, q + m + 2); }
    }
    this.add(list, RAPIER.ColliderDesc.trimesh(Float32Array.from(v), Uint32Array.from(ix), RAPIER.TriMeshFlags.FIX_INTERNAL_EDGES).setTranslation(ox, 0, oz), GROUND, 'ground');
    roadPieces(gorge, tx, tz, (way, a, b) => { const r = ribbon(gorge, way, a, b, ox, oz); this.add(list, RAPIER.ColliderDesc.trimesh(r.position, r.index, RAPIER.TriMeshFlags.FIX_INTERNAL_EDGES).setTranslation(ox, 0, oz), GROUND, 'asphalt'); });
    for (const p of gorge.pads) if (p.paved && Math.floor(p.x / TILE) === tx && Math.floor(p.z / TILE) === tz) this.add(list, RAPIER.ColliderDesc.cuboid(p.b, 0.5, p.a).setTranslation(p.x, p.y - 0.5, p.z).setRotation(yawQuat(p.yaw)), GROUND, 'asphalt');
    const walls = wallColliders(files.houses, files.houses.tile(tx, tz));
    if (walls) this.add(list, RAPIER.ColliderDesc.trimesh(walls.vertices, walls.indices).setTranslation(ox, 0, oz), WALLS);
    if (region) {
      const seen = new Set<number>(), b = emptyBox();
      for (let k = 25; k < TILE; k += 50) for (let i = 25; i < TILE; i += 50) for (const id of region.near(ox + i, oz + k)) {
        if (seen.has(id)) continue;
        seen.add(id); region.pick(id, b);
        // Дом, который стоит на соседней плитке, построит она.
        if (Math.floor(b.x / TILE) !== tx || Math.floor(b.z / TILE) !== tz) continue;
        const y = land.heightAt(b.x, b.z), h = b.top + 2;
        this.add(list, RAPIER.ColliderDesc.cuboid(b.w / 2, h / 2, b.d / 2).setTranslation(b.x, y + b.top - h / 2, b.z).setRotation(yawQuat(b.yaw)), WALLS);
      }
    }
    this.tiles.set(key, { list, tx, tz, woods: false });
  }

  private furnish(t: { list: RAPIER.Collider[]; tx: number; tz: number; woods: boolean }): void {
    t.woods = true;
    const land = this.city.files.land!, { gorge } = land, ox = t.tx * TILE, oz = t.tz * TILE, tree = { x: 0, z: 0, kind: 0, scale: 0 };
    for (let k = 0; k < TILE; k += LAND_STEP) for (let i = 0; i < TILE; i += LAND_STEP) {
      const cell = gorge.cellAt(ox + i + 1, oz + k + 1);
      if (cell >= 0) for (let q = gorge.treeFrom[cell]!; q < gorge.treeFrom[cell + 1]!; q++) {
        gorge.tree(cell, q, tree);
        // Дальше от дороги машине не заехать, а пешему хватит и земли.
        if (gorge.nearest(tree.x, tree.z).d > 34) continue;
        this.add(t.list, RAPIER.ColliderDesc.cylinder(1.6, TRUNKS[tree.kind]! * tree.scale).setTranslation(tree.x, gorge.heightIn(cell, tree.x, tree.z) + 1.4, tree.z), THINGS, undefined, 0.2);
      }
    }
    roadPieces(gorge, t.tx, t.tz, (way, a, b) => {
      for (const side of [1, 2] as const) {
        const w = railWall(gorge, way, a, b, side, ox, oz);
        if (w) this.add(t.list, RAPIER.ColliderDesc.trimesh(w.vertices, w.indices).setTranslation(ox, 0, oz), THINGS, undefined, 0.12);
      }
    });
  }
}

/** Оставляет только нужные вершины: Rapier копирует всё, что ему дали. */
function compact(position: Float32Array, index: Uint32Array): { vertices: Float32Array; indices: Uint32Array } {
  const map = new Int32Array(position.length / 3).fill(-1);
  const indices = new Uint32Array(index.length);
  const vertices = new Float32Array(index.length * 3);
  let n = 0;
  for (let i = 0; i < index.length; i++) {
    const v = index[i]!;
    if (map[v] === -1) { vertices.set(position.subarray(v * 3, v * 3 + 3), n * 3); map[v] = n++; }
    indices[i] = map[v]!;
  }
  return { vertices: vertices.slice(0, n * 3), indices };
}

export function createPhysics(model: TestgroundModel | City): PhysicsWorld {
  const world = new RAPIER.World({ x: 0, y: -CONFIG.sim.gravity, z: 0 });
  world.timestep = CONFIG.sim.step;
  // Обёртка Rapier после каждого шага ищет среди тысяч тел города то, что добавили и порвали мягкие тела. Их в игре нет,
  // а обычные тела она учитывает при создании и удалении: перебор занимал почти весь шаг.
  (world as unknown as { mapNewSoftBodies(): void }).mapNewSoftBodies = () => {};
  for (const b of model.barriers) {
    world.createCollider(RAPIER.ColliderDesc.cuboid(b.hx, b.hy, b.hz).setTranslation(b.x, b.y, b.z).setRotation(yawQuat(b.yaw)).setFriction(0.15).setCollisionGroups(THINGS));
  }
  let colliders: CityColliders | null = null, wild: WildColliders | null = null;
  if (model.kind === 'city') {
    colliders = new CityColliders(world, model); wild = new WildColliders(world, model, colliders.kinds);
    for (const l of model.landmarks?.list ?? []) for (const q of l.model.solids) world.createCollider((q.box ? RAPIER.ColliderDesc.cuboid(q.hx, q.hy, q.hz) : RAPIER.ColliderDesc.cylinder(q.hy, q.hx)).setTranslation(q.x, l.base + q.y, q.z).setRotation(q.pitch ? { x: Math.cos(q.yaw / 2) * Math.sin(q.pitch / 2), y: Math.sin(q.yaw / 2) * Math.cos(q.pitch / 2), z: -Math.sin(q.yaw / 2) * Math.sin(q.pitch / 2), w: Math.cos(q.yaw / 2) * Math.cos(q.pitch / 2) } : yawQuat(q.yaw)).setCollisionGroups(WALLS).setFriction(0.4));
  } else {
    world.createCollider(RAPIER.ColliderDesc.trimesh(model.terrain.vertices, model.terrain.indices, RAPIER.TriMeshFlags.FIX_INTERNAL_EDGES).setFriction(0.8).setCollisionGroups(GROUND));
    for (const r of model.ramps) {
      const hull = RAPIER.ColliderDesc.convexHull(rampPoints(r.width, r.length, r.height));
      if (!hull) throw new Error('Не удалось построить трамплин');
      world.createCollider(hull.setTranslation(r.x, r.y, r.z).setRotation(yawQuat(r.yaw)).setFriction(0.3).setCollisionGroups(GROUND));
    }
    for (const t of model.trees) {
      world.createCollider(RAPIER.ColliderDesc.cylinder(TREE_TRUNK.h, TREE_TRUNK.r * t.scale).setTranslation(t.x, t.y + TREE_TRUNK.h, t.z).setFriction(0.2).setCollisionGroups(THINGS));
    }
  }
  const props = model.props.map((p) => {
    const cone = p.kind === 'cone';
    const hy = cone ? PROP_SIZE.cone.hy : PROP_SIZE.crate.h;
    const body = world.createRigidBody(
      RAPIER.RigidBodyDesc.dynamic().setTranslation(p.x, p.y + hy, p.z).setRotation(yawQuat(p.yaw)).setAngularDamping(0.6).setLinearDamping(0.1).setSleeping(true),
    );
    const shape = cone ? RAPIER.ColliderDesc.cone(hy, PROP_SIZE.cone.r) : RAPIER.ColliderDesc.cuboid(hy, hy, hy);
    world.createCollider(shape.setMass(cone ? PROP_SIZE.cone.mass : PROP_SIZE.crate.mass).setFriction(0.6).setRestitution(0.15), body);
    return body;
  });
  return {
    world, props,
    surfaceOf: (c, x, z) => (model.kind === 'city' ? colliders!.kinds.get(c.handle) ?? 'paving' : model.surfaceAt(x, z)),
    stream: (x, z) => { colliders?.stream(x, z); wild?.stream(x, z); },
    solid: (x, z) => (model.kind !== 'city' ? true : model.detailTile(Math.floor(x / TILE), Math.floor(z / TILE)) >= 0 ? colliders!.solid(x, z) : wild!.solid(x, z)),
    posts: (tx, tz) => colliders?.tiles.get(City.key(tx, tz))?.posts,
    fell: (p) => {
      const t = colliders?.tiles.get(Math.floor(p.id / 8192));
      colliders?.down.add(p.id);
      if (!t) return;
      const i = t.posts.indexOf(p), k = t.list.indexOf(p.collider);
      if (i >= 0) t.posts.splice(i, 1);
      if (k >= 0) { t.list.splice(k, 1); colliders!.kinds.delete(p.collider.handle); world.removeCollider(p.collider, false); }
    },
    raise: (id) => { colliders?.down.delete(id); },
    get colliderTiles() { return colliders?.tiles.size ?? 0; },
  };
}
