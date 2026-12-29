import { parkedLiners, type Parked } from '../world/airfield';
import type { City } from '../world/city';
import { FACADE, TILE, TREE } from '../world/format';
import { deckOf } from '../world/houses';
import type { AirWorld } from './plane';

/** Высота дерева при масштабе 1, м, и радиус кроны, которую нельзя задеть крылом. */
const TALL: Record<number, readonly [number, number]> = { [TREE.poplar]: [17, 1.1], [TREE.elm]: [11, 2.6], [TREE.oak]: [12, 2.8], [TREE.birch]: [11, 1.6], [TREE.spruce]: [12, 1.6], [TREE.apple]: [5, 1.8] };
/** x0, z0, x1, z1, верх, номер дома, высота плоской крыши. */
const ROW = 7;

/** Что задевают самолёт и парашютист: земля, крыши, деревья и чужие самолёты. Работает без Rapier, поэтому годится для всего города сразу. */
export class Surroundings implements AirWorld {
  private readonly city: City;
  private readonly rows = new Map<number, Float32Array>();
  private readonly liners: readonly Parked[];
  constructor(city: City) { this.city = city; this.liners = city.files.land ? parkedLiners(city.files.land.info.airfield) : []; }

  ground(x: number, z: number): number { const h = this.city.heightAt(x, z), w = this.city.lakes.surface(x, z); return w > h ? w : h; }

  roof(x: number, z: number): number { return this.above(x, z, false); }
  /** Плоская крыша над точкой, на которую можно сесть, или −Infinity. */
  deck(x: number, z: number): number { return this.above(x, z, true); }

  /** Подробная часть карты: дома и деревья здесь те же, что на экране. */
  detailed(x: number, z: number): boolean { return this.city.detailTile(Math.floor(x / TILE), Math.floor(z / TILE)) >= 0; }
  /** Рядом ли особенное здание: у него свои надстройки, садиться там не предлагаем. */
  special(x: number, z: number, r: number): boolean {
    for (const l of this.city.landmarks?.list ?? []) for (const q of l.model.solids) if (Math.hypot(x - q.x, z - q.z) < r + q.hx + q.hz) return true;
    return false;
  }

  private above(x: number, z: number, deck: boolean): number {
    const col = deck ? 6 : 4;
    const tx = Math.floor(x / TILE), tz = Math.floor(z / TILE), { houses } = this.city.files;
    let top = -Infinity;
    if (houses.tile(tx, tz) < 0) top = this.city.region?.roofAt(x, z, deck) ?? -Infinity;
    // Дом записан в тайл по своей середине и может заходить к соседям.
    for (let k = tz - 1; k <= tz + 1; k++) for (let i = tx - 1; i <= tx + 1; i++) {
      const t = houses.tile(i, k);
      if (t < 0) continue;
      const a = this.rows.get(t) ?? this.measure(t);
      for (let o = 0; o < a.length; o += ROW) {
        if (x < a[o]! || z < a[o + 1]! || x > a[o + 2]! || z > a[o + 3]! || a[o + col]! <= top || !this.within(a[o + 5]!, t, x, z)) continue;
        top = a[o + col]!;
      }
    }
    for (const l of this.city.landmarks?.list ?? []) for (const q of l.model.solids) {
      const dx = x - q.x, dz = z - q.z;
      if (dx * dx + dz * dz > (q.hx + q.hz) ** 2 || q.pitch) continue;
      const s = Math.sin(q.yaw), c = Math.cos(q.yaw), y = l.base + q.y + q.hy;
      if (y > top && (q.box ? Math.abs(dx * c - dz * s) < q.hx && Math.abs(dx * s + dz * c) < q.hz : dx * dx + dz * dz < q.hx * q.hx)) top = y;
    }
    if (!deck) for (const l of this.liners) {
      const dx = x - l.x, dz = z - l.z;
      if (dx * dx + dz * dz > 700) continue;
      const s = Math.sin(l.yaw), c = Math.cos(l.yaw), along = Math.abs(dx * s + dz * c), side = Math.abs(dx * c - dz * s);
      if ((side < 2.4 && along < 19) || (side < 17 && along < 3)) top = Math.max(top, this.ground(l.x, l.z) + (side < 2.4 ? 5.6 : 3.4));
    }
    return top;
  }

  private measure(t: number): Float32Array {
    const { houses: H } = this.city.files, out: number[] = [];
    for (let i = H.from[t]!; i < H.from[t + 1]!; i++) {
      const h = H.read(i, t), a = H.ringFrom[h.ring0]!, n = H.ringSize[h.ring0]!;
      if (h.facade === FACADE.canopy) continue;
      let x0 = Infinity, z0 = Infinity, x1 = -Infinity, z1 = -Infinity;
      for (let q = a; q < a + n; q++) { const x = H.x(h, q), z = H.z(h, q); x0 = Math.min(x0, x); x1 = Math.max(x1, x); z0 = Math.min(z0, z); z1 = Math.max(z1, z); }
      out.push(x0, z0, x1, z1, h.top, i, deckOf(H, h));
    }
    const a = Float32Array.from(out);
    if (this.rows.size > 90) this.rows.delete(this.rows.keys().next().value!);
    this.rows.set(t, a);
    return a;
  }
  /** Внутри контура дома; дворы-колодцы снаружи. */
  private within(i: number, t: number, x: number, z: number): boolean {
    const { houses: H } = this.city.files, h = H.read(i, t);
    let odd = false;
    for (let r = h.ring0; r < h.ring0 + h.rings; r++) {
      const a = H.ringFrom[r]!, n = H.ringSize[r]!;
      for (let q = 0, p = n - 1; q < n; p = q++) {
        const qx = H.x(h, a + q), qz = H.z(h, a + q), px = H.x(h, a + p), pz = H.z(h, a + p);
        if (qz > z !== pz > z && x < ((px - qx) * (z - qz)) / (pz - qz) + qx) odd = !odd;
      }
    }
    return odd;
  }

  tree(x: number, z: number): number {
    const { city } = this, tx = Math.floor(x / TILE), tz = Math.floor(z / TILE), at = city.detailTile(tx, tz);
    // За подробной картой деревья не пересчитаны поштучно: низ сплошного леса.
    if (at < 0) { const { land } = city.files; return land && land.crownAt(x, z) > 0.6 ? this.ground(x, z) + 5 : -Infinity; }
    const { from, xz, kind } = city.files.trees, n = kind.length / 2, lx = x - tx * TILE, lz = z - tz * TILE;
    for (let i = from[at]!; i < from[at + 1]!; i++) {
      const [tall, r] = TALL[kind[i]!]!, k = kind[n + i]! / 128, dx = xz[i * 2]! / 256 - lx, dz = xz[i * 2 + 1]! / 256 - lz;
      if (dx * dx + dz * dz < r * r * k * k) return this.ground(x, z) + tall * k;
    }
    return -Infinity;
  }
}
