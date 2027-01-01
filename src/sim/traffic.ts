import { CONFIG } from '../config';
import { clamp, makeRandom } from '../world/math';
import type { Net, Overlap } from '../world/net';

/** Препятствие на дороге, о котором сеть движения не знает: игрок, разбитая машина, упавший человек. */
/** y — низ, м; NaN, если этаж неизвестен. */
export interface Obstacle { on: boolean; x: number; y: number; z: number; hx: number; hz: number; yaw: number; vx: number; vz: number; person: boolean }
export const makeObstacle = (person = false): Obstacle => ({ on: false, x: 0, y: NaN, z: 0, hx: 0.3, hz: 0.3, yaw: 0, vx: 0, vz: 0, person });

/** Что машинам нужно знать о пешеходах. */
export interface Crowd {
  /** Нужно ли уступить на переходе walk в месте d. waited — сколько машина уже ждёт, eta — через сколько будет там. */
  blocks(walk: number, d: number, waited: number, eta: number): boolean;
}
/** Развязки в два этажа. */
export interface Levels { split(x: number, z: number): boolean; aligned(x: number, z: number, tx: number, tz: number): boolean; along(x: number, z: number, tx: number, tz: number, top: number): number }
/** Откуда смотрит игрок: на глазах машины не появляются и не исчезают. */
/** back: игрок видит и то, что позади, — в зеркалах. */
export interface Viewer { x: number; z: number; dx: number; dz: number; back?: boolean }

export const DRIVE = 0, LOOSE = 1;
const { traffic: T } = CONFIG;
const FAR = 1e6;

export class Vehicle {
  on = false;
  readonly id: number;
  kind = 0;
  colour = 0;
  half = 2.3;
  wide = 0.9;
  base = 1.35;
  mode: typeof DRIVE | typeof LOOSE = DRIVE;
  path = 0;
  s = 0;
  v = 0;
  acc = 0;
  /** Откуда приехали: задняя ось может быть ещё там. */
  prev = -1;
  /** Куда поворачиваем в конце полосы. */
  turn = -1;
  /** Траектория, которую перекрёсток за нами закрепил. */
  held = -1;
  heldAt = 0;
  lat = 0;
  latTo = 0;
  latV = 0;
  /** Полоса, из которой ещё не до конца перестроились. */
  ghost = -1;
  ghostS = 0;
  eager = 1;
  headway = 1.3;
  pull = 1.8;
  /** Сколько стоим. */
  wait = 0;
  /** Сколько стоим не из-за красного и не в очереди за тем, кто ждёт красного. */
  stuck = 0;
  /** Ближайшее препятствие из списка: зазор, скорость вдоль пути, сторона. */
  obGap = FAR;
  obV = 0;
  obSide = 0;
  obHalf = 0;
  obEnd = -FAR;
  /** Ещё не отвернули от препятствия, едем вдоль него шагом. */
  tight = false;
  obStill = 0;
  crossGap = FAR;
  red = false;
  /** Стоит именно перед переходом и пропускает людей. */
  lets = false;
  tick = 0;
  sinceChange = 0;
  horn = 0;
  brake = false;
  blink = 0;
  hazard = false;
  x = 0; y = 0; z = 0; yaw = 0; pitch = 0; roll = 0;
  readonly q = { x: 0, y: 0, z: 0, w: 1 };
  spin = 0;
  steer = 0;
  /** Номер тела в физике, −1 вдали от игрока. */
  body = -1;
  loose = 0;
  /** После удара доезжает перекрёсток сам: пока не уехал, его объезжают и пропускают как препятствие. */
  back = false;
  /** Насколько кузов ещё не там, где велит путь: после возвращения сходится понемногу, без рывка. */
  ox = 0; oy = 0; oz = 0;

  constructor(id: number) { this.id = id; }
}

interface P { x: number; z: number; tx: number; tz: number }
const point = (): P => ({ x: 0, z: 0, tx: 0, tz: 0 });

/** Поток машин: едут по полосам, держат дистанцию, ждут светофор и уступают. Не знает о физике. */
export class Traffic {
  readonly net: Net;
  readonly cars: Vehicle[] = [];
  time = 0;
  /** Насколько медленнее обычного едут: зимой осторожнее. */
  pace = 1;
  /** Сколько машин держать вокруг игрока. */
  target: number;
  /** Игрок, на машине и пешком; дальше места для упавших людей. */
  readonly obstacles: Obstacle[] = [];
  /** Машины друзей и сами друзья: заполняет Friends. */
  guests: readonly Obstacle[] = [];
  /** Сдвинутые ударом припаркованные машины. */
  readonly wrecks: Obstacle[] = [];
  crowd: Crowd | null = null;
  /** Сколько раз пришлось убрать застрявшую машину. */
  recycled = 0;
  honks = 0;
  private readonly height: (x: number, z: number, y?: number) => number;
  levels: Levels | null = null;
  private readonly rnd: () => number;
  /** Односвязные списки по путям. Узлы: сами машины, затем их тени при перестроении. */
  private readonly head: Int32Array;
  private readonly link: Int32Array;
  private readonly nodeS: Float32Array;
  private readonly claimed: Float32Array;
  private readonly holders: number[][];
  private readonly priority: Int32Array;
  private readonly lanesNear: number[] = [];
  private nearTimer = 0;
  private spawnTimer = 0;
  private readonly a = point();
  private readonly b = point();
  private readonly c = point();
  private readonly found = { gap: FAR, v: 0, id: -1 };
  private readonly lanes: Net['data']['lanes'];
  private readonly turns: Net['data']['turns'];
  private readonly borderLane: Uint8Array;
  private readonly flow: Float32Array;
  /** Траектории, ведущие в полосу. */
  private readonly feeders: number[][];
  /** Габариты полос и траекторий: по ним далёкие отсеиваются сразу. */
  private readonly boxes: Float32Array;

