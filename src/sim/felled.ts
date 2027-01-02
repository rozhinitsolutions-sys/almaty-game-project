import { CONFIG } from '../config';
import { INST } from '../world/format';
import type { Car } from './car';
import { SIGNAL, type PhysicsWorld, type Post } from './physics';

const C = CONFIG.felled, G = CONFIG.sim.gravity;
/** Сбитый предмет: где стоял, куда валится и насколько уже наклонился. */
export interface Fallen {
  id: number; kind: number; x: number; y: number; z: number; yaw: number;
  /** Куда падает. */ dx: number; dz: number;
  /** Сдвиг от места, м, и скорость. */ off: number; up: number; v: number; vy: number;
  /** Наклон и его скорость, рад. */ tilt: number; w: number; still: boolean;
}

/** Фонари, светофоры, урны, столбики, стойки: сильный удар машиной их роняет. Без экрана. */
export class Felled {
  readonly list: Fallen[] = [];
  /** Меняется, когда что-то сбили или поставили заново. */
  version = 0;
  /** Сила последнего удара: читает и сбрасывает звук. */
  clang = 0;
  /** Хоть один ещё падает. */
  moving = false;
  private readonly physics: PhysicsWorld;
  private readonly car: Car;
  constructor(physics: PhysicsWorld, car: Car) { this.physics = physics; this.car = car; }

  /** До шага физики: машина сбивает столб раньше, чем упрётся в него. */
  before(dt: number): void {
    const { car } = this, { pos, vel, fwd, left } = car, s = Math.hypot(vel.x, vel.z);
    if (s > C.least) {
      const half = car.spec.halfSize, reach = half.z + s * dt * 2 + 0.6, T = 250;
      for (let tx = Math.floor((pos.x - reach) / T); tx <= Math.floor((pos.x + reach) / T); tx++) for (let tz = Math.floor((pos.z - reach) / T); tz <= Math.floor((pos.z + reach) / T); tz++) {
        const posts = this.physics.posts(tx, tz);
        if (!posts) continue;
        for (let i = posts.length - 1; i >= 0; i--) {
          const p = posts[i]!, k = C.kinds[p.kind];
          if (!k || Math.abs(p.x - pos.x) > reach || Math.abs(p.z - pos.z) > reach || Math.abs(p.y - pos.y) > 2.5) continue;
          const dx = p.x - pos.x, dz = p.z - pos.z, a = dx * fwd.x + dz * fwd.z, b = dx * left.x + dz * left.z, thick = p.kind === INST.bench || p.kind === INST.rack || p.kind === INST.poster ? 0.55 : 0.16;
          const ca = Math.max(-half.z, Math.min(half.z, a)), cb = Math.max(-half.x, Math.min(half.x, b)), na = a - ca, nb = b - cb, d = Math.hypot(na, nb);
          // Скорость сближения: мимо столба можно пройти впритирку.
          const nx = d > 0.01 ? (na * fwd.x + nb * left.x) / d : vel.x / s, nz = d > 0.01 ? (na * fwd.z + nb * left.z) / d : vel.z / s, close = vel.x * nx + vel.z * nz;
          if (close < k[0] || d > thick + close * dt * 1.6) continue;
          this.fell(p, close, nx, nz, pos.x + ca * fwd.x + cb * left.x, pos.z + ca * fwd.z + cb * left.z, k);
        }
      }
    }
    this.moving = false;
    for (const f of this.list) if (!f.still) { this.drop(f, dt); this.moving = true; }
  }

  private readonly j = { x: 0, y: 0, z: 0 };
  private readonly at = { x: 0, y: 0, z: 0 };
  private fell(p: Post, close: number, nx: number, nz: number, x: number, z: number, k: readonly [number, number, number]): void {
    const { car, j, at } = this, loss = Math.min(close * 0.7, (k[1] * C.mass) / car.spec.mass), s = Math.hypot(car.vel.x, car.vel.z), ux = car.vel.x / s, uz = car.vel.z / s;
    if (this.list.length >= C.most) this.restore(0);
    this.physics.fell(p);
    // Валится по ходу машины, немного в сторону от борта.
    const fx = ux * 0.8 + nx * 0.2, fz = uz * 0.8 + nz * 0.2, l = Math.hypot(fx, fz) || 1, light = k[2] < 1.2;
    this.list.push({ id: p.id, kind: p.kind, x: p.x, y: p.y, z: p.z, yaw: p.yaw, dx: fx / l, dz: fz / l, off: 0, up: 0, v: close * (light ? C.toss * 1.5 : C.toss * 0.35), vy: light ? close * 0.16 : 0, tilt: 0.04, w: (close * (light ? 0.45 : 0.9)) / Math.max(1, k[2] * 0.75), still: false });
    const m = car.spec.mass * loss; j.x = -nx * m; j.y = 0; j.z = -nz * m; at.x = x; at.y = car.pos.y; at.z = z;
    car.body.applyImpulseAtPoint(j, at, true);
    this.clang = Math.max(this.clang, Math.min(1, close / 22) * (light ? 0.4 : 1)); this.version++;
  }

  private drop(f: Fallen, dt: number): void {
    const h = C.kinds[f.kind]![2], flat = Math.PI / 2 - 0.05 / h;
    f.off += f.v * dt; f.v = Math.max(0, f.v - C.grip * dt * (f.up > 0.02 ? 0.1 : 1));
    f.vy -= G * dt; f.up += f.vy * dt; if (f.up < 0) { f.up = 0; f.vy = f.vy < -1 ? -f.vy * C.bounce : 0; }
    f.w += ((1.5 * G) / h) * Math.sin(f.tilt) * dt; f.tilt += f.w * dt;
    if (f.tilt > flat) { f.tilt = flat; f.w = f.w > 0.35 ? -f.w * C.bounce : 0; }
    if (f.v === 0 && f.up === 0 && f.w === 0 && f.tilt >= flat - 0.01) f.still = true;
  }

  /** Далеко позади предмет ставят заново. */
  tidy(x: number, z: number): void {
    for (let i = this.list.length - 1; i >= 0; i--) { const f = this.list[i]!; if (Math.hypot(f.x - x, f.z - z) > C.back) this.restore(i); }
  }
  private restore(i: number): void { const f = this.list[i]!; this.physics.raise(f.id); this.list.splice(i, 1); this.version++; }
  has(id: number): boolean { for (const f of this.list) if (f.id === id) return true; return false; }
}
export { SIGNAL };
