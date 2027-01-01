import { CONFIG } from '../config';
import type { Simulation } from '../sim/simulation';
import type { City } from '../world/city';
import { TILE } from '../world/format';
import { STREET_CELL } from '../world/city';
import { emptyBox, type Region } from '../world/region';
import { LINE, REGION_CELL } from '../world/regionFormat';
import { SHORE } from '../world/rivers';

const M = CONFIG.minimap, INK = '#f7f7f4', SUN = '#ffc65c', HOT = '#ff6248';
interface Sheet { key: number; canvas: HTMLCanvasElement; used: number }

/** Куда на плане смещение (dx, dz) по карте, если вверху курс heading. Курс 0 смотрит на юг (+Z), лево при этом +X. */
export function onPlan(dx: number, dz: number, heading: number, out: { right: number; up: number }): void {
  const s = Math.sin(heading), q = Math.cos(heading);
  out.right = dz * s - dx * q; out.up = dx * s + dz * q;
}

/** Круглый план вокруг игрока. Верх там, куда смотрит камера, гряда на ободе показывает горы: там «выше». */
export class Minimap {
  private readonly canvas: HTMLCanvasElement;
  private readonly g: CanvasRenderingContext2D;
  private readonly sheets: Sheet[] = [];
  private readonly city: City;
  private readonly sim: Simulation;
  private readonly seen = new Set<number>();
  private zoom: number = M.near;
  private frame = 0;
  private drawnX = 1e9;
  private drawnZ = 1e9;
  private drawnA = 9;
  private drawnV = -1;
  private readonly rim: HTMLCanvasElement;
  private dpr = 0;

  constructor(canvas: HTMLCanvasElement, sim: Simulation, city: City) {
    this.canvas = canvas; this.sim = sim; this.city = city;
    this.g = canvas.getContext('2d')!;
    this.rim = document.createElement('canvas');
    this.resize();
  }

  private resize(): void {
    const dpr = Math.min(2, Math.max(1, devicePixelRatio));
    if (dpr === this.dpr) return;
    this.dpr = dpr;
    this.canvas.width = this.canvas.height = this.rim.width = this.rim.height = Math.round(M.size * dpr);
    this.ridge();
  }

  /** Гряда: силуэт гор за южным краем плана. Рисуется один раз. */
  private ridge(): void {
    const g = this.rim.getContext('2d')!, { dpr } = this, px = this.rim.width, c = px / 2, r = c - M.rim * dpr;
    g.clearRect(0, 0, px, px);
    g.translate(c, c);
    // Высота вершин вдоль дуги: слева направо, как их видно из города.
    const peaks = [0, 0.34, 0.2, 0.55, 0.36, 0.74, 0.5, 1, 0.62, 0.9, 0.42, 0.66, 0.26, 0.42, 0.12, 0], span = 1.75, from = -Math.PI / 2 - span / 2, tall = (M.rim - 1) * dpr;
    const line = (base: number, k: number) => { g.beginPath(); peaks.forEach((p, i) => { const a = from + (span * i) / (peaks.length - 1), q = base + p * k; g[i ? 'lineTo' : 'moveTo'](Math.cos(a) * q, Math.sin(a) * q); }); g.arc(0, 0, r, from + span, from, true); g.closePath(); };
    g.lineJoin = 'round';
    line(r, tall); g.lineWidth = 2.5 * dpr; g.strokeStyle = '#121415'; g.stroke(); g.fillStyle = INK; g.fill();
    // Снег лежит только на вершинах: ниже склоны темнее.
    line(r, tall * 0.52); g.fillStyle = '#8b9091'; g.fill();
    g.lineWidth = 3.5 * dpr; g.strokeStyle = '#121415';
    g.beginPath(); g.arc(0, 0, r, 0, Math.PI * 2); g.stroke();
    g.setTransform(1, 0, 0, 1, 0, 0);
  }

