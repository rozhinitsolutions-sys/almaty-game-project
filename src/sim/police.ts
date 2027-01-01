import { CONFIG } from '../config';
import type { City } from '../world/city';
import { clamp, makeRandom, wrapAngle } from '../world/math';
import { emptySpot, Route, type Router } from '../world/route';
import { Car, emptyInput } from './car';
import type { Parked } from './parked';
import type { People } from './people';
import type { PhysicsWorld } from './physics';
import type { Wallet } from './wallet';
import type { Traffic, Viewer } from './traffic';
import type { TrafficBodies } from './trafficBodies';

const P = CONFIG.police, STEP = CONFIG.sim.step;
/** calm: патруля нет, chase: едет за нами, stop: стоит рядом и ждёт оплаты, leave: уезжает. */
export type Watch = 'calm' | 'chase' | 'stop' | 'leave';
export type PoliceEvent = '' | 'crash' | 'person' | 'kerb' | 'theft' | 'called' | 'stopped' | 'fled' | 'paid' | 'lost';

/** Штрафы и патруль. Вблизи он ведёт настоящую машину по той же физике, а вдали просто движется по маршруту. */
export class Police {
  fine = 0;
  phase: Watch = 'calm';
  /** Что случилось. Интерфейс читает и сбрасывает. */
  event: PoliceEvent = '';
  /** Сколько прибавило последнее нарушение, ₸. */
  added = 0;
  version = 0;
  readonly car: Car;
  /** Едет настоящей машиной. */
  solid = false;
  /** Где патруль сейчас, даже если его ещё не видно. */
  readonly pos = { x: 0, y: 0, z: 0, yaw: 0 };
  distance = Infinity;
  private readonly city: City;
  private readonly physics: PhysicsWorld;
  private readonly router: Router;
  private readonly traffic: Traffic;
  private readonly people: People;
  private readonly bodies: TrafficBodies;
  private readonly parked: Parked;
  private readonly own: Car;
  private readonly purse: Wallet;
  private readonly route = new Route();
  private readonly here = emptySpot();
  private readonly there = emptySpot();
  private readonly input = emptyInput();
  private readonly rnd: () => number;
  private readonly p = { x: 0, z: 0 };
  private readonly q = { x: 0, z: 0 };
  private s = 0;
  private plan = 0;
  private quiet = 0;
  private held = 0;
  private standing = 0;
  private away = 0;
  private seen = false;
  private stuck = 0;
  private back = 0;
  private tries = 0;
  private time = 0;
  private hits = 0;
  private crashes = 0;
  private bumps = 0;
  private jolt = 0;
  private force = 0;
  private vx = 0;
  private vz = 0;
  private speed = 0;
  private kerbed = 0;
  private dodge = 0;

  constructor(city: City, physics: PhysicsWorld, router: Router, traffic: Traffic, people: People, bodies: TrafficBodies, parked: Parked, own: Car, purse: Wallet, seed = 1) {
    this.city = city; this.physics = physics; this.router = router; this.traffic = traffic; this.people = people; this.bodies = bodies; this.parked = parked; this.own = own; this.purse = purse;
    this.rnd = makeRandom(seed * 31 + 5);
    this.car = new Car(physics, { x: 0, y: -500, z: 0, yaw: 0 }, P.car);
    this.car.body.setEnabled(false);
  }

  get chasing(): boolean { return this.phase === 'chase' || this.phase === 'stop'; }

