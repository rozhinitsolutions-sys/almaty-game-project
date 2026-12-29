import { CONFIG } from '../config';
import type { City } from '../world/city';
import { INST, TILE } from '../world/format';
import { RARE } from '../world/kindSpecs';
import { THING_STRIDE, type TileMesh } from '../world/tile';
import { RAPIER, type PhysicsWorld } from './physics';
import type { Obstacle, Viewer } from './traffic';

const { kinds } = CONFIG.traffic, P = CONFIG.parked;
/** Стоящая машина касается всего: земли, стен, игрока и потока. */
const SOLID = (0x0008 << 16) | 0xffff, CLEAR = 0.24;
/** x, y, z и кватернион. */
export const POSE = 7;

export interface ParkedTile {
  key: number; tx: number; tz: number; n: number;
  kind: Uint8Array; colour: Uint32Array; yaw: Float32Array;
  /** Место сейчас и шаг назад: рендер интерполирует. */
  pose: Float32Array; prev: Float32Array; home: Float32Array;
  /** Номер тела или −1; сдвинута ли с места. */
  body: Int8Array; moved: Uint8Array;
  /** Угнана: её здесь больше нет. */
  gone: Uint8Array;
}
interface Slot { body: RAPIER.RigidBody; hull: RAPIER.Collider; skid: RAPIER.Collider; tile: ParkedTile | null; i: number; h0: number; awake: boolean; fresh: boolean }

const TOTAL = kinds.reduce((s, k) => s + k.share, 0);
const pickKind = (r: number): number => { let k = r * TOTAL; for (let i = 0; i < kinds.length; i++) if ((k -= kinds[i]!.share) <= 0) return i; return 0; };

/** Припаркованные машины. Тела есть только у ближних и спят, пока их не заденут; задетая остаётся там, куда её сдвинули. */
export class Parked {
  readonly tiles: ParkedTile[] = [];
  /** Сила последнего удара: звук читает и обнуляет. */
  crash = 0;
  readonly struck = { n: 0, x: 0, z: 0 };
  private readonly city: City;
  private readonly physics: PhysicsWorld;
  private readonly slots: Slot[] = [];
  private version = -1;
  private timer = 0;
  private readonly v = { x: 0, y: 0, z: 0 };
  private readonly q = { x: 0, y: 0, z: 0, w: 1 };

  constructor(physics: PhysicsWorld, city: City) {
    this.city = city;
    this.physics = physics;
    for (let i = 0; i < P.bodies; i++) {
      const body = physics.world.createRigidBody(RAPIER.RigidBodyDesc.dynamic().setTranslation(12, -200, i * 8).setAngularDamping(0.8).setLinearDamping(0.15));
      const hull = physics.world.createCollider(RAPIER.ColliderDesc.cuboid(0.9, 0.6, 2.2).setMass(900).setFriction(0.25).setRestitution(0.12).setCollisionGroups(SOLID), body);
      const skid = physics.world.createCollider(RAPIER.ColliderDesc.cuboid(0.7, 0.12, 1.6).setMass(500).setFriction(0.75).setCollisionGroups(SOLID), body);
      body.setEnabled(false);
      this.slots.push({ body, hull, skid, tile: null, i: 0, h0: 0, awake: false, fresh: false });
    }
  }

  get active(): number { let n = 0; for (const s of this.slots) if (s.tile) n++; return n; }

  /** Список держится по загруженным тайлам карты. */
  private sync(): void {
    if (this.version === this.city.version) return;
    this.version = this.city.version;
    for (let i = this.tiles.length - 1; i >= 0; i--) {
      const t = this.tiles[i]!;
      if (t.key < 0 || this.city.tiles.has(t.key)) continue;
      for (const s of this.slots) if (s.tile === t) this.free(s);
      this.tiles.splice(i, 1);
    }
    for (const c of this.city.tiles.values()) if (!this.tiles.some((t) => t.key === c.key)) this.tiles.push(this.read(c.key, c.mesh));
  }

