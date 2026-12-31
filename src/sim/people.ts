import { CONFIG } from '../config';
import { stepOf } from '../world/gait';
import { clamp, makeRandom, wrapAngle } from '../world/math';
import type { Net } from '../world/net';
import type { Crowd, Obstacle, Traffic, Viewer } from './traffic';

export const WALK = 0, WAIT = 1, STAND = 2, DODGE = 3, FALLEN = 4, RISE = 5;
const { people: C } = CONFIG;

const d0 = (x: number, z: number) => x * x + z * z;

export class Person {
  on = false;
  readonly id: number;
  state = WALK;
  walk = 0;
  dir: 1 | -1 = 1;
  s = 0;
  /** Своя сторона дорожки, −1..1, и обычная скорость. */
  off = 0;
  pace = 1.35;
  v = 0;
  x = 0; y = 0; z = 0; yaw = 0;
  vx = 0; vy = 0; vz = 0;
  /** Фаза шага, рад. */
  gait = 0;
  t = 0;
  /** Наклон при падении, 0 стоит, 1 лежит. */
  fall = 0;
  fallYaw = 0;
  air = 0;
  look = 0;
  /** Кто это: по номеру выбирают внешность. У прохожих он постоянный. */
  seed: number;
  /** Пассажир: ходит, куда скажет такси, а не по тротуарам. */
  held = false;
  /** 0..1: поднятая рука у обочины. */
  hail = 0;
  /** Сидит в машине игрока. */
  seat = false;
  /** Следующая дорожка, выбранная заранее: по ней решается, ждать ли у перехода. */
  next = -1;
  constructor(id: number) { this.id = this.seed = id; }
}

/** Прохожие ходят по сети тротуаров, ждут зелёный и отпрыгивают от машин. */
export class People implements Crowd {
  readonly list: Person[] = [];
  target: number = C.day;
  /** Кого игрок сбил или напугал: для звука и сообщений. */
  scared = 0;
  hits = 0;
  private readonly net: Net;
  private readonly traffic: Traffic;
  private readonly height: (x: number, z: number) => number;
  private readonly kerb: number;
  private readonly rnd: () => number;
  private readonly head: Int32Array;
  private readonly link: Int32Array;
  /** Сколько секунд кто-то ждёт у перехода без светофора. */
  private readonly wants: Float32Array;
  /** Нерегулируемый переход живёт по очереди: до open люди идут следом за первым, до closed дорога за машинами. */
  private readonly open: Float32Array;
  private readonly closed: Float32Array;
  private readonly near: number[] = [];
  private nearTotal = 0;
  private nearTimer = 0;
  private spawnTimer = 0;
  private readonly p = { x: 0, z: 0, tx: 0, tz: 0 };

  constructor(net: Net, traffic: Traffic, height: (x: number, z: number) => number, kerb: number, seed = 5) {
    this.net = net; this.traffic = traffic; this.height = height; this.kerb = kerb;
    this.rnd = makeRandom(seed);
    for (let i = 0; i < C.pool + C.clients; i++) this.list.push(new Person(i));
    this.head = new Int32Array(net.walkPaths.length).fill(-1);
    this.link = new Int32Array(C.pool + C.clients).fill(-1);
    this.wants = new Float32Array(net.walkPaths.length);
    this.open = new Float32Array(net.walkPaths.length);
    this.closed = new Float32Array(net.walkPaths.length);
    traffic.crowd = this;
  }

  blocks(walk: number, d: number, waited: number, eta: number): boolean {
    for (let i = this.head[walk]!; i >= 0; i = this.link[i]!) {
      const p = this.list[i]!;
      if (p.state === WAIT) continue;
      const along = (d - p.s) * p.dir;
      if (along > -1.7 && along < 3.2 + Math.min(eta, 3) * 1.7) return true;
    }
    return this.wants[walk]! > C.hold && waited < 5 && this.traffic.time > this.closed[walk]! && this.net.data.walks[walk]!.j < 0;
  }

