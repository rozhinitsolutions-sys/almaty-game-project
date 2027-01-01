import * as THREE from 'three/webgpu';
import { CONFIG } from '../config';
import { BONES, PART, type PeopleMeta } from '../world/bones';
import type { PackedMesh } from '../world/models';
import { STEP, wardrobe, type HeroId } from '../world/wardrobe';
import { clamp, wrapAngle } from '../world/math';
import type { Simulation } from '../sim/simulation';
import { feetMaterial } from './cars';
import { Humans, outfit, type Outfit } from './humans';
import { emptyStance, poseMatrices, type SkyStance } from './pose';
import { Umbrellas } from './umbrellas';

/** Друг по сети: что с ним сейчас. Заполняет FriendsView. */
export interface Guest { on: boolean; hero: HeroId; kind: 'walk' | 'seat' | 'sky'; x: number; y: number; z: number; yaw: number; gait: number; speed: number; fall: number; air: number; steer: number; readonly seat: Float32Array; readonly sky: SkyStance; sitting: number; wear: number; worn: number; /** Пассажир: руки не на руле. */ calm: boolean }
const STRIDE = 5, HAND = 10;
/** Прохожие и герой. */
export class CrowdView {
  readonly humans: Humans;
  readonly umbrellas: Umbrellas;
  /** Мягкие тени под ногами, один вызов на всех. */
  readonly feet = new THREE.InstancedMesh(new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2), feetMaterial(), 96);
  private readonly spot = new THREE.Matrix4();
  private ground(x: number, y: number, z: number, size: number): void {
    const f = this.feet;
    if (f.count < 96) f.setMatrixAt(f.count++, this.spot.makeScale(size, 1, size).setPosition(x, y + 0.025, z));
  }
  private readonly joints: PeopleMeta['bodies'];
  /** Сглаженное положение героя: за ним идёт камера. */
  readonly hero = new THREE.Vector3();
  heroYaw = 0;
  private readonly sim: Simulation;
  private readonly prev: Float32Array;
  private readonly cur: Float32Array;
  private readonly looks: Outfit[] = [];
  private readonly seeds: number[] = [];
  /** Место пассажира в машине: заполняет вид машины. */
  readonly seat = new Float32Array(12);
  /** Кресло пилота: заполняет вид самолёта. */
  readonly cabin = new Float32Array(12);
  /** Спина парашютиста, матрица 3×4 строками. */
  readonly back = new Float32Array(12);
  /** Камера в кабине: самого себя не видно. */
  hideHero = false;
  /** Герой едет пассажиром: место в cabin уже посчитано. */
  riding = false;
  /** Горки и колесо: где там сидит герой. */
  park: { readonly seat: Float32Array } | null = null;
  private readonly sky: SkyStance = { open: 0, dive: 0, bank: 0, swing: 0, brake: 0 };
  private readonly s = emptyStance();
  /** Кто садится или выходит, его прежняя поза и сколько секунд прошло. */
  private readonly from = new Float32Array(BONES.length * 12);
  private shift = -1;
  private shiftT = 0;
  private rider = -1;
  private readonly heroRow: number;
  /** За кого играют и во что он одет. */
  private heroLook: Outfit;
  private readonly guestLooks: Outfit[] = [];
  /** Кресло водителя: заполняет вид машины. steer — поворот руля, −1..1. */
  /** Камера в глазах водителя: головы не видно, кисти лежат на руле. */
  inside = false;
  readonly grip = new Float32Array(6);
  readonly wheel = new Float32Array(12);
  steer = 0; driving = false;
  /** Сколько от таза до макушки у сидящего героя, м. */
  sitting = 0.8;
  readonly guests: readonly Guest[] = Array.from({ length: CONFIG.online.most }, () => ({ on: false, calm: false, hero: 'man' as HeroId, kind: 'walk' as const, x: 0, y: 0, z: 0, yaw: 0, gait: 0, speed: 0, fall: 0, air: 0, steer: 0, seat: new Float32Array(12), sky: { open: 0, dive: 0, bank: 0, swing: 0, brake: 0 }, sitting: 0.8, wear: 0, worn: -1 }));
  private readonly was = new Float32Array(3);
  private readonly now = new Float32Array(3);
  private time = 0;
  private frame = 0;
  private air = 0;

  constructor(sim: Simulation, models: { meta: PeopleMeta; meshes: Map<string, PackedMesh> }, noise: THREE.Texture, atlas: THREE.DataArrayTexture) {
    this.sim = sim;
    this.feet.frustumCulled = false; this.feet.renderOrder = 1; this.feet.count = 0; this.feet.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    const n = sim.people?.list.length ?? 0;
    this.heroRow = n;
    this.humans = new Humans(models, n + 1 + CONFIG.online.most, noise, atlas); this.umbrellas = new Umbrellas(n + 1, noise); this.joints = models.meta.bodies;
    this.prev = new Float32Array(n * STRIDE);
    this.cur = new Float32Array(n * STRIDE).fill(1e9);
    for (let i = 0; i < n; i++) { const o = outfit(i); this.looks.push(o); this.seeds.push(i); this.humans.dress(i, o); }
    this.heroLook = this.fit('man', 0);
    this.become('man', 0);
  }
  /** Одежда и цвета героя. */
  private fit(id: HeroId, wear: number): Outfit {
    const h = CONFIG.heroes[id], own = wardrobe(id)[Math.floor(wear / STEP)]!, [, top, bottom] = own.colours[wear % STEP]!, hero = outfit(4, own.body);
    const set = (k: number, hex: number) => new THREE.Color(hex).multiplyScalar(2.5).toArray(hero.colours, k * 4);
    hero.scale = h.height / this.joints[hero.body]!.height;
    set(PART.top, top); set(PART.bottom, bottom); set(PART.shoes, own.shoes); set(PART.hair, h.hair);
    hero.colours.set(h.skin, 0);
    return hero;
  }
  /** Вес тела героя: подаётся вперёд при разгоне, назад при торможении и внутрь поворота. */
  private push = 0; private bank = 0; private pace = 0; private course = 0;
  private weigh(w: Simulation['walker'], dt: number): void {
    if (dt <= 0) return;
    const v = w.vel.x * Math.sin(w.yaw) + w.vel.z * Math.cos(w.yaw), k = Math.min(1, dt * 9), firm = w.grounded && w.down <= 0;
    const push = firm ? clamp(((v - this.pace) / dt) * 0.012, -0.12, 0.13) : 0, bank = firm ? clamp((-wrapAngle(w.yaw - this.course) / dt) * v * 0.012, -0.16, 0.16) : 0;
    this.pace = v; this.course = w.yaw;
    this.push += (push - this.push) * k; this.bank += (bank - this.bank) * k;
  }
  /** Сменить героя или его одежду. */
  become(id: HeroId, wear = 0): void {
    const hero = (this.heroLook = this.fit(id, wear));
    this.humans.dress(this.heroRow, hero);
    this.sitting = this.tall(hero);
  }
  private tall(o: Outfit): number { const b = this.joints[o.body]!; return (b.height - b.joints[0]![1]!) * o.scale * 0.97; }
  private company(cam: THREE.Vector3): void {
    const { s, humans } = this;
    for (let i = 0; i < this.guests.length; i++) {
      const g = this.guests[i]!;
      if (!g.on) continue;
      const row = this.heroRow + 1 + i, worn = g.wear + (g.hero === 'woman' ? 1000 : 0);
      if (g.worn !== worn) { g.worn = worn; const o = (this.guestLooks[i] = this.fit(g.hero, g.wear)); humans.dress(row, o); g.sitting = this.tall(o); }
      const look = this.guestLooks[i]!;
      s.x = g.x; s.y = g.y; s.z = g.z; s.yaw = g.yaw; s.gait = s.speed = s.fall = s.air = s.hail = s.look = 0; s.time = this.time; s.seed = 0.17 * i;
      if (g.kind === 'seat') { s.seat = g.seat; s.hands = g.calm ? 0 : 1; s.steer = g.steer; s.look = g.calm ? Math.sin(this.time * 0.33 + i) * 0.5 : g.steer * 0.35; }
      else if (g.kind === 'sky') s.sky = g.sky;
      else { s.gait = g.gait; s.speed = g.speed; s.fall = g.fall; s.air = g.air; }
      const x = g.kind === 'seat' ? g.seat[3]! : g.x, z = g.kind === 'seat' ? g.seat[11]! : g.z, d = Math.hypot(x - cam.x, z - cam.z);
      humans.put(row, look.body, look.scale, s, d < 16 ? 0 : d < 45 ? 1 : 2);
      s.seat = null; s.sky = null; s.hands = s.steer = 0;
    }
  }

  step(): void {
    const { prev, cur, sim } = this;
    prev.set(cur);
    if (sim.people) for (const p of sim.people.list) {
      const o = p.id * STRIDE;
      if (!p.on) { cur[o] = 1e9; continue; }
      const jump = Math.abs(cur[o]! - p.x) + Math.abs(cur[o + 2]! - p.z) > 3;
      cur[o] = p.x; cur[o + 1] = p.y; cur[o + 2] = p.z; cur[o + 3] = p.yaw; cur[o + 4] = p.gait;
      if (jump) for (let k = 0; k < STRIDE; k++) prev[o + k] = cur[o + k]!;
    }
    const w = sim.walker;
    this.was.set(this.now); this.now[0] = w.yaw; this.now[1] = w.gait; this.now[2] = w.fall;
  }

  /** Зонт в кулаке: место берётся из только что посчитанной позы. */
  private shelter(id: number, seed: number, look: Outfit, posed: boolean): void {
    const { s } = this;
    if (posed) {
      const j = this.joints[look.body]!.joints[HAND]!, o = HAND * 12, M = poseMatrices, at = (r: number) => M[o + r * 4]! * j[0]! + M[o + r * 4 + 1]! * j[1]! + M[o + r * 4 + 2]! * j[2]! + M[o + r * 4 + 3]!;
      this.umbrellas.put(id, seed, at(0), at(1), at(2), s.yaw);
    } else { const c = Math.cos(s.yaw), q = Math.sin(s.yaw); this.umbrellas.put(id, seed, s.x + q * 0.3 - c * 0.2, s.y + 1.25 * look.scale, s.z + c * 0.3 + q * 0.2, s.yaw); }
  }

  /** Прохожие позади видны в зеркалах. */
  behind = false;
  update(alpha: number, dt: number, camera: THREE.Camera): void {
    const { sim, humans, prev, cur, s } = this;
    this.time += dt; this.frame++;
    humans.begin(); this.umbrellas.begin(); this.feet.count = 0;
    const pours = sim.weather.rain > 0.3;
    const cam = camera.position, f = camera.matrixWorld.elements, fx = -f[8]!, fz = -f[10]!;
    s.talk = 0;
    if (sim.people) for (const p of sim.people.list) {
      const o = p.id * STRIDE;
      if (!p.on || cur[o]! > 1e8) continue;
      if (p.seed !== this.seeds[p.id]) { this.seeds[p.id] = p.seed; humans.dress(p.id, (this.looks[p.id] = outfit(p.seed))); }
      s.x = prev[o]! + (cur[o]! - prev[o]!) * alpha; s.y = prev[o + 1]! + (cur[o + 1]! - prev[o + 1]!) * alpha; s.z = prev[o + 2]! + (cur[o + 2]! - prev[o + 2]!) * alpha;
      const dx = s.x - cam.x, dz = s.z - cam.z, d = Math.hypot(dx, dz);
      if (d > 14 && dx * fx + dz * fz < -4 && !(this.behind && d < CONFIG.render.mirrors.people)) continue;
      s.yaw = prev[o + 3]! + wrapAngle(cur[o + 3]! - prev[o + 3]!) * alpha; s.gait = prev[o + 4]! + (cur[o + 4]! - prev[o + 4]!) * alpha;
      s.speed = Math.abs(p.v); s.fall = p.fall; s.fallYaw = p.fallYaw; s.air = 0; s.look = p.look; s.time = this.time; s.seed = (p.id * 0.379) % 1;
      s.hail = p.hail;
      // Клиент такси шевелит губами, пока звучит его фраза.
      s.talk = sim.taxi?.job?.person === p && sim.taxi.quiet < Math.min(4, 0.6 + sim.taxi.speech.text.length * 0.055) ? 1 : 0;
      const look = this.looks[p.id]!;
      // Зонт есть у двоих из трёх; бегом и с поднятой рукой его не раскрывают.
      s.umbrella = this.umbrellas.drift(p.id, pours && !p.seat && p.fall < 0.1 && p.hail < 0.1 && s.speed < 2.6 && (p.seed * 0.618) % 1 < 0.66, dt);
      // Посадка и высадка: поза перетекает за полсекунды, пока дверь открыта.
      if (p.seat !== (this.rider === p.id)) { this.rider = p.seat ? p.id : -1; this.shift = p.id; this.shiftT = 0; this.humans.recall(p.id, this.from); }
      if (this.shift === p.id) {
        if (p.seat || (sim.taxi?.ajar ?? 1) > 0.75 || this.shiftT > 0) this.shiftT += dt;
        s.turn = Math.min(1, this.shiftT / 0.55); s.from = this.from;
        if (s.turn >= 1) this.shift = -1;
      } else { s.from = null; s.turn = 1; }
      if (p.seat) {
        s.seat = this.seat; s.look = Math.sin(this.time * 0.31 + p.id) * 0.5;
        humans.put(p.id, look.body, look.scale, s, d < 13 ? 0 : 1);
        s.seat = null; s.hail = 0;
        continue;
      }
      const posed = d < 45 || (this.frame + p.id) % 3 === 0;
      humans.put(p.id, look.body, look.scale, s, d < 13 ? 0 : d < 42 ? 1 : 2, posed);
      if (d < 60) this.ground(s.x, s.y, s.z, 0.95 + p.fall * 0.7);
      if (s.umbrella > 0.02 && d < 160) this.shelter(p.id, p.seed, look, posed);
    }
    s.umbrella = s.push = s.bank = 0; s.from = null; s.turn = 1; this.umbrellas.end();
    const w = sim.walker;
    if (sim.onFoot) {
      this.hero.set(w.prev.x + (w.pos.x - w.prev.x) * alpha, w.prev.y + (w.pos.y - w.prev.y) * alpha, w.prev.z + (w.pos.z - w.prev.z) * alpha);
      this.heroYaw = this.was[0]! + wrapAngle(this.now[0]! - this.was[0]!) * alpha;
      this.air += ((w.grounded || w.down > 0 ? 0 : 1) - this.air) * Math.min(1, dt * 14);
      s.x = this.hero.x; s.y = this.hero.y; s.z = this.hero.z; s.yaw = this.heroYaw;
      s.gait = this.was[1]! + (this.now[1]! - this.was[1]!) * alpha; s.fall = this.was[2]! + (this.now[2]! - this.was[2]!) * alpha; s.fallYaw = w.fallYaw;
      this.weigh(w, dt); s.push = this.push; s.bank = this.bank;
      s.speed = w.speed; s.air = this.air; s.look = s.hail = 0; s.time = this.time; s.seed = 0.4;
      humans.put(this.heroRow, this.heroLook.body, this.heroLook.scale, s, 0);
      s.push = s.bank = 0;
      if (this.air < 0.9) this.ground(s.x, s.y, s.z, (0.95 + s.fall * 0.7) * (1 - this.air * 0.8));
    }
    if (sim.mode === 'cabin' && sim.fair?.on && this.park) {
      const m = this.park.seat, wild = sim.fair.on === 'coaster';
      this.hero.set(m[3]!, m[7]!, m[11]!); this.heroYaw = sim.fair.pose.yaw;
      s.seat = m; s.hands = wild ? 1 : 0; s.look = wild ? 0 : Math.sin(this.time * 0.35) * 0.9; s.time = this.time; s.seed = 0.4;
      if (!this.hideHero) humans.put(this.heroRow, this.heroLook.body, this.heroLook.scale, s, 0);
      s.seat = null; s.hands = 0;
    } else if (sim.mode === 'cabin') {
      const { pose, prev } = sim.cable!;
      this.hero.set(prev.x + (pose.x - prev.x) * alpha, prev.y + (pose.y - prev.y) * alpha, prev.z + (pose.z - prev.z) * alpha);
      s.x = this.hero.x; s.y = this.hero.y + 0.12; s.z = this.hero.z; s.yaw = this.heroYaw = pose.yaw + Math.PI / 2; s.gait = s.speed = s.fall = s.air = s.hail = 0; s.look = Math.sin(this.time * 0.35) * 0.5; s.time = this.time; s.seed = 0.4;
      humans.put(this.heroRow, this.heroLook.body, this.heroLook.scale, s, 0);
    }
    if (this.driving && sim.inCar) {
      s.seat = this.wheel; s.hands = 1; s.steer = this.steer; s.grip = this.inside ? this.grip : null; s.headless = this.inside; s.look = this.steer * 0.35; s.time = this.time; s.seed = 0.4;
      humans.put(this.heroRow, this.heroLook.body, this.heroLook.scale, s, 0);
      s.seat = null; s.hands = s.steer = 0; s.grip = null; s.headless = false;
    }
    if (this.riding) {
      s.seat = this.cabin; s.hands = 0; s.look = Math.sin(this.time * 0.37) * 0.5; s.time = this.time; s.seed = 0.4;
      humans.put(this.heroRow, this.heroLook.body, this.heroLook.scale, s, 0);
      s.seat = null;
    }
    if (sim.craft && !this.hideHero) {
      s.seat = this.cabin; s.hands = 1; s.look = Math.sin(this.time * 0.4) * 0.35; s.time = this.time; s.seed = 0.4;
      humans.put(this.heroRow, this.heroLook.body, this.heroLook.scale, s, 0);
      s.seat = null; s.hands = 0;
    } else if (sim.mode === 'fall') {
      const c = sim.chute!, { sky } = this;
      this.hero.set(c.prev.x + (c.pos.x - c.prev.x) * alpha, c.prev.y + (c.pos.y - c.prev.y) * alpha, c.prev.z + (c.pos.z - c.prev.z) * alpha);
      this.heroYaw = c.yaw;
      s.x = this.hero.x; s.y = this.hero.y; s.z = this.hero.z; s.yaw = c.yaw; s.time = this.time; s.seed = 0.4; s.look = 0;
      const o = c.open; sky.open = o * o * (3 - 2 * o); sky.dive = c.dive * (1 - sky.open); sky.bank = c.bank; sky.swing = c.swing; sky.brake = Math.max(0, c.brake);
      s.sky = sky;
      humans.put(this.heroRow, this.heroLook.body, this.heroLook.scale, s, 0);
      s.sky = null;
      // Ранец висит на спине.
      this.back.set(poseMatrices.subarray(24, 36));
    }
    this.company(cam);
    humans.end(); this.feet.instanceMatrix.needsUpdate = true;
  }
}