  /** Точка заведомо далеко от всех машин этого тайла. */
  misses(t: ParkedTile, x: number, z: number, r: number): boolean { return x < t.tx * TILE - r || x > (t.tx + 1) * TILE + r || z < t.tz * TILE - r || z > (t.tz + 1) * TILE + r; }
  /** Машину угнали. */
  take(t: ParkedTile, i: number): void {
    if (t.body[i]! >= 0) this.free(this.slots[t.body[i]!]!);
    if (t.key < 0) this.tiles.splice(this.tiles.indexOf(t), 1); else t.gone[i] = 2;
  }
  private rare = false;
  /** Модель спорткара загрузилась: теперь он стоит на своих местах. */
  showRare(): void { this.rare = true; for (const t of this.tiles) for (let i = 0; i < t.n; i++) if (t.gone[i] === 1) t.gone[i] = 0; }
  private spare = 0;
  /** Брошенная на улице машина: стоит, пока не наберётся слишком много таких. */
  leave(kind: number, colour: number, x: number, y: number, z: number, yaw: number): void {
    const own = this.tiles.filter((t) => t.key < 0);
    if (own.length >= CONFIG.theft.keep) this.take(own[0]!, 0);
    const pose = Float32Array.of(x, y, z, 0, Math.sin(yaw / 2), 0, Math.cos(yaw / 2));
    this.tiles.push({ key: --this.spare, tx: Math.floor(x / TILE), tz: Math.floor(z / TILE), n: 1, kind: Uint8Array.of(kind), colour: Uint32Array.of(colour), yaw: Float32Array.of(yaw), pose, prev: pose.slice(), home: pose.slice(), body: Int8Array.of(-1), moved: Uint8Array.of(1), gone: new Uint8Array(1) });
  }

  private read(key: number, m: TileMesh): ParkedTile {
    const a = m.things;
    let n = 0;
    for (let i = 0; i < a.length; i += THING_STRIDE) if (a[i] === INST.car) n++;
    const t: ParkedTile = {
      key, tx: m.tx, tz: m.tz, n, kind: new Uint8Array(n), colour: new Uint32Array(n), yaw: new Float32Array(n),
      pose: new Float32Array(n * POSE), prev: new Float32Array(n * POSE), home: new Float32Array(n * POSE), body: new Int8Array(n).fill(-1), moved: new Uint8Array(n), gone: new Uint8Array(n),
    };
    const H = (x: number, z: number) => this.city.heightAt(x, z);
    for (let i = 0, k = 0; i < a.length; i += THING_STRIDE) {
      if (a[i] !== INST.car) continue;
      const x = a[i + 1]! + m.tx * TILE, z = a[i + 3]! + m.tz * TILE, yaw = a[i + 4]!, s = Math.sin(yaw), c = Math.cos(yaw);
      // Одно и то же место всегда занимает одна и та же машина.
      const h = (Math.imul(Math.round(x * 16), 73856093) ^ Math.imul(Math.round(z * 16), 19349663)) >>> 0;
      const rare = (h >>> 3) % P.rare === 0;
      t.kind[k] = rare ? RARE : pickKind((h % 9973) / 9973);
      if (rare && !this.rare) t.gone[k] = 1;
      t.colour[k] = (h >>> 7) % 1000000;
      t.yaw[k] = yaw;
      // Наклон по земле под колёсами: сначала курс, затем тангаж и крен.
      const pitch = -Math.atan2(H(x + s * 1.35, z + c * 1.35) - H(x - s * 1.35, z - c * 1.35), 2.7), roll = Math.atan2(H(x + c * 0.8, z - s * 0.8) - H(x - c * 0.8, z + s * 0.8), 1.6);
      const [sy, cy, sx, cx, sz, cz] = [Math.sin(yaw / 2), Math.cos(yaw / 2), Math.sin(pitch / 2), Math.cos(pitch / 2), Math.sin(roll / 2), Math.cos(roll / 2)];
      const o = k * POSE, p = t.pose;
      p[o] = x; p[o + 1] = H(x, z); p[o + 2] = z;
      p[o + 3] = cy * sx * cz + sy * cx * sz; p[o + 4] = sy * cx * cz - cy * sx * sz; p[o + 5] = cy * cx * sz - sy * sx * cz; p[o + 6] = cy * cx * cz + sy * sx * sz;
      k++;
    }
    t.prev.set(t.pose); t.home.set(t.pose);
    return t;
  }

  before(dt: number, eye: Viewer): void {
    this.sync();
    if ((this.timer -= dt) <= 0) { this.timer = 0.15; this.assign(eye); }
  }

