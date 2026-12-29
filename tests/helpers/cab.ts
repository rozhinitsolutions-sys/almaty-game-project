import type { DriveInput } from '../../src/sim/car';
import type { Simulation } from '../../src/sim/simulation';
import { wrapAngle } from '../../src/world/math';
import { emptySpot } from '../../src/world/route';

/** Водитель-робот: едет по маршруту такси в своей полосе, тормозит перед машинами и людьми и останавливается у пассажира. */
export class Cabby {
  readonly input: DriveInput = { throttle: 0, brake: 0, steer: 0, handbrake: false };
  /** Сколько раз пришлось сдавать назад. */
  backs = 0;
  readonly trouble: string[] = [];
  private still = 0;
  private back = 0;
  private again = 0;
  /** Сдаёт назад, чтобы разойтись, а не ради разворота. */
  private jam = false;
  private free = 0;
  /** В какую сторону разворачивается: пока цель сзади, сторону не меняет. */
  private side = 0;
  private want = 0;
  private readonly p = { x: 0, z: 0 };
  private readonly q = { x: 0, z: 0 };
  private readonly spot = emptySpot();
  private readonly sim: Simulation;
  private readonly top: number;

  constructor(sim: Simulation, top = 13) { this.sim = sim; this.top = top; }

  /** Точка своей полосы на расстоянии s по маршруту. */
  private lane(s: number, out: { x: number; z: number }): void {
    const { places } = this.sim.taxi!, route = this.sim.rally?.racing ? this.sim.rally.route : this.sim.guide?.goal ? this.sim.guide.route : this.sim.taxi!.route, { p } = this;
    route.at(Math.max(0, s - 1.5), out); route.at(Math.min(route.total, s + 1.5), p);
    const yaw = Math.atan2(p.x - out.x, p.z - out.z);
    route.at(s, out);
    if (!places.router.snap(out.x, out.z, yaw, this.spot)) return;
    const e = places.router.edges[this.spot.edge]!, side = e.oneway || e.width < 5 ? 0 : e.width / 4;
    out.x -= Math.cos(yaw) * side; out.z += Math.sin(yaw) * side;
  }

  /** Коротко о том, что задумал: для разбора простоев. */
  note(): string { return `назад ${this.back} сторона ${this.side} хотел ${this.want.toFixed(1)} цель ${this.q.x.toFixed(1)},${this.q.z.toFixed(1)}`; }

  drive(): DriveInput {
    const { input, sim, q } = this, { car, taxi, guide } = sim, rally = sim.rally?.racing ? sim.rally : null, led = rally ?? (guide?.goal ? guide : null), route = led ? led.route : taxi!.route, target = rally ? rally.end : guide?.goal ?? taxi!.target;
    input.steer = input.throttle = 0; input.brake = 0; input.handbrake = false;
    if (!target || route.n < 2 || taxi!.phase === 'boarding') { input.brake = car.speed > 0.3 ? 0.6 : 0; input.handbrake = car.speed < 0.5; return input; }
    const s = Math.sin(car.yaw), c = Math.cos(car.yaw), gap = Math.hypot(target.x - car.pos.x, target.z - car.pos.z);
    this.lane(route.done + 3.5 + car.speed * 0.5, q);
    if (route.left < 14 && 'yaw' in target) { q.x = target.x + Math.sin(target.yaw) * 3; q.z = target.z + Math.cos(target.yaw) * 3; }
    const a = wrapAngle(Math.atan2(q.x - car.pos.x, q.z - car.pos.z) - car.yaw);
    let want = this.top;
    // Скорость по изгибу маршрута впереди.
    const at = (k: number) => { route.at(Math.min(route.total, route.done + k), q); };
    for (const k of [8, 14, 22, 32]) {
      at(k); const x0 = q.x, z0 = q.z; at(k + 6);
      const bend = Math.abs(wrapAngle(Math.atan2(q.x - x0, q.z - z0) - car.yaw));
      if (route.done + k + 6 < route.total && bend > 0.35) want = Math.min(want, (bend > 0.8 ? 4.4 : 7.5) + Math.max(0, k - 8) * 0.28);
    }
    want = Math.min(want, this.top * Math.max(0.3, 1 - Math.abs(a) * 1.2), Math.sqrt(2 * 2.6 * Math.max(0, route.left - 1.5)) + 0.4);
    if (gap < 6 || (taxi!.near && route.left < 3)) want = 0;
    // Кто впереди.
    const see = (x: number, z: number, r: number, v: number) => {
      const dx = x - car.pos.x, dz = z - car.pos.z, f = dx * s + dz * c, l = Math.abs(dx * c - dz * s);
      if (f > 0 && f < 26 && l < 1 + r) want = Math.min(want, Math.max(0, v) + Math.sqrt(Math.max(0, 2 * 3 * (f - 2.1 - r * 1.6 - 1.6))));
    };
    if (sim.traffic) for (const v of sim.traffic.cars) if (v.on) see(v.x, v.z, Math.abs(Math.sin(v.yaw - car.yaw)) * 1.4 + 0.9, v.v * Math.cos(v.yaw - car.yaw));
    if (sim.people) for (const p of sim.people.list) if (p.on && !p.seat && p !== taxi!.job?.person) see(p.x, p.z, 0.4, 0);
    if (Math.abs(a) < 0.7) this.side = 0; else if (!this.side && Math.abs(a) > 1.4) this.side = Math.sign(a);
    const way = this.side || Math.sign(a);
    input.steer = this.side ? way : Math.max(-1, Math.min(1, a * 2.6));
    this.want = want;
    input.throttle = car.vx < want ? Math.min(0.8, (want - car.vx) * 0.35 + 0.08) : 0;
    input.brake = want < 0.1 ? 0.6 : car.vx > want + 0.8 ? Math.min(0.8, (car.vx - want) * 0.18) : 0;
    // Разворот в три приёма: выкатился за край дороги — назад с обратным рулём, пока зад на дороге.
    const out = (i: number) => car.wheels[i]!.surface !== 'asphalt', nose = out(0) || out(1), tail = out(2) || out(3);
    this.free++;
    if (this.back > 0) {
      this.back--;
      if ((!this.jam && Math.abs(a) < 0.5) || (tail && !nose && car.vx < -0.3)) this.back = Math.min(this.back, 1);
      input.throttle = 0; input.brake = car.vx < -2.5 ? 0 : 0.8; input.steer = -way * (this.again > 2 ? 0.2 : 1);
      return input;
    }
    if (Math.abs(a) > 0.9 && nose && car.vx > 0.4 && car.vx < 6 && this.free > 30) { this.back = 200; this.jam = false; this.again = 0; this.free = 0; return input; }
    // Упёрся: сдаёт назад и пробует снова.
    this.still = car.speed < 0.3 && gap > 6 ? this.still + 1 : 0;
    if (this.still > 60 * 12 || (this.still > 90 && want > 2)) {
      this.still = 0; this.again = this.free < 420 ? Math.min(4, this.again + 1) : 1; this.free = 0; this.back = 60 + 55 * this.again; this.jam = true; this.backs++;
      this.trouble.push(`${car.pos.x.toFixed(0)},${car.pos.z.toFixed(0)} yaw ${car.yaw.toFixed(1)} хотел ${want.toFixed(1)} руль ${a.toFixed(1)} off ${route.off.toFixed(1)} done ${route.done.toFixed(0)}/${route.total.toFixed(0)} колёса ${car.wheels.map((w) => w.surface[0]).join('')}`);
    }
    return input;
  }
}