  // ── Нарушения ──
  /** watched: за рулём и в городе. На заезде и в горах не штрафуют. */
  private judge(watched: boolean): void {
    const { own, bodies, parked, people } = this, dv = Math.hypot(own.vel.x - this.vx, own.vel.z - this.vz), was = this.speed;
    this.vx = own.vel.x; this.vz = own.vel.z; this.speed = own.speed;
    // Сила удара: самый резкий скачок скорости за последние мгновения.
    if (dv > 0.45 && dv < 40) { this.force = this.jolt > 0 ? Math.max(this.force, dv) : dv; this.jolt = 0.12; } else this.jolt -= STEP;
    const n = bodies.struck.n, m = parked.struck.n, hits = people.hits, hurt = hits !== this.hits;
    const near = (o: { x: number; z: number }) => Math.hypot(o.x - own.pos.x, o.z - own.pos.z) < 7.5;
    const crash = ((n !== this.crashes && near(bodies.struck)) || (m !== this.bumps && near(parked.struck))) && this.jolt > 0 && was > 2.2 && !(this.solid && this.distance < 7);
    this.crashes = n; this.bumps = m; this.hits = hits;
    this.quiet += STEP;
    if (!watched) return;
    if (hurt) this.charge(P.person, 'person');
    if (crash) this.charge(Math.round((P.crash * clamp(this.force / P.hard, P.touch, 1)) / 50) * 50, 'crash');
    let kerb = 0;
    for (const w of own.wheels) if (w.grounded && w.surface === 'paving') kerb++;
    this.kerbed = kerb >= 3 && own.speed > P.slow ? this.kerbed + STEP : 0;
    if (this.kerbed > 0.8) { this.kerbed -= 0.5; this.charge(P.kerb / 2, 'kerb'); }
  }
  charge(sum: number, why: PoliceEvent): void {
    // Пока патруль уезжает, новых штрафов нет: дают отъехать.
    if (this.phase === 'leave' && this.time < 6) return;
    this.added = sum; this.fine = Math.min(P.most, this.fine + sum); this.quiet = 0; this.event = why; this.version++;
  }

  /** Сколько раз платили: по этому числу забирают угнанную машину. */
  settled = 0;
  /** Заплатить: сколько есть, столько и возьмут. */
  pay(): boolean {
    if (this.phase !== 'stop') return false;
    this.purse.money -= Math.min(this.purse.money, this.fine);
    this.settled++;
    this.fine = 0; this.event = 'paid'; this.phase = 'leave'; this.time = 0; this.plan = 0; this.version++;
    return true;
  }
  /** Всё забыто: новая игра, долгий полёт. */
  reset(): void { this.fine = 0; this.vanish(); this.version++; }
  private vanish(): void { this.phase = 'calm'; this.soften(); this.distance = Infinity; this.traffic.obstacles[2]!.on = false; }

  // ── Шаг ──
  /** x, z: игрок; v: его скорость; aloft: он в воздухе или в кабинке. */
  step(watched: boolean, x: number, z: number, v: number, aloft: boolean, eye: Viewer): void {
    this.judge(watched);
    const { pos } = this;
    if (this.phase === 'calm') {
      if (this.fine > 0 && this.fine < P.call && this.quiet > P.calm) { this.fine = Math.max(0, this.fine - P.forgive * STEP); if (this.fine === 0) this.version++; }
      if (this.fine >= P.call && !aloft) this.call(x, z, eye);
      return;
    }
    this.time += STEP;
    const d = (this.distance = Math.hypot(pos.x - x, pos.z - z));
    if (this.phase === 'leave' && (d > P.solid[0] || (this.time > 25 && (pos.x - eye.x) * eye.dx + (pos.z - eye.z) * eye.dz < -4))) { this.vanish(); return; }
    if (this.phase === 'chase') {
      this.held = d < P.near && v < 1.5 && !aloft ? this.held + STEP : 0;
      if (this.held > P.hold) { this.phase = 'stop'; this.standing = 0; this.event = 'stopped'; this.version++; }
      if (d < 130) this.seen = true;
      // Пока патруль только едет на вызов, оторваться от него нельзя.
      this.away = aloft || (d > P.lost && (this.seen || this.time > 60)) ? this.away + STEP : 0;
      if (this.away > P.away) { this.fine = 0; this.event = 'lost'; this.vanish(); this.version++; return; }
    } else if (this.phase === 'stop' && d > P.near + 7) { this.phase = 'chase'; this.held = 0; this.charge(P.flee, 'fled'); }
    else if (this.phase === 'stop' && (this.standing += STEP) > P.write) this.pay();
    if ((this.plan -= STEP) <= 0) this.aim(x, z);
    if (this.solid) this.drive(x, z, v, d); else this.glide(d);
  }
  /** После шага физики. */
  after(): void {
    const { car, pos } = this, o = this.traffic.obstacles[2]!;
    if (this.solid) {
      car.afterStep();
      pos.x = car.pos.x; pos.y = car.pos.y - car.spec.rideHeight; pos.z = car.pos.z; pos.yaw = car.yaw;
      o.hx = car.spec.halfSize.x; o.hz = car.spec.halfSize.z; o.vx = car.vel.x; o.vz = car.vel.z; o.x = pos.x; o.y = pos.y; o.z = pos.z; o.yaw = pos.yaw;
    }
    o.on = this.solid;
  }

