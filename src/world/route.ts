import type { CityGraph, GraphEdge } from './format';
import { wrapAngle } from './math';

/** Место на улице: ребро, расстояние от его начала и сторона, в которую едут. off — далеко ли оно от искомой точки. */
export interface Spot { edge: number; s: number; dir: 1 | -1; off: number }
export const emptySpot = (): Spot => ({ edge: -1, s: 0, dir: 1, off: Infinity });
/** Поворот на маршруте. turn: налево больше нуля, направо меньше, рад. */
export interface Step { at: number; turn: number; name: string; way: Way }
/** К горам, от гор или вдоль них: так в Алматы объясняют дорогу. */
export type Way = 'выше' | 'ниже' | '';
export const wayOf = (dx: number, dz: number): Way => (Math.abs(dz) < Math.abs(dx) * 0.6 ? '' : dz > 0 ? 'выше' : 'ниже');

/** Во сколько раз метр по улице такого класса «длиннее» обычного: через дворы срезать не стоит. */
const COST = [1, 1, 1.06, 1.25, 3.2];
/** Обычная скорость с учётом светофоров, м/с. */
const PACE = [12.5, 10.5, 9.5, 8.5, 4.5];
/** Штраф за разворот на месте и за подъезд не с той стороны, м. */
const TURN_BACK = 220, TURN_CROSS = 80, WRONG_SIDE = 160;

/** Маршрут: ломаная с расстоянием от начала, повороты и ход по ней. */
export class Route {
  n = 0;
  x = new Float32Array(1024);
  z = new Float32Array(1024);
  /** Расстояние от начала. */
  d = new Float32Array(1024);
  total = 0;
  /** За сколько секунд его проезжают обычно. */
  par = 0;
  readonly steps: Step[] = [];
  /** Сколько проехали и насколько ушли в сторону. Заполняет follow. */
  done = 0;
  off = 0;
  private i = 0;

  clear(): void { this.n = this.i = 0; this.total = this.par = this.done = this.off = 0; this.steps.length = 0; this.back = false; }
  add(x: number, z: number): void {
    const { n } = this;
    if (n && Math.hypot(x - this.x[n - 1]!, z - this.z[n - 1]!) < 0.05) return;
    if (n === this.x.length) for (const k of ['x', 'z', 'd'] as const) { const a = new Float32Array(n * 2); a.set(this[k]); this[k] = a; }
    this.x[n] = x; this.z[n] = z;
    this.total = this.d[n] = n ? this.d[n - 1]! + Math.hypot(x - this.x[n - 1]!, z - this.z[n - 1]!) : 0;
    this.n++;
  }
  get left(): number { return Math.max(0, this.total - this.done); }
  /** Маршрут начинается с разворота: сразу или на ближайшем перекрёстке. */
  back = false;
  /** Ближайший поворот впереди. */
  get next(): Step | null { for (const s of this.steps) if (s.at > this.done - 6) return s; return null; }

  /** Ищет игрока на маршруте рядом с прошлым местом. По курсу yaw отличает путь туда от пути обратно по той же улице. */
  follow(x: number, z: number, yaw: number): void {
    const sx = Math.sin(yaw), sz = Math.cos(yaw), from = Math.max(1, this.i - 1), was = this.done;
    let best = Infinity;
    for (let i = from; i < this.n && (i <= from + 2 || this.d[i - 1]! < was + 160); i++) {
      const ax = this.x[i - 1]!, az = this.z[i - 1]!, ex = this.x[i]! - ax, ez = this.z[i]! - az, l = ex * ex + ez * ez || 1;
      const t = Math.min(1, Math.max(0, ((x - ax) * ex + (z - az) * ez) / l)), d = Math.hypot(ax + ex * t - x, az + ez * t - z);
      // Ближний участок лучше дальнего: улица могла вернуться рядом с собой.
      const score = d + (this.d[i - 1]! - was) * 0.02 + 5 * (1 - (ex * sx + ez * sz) / Math.sqrt(l));
      if (score < best) { best = score; this.off = d; this.i = i; this.done = this.d[i - 1]! + Math.sqrt(l) * t; }
    }
  }
  /** Точка на расстоянии s. */
  at(s: number, out: { x: number; z: number }): void {
    let i = Math.max(1, this.i - 1);
    while (i > 1 && this.d[i - 1]! > s) i--;
    while (i < this.n - 1 && this.d[i]! < s) i++;
    const l = this.d[i]! - this.d[i - 1]! || 1, t = Math.min(1, Math.max(0, (s - this.d[i - 1]!) / l));
    out.x = this.x[i - 1]! + (this.x[i]! - this.x[i - 1]!) * t; out.z = this.z[i - 1]! + (this.z[i]! - this.z[i - 1]!) * t;
  }
}

