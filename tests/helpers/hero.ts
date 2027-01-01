import { CONFIG } from '../../src/config';
import { emptyInput } from '../../src/sim/car';
import { Pilot } from '../../src/sim/pilot';
import { POSE } from '../../src/sim/parked';
import { emptyFly } from '../../src/sim/plane';
import type { Simulation } from '../../src/sim/simulation';
import { emptyWalk } from '../../src/sim/walker';
import type { Route } from '../../src/world/route';
import { clamp, wrapAngle } from '../../src/world/math';
import { steer } from './hover';

const breathe = (): Promise<void> => new Promise((r) => setImmediate(r));
type Live = { ensure(x: number, z: number, r: number): Promise<void> };

/** Робот-игрок: проходит миссии теми же клавишами, что и человек. top — как быстро ездит, м/с. */
export class Hero {
  readonly input = emptyInput(); readonly walk = emptyWalk(); readonly fly = emptyFly();
  /** Запись хода: для разбора неудач. */
  readonly log: string[] = [];
  time = 0;
  /** Записывать место каждые десять секунд. */
  trace = false;
  private readonly sim: Simulation; private readonly top: number; private readonly grip: number;
  private readonly eyes: Pilot;
  private readonly p = { x: 0, z: 0 };
  private back = 0; private stuck = 0; private turn = 1; private close = false; private tick2 = 0; private dodge = 0; private was = '';
  constructor(sim: Simulation, top: number, grip = 5) { this.sim = sim; this.top = top; this.grip = grip; this.eyes = new Pilot(sim.car, sim.traffic!); }

  /** Переносит игрока туда, куда просит миссия: так же делает игра. */
  async travel(): Promise<void> {
    const { sim } = this, { missions } = sim, t = missions!.travel!;
    await (sim.model as unknown as Live).ensure(t.pose.x, t.pose.z, 260);
    sim.restart(t.pose, true); sim.traffic!.clear(t.pose.x, t.pose.z, 24);
    if (t.heli) { sim.stepOut(); sim.toHeli(); }
    missions!.arrive();
  }

  /** Едет по маршруту, объезжая поток. */
  follow(route: Route, top: number): void {
    const { sim, input, p } = this, { car } = sim, s = Math.sin(car.yaw), c = Math.cos(car.yaw);
    input.steer = input.throttle = input.brake = 0; input.handbrake = false;
    if (route.n < 2) { input.brake = 1; return; }
    route.follow(car.pos.x, car.pos.z, car.yaw);
    let near = 9 + car.speed * 1.1, side = 0, ahead = 99;
    for (const o of sim.traffic!.cars) {
      if (!o.on) continue;
      const dx = o.x - car.pos.x, dz = o.z - car.pos.z, f = dx * s + dz * c, l = dx * c - dz * s;
      if (f > 1 && f < near && Math.abs(l) < 2.4) { near = f; side = this.close ? (l > 0.3 ? l - 2.15 : l + 2.15) : l > 0.3 ? l - 3.3 : l + 3.3; ahead = f; }
    }
    this.dodge += (side - this.dodge) * 0.09;
    route.at(Math.min(route.total, route.done + 5 + car.speed * 0.48), p);
    const a = wrapAngle(Math.atan2(p.x + c * this.dodge - car.pos.x, p.z - s * this.dodge - car.pos.z) - car.yaw);
    let want = this.eyes.bend(route, top, this.grip);
    if (Math.abs(a) > 0.9) want = Math.min(want, 6);
    if (ahead < 9 && !this.close) want = Math.min(want, 7);
    input.steer = clamp(a * 2.2, -1, 1);
    input.throttle = car.vx < want ? clamp((want - car.vx) * 0.5, 0.15, 1) : 0; input.brake = car.vx > want + 1 ? clamp((car.vx - want) * 0.25, 0, 1) : 0;
    if (this.back > 0) { this.back--; input.throttle = 0; input.brake = 1; input.steer = -Math.sign(a); }
    else if (Math.abs(a) > 1.8 && car.speed < 5) this.back = 60;
    else if (car.speed < 0.8 && want > 2) { if (++this.stuck > 60) { this.stuck = 0; this.back = 80; } } else this.stuck = 0;
  }

