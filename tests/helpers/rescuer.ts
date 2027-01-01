import { CONFIG } from '../../src/config';
import { clamp, wrapAngle } from '../../src/world/math';
import { Hero } from './hero';
import { steer } from './hover';

/** Робот на вызове города: на машине едет, куда ведёт игра, и обыскивает улицы; с воздуха ищет и зависает. */
export class Rescuer extends Hero {
  /** Сверху: только ищет, земля забирает. */
  air = false;
  private loud = Infinity; private best = { x: 0, z: 0 }; private had = 0; private turns = 0;
  /** Где был 12 секунд назад: упёрся — жмёт R, «На дорогу», как сделал бы игрок. */
  private mark = { x: 0, z: 0 }; rescued = 0;
  private leg = 0; private at = { x: 0, z: 0 };
  async work(n: number): Promise<void> {
    const { sim, input, fly, walk } = this, q = sim.calls!;
    if (n % 30 === 0) { await (sim.model as unknown as { ensure(x: number, z: number, r: number): Promise<void> }).ensure(sim.player.x, sim.player.z, 240); await new Promise((r) => setImmediate(r)); }
    input.steer = input.throttle = input.brake = 0; input.handbrake = false; fly.lever = fly.pitch = fly.roll = fly.yaw = 0; walk.x = walk.z = 0;
    const { area } = q;
    if (this.air) {
      const h = sim.heli!, s = this.leg, r = area.r * 0.55, a = s * 1.05;
      if (s === 0) { this.at.x = area.x; this.at.z = area.z; } else { this.at.x = area.x + Math.sin(a) * r; this.at.z = area.z + Math.cos(a) * r; }
      if (steer(h, fly, this.at.x, this.at.z, sim.model.heightAt(h.pos.x, h.pos.z) + 120) < 60) this.leg++;
    } else {
      const more = q.homing && q.plan.hidden && q.left > 200 && q.signal(0, 0) < Infinity, mark = more ? null : q.mark, { car } = sim, seek = !mark && q.on, g = seek ? sim.guide! : q.guide;
      // Обыскивает круг: по кольцам улиц, куда навигатор проложит дорогу.
      if (seek && (!g.goal || g.route.left < 40)) {
        // Слышно телефон — ищем вокруг места, где он громче всего, не дальше его расстояния; не слышно — едем в другую часть круга.
        const a = ++this.leg * 2.4, heard = this.loud < CONFIG.calls.signal, r = heard ? this.loud * (0.5 + (this.turns++ % 3) * 0.3) : area.r * Math.sqrt(((this.leg * 7) % 12) / 12), o = heard ? this.best : area;
        g.lead({ id: 'seek', title: '', x: o.x + Math.sin(a) * r, z: o.z + Math.cos(a) * r });
      }
      const near = q.signal(car.pos.x, car.pos.z), left = q.items.filter((i) => i.found).length;
      if (left !== this.had) { this.had = left; this.loud = Infinity; }
      if (near < this.loud - 50) { this.loud = near; this.best.x = car.pos.x; this.best.z = car.pos.z; this.turns = 0; }
      if (n % 720 === 0) { if (n && Math.hypot(car.pos.x - this.mark.x, car.pos.z - this.mark.z) < 9) { sim.recover(); this.rescued++; } this.mark.x = car.pos.x; this.mark.z = car.pos.z; }
      this.follow(g.route, 15);
      const d = mark ? Math.hypot(mark.x - car.pos.x, mark.z - car.pos.z) : Infinity, r = CONFIG.calls.near.car - 1.5;
      if (q.hold > 0 || d < r) { input.throttle = input.steer = 0; input.brake = car.speed > 0.4 ? 1 : 0; input.handbrake = true; }
      else if (d < 20 && g.route.left < 24) { const a = wrapAngle(Math.atan2(mark!.x - car.pos.x, mark!.z - car.pos.z) - car.yaw), want = Math.min(7, d * 0.4); if (Math.abs(a) < 1.3) { input.steer = clamp(a * 2, -1, 1); input.throttle = car.vx < want ? 0.4 : 0; input.brake = car.vx > want + 1 ? 0.5 : 0; } }
    }
    sim.step(input, walk, fly); this.time += CONFIG.sim.step;
    if (q.news) { this.log.push(`${this.time.toFixed(0)} с: ${q.news}`); q.news = ''; }
    if (this.trace && n % 900 === 0) this.log.push(`… ${this.time.toFixed(0)} с: ${sim.mode} ${sim.player.x.toFixed(0)},${sim.player.z.toFixed(0)}, ${sim.car.speed.toFixed(1)} м/с, цель ${q.mark ? `${q.mark.x.toFixed(0)},${q.mark.z.toFixed(0)}` : '-'}, путь ${q.guide.route.left.toFixed(0)}, везём ${q.load}, сигнал ${q.signal(sim.player.x, sim.player.z).toFixed(0)}`);
    sim.car.impact = 0; sim.police!.event = ''; sim.theft!.event = '';
  }
}
