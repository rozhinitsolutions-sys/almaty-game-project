// Строит сеть движения поверх графа дорог. Вызывается из build-map.ts.
import type { CityGraph } from '../src/world/format.ts';
import { laneCount, type NetData, type NetJunction, type NetLane, type NetSignal, type NetTurn, type NetWalk, type Overlap } from '../src/world/net.ts';
import { along, boxOf, lineLength, Near, slice, within, type Box, type Pt } from './geo.ts';

export interface WalkLine { id: string; line: Pt[]; width: number; sub: string | null; nodes: { t: number; id: string }[] }
export interface NetInput {
  graph: CityGraph;
  /** Номера исходных отрезков для запретов поворота, по рёбрам графа. */
  segments: string[];
  banned: [string, string][];
  walks: WalkLine[];
  signals: Pt[];
  signalCrossings: Pt[];
  /** Дальше этой границы машины и люди не ходят. */
  bounds: Box;
  onRoad(x: number, z: number): boolean;
  onStreet(x: number, z: number): boolean;
  blocked(x: number, z: number): boolean;
  /** Два этажа в этой точке. */
  split(x: number, z: number): boolean;
  /** Идёт ли путь по мосту или тоннелю, а не по земле. */
  follows(p: readonly number[]): boolean;
  pushOff(x: number, z: number): Pt;
  settle(x: number, z: number): Pt | null;
  log(...a: unknown[]): void;
}

interface Link { a: number; b: number; line: Pt[]; width: number; oneway: boolean; rank: number; name: string; segA: string; segB: string; trimA: number; trimB: number; lanes: number[]; tall?: boolean; back: number[]; dead?: boolean }
const V = [15, 14.5, 12.5, 9.5];
const r2 = (v: number) => Math.round(v * 100) / 100;
const flat = (l: readonly Pt[]) => l.flatMap(([x, z]) => [r2(x), r2(z)]);
const rev = (l: readonly Pt[]): Pt[] => [...l].reverse();
const wrap = (a: number) => Math.atan2(Math.sin(a), Math.cos(a));

/** Точки с равным шагом. */
function even(l: readonly Pt[], step: number): Pt[] {
  const len = lineLength(l), n = Math.max(1, Math.round(len / step));
  return Array.from({ length: n + 1 }, (_, i) => { const p = along(l, (len * i) / n); return [p.x, p.z] as Pt; });
}
/** Сглаживает изломы, концы остаются на месте. */
function smooth(l: readonly Pt[], step: number, rounds: number): Pt[] {
  let p = even(l, step);
  for (let r = 0; r < rounds; r++) p = p.map((q, i) => (i === 0 || i === p.length - 1 ? q : [(p[i - 1]![0] + q[0] * 2 + p[i + 1]![0]) / 4, (p[i - 1]![1] + q[1] * 2 + p[i + 1]![1]) / 4]));
  return p;
}
/** Сдвиг ломаной вправо по ходу. */
function shift(l: readonly Pt[], right: number): Pt[] {
  return l.map((p, i) => {
    const a = l[Math.max(0, i - 1)]!, b = l[Math.min(l.length - 1, i + 1)]!;
    const d = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1;
    return [p[0] - ((b[1] - a[1]) / d) * right, p[1] + ((b[0] - a[0]) / d) * right];
  });
}
/** Убирает точки, лежащие на прямой с точностью до eps. */
function simplify(l: readonly Pt[], eps = 0.03): Pt[] {
  const keep = new Uint8Array(l.length);
  keep[0] = keep[l.length - 1] = 1;
  const go = (a: number, b: number) => {
    let worst = eps, at = -1;
    const [ax, az] = l[a]!, ex = l[b]![0] - ax, ez = l[b]![1] - az, len = Math.hypot(ex, ez) || 1;
    for (let i = a + 1; i < b; i++) { const d = Math.abs((l[i]![0] - ax) * ez - (l[i]![1] - az) * ex) / len; if (d > worst) { worst = d; at = i; } }
    if (at > 0) { keep[at] = 1; go(a, at); go(at, b); }
  };
  go(0, l.length - 1);
  return l.filter((_, i) => keep[i]);
}
function toLine(l: readonly Pt[], x: number, z: number): { d: number; s: number } {
  let best = { d: Infinity, s: 0 }, s = 0;
  for (let i = 1; i < l.length; i++) {
    const [ax, az] = l[i - 1]!, ex = l[i]![0] - ax, ez = l[i]![1] - az, len = Math.hypot(ex, ez);
    const t = len ? Math.min(1, Math.max(0, ((x - ax) * ex + (z - az) * ez) / (len * len))) : 0;
    const d = Math.hypot(ax + ex * t - x, az + ez * t - z);
    if (d < best.d) best = { d, s: s + t * len };
    s += len;
  }
  return best;
}
/** Все пересечения двух ломаных: расстояние по первой и по второй. */
function meets(a: readonly Pt[], b: readonly Pt[]): [number, number][] {
  const out: [number, number][] = [];
  let sa = 0;
  for (let i = 1; i < a.length; i++) {
    const [ax, az] = a[i - 1]!, ux = a[i]![0] - ax, uz = a[i]![1] - az, la = Math.hypot(ux, uz);
    let sb = 0;
    for (let k = 1; k < b.length; k++) {
      const [bx, bz] = b[k - 1]!, vx = b[k]![0] - bx, vz = b[k]![1] - bz, lb = Math.hypot(vx, vz);
      const c = ux * vz - uz * vx;
      if (Math.abs(c) > 1e-9) {
        const t = ((bx - ax) * vz - (bz - az) * vx) / c, q = ((bx - ax) * uz - (bz - az) * ux) / c;
        if (t >= 0 && t < 1 && q >= 0 && q < 1) out.push([sa + t * la, sb + q * lb]);
      }
      sb += lb;
    }
    sa += la;
  }
  return out;
}