  private think(): void {
    const { sim, input } = this, m = sim.missions!, s = m.plan, mark = m.mark, { car } = sim;
    input.steer = input.throttle = input.brake = 0; input.handbrake = false; this.fly.lever = this.fly.pitch = this.fly.roll = this.fly.yaw = 0; this.walk.z = this.walk.x = 0;
    if (!s) { input.brake = 1; return; }
    const d = mark ? Math.hypot(mark.x - car.pos.x, mark.z - car.pos.z) : Infinity;
    if (s.do === 'go' || s.do === 'race' || s.do === 'keep') {
      this.follow(m.guide.route, this.top);
      // Последние метры: прямо в круг.
      if (d < 30 && s.stop && (!m.guide.goal || m.guide.route.left < 34)) { const a = wrapAngle(Math.atan2(mark!.x - car.pos.x, mark!.z - car.pos.z) - car.yaw), want = d < 7 ? 0 : Math.min(7, d * 0.45); if (Math.abs(a) >= 1.3 && d >= 7) { input.throttle = 0; input.handbrake = false; input.brake = 1; input.steer = -Math.sign(a); if (car.vx < -3) input.brake = 0; } else { this.back = 0; input.steer = clamp(a * 2, -1, 1); input.throttle = car.vx < want ? 0.5 : 0; input.brake = car.vx > want ? 0.7 : 0; if (want === 0 && car.speed < 1) { input.brake = 0; input.handbrake = true; } } }
    } else if (s.do === 'catch') {
      const r = m.rival;
      if (!r.on) return;
      this.follow(r.route, r.distance < 14 ? r.speed + 1 : this.top);
    } else if (s.do === 'steal') this.steal();
    else if (s.do === 'escape') this.wander();
    else if (s.do === 'trick') { if (s.trick === 'slid') { this.slide(); this.log[0] = `занос ${m.meter.toFixed(2)}`; } else { this.close = true; this.wander(); this.close = false; } }
    else if (s.do === 'fly') {
      if (sim.mode !== 'heli') { if (sim.mode === 'car') sim.stepOut(); sim.toHeli(); return; }
      const h = sim.heli!, far = Math.hypot(h.pos.x - mark!.x, h.pos.z - mark!.z);
      steer(h, this.fly, mark!.x, mark!.z, mark!.y + 275);
      if (far < 15 && m.meter >= 1) sim.door();
    } else if (s.do === 'land' && sim.mode === 'fall') {
      const { chute } = sim; if (!chute!.open && chute!.height < 110) sim.door();
      this.walk.z = chute!.height < 12 ? -1 : 0;
      // Держим курс на круг: над ним кружим.
      const a = wrapAngle(Math.atan2(mark!.x - sim.player.x, mark!.z - sim.player.z) - chute!.yaw); this.walk.x = clamp(-a * 1.5, -1, 1);
    }
  }
  /** Выходит, идёт к ближней машине на стоянке и садится. */
  private steal(): void {
    const { sim, input } = this;
    if (sim.mode === 'car') { if (sim.theft!.hot) { input.throttle = 0; return; } if (sim.car.speed < 0.5) sim.door(); else input.brake = 1; return; }
    if (sim.mode !== 'foot' || this.tick2++ % 20) return;
    if (sim.reachable() === 'steal') { sim.door(); return; }
    let best = 1e9, tile = null as null | { pose: Float32Array }, i = 0;
    for (const t of sim.parkedCars!.tiles) for (let k = 0; k < t.n; k++) { const d = Math.hypot(t.pose[k * POSE]! - sim.player.x, t.pose[k * POSE + 2]! - sim.player.z); if (d < best && d > 6) { best = d; tile = t; i = k; } }
    if (!tile) return;
    const x = tile.pose[i * POSE]!, z = tile.pose[i * POSE + 2]!, yaw = tile.pose[i * POSE + 3]!, w = 1.5;
    sim.walker.place(x + Math.cos(yaw) * w, sim.model.heightAt(x, z) + 0.25, z - Math.sin(yaw) * w, yaw);
  }
  /** Едет боком: ручник срывает зад, дальше руль держит ход машины, а не нос. */
  private slide(): void {
    this.wander();
    const { input, sim, p } = this, { car } = sim, u = car.vel, beta = wrapAngle(car.yaw - Math.atan2(u.x, u.z));
    if (this.back > 0 || car.speed < 7) return;
    const to = wrapAngle(Math.atan2(p.x - car.pos.x, p.z - car.pos.z) - Math.atan2(u.x, u.z));
    if (this.tick2 > 0) { this.tick2--; input.handbrake = true; input.steer = this.swing * 0.5; if (Math.abs(beta) > 0.32) this.tick2 = 0; }
    else {
      input.steer = clamp((to * 0.9 - beta * 0.7) * 2.2, -1, 1);
      if (Math.abs(beta) < 0.08 && car.speed > 10) { this.tick2 = 40; this.swing = Math.abs(to) > 0.05 ? Math.sign(to) : -this.swing; }
    }
  }
  private swing = 1;
  /** Уходит от патруля: на полном ходу сворачивает на каждом перекрёстке. */
  private wander(): void {
    const { sim } = this, g = sim.guide!, { car } = sim;
    if (!g.goal || g.route.left < 90) { this.turn++; const a = this.turn * 2.1, r = 900; g.lead({ id: 'away', title: '', x: car.pos.x + Math.sin(a) * r, z: car.pos.z + Math.cos(a) * r }); }
    this.follow(g.route, this.top);
  }