  /** После шага: переносим положение разбуженных тел. */
  after(): void {
    const { v, q } = this;
    for (const s of this.slots) {
      const t = s.tile;
      if (!t) continue;
      const o = s.i * POSE;
      // Только что включённое тело Rapier будит сам: ставим точно на место и усыпляем.
      if (s.fresh) { s.fresh = false; this.settle(s, t.pose, o); continue; }
      const asleep = s.body.isSleeping();
      if (asleep && !s.awake) continue;
      for (let k = 0; k < POSE; k++) t.prev[o + k] = t.pose[o + k]!;
      if (asleep) { s.awake = false; continue; }
      s.body.linvel(v);
      if (v.y > CONFIG.driving.hop) { v.y = CONFIG.driving.hop; s.body.setLinvel(v, true); }
      const speed = Math.hypot(v.x, v.y, v.z);
      if (!s.awake) { s.awake = true; if (speed > 0.7) { this.crash = Math.max(this.crash, speed); this.struck.n++; this.struck.x = t.pose[o]!; this.struck.z = t.pose[o + 2]!; } }
      s.body.translation(v); s.body.rotation(q);
      const p = t.pose;
      p[o] = v.x - 2 * (q.x * q.y - q.w * q.z) * s.h0; p[o + 1] = v.y - (1 - 2 * (q.x * q.x + q.z * q.z)) * s.h0; p[o + 2] = v.z - 2 * (q.y * q.z + q.w * q.x) * s.h0;
      p[o + 3] = q.x; p[o + 4] = q.y; p[o + 5] = q.z; p[o + 6] = q.w;
      t.yaw[s.i] = Math.atan2(2 * (q.x * q.z + q.w * q.y), 1 - 2 * (q.x * q.x + q.y * q.y));
      if (!t.moved[s.i] && Math.hypot(p[o]! - t.home[o]!, p[o + 2]! - t.home[o + 2]!) > 0.4) t.moved[s.i] = 1;
    }
  }

  /** Сдвинутые с места машины мешают потоку: он их объезжает. */
  report(out: readonly Obstacle[]): void {
    let n = 0;
    for (const s of this.slots) {
      const t = s.tile;
      if (!t || !t.moved[s.i] || n >= out.length - 1) continue;
      const o = out[n++]!, k = kinds[t.kind[s.i]!]!, b = s.i * POSE;
      o.on = true; o.x = t.pose[b]!; o.z = t.pose[b + 2]!; o.yaw = t.yaw[s.i]!; o.hx = k.width / 2; o.hz = k.length / 2; o.vx = o.vz = 0;
    }
    // Последнее место занимает своя машина, оставленная ради угнанной.
    for (; n < out.length - 1; n++) out[n]!.on = false;
  }

  /** Стоит ли здесь машина, с запасом pad вокруг кузова. */
  at(x: number, z: number, pad: number): boolean {
    this.sync();
    for (const t of this.tiles) {
      if (x < t.tx * TILE - 6 || x > (t.tx + 1) * TILE + 6 || z < t.tz * TILE - 6 || z > (t.tz + 1) * TILE + 6) continue;
      for (let i = 0; i < t.n; i++) {
        const dx = x - t.pose[i * POSE]!, dz = z - t.pose[i * POSE + 2]!;
        if (t.gone[i] || dx * dx + dz * dz > 25) continue;
        const s = Math.sin(t.yaw[i]!), c = Math.cos(t.yaw[i]!), k = kinds[t.kind[i]!]!;
        if (Math.abs(dx * s + dz * c) < k.length / 2 + pad && Math.abs(dx * c - dz * s) < k.width / 2 + pad) return true;
      }
    }
    return false;
  }

  /** Освобождает место: сдвинутые сюда машины возвращаются к себе. */
  clear(x: number, z: number, r: number): void {
    for (let k = this.tiles.length - 1; k >= 0; k--) { const t = this.tiles[k]!; if (t.key < 0 && Math.hypot(t.pose[0]! - x, t.pose[2]! - z) < r + 2.5) this.take(t, 0); }
    for (const t of this.tiles) for (let i = 0; i < t.n; i++) {
      const o = i * POSE;
      if (!t.moved[i] || Math.hypot(t.pose[o]! - x, t.pose[o + 2]! - z) > r + 2.5) continue;
      if (t.body[i]! >= 0) this.free(this.slots[t.body[i]!]!);
      for (let k = 0; k < POSE; k++) t.pose[o + k] = t.prev[o + k] = t.home[o + k]!;
      t.yaw[i] = Math.atan2(2 * (t.pose[o + 3]! * t.pose[o + 5]! + t.pose[o + 6]! * t.pose[o + 4]!), 1 - 2 * (t.pose[o + 3]! ** 2 + t.pose[o + 4]! ** 2));
      t.moved[i] = 0;
    }
  }

