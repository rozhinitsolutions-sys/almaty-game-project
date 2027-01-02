import { CONFIG, type CarSpec } from '../config';
import { KIND_SPECS } from '../world/kindSpecs';
import { Car, emptyInput } from './car';
import type { Career } from './career';
import type { Parked, ParkedTile } from './parked';
import { POSE } from './parked';
import type { People } from './people';
import type { PhysicsWorld } from './physics';
import type { Police } from './police';
import type { Traffic, Vehicle } from './traffic';

const T = CONFIG.theft, STEP = CONFIG.sim.step;
/** jacked: высадили водителя, wired: завели стоящую при свидетелях, quiet: завели незаметно, back: снова за рулём своей, seized: угнанную забрали. */
export type TheftEvent = '' | 'jacked' | 'wired' | 'quiet' | 'back' | 'seized';
type At = { x: number; z: number };

/** От точки до борта машины. */
export function gapTo(p: At, x: number, z: number, yaw: number, hx: number, hz: number): number {
  const dx = p.x - x, dz = p.z - z, s = Math.sin(yaw), c = Math.cos(yaw);
  return Math.hypot(Math.max(0, Math.abs(dx * s + dz * c) - hz), Math.max(0, Math.abs(dx * c - dz * s) - hx));
}

/** Модель ближайшей чужой машины в пределах r метров, −1 если рядом нет. */
export function nearestKind(traffic: Traffic, parked: Parked, p: At, r: number): number {
  let best = r * r, kind = -1;
  for (const c of traffic.cars) { const d = c.on ? (c.x - p.x) ** 2 + (c.z - p.z) ** 2 : Infinity; if (d < best) { best = d; kind = c.kind; } }
  for (const t of parked.tiles) if (!parked.misses(t, p.x, p.z, r)) for (let i = 0; i < t.n; i++) {
    const d = t.gone[i] ? Infinity : (t.pose[i * POSE]! - p.x) ** 2 + (t.pose[i * POSE + 2]! - p.z) ** 2;
    if (d < best) { best = d; kind = t.kind[i]!; }
  }
  return kind;
}

/**
 * Угон. Игрок всегда за рулём одной и той же `car`: у неё меняются кузов, мотор и место.
 * Своя машина остаётся там, где её бросили, а брошенная угнанная становится обычной припаркованной.
 */
export class Theft {
  /** Модель и цвет угнанной; null — игрок на своей. */
  hot: { kind: number; colour: number } | null = null;
  /** Своя машина, пока игрок ездит на чужой. */
  readonly spare: Car;
  left = false;
  /** Пока больше нуля, машина ещё не завелась. */
  starting = 0;
  /** Сколько ещё воет сигнализация, с. */
  alarm = 0;
  /** Что случилось. Интерфейс читает и сбрасывает. */
  event: TheftEvent = '';
  version = 0;
  /** Какую машину можно взять прямо сейчас: ближняя из потока или со стоянки. */
  readonly near = { car: null as Vehicle | null, tile: null as ParkedTile | null, i: 0, gap: Infinity };
  private awake = false;
  private paid = 0;
  private readonly pose = { x: 0, y: 0, z: 0, yaw: 0 };
  private readonly brake = { ...emptyInput(), handbrake: true };

  private readonly physics: PhysicsWorld;
  private readonly car: Car;
  private readonly traffic: Traffic;
  private readonly parked: Parked;
  private readonly people: People;
  private readonly career: Career;
  private readonly police: Police;

  constructor(physics: PhysicsWorld, car: Car, traffic: Traffic, parked: Parked, people: People, career: Career, police: Police) {
    this.physics = physics; this.car = car; this.traffic = traffic; this.parked = parked; this.people = people; this.career = career; this.police = police;
    this.spare = new Car(physics, { x: 0, y: -500, z: 0, yaw: 0 }, career.spec);
    this.spare.body.setEnabled(false);
  }

  /** Ищет чужую машину у героя. */
  look(p: At & { y: number }): number {
    const n = this.near, { kinds } = CONFIG.traffic;
    n.car = null; n.tile = null; n.gap = Infinity;
    for (const c of this.traffic.cars) {
      if (!c.on || c.v > T.slow || Math.abs(c.x - p.x) > 6 || Math.abs(c.z - p.z) > 6 || Math.abs(c.y - p.y) > 2 || 1 - 2 * (c.q.x * c.q.x + c.q.z * c.q.z) < 0.8) continue;
      const d = gapTo(p, c.x, c.z, c.yaw, c.wide, c.half);
      if (d < n.gap) { n.gap = d; n.car = c; }
    }
    for (const t of this.parked.tiles) {
      if (this.parked.misses(t, p.x, p.z, 6)) continue;
      for (let i = 0; i < t.n; i++) {
        const o = i * POSE, x = t.pose[o]!, z = t.pose[o + 2]!, k = kinds[t.kind[i]!]!;
        if (t.gone[i] || Math.abs(x - p.x) > 6 || Math.abs(z - p.z) > 6 || Math.abs(t.pose[o + 1]! - p.y) > 2 || 1 - 2 * (t.pose[o + 3]! ** 2 + t.pose[o + 5]! ** 2) < 0.8) continue;
        const d = gapTo(p, x, z, t.yaw[i]!, k.width / 2, k.length / 2);
        if (d < n.gap) { n.gap = d; n.tile = t; n.car = null; n.i = i; }
      }
    }
    return n.gap;
  }
  /** До своей машины, оставленной где-то. */
  spareGap(p: At): number { const c = this.spare; return this.left ? gapTo(p, c.pos.x, c.pos.z, c.yaw, c.spec.halfSize.x, c.spec.halfSize.z) : Infinity; }