  update(dt: number, eye: Viewer, car: Obstacle, patrol: Obstacle | null = null): void {
    this.head.fill(-1);
    for (let i = 0; i < this.wants.length; i++) if (this.wants[i]! > 0) this.wants[i] = Math.max(0, this.wants[i]! - dt * 4);
    for (const p of this.list) if (p.on && !p.held && p.state <= STAND) { this.link[p.id] = this.head[p.walk]!; this.head[p.walk] = p.id; }
    this.populate(dt, eye);
    const carSpeed = car.on ? Math.hypot(car.vx, car.vz) : 0;
    for (const p of this.list) {
      if (!p.on || p.seat) continue;
      if (car.on) this.meetCar(p, car, carSpeed);
      if (patrol?.on) { const { hits, scared } = this; this.meetCar(p, patrol, Math.hypot(patrol.vx, patrol.vz)); this.hits = hits; this.scared = scared; }
      // Пассажира ведёт такси, но от машины он отпрыгивает сам.
      if (p.held) { if (p.state >= DODGE) this.tumble(p, dt); continue; }
      if (p.state === WALK || p.state === WAIT || p.state === STAND) this.stroll(p, dt, car, carSpeed);
      else this.tumble(p, dt);
      const w = this.net.data.walks[p.walk]!;
      let ground = this.kerb;
      if (p.state <= STAND) { for (let i = 0; i < w.low.length; i += 2) if (p.s > w.low[i]! - 0.15 && p.s < w.low[i + 1]! + 0.15) ground = 0; } else if (w.cross) ground = 0;
      const y = this.height(p.x, p.z) + ground;
      if (p.air <= 0) p.y += clamp(y - p.y, -dt * 1.6, dt * 1.6) + (Math.abs(y - p.y) > 1 ? y - p.y : 0);
    }
    this.separate(dt);
    this.report();
  }

  // ── Обычная прогулка ──
  private stroll(p: Person, dt: number, car: Obstacle, carSpeed: number): void {
    const { net } = this;
    const path = net.walkPaths[p.walk]!, info = net.data.walks[p.walk]!;
    if (p.state === STAND) { p.t -= dt; p.v = 0; if (p.t <= 0) p.state = WALK; return; }
    const rest = p.dir > 0 ? path.len - p.s : p.s;
    if (p.next < 0) p.next = this.choose(p);
    const nextInfo = net.data.walks[p.next]!;
    if (p.state === WAIT || (nextInfo.cross === 1 && rest < 0.5)) {
      const len = net.walkPaths[p.next]!.len;
      if (this.mayCross(p, p.next, len, car, carSpeed)) p.state = WALK;
      else {
        if (p.state !== WAIT) { p.state = WAIT; p.t = 0; }
        p.t += dt; p.v = 0;
        if (nextInfo.j < 0) this.wants[p.next] = Math.max(this.wants[p.next]!, p.t);
        // Передумал ждать и пошёл в другую сторону.
        if (p.t > 55) { p.next = -1; p.dir = p.dir > 0 ? -1 : 1; p.state = WALK; }
        return;
      }
    }
    // Через дорогу идут быстрее, под конец зелёного бегут.
    let pace = p.pace;
    if (info.cross) { pace = Math.max(1.5, p.pace); if (info.j >= 0 && net.light(info.j, info.phase, this.traffic.time) !== 'green') pace = 2.6; }
    p.v += (pace - p.v) * Math.min(1, dt * 4);
    p.s += p.dir * p.v * dt;
    if (p.dir > 0 ? p.s >= path.len : p.s <= 0) { this.advance(p); return; }
    path.at(p.s + p.dir * 0.9, this.p);
    const w = info.cross ? Math.max(info.w, 0.9) : info.w;
    const ox = -this.p.tz * p.off * w, oz = this.p.tx * p.off * w;
    const dx = this.p.x + ox - p.x, dz = this.p.z + oz - p.z, d = Math.hypot(dx, dz);
    if (d > 0.05) {
      const step = Math.min(d, p.v * dt * (d > 1.6 ? 1.35 : d < 0.7 ? 0.7 : 1));
      p.x += (dx / d) * step; p.z += (dz / d) * step;
      p.yaw += wrapAngle(Math.atan2(dx, dz) - p.yaw) * Math.min(1, dt * 7);
    }
    p.gait += (p.v * dt * Math.PI) / stepOf(p.v);
    if (!info.cross && !nextInfo.cross && this.rnd() < dt * 0.004) { p.state = STAND; p.t = 5 + this.rnd() * 18; }
  }