  /** Лист карты 250 на 250 м: дома и улицы. Рисуется один раз, пока виден. */
  private sheet(tx: number, tz: number, may: boolean): HTMLCanvasElement | null {
    const key = (tx + 512) * 1024 + tz + 512;
    let s = this.sheets.find((q) => q.key === key);
    if (s) { s.used = this.frame; return s.canvas; }
    if (!may) return null;
    if (this.sheets.length < M.sheets) { const canvas = document.createElement('canvas'); canvas.width = canvas.height = TILE * M.scale; s = { key, canvas, used: 0 }; this.sheets.push(s); } else {
      s = this.sheets.reduce((a, b) => (b.used < a.used ? b : a));
      s.key = key;
    }
    s.used = this.frame;
    this.paint(s.canvas, tx * TILE, tz * TILE);
    return s.canvas;
  }
  private paint(canvas: HTMLCanvasElement, x0: number, z0: number): void {
    const g = canvas.getContext('2d')!, { files, streets, edges } = this.city, { houses } = files, k = M.scale;
    g.setTransform(1, 0, 0, 1, 0, 0);
    g.fillStyle = '#202324'; g.fillRect(0, 0, canvas.width, canvas.height);
    g.setTransform(k, 0, 0, k, -x0 * k, -z0 * k);
    // Вода под домами и улицами: реки своей ширины и озёра.
    const { rivers, lakes } = files.index, X1 = x0 + TILE, Z1 = z0 + TILE;
    g.fillStyle = g.strokeStyle = '#4b5b66'; g.lineCap = g.lineJoin = 'round';
    for (const r of rivers ?? []) for (let i = 4; i < r.p.length; i += 4) {
      const ax = r.p[i - 4]!, az = r.p[i - 3]!, bx = r.p[i]!, bz = r.p[i + 1]!;
      if (Math.max(ax, bx) < x0 - 20 || Math.min(ax, bx) > X1 + 20 || Math.max(az, bz) < z0 - 20 || Math.min(az, bz) > Z1 + 20) continue;
      g.lineWidth = Math.max(4, r.p[i + 2]! * 2); g.beginPath(); g.moveTo(ax, az); g.lineTo(bx, bz); g.stroke();
    }
    for (const l of lakes ?? []) {
      if (l.x1 < x0 || l.x0 > X1 || l.z1 < z0 || l.z0 > Z1) continue;
      g.beginPath(); for (const q of l.shore) { for (let i = 0; i < q.length; i += 2) g[i ? 'lineTo' : 'moveTo'](q[i]! * SHORE, q[i + 1]! * SHORE); g.closePath(); } g.fill();
    }
    // Дома соседних листов заходят через край.
    g.fillStyle = '#34383a';
    g.beginPath();
    for (let dx = -1; dx <= 1; dx++) for (let dz = -1; dz <= 1; dz++) {
      const t = houses.tile(x0 / TILE + dx, z0 / TILE + dz);
      if (t < 0) continue;
      for (let i = houses.from[t]!; i < houses.from[t + 1]!; i++) {
        const h = houses.read(i, t), r = h.ring0, a = houses.ringFrom[r]!, n = houses.ringSize[r]!;
        for (let j = 0; j < n; j++) g[j ? 'lineTo' : 'moveTo'](houses.x(h, a + j), houses.z(h, a + j));
        g.closePath();
      }
    }
    g.fill();
    this.seen.clear();
    const pad = 20, c = STREET_CELL;
    for (let cx = Math.floor((x0 - pad) / c); cx <= Math.floor((x0 + TILE + pad) / c); cx++) for (let cz = Math.floor((z0 - pad) / c); cz <= Math.floor((z0 + TILE + pad) / c); cz++) for (const e of streets.get((cx + 512) * 1024 + cz + 512) ?? []) this.seen.add(e);
    g.lineJoin = g.lineCap = 'round';
    for (const rank of [4, 3, 2, 1, 0]) {
      g.strokeStyle = ['#a9adae', '#9ca1a2', '#8b9091', '#747a7c', '#54595b'][rank]!;
      for (const id of this.seen) {
        const e = edges[id]!;
        if (e.rank !== rank) continue;
        g.lineWidth = Math.max(rank === 4 ? 3 : 7, e.width);
        g.beginPath();
        for (let i = 0; i < e.line.length; i += 2) g[i ? 'lineTo' : 'moveTo'](e.line[i]!, e.line[i + 1]!);
        g.stroke();
      }
    }
  }

