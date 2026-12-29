import { People } from '../../src/sim/people';
import { makeObstacle, Traffic, type Vehicle } from '../../src/sim/traffic';
import type { Net } from '../../src/world/net';

const reach = (a: Vehicle, b: Vehicle): boolean => {
  const s = Math.sin(a.yaw), c = Math.cos(a.yaw), dx = b.x - a.x, dz = b.z - a.z, C = Math.abs(Math.cos(b.yaw - a.yaw)), S = Math.abs(Math.sin(b.yaw - a.yaw));
  return Math.abs(dx * s + dz * c) < a.half + b.half * C + b.wide * S - 0.3 && Math.abs(dx * c - dz * s) < a.wide + b.wide * C + b.half * S - 0.3;
};

export interface LiveReport { cars: number; kmh: number; longestWait: number; jammed: number; recycled: number; overlaps: number; people: number; runOver: number; onCrossing: number; ranRed: number; notes: string[]; ms: number }

/** Живёт minutes минут вокруг точки, которая может ехать, и считает всё, что пошло не так. */
export function liveFor(net: Net, minutes: number, at: (t: number) => { x: number; z: number }, seed = 3): LiveReport {
  const traffic = new Traffic(net, () => 0, seed), people = new People(net, traffic, () => 0, 0.12, seed + 6), none = makeObstacle();
  const eye = { ...at(0), dx: 0, dz: 1 };
  traffic.fill(eye); people.fill(eye);
  const r: LiveReport = { cars: 0, kmh: 0, longestWait: 0, jammed: 0, recycled: 0, overlaps: 0, people: 0, runOver: 0, onCrossing: 0, ranRed: 0, notes: [], ms: 0 };
  const note = (s: string) => { if (r.notes.length < 6) r.notes.push(s); };
  const lane = new Map<number, number>(), start = performance.now();
  let dist = 0, seen = 0, samples = 0;
  for (let i = 0; i < minutes * 3600; i++) {
    const p = at(i / 60);
    eye.x = p.x; eye.z = p.z;
    traffic.update(1 / 60, eye); people.update(1 / 60, eye, none);
    // Кто въехал на перекрёсток на красный.
    for (const c of traffic.cars) {
      if (!c.on) { lane.delete(c.id); continue; }
      // Нос пересёк стоп-линию.
      const rest = c.path < net.laneTotal ? net.paths[c.path]!.len - c.s - c.half : -1, was = lane.get(c.id);
      if (was !== undefined && was > -1.5 && rest <= -1.5 && c.path < net.laneTotal && c.turn >= 0) { const t = net.data.turns[c.turn]!; if (net.light(t.j, t.phase, traffic.time) === 'red') { r.ranRed++; note(`на красный ${c.x.toFixed(0)},${c.z.toFixed(0)} t${traffic.time.toFixed(0)}`); } }
      lane.set(c.id, rest);
    }
    if (i % 60) continue;
    samples++;
    const on = traffic.cars.filter((c) => c.on);
    seen += on.length;
    for (const c of on) { dist += c.v; r.longestWait = Math.max(r.longestWait, c.stuck); }
    for (let a = 0; a < on.length; a++) for (let b = a + 1; b < on.length; b++) if (Math.hypot(on[a]!.x - on[b]!.x, on[a]!.z - on[b]!.z) < 6 && reach(on[a]!, on[b]!) && reach(on[b]!, on[a]!)) { r.overlaps++; note(`наложение ${on[a]!.x.toFixed(0)},${on[a]!.z.toFixed(0)} пути ${on[a]!.path}/${on[b]!.path} t${traffic.time.toFixed(0)}`); }
    for (const q of people.list) if (q.on) {
      r.people++;
      if (q.state === 1 || !net.data.walks[q.walk]!.cross) continue;
      r.onCrossing++;
      for (const c of on) { const dx = q.x - c.x, dz = q.z - c.z, s = Math.sin(c.yaw), k = Math.cos(c.yaw); if (c.v > 1 && Math.abs(dx * s + dz * k) < c.half + 0.2 && Math.abs(dx * k - dz * s) < c.wide + 0.15) { r.runOver++; note(`наезд ${q.x.toFixed(0)},${q.z.toFixed(0)} путь ${c.path} t${traffic.time.toFixed(0)}`); } }
    }
  }
  for (const c of traffic.cars) if (c.on && c.stuck > 75) { r.jammed++; note(`стоит ${c.x.toFixed(0)},${c.z.toFixed(0)} ${c.stuck.toFixed(0)} с`); }
  r.cars = seen / samples; r.kmh = (dist / Math.max(1, seen)) * 3.6; r.people /= samples; r.onCrossing /= samples; r.recycled = traffic.recycled; r.ms = performance.now() - start;
  return r;
}
export const line = (name: string, r: LiveReport): string => `${name}: машин ${r.cars.toFixed(0)}, ${r.kmh.toFixed(0)} км/ч, дольше всех стояла ${r.longestWait.toFixed(0)} с, стоят в конце ${r.jammed}, убрано ${r.recycled}, наложений ${r.overlaps}, на красный ${r.ranRed}, людей ${r.people.toFixed(0)}, на переходах ${r.onCrossing.toFixed(1)}, наездов ${r.runOver}, ${(r.ms / 1000).toFixed(0)} с\n  ${r.notes.join('\n  ')}`;
