import type { DriveInput } from '../../src/sim/car';
import type { Simulation } from '../../src/sim/simulation';
import type { GraphEdge } from '../../src/world/format';

export interface Trouble { x: number; z: number; kind: 'stuck' | 'fell' | 'slow'; name: string; width: number; info: string }
export interface DriveReport { km: number; edges: number; troubles: Trouble[]; worstFall: number }

const len = (e: GraphEdge) => { let s = 0; for (let i = 2; i < e.line.length; i += 2) s += Math.hypot(e.line[i]! - e.line[i - 2]!, e.line[i + 1]! - e.line[i - 1]!); return s; };

/** Высота дороги, идущей в эту сторону: на развязке в два этажа это не всегда верхний. */
function roadAt(model: Simulation['model'], x: number, z: number, dx: number, dz: number): number {
  return model.kind === 'city' ? model.roadAt(x, z, Math.atan2(dx, dz)) : model.heightAt(x, z);
}

/** Точки пути с шагом 1 м, сдвинутые в свою полосу. */
function path(e: GraphEdge, reverse: boolean): number[] {
  const l = e.line;
  const pts: number[] = [];
  for (let i = 0; i < l.length; i += 2) { const k = reverse ? l.length - 2 - i : i; pts.push(l[k]!, l[k + 1]!); }
  const side = e.oneway || e.width < 6 ? 0 : e.width / 4;
  const out: number[] = [];
  for (let i = 2; i < pts.length; i += 2) {
    const [ax, az, bx, bz] = [pts[i - 2]!, pts[i - 1]!, pts[i]!, pts[i + 1]!];
    const d = Math.hypot(bx - ax, bz - az) || 1;
    const [tx, tz] = [(bx - ax) / d, (bz - az) / d];
    for (let s = 0; s < d; s++) {
      const x = ax + tx * s - tz * side, z = az + tz * s + tx * side;
      // Совпавшие точки остановили бы поиск ближайшей.
      if (out.length && Math.hypot(x - out[out.length - 2]!, z - out[out.length - 1]!) < 0.4) continue;
      out.push(x, z);
    }
  }
  return out;
}

/** Проезжает цепочки рёбер, сворачивая на ещё не пройденные. Застрял или провалился — записывает место. */
export async function driveAll(sim: Simulation, edges: readonly GraphEdge[], speed: number, load: (x: number, z: number) => Promise<void>, each?: () => void): Promise<DriveReport> {
  const report: DriveReport = { km: 0, edges: 0, troubles: [], worstFall: 0 };
  const at = new Map<number, number[]>();
  edges.forEach((e, i) => { for (const n of [e.a, e.b]) (at.get(n) ?? at.set(n, []).get(n)!).push(i); });
  const done = new Set<number>();
  const input: DriveInput = { throttle: 0, brake: 0, steer: 0, handbrake: false };
  const { car, model } = sim;
  for (let first = 0; first < edges.length; first++) {
    if (done.has(first)) continue;
    let e = edges[first]!;
    let id = first;
    let reverse = false;
    let pts = path(e, false);
    let fresh = true;
    for (;;) {
      done.add(id);
      report.edges++;
      report.km += len(e) / 1000;
      if (fresh) {
        const k = Math.min(pts.length - 2, 6);
        await load(pts[0]!, pts[1]!);
        car.teleport({ x: pts[0]!, z: pts[1]!, y: roadAt(model, pts[0]!, pts[1]!, pts[k]! - pts[0]!, pts[k + 1]! - pts[1]!), yaw: Math.atan2(pts[k]! - pts[0]!, pts[k + 1]! - pts[1]!) });
        fresh = false;
      }
      // Следующее ребро выбираем заранее: цель может быть уже за перекрёстком.
      const node: number = reverse ? e.a : e.b;
      const next = (at.get(node) ?? []).find((i) => !done.has(i) && (!edges[i]!.oneway || edges[i]!.a === node));
      const nextPts = next === undefined ? [] : path(edges[next]!, edges[next]!.a !== node);
      const route = [...pts, ...nextPts.slice(0, 24)];
      let i = 0, ox = car.pos.x, oz = car.pos.z, still = 0, steps = 0, bad = false, back = 0, tries = 0;
      while (i < pts.length - 2) {
        const { x, y, z } = car.pos;
        const gap = (k: number) => Math.hypot(route[k]! - x, route[k + 1]! - z);
        while (i < route.length - 2 && (gap(i) > gap(i + 2) || gap(i) < 1.2)) i += 2;
        // На развороте ближайшая точка остаётся за спиной: пройденной считается и она.
        const bx = route[i]! - x, bz = route[i + 1]! - z;
        if (i < route.length - 2 && gap(i) < 6 && bx * Math.sin(car.yaw) + bz * Math.cos(car.yaw) < -1.5) i += 2;
        const look = Math.min(route.length - 2, i + 2 * Math.round(2.6 + car.speed * 0.38));
        const dx = route[look]! - x, dz = route[look + 1]! - z;
        let a = Math.atan2(dx, dz) - car.yaw;
        a = Math.atan2(Math.sin(a), Math.cos(a));
        input.steer = Math.max(-1, Math.min(1, a * 2.6));
        // Перед крутым поворотом сбрасываем скорость заранее.
        let bend = 0;
        for (let k = i + 4; k < Math.min(route.length - 3, i + 2 * Math.round(5 + car.speed * 1.4)); k += 2) {
          const t = Math.atan2(route[k + 2]! - route[k]!, route[k + 3]! - route[k + 1]!) - car.yaw;
          bend = Math.max(bend, Math.abs(Math.atan2(Math.sin(t), Math.cos(t))));
        }
        const want = Math.min(speed * Math.max(0.3, 1 - Math.abs(a) * 1.3), bend > 0.7 ? 4.2 : bend > 0.35 ? 7.5 : speed);
        input.throttle = car.vx < want ? Math.min(1, (want - car.vx) * 0.5 + 0.1) : 0;
        input.brake = car.vx > want + 1.5 ? 0.5 : 0;
        // Упёрся на повороте: сдать назад, как сделал бы водитель. Зажало между машинами — назад по прямой.
        if (back > 0) { back--; input.throttle = 0; input.brake = 1; input.steer = tries % 2 ? -Math.sign(a) : 0; }
        sim.step(input);
        each?.();
        steps++;
        if (steps % 30 === 0) await load(x, z);
        const fall = model.heightAt(x, z, y) - y;
        report.worstFall = Math.max(report.worstFall, fall);
        const trouble = (kind: Trouble['kind']) => { report.troubles.push({ x: Math.round(x), z: Math.round(z), kind, name: e.name, width: e.width, info: `v ${car.speed.toFixed(1)} yaw ${car.yaw.toFixed(2)} a ${a.toFixed(2)} i ${i}/${pts.length} next ${next} ${car.wheels.map((w) => w.surface + (w.grounded ? '' : '^')).join(',')} up ${car.upright.toFixed(2)}` }); bad = true; };
        if (fall > 0.6) { trouble('fell'); break; }
        if (steps % 60 === 0) {
          still = Math.hypot(x - ox, z - oz) < 0.4 ? still + 1 : 0;
          ox = x; oz = z;
          if (still >= 2) {
            if (++tries > 3) { trouble('stuck'); break; }
            back = 100;
            still = 0;
          }
        }
        if (steps > (pts.length / 2 / speed) * 60 * 6 + 900) { trouble('slow'); break; }
      }
      if (next === undefined || bad) break;
      e = edges[next]!;
      id = next;
      reverse = e.a !== node;
      pts = nextPts;
      if (pts.length < 4) break;
    }
  }
  return report;
}
