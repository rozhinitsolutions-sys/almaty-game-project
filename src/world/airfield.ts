import type { Airfield } from './regionFormat';

export interface Parked { x: number; z: number; yaw: number }

/** Чужие самолёты на стоянках: носом от полосы, не теснее размаха крыла. */
export function parkedLiners(a: Airfield): Parked[] {
  const r = a.runways[0], out: Parked[] = [];
  if (!r) return out;
  const len = Math.hypot(r.bx - r.ax, r.bz - r.az), tx = (r.bx - r.ax) / len, tz = (r.bz - r.az) / len;
  for (const s of a.stands) {
    if (out.some((o) => Math.hypot(o.x - s.x, o.z - s.z) < 44)) continue;
    const side = Math.sign((s.x - r.ax) * -tz + (s.z - r.az) * tx) || 1;
    out.push({ x: s.x, z: s.z, yaw: Math.atan2(-tz * side, tx * side) });
  }
  return out;
}
