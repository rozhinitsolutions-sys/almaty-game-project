import type { Simulation } from '../../src/sim/simulation';
import { emptyFly, type FlyInput } from '../../src/sim/plane';
import { clamp, wrapAngle } from '../../src/world/math';

/** Робот-пилот «Аркады»: держит курс на точку и высоту над центром города. */
export class Pilot {
  readonly fly: FlyInput = emptyFly();
  private readonly sim: Simulation;
  constructor(sim: Simulation) { this.sim = sim; }
  /** Разбег по прямой, потом набор. */
  takeoff(): void { const p = this.sim.plane!, { fly } = this; fly.lever = 1; fly.roll = 0; fly.pitch = p.speed > 29 ? 0.6 : 0; if (p.height > 60) { p.gearDown = false; p.flaps = 0; } }
  toward(x: number, z: number, alt: number): number {
    const p = this.sim.plane!, { fly } = this, dx = x - p.pos.x, dz = z - p.pos.z;
    fly.roll = clamp(wrapAngle(Math.atan2(dx, dz) - p.yaw) * 1.8, -1, 1); fly.pitch = clamp((alt - p.pos.y) * 0.012, -0.5, 0.8); fly.lever = 1;
    return Math.hypot(dx, dz);
  }
}
