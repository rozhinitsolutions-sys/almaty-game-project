import { CONFIG, type CarSpec } from '../config';
import type { City } from '../world/city';
import { clamp } from '../world/math';
import { emptySpot, Route, type Router } from '../world/route';
import type { Pose } from '../world/types';
import { Car } from './car';
import type { Parked } from './parked';
import type { PhysicsWorld } from './physics';
import { Pilot } from './pilot';
import type { Traffic } from './traffic';

const R = CONFIG.rival, STEP = CONFIG.sim.step, SLOT = 3;

/** Соперник из миссии: едет по маршруту от места до места. Рядом это настоящая машина с мотором и подвеской, вдали только точка на пути. */
export class Rival {
  on = false;
  /** Едет настоящей машиной. */
  solid = false;
  readonly car: Car;
  readonly pos: Pose = { x: 0, y: -500, z: 0, yaw: 0 };
  readonly route = new Route();
  /** Скорость сейчас, м/с, и до игрока, м. */
  speed = 0;
  distance = Infinity;
  paint = 0;
  /** Меняется с каждым новым соперником. */
  version = 0;
  private s = 0;
  /** Как он едет на компьютере друга, который ведёт миссию: сколько ему осталось, м, и скорость. */
  private told = { left: -1, v: 0 };
  private readonly pilot: Pilot;
  private readonly here = emptySpot();
  private readonly there = emptySpot();
  private readonly p = { x: 0, z: 0 };
  private readonly q = { x: 0, z: 0 };
  private readonly city: City; private readonly physics: PhysicsWorld; private readonly router: Router;
  private readonly traffic: Traffic; private readonly parked: Parked;

  constructor(city: City, physics: PhysicsWorld, router: Router, traffic: Traffic, parked: Parked) {
    this.city = city; this.physics = physics; this.router = router; this.traffic = traffic; this.parked = parked;
    this.car = new Car(physics, { x: 0, y: -500, z: 0, yaw: 0 }, CONFIG.cars.sport);
    this.car.body.setEnabled(false);
    this.pilot = new Pilot(this.car, traffic);
  }

  get left(): number { return Math.max(0, this.route.total - this.s); }
  get home(): boolean { return this.on && this.left < R.finish; }

  /** Выезжает из from к to. Стоит ровно в from, пока не велели ехать. false: пути нет. */
  begin(spec: CarSpec, paint: number, from: Pose, to: { x: number; z: number }): boolean {
    this.stop();
    const { router, here, there, route, car, pos } = this, real = (e: { a: number; b: number }) => router.core[e.a] === 1 && router.core[e.b] === 1;
    if (!router.snap(from.x, from.z, from.yaw, here, real) || !router.snap(to.x, to.z, null, there, real) || !router.find(here, there, route)) return false;
    if (car.spec !== spec) { car.body.setEnabled(true); car.fit(spec); car.body.setEnabled(false); }
    Object.assign(pos, from);
    this.on = true; this.paint = paint; this.s = this.speed = 0; this.told.left = -1; this.version++;
    this.pilot.reset();
    return true;
  }
  stop(): void { this.on = false; this.soften(); this.distance = Infinity; }
  /** Друг рассказал, где соперник у него. */
  hear(left: number, v: number): void { this.told.left = left; this.told.v = v; }

  /** До шага физики. x, z — игрок, pace — с какой скоростью ехать, м/с, grip — насколько смело в поворотах. */
  step(x: number, z: number, pace: number, grip: number): void {
    if (!this.on) return;
    const { route, pos, told } = this;
    this.distance = Math.hypot(pos.x - x, pos.z - z);
    // Вместе с другом: держимся того же места пути, что и у него.
    if (told.left >= 0) { const gap = route.total - told.left - this.s; told.left = Math.max(0, told.left - told.v * STEP); if (Math.abs(gap) > R.apart) { this.soften(); this.s = clamp(this.s + gap, 0, route.total); } pace = Math.max(0, told.v + gap * 0.5); }
    if (this.home) pace = 0;
    if (this.solid) this.drive(pace, grip); else this.glide(pace);
  }

  private glide(pace: number): void {
    const { route, pos, p, q } = this;
    // Вдали в повороты не вписываемся, а просто едем спокойнее.
    this.speed = pace * R.calm;
    if (this.speed > 0.1) {
      this.s = Math.min(route.total, this.s + this.speed * STEP);
      route.at(this.s, p); route.at(Math.min(route.total, this.s + 5), q);
      pos.x = p.x; pos.z = p.z;
      if (Math.hypot(q.x - p.x, q.z - p.z) > 0.5) pos.yaw = Math.atan2(q.x - p.x, q.z - p.z);
      pos.y = this.city.roadAt(pos.x, pos.z, pos.yaw);
    }
    if (this.distance < R.solid[0]! && this.physics.solid(pos.x, pos.z)) this.harden();
  }
  private harden(): void {
    const { car, pos, traffic, parked, speed } = this;
    traffic.clear(pos.x, pos.z, 5); parked.clear(pos.x, pos.z, 4);
    car.body.setEnabled(true); car.teleport(pos); car.snap();
    car.body.setLinvel({ x: Math.sin(pos.yaw) * speed, y: 0, z: Math.cos(pos.yaw) * speed }, true);
    this.solid = true; this.pilot.ready();
  }
  private soften(): void { if (!this.solid) return; this.solid = false; this.car.body.setEnabled(false); this.traffic.obstacles[SLOT]!.on = false; }

  private drive(pace: number, grip: number): void {
    const { car, route, pilot } = this, { pos } = car;
    if (this.distance > R.solid[1]! || !this.physics.solid(pos.x, pos.z)) { this.soften(); return; }
    route.follow(pos.x, pos.z, car.yaw);
    this.s = route.done;
    route.at(Math.min(route.total, route.done + 5 + car.speed * 0.45), pilot.aim);
    pilot.drive(pace < 0.5 ? 0 : pilot.bend(route, pace, grip));
    // Не может выбраться: встаёт на дорогу чуть дальше по пути.
    if (pilot.hopeless) { pilot.reset(); this.soften(); this.s = Math.min(route.total, this.s + 12); }
  }

  /** После шага физики. */
  after(): void {
    const { car, pos } = this, o = this.traffic.obstacles[SLOT]!;
    if (!this.solid) return;
    car.afterStep();
    pos.x = car.pos.x; pos.y = car.pos.y - car.spec.rideHeight; pos.z = car.pos.z; pos.yaw = car.yaw; this.speed = car.speed;
    o.on = true; o.hx = car.spec.halfSize.x; o.hz = car.spec.halfSize.z; o.vx = car.vel.x; o.vz = car.vel.z; o.x = pos.x; o.y = pos.y; o.z = pos.z; o.yaw = pos.yaw;
  }
}