  private advance(p: Person): void {
    const old = this.net.data.walks[p.walk]!, node = p.dir > 0 ? old.b : old.a;
    const w = this.net.data.walks[p.next]!;
    p.dir = w.a === node ? 1 : -1;
    p.walk = p.next;
    p.s = p.dir > 0 ? 0 : this.net.walkPaths[p.walk]!.len;
    p.next = -1;
  }

  private choose(p: Person): number {
    const { net } = this;
    const w = net.data.walks[p.walk]!, node = p.dir > 0 ? w.b : w.a;
    const list = net.walksAt[node]!;
    if (list.length === 1) return p.walk;
    const path = net.walkPaths[p.walk]!;
    path.at(p.dir > 0 ? path.len : 0, this.p);
    const tx = this.p.tx * p.dir, tz = this.p.tz * p.dir;
    let best = -1, top = -1;
    for (const i of list) {
      if (i === p.walk) continue;
      const q = net.walkPaths[i]!, out = net.data.walks[i]!.a === node;
      q.at(out ? 0 : q.len, this.p);
      const along = (this.p.tx * tx + this.p.tz * tz) * (out ? 1 : -1);
      const score = this.rnd() * (1.3 + along) * (net.data.walks[i]!.cross ? 0.7 : 1);
      if (score > top) { top = score; best = i; }
    }
    return best < 0 ? p.walk : best;
  }

  private mayCross(p: Person, walk: number, len: number, car: Obstacle, carSpeed: number): boolean {
    const w = this.net.data.walks[walk]!;
    const node = p.dir > 0 ? this.net.data.walks[p.walk]!.b : this.net.data.walks[p.walk]!.a;
    const forward = w.a === node;
    if (w.j >= 0) {
      if (this.net.light(w.j, w.phase, this.traffic.time) !== 'green' || this.net.left.t < len / 1.6 + 1) return false;
    }
    const { time } = this.traffic, mine = w.j >= 0 || time < this.open[walk]! || (time > this.closed[walk]! && p.t > C.hold);
    for (const [path, s, d] of w.hit) if (!this.traffic.safeToCross(path, s, (forward ? d : len - d) / 1.5 + 1.6, mine)) return false;
    // Игрок правил не соблюдает: перед его машиной не выходим.
    if (carSpeed > 1.5) {
      this.net.walkPaths[walk]!.at(len / 2, this.p);
      const dx = this.p.x - car.x, dz = this.p.z - car.z, d = Math.hypot(dx, dz);
      if (d < carSpeed * 3.5 + 6 && (dx * car.vx + dz * car.vz) / (d * carSpeed) > 0.6) return false;
    }
    if (w.j < 0 && mine && time > this.open[walk]!) { this.open[walk] = time + 3.5; this.closed[walk] = time + 3.5 + len / 1.5 + C.flow; }
    return true;
  }

  // ── Встреча с машиной игрока ──
  private meetCar(p: Person, car: Obstacle, speed: number): void {
    const dx = p.x - car.x, dz = p.z - car.z;
    if (dx * dx + dz * dz > (speed * 1.3 + 9) ** 2 || Math.abs(car.y - p.y) > 3) return;
    const s = Math.sin(car.yaw), c = Math.cos(car.yaw);
    const along = dx * s + dz * c, side = dx * c - dz * s;
    const inside = Math.abs(along) < car.hz + 0.28 && Math.abs(side) < car.hx + 0.28;
    if (inside && p.state !== FALLEN) {
      // Движение машины именно в сторону человека.
      const toward = Math.abs(along) / car.hz > Math.abs(side) / car.hx ? (car.vx * s + car.vz * c) * Math.sign(along) : (car.vx * c - car.vz * s) * Math.sign(side);
      if (toward > C.knock) {
        p.state = FALLEN; p.t = 3 + this.rnd() * 2; p.air = 0.001;
        p.vx = car.vx * 0.75 + c * side; p.vz = car.vz * 0.75 - s * side; p.vy = Math.min(4, 1 + toward * 0.18);
        p.fallYaw = Math.atan2(car.vx, car.vz);
        this.hits++;
      } else {
        const px = car.hx + 0.3 - Math.abs(side), pz = car.hz + 0.3 - Math.abs(along);
        if (px < pz) { const k = Math.sign(side) * px; p.x += c * k; p.z -= s * k; } else { const k = Math.sign(along) * pz; p.x += s * k; p.z += c * k; }
      }
      return;
    }
    if (speed < 3.5 || p.state >= DODGE) return;
    const vAlong = (car.vx * dx + car.vz * dz) / speed;
    const vSide = (dx * car.vz - dz * car.vx) / speed;
    if (vAlong > 0 && vAlong < speed * 1.15 + car.hz + 1 && Math.abs(vSide) < car.hx + 0.75) {
      p.state = DODGE; p.t = 0.75;
      const k = (vSide >= 0 ? 1 : -1) * C.run;
      p.vx = (car.vz / speed) * k; p.vz = (-car.vx / speed) * k;
      p.yaw = Math.atan2(p.vx, p.vz);
      this.scared++;
    }
  }

