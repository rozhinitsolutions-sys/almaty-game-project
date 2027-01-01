import type { Simulation } from '../../src/sim/simulation';
import type { Trial } from '../../src/sim/trials';
import { emptyInput } from '../../src/sim/car';
import { Route, emptySpot } from '../../src/world/route';
import { wrapAngle } from '../../src/world/math';
import type { Outcome } from '../../src/sim/trials';

/** Даёт пройти отложенным задачам: плитки города грузятся в них. */
const breathe = (): Promise<void> => new Promise((r) => setImmediate(r));

/** Лихач-робот: проходит испытание газом в пол, боком или впритирку к соседям. */
export class Racer {
  readonly route = new Route();
  private readonly sim: Simulation;
  private readonly q = { x: 0, z: 0 }; private readonly p = { x: 0, z: 0 };
  private swing = 1; private timer = 0; private stuck = 0; private back = 0;
  constructor(sim: Simulation) { this.sim = sim; }

  /** Ставит к воротам так же, как кнопка «Ещё раз», и едет. Возвращает итог или null. */
  async run(t: Trial, top: number, style: 'line' | 'slide' | 'close', nitro = false, seconds = 150): Promise<number | null> {
    const { sim, route, q, p } = this, trials = sim.trials!, { car } = sim, pose = { x: 0, y: 0, z: 0, yaw: 0 }, router = trials['router'], a = emptySpot(), b = emptySpot(), model = sim.model as { ensure?(x: number, z: number, r: number): Promise<void> };
    trials.line(t, pose);
    await model.ensure!(pose.x, pose.z, 300);
    sim.restart(pose, true); trials.stop(''); trials.result = null; this.timer = this.stuck = this.back = 0;
    car.body.setLinvel({ x: Math.sin(pose.yaw) * 14, y: 0, z: Math.cos(pose.yaw) * 14 }, true);
    sim.traffic?.clear(pose.x, pose.z, 26);
    const g = t.end ?? { x: t.gate.x + Math.sin(t.gate.yaw) * 60, z: t.gate.z + Math.cos(t.gate.yaw) * 60, yaw: t.gate.yaw };
    router.snap(car.pos.x, car.pos.z, car.yaw, a); router.snap(g.x, g.z, g.yaw, b); router.find(a, b, route);
    const input = emptyInput();
    let started = false;
    for (let n = 0; n < seconds * 60; n++) {
      if (n % 30 === 0) { await model.ensure!(car.pos.x, car.pos.z, 260); await breathe(); }
      if (trials.active) started = true;
      const r = trials.result as Outcome | null; if (r) { trials.result = null; if (r.trial === t) return r.value; }
      if (started && !trials.active) return null;
      route.follow(car.pos.x, car.pos.z, car.yaw);
      const lane = (d: number): void => { route.at(Math.max(0, route.done + d - 1.5), q); route.at(Math.min(route.total, route.done + d + 1.5), p); const y = Math.atan2(p.x - q.x, p.z - q.z); route.at(Math.min(route.total, route.done + d), q); if (!router.snap(q.x, q.z, y, a)) return; const e = router.edges[a.edge]!, off = e.oneway || e.width < 5 || style === 'slide' ? 0 : e.width / 4; q.x -= Math.cos(y) * off; q.z += Math.sin(y) * off; };
      lane(5 + car.speed * 0.55);
      const s = Math.sin(car.yaw), c = Math.cos(car.yaw);
      if (style === 'close') {
        // Ближайшая попутная машина впереди: метимся в щель рядом с ней.
        let best = 45, side = 0;
        for (const v of sim.traffic!.cars) { if (!v.on) continue; const dx = v.x - car.pos.x, dz = v.z - car.pos.z, f = dx * s + dz * c, l = dx * c - dz * s; if (f < -4 || f > best || Math.abs(l) > 5) continue; best = f; const need = v.wide + car.spec.halfSize.x + 0.65; side = l + (l > 0 ? -need : need); }
        if (best < 45) { const ahead = 9; q.x = car.pos.x + s * ahead + c * side * 0.8; q.z = car.pos.z + c * ahead - s * side * 0.8; }
      }
      let want = top, d = wrapAngle(Math.atan2(q.x - car.pos.x, q.z - car.pos.z) - car.yaw);
      for (const k of [10, 20, 35, 55, 80]) { route.at(Math.min(route.total, route.done + k), q); route.at(Math.min(route.total, route.done + k + 6), p); const bend = Math.abs(wrapAngle(Math.atan2(p.x - q.x, p.z - q.z) - Math.atan2(car.body.linvel().x, car.body.linvel().z))); if (route.done + k + 6 < route.total && bend > 0.3) want = Math.min(want, (bend > 0.9 ? 7 : 11) + k * 0.22); }
      input.handbrake = false;
      if (style === 'slide' && started) {
        // Руль держим по ходу движения, а не по носу: это и есть контрруль. Ручник срывает зад, когда машина выпрямилась.
        const u = car.body.linvel(), beta = wrapAngle(car.yaw - Math.atan2(u.x, u.z));
        if (car.speed > 7) d = wrapAngle(Math.atan2(q.x - car.pos.x, q.z - car.pos.z) - Math.atan2(u.x, u.z)) * 0.9 - beta * 0.7;
        if (this.timer > 0) { this.timer--; input.handbrake = true; d = this.swing * 0.45; if (Math.abs(beta) > 0.3) this.timer = 0; }
        else if (Math.abs(beta) < 0.08 && car.speed > top - 3 && route.off < 6) { const u2 = wrapAngle(Math.atan2(q.x - car.pos.x, q.z - car.pos.z) - car.yaw); this.timer = 40; this.swing = Math.abs(u2) > 0.05 ? Math.sign(u2) : -this.swing; }
      }
      input.steer = Math.max(-1, Math.min(1, d * (style === 'line' ? 1.5 : 2.2)));
      input.throttle = car.vx < want ? 1 : 0; input.brake = car.vx > want + 2 ? 0.6 : 0; input.boost = nitro;
      // Упёрлись: сдаём назад и заходим снова.
      if (started && car.speed < 1.2 && this.back <= 0) { if (++this.stuck > 45) { this.back = 85; this.stuck = 0; } } else this.stuck = 0;
      if (this.back > 0) { this.back--; input.throttle = 0; input.brake = 1; input.steer = -Math.sign(d); input.handbrake = false; }
      sim.step(input); car.impact = 0;
    }
    return null;
  }
}