export function buildNet(o: NetInput): NetData {
  const { graph, log, split } = o;
  const N = graph.nodes.length / 2;
  /** Узлы на краю карты: здесь улица обрывается, машины уезжают и приезжают. */
  const border: Pt[] = [];
  const at = (n: number): Pt => (n < N ? [graph.nodes[n * 2]!, graph.nodes[n * 2 + 1]!] : border[n - N]!);
  const isBorder = (n: number) => n >= N;
  // ── Улицы без дворовых проездов, сжатые через узлы, где ничего не ветвится ──
  let links: Link[] = [];
  graph.edges.forEach((e, i) => {
    if (e.rank > 3) return;
    let line: Pt[] = [];
    for (let k = 0; k < e.line.length; k += 2) line.push([e.line[k]!, e.line[k + 1]!]);
    let [a, b] = [e.a, e.b];
    const out = (p: { x: number; z: number }) => !within(o.bounds, p.x, p.z);
    const len = lineLength(line);
    const [outA, outB] = [out(along(line, 0)), out(along(line, len))];
    if (outA && outB) return;
    if (outA || outB) {
      let d = outA ? len : 0;
      while (!out(along(line, d))) d += outA ? -0.5 : 0.5;
      line = outA ? slice(line, d / len, 1) : slice(line, 0, d / len);
      if (line.length < 2 || lineLength(line) < 1) return;
      border.push(outA ? line[0]! : line[line.length - 1]!);
      if (outA) a = N + border.length - 1; else b = N + border.length - 1;
    }
    links.push({ a, b, line, width: e.width, oneway: e.oneway === 1, rank: e.rank, name: e.name, segA: o.segments[i]!, segB: o.segments[i]!, trimA: 0, trimB: 0, lanes: [], back: [] });
  });
  for (let changed = true; changed;) {
    changed = false;
    const use = new Map<number, Link[]>();
    for (const l of links) for (const n of [l.a, l.b]) (use.get(n) ?? use.set(n, []).get(n)!).push(l);
    for (const [n, list] of use) {
      if (list.length !== 2 || list[0] === list[1] || list.some((l) => l.dead)) continue;
      let [p, q] = list as [Link, Link];
      if (p.oneway !== q.oneway || laneCount(p.width, p.oneway) !== laneCount(q.width, q.oneway) || Math.abs(p.width - q.width) > 1.1) continue;
      if (p.oneway) { if (p.a === n) [p, q] = [q, p]; if (p.b !== n || q.a !== n) continue; }
      const L1 = p.b === n ? p.line : rev(p.line), L2 = q.a === n ? q.line : rev(q.line);
      const start = p.b === n ? p.a : p.b, end = q.a === n ? q.b : q.a;
      if (start === end) continue;
      const m: Link = { ...p, a: start, b: end, line: [...L1, ...L2.slice(1)], rank: Math.min(p.rank, q.rank), segA: p.b === n ? p.segA : p.segB, segB: q.a === n ? q.segB : q.segA, name: p.name || q.name };
      p.dead = q.dead = true;
      links.push(m);
      changed = true;
    }
    links = links.filter((l) => !l.dead);
  }
  // ── Перекрёсток: близкие узлы вместе, иначе у широкой улицы их было бы четыре ──
  const M = N + border.length;
  const parent = Array.from({ length: M }, (_, i) => i);
  const find = (i: number): number => { while (parent[i] !== i) i = parent[i] = parent[parent[i]!]!; return i; };
  const used = new Set(links.flatMap((l) => [l.a, l.b]));
  const members = new Map<number, number[]>([...used].map((n) => [n, [n]]));
  const unite = (a: number, b: number) => { const [p, q] = [find(a), find(b)]; if (p === q) return; parent[p] = q; members.get(q)!.push(...members.get(p)!); members.delete(p); };
  const span = (r: number, q: number) => { const p = [...members.get(r)!, ...members.get(q)!].map(at); let m = 0; for (const a of p) for (const b of p) m = Math.max(m, Math.hypot(a[0] - b[0], a[1] - b[1])); return m; };
  const degree = new Map<number, number>();
  for (const l of links) for (const n of [l.a, l.b]) degree.set(n, (degree.get(n) ?? 0) + 1);
  const joins = (l: Link) => l.a !== l.b && find(l.a) !== find(l.b);
  for (const l of [...links].sort((a, b) => lineLength(a.line) - lineLength(b.line))) {
    if (lineLength(l.line) < 27 && joins(l) && degree.get(l.a)! > 1 && degree.get(l.b)! > 1 && span(find(l.a), find(l.b)) < 52) unite(l.a, l.b);
  }
  // ── Стоп-линии: до края пересекаемой улицы и до зебры ──
  const zebras = new Near<Pt[]>();
  for (const w of o.walks) zebras.add(boxOf(w.line), w.line);
  /** Улицы, сходящиеся в перекрёстке. */
  let meet = new Map<number, Set<Link>>();
  const gather = () => { meet = new Map(); for (const l of links) for (const n of [find(l.a), find(l.b)]) (meet.get(n) ?? meet.set(n, new Set()).get(n)!).add(l); };
  const heading = (l: readonly Pt[], from: number): [number, number] => { const p = along(l, Math.min(from, lineLength(l) * 0.5)); return [p.tx, p.tz]; };
  /** Полосы улицы, если смотреть от перекрёстка c: смещение вправо и направление. */
  const spread = (l: Link, c: number): { x: number; out: boolean }[] => {
    const total = laneCount(l.width, l.oneway), lw = l.width / total, starts = find(l.a) === c;
    if (l.oneway) return Array.from({ length: total }, (_, i) => ({ x: ((i + 0.5) * lw - l.width / 2) * (starts ? 1 : -1), out: starts }));
    return Array.from({ length: total }, (_, i) => (i < total / 2 ? { x: (i + 0.5) * lw, out: true } : { x: -(i - total / 2 + 0.5) * lw, out: false }));
  };
  const trim = (l: Link, end: 'a' | 'b'): number => {
    const own = end === 'a' ? l.line : rev(l.line);
    const c = find(end === 'a' ? l.a : l.b);
    const len = lineLength(own);
    const [hx, hz] = heading(own, 6);
    // Чистый съезд с дороги или выезд на неё: полосы расходятся долго и плавно. На обычном перекрёстке хватает короткого отгона.
    const ramp = [...meet.get(c)!].every((k) => k.oneway);
    let cut = 1.5;
    for (const k of meet.get(c)!) {
      if (k === l) continue;
      const inner = find(k.a) === c && find(k.b) === c;
      const away = find(k.a) === c ? k.line : rev(k.line);
      const arm = inner ? k.line : slice(away, 0, Math.min(1, 45 / lineLength(k.line)));
      if (!inner) {
        // Съезд отходит под острым углом: пока полосы не разошлись, это ещё перекрёсток.
        const [ax, az] = heading(own, 25), [bx, bz] = heading(away, 25), [nx, nz] = heading(away, 6);
        if (ax * bx + az * bz > 0.86 || (hx * nx + hz * nz > 0 && Math.abs(hx * nz - hz * nx) < 0.42)) {
          const side = slice(away, 0, Math.min(1, 150 / lineLength(k.line))), mine = spread(l, c), other = spread(k, c).map((q) => ({ ...q, line: shift(side, q.x) }));
          // Со встречной полосой нельзя наложиться и на метр, попутные вольются друг за другом.
          for (const [against, most, near] of [[true, 62, 2.25], [false, ramp ? 115 : 13, 2.6]] as const) {
            const pairs = mine.flatMap((m) => other.filter((q) => (q.out !== m.out) === against).map((q) => [m.x, q.line] as const));
            let d = 0;
            for (const limit = Math.min(most, len * (against ? 0.9 : 0.45)); d < limit; d += 1) { const p = along(own, d); if (!pairs.some(([x, line]) => toLine(line, p.x - p.tz * x, p.z + p.tx * x).d < near)) break; }
            // Дублёр, который так и не отошёл, не повод сдвигать стоп-линию.
            if (d < most - 1 || !against) cut = Math.max(cut, d);
          }
          continue;
        }
      }
      const [kx, kz] = heading(arm, 6);
      if (Math.abs(hx * kz - hz * kx) < 0.42) continue;
      for (let d = 0; d < Math.min(42, len); d += 0.5) {
        const p = along(own, d);
        for (const s of [-0.5, 0, 0.5]) if (toLine(arm, p.x - p.tz * s * l.width, p.z + p.tx * s * l.width).d < k.width / 2 + 0.5) cut = Math.max(cut, d + 3);
      }
    }
    const lead = slice(own, 0, Math.min(1, (cut + 12) / len));
    for (const z of zebras.query(boxOf(lead))) for (const [s] of meets(lead, z)) if (s < cut + 9 && !(l.tall ??= o.follows(flat(l.line)))) cut = Math.max(cut, s + 3.1);
    return cut;
  };
  for (let round = 0; round < 8; round++) {
    let merged = 0;
    gather();
    for (const l of links) {
      if (find(l.a) === find(l.b)) continue;
      if (!meet.has(find(l.a)) || !meet.has(find(l.b))) { merged++; continue; }
      l.trimA = trim(l, 'a');
      l.trimB = trim(l, 'b');
      if (lineLength(l.line) - l.trimA - l.trimB < 22 && degree.get(l.a)! > 1 && degree.get(l.b)! > 1) { const [p, q] = [find(l.a), find(l.b)]; unite(p, q); for (const k of meet.get(p)!) meet.get(q)!.add(k); merged++; }
    }
    if (!merged) break;
  }
  const outer = links.filter((l) => find(l.a) !== find(l.b) && lineLength(l.line) - l.trimA - l.trimB > 4);
  const inner = links.filter((l) => find(l.a) === find(l.b));

  // ── Полосы ──
  const lanes: (NetLane & { link: Link; k: number; n: number; from: number; dead?: boolean })[] = [];
  for (const l of outer) {
    const len = lineLength(l.line);
    const mid = smooth(slice(l.line, l.trimA / len, 1 - l.trimB / len), 2, 2);
    const total = laneCount(l.width, l.oneway), lw = l.width / total;
    const make = (line: Pt[], n: number, off: (i: number) => number, from: number, to: number, list: number[]) => {
      const first = lanes.length;
      for (let i = 0; i < n; i++) {
        list.push(lanes.length);
        const x = off(i);
        lanes.push({ p: flat(simplify(shift(line, x))), v: l.width < 6.5 && l.rank === 3 ? 6 : V[l.rank]!, j: to, from, next: [], l: i > 0 ? first + i - 1 : -1, r: i < n - 1 ? first + i + 1 : -1, rank: l.rank, roomL: r2(l.width / 2 + x), roomR: r2(l.width / 2 - x), oneway: l.oneway ? 1 : 0, link: l, k: i, n });
      }
    };
    if (l.oneway) make(mid, total, (i) => (i + 0.5) * lw - l.width / 2, find(l.a), find(l.b), l.lanes);
    else {
      make(mid, total / 2, (i) => (i + 0.5) * lw, find(l.a), find(l.b), l.lanes);
      make(rev(mid), total / 2, (i) => (i + 0.5) * lw, find(l.b), find(l.a), l.back);
    }
  }

  // ── Траектории через перекрёстки ──
  type Arm = { link: Link; node: number; lanes: number[]; seg: string; h: number };
  const into = new Map<number, Arm[]>(), outOf = new Map<number, Arm[]>();
  const put = (m: Map<number, Arm[]>, c: number, a: Arm) => (m.get(c) ?? m.set(c, []).get(c)!).push(a);
  const yawAt = (lane: number, end: boolean) => { const p = lanes[lane]!.p, n = p.length; return end ? Math.atan2(p[n - 2]! - p[n - 4]!, p[n - 1]! - p[n - 3]!) : Math.atan2(p[2]! - p[0]!, p[3]! - p[1]!); };
  for (const l of outer) {
    put(into, find(l.b), { link: l, node: l.b, lanes: l.lanes, seg: l.segB, h: yawAt(l.lanes[0]!, true) });
    put(outOf, find(l.a), { link: l, node: l.a, lanes: l.lanes, seg: l.segA, h: yawAt(l.lanes[0]!, false) });
    if (l.back.length) {
      put(into, find(l.a), { link: l, node: l.a, lanes: l.back, seg: l.segA, h: yawAt(l.back[0]!, true) });
      put(outOf, find(l.b), { link: l, node: l.b, lanes: l.back, seg: l.segB, h: yawAt(l.back[0]!, false) });
    }
  }
  const step = new Map<number, { to: number; link: Link; line: Pt[] }[]>();
  for (const l of inner) {
    (step.get(l.a) ?? step.set(l.a, []).get(l.a)!).push({ to: l.b, link: l, line: l.line });
    if (!l.oneway) (step.get(l.b) ?? step.set(l.b, []).get(l.b)!).push({ to: l.a, link: l, line: rev(l.line) });
  }
  /** Кратчайший путь внутри перекрёстка по разрешённым направлениям. */
  const through = (a: number, b: number): Pt[] | null => {
    const best = new Map<number, { d: number; line: Pt[] }>([[a, { d: 0, line: [at(a)] }]]);
    const queue = [a];
    while (queue.length) {
      queue.sort((x, y) => best.get(x)!.d - best.get(y)!.d);
      const n = queue.shift()!;
      if (n === b) return best.get(n)!.line;
      for (const s of step.get(n) ?? []) {
        const d = best.get(n)!.d + lineLength(s.line);
        if (d < (best.get(s.to)?.d ?? 90)) { best.set(s.to, { d, line: [...best.get(n)!.line, ...s.line.slice(1)] }); queue.push(s.to); }
      }
    }
    return null;
  };
  const rings = new Set<number>();
  const pairs = new Set(inner.filter((l) => l.oneway).map((l) => `${l.a}>${l.b}`));
  for (const l of inner) if (l.oneway && l.a !== l.b && pairs.has(`${l.b}>${l.a}`)) rings.add(find(l.a));
  const banned = new Set(o.banned.map(([a, b]) => `${a}>${b}`));
  const curve = (a: readonly number[], b: readonly number[], via: Pt[] | null): Pt[] => {
    const n = a.length;
    const p0: Pt = [a[n - 2]!, a[n - 1]!], p3: Pt = [b[0]!, b[1]!];
    const unit = (x: number, z: number): Pt => { const d = Math.hypot(x, z) || 1; return [x / d, z / d]; };
    const t0 = unit(p0[0] - a[n - 4]!, p0[1] - a[n - 3]!), t3 = unit(b[2]! - p3[0], b[3]! - p3[1]);
    if (via) return smooth([p0, ...via.filter((q) => Math.hypot(q[0] - p0[0], q[1] - p0[1]) > 5 && Math.hypot(q[0] - p3[0], q[1] - p3[1]) > 5), p3], 1, 14);
    const dx = p3[0] - p0[0], dz = p3[1] - p0[1], c = t0[0] * t3[1] - t0[1] * t3[0];
    const bez = (q0: Pt, c1: Pt, c2: Pt, q3: Pt) => Array.from({ length: 21 }, (_, i) => { const t = i / 20, u = 1 - t; return [0, 1].map((k) => u * u * u * q0[k]! + 3 * u * u * t * c1[k]! + 3 * u * t * t * c2[k]! + t * t * t * q3[k]!) as Pt; });
    const add = (p: Pt, d: Pt, k: number): Pt => [p[0] + d[0] * k, p[1] + d[1] * k];
    if (Math.abs(c) > 0.35) {
      // Касательные пересекаются впереди: прямая, дуга, прямая.
      const da = (dx * t3[1] - dz * t3[0]) / c, db = (t0[0] * dz - t0[1] * dx) / c;
      if (da > 2 && db > 2) {
        const r = Math.min(da, db, 17);
        const q0 = add(p0, t0, da - r), q3 = add(p3, t3, -(db - r));
        const arc = bez(q0, add(q0, t0, r * 0.58), add(q3, t3, -r * 0.58), q3);
        return even([p0, ...arc.filter((_, i) => i > 0 || da - r > 0.5), p3].filter((r, i, l) => i === 0 || Math.hypot(r[0] - l[i - 1]![0], r[1] - l[i - 1]![1]) > 0.05), 0.8);
      }
    }
    const d = Math.hypot(dx, dz);
    return even(bez(p0, add(p0, t0, d * 0.4), add(p3, t3, -d * 0.4), p3), 0.8);
  };
  /** Длинный путь прямо или по съезду повторяет ось улицы: кривая Безье срезала бы изгиб. */
  const follow = (a: Arm, b: Arm, from: number, to: number, via: Pt[], bent: boolean): Pt[] | null => {
    const cutOf = (l: Link, node: number) => (l.b === node ? l.trimB : l.trimA);
    const tail = (arm: Arm) => { const own = arm.node === arm.link.a ? arm.link.line : rev(arm.link.line); return slice(own, 0, Math.min(1, cutOf(arm.link, arm.node) / lineLength(own))); };
    const axis = [...rev(tail(a)), ...via.slice(1, -1), ...tail(b)].filter((p, i, l) => i === 0 || Math.hypot(p[0] - l[i - 1]![0], p[1] - l[i - 1]![1]) > 0.3);
    if (axis.length < 2 || lineLength(axis) < (bent ? 62 : 38)) return null;
    const mid = smooth(axis, 2, bent ? 16 : 5), n = mid.length - 1, offset = (k: number) => lanes[k]!.roomL - lanes[k]!.link.width / 2, [o0, o1] = [offset(from), offset(to)];
    const out = mid.map((_, i) => { const t = i / n, e = t * t * (3 - 2 * t); return shift(mid, o0 + (o1 - o0) * e)[i]!; });
    const p = lanes[from]!.p, q = lanes[to]!.p;
    out[0] = [p[p.length - 2]!, p[p.length - 1]!]; out[n] = [q[0]!, q[1]!];
    return smooth(out, 1.5, 3);
  };
  const turns: (NetTurn & { dead?: boolean; line: Pt[]; d: number })[] = [];
  let bans = 0;
  const have = new Set<number>();
  const pairKey = (from: number, to: number) => from * 65536 + to;
  /** Направления, по которым не уехать: повороты туда не строим и пересчитываем, какая полоса куда ведёт. */
  const deadArms = new Set<number>();
  for (let pass = 0; pass < 6; pass++) {
  turns.length = bans = 0;
  have.clear();
  for (const l of lanes) l.dead = false;
  for (const [c, ins] of into) {
    for (const a of ins) {
      const outs = (outOf.get(c) ?? []).flatMap((b) => {
        if (b.link === a.link || deadArms.has(b.lanes[0]!)) return [];
        const d = wrap(b.h - a.h);
        if (Math.abs(d) > 2.25) return [];
        const via = through(a.node, b.node);
        if (!via) return [];
        return [{ b, d, path: via, via: rings.has(c) ? via : null, ban: banned.has(`${a.seg}>${b.seg}`) }];
      });
      const ok = outs.filter((q) => !q.ban);
      bans += outs.length - ok.length;
      const list = ok.length ? ok : outs;
      const n = a.lanes.length;
      const L = list.filter((q) => q.d > 0.6), R = list.filter((q) => q.d < -0.6), S = list.filter((q) => Math.abs(q.d) <= 0.6);
      const link = (q: (typeof list)[number], i: number, to: number, turn: number) => {
        const from = a.lanes[i]!, dst = q.b.lanes[Math.min(q.b.lanes.length - 1, Math.max(0, to))]!;
        if (have.has(pairKey(from, dst))) return;
        const line = (!q.via && follow(a, q.b, from, dst, q.path, Math.abs(q.d) > 0.9)) || curve(lanes[from]!.p, lanes[dst]!.p, q.via);
        // Разворот на острой развилке.
        if (list.length > 1 && (bendOf(line) > 0.55 || swing(line) > 2.45)) return;
        have.add(pairKey(from, dst));
        turns.push({ p: [], line, d: q.d, v: r2(Math.min(lanes[from]!.v, lanes[dst]!.v, speedOf(line))), from, to: dst, j: c, turn, prio: lanes[from]!.rank * 10 + (turn > 0 ? 3 : turn < 0 ? 1 : 0) + (a.link.oneway && a.link.width < 8 && a.link.rank < 3 ? 4 : 0), phase: -1, x: [], same: [] });
      };
      for (const q of R) for (let i = S.length || L.length ? n - 1 : 0; i < n; i++) link(q, i, q.b.lanes.length - n + i, -1);
      for (const q of L) for (let i = 0; i < (S.length ? (n > 3 ? 2 : 1) : R.length ? Math.max(1, n >> 1) : n); i++) link(q, i, i, 1);
      if (!S.length && L.length && R.length) for (let i = Math.max(1, n >> 1); i < n - 1; i++) link(R[0]!, i, i, -1);
      // С дублёра на дублёр: наискосок через перекрёсток на соседнюю проезжую часть не едут.
      if (S.length > 1) {
        const e = lanes[a.lanes[0]!]!.p, sx = Math.sin(a.h), sz = Math.cos(a.h), aside = (q: (typeof S)[number]) => { const m = q.b.lanes, u = lanes[m[0]!]!.p, w = lanes[m[m.length - 1]!]!.p, x0 = e[e.length - 2]!, z0 = e[e.length - 1]!, f = (p: number[]) => (p[0]! - x0) * sz - (p[1]! - z0) * sx; return Math.max(0, Math.min(Math.abs(f(u)), Math.abs(f(w))) * (f(u) * f(w) < 0 ? 0 : 1)); };
        const least = Math.min(...S.map(aside));
        for (let i = S.length - 1; i >= 0; i--) if (aside(S[i]!) > Math.max(8, least + 5) && ins.some((x) => x !== a && Math.abs(wrap(S[i]!.b.h - x.h)) < 0.6)) S.splice(i, 1);
      }
      // Главное продолжение и съезды сбоку от него: съезд берёт крайние полосы со своей стороны.
      const weight = (x: Arm) => x.lanes.length * 10 - x.link.rank, chief = [...S].sort((p, q) => weight(q.b) - weight(p.b) || Math.abs(p.d) - Math.abs(q.d))[0];
      for (const q of S) {
        const m = q.b.lanes.length;
        if (q !== chief && S.length > 1) { const k = Math.min(n, m); for (let i = 0; i < k; i++) if (q.d > chief!.d) link(q, i, i, 0); else link(q, n - k + i, m - k + i, 0); continue; }
        const rival = ins.filter((x) => x !== a && Math.abs(wrap(q.b.h - x.h)) <= 0.6 && x.link !== q.b.link).sort((x, y) => weight(y) - weight(x))[0];
        if (rival && weight(rival) > weight(a)) { const k = Math.min(n, m), left = wrap(a.h - rival.h) < 0; for (let i = 0; i < n; i++) link(q, i, left ? Math.min(i, k - 1) : m - k + Math.max(0, i - (n - k)), 0); continue; }
        const skip = L.length && n > 2 ? 1 : 0;
        for (let i = skip; i < n; i++) {
          if (m >= n) { link(q, i, i, 0); if (i === n - 1) for (let k = n; k < m; k++) link(q, i, k, 0); } else link(q, i, Math.floor(((i - skip) * m) / (n - skip)), 0);
        }
      }
    }
  }
  // ── Убираем тупики: с каждой полосы можно либо ездить по кругу, либо уехать за край карты ──
  {
    let best = new Set<number>(), alive = new Set<number>();
    for (let again = true; again;) {
      again = false;
      const fwd = lanes.map(() => [] as number[]), bwd = lanes.map(() => [] as number[]);
      for (const t of turns) { fwd[t.from]!.push(t.to); bwd[t.to]!.push(t.from); }
      best = biggest(fwd, bwd);
      alive = new Set(best);
      lanes.forEach((l, i) => { if (isBorder(l.j)) alive.add(i); });
      const queue = [...alive];
      while (queue.length) for (const m of bwd[queue.pop()!]!) if (!alive.has(m)) { alive.add(m); queue.push(m); }
      const leave = lanes.map(() => [] as (typeof turns)[number][]);
      for (const t of turns) leave[t.from]!.push(t);
      // Полоса ведёт только в тупик, а соседняя нет: разрешаем уйти туда же, куда соседняя.
      for (const list of into.values()) for (const a of list) for (let i = 0; i < a.lanes.length; i++) {
        const own = a.lanes[i]!;
        if (alive.has(own)) continue;
        const mate = [i - 1, i + 1, i - 2, i + 2].map((k) => a.lanes[k]).find((k) => k !== undefined && alive.has(k));
        if (mate === undefined) continue;
        for (const t of leave[mate]!.filter((q) => alive.has(q.to))) {
          if (have.has(pairKey(own, t.to))) continue;
          have.add(pairKey(own, t.to));
          turns.push({ ...t, line: curve(lanes[own]!.p, lanes[t.to]!.p, null), from: own, x: [], same: [] });
          again = true;
        }
      }
    }
    lanes.forEach((l, i) => { l.dead = !alive.has(i); });
    const before = deadArms.size;
    for (const list of outOf.values()) for (const b of list) if (b.lanes.every((i) => lanes[i]!.dead)) deadArms.add(b.lanes[0]!);
    if (deadArms.size > before && pass < 5) continue;
    for (const t of turns) t.dead = lanes[t.from]!.dead || lanes[t.to]!.dead;
    log(`сеть движения: полос ${alive.size} из ${lanes.length}, в замкнутой части ${best.size}, на край карты выходит ${lanes.filter((l) => isBorder(l.j)).length}, поворотов запрещено знаками ${bans}`);
    break;
  }
  }
  const laneId = new Map<number, number>(), turnId = new Map<number, number>();
  lanes.forEach((l, i) => { if (!l.dead) laneId.set(i, laneId.size); });
  turns.forEach((t, i) => { if (!t.dead) turnId.set(i, turnId.size); });
  const L = lanes.filter((l) => !l.dead), T = turns.filter((t) => !t.dead);
  for (const l of L) { l.l = laneId.get(l.l) ?? -1; l.r = laneId.get(l.r) ?? -1; }
  for (const t of T) { t.from = laneId.get(t.from)!; t.to = laneId.get(t.to)!; }

  // ── Плавность: где прямой путь вихляет, он занимает часть полос до и после ──
  {
    const ends = L.map(() => 0), starts = L.map(() => 0), roomy = L.map((l) => lineLength(toPts(l.p)));
    for (const t of T) if (Math.abs(t.d) < 0.75 && bendOf(t.line) > 0.07) { const w = Math.min(16, 5 + bendOf(t.line) * 60); ends[t.from] = Math.max(ends[t.from]!, w); starts[t.to] = Math.max(starts[t.to]!, w); }
    // Соседние полосы кончаются вровень: у них общая стоп-линия.
    for (const list of [ends, starts]) for (let again = true; again;) { again = false; L.forEach((l, i) => { for (const k of [l.l, l.r]) if (k >= 0 && list[k]! > list[i]! + 0.01) { list[i] = list[k]!; again = true; } }); }
    const tail = L.map(() => [] as Pt[]), head = L.map(() => [] as Pt[]);
    L.forEach((l, i) => {
      const len = roomy[i]!, k = Math.min(1, (len * 0.6) / Math.max(1e-6, ends[i]! + starts[i]!)), a = starts[i]! * k, b = ends[i]! * k, line = toPts(l.p);
      if (a + b < 0.5) return;
      if (a > 0.3) head[i] = slice(line, 0, a / len);
      if (b > 0.3) tail[i] = slice(line, 1 - b / len, 1);
      l.p = flat(slice(line, a > 0.3 ? a / len : 0, b > 0.3 ? 1 - b / len : 1));
    });
    let relaxed = 0;
    for (const t of T) {
      if (!tail[t.from]!.length && !head[t.to]!.length) continue;
      const long = [...tail[t.from]!, ...t.line, ...head[t.to]!].filter((p, i, l) => i === 0 || Math.hypot(p[0] - l[i - 1]![0], p[1] - l[i - 1]![1]) > 0.05);
      t.line = Math.abs(t.d) < 0.75 ? smooth(long, 1.5, 36) : long;
      t.v = r2(Math.min(L[t.from]!.v, L[t.to]!.v, speedOf(t.line)));
      relaxed++;
    }
    log(`траекторий расправлено ${relaxed}`);
  }

  // ── Перекрёстки и светофоры ──
  const junctionId = new Map<number, number>();
  const junctions: (NetJunction & { rank: number })[] = [];
  const nodesOf = new Map<number, Pt[]>();
  for (const n of used) (nodesOf.get(find(n)) ?? nodesOf.set(find(n), []).get(find(n))!).push(at(n));
  for (const x of [...L, ...T]) {
    if (!isBorder(x.j) && !junctionId.has(x.j)) {
      const p = nodesOf.get(x.j)!;
      junctionId.set(x.j, junctions.length);
      junctions.push({ x: r2(p.reduce((s, q) => s + q[0], 0) / p.length), z: r2(p.reduce((s, q) => s + q[1], 0) / p.length), green: [], offset: 0, rank: 9 });
    }
  }
  const points = [...junctionId.keys()].map((c) => nodesOf.get(c)!);
  for (const l of L) { l.j = junctionId.get(l.j) ?? -1; l.from = junctionId.get(l.from) ?? -1; if (l.j >= 0) junctions[l.j]!.rank = Math.min(junctions[l.j]!.rank, l.rank); }
  for (const t of T) t.j = junctionId.get(t.j)!;
  const arms = junctions.map(() => new Set<Link>());
  for (const l of L) if (l.j >= 0) arms[l.j]!.add(l.link);
  const vote = (p: Pt, reach: number, w: number) => {
    let best = -1, bd = reach;
    points.forEach((list, j) => { if (arms[j]!.size < 2) return; const d = Math.min(...list.map((q) => Math.hypot(q[0] - p[0], q[1] - p[1]))) + junctions[j]!.rank * 4; if (d < bd) { bd = d; best = j; } });
    if (best >= 0) votes[best]! += w;
    return best;
  };
  const votes = junctions.map(() => 0);
  for (const p of o.signals) vote(p, 45, 2);
  for (const p of o.signalCrossings) vote(p, 38, 1);
  junctions.forEach((J, j) => {
    const inLanes = L.filter((l) => l.j === j);
    const headings = [...new Set(inLanes.map((l) => l.link))].map((k) => inLanes.find((l) => l.link === k)!);
    if (votes[j]! < 2 || headings.length < 2) return;
    const yaw = (l: (typeof L)[number]) => { const n = l.p.length; return Math.atan2(l.p[n - 2]! - l.p[n - 4]!, l.p[n - 1]! - l.p[n - 3]!); };
    // Главная улица задаёт ось первой фазы.
    const axis = yaw([...headings].sort((a, b) => a.rank - b.rank)[0]!);
    const phase = (l: (typeof L)[number]) => (Math.abs(Math.sin(yaw(l) - axis)) < 0.7 ? 0 : 1);
    if (!inLanes.some((l) => phase(l) === 1)) return;
    const w = [0, 1].map((f) => inLanes.filter((l) => phase(l) === f).length);
    J.green = [w[0]! > 3 ? 24 : 21, w[1]! > 3 ? 20 : 18];
    J.offset = Math.round((J.x + J.z) / 11 + 1000) % (J.green[0]! + J.green[1]! + 10);
    for (const t of T) if (t.j === j) t.phase = phase(L[t.from]!);
  });

  // ── Конфликты траекторий ──
  const byJ = junctions.map((_, j) => T.flatMap((t, i) => (t.j === j ? [i] : [])));
  const sample = T.map((t) => even(t.line, 0.8));
  let conflicts = 0;
  for (const list of byJ) for (const i of list) for (const k of list) {
    if (i >= k) continue;
    const a = T[i]!, b = T[k]!, A = sample[i]!, B = sample[k]!;
    const la = lineLength(a.line), lb = lineLength(b.line);
    let a0 = Infinity, a1 = -1, b0 = Infinity, b1 = -1;
    // Соседние полосы одной улицы идут рядом: им хватает ширины кузова.
    const apart = L[a.from]!.link === L[b.from]!.link || L[a.to]!.link === L[b.to]!.link ? 2 : 2.35;
    let same = 0, touch = 0;
    for (let u = 0; u < A.length; u++) for (let w = 0; w < B.length; w++) if (Math.hypot(A[u]![0] - B[w]![0], A[u]![1] - B[w]![1]) < apart) { a0 = Math.min(a0, u); a1 = Math.max(a1, u); b0 = Math.min(b0, w); b1 = Math.max(b1, w); same += facing(A, u, B, w); touch++; }
    if (a1 < 0) continue;
    const sa = la / (A.length - 1), sb = lb / (B.length - 1);
    if (a.from === b.from) { a.same.push([k, r2(a1 * sa)]); b.same.push([i, r2(b1 * sb)]); continue; }
    // Попутные траектории смыкаются под острым углом: машины вливаются через одну, а не ждут пустого перекрёстка.
    const soft = same / touch > 0.62 ? 1 : 0;
    if (soft && a.phase === b.phase && alike(a.line, b.line)) continue;
    conflicts++;
    a.x.push([k, r2(a0 * sa), r2(a1 * sa), r2(b0 * sb), r2(b1 * sb), soft]);
    b.x.push([i, r2(b0 * sb), r2(b1 * sb), r2(a0 * sa), r2(a1 * sa), soft]);
  }
  T.forEach((t, i) => { L[t.from]!.next.push(i); t.p = flat(simplify(t.line, 0.02)); });

  // ── Пути внахлёст ──
  {
    const paths = [...L.map((l) => ({ line: toPts(l.p), own: [] as number[] })), ...T.map((t) => ({ line: toPts(t.p), own: [t.from, t.to] }))], by = paths.map(() => [] as Overlap[]);
    const near = new Near<number>();
    paths.forEach((q, i) => near.add(boxOf(q.line), i));
    let along0 = 0, against = 0;
    const tall = paths.map((q) => o.follows(flat(q.line)));
    paths.forEach((q, i) => {
      const len = lineLength(q.line);
      for (const k of near.query(boxOf(q.line), 2)) {
        if (k <= i) continue;
        const o = paths[k]!, apart = tall[i] !== tall[k];
        if (q.own.includes(k) || o.own.includes(i) || (i >= L.length && T[i - L.length]!.same.some((x) => x[0] === k - L.length))) continue;
        if (i >= L.length && T[i - L.length]!.x.some((x) => x[0] === k - L.length && !x[5])) continue;
        let a0 = Infinity, a1 = -1, b0 = Infinity, b1 = -1, face = 0;
        for (let d = 0; ; d = Math.min(len, d + 1)) {
          const p = along(q.line, d), hit = toLine(o.line, p.x, p.z);
          if (hit.d < 3.3 && !(apart && split(p.x, p.z))) {
            const w = along(o.line, hit.s), dot = w.tx * p.tx + w.tz * p.tz;
            // Под углом кузова задевают друг друга раньше.
            if (hit.d > 2.05 + 1.5 * Math.sqrt(Math.max(0, 1 - dot * dot))) { if (d >= len) break; continue; }
            if (dot > 0.6) { a0 = Math.min(a0, d); a1 = Math.max(a1, d); b0 = Math.min(b0, hit.s); b1 = Math.max(b1, hit.s); } else if (dot < -0.6) face++;
          }
          if (d >= len) break;
        }
        if (face > 1) against++;
        if (a1 - a0 < 0.9 || b1 - b0 < 0.4) continue;
        along0++;
        by[i]!.push([k, r2(a0), r2(a1), r2(b0), r2(b1)]);
        by[k]!.push([i, r2(b0), r2(b1), r2(a0), r2(a1)]);
      }
    });
    by.forEach((list, i) => { if (list.length) (i < L.length ? L[i]! : T[i - L.length]!).by = list; });
    log(`путей внахлёст: попутных ${along0}, встречных ${against}`);
  }

  // ── Столбы светофоров ──
  const signals: NetSignal[] = [];
  junctions.forEach((J, j) => {
    if (!J.green.length) return;
    const seen = new Set<string>();
    for (const l of L) {
      if (l.j !== j || l.k !== l.n - 1) continue;
      const n = l.p.length;
      const yaw = Math.atan2(l.p[n - 2]! - l.p[n - 4]!, l.p[n - 1]! - l.p[n - 3]!);
      const phase = T[l.next[0]!]!.phase;
      const x = l.p[n - 2]!, z = l.p[n - 1]!, s = Math.sin(yaw), c = Math.cos(yaw);
      const key = `${Math.round(x)},${Math.round(z)}`;
      if (seen.has(key)) continue;
      seen.add(key);
      // Справа от полосы и чуть дальше стоп-линии; лицом к подъезжающим.
      const pole = o.settle(x - c * (l.roomR + 0.6) + s * 1.2, z + s * (l.roomR + 0.6) + c * 1.2);
      if (!pole) continue;
      const reach = (x - pole[0]) * c - (z - pole[1]) * s;
      signals.push({ x: r2(pole[0]), z: r2(pole[1]), yaw: r2(yaw + Math.PI), j, phase, arm: l.rank <= 2 && l.n > 1 ? r2(Math.min(5.5, Math.max(2.5, reach + 1))) : 0 });
    }
  });
  log(`перекрёстков ${junctions.length}, со светофором ${junctions.filter((j) => j.green.length).length}, светофоров ${signals.length}, траекторий ${T.length}, конфликтных пар ${conflicts}`);

  // ── Пешеходы ──
  const roads = new Near<Pt[]>();
  const level = [...L.map((l) => o.follows(l.p)), ...T.map((t) => o.follows(t.p))];
  [...L.map((l) => toPts(l.p)), ...T.map((t) => toPts(t.p))].forEach((p, i) => { if (!level[i]) roads.add(boxOf(p), p); });
  // Пешеходы ходят по земле: полотно под ними или над ними им не мешает.
  const driven = (part: Pt[]) => { for (const k of roads.query(boxOf(part))) if (meets(k, part).length) return true; return false; };
  const ids = new Map<string, number>();
  let nodes: number[] = [];
  const node = (key: string, p: Pt) => { let i = ids.get(key); if (i === undefined) { ids.set(key, (i = nodes.length / 2)); nodes.push(r2(p[0]), r2(p[1])); } return i; };
  let walks: (NetWalk & { line: Pt[] })[] = [], corners = 0, cut = 0;
  for (const w of o.walks) {
    if (w.line.some(([x, z]) => !within(o.bounds, x, z))) continue;
    const stops = [...w.nodes].sort((a, b) => a.t - b.t);
    if (!stops.length || stops[0]!.t > 1e-6) stops.unshift({ t: 0, id: `${w.id}:0` });
    if (stops[stops.length - 1]!.t < 1 - 1e-6) stops.push({ t: 1, id: `${w.id}:1` });
    for (let i = 1; i < stops.length; i++) {
      const whole = slice(w.line, stops[i - 1]!.t, stops[i]!.t);
      const total = whole.length > 1 ? lineLength(whole) : 0;
      if (total < 0.05) continue;
      // Куски, где дорожка идёт по проезжей части. Близкие объединяем: между ними островок.
      const zones: [number, number][] = [];
      for (let d = 0; d <= total; d += 0.25) {
        const p = along(whole, d);
        if (!o.onStreet(p.x, p.z)) continue;
        const last = zones[zones.length - 1];
        if (last && d - last[1] < 5) last[1] = d; else zones.push([d, d]);
      }
      const crosses = zones.filter(([p, q]) => {
        if (q - p < 1.5) return false;
        const part = slice(whole, p / total, q / total);
        if (!driven(part)) return false;
        // Дорожка насквозь через перекрёсток или вдоль улицы: люди так не ходят.
        const m = along(part, (q - p) / 2);
        return w.sub === 'crosswalk' || (q - p < 19 && !junctions.some((k) => Math.hypot(k.x - m.x, k.z - m.z) < 11));
      }).map(([p, q]): [number, number] => [p < 1.6 ? 0 : p - 0.9, q > total - 1.6 ? total : q + 0.9]);
      if (zones.some(([p, q]) => q - p > 1.5 && !crosses.some(([u, v]) => u <= p + 0.01 && v >= q - 0.01)
        && driven(slice(whole, p / total, q / total)))) continue;
      const cuts = [...new Set([0, ...crosses.flat(), total])].sort((p, q) => p - q);
      for (let c = 1; c < cuts.length; c++) {
      const [c0, c1] = [cuts[c - 1]!, cuts[c]!];
      if (c1 - c0 < 0.05) continue;
      const cross = crosses.some(([p, q]) => p <= c0 + 0.01 && q >= c1 - 0.01);
      let line = slice(whole, c0 / total, c1 / total);
      if (line.length < 2) continue;
      const a = node(c0 === 0 ? stops[i - 1]!.id : `${w.id}:${i}:${c0}`, line[0]!), b = node(c1 === total ? stops[i]!.id : `${w.id}:${i}:${c1}`, line[line.length - 1]!);
      // Тротуар попал на проезжую часть, потому что её ширина оценена. Отодвигаем за бордюр.
      if (!cross && zones.some(([p, q]) => p < c1 - 0.3 && q > c0 + 0.3)) line = even(line, 1).map((p, k, all) => (k === 0 || k === all.length - 1 ? p : o.pushOff(p[0], p[1])));
      const len = lineLength(line);
      const low: number[] = [];
      let wall = 0, open = -1;
      for (let d = 0; d <= len; d += 0.25) {
        const p = along(line, d);
        if (o.blocked(p.x, p.z)) wall += 0.25;
        if (o.onRoad(p.x, p.z)) { if (open < 0) open = d; } else if (open >= 0) { low.push(r2(open), r2(d)); open = -1; }
      }
      if (open >= 0) low.push(r2(open), r2(len));
      if (wall > 0.6) continue;
      walks.push({ a, b, line, p: flat(line), w: r2(Math.min(2.4, Math.max(0.35, w.width / 2 - 0.5))), cross: cross ? 1 : 0, low, j: -1, phase: -1, hit: [] });
      }
    }
  }
  // Тротуар подходит к переходу по самой дороге: её ширина стала настоящей, а линия в карте осталась прежней. Угол отодвигаем за бордюр вместе с переходом.
  {
    const at = new Map<number, typeof walks>();
    for (const w of walks) for (const n of [w.a, w.b]) (at.get(n) ?? at.set(n, []).get(n)!).push(w);
    const touched = new Set<(typeof walks)[number]>();
    for (const [n, list] of at) {
      const x = nodes[n * 2]!, z = nodes[n * 2 + 1]!;
      if (!o.onStreet(x, z) || list.every((w) => w.cross) || !list.some((w) => w.cross)) continue;
      const p = o.pushOff(x, z), d = Math.hypot(p[0] - x, p[1] - z);
      if (d < 0.05 || d > 6 || o.onStreet(p[0], p[1]) || o.blocked(p[0], p[1])) continue;
      nodes[n * 2] = r2(p[0]); nodes[n * 2 + 1] = r2(p[1]); corners++;
      for (const w of list) { if (w.a === n) w.line[0] = p; if (w.b === n) w.line[w.line.length - 1] = p; touched.add(w); }
    }
    for (const w of touched) {
      const len = lineLength(w.line), low: number[] = [];
      let open = -1;
      for (let d = 0; d <= len; d += 0.25) { const p = along(w.line, d); if (o.onRoad(p.x, p.z)) { if (open < 0) open = d; } else if (open >= 0) { low.push(r2(open), r2(d)); open = -1; } }
      if (open >= 0) low.push(r2(open), r2(len));
      w.p = flat(w.line); w.low = low;
    }
    // Дорожка нулевой длины направления не имеет: её концы становятся одной точкой.
    const same = Array.from({ length: nodes.length / 2 }, (_, i) => i), first = (i: number): number => { while (same[i] !== i) i = same[i]!; return i; };
    walks = walks.filter((w) => { if (lineLength(w.line) > 0.06) return true; same[first(w.b)] = first(w.a); return false; });
    for (const w of walks) { w.a = first(w.a); w.b = first(w.b); }
    // Продолжение отрезано, и переход кончается посреди полосы: люди по нему выходили бы на дорогу и поворачивали обратно.
    for (let again = true; again;) {
      const uses = new Map<number, number>();
      for (const w of walks) for (const n of [w.a, w.b]) uses.set(n, (uses.get(n) ?? 0) + 1);
      const rest = walks.filter((w) => !w.cross || ![w.a, w.b].some((n) => uses.get(n) === 1 && o.onStreet(nodes[n * 2]!, nodes[n * 2 + 1]!)));
      again = rest.length < walks.length; cut += walks.length - rest.length; walks = rest;
    }
    log(`углов у переходов сдвинуто за бордюр ${corners}, оборванных переходов убрано ${cut}`);
  }
  {
    const up = Array.from({ length: nodes.length / 2 }, (_, i) => i);
    const root = (i: number): number => { while (up[i] !== i) i = up[i] = up[up[i]!]!; return i; };
    for (const w of walks) up[root(w.a)] = root(w.b);
    const size = new Map<number, number>();
    for (const w of walks) size.set(root(w.a), (size.get(root(w.a)) ?? 0) + lineLength(w.line));
    const total = [...size.values()].reduce((s, v) => s + v, 0);
    const big = [...size].sort((a, b) => b[1] - a[1])[0]!;
    walks = walks.filter((w) => root(w.a) === big[0]);
    const keep = new Map<number, number>(), next: number[] = [];
    const id = (n: number) => { let i = keep.get(n); if (i === undefined) { keep.set(n, (i = next.length / 2)); next.push(nodes[n * 2]!, nodes[n * 2 + 1]!); } return i; };
    for (const w of walks) { w.a = id(w.a); w.b = id(w.b); }
    nodes = next;
    log(`тротуары: ${(big[1] / 1000).toFixed(1)} км из ${(total / 1000).toFixed(1)} связаны, участков ${walks.length}`);
  }
  // Переход, разрезанный узлом посреди дороги, склеиваем: ждать там негде.
  const gone = new Set<(typeof walks)[number]>();
  for (let changed = true; changed;) {
    changed = false;
    const use = new Map<number, typeof walks>();
    for (const w of walks) for (const n of [w.a, w.b]) (use.get(n) ?? use.set(n, []).get(n)!).push(w);
    const busy = new Set<(typeof walks)[number]>();
    for (const [n, [p, q, extra]] of use) {
      if (!p || !q || extra || p === q || !p.cross || !q.cross || busy.has(p) || busy.has(q)) continue;
      const L1 = p.b === n ? p.line : rev(p.line), L2 = q.a === n ? q.line : rev(q.line);
      const shift = lineLength(L1);
      const flip = (w: typeof p, back: boolean) => { const len = lineLength(w.line), out: number[] = []; for (let i = 0; i < w.low.length; i += 2) out.push(...(back ? [len - w.low[i + 1]!, len - w.low[i]!] : [w.low[i]!, w.low[i + 1]!])); if (back && out.length > 2) { const z: number[] = []; for (let i = out.length - 2; i >= 0; i -= 2) z.push(out[i]!, out[i + 1]!); return z; } return out; };
      p.low = [...flip(p, p.b !== n), ...flip(q, q.a !== n).map((v) => v + shift)].map(r2);
      p.a = p.b === n ? p.a : p.b;
      p.b = q.a === n ? q.b : q.a;
      p.line = [...L1, ...L2.slice(1)];
      p.p = flat(p.line);
      busy.add(p).add(q);
      gone.add(q);
      changed = true;
    }
    walks = walks.filter((w) => !gone.has(w));
  }
  const all = [...L.map((l) => ({ line: toPts(l.p), j: -1 as number, phase: -1, from: -1 })), ...T.map((t) => ({ line: t.line, j: t.j, phase: t.phase, from: t.from }))];
  const lanesNear = new Near<number>();
  all.forEach((q, i) => lanesNear.add(boxOf(q.line), i));
  let crossings = 0, lit = 0;
  for (const w of walks) {
    if (!w.cross) continue;
    crossings++;
    const tally = new Map<string, number>();
    for (const i of [...lanesNear.query(boxOf(w.line), 2)].sort((a, b) => a - b)) {
      const q = all[i]!;
      for (const [s, d] of meets(q.line, w.line)) {
        if (level[i]) { const p = along(w.line, d); if (split(p.x, p.z)) continue; }
        w.hit.push([i, r2(s), r2(d)]);
        // Кто въезжает на перекрёсток поперёк перехода, тот и задаёт его фазу.
        if (q.phase >= 0 && s < 9) tally.set(`${q.j}:${1 - q.phase}`, (tally.get(`${q.j}:${1 - q.phase}`) ?? 0) + 3);
        else if (i < L.length && L[i]!.j >= 0 && lineLength(q.line) - s < 9 && junctions[L[i]!.j]!.green.length) { const f = T[L[i]!.next[0]!]!.phase; tally.set(`${L[i]!.j}:${1 - f}`, (tally.get(`${L[i]!.j}:${1 - f}`) ?? 0) + 3); }
        else if (q.phase >= 0 && T[i - L.length]!.turn === 0) tally.set(`${q.j}:${1 - q.phase}`, (tally.get(`${q.j}:${1 - q.phase}`) ?? 0) + 1);
      }
    }
    const top = [...tally].sort((a, b) => b[1] - a[1])[0];
    if (top) { const [j, f] = top[0].split(':').map(Number) as [number, number]; w.j = j; w.phase = f; lit++; }
  }
  // Переход из нескольких кусков: островок или стык. Фаза у всех общая.
  const crossAt = new Map<number, typeof walks>();
  for (const w of walks) if (w.cross) for (const n of [w.a, w.b]) (crossAt.get(n) ?? crossAt.set(n, []).get(n)!).push(w);
  for (let changed = true; changed;) {
    changed = false;
    for (const w of walks) {
      if (!w.cross || w.j >= 0) continue;
      const u = unitOf(w.line);
      const mate = [...crossAt.get(w.a)!, ...crossAt.get(w.b)!].find((k) => k.j >= 0 && Math.abs(unitOf(k.line)[0] * u[1] - unitOf(k.line)[1] * u[0]) < 0.35);
      if (mate) { w.j = mate.j; w.phase = mate.phase; lit++; changed = true; }
    }
  }
  log(`переходов ${crossings}, из них по светофору ${lit}`);
  const longest: number[] = [];
  for (const t of T) longest[t.j] = Math.max(longest[t.j] ?? 0, lineLength(t.line));
  return {
    lanes: L.map((l) => ({ p: l.p, v: l.v, j: l.j, next: l.next, l: l.l, r: l.r, rank: l.rank, roomL: l.roomL, roomR: l.roomR, oneway: l.oneway, by: l.by })),
    turns: T.map((t) => ({ p: t.p, v: t.v, from: t.from, to: t.to, j: t.j, turn: t.turn, prio: t.prio, phase: t.phase, x: t.x, same: t.same, by: t.by })),
    // Большой перекрёсток дольше проезжать: и зелёный на нём длиннее.
    junctions: junctions.map(({ x, z, green, offset }, j) => {
      const k = Math.min(1.9, Math.max(1, (longest[j] ?? 0) / 52));
      return { x, z, green: green.map((g) => Math.round(g * k)), offset };
    }),
    signals, walkNodes: nodes,
    walks: walks.map((w) => ({ a: w.a, b: w.b, p: w.p, w: w.w, cross: w.cross, low: w.low, j: w.j, phase: w.phase, hit: w.hit })),
  };
}
/** Косинус угла между ломаными в точках u и w. */
function facing(a: readonly Pt[], u: number, b: readonly Pt[], w: number): number {
  const dir = (l: readonly Pt[], i: number): Pt => { const p = l[Math.max(0, i - 1)]!, q = l[Math.min(l.length - 1, i + 1)]!, d = Math.hypot(q[0] - p[0], q[1] - p[1]) || 1; return [(q[0] - p[0]) / d, (q[1] - p[1]) / d]; };
  const p = dir(a, u), q = dir(b, w);
  return p[0] * q[0] + p[1] * q[1];
}
/** Самый крутой изгиб, рад/м. */
function bendOf(raw: readonly Pt[]): number {
  const line = even(raw, 0.8);
  let bend = 0;
  for (let k = 3; k < line.length - 3; k++) { const u = Math.atan2(line[k]![0] - line[k - 3]![0], line[k]![1] - line[k - 3]![1]), w = Math.atan2(line[k + 3]![0] - line[k]![0], line[k + 3]![1] - line[k]![1]); bend = Math.max(bend, Math.abs(wrap(w - u)) / Math.max(1, Math.hypot(line[k + 3]![0] - line[k - 3]![0], line[k + 3]![1] - line[k - 3]![1]) / 2)); }
  return bend;
}
/** Насколько далеко путь отворачивает от начального направления, рад. */
function swing(raw: readonly Pt[]): number {
  const line = even(raw, 2);
  let sum = 0, most = 0;
  for (let k = 2; k < line.length; k++) { sum += wrap(Math.atan2(line[k]![0] - line[k - 1]![0], line[k]![1] - line[k - 1]![1]) - Math.atan2(line[k - 1]![0] - line[k - 2]![0], line[k - 1]![1] - line[k - 2]![1])); most = Math.max(most, Math.abs(sum)); }
  return most;
}
/** Скорость по самому крутому месту: боковое ускорение до 2,6 м/с². */
const speedOf = (line: readonly Pt[]): number => Math.max(3.6, Math.sqrt(2.6 / Math.max(bendOf(line), 1e-3)));
/** Траектории начинаются и кончаются почти в одну сторону. */
function alike(a: readonly Pt[], b: readonly Pt[]): boolean {
  const dir = (l: readonly Pt[], end: boolean): Pt => { const p = end ? l[l.length - 1]! : l[0]!, q = end ? l[Math.max(0, l.length - 5)]! : l[Math.min(l.length - 1, 4)]!, d = Math.hypot(q[0] - p[0], q[1] - p[1]) || 1; return [(q[0] - p[0]) / d, (q[1] - p[1]) / d]; };
  return [false, true].every((end) => { const p = dir(a, end), q = dir(b, end); return p[0] * q[0] + p[1] * q[1] > 0.77; });
}
const unitOf = (l: readonly Pt[]): Pt => { const a = l[0]!, b = l[l.length - 1]!, d = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1; return [(b[0] - a[0]) / d, (b[1] - a[1]) / d]; };
/** Самая большая часть, по которой можно ездить по кругу (Косараю). */
function biggest(fwd: number[][], bwd: number[][]): Set<number> {
  const n = fwd.length, seen = new Uint8Array(n), order: number[] = [], stack: number[] = [], at: number[] = [];
  for (let s = 0; s < n; s++) {
    if (seen[s]) continue;
    seen[s] = 1; stack.push(s); at.push(0);
    while (stack.length) {
      const v = stack[stack.length - 1]!, i = at[at.length - 1]!++;
      if (i < fwd[v]!.length) { const w = fwd[v]![i]!; if (!seen[w]) { seen[w] = 1; stack.push(w); at.push(0); } } else { order.push(v); stack.pop(); at.pop(); }
    }
  }
  let best: number[] = [];
  const done = new Uint8Array(n);
  for (let k = n - 1; k >= 0; k--) {
    if (done[order[k]!]) continue;
    const part = [order[k]!];
    done[order[k]!] = 1;
    for (let i = 0; i < part.length; i++) for (const w of bwd[part[i]!]!) if (!done[w]) { done[w] = 1; part.push(w); }
    if (part.length > best.length) best = part;
  }
  return new Set(best);
}
const toPts = (p: readonly number[]): Pt[] => { const o: Pt[] = []; for (let i = 0; i < p.length; i += 2) o.push([p[i]!, p[i + 1]!]); return o; };