  /** Гудок: кто стоит или идёт перед машиной, отскакивает с дороги. */
  hear(x: number, z: number, dx: number, dz: number): void {
    const H = CONFIG.honk;
    for (const p of this.list) {
      if (!p.on || p.held || p.seat || p.state >= DODGE) continue;
      const ax = p.x - x, az = p.z - z, along = ax * dx + az * dz, side = ax * dz - az * dx;
      if (along < 0 || along > H.reach || Math.abs(side) > H.wide) continue;
      const k = (side >= 0 ? 1 : -1) * C.run;
      p.state = DODGE; p.t = 0.75; p.vx = dz * k; p.vz = -dx * k; p.yaw = Math.atan2(p.vx, p.vz); this.scared++;
    }
  }

  private tumble(p: Person, dt: number): void {
    p.t -= dt;
    if (p.state === DODGE) {
      p.x += p.vx * dt; p.z += p.vz * dt;
      p.gait += dt * 15; p.v = C.run;
      if (p.t <= 0) this.resume(p);
      return;
    }
    if (p.state === FALLEN) {
      p.v = 0;
      p.fall = Math.min(1, p.fall + dt * 3.6);
      p.x += p.vx * dt; p.z += p.vz * dt;
      if (p.air > 0) {
        p.vy -= CONFIG.sim.gravity * dt;
        p.y += p.vy * dt;
        const ground = this.height(p.x, p.z);
        if (p.y < ground) { p.y = ground; p.air = 0; }
      } else {
        const v = Math.hypot(p.vx, p.vz), k = Math.max(0, v - 7.5 * dt) / (v || 1);
        p.vx *= k; p.vz *= k;
      }
      if (p.t <= 0) { p.state = RISE; p.t = 1.3; }
      return;
    }
    p.fall = Math.max(0, p.t / 1.3);
    if (p.t <= 0) { p.fall = 0; this.resume(p); }
  }

  /** Возвращается к ближайшему месту своей дорожки. */
  private resume(p: Person): void {
    const path = this.net.walkPaths[p.walk]!;
    let best = Infinity;
    for (let s = 0; s <= path.len; s += 0.8) { path.at(s, this.p); const d = (this.p.x - p.x) ** 2 + (this.p.z - p.z) ** 2; if (d < best) { best = d; p.s = s; } }
    p.state = WALK; p.next = -1; p.v = 1;
  }