  /** Лист всего города, километр на километр: дома покрупнее, улицы, реки, полоса аэропорта. */
  private readonly wide: Sheet[] = [];
  private readonly box = emptyBox();
  /** В каком кадре нарисован последний лист: не больше одного за кадр. */
  private painted = -1;
  private farSheet(region: Region, cell: number, may: boolean): HTMLCanvasElement | null {
    let s = this.wide.find((q) => q.key === cell);
    if (s) { s.used = this.frame; return s.canvas; }
    if (!may) return null;
    if (this.wide.length < M.air.sheets) { const canvas = document.createElement('canvas'); canvas.width = canvas.height = REGION_CELL * M.air.scale; s = { key: cell, canvas, used: 0 }; this.wide.push(s); } else { s = this.wide.reduce((a, b) => (b.used < a.used ? b : a)); s.key = cell; }
    s.used = this.painted = this.frame;
    const g = s.canvas.getContext('2d')!, k = M.air.scale, { info } = region.land, x0 = info.x0 + (cell % region.cols) * REGION_CELL, z0 = info.z0 + Math.floor(cell / region.cols) * REGION_CELL, { box: b } = this;
    g.setTransform(1, 0, 0, 1, 0, 0); g.fillStyle = '#202324'; g.fillRect(0, 0, s.canvas.width, s.canvas.height);
    g.setTransform(k, 0, 0, k, -x0 * k, -z0 * k);
    g.fillStyle = '#34383a'; g.beginPath();
    for (let i = region.big.from[cell]!; i < region.big.from[cell + 1]!; i++) {
      region.big.read(i, b);
      const c = Math.cos(b.yaw), n = Math.sin(b.yaw), w = b.w / 2, d = b.d / 2;
      g.moveTo(b.x + c * w + n * d, b.z - n * w + c * d); g.lineTo(b.x - c * w + n * d, b.z + n * w + c * d); g.lineTo(b.x - c * w - n * d, b.z + n * w - c * d); g.lineTo(b.x + c * w - n * d, b.z - n * w - c * d); g.closePath();
    }
    g.fill();
    const { ways } = region, { airfield } = info;
    g.lineJoin = g.lineCap = 'round';
    for (const [kind, color, least] of [[LINE.water, '#4b5b66', 8], [LINE.street, '#54595b', 7], [LINE.middle, '#747a7c', 11], [LINE.main, '#9ca1a2', 16], [LINE.highway, '#a9adae', 20]] as const) {
      g.strokeStyle = color;
      for (let i = ways.from[cell]!; i < ways.from[cell + 1]!; i++) {
        if (ways.kind[i] !== kind) continue;
        g.lineWidth = Math.max(least, ways.width[i]! / 4); g.beginPath();
        for (let p = ways.start[i]!; p < ways.start[i + 1]!; p++) g[p > ways.start[i]! ? 'lineTo' : 'moveTo'](ways.points[p * 2]!, ways.points[p * 2 + 1]!);
        g.stroke();
      }
    }
    // Дорога на Медеу нарисована подробнее остальных: берётся из ущелья.
    const { gorge } = this.city;
    if (gorge) {
      g.strokeStyle = '#9ca1a2';
      for (const w of gorge.ways) { g.lineWidth = Math.max(16, w.width); g.beginPath(); for (let i = 0; i < w.n; i++) g[i ? 'lineTo' : 'moveTo'](gorge.points[(w.from + i) * 3]!, gorge.points[(w.from + i) * 3 + 2]!); g.stroke(); }
    }
    g.lineCap = 'butt'; g.strokeStyle = '#8b9091';
    for (const t of airfield.taxiways) { g.lineWidth = Math.max(18, t.width); g.beginPath(); for (let i = 0; i < t.line.length; i += 2) g[i ? 'lineTo' : 'moveTo'](t.line[i]!, t.line[i + 1]!); g.stroke(); }
    g.strokeStyle = INK;
    for (const r of airfield.runways) { g.lineWidth = r.width; g.beginPath(); g.moveTo(r.ax, r.az); g.lineTo(r.bx, r.bz); g.stroke(); }
    return s.canvas;
  }