/** Кратчайший путь по улицам. Буферы общие на все поиски. */
export class Router {
  readonly edges: readonly GraphEdge[];
  readonly len: Float32Array;
  /** Узлы, между которыми можно проехать в обе стороны: навигатор ведёт только туда. */
  readonly core: Uint8Array;
  /** Сколько улиц сходится в узле. */
  readonly degree: Uint8Array;
  private readonly nodes: readonly number[];
  private readonly from: Int32Array;
  /** Ребро × 2, плюс 1, если по нему едут от b к a. */
  private readonly arcs: Int32Array;
  private readonly cost: Float32Array;
  private readonly via: Int32Array;
  private readonly seen: Uint32Array;
  private stamp = 0;
  private heap = new Int32Array(4096);
  private keys = new Float32Array(4096);
  private size = 0;
  private readonly chain: number[] = [];
  private readonly streets: ReadonlyMap<number, readonly number[]>;
  private readonly cell: number;

  constructor(graph: CityGraph, streets: ReadonlyMap<number, readonly number[]>, cell: number) {
    const { edges, nodes } = graph, n = nodes.length / 2;
    this.edges = edges; this.nodes = nodes; this.streets = streets; this.cell = cell;
    this.len = Float32Array.from(edges, (e) => { let s = 0; for (let i = 2; i < e.line.length; i += 2) s += Math.hypot(e.line[i]! - e.line[i - 2]!, e.line[i + 1]! - e.line[i - 1]!); return s; });
    this.degree = new Uint8Array(n);
    this.from = new Int32Array(n + 1);
    for (const e of edges) { this.degree[e.a]!++; this.degree[e.b]!++; this.from[e.a + 1]!++; if (!e.oneway) this.from[e.b + 1]!++; }
    for (let i = 0; i < n; i++) this.from[i + 1]! += this.from[i]!;
    const at = this.from.slice();
    this.arcs = new Int32Array(this.from[n]!);
    edges.forEach((e, i) => { this.arcs[at[e.a]!++] = i * 2; if (!e.oneway) this.arcs[at[e.b]!++] = i * 2 + 1; });
    this.cost = new Float32Array(n); this.via = new Int32Array(n); this.seen = new Uint32Array(n);
    this.core = this.connected(n);
  }

  /** Самая большая часть сети, где из любого места есть дорога в любое. */
  private connected(n: number): Uint8Array {
    const back: number[][] = Array.from({ length: n }, () => []);
    this.edges.forEach((e) => { back[e.b]!.push(e.a); if (!e.oneway) back[e.a]!.push(e.b); });
    const flood = (start: number, step: (v: number, go: (w: number) => void) => void) => {
      const on = new Uint8Array(n), todo = [start];
      on[start] = 1;
      while (todo.length) step(todo.pop()!, (w) => { if (!on[w]) { on[w] = 1; todo.push(w); } });
      return on;
    };
    let best = new Uint8Array(n), top = 0;
    const tried = new Uint8Array(n);
    for (let v = 0; v < n && top < n / 2; v++) {
      if (tried[v] || this.degree[v]! < 3) continue;
      const a = flood(v, (u, go) => { for (let k = this.from[u]!; k < this.from[u + 1]!; k++) { const q = this.arcs[k]!, e = this.edges[q >> 1]!; go(q & 1 ? e.a : e.b); } }), b = flood(v, (u, go) => back[u]!.forEach(go));
      let count = 0;
      for (let i = 0; i < n; i++) { a[i]! &= b[i]!; if (a[i]) { count++; tried[i] = 1; } }
      if (count > top) { top = count; best = a; }
    }
    return best;
  }

  /** Ближайшая улица. С курсом выбирает сторону движения, а из двух рядом — ту, вдоль которой стоит машина. */
  snap(x: number, z: number, yaw: number | null, out: Spot, accept?: (e: GraphEdge) => boolean): boolean {
    const { cell } = this, cx = Math.floor(x / cell), cz = Math.floor(z / cell), fx = yaw === null ? 0 : Math.sin(yaw), fz = yaw === null ? 0 : Math.cos(yaw);
    let best = Infinity;
    out.edge = -1; out.off = Infinity;
    for (let ring = 0; ring < 12 && best > (ring - 1) * cell; ring++) for (let k = -ring; k <= ring; k++) for (let i = -ring; i <= ring; i += Math.abs(k) === ring ? 1 : ring * 2 || 1) {
      const list = this.streets.get((cx + i + 512) * 1024 + cz + k + 512);
      if (list) for (const id of list) {
        const e = this.edges[id]!, l = e.line;
        if (accept && !accept(e)) continue;
        for (let q = 2, s = 0; q < l.length; q += 2) {
          const ax = l[q - 2]!, az = l[q - 1]!, ex = l[q]! - ax, ez = l[q + 1]! - az, len = Math.hypot(ex, ez);
          if (len < 0.01) continue;
          const t = Math.min(1, Math.max(0, ((x - ax) * ex + (z - az) * ez) / (len * len))), off = Math.hypot(ax + ex * t - x, az + ez * t - z);
          const along = (fx * ex + fz * ez) / len, score = Math.max(0, off - e.width / 2) + (yaw === null ? 0 : (e.oneway ? 1 - along : 1 - Math.abs(along)) * 6);
          if (score < best) { best = score; out.edge = id; out.s = s + len * t; out.off = off; out.dir = e.oneway || along >= 0 ? 1 : -1; }
          s += len;
        }
      }
    }
    return out.edge >= 0;
  }