  /** Видит ли кто-нибудь это место. */
  witness(x: number, z: number, r: number): boolean { for (const p of this.list) if (p.on && !p.seat && p.state !== FALLEN && (p.x - x) ** 2 + (p.z - z) ** 2 < r * r) return true; return false; }
  /** Водитель, которого высадили: появляется у двери и бежит к ближайшему тротуару. cx, cz: его машина. */
  flee(x: number, z: number, cx: number, cz: number): Person | null {
    let who: Person | null = null, far = 0;
    for (let i = 0; i < C.pool; i++) { const p = this.list[i]!; if (!p.on) { who = p; break; } const d = (p.x - x) ** 2 + (p.z - z) ** 2; if (!p.held && d > far) { far = d; who = p; } }
    if (!who) return null;
    const { walkPaths } = this.net, ax = x - cx, az = z - cz;
    let best = 60 * 60, walk = -1, tx = x + ax * 8, tz = z + az * 8;
    walkPaths.forEach((path, i) => {
      if (this.net.data.walks[i]!.cross) return;
      path.at(path.len / 2, this.p);
      if (Math.hypot(this.p.x - x, this.p.z - z) > path.len / 2 + 60) return;
      for (let s = 0; s <= path.len; s += 2) {
        path.at(s, this.p);
        const dx = this.p.x - x, dz = this.p.z - z, d = dx * dx + dz * dz + (dx * ax + dz * az < 0 ? 250 : 0) + (d0(dx, dz) < 36 ? 150 : 0);
        if (d < best) { best = d; walk = i; tx = this.p.x; tz = this.p.z; }
      }
    });
    if (walk < 0) return null;
    const p = who, d = Math.hypot(tx - x, tz - z) || 1;
    p.on = true; p.seat = p.held = false; p.hail = p.fall = p.air = p.gait = 0; p.walk = walk; p.next = -1; p.dir = 1;
    p.x = x; p.z = z; p.y = this.height(x, z);
    p.state = DODGE; p.t = Math.min(12, d / C.run); p.vx = ((tx - x) / d) * C.run; p.vz = ((tz - z) / d) * C.run; p.yaw = Math.atan2(p.vx, p.vz);
    return p;
  }

  /** Люди не проходят друг сквозь друга. */
  private separate(dt: number): void {
    const { list } = this;
    for (let i = 0; i < list.length; i++) {
      const a = list[i]!;
      if (!a.on || a.seat || a.state > STAND) continue;
      for (let k = i + 1; k < list.length; k++) {
        const b = list[k]!;
        if (!b.on || b.seat || b.state > STAND) continue;
        const dx = b.x - a.x, dz = b.z - a.z, d2 = dx * dx + dz * dz;
        if (d2 > 0.42 || d2 < 1e-6) continue;
        const d = Math.sqrt(d2), m = ((0.65 - d) / d) * Math.min(1, dt * 5) * 0.5;
        a.x -= dx * m; a.z -= dz * m; b.x += dx * m; b.z += dz * m;
      }
    }
  }
  /** Игрок пешком раздвигает прохожих. */
  makeRoom(x: number, z: number, r: number): void {
    for (const p of this.list) {
      if (!p.on || p.seat || p.state > STAND) continue;
      const dx = p.x - x, dz = p.z - z, d = Math.hypot(dx, dz);
      if (d < r && d > 1e-3) { const m = (r - d) / d; p.x += dx * m; p.z += dz * m; }
    }
  }

  /** Лежащие и убегающие на дороге: трафик их объезжает и ждёт. */
  private report(): void {
    let n = 3;
    // Последнее место занимает севший вертолёт.
    const { obstacles } = this.traffic, last = obstacles.length - 1;
    for (const p of this.list) {
      if (!p.on || p.seat || p.state < DODGE || n >= last) continue;
      const o = obstacles[n++]!;
      o.on = true; o.x = p.x; o.z = p.z; o.hx = 0.35; o.hz = p.state === DODGE ? 0.35 : 0.8; o.yaw = p.fallYaw; o.vx = o.vz = 0;
    }
    for (; n < last; n++) obstacles[n]!.on = false;
  }