  constructor(net: Net, height: (x: number, z: number, y?: number) => number, seed = 1) {
    this.net = net;
    this.height = height;
    this.rnd = makeRandom(seed);
    this.lanes = net.data.lanes;
    this.turns = net.data.turns;
    this.target = T.day;
    for (let i = 0; i < T.pool; i++) this.cars.push(new Vehicle(i));
    this.head = new Int32Array(net.paths.length).fill(-1);
    this.link = new Int32Array(T.pool * 2).fill(-1);
    this.nodeS = new Float32Array(T.pool * 2);
    this.claimed = new Float32Array(this.lanes.length);
    this.holders = this.turns.map(() => []);
    this.priority = new Int32Array(net.data.junctions.length).fill(-1);
    this.borderLane = Uint8Array.from(this.lanes, (l) => (l.j < 0 ? 1 : 0));
    for (let i = 0; i < 2; i++) this.obstacles.push(makeObstacle(i === 1));
    this.flow = this.capacity();
    this.feeders = this.lanes.map(() => []);
    this.turns.forEach((t, i) => this.feeders[t.to]!.push(i));
    // Патруль и соперник из миссии, дальше упавшие люди, последним вертолёт.
    this.obstacles.push(makeObstacle(false), makeObstacle(false));
    for (let i = 0; i < 8; i++) this.obstacles.push(makeObstacle(true));
    this.obstacles.push(makeObstacle(false));
    for (let i = 0; i < 9; i++) this.wrecks.push(makeObstacle(false));
    this.boxes = new Float32Array(net.paths.length * 4);
    [...this.lanes, ...this.turns].forEach(({ p }, i) => {
      let x0 = Infinity, z0 = Infinity, x1 = -Infinity, z1 = -Infinity;
      for (let k = 0; k < p.length; k += 2) { x0 = Math.min(x0, p[k]!); x1 = Math.max(x1, p[k]!); z0 = Math.min(z0, p[k + 1]!); z1 = Math.max(z1, p[k + 1]!); }
      this.boxes.set([x0, z0, x1, z1], i * 4);
    });
  }

  /**
   * Пропускная способность того, что дальше по пути, 0..1. Арбат перекрывает несколько улиц,
   * и поток с широкого проспекта упирается в одну полосу: водители это знают и сворачивают туда реже.
   */
  private capacity(): Float32Array {
    const feeders = new Float32Array(this.lanes.length);
    for (const t of this.turns) feeders[t.to]! += 1 / this.lanes[t.from]!.next.length;
    let flow = new Float32Array(this.lanes.length).fill(1);
    for (let round = 0; round < 6; round++) {
      const next = new Float32Array(flow.length);
      this.lanes.forEach((l, i) => {
        if (!l.next.length) { next[i] = 1; return; }
        let out = 0;
        for (const k of l.next) out += flow[this.turns[k]!.to]! / Math.max(1, feeders[this.turns[k]!.to]!);
        next[i] = Math.min(1, 0.15 + out * 0.85);
      });
      flow = next;
    }
    return flow;
  }

  // ── Списки ──
  private relist(): void {
    this.head.fill(-1);
    for (const c of this.cars) {
      if (!c.on || c.mode !== DRIVE) continue;
      this.insert(c.id, c.path, c.s);
      if (c.ghost >= 0) this.insert(c.id + T.pool, c.ghost, c.ghostS);
    }
  }
  private insert(node: number, path: number, s: number): void {
    this.nodeS[node] = s;
    let at = this.head[path]!, before = -1;
    while (at >= 0 && this.nodeS[at]! < s) { before = at; at = this.link[at]!; }
    this.link[node] = at;
    if (before < 0) this.head[path] = node; else this.link[before] = node;
  }
  private owner(node: number): Vehicle { return this.cars[node % T.pool]!; }

  /** Первый в списке пути после места s. */
  private after(path: number, s: number, self: number): number {
    let n = this.head[path]!;
    while (n >= 0 && (this.nodeS[n]! < s || n % T.pool === self)) n = this.link[n]!;
    return n;
  }
  private lastBefore(path: number, s: number, self: number): number {
    let n = this.head[path]!, best = -1;
    while (n >= 0 && this.nodeS[n]! < s) { if (n % T.pool !== self) best = n; n = this.link[n]!; }
    return best;
  }

  private following(path: number): number {
    // Для полосы продолжение зависит от машины, для траектории известно.
    return path >= this.net.laneTotal ? this.turns[path - this.net.laneTotal]!.to : -1;
  }
  /** Точка на пути машины на ds впереди (или позади) неё. */
  private ahead(c: Vehicle, ds: number, out: P): void {
    const { paths, laneTotal } = this.net;
    let path = c.path, s = c.s + ds;
    if (s < 0 && c.prev >= 0) { paths[c.prev]!.at(paths[c.prev]!.len + s, out); return; }
    for (let k = 0; k < 3; k++) {
      const len = paths[path]!.len;
      if (s <= len) break;
      const next = path < laneTotal ? (path === c.path && c.turn >= 0 ? laneTotal + c.turn : -1) : this.following(path);
      if (next < 0) break;
      s -= len;
      path = next;
    }
    paths[path]!.at(s, out);
  }

  /** Ближайшая машина впереди по пути следования. */
  private leader(c: Vehicle, reach: number): void {
    const { paths, laneTotal } = this.net;
    const f = this.found;
    f.gap = FAR; f.v = 0; f.id = -1;
    let path = c.path, from = c.s, passed = -c.s;
    const consider = (n: number) => {
      const o = this.owner(n), gap = passed + this.nodeS[n]! - o.half - c.half;
      if (gap < f.gap) { f.gap = gap; f.v = o.v; f.id = o.id; }
    };
    for (let k = 0; k < 4; k++) {
      const sides = this.net.overlaps[path]!;
      for (let i = 0; i < sides.length; i++) if (sides[i]![2] > from) this.abreast(c, sides[i]!, passed);
      const n = this.after(path, from + (k ? -1 : 0.001), c.id);
      if (n >= 0) consider(n);
      if (path >= laneTotal) {
        // Соседние траектории из той же полосы сначала идут по тому же месту.
        const same = this.turns[path - laneTotal]!.same;
        for (let i = 0; i < same.length; i++) {
          const m = this.after(laneTotal + same[i]![0], from + (k ? -1 : 0.001), c.id);
          if (m >= 0 && this.nodeS[m]! - this.owner(m).half < same[i]![1] + 2) consider(m);
        }
      }
      if (n >= 0) return;
      passed += paths[path]!.len;
      if (passed > reach) return;
      const next = path < laneTotal ? (path === c.path && c.turn >= 0 ? laneTotal + c.turn : -1) : this.following(path);
      if (next < 0) return;
      path = next;
      from = 0;
    }
  }

