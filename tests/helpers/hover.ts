import type { Heli } from '../../src/sim/heli';
import type { FlyInput } from '../../src/sim/plane';
import { clamp, wrapAngle } from '../../src/world/math';

/** Робот ведёт машину к точке и зависает над ней на высоте y. */
export function steer(h: Heli, fly: FlyInput, x: number, z: number, y: number): number {
  const dx = x - h.pos.x, dz = z - h.pos.z, d = Math.hypot(dx, dz), s = Math.sin(h.yaw), c = Math.cos(h.yaw);
  const want = Math.min(38, d * 0.3), wx = d > 0.5 ? (dx / d) * want : 0, wz = d > 0.5 ? (dz / d) * want : 0, ex = wx - h.vel.x, ez = wz - h.vel.z;
  // Нос вниз (−) даёт ход вперёд, крен влево (+) — влево.
  fly.pitch = clamp(-(ex * s + ez * c) * 0.16, -1, 1); fly.roll = clamp((ex * c - ez * s) * 0.16, -1, 1);
  if (Math.abs(fly.pitch) < 0.06) fly.pitch = 0.051; if (Math.abs(fly.roll) < 0.06) fly.roll = 0.051;
  fly.yaw = d > 25 ? clamp(wrapAngle(Math.atan2(dx, dz) - h.yaw) * 1.2, -1, 1) : 0;
  fly.lever = clamp((y - h.pos.y) * 0.25, -1, 1);
  return d;
}