  /** Шаг игры. Возвращает, что изменилось в миссии. */
  async tick(n: number): Promise<void> {
    const { sim } = this, m = sim.missions!;
    if (m.travel) await this.travel();
    if (n % 30 === 0) { await (sim.model as unknown as Live).ensure(sim.player.x, sim.player.z, 240); await breathe(); }
    this.think(); sim.step(this.input, this.walk, this.fly); this.time += CONFIG.sim.step;
    sim.car.impact = 0; if (sim.police) sim.police.event = ''; if (sim.theft) sim.theft.event = '';
    if (this.trace && n % 600 === 0) this.log.push(`… ${m.time.toFixed(0)} с: ${sim.car.pos.x.toFixed(0)},${sim.car.pos.z.toFixed(0)}, ${sim.car.speed.toFixed(1)} м/с, осталось ${m.guide.route.left.toFixed(0)}`);
    const now = `${m.phase} ${m.step} ${m.why}`;
    if (now !== this.was) { this.was = now; this.log.push(`${m.time.toFixed(0)} с: ${m.phase} шаг ${m.step + 1}${m.phase === 'fail' ? ` (${m.why})` : ''}, срок ${m.left < 9999 ? m.left.toFixed(0) : '—'}, груз ${m.cargo.toFixed(2)}, ударов ${m.hits}, соперник ${m.rival.on ? `${m.rival.distance.toFixed(0)} м, ему ${m.rival.left.toFixed(0)}` : '—'}`); }
  }

  /** Проходит миссию, повторяя после неудач. */
  async play(i: number, seconds: number, tries = 4, each?: () => void): Promise<boolean> {
    const { sim } = this, m = sim.missions!;
    m.begin(i, sim.car.pos, sim.inCar);
    for (let n = 0; n < seconds * 60; n++) {
      await this.tick(n); each?.();
      if (m.phase === 'won') return true;
      if (m.phase === 'idle') return false;
      if (m.phase === 'fail') { if (--tries <= 0) return false; m.again(false); }
    }
    this.log.push(`не успел: ${m.time.toFixed(0)} с, шаг ${m.step + 1}, скорость ${sim.car.speed.toFixed(1)}, место ${sim.player.x.toFixed(0)},${sim.player.z.toFixed(0)}, до цели ${m.guide.route.left.toFixed(0)}, режим ${sim.mode}`);
    return false;
  }
}