  /** Точка на ребре: место и направление от a к b. */
  point(edge: number, s: number, out: { x: number; z: number; tx: number; tz: number }): void {
    const l = this.edges[edge]!.line;
    for (let q = 2; ; q += 2) {
      const ax = l[q - 2]!, az = l[q - 1]!, ex = l[q]! - ax, ez = l[q + 1]! - az, len = Math.hypot(ex, ez) || 1e-6;
      if (s > len && q < l.length - 2) { s -= len; continue; }
      const t = Math.min(1, Math.max(0, s / len));
      out.x = ax + ex * t; out.z = az + ez * t; out.tx = ex / len; out.tz = ez / len;
      return;
    }
  }

  private push(node: number, key: number): void {
    if (this.size === this.heap.length) { const h = new Int32Array(this.size * 2), k = new Float32Array(this.size * 2); h.set(this.heap); k.set(this.keys); this.heap = h; this.keys = k; }
    const { heap, keys } = this;
    let i = this.size++;
    while (i > 0) { const p = (i - 1) >> 1; if (keys[p]! <= key) break; heap[i] = heap[p]!; keys[i] = keys[p]!; i = p; }
    heap[i] = node; keys[i] = key;
  }
  private pop(): number {
    const { heap, keys } = this, top = heap[0]!, n = --this.size, node = heap[n]!, key = keys[n]!;
    let i = 0;
    for (;;) { let c = i * 2 + 1; if (c >= n) break; if (c + 1 < n && keys[c + 1]! < keys[c]!) c++; if (keys[c]! >= key) break; heap[i] = heap[c]!; keys[i] = keys[c]!; i = c; }
    heap[i] = node; keys[i] = key;
    return top;
  }

  /** Строит маршрут. Подъезжать к цели лучше с её стороны улицы: пассажир стоит справа. */
  find(a: Spot, b: Spot, out: Route): boolean {
    const { edges, len, nodes, cost, via, seen } = this, A = edges[a.edge]!, B = edges[b.edge]!, stamp = ++this.stamp;
    const goal = { x: 0, z: 0, tx: 0, tz: 0 };
    this.point(b.edge, b.s, goal);
    const ahead = (v: number) => Math.hypot(nodes[v * 2]! - goal.x, nodes[v * 2 + 1]! - goal.z);
    this.size = 0;
    const reach = (v: number, c: number, by: number) => { if (seen[v] === stamp && cost[v]! <= c) return; seen[v] = stamp; cost[v] = c; via[v] = by; this.push(v, c + ahead(v)); };
    const ka = COST[A.rank]!, kb = COST[B.rank]!, wide = B.width > 11 ? WRONG_SIDE : 25;
    reach(A.b, (len[a.edge]! - a.s) * ka + (a.dir > 0 ? 0 : TURN_BACK), -2);
    if (!A.oneway) reach(A.a, a.s * ka + (a.dir < 0 ? 0 : TURN_BACK), -3);
    let best = Infinity, last = -1, dir: 1 | -1 = 1;
    // Цель на той же улице впереди: ехать никуда не надо.
    if (a.edge === b.edge) {
      const d = b.s - a.s, way = d >= 0 ? 1 : -1;
      if (way > 0 || !A.oneway) { best = Math.abs(d) * ka + (way === a.dir ? 0 : TURN_BACK) + (way === b.dir ? 0 : wide); last = -2; dir = way; }
    }
    while (this.size) {
      const key = this.keys[0]!, v = this.pop(), c = cost[v]!;
      if (key >= best) break;
      if (key > c + ahead(v) + 0.5) continue;
      if (v === B.a) { const f = c + b.s * kb + (b.dir > 0 ? 0 : wide); if (f < best) { best = f; last = v; dir = 1; } }
      if (v === B.b && !B.oneway) { const f = c + (len[b.edge]! - b.s) * kb + (b.dir < 0 ? 0 : wide); if (f < best) { best = f; last = v; dir = -1; } }
      for (let k = this.from[v]!; k < this.from[v + 1]!; k++) {
        const q = this.arcs[k]!, id = q >> 1, e = edges[id]!;
        // Доехать до узла и вернуться — тот же разворот. На перекрёстке он удобнее, чем посреди улицы.
        const back = id === a.edge && via[v]! < 0 ? (this.degree[v]! > 2 ? TURN_CROSS : TURN_BACK) : 0;
        reach(q & 1 ? e.a : e.b, c + len[id]! * COST[e.rank]! + (this.degree[v]! > 2 ? 5 : 0) + back, q);
      }
    }
    out.clear();
    if (best === Infinity) return false;
    const { chain } = this;
    chain.length = 0;
    out.back = last === -2 ? dir !== a.dir : false;
    if (last === -2) { this.trace(a.edge, a.s, b.s, out); this.count(out, a.edge, Math.abs(b.s - a.s)); return true; }
    let v = last;
    while (via[v]! >= 0) { const q = via[v]!, e = edges[q >> 1]!; chain.push(q); v = q & 1 ? e.b : e.a; }
    chain.reverse();
    out.back = (via[v] === -2) !== a.dir > 0 || (chain.length > 0 && chain[0]! >> 1 === a.edge);
    this.trace(a.edge, a.s, via[v] === -2 ? len[a.edge]! : 0, out);
    this.count(out, a.edge, out.total);
    // Узел считается перекрёстком, если улиц в нём больше двух: на простом изгибе поворачивать не просят.
    const joints: number[] = [out.total, a.edge, v];
    for (const q of chain) { const id = q >> 1, e = edges[id]!; this.trace(id, q & 1 ? len[id]! : 0, q & 1 ? 0 : len[id]!, out); this.count(out, id, len[id]!); joints.push(out.total, id, q & 1 ? e.a : e.b); }
    const before = out.total;
    this.trace(b.edge, dir > 0 ? 0 : len[b.edge]!, b.s, out);
    this.count(out, b.edge, out.total - before);
    this.turns(out, joints, b.edge);
    return true;
  }
  private count(out: Route, edge: number, metres: number): void { out.par += metres / PACE[this.edges[edge]!.rank]!; }