  // ── Появление и уход ──
  private populate(dt: number, eye: Viewer): void {
    if ((this.nearTimer -= dt) <= 0) {
      this.nearTimer = 1;
      this.near.length = 0;
      this.nearTotal = 0;
      for (let i = 0; i < this.net.walkPaths.length; i++) {
        const w = this.net.walkPaths[i]!;
        if (this.net.data.walks[i]!.cross) continue;
        w.at(w.len / 2, this.p);
        if ((this.p.x - eye.x) ** 2 + (this.p.z - eye.z) ** 2 < (C.radius + w.len / 2) ** 2) { this.near.push(i); this.nearTotal += this.weight(i); }
      }
      let live = 0;
      for (const p of this.list) {
        if (!p.on || p.held) continue;
        live++;
        const d = (p.x - eye.x) ** 2 + (p.z - eye.z) ** 2;
        if (d > (C.radius + 25) ** 2 || (live > this.target + 3 && d > 50 ** 2 && !this.sees(p.x, p.z, eye))) { p.on = false; live--; }
      }
    }
    if ((this.spawnTimer -= dt) > 0) return;
    this.spawnTimer = 0.08;
    let live = 0;
    for (const p of this.list) if (p.on && !p.held) live++;
    if (live < this.target) this.trySpawn(eye, false);
  }
  /** На широких пешеходных улицах, таких как Арбат, людей больше. */
  private weight(i: number): number { return this.net.walkPaths[i]!.len * (0.4 + this.net.data.walks[i]!.w); }
  private sees(x: number, z: number, e: Viewer): boolean {
    const dx = x - e.x, dz = z - e.z, d = Math.hypot(dx, dz);
    const c = (dx * e.dx + dz * e.dz) / (d || 1);
    return d < C.hide && (c > 0.35 || (e.back === true && c < -0.8));
  }

  fill(eye: Viewer): void {
    this.nearTimer = 0;
    this.populate(0, eye);
    for (let i = 0; i < this.target * 6; i++) {
      let live = 0;
      for (const p of this.list) if (p.on) live++;
      if (live >= this.target) break;
      this.trySpawn(eye, true);
    }
  }

  private trySpawn(eye: Viewer, anywhere: boolean): void {
    let r = this.rnd() * this.nearTotal, walk = -1;
    for (const i of this.near) if ((r -= this.weight(i)) <= 0) { walk = i; break; }
    if (walk < 0) return;
    const path = this.net.walkPaths[walk]!, s = this.rnd() * path.len;
    path.at(s, this.p);
    const dx = this.p.x - eye.x, dz = this.p.z - eye.z, d = Math.hypot(dx, dz);
    if (d > C.radius || d < (anywhere ? 4 : 40) || (!anywhere && this.sees(this.p.x, this.p.z, eye))) return;
    const p = this.list.find((q) => !q.on && q.id < C.pool);
    if (!p) return;
    p.on = true; p.state = WALK; p.walk = walk; p.s = s; p.dir = this.rnd() < 0.5 ? 1 : -1; p.next = -1;
    p.off = this.rnd() * 1.8 - 0.9; p.pace = 1.1 + this.rnd() * 0.5; p.v = p.pace; p.fall = p.air = 0; p.gait = this.rnd() * 6; p.look = this.rnd() * 0.7 - 0.35;
    const w = this.net.data.walks[walk]!.w;
    p.x = this.p.x - this.p.tz * p.off * w; p.z = this.p.z + this.p.tx * p.off * w; p.y = this.height(p.x, p.z) + this.kerb;
    p.yaw = Math.atan2(this.p.tx * p.dir, this.p.tz * p.dir);
  }

  /** Пассажир на обочине. null, если все места для пассажиров заняты. */
  hire(seed: number, x: number, y: number, z: number, yaw: number): Person | null {
    const p = this.list.find((q) => !q.on && q.id >= C.pool);
    if (!p) return null;
    p.on = p.held = true; p.seat = false; p.seed = seed; p.state = STAND; p.t = 0; p.next = -1; p.v = p.hail = p.fall = p.air = p.gait = p.look = 0;
    p.x = x; p.y = y; p.z = z; p.yaw = yaw;
    return p;
  }
  /** Поездка кончилась: дальше человек идёт по тротуару, как все. */
  release(p: Person, walk: number): void {
    p.held = p.seat = false; p.hail = 0;
    if (walk < 0) { p.on = false; return; }
    p.walk = walk; p.pace = 1.1 + this.rnd() * 0.5; p.off = this.rnd() * 1.4 - 0.7; p.dir = this.rnd() < 0.5 ? 1 : -1;
    if (p.state <= STAND) this.resume(p);
  }

  clear(x: number, z: number, r: number): void { for (const p of this.list) if (p.on && !p.held && (p.x - x) ** 2 + (p.z - z) ** 2 < r * r) p.on = false; }
}