  /**
   * Чужой путь сходится с нашим: едем за тем, кто на нём впереди, как будто он уже перед нами.
   * Кто впереди, оба считают одинаково, поэтому вливаются через одного.
   */
  private abreast(c: Vehicle, side: Overlap, passed: number): void {
    const f = this.found, path = side[0], a0 = side[1], b0 = side[3], b1 = side[4], scale = (side[2] - a0) / (b1 - b0);
    for (let n = this.head[path]!; n >= 0; n = this.link[n]!) {
      const s = this.nodeS[n]!, o = this.owner(n);
      if (o === c || s + 34 < b0) continue;
      if (s - o.half > b1) return;
      const inside = s + o.half > b0;
      if (!inside && o.v < 2) continue;
      const lead = passed + a0 + (s - b0) * (inside ? scale : 1);
      // Почти вровень: решает номер. Если оба встали, первым трогается тот, кому выпало меньше ждать.
      if (lead < -0.6 || (lead < 0.6 && o.id > c.id) || (lead < 4 && c.wait > 3 + (c.id % 7) && o.v < 0.3)) continue;
      let gap = lead - o.half - c.half;
      // Он ещё не въехал в общее место: раньше его начала останавливаться незачем.
      if (!inside) gap = Math.max(gap, passed + a0 - c.half - 0.5);
      if (gap < f.gap) { f.gap = gap; f.v = o.v; f.id = o.id; }
      return;
    }
  }

  // ── Главный шаг ──
  update(dt: number, eye: Viewer): void {
    this.time += dt;
    this.relist();
    this.populate(dt, eye);
    this.arbitrate();
    for (const c of this.cars) {
      if (!c.on) continue;
      if (c.mode === DRIVE) this.drive(c, dt, eye); else c.loose += dt;
      if (c.horn > 0) c.horn -= dt;
    }
  }

  private drive(c: Vehicle, dt: number, eye: Viewer): void {
    const { paths, laneTotal, data } = this.net;
    const onLane = c.path < laneTotal;
    const path = paths[c.path]!;
    const rest = path.len - c.s;
    if (--c.tick <= 0) { c.tick = 6; this.look(c, eye); } else { const move = (c.v - c.obV) * dt; c.obGap -= move; c.obEnd -= move; c.crossGap -= c.v * dt; }
    // Желаемая скорость: своя полоса и то, что впереди (поворот медленнее).
    let want = path.v * c.eager * this.pace;
    const calm = 1.9;
    if (onLane && c.turn >= 0) {
      const t = paths[laneTotal + c.turn]!;
      want = Math.min(want, Math.sqrt(t.v * t.v + 2 * calm * Math.max(0, rest - 1)) * Math.min(1, c.eager));
    } else if (!onLane) want = Math.min(want, path.v * Math.min(1.08, c.eager));
    if (c.latTo !== 0) want = Math.min(want, c.tight ? 1.7 : 5);
    // За коротким куском ещё одна стоп-линия: подъезжаем так, чтобы успеть встать и перед ней.
    const to = !onLane ? this.turns[c.path - laneTotal]!.to : c.turn >= 0 ? this.turns[c.turn]!.to : -1;
    if (to >= 0 && paths[to]!.len < 45 && this.lanes[to]!.j >= 0) want = Math.min(want, Math.sqrt(2 * calm * Math.max(1, rest + (onLane ? paths[laneTotal + c.turn]!.len : 0) + paths[to]!.len - c.half)));
    // Ближайшее, перед чем надо остановиться.
    const reach = 14 + c.v * 3.2;
    this.leader(c, reach);
    let acc = this.idm(c, want, this.found.gap, this.found.v);
    const queued = this.found.gap < 7 ? this.found.id : -1;
    if (c.obGap < reach) acc = Math.min(acc, this.idm(c, want, c.obGap, c.obV));
    if (c.crossGap < reach) acc = Math.min(acc, this.idm(c, want, c.crossGap, 0));
    c.red = false;
    if (onLane && c.held < 0) {
      const line = rest - c.half + 1.2;
      if (c.turn >= 0) {
        if (line < reach) acc = Math.min(acc, this.idm(c, want, Math.max(0.05, line), 0));
        c.red = data.junctions[this.lanes[c.path]!.j]!.green.length > 0 && this.net.light(this.lanes[c.path]!.j, this.turns[c.turn]!.phase, this.time) !== 'green';
      } else if (this.near(c.x, c.z, eye, 110)) acc = Math.min(acc, this.idm(c, want, Math.max(0.05, line), 0));
    }
    c.acc = clamp(acc, -8, c.pull);
    c.lets = c.crossGap < 7 && this.found.gap > c.crossGap + 1 && c.obGap > c.crossGap;
    c.v = Math.max(0, c.v + c.acc * dt);
    if (c.v < 0.05 && c.acc <= 0.02) c.v = 0;
    c.brake = c.acc < -0.6 || c.v < 0.2;
    c.s += c.v * dt;
    if (c.ghost >= 0) { c.ghostS += c.v * dt; if (Math.abs(c.lat) < 1.3 || c.ghostS > paths[c.ghost]!.len) c.ghost = -1; }
    c.wait = c.v < 0.3 ? c.wait + dt : 0;
    c.sinceChange += dt;
    const lead = queued >= 0 ? this.cars[queued]! : null;
    const excused = c.red || (lead !== null && lead.wait > 0 && lead.stuck === 0 && c.obGap > 12);
    c.stuck = c.v < 0.3 && !excused ? c.stuck + dt : c.v > 1 ? 0 : c.stuck;
    // Поперечное смещение: перестроение или объезд.
    const target = c.latTo, d = target - c.lat;
    const rate = Math.min(1.5, c.latTo !== 0 ? 0.1 + c.v * 0.55 : 0.2 + c.v * 0.28) * clamp(Math.abs(d) * 1.4, 0.25, 1);
    const move = c.v > 0.1 ? clamp(d, -rate * dt, rate * dt) : 0;
    c.latV = move / dt;
    c.lat += move;
    if (c.latTo !== 0 && c.obEnd < -c.half - 1) c.latTo = 0;
    // Переход на следующий путь.
    if (c.s > path.len) {
      if (onLane) {
        if (c.turn < 0) { this.remove(c); return; }
        c.s -= path.len; c.prev = c.path; c.path = laneTotal + c.turn; c.turn = -1;
      } else {
        const t = this.turns[c.path - laneTotal]!;
        c.s -= path.len; c.prev = c.path; c.path = t.to;
        c.turn = this.choose(c, eye);
      }
      c.tick = 0;
    }
    if (c.held >= 0 && c.path === this.turns[c.held]!.to && c.s > c.half + 0.8) this.release(c);
    c.blink = this.signal(c);
    this.place(c, dt);
  }

  private idm(c: Vehicle, want: number, gap: number, vLead: number): number {
    const free = 1 - Math.pow(c.v / Math.max(want, 0.5), 4);
    if (gap > 90) return c.pull * free;
    const s = Math.max(gap, 0.1);
    const need = T.gap + Math.max(0, c.v * c.headway + (c.v * (c.v - vLead)) / (2 * Math.sqrt(c.pull * T.brake)));
    return c.pull * (free - (need / s) * (need / s));
  }