  /** Выезжает с ближайших улиц, по возможности не на глазах. */
  private call(x: number, z: number, eye: Viewer): void {
    const { router, here, there, route, rnd, pos } = this, a = rnd() * Math.PI * 2, r = P.spawn[0] + (P.spawn[1] - P.spawn[0]) * rnd(), dx = Math.sin(a), dz = Math.cos(a);
    if (dx * eye.dx + dz * eye.dz > 0.2) return;
    const real = (e: { a: number; b: number; rank: number }) => e.rank < 4 && router.core[e.a] === 1 && router.core[e.b] === 1;
    if (!router.snap(x + dx * r, z + dz * r, a + Math.PI, here, real) || here.off > 60 || !router.snap(x, z, null, there) || !router.find(here, there, route) || route.total > 750 || route.total < 60) return;
    route.at(0, this.p);
    pos.x = this.p.x; pos.z = this.p.z; pos.y = this.city.heightAt(pos.x, pos.z);
    this.phase = 'chase'; this.solid = this.seen = false; this.s = 0; this.plan = 2; this.time = this.held = this.away = this.stuck = this.back = this.tries = 0;
    this.event = 'called'; this.version++;
  }

  /** Маршрут от патруля к игроку, а после оплаты — прочь. */
  private aim(x: number, z: number): void {
    const { router, here, there, pos, route } = this;
    this.plan = 1.6;
    if (this.phase === 'leave') {
      this.plan = 60;
      const a = pos.yaw + (this.rnd() - 0.5) * 2;
      x = pos.x + Math.sin(a) * 320; z = pos.z + Math.cos(a) * 320;
    }
    if (!router.snap(pos.x, pos.z, pos.yaw, here) || !router.snap(x, z, null, there)) return;
    if (router.find(here, there, route)) this.s = 0;
  }

  /** Вдали: едет по маршруту без физики. */
  private glide(d: number): void {
    const { route, pos, p, q } = this;
    if (route.n < 2) return;
    this.s = Math.min(route.total, this.s + P.pace * STEP);
    route.at(this.s, p); route.at(Math.min(route.total, this.s + 5), q);
    pos.x = p.x; pos.z = p.z;
    if (Math.hypot(q.x - p.x, q.z - p.z) > 0.5) pos.yaw = Math.atan2(q.x - p.x, q.z - p.z);
    pos.y = this.city.decks.along(p.x, p.z, Math.sin(pos.yaw), Math.cos(pos.yaw), this.city.terrainAt(p.x, p.z));
    if (d < P.solid[0] && this.physics.solid(pos.x, pos.z)) this.harden();
  }
  private harden(): void {
    const { car, pos, traffic, parked } = this;
    traffic.clear(pos.x, pos.z, 5); parked.clear(pos.x, pos.z, 4);
    car.body.setEnabled(true); car.teleport(pos);
    car.body.setLinvel({ x: Math.sin(pos.yaw) * P.pace * 0.8, y: 0, z: Math.cos(pos.yaw) * P.pace * 0.8 }, true);
    this.solid = true; this.stuck = this.back = 0; this.dodge = 0;
  }
  private soften(): void { if (this.solid) { this.solid = false; this.car.body.setEnabled(false); } }