  /** heading: куда смотрит камера. */
  update(heading: number, dt: number): void {
    const { g, sim } = this, p = sim.player, { mode } = sim, { region } = this.city, up = mode === 'plane' || mode === 'heli' || mode === 'fall';
    this.frame++;
    const { trials } = sim, version = (trials?.version ?? 0) * 2 + (sim.guide?.goal ? 1 : 0) + (sim.missions?.version ?? 0) * 1e6;
    const want = up ? M.air.low + Math.min(1, sim.height / 900) * (M.air.high - M.air.low) : sim.inCar || sim.mode === 'ride' ? Math.min(1, (sim.host?.car ?? sim.car).speed / 26) * (M.far - M.near) + M.near : M.near;
    this.zoom += (want - this.zoom) * Math.min(1, dt * (up ? 1.6 : 0.8));
    // Через кадр: на глаз не отличить, а работы вдвое меньше.
    if (this.frame & 1 && this.drawnX < 1e8) return;
    if (Math.abs(p.x - this.drawnX) + Math.abs(p.z - this.drawnZ) < 0.05 && Math.abs(heading - this.drawnA) < 0.002 && this.drawnV === version && !sim.friends.count && this.frame % 30) return;
    this.drawnX = p.x; this.drawnZ = p.z; this.drawnA = heading; this.drawnV = version;
    this.resize();
    const px = this.canvas.width, c = px / 2, inner = c - (M.rim + 1) * this.dpr, k = inner / this.zoom;
    g.setTransform(1, 0, 0, 1, 0, 0);
    g.clearRect(0, 0, px, px);
    g.save();
    g.beginPath(); g.arc(c, c, inner + 1, 0, Math.PI * 2); g.clip();
    g.fillStyle = '#202324'; g.fillRect(0, 0, px, px);
    // Экран: вправо и вверх. Курс 0 смотрит на юг (+Z), лево при этом +X.
    const s = Math.sin(heading), q = Math.cos(heading);
    g.setTransform(-q * k, -s * k, s * k, -q * k, c + (p.x * q - p.z * s) * k, c + (p.x * s + p.z * q) * k);
    const reach = this.zoom, tx0 = Math.floor((p.x - reach) / TILE), tx1 = Math.floor((p.x + reach) / TILE), tz0 = Math.floor((p.z - reach) / TILE), tz1 = Math.floor((p.z + reach) / TILE);
    let fresh = 1;
    // За краем подробной карты и с высоты: листы всего города.
    if (region && (this.zoom > M.far * 1.3 || !this.city.inside(p.x, p.z))) {
      const { info } = region.land, C = REGION_CELL;
      for (let i = Math.max(0, Math.floor((p.x - reach - info.x0) / C)); i <= Math.min(region.cols - 1, Math.floor((p.x + reach - info.x0) / C)); i++) for (let j = Math.max(0, Math.floor((p.z - reach - info.z0) / C)); j <= Math.min(region.rows - 1, Math.floor((p.z + reach - info.z0) / C)); j++) {
        const sheet = this.farSheet(region, j * region.cols + i, this.painted !== this.frame);
        if (sheet) g.drawImage(sheet, info.x0 + i * C - 2, info.z0 + j * C - 2, C + 4, C + 4);
      }
    } else for (let tx = tx0; tx <= tx1; tx++) for (let tz = tz0; tz <= tz1; tz++) {
      const n = this.sheets.length, last = this.newest(), sheet = this.sheet(tx, tz, fresh > 0);
      if (this.sheets.length !== n || this.newest() !== last) fresh--;
      if (sheet) g.drawImage(sheet, tx * TILE - 0.2, tz * TILE - 0.2, TILE + 0.4, TILE + 0.4);
    }
    const { rally, missions, calls } = sim, guide = missions?.guide.goal ? missions.guide : calls?.guide.goal ? calls.guide : sim.guide, party = rally?.on && !up ? rally : null, zone = !party && !up && trials?.active ? trials : null, goal = party ? party.end : zone ? zone.active!.end : guide?.goal && !up ? guide.goal : null, route = party ? party.route : zone ? zone.route : guide?.route;
    if (route && route.n > 1 && goal) {
      g.lineJoin = g.lineCap = 'round';
      for (const [w, col] of [[7.5, '#121415'], [4.6, SUN]] as const) {
        g.lineWidth = (w * this.dpr) / k; g.strokeStyle = col;
        g.beginPath();
        let on = false;
        for (let i = 0; i < route.n; i++) {
          if (route.d[i]! <= route.done) continue;
          if (!on) { route.at(route.done, this.spot); g.moveTo(this.spot.x, this.spot.z); on = true; }
          g.lineTo(route.x[i]!, route.z[i]!);
          if (route.d[i]! > route.done + 900) break;
        }
        g.stroke();
      }
    }
    // Круг поиска: где-то в нём пропавшие.
    if (calls?.on && calls.plan.hidden) { const { x, z, r } = calls.area; g.lineWidth = (2.5 * this.dpr) / k; g.strokeStyle = SUN; g.beginPath(); g.arc(x, z, r, 0, Math.PI * 2); g.stroke(); }
    g.setTransform(1, 0, 0, 1, 0, 0);
    g.restore();
    // Обод: гряда гор поворачивается вместе с картой. Юг карты это верх листа с грядой.
    const { to } = this;
    onPlan(0, 1, heading, to);
    g.save(); g.translate(c, c); g.rotate(Math.atan2(to.right, to.up)); g.drawImage(this.rim, -c, -c); g.restore();
    // Подпись у гор стоит прямо при любом повороте.
    const tx = c + to.right * (inner - 17 * this.dpr), ty = c - to.up * (inner - 13 * this.dpr);
    g.font = `600 ${13 * this.dpr}px "Avenir Next", "Segoe UI", system-ui, sans-serif`; g.textAlign = 'center'; g.textBaseline = 'middle'; g.lineJoin = 'round';
    g.lineWidth = 3.5 * this.dpr; g.strokeStyle = '#121415'; g.strokeText('выше', tx, ty); g.fillStyle = INK; g.fillText('выше', tx, ty);
    if (trials && !up && !party && !missions?.on) for (const t of trials.list) if (t.stars < 3) this.star(t.gate.x, t.gate.z, k, inner, heading, t.stars);
    const { heli } = sim, { pad } = CONFIG.heli;
    if (mode === 'heli') this.mark(pad.x, pad.z, k, inner, heading, INK, 5, true);
    else if (heli) this.mark(heli.pos.x, heli.pos.z, k, inner, heading, INK, 5, false);
    if (up && mode !== 'heli' && region) { const h = region.land.info.airfield.start; if (Math.hypot(h.x - p.x, h.z - p.z) > 600) this.mark(h.x, h.z, k, inner, heading, INK, 5, true); }
    else if (sim.plane && !this.city.inside(p.x, p.z)) this.mark(sim.plane.pos.x, sim.plane.pos.z, k, inner, heading, INK, 5, true);
    for (const f of sim.friends.list) if (f.on) this.mark(f.at.x, f.at.z, k, inner, heading, CONFIG.online.colours[f.slot]!, 6, true);
    const home = sim.theft?.home;
    if (home) this.mark(home.x, home.z, k, inner, heading, INK, 5, true);
    if (!sim.inCar) this.mark(sim.car.pos.x, sim.car.pos.z, k, inner, heading, INK, 5, true);
    if (goal) this.mark(goal.x, goal.z, k, inner, heading, SUN, 7, true);
    if (missions) {
      const q = missions.mark, { rival } = missions;
      if (q && !goal) this.mark(q.x, q.z, k, inner, heading, SUN, 7, true);
      if (rival.on) this.mark(rival.pos.x, rival.pos.z, k, inner, heading, HOT, 6, true);
      if (missions.phase === 'idle' && !party) { const { next } = missions; for (const m of missions.list) if (!m.stars && missions.open(m.i)) this.quest(m.start.x, m.start.z, k, inner, heading, m === next); }
    }
    if (calls?.on) for (const q of calls.items) if (q.found && !q.done && !q.by) this.mark(q.x, q.z, k, inner, heading, SUN, 5, true);
    if (sim.police?.chasing) this.mark(sim.police.pos.x, sim.police.pos.z, k, inner, heading, HOT, 6, true);
    if (sim.tour?.on && up) this.mark(sim.tour.x, sim.tour.z, k, inner, heading, SUN, 7, true);
    if (sim.airlift?.on) { const h = sim.airlift.haul!.to; this.mark(h.x, h.z, k, inner, heading, SUN, 7, true); }
    // Игрок: стрелка всегда в центре.
    const yaw = mode === 'foot' ? sim.walker.yaw : sim.craft ? sim.craft.yaw : mode === 'fall' ? sim.chute!.yaw : mode === 'cabin' ? heading : mode === 'ride' ? sim.host!.car.yaw : sim.car.yaw, z = 7.5 * this.dpr;
    g.save(); g.translate(c, c); g.rotate(-(yaw - heading));
    g.fillStyle = INK; g.strokeStyle = '#121415'; g.lineWidth = 2 * this.dpr; g.lineJoin = 'round';
    g.beginPath(); g.moveTo(0, -z * 1.15); g.lineTo(z * 0.8, z * 0.85); g.lineTo(0, z * 0.4); g.lineTo(-z * 0.8, z * 0.85); g.closePath();
    g.stroke(); g.fill();
    g.restore();
  }
  private readonly spot = { x: 0, z: 0 };
  private readonly to = { right: 0, up: 0 };
  private newest(): number { let n = 0; for (const s of this.sheets) n = n * 31 + s.key; return n; }