  private signal(c: Vehicle): number {
    const { laneTotal } = this.net;
    if (c.ghost >= 0 || c.latTo !== 0) return c.lat - c.latTo > 0.4 ? -1 : c.latTo - c.lat > 0.4 ? 1 : 0;
    if (c.path >= laneTotal) return -this.turns[c.path - laneTotal]!.turn;
    if (c.turn < 0) return 0;
    return this.net.paths[c.path]!.len - c.s < 38 ? -this.turns[c.turn]!.turn : 0;
  }

  // ── Обзор: 10 раз в секунду ──
  private look(c: Vehicle, eye: Viewer): void {
    const { paths, laneTotal, crossings } = this.net;
    const reach = 12 + c.v * 3.2;
    c.obGap = FAR; c.obV = 0; c.obStill = 0; c.crossGap = FAR; c.tight = false;
    let end = -FAR;
    for (const o of this.obstacles) if (o.on) end = Math.max(end, this.meet(c, o, reach));
    for (const o of this.guests) if (o.on) end = Math.max(end, this.meet(c, o, reach));
    for (const o of this.wrecks) if (o.on) end = Math.max(end, this.meet(c, o, reach));
    for (const o of this.cars) {
      if (!o.on || o === c) continue;
      if (o.mode === LOOSE || ((o.back || c.back) && o.path !== c.path) || (o.latTo !== 0 && Math.abs(o.lat) > 0.7 && o.ghost < 0 && o.path !== c.path)) {
        this.temp.x = o.x; this.temp.y = o.y; this.temp.z = o.z; this.temp.hx = o.wide; this.temp.hz = o.half; this.temp.yaw = o.yaw;
        this.temp.vx = Math.sin(o.yaw) * o.v; this.temp.vz = Math.cos(o.yaw) * o.v; this.temp.on = true;
        end = Math.max(end, this.meet(c, this.temp, reach));
      }
    }
    c.obEnd = end;
    // Переходы на своём пути и дальше.
    if (this.crowd) {
      let path = c.path, passed = -c.s;
      for (let k = 0; k < 3; k++) {
        const list = crossings[path]!;
        for (let i = 0; i < list.length; i++) {
          const [walk, s, d] = list[i]!;
          const gap = passed + s - c.half - 1.9;
          if (gap < -1.2 || gap > reach || gap >= c.crossGap) continue;
          if (c.v * c.v > 2 * 4.5 * Math.max(gap, 0.1)) continue;
          // Считаем до момента, когда с перехода уйдёт и задний бампер.
          if (this.crowd.blocks(walk, d, c.wait, Math.max(0, gap + c.half * 2 + 1) / Math.max(c.v, 3))) c.crossGap = Math.max(0.05, gap);
        }
        passed += paths[path]!.len;
        if (passed > reach) break;
        const next = path < laneTotal ? (path === c.path && c.turn >= 0 ? laneTotal + c.turn : -1) : this.following(path);
        if (next < 0) break;
        path = next;
      }
    }
    if (c.obGap < 8 && c.v < 1.5 && c.wait > 2.5 && c.horn <= -4 - (c.id % 5)) { c.horn = 0.35 + (c.id % 3) * 0.2; this.honks++; }
    if (c.horn <= 0) c.horn -= 0.1;
    if (c.path < laneTotal && c.held < 0) this.weave(c);
    // Стоит безнадёжно и никто не видит: убираем.
    if (c.stuck > T.giveUp && !this.near(c.x, c.z, eye, 60) && !this.sees(c.x, c.z, eye)) { this.recycled++; this.remove(c); }
    // Игрок встал посреди перекрёстка, и все ждут друг друга по кругу: сами они уже не разъедутся. Сначала уходят те, кого не видно.
    else if (c.path >= laneTotal && c.stuck > T.giveUp * (this.sees(c.x, c.z, eye) ? 2 : 1.4) && (c.x - eye.x) ** 2 + (c.z - eye.z) ** 2 < 900) { this.recycled++; this.remove(c); }
  }
  private readonly temp = makeObstacle();

  /** Сверяет препятствие с путём машины. Возвращает, где оно кончается вдоль пути. */
  private meet(c: Vehicle, o: Obstacle, reach: number): number {
    const dx = o.x - c.x, dz = o.z - c.z, big = o.hz + 3;
    if (dx * dx + dz * dz > (reach + c.half + big) ** 2) return -FAR;
    const q = this.c;
    let best = Infinity, at = 0;
    for (let ds = -8; ds <= reach + c.half + 2; ds += 2) {
      this.ahead(c, ds, q);
      const e = (q.x - o.x) ** 2 + (q.z - o.z) ** 2;
      if (e < best) { best = e; at = ds; }
    }
    this.ahead(c, at, q);
    const along = (o.x - q.x) * q.tx + (o.z - q.z) * q.tz;
    const side = -(o.x - q.x) * q.tz + (o.z - q.z) * q.tx;
    const ds = at + along;
    if (Math.abs(along) > 3.2 + o.hz) return -FAR;
    // На развязке он может быть этажом выше или ниже.
    if (this.levels && o.y === o.y && this.levels.split(o.x, o.z) && this.levels.aligned(o.x, o.z, q.tx, q.tz) === Math.abs(o.y - this.height(o.x, o.z)) < 2.6) return -FAR;
    const rel = Math.abs(Math.cos(o.yaw) * q.tz + Math.sin(o.yaw) * q.tx);
    const cross = Math.sqrt(Math.max(0, 1 - rel * rel));
    const wide = o.hz * cross + o.hx * rel, long = o.hz * rel + o.hx * cross;
    const vAlong = o.vx * q.tx + o.vz * q.tz, vSide = -o.vx * q.tz + o.vz * q.tx;
    if (ds < -c.half) return ds + long;
    // Кто движется поперёк, тот скоро будет в другом месте.
    const later = side + vSide * clamp((ds - c.half) / Math.max(c.v, 2.5), 0, 2.5);
    const room = wide + c.wide + (o.person ? 0.5 : 0.3);
    const lane = c.latTo !== 0 || c.ghost >= 0 ? c.latTo : c.lat;
    if (Math.abs(side - lane) > room && Math.abs(later - lane) > room && (side - lane) * (later - lane) > 0) {
      if (c.latTo !== 0 && ds > 0 && ds - long - c.half < 6 && Math.abs(side - c.lat) < room - 0.15) c.tight = true;
      return ds + long;
    }
    const still = o.vx * o.vx + o.vz * o.vz < 0.4 && !o.person;
    // Перед неподвижным встаём подальше, чтобы хватило места отвернуть.
    const gap = ds - long - c.half - (o.person ? 1 : still ? 2.6 : 0);
    if (gap < c.obGap && ds > 0) {
      c.obGap = Math.max(gap, 0.05); c.obV = Math.max(0, vAlong); c.obSide = side; c.obHalf = wide;
      c.obStill = still ? 1 : 0;
    }
    return ds + long;
  }

