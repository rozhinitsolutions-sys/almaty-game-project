import { CAR, type FriendState, HELI, packState } from '../../src/sim/friends';
import type { Simulation } from '../../src/sim/simulation';

/** Рассказ игрока from для игрока to: то же, что уходит по сети. */
export function tell(from: Simulation, to: Simulation, id: string, j: number, now: number): void {
  const { car, heli } = from, air = from.mode === 'heli', b = air ? heli! : null, p = car.pos, r = car.rot, v = car.vel;
  const s = { t: now, j, name: id, woman: false, mode: air ? HELI : CAR, car: 'cab', paint: 0xffffff, flags: 0, pose: Float32Array.of(p.x, p.y, p.z, r.x, r.y, r.z, r.w, v.x, v.y, v.z, 0, 0), body: b ? Float32Array.of(b.pos.x, b.pos.y, b.pos.z, b.rot.x, b.rot.y, b.rot.z, b.rot.w, 1) : new Float32Array(8), said: 0, phrase: 0, best: 0, hours: 12, rain: 0, race: null, host: 0, seat: 0, wear: 0, call: from.calls!.shared } as FriendState;
  to.friends.hear(id, JSON.parse(JSON.stringify(packState(s))), now);
}