  private free(s: Slot): void {
    if (s.tile) { s.tile.body[s.i] = -1; const o = s.i * POSE; for (let k = 0; k < POSE; k++) s.tile.prev[o + k] = s.tile.pose[o + k]!; }
    s.tile = null; s.awake = false;
    s.body.setEnabled(false);
  }

  private assign(eye: Viewer): void {
    const far = (P.range + 10) ** 2, near = P.range ** 2;
    let left = 0;
    for (const s of this.slots) {
      const t = s.tile, o = s.i * POSE;
      if (t && (t.pose[o]! - eye.x) ** 2 + (t.pose[o + 2]! - eye.z) ** 2 > far) this.free(s);
      if (!s.tile) left++;
    }
    // Сначала самые близкие: если машин больше, чем тел, дальние подождут.
    for (let r = P.range / 3; r <= P.range + 0.1; r += P.range / 3) for (const t of this.tiles) {
      const dx = Math.max(t.tx * TILE - eye.x, 0, eye.x - (t.tx + 1) * TILE), dz = Math.max(t.tz * TILE - eye.z, 0, eye.z - (t.tz + 1) * TILE);
      // Пока земля тайла не построена, машине не на чем стоять.
      if (dx * dx + dz * dz > near || !this.physics.solid((t.tx + 0.5) * TILE, (t.tz + 0.5) * TILE)) continue;
      for (let i = 0; i < t.n; i++) {
        const o = i * POSE;
        if (t.gone[i] || t.body[i]! >= 0 || (t.pose[o]! - eye.x) ** 2 + (t.pose[o + 2]! - eye.z) ** 2 > r * r) continue;
        if (!left) { if (r > P.range / 3 + 0.1 || !this.steal(eye)) return; left++; }
        left--;
        this.give(t, i);
      }
    }
  }
  /** Забирает тело у самой дальней стоящей машины. */
  private steal(eye: Viewer): boolean {
    let best: Slot | null = null, d = (P.range / 3) ** 2;
    for (const s of this.slots) if (s.tile && !s.awake) { const o = s.i * POSE, e = (s.tile.pose[o]! - eye.x) ** 2 + (s.tile.pose[o + 2]! - eye.z) ** 2; if (e > d) { d = e; best = s; } }
    if (best) this.free(best);
    return best !== null;
  }

  private give(t: ParkedTile, i: number): void {
    const id = this.slots.findIndex((s) => !s.tile), s = this.slots[id]!, spec = kinds[t.kind[i]!]!, o = i * POSE, p = t.pose, { v } = this;
    s.tile = t; s.i = i; s.awake = false;
    t.body[i] = id;
    const hy = (spec.height - CLEAR) / 2 - 0.06;
    s.h0 = CLEAR + hy;
    v.x = spec.width / 2 - 0.03; v.y = hy; v.z = spec.length / 2 - 0.05; s.hull.setHalfExtents(v); s.hull.setMass(spec.mass * 0.55);
    v.x = spec.width / 2 - 0.2; v.y = 0.12; v.z = spec.length / 2 - 0.55; s.skid.setHalfExtents(v); s.skid.setMass(spec.mass * 0.45);
    v.x = 0; v.y = 0.13 - s.h0; v.z = 0; s.skid.setTranslationWrtParent(v);
    s.body.setEnabled(true);
    s.fresh = true;
    this.settle(s, p, o);
  }

  private settle(s: Slot, p: Float32Array, o: number): void {
    const { v, q } = this;
    q.x = p[o + 3]!; q.y = p[o + 4]!; q.z = p[o + 5]!; q.w = p[o + 6]!;
    v.x = p[o]! + 2 * (q.x * q.y - q.w * q.z) * s.h0; v.y = p[o + 1]! + (1 - 2 * (q.x * q.x + q.z * q.z)) * s.h0; v.z = p[o + 2]! + 2 * (q.y * q.z + q.w * q.x) * s.h0;
    s.body.setTranslation(v, false); s.body.setRotation(q, false);
    v.x = v.y = v.z = 0; s.body.setLinvel(v, false); s.body.setAngvel(v, false);
    s.body.sleep();
  }
}