  /** Перестроение и объезд. */
  private weave(c: Vehicle): void {
    const lane = this.lanes[c.path]!, len = this.net.paths[c.path]!.len;
    const rest = len - c.s;
    if (c.ghost >= 0 || c.latTo !== 0 || c.sinceChange < 2.5) return;
    const blocked = c.obStill === 1 && c.obGap < 26 && (!c.red || rest > 45 || c.wait > 25);
    if (blocked) {
      if (rest > 9 && c.obGap > 1.2 && (this.change(c, lane.l) || this.change(c, lane.r))) return;
      if (c.wait < 2.5 && c.v > 2) return;
      // Соседней полосы нет: объезжаем по свободному месту.
      const pad = c.wide + 0.4;
      const left = c.obSide - c.obHalf - pad, right = c.obSide + c.obHalf + pad;
      const okL = left > -(lane.roomL - c.wide - 0.15), okR = right < lane.roomR - c.wide - 0.15;
      const go = okR && (!okL || Math.abs(right) < Math.abs(left)) ? right : okL ? left : 0;
      if (go !== 0 && c.obGap > 0.6 && (Math.abs(go) < 1.2 || this.oncomingClear(c, go))) { c.latTo = go; c.obEnd = 0; c.sinceChange = 0; }
      return;
    }
    // Медленная машина впереди, а рядом свободно.
    this.leader(c, 40);
    if (this.found.id < 0 || this.found.gap > 22 || rest < 45 || c.v < 4) return;
    const want = this.net.paths[c.path]!.v * c.eager;
    if (this.found.v > want - 2.2 || this.rnd() > 0.12) return;
    if (!this.change(c, lane.l)) this.change(c, lane.r);
  }

  private change(c: Vehicle, to: number): boolean {
    if (to < 0) return false;
    const { paths } = this.net;
    const s = Math.min(paths[to]!.len - 0.5, (c.s / paths[c.path]!.len) * paths[to]!.len);
    const front = this.after(to, s, c.id), back = this.lastBefore(to, s, c.id);
    if (front >= 0) { const o = this.owner(front); if (this.nodeS[front]! - s - o.half - c.half < 2.5 + Math.max(0, c.v - o.v) * 1.6 + c.v * 0.4) return false; }
    if (back >= 0) { const o = this.owner(back); if (s - this.nodeS[back]! - o.half - c.half < 2 + Math.max(0, o.v - c.v) * 1.8 + o.v * 0.5) return false; }
    // И препятствие не должно занимать и ту полосу.
    paths[c.path]!.at(c.s, this.a);
    paths[to]!.at(s, this.b);
    const side = -(this.b.x - this.a.x) * this.a.tz + (this.b.z - this.a.z) * this.a.tx;
    if (c.obGap < 40 && Math.abs(c.obSide - side) < c.obHalf + c.wide + 0.3) return false;
    c.ghost = c.path; c.ghostS = c.s;
    c.path = to; c.s = s; c.lat -= side; c.latTo = 0; c.prev = -1; c.sinceChange = 0;
    c.turn = this.choose(c, null);
    c.obGap = FAR; c.tick = 0;
    this.relist();
    return true;
  }

  private oncomingClear(c: Vehicle, lat: number): boolean {
    const s = Math.sin(c.yaw), k = Math.cos(c.yaw);
    for (const o of this.cars) {
      if (!o.on || o === c) continue;
      const dx = o.x - c.x, dz = o.z - c.z, along = dx * s + dz * k, side = -dx * k + dz * s;
      if (along < -4 || along > 24 + o.v * 5.5 + c.obGap) continue;
      if (Math.abs(side - (lat - c.lat)) < 2.1 && (Math.cos(o.yaw - c.yaw) < 0 || along < 14)) return false;
    }
    return true;
  }

  /**
   * Можно ли выйти на дорогу перед местом s на пути path: need — сколько секунд пешеход будет в опасности.
   * mine — очередь пешеходов: тогда хватит того, что машина стоит или успеет затормозить.
   */
  safeToCross(path: number, s: number, need: number, mine: boolean, depth = 2): boolean {
    const { laneTotal, paths } = this.net;
    let n = this.head[path]!;
    while (n >= 0) {
      const o = this.owner(n), gap = s - this.nodeS[n]! - o.half;
      n = this.link[n]!;
      if (gap < -o.half * 2 - 1.2) continue;
      if (gap < 0.4) return false;
      // Постояла, пропустила людей: теперь её очередь, новые на переход не выходят.
      if (o.v < 0.4) { if (o.lets && (!mine || o.wait > 5)) return false; continue; }
      if (gap / o.v > need) continue;
      if (!mine || (o.v * o.v) / (2 * 2.4) + 2.5 > gap) return false;
    }
    if (depth === 0 || s > 60) return true;
    if (path >= laneTotal) {
      const from = this.turns[path - laneTotal]!.from, len = paths[from]!.len;
      for (n = this.head[from]!; n >= 0; n = this.link[n]!) {
        const o = this.owner(n), gap = len - this.nodeS[n]! + s - o.half;
        if (o.held !== path - laneTotal || o.v < 0.4 || gap / o.v > need) continue;
        if (!mine || (o.v * o.v) / (2 * 2.4) + 2.5 > gap) return false;
      }
      return true;
    }
    for (const t of this.feeders[path]!) if (!this.safeToCross(laneTotal + t, s + paths[laneTotal + t]!.len, need, mine, depth - 1)) return false;
    return true;
  }