  private trace(edge: number, s0: number, s1: number, out: Route): void {
    const l = this.edges[edge]!.line, p = { x: 0, z: 0, tx: 0, tz: 0 };
    this.point(edge, s0, p); out.add(p.x, p.z);
    const back = s1 < s0;
    let s = back ? this.len[edge]! : 0;
    for (let q = back ? l.length - 4 : 2; back ? q > 0 : q < l.length - 2; q += back ? -2 : 2) {
      s += (back ? -1 : 1) * Math.hypot(l[q]! - l[back ? q + 2 : q - 2]!, l[q + 1]! - l[back ? q + 3 : q - 1]!);
      if (back ? s < s0 && s > s1 : s > s0 && s < s1) out.add(l[q]!, l[q + 1]!);
    }
    this.point(edge, s1, p); out.add(p.x, p.z);
  }

  /** Повороты: угол между улицами за 14 м до узла и после него. Перекрёсток широкого проспекта — это два узла, их складываем. */
  private turns(out: Route, joints: readonly number[], lastEdge: number): void {
    const { edges, degree } = this, p = { x: 0, z: 0 }, q = { x: 0, z: 0 };
    const heading = (s0: number, s1: number) => { out.at(Math.max(0, s0), p); out.at(Math.min(out.total, s1), q); return Math.atan2(q.x - p.x, q.z - p.z); };
    for (let k = 0; k < joints.length; k += 3) {
      const at = joints[k]!, node = joints[k + 2]!;
      if (at < 1 || at > out.total - 3) continue;
      const turn = wrapAngle(heading(at + 2, at + 15) - heading(at - 15, at - 2));
      // На простом изгибе улицы поворачивать не просят, но разворот называют всегда.
      if (degree[node]! < 3 && Math.abs(turn) < 2.5) continue;
      const prev = out.steps[out.steps.length - 1];
      if (Math.abs(turn) < 0.5) continue;
      let name = '';
      for (let m = k + 3; m <= joints.length && !name; m += 3) { if (m > k + 3 && joints[m - 3]! - at > 60) break; name = edges[m < joints.length ? joints[m + 1]! : lastEdge]!.name; }
      const h = heading(at + 4, at + 90), way = wayOf(Math.sin(h), Math.cos(h));
      if (prev && at - prev.at < 32) { prev.turn = wrapAngle(prev.turn + turn); if (Math.abs(prev.turn) < 0.45) out.steps.pop(); else { prev.name = name || prev.name; prev.way = way; } } else out.steps.push({ at, turn, name, way });
      out.par += 3;
    }
  }
}