  /** Метка на плане. edge: за краем прижимается к ободу. */
  /** Испытание: звезда, залитая настолько, сколько уже взято. */
  private star(x: number, z: number, k: number, inner: number, heading: number, have: number): void {
    const { g, dpr, to } = this, c = this.canvas.width / 2;
    onPlan(x - this.drawnX, z - this.drawnZ, heading, to);
    const mx = to.right * k, my = -to.up * k, r = 7.5 * dpr;
    if (Math.hypot(mx, my) > inner - r) return;
    g.beginPath();
    for (let i = 0; i < 10; i++) { const a = (i * Math.PI) / 5, q = i % 2 ? r * 0.46 : r; g.lineTo(c + mx + Math.sin(a) * q, c + my - Math.cos(a) * q); }
    g.closePath(); g.lineJoin = 'round'; g.lineWidth = 2.4 * dpr; g.strokeStyle = '#121415'; g.stroke(); g.fillStyle = have ? '#b9bcbd' : SUN; g.fill();
  }
  /** Начало миссии: ромб с восклицательным знаком. Ближайшая по сюжету видна и за краем. */
  private quest(x: number, z: number, k: number, inner: number, heading: number, edge: boolean): void {
    const { g, dpr, to } = this, c = this.canvas.width / 2, r = 9 * dpr;
    onPlan(x - this.drawnX, z - this.drawnZ, heading, to);
    let mx = to.right * k, my = -to.up * k;
    const d = Math.hypot(mx, my), max = inner - r * 0.5;
    if (d > max) { if (!edge) return; mx *= max / d; my *= max / d; }
    mx += c; my += c;
    g.beginPath(); g.moveTo(mx, my - r); g.lineTo(mx + r, my); g.lineTo(mx, my + r); g.lineTo(mx - r, my); g.closePath();
    g.lineJoin = 'round'; g.lineWidth = 2.4 * dpr; g.strokeStyle = '#121415'; g.stroke(); g.fillStyle = SUN; g.fill();
    g.fillStyle = '#121415'; g.fillRect(mx - dpr, my - r * 0.52, 2 * dpr, r * 0.6); g.fillRect(mx - dpr, my + r * 0.26, 2 * dpr, r * 0.22);
  }
  private mark(x: number, z: number, k: number, inner: number, heading: number, color: string, size: number, edge: boolean): void {
    const { g, dpr } = this, { to } = this, c = this.canvas.width / 2;
    onPlan(x - this.drawnX, z - this.drawnZ, heading, to);
    let mx = to.right * k, my = -to.up * k;
    const d = Math.hypot(mx, my), max = inner - size * dpr * 0.4;
    if (d > max) { if (!edge) return; mx *= max / d; my *= max / d; }
    g.beginPath(); g.arc(c + mx, c + my, size * dpr, 0, Math.PI * 2);
    g.fillStyle = color; g.fill(); g.lineWidth = 2 * dpr; g.strokeStyle = '#121415'; g.stroke();
    if (size > 6) { g.beginPath(); g.arc(c + mx, c + my, size * dpr * 0.35, 0, Math.PI * 2); g.fillStyle = '#121415'; g.fill(); }
  }
}