  // ── Перекрёстки ──
  private arbitrate(): void {
    const { paths, laneTotal, data } = this.net;
    this.priority.fill(-1);
    // Кто ждёт дольше всех и может ехать, тому уступают даже с главной.
    for (const c of this.cars) {
      if (!c.on || c.mode !== DRIVE || c.path >= laneTotal || c.held >= 0 || c.turn < 0 || c.wait < T.patience || c.red) continue;
      const j = this.lanes[c.path]!.j, best = this.priority[j]!;
      if (paths[c.path]!.len - c.s > c.half + 3.5 || (best >= 0 && this.cars[best]!.wait >= c.wait)) continue;
      if (this.roomFor(c)) this.priority[j] = c.id;
    }
    for (const c of this.cars) {
      if (!c.on || c.mode !== DRIVE || c.path >= laneTotal || c.turn < 0) continue;
      const rest = paths[c.path]!.len - c.s - c.half;
      const t = this.turns[c.turn]!;
      const light = data.junctions[t.j]!.green.length ? this.net.light(t.j, t.phase, this.time) : 'green';
      const canStop = (c.v * c.v) / (2 * 3) < rest;
      if (c.held >= 0) {
        // Загорелся жёлтый, а мы ещё можем встать; или так и не поехали.
        if (c.held === c.turn && ((light !== 'green' && (canStop || c.v < 0.4) && rest > -1.3) || (c.wait > 4 && this.time - c.heldAt > 4))) this.release(c);
        continue;
      }
      if (rest > (c.v * c.v) / (2 * 2.2) + 7 + c.v * 0.6) continue;
      if (light === 'red' || (light === 'yellow' && canStop)) continue;
      const n = this.after(c.path, c.s + 0.001, c.id);
      if (n >= 0 && this.owner(n).held < 0) continue;
      if (!this.roomFor(c) || !this.free(c)) continue;
      c.held = c.turn;
      c.heldAt = this.time;
      this.holders[c.turn]!.push(c.id);
      this.claimed[t.to]! += c.half * 2 + T.gap;
    }
  }

  /** Есть ли место за перекрёстком: встать посреди него нельзя. */
  private roomFor(c: Vehicle): boolean {
    const t = this.turns[c.turn]!;
    // Никому дорогу не перекроем: можно стоять и на самом съезде.
    if (!t.x.length) return true;
    const n = this.after(t.to, -99, c.id);
    let free = this.net.paths[t.to]!.len + 4;
    if (n >= 0) { const o = this.owner(n); free = this.nodeS[n]! - o.half + Math.max(0, o.v - 1) * 2.2; }
    return free - this.claimed[t.to]! > c.half * 2 + 1.5;
  }

  /** Не мешаем ли тем, кто уже едет, и тем, кому обязаны уступить. */
  private free(c: Vehicle): boolean {
    const { paths, laneTotal, crossings } = this.net;
    const t = this.turns[c.turn]!;
    const boss = this.priority[t.j]!;
    const first = boss === c.id;
    for (let i = 0; i < t.x.length; i++) {
      const [k, a0, , b0, b1, soft] = t.x[i]!;
      const list = this.holders[k]!;
      for (let h = 0; h < list.length; h++) {
        const o = this.cars[list[h]!]!;
        if (soft) {
          // Сливаемся в одну сторону: дальше едем друг за другом. Не лезем лишь перед самым носом у того, кто главнее.
          if (this.turns[k]!.prio >= t.prio || o.path !== laneTotal + k) continue;
          const his = (b0 - o.s) / Math.max(o.v, 2), mine = (a0 + paths[c.path]!.len - c.s) / Math.max(c.v, 4);
          if (his > mine - 0.5 && his < mine + 2.6) return false;
          continue;
        }
        if (o.path === laneTotal + k && o.s - o.half > b1 + 0.3) continue;
        // Далёкое место пересечения он освободит раньше, чем мы доедем.
        if (this.turns[k]!.to !== t.to && o.path === laneTotal + k && o.v > 3 && (b1 + o.half - o.s) / o.v < (a0 + paths[c.path]!.len - c.s - c.half) / Math.max(c.v, 4) - 1.3) continue;
        return false;
      }
      if (first) continue;
      const other = this.turns[k]!;
      if (boss >= 0 && !soft && this.cars[boss]!.turn === k) return false;
      if (other.prio >= t.prio) continue;
      if (other.phase !== t.phase) continue;
      // Уступаем тому, кто вот-вот подъедет по главной.
      let n = this.head[other.from]!;
      while (n >= 0) {
        const o = this.owner(n);
        if (n < T.pool && o.turn === k && o.held < 0 && o.wait < 1.5) {
          const time = (paths[other.from]!.len - o.s - o.half) / Math.max(o.v, 1.5);
          if (time < 3.6) return false;
        }
        n = this.link[n]!;
      }
    }
    if (this.crowd) for (const [walk, s, d] of crossings[laneTotal + c.turn]!) if (this.crowd.blocks(walk, d, c.wait, (paths[c.path]!.len - c.s + c.half + s) / Math.max(c.v, 3))) return false;
    return true;
  }

  private release(c: Vehicle): void {
    c.back = false;
    if (c.held < 0) return;
    const list = this.holders[c.held]!, i = list.indexOf(c.id);
    if (i >= 0) { list[i] = list[list.length - 1]!; list.length--; }
    const to = this.turns[c.held]!.to;
    this.claimed[to] = Math.max(0, this.claimed[to]! - (c.half * 2 + T.gap));
    c.held = -1;
  }

  /** Куда повернуть с новой полосы: прямо чаще, в затор и к закрытому краю карты реже. */
  private choose(c: Vehicle, eye: Viewer | null): number {
    const next = this.lanes[c.path]!.next;
    if (!next.length) return -1;
    let total = 0;
    const weigh = (i: number): number => {
      const t = this.turns[next[i]!]!;
      let w = (t.turn === 0 ? 3 : 1) * this.flow[t.to]! ** 2;
      const p = this.net.paths[t.to]!;
      if (this.borderLane[t.to] && eye) { p.at(p.len, this.b); if (this.near(this.b.x, this.b.z, eye, 190)) w *= 0.02; }
      // Чем плотнее улица, тем реже на неё сворачивают: так очереди не растут без конца.
      let load = 0;
      for (let n = this.head[t.to]!; n >= 0; n = this.link[n]!) load += this.owner(n).v < 3 ? 1 : 0.5;
      return w * Math.max(0.02, 1 - (load * 7) / Math.max(p.len, 14)) ** 2;
    };
    for (let i = 0; i < next.length; i++) total += weigh(i);
    let r = this.rnd() * total;
    for (let i = 0; i < next.length; i++) if ((r -= weigh(i)) <= 0) return next[i]!;
    return next[next.length - 1]!;
  }