  /** Вблизи: настоящая машина, руль и педали. */
  private drive(x: number, z: number, v: number, d: number): void {
    const { car, route, input, p, q, own } = this, { pos } = car, near = d < 34 && this.phase !== 'leave';
    if (d > P.solid[1] || !this.physics.solid(pos.x, pos.z)) { this.soften(); this.s = route.done; this.plan = 0; return; }
    let want = this.phase === 'leave' ? 9 : P.top;
    if (near) {
      // Догнали: держимся за игроком и сами останавливаемся позади.
      p.x = x + own.vel.x * 0.35; p.z = z + own.vel.z * 0.35;
      want = Math.min(want, v + Math.sqrt(Math.max(0, 7 * (d - 7.5))));
      if (this.phase === 'stop' || (v < 1.5 && d < 9)) want = 0;
    } else if (route.n > 1) {
      route.follow(pos.x, pos.z, car.yaw);
      const look = route.done + 5 + car.speed * 0.42;
      route.at(Math.min(route.total, look), p); route.at(Math.min(route.total, look + 6 + car.speed * 0.9), q);
      const bend = Math.abs(wrapAngle(Math.atan2(q.x - p.x, q.z - p.z) - car.yaw));
      want = Math.min(want, bend > 0.2 ? clamp(8.5 / bend, 5.5, 34) : 34, this.phase === 'chase' ? 27 : 9);
      if (this.phase === 'leave' && route.left < 14) want = 0;
    } else want = 0;
    this.steerAround();
    const s = Math.sin(car.yaw), c = Math.cos(car.yaw), tx = p.x + c * this.dodge, tz = p.z - s * this.dodge;
    let a = wrapAngle(Math.atan2(tx - pos.x, tz - pos.z) - car.yaw);
    if (want === 0) a = 0;
    input.handbrake = false;
    if (this.back > 0) {
      this.back -= STEP;
      input.throttle = 0; input.brake = 0.75; input.steer = clamp(-a * 2.4, -1, 1);
    } else {
      if (Math.abs(a) > 1.7 && want > 0 && car.speed < 5) this.back = 1.1;
      if (Math.abs(a) > 0.9) want = Math.min(want, 7);
      const over = want - Math.max(0, car.vx);
      input.throttle = car.reversing ? 1 : clamp(over * 0.45, 0, 1); input.brake = car.reversing ? 0 : clamp(-over * 0.3, 0, 1); input.steer = clamp(a * 2.5, -1, 1);
      if (want === 0 && car.speed < 1) { input.throttle = input.brake = 0; input.handbrake = true; }
    }
    this.stuck = want > 2 && car.speed < 0.9 && this.back <= 0 ? this.stuck + STEP : Math.max(0, this.stuck - STEP * 0.5);
    if (this.stuck > 1.5) { this.stuck = 0; this.back = 1.3; this.tries++; }
    // Перевернулся или не может выбраться: подъедет заново.
    if (car.upright < 0.35 || this.tries > 3) { this.tries = 0; this.soften(); this.phase = this.phase === 'leave' ? 'calm' : 'chase'; if (this.phase === 'chase') this.restart(x, z); }
    car.update(input, STEP);
  }
  private restart(x: number, z: number): void {
    const { router, here, there, route, rnd } = this;
    for (let i = 0; i < 12; i++) {
      const a = rnd() * Math.PI * 2;
      if (router.snap(x + Math.sin(a) * 170, z + Math.cos(a) * 170, a + Math.PI, here, (e) => e.rank < 4 && router.core[e.a] === 1 && router.core[e.b] === 1) && router.snap(x, z, null, there) && router.find(here, there, route)) { this.s = 0; this.plan = 2; route.at(0, this.p); this.pos.x = this.p.x; this.pos.z = this.p.z; return; }
    }
  }

  /** Объезжает машины впереди, кроме той, за которой гонится. */
  private steerAround(): void {
    const { car, traffic } = this, { pos } = car, s = Math.sin(car.yaw), c = Math.cos(car.yaw), reach = 8 + car.speed * 0.9;
    let best = reach, side = 0;
    for (const o of traffic.cars) {
      if (!o.on || Math.abs(o.x - pos.x) > 34 || Math.abs(o.z - pos.z) > 34) continue;
      const dx = o.x - pos.x, dz = o.z - pos.z, along = dx * s + dz * c, lat = dx * c - dz * s;
      if (along > 1 && along < best && Math.abs(lat) < 2.3) { best = along; side = lat > 0.4 ? -3.1 + lat : 3.1 + lat; }
    }
    this.dodge += (side - this.dodge) * Math.min(1, STEP * 5);
  }
}