  /** Садится в найденную машину. watched: в городе и со штрафами. */
  take(watched: boolean): void {
    const { near: n, pose, car, people } = this, v = n.car, t = n.tile;
    if (v) {
      pose.x = v.x; pose.y = v.y; pose.z = v.z; pose.yaw = v.yaw;
      const kind = v.kind, colour = v.colour, side = v.wide + 0.45;
      this.traffic.remove(v);
      this.settle(kind, colour);
      people.flee(pose.x + Math.cos(pose.yaw) * side, pose.z - Math.sin(pose.yaw) * side, pose.x, pose.z);
      this.starting = T.jack; this.alarm = 0;
      if (watched) this.police.charge(T.fine, 'theft');
      this.event = 'jacked';
    } else if (t) {
      const o = n.i * POSE, kind = t.kind[n.i]!, colour = t.colour[n.i]!;
      pose.x = t.pose[o]!; pose.y = t.pose[o + 1]!; pose.z = t.pose[o + 2]!; pose.yaw = t.yaw[n.i]!;
      this.parked.take(t, n.i);
      this.settle(kind, colour);
      this.starting = T.wire; this.alarm = T.alarm;
      const seen = people.witness(pose.x, pose.z, T.witness);
      if (watched && seen) this.police.charge(T.wired, 'theft');
      this.event = seen ? 'wired' : 'quiet';
    }
    car.snap();
  }

  /** Прежняя машина остаётся стоять, а `car` становится выбранной. */
  private settle(kind: number, colour: number): void {
    const { car, spare, pose } = this;
    if (this.hot) this.drop();
    else {
      spare.fit(car.spec); spare.dents = car.dents; spare.body.setEnabled(true);
      spare.teleport({ x: car.pos.x, y: car.pos.y - car.spec.rideHeight, z: car.pos.z, yaw: car.yaw });
      spare.snap(); this.left = this.awake = true;
    }
    this.hot = { kind, colour }; car.dents = new Float32Array(4);
    this.wear(KIND_SPECS[kind]!); car.teleport(pose);
    this.version++;
  }
  /** Угнанная остаётся на улице припаркованной. */
  private drop(): void {
    const { car, hot } = this;
    if (hot) this.parked.leave(hot.kind, hot.colour, car.pos.x, car.pos.y - car.spec.rideHeight, car.pos.z, car.yaw);
  }
  private wear(spec: CarSpec): void { this.car.body.setEnabled(true); this.car.fit(spec); }

  /** Пересесть обратно в свою. */
  back(): void {
    const { car, spare } = this;
    this.drop();
    this.own();
    car.teleport({ x: spare.pos.x, y: spare.pos.y - spare.spec.rideHeight, z: spare.pos.z, yaw: spare.yaw }); car.snap();
    this.event = 'back';
  }
  /** Свою подгонят туда, куда скажут; угнанная остаётся, где стоит. */
  recall(): void { if (this.hot) { this.drop(); this.own(); } }
  /** `car` снова своя, на том же месте. */
  private own(): void {
    this.hot = null; this.alarm = this.starting = 0; this.left = this.awake = false;
    this.spare.body.setEnabled(false);
    this.wear(this.career.spec); this.car.dents = this.career.dents[this.career.current];
    this.version++;
  }
  /** Новая игра: всё как было. */
  reset(): void { if (this.hot) this.own(); }

  before(x: number, z: number): void {
    this.alarm = Math.max(0, this.alarm - STEP); this.starting = Math.max(0, this.starting - STEP);
    const { spare, police } = this;
    // Заплатили за рулём угнанной: её возвращают хозяину, а игроку подгоняют свою.
    if (police.settled !== this.paid) {
      this.paid = police.settled;
      if (this.hot) {
        const { car, pose } = this;
        pose.x = car.pos.x; pose.y = car.pos.y - car.spec.rideHeight; pose.z = car.pos.z; pose.yaw = car.yaw;
        this.own(); car.teleport(pose); car.snap(); this.event = 'seized';
      }
    }
    if (!this.left) return;
    const d = Math.hypot(spare.pos.x - x, spare.pos.z - z), near = d < (this.awake ? 105 : 90) && this.physics.solid(spare.pos.x, spare.pos.z);
    if (near !== this.awake) { this.awake = near; spare.body.setEnabled(near); }
    if (near) spare.update(this.brake, STEP);
  }
  after(): void { if (this.left && this.awake) this.spare.afterStep(); }
  /** Поток объезжает оставленную машину. */
  report(): void {
    const { spare } = this, o = this.traffic.wrecks[this.traffic.wrecks.length - 1]!;
    o.on = this.left; if (!o.on) return;
    o.x = spare.pos.x; o.y = spare.pos.y; o.z = spare.pos.z; o.yaw = spare.yaw; o.hx = spare.spec.halfSize.x; o.hz = spare.spec.halfSize.z; o.vx = o.vz = 0;
  }
  /** Куда идти к своей машине. */
  get home(): { x: number; z: number } | null { return this.left ? this.spare.pos : null; }
}