  // ── Появление и уход ──
  private near(x: number, z: number, e: Viewer, r: number): boolean { return (x - e.x) ** 2 + (z - e.z) ** 2 < r * r; }
  private sees(x: number, z: number, e: Viewer): boolean {
    const dx = x - e.x, dz = z - e.z, d = Math.hypot(dx, dz);
    const c = (dx * e.dx + dz * e.dz) / (d || 1);
    return d < T.hide && (c > 0.35 || (e.back === true && c < -0.8));
  }

  /** Габарит полосы ближе r. */
  private laneNear(i: number, x: number, z: number, r: number): boolean {
    const b = this.boxes, o = i * 4;
    return x > b[o]! - r && z > b[o + 1]! - r && x < b[o + 2]! + r && z < b[o + 3]! + r;
  }

  private populate(dt: number, eye: Viewer): void {
    if ((this.nearTimer -= dt) <= 0) {
      this.nearTimer = 1;
      this.lanesNear.length = 0;
      for (let i = 0; i < this.lanes.length; i++) {
        if (!this.laneNear(i, eye.x, eye.z, T.radius)) continue;
        const p = this.net.paths[i]!;
        for (let s = 0; s <= p.len; s += 25) { p.at(s, this.a); if (this.near(this.a.x, this.a.z, eye, T.radius)) { this.lanesNear.push(i); break; } }
      }
      let live = 0;
      for (const c of this.cars) {
        if (!c.on) continue;
        live++;
        if (!this.near(c.x, c.z, eye, T.radius + 60)) { this.remove(c); live--; }
        else if (c.mode === LOOSE && c.loose > 25 && !this.near(c.x, c.z, eye, 70) && !this.sees(c.x, c.z, eye)) { this.remove(c); live--; }
        // Наступает ночь: лишние уезжают из вида.
        else if (live > this.target + 4 && !this.sees(c.x, c.z, eye) && !this.near(c.x, c.z, eye, 90)) { this.remove(c); live--; }
      }
    }
    if ((this.spawnTimer -= dt) > 0) return;
    this.spawnTimer = 0.12;
    let live = 0;
    for (const c of this.cars) if (c.on) live++;
    if (live < this.target) this.trySpawn(eye, false);
  }

  /** Заполняет улицы сразу, включая те, что рядом. Вызывается, пока экран ещё закрыт. */
  fill(eye: Viewer, clearRadius = 14): void {
    this.nearTimer = 0;
    this.populate(0, eye);
    for (let i = 0; i < this.target * 12; i++) {
      let live = 0;
      for (const c of this.cars) if (c.on) live++;
      if (live >= this.target) break;
      this.trySpawn(eye, true, clearRadius);
      this.relist();
    }
  }

  private trySpawn(eye: Viewer, anywhere: boolean, clear = 14): void {
    if (!this.lanesNear.length) return;
    const lane = this.lanesNear[Math.floor(this.rnd() * this.lanesNear.length)]!;
    const p = this.net.paths[lane]!, info = this.lanes[lane]!;
    // Длинные и главные улицы чаще: короткая полоса не должна получать столько же машин.
    if (this.rnd() > (p.len / 130) * (info.rank === 3 ? 0.45 : 1) * this.flow[lane]!) return;
    const kind = this.pickKind(), spec = T.kinds[kind]!;
    const half = spec.length / 2;
    if (p.len < half * 2 + 8) return;
    const s = half + 2 + this.rnd() * (p.len - half * 2 - 8);
    p.at(s, this.a);
    const { x, z } = this.a;
    if (!this.near(x, z, eye, T.radius) || this.near(x, z, eye, anywhere ? clear : 90) || (!anywhere && this.sees(x, z, eye))) return;
    const f = this.after(lane, s, -1), b = this.lastBefore(lane, s, -1);
    if (f >= 0 && this.nodeS[f]! - s < 14 + half) return;
    if (b >= 0 && s - this.nodeS[b]! < 16 + half) return;
    for (const o of this.obstacles) if (o.on && (o.x - x) ** 2 + (o.z - z) ** 2 < 144) return;
    for (const o of this.guests) if (o.on && (o.x - x) ** 2 + (o.z - z) ** 2 < 144) return;
    for (const c of this.cars) if (c.on && (c.mode === LOOSE || c.path !== lane) && (c.x - x) ** 2 + (c.z - z) ** 2 < 30) return;
    const c = this.cars.find((q) => !q.on);
    if (!c) return;
    c.on = true; c.kind = kind; c.half = half; c.wide = spec.width / 2; c.base = spec.wheelbase / 2;
    c.colour = Math.floor(this.rnd() * 1e6);
    c.mode = DRIVE; c.path = lane; c.s = s; c.prev = -1; c.held = -1; c.ghost = -1; c.lat = c.latTo = c.latV = 0;
    c.eager = 0.86 + this.rnd() * 0.3; c.headway = 1 + this.rnd() * 0.6; c.pull = 1.5 + this.rnd() * 0.9;
    c.v = p.v * 0.7; c.acc = 0; c.wait = c.stuck = c.loose = 0; c.horn = -9; c.hazard = false; c.obGap = c.crossGap = FAR; c.obEnd = -FAR; c.tick = 1 + (c.id % 6); c.sinceChange = 3; c.spin = this.rnd() * 6; c.steer = 0;
    // У стоп-линии сразу не затормозить: появляемся медленнее.
    c.v = Math.min(c.v, Math.sqrt(3 * Math.max(0, p.len - s - half - 3)));
    c.turn = this.choose(c, eye);
    c.ox = c.oy = c.oz = 0;
    this.place(c, 0);
    // Место в пуле могло освободиться только что и ещё стоять в списке: перестраиваем целиком.
    this.relist();
  }

  private pickKind(): number {
    let r = this.rnd() * T.kinds.reduce((s, k) => s + k.share, 0);
    for (let i = 0; i < T.kinds.length; i++) if ((r -= T.kinds[i]!.share) <= 0) return i;
    return 0;
  }

  remove(c: Vehicle): void { this.release(c); c.on = false; c.ghost = -1; }

  /** Убирает машины вокруг точки: сюда сейчас поставят игрока. */
  clear(x: number, z: number, r: number): void {
    for (const c of this.cars) if (c.on && (c.x - x) ** 2 + (c.z - z) ** 2 < (r + c.half) ** 2) this.remove(c);
  }

  /** Машину ударили: дальше её везёт физика. */
  knock(c: Vehicle): void {
    if (c.mode === LOOSE) return;
    this.release(c);
    c.mode = LOOSE; c.loose = 0; c.hazard = true; c.ghost = -1; c.latTo = 0; c.v = 0;
  }

  /** Задетая машина стоит уже давно, а сосед по полосе тоже не едет. */
  private waits(c: Vehicle, n: number): boolean { return c.loose > T.share && this.owner(n).v < 0.3; }
  /** После удара водитель возвращается на свою полосу, а на перекрёстке на траекторию, если она рядом и он не развёрнут. */
  rejoin(c: Vehicle): boolean {
    const { paths, laneTotal } = this.net;
    let best = Infinity, bl = -1, bs = 0, side = 0;
    for (let i = 0; i < paths.length; i++) {
      if (!this.laneNear(i, c.x, c.z, 8)) continue;
      // Полоса лучше траектории, а из траекторий лучше та, по которой ехал.
      const p = paths[i]!, worse = i < laneTotal ? 0 : i === c.path ? 0.5 : 1.5;
      for (let s = 0; s < p.len; s += 1.5) {
        p.at(s, this.a);
        const dx = c.x - this.a.x, dz = c.z - this.a.z;
        const d = Math.hypot(dx, dz) + (1 - (this.a.tx * Math.sin(c.yaw) + this.a.tz * Math.cos(c.yaw))) * 4 + worse;
        if (d < best) { best = d; bl = i; bs = s; side = -dx * this.a.tz + dz * this.a.tx; }
      }
    }
    if (bl < 0 || best > 6.5) return false;
    // Точное место на пути, а не ближайшая проба.
    paths[bl]!.at(bs, this.a);
    bs = clamp(bs + (c.x - this.a.x) * this.a.tx + (c.z - this.a.z) * this.a.tz, 0, paths[bl]!.len - 0.1);
    paths[bl]!.at(bs, this.a);
    side = -(c.x - this.a.x) * this.a.tz + (c.z - this.a.z) * this.a.tx;
    if (this.a.tx * Math.sin(c.yaw) + this.a.tz * Math.cos(c.yaw) < 0.35) return false;
    const f = this.after(bl, bs - c.half, c.id), b = this.lastBefore(bl, bs, c.id);
    // Сосед стоит и сам ждёт нас: место уже поделено, иначе оба ждут друг друга вечно и запирают улицу.
    if (f >= 0 && this.nodeS[f]! - bs < c.half + this.owner(f).half + 0.5 && !this.waits(c, f)) return false;
    if (b >= 0 && bs - this.nodeS[b]! < c.half + this.owner(b).half + 1 + this.owner(b).v && !this.waits(c, b)) return false;
    c.mode = DRIVE; c.path = bl; c.s = bs; c.prev = -1; c.lat = side; c.latTo = 0; c.v = 0; c.hazard = false; c.stuck = c.wait = 0; c.sinceChange = 0; c.tick = 0; c.obGap = c.crossGap = FAR;
    c.held = -1;
    if (bl < laneTotal) { c.turn = this.choose(c, null); this.ease(c); return true; }
    // Перекрёсток уже занят нами: остальные ждут, пока не уедем.
    const k = bl - laneTotal, t = this.turns[k]!;
    c.turn = -1; c.prev = t.from; c.held = k; c.heldAt = this.time; c.back = true;
    this.holders[k]!.push(c.id);
    this.claimed[t.to]! += c.half * 2 + T.gap;
    this.ease(c);
    return true;
  }
  /** Запоминает разницу между настоящим местом и местом по пути. */
  private ease(c: Vehicle): void {
    const { x, y, z } = c;
    c.ox = c.oy = c.oz = 0;
    this.place(c, 1e-6);
    c.x += c.ox = x - c.x; c.y += c.oy = y - c.y; c.z += c.oz = z - c.z;
  }

  /** Положение кузова: обе оси стоят на пути, поэтому машина входит в поворот носом. */
  private place(c: Vehicle, dt: number): void {
    const { a, b } = this;
    this.ahead(c, c.base, a);
    this.ahead(c, -c.base, b);
    // Лево по ходу: (tz, −tx). lat > 0 вправо.
    const fx = a.x - a.tz * c.lat, fz = a.z + a.tx * c.lat, bx = b.x - b.tz * c.lat, bz = b.z + b.tx * c.lat;
    const before = c.yaw;
    let yaw = Math.atan2(fx - bx, fz - bz);
    if (c.v > 0.5) yaw -= Math.atan2(c.latV, Math.max(c.v, 3));
    if (dt > 0) {
      let d = yaw - before;
      d = Math.atan2(Math.sin(d), Math.cos(d));
      // Остаток от рывка (после удара или перестроения) уходит вместе с пройденным путём.
      const most = (0.12 + c.v * 0.55) * dt;
      yaw = before + clamp(d, -most, most);
      c.steer += (clamp((d / dt) * (c.base * 2) / Math.max(c.v, 1.5), -0.6, 0.6) - c.steer) * Math.min(1, dt * 8);
    }
    c.yaw = yaw;
    c.x = (fx + bx) / 2; c.z = (fz + bz) / 2;
    // Первый раз этаж подсказывает курс: полотно идёт вдоль него, чужая улица поперёк. Дальше — своя прошлая высота.
    const hint = dt > 0 ? c.y : this.levels?.along(c.x, c.z, Math.sin(yaw), Math.cos(yaw), this.height(c.x, c.z));
    const hf = this.height(fx, fz, hint), hb = this.height(bx, bz, hint);
    c.y = (hf + hb) / 2;
    if (c.ox !== 0 || c.oz !== 0 || c.oy !== 0) {
      const d = Math.hypot(c.ox, c.oy, c.oz), k = Math.max(0, 1 - ((0.05 + c.v * 0.25) * dt) / Math.max(d, 1e-6));
      c.x += c.ox *= k; c.y += c.oy *= k; c.z += c.oz *= k;
    }
    c.pitch = Math.atan2(hb - hf, c.base * 2);
    const nx = Math.cos(yaw) * c.wide, nz = -Math.sin(yaw) * c.wide;
    c.roll = Math.atan2(this.height(c.x + nx, c.z + nz, c.y) - this.height(c.x - nx, c.z - nz, c.y), c.wide * 2);
    c.spin += (c.v * dt) / 0.32;
    // Кватернион: рысканье, затем тангаж и крен.
    const cy = Math.cos(yaw / 2), sy = Math.sin(yaw / 2), cp = Math.cos(c.pitch / 2), sp = Math.sin(c.pitch / 2), cr = Math.cos(c.roll / 2), sr = Math.sin(c.roll / 2);
    c.q.x = cy * sp * cr + sy * cp * sr; c.q.y = sy * cp * cr - cy * sp * sr; c.q.z = cy * cp * sr - sy * sp * cr; c.q.w = cy * cp * cr + sy * sp * sr;
  }
}
