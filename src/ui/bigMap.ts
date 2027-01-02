import { CONFIG } from '../config';
import type { Simulation } from '../sim/simulation';
import { TILE } from '../world/format';
import type { City } from '../world/city';
import { LINE } from '../world/regionFormat';
import { SHORE } from '../world/rivers';

const M = CONFIG.atlas, INK = '#f7f7f4', SUN = '#ffc65c', DARK = '#121415', FONT = '"Avenir Next", "Segoe UI", system-ui, sans-serif';
export interface Spot { x: number; z: number; title: string }
export interface AtlasHand { /** Вести навигатором. */ lead(p: Spot): void; /** Сразу оказаться там. */ ride(p: Spot): void; closed(): void }
const $ = <T extends HTMLElement>(id: string): T => document.getElementById(id) as T;

/** Большая карта города: сдвиг, масштаб, поиск места, выбор точки. Север вверху, как на обычных картах. */
export class BigMap {
  private readonly dialog = $<HTMLDialogElement>('atlas');
  private readonly canvas = $<HTMLCanvasElement>('atlas-map');
  private readonly g: CanvasRenderingContext2D;
  private readonly sim: Simulation;
  private readonly city: City;
  private readonly hand: AtlasHand;
  private readonly places: Spot[];
  /** Улицы по важности: сразу все линии одним контуром. */
  private streets: Path2D[] = [];
  private wide: [Path2D, string, number][] = [];
  private water = new Path2D();
  private lakes = new Path2D();
  private readonly houses = new Map<number, Path2D>();
  private labels: { x: number; z: number; a: number; len: number; rank: number; text: string }[] = [];
  private cx = 0; private cz = 0;
  /** Точек экрана на метр. */
  private k: number = M.start;
  private pick: Spot | null = null;
  private raf = 0;
  private readonly fingers = new Map<number, { x: number; y: number }>();
  private moved = 0;

  constructor(sim: Simulation, city: City, hand: AtlasHand) {
    this.sim = sim; this.city = city; this.hand = hand; this.g = this.canvas.getContext('2d')!;
    const seen = new Set<string>(), own = (city.landmarks?.list ?? []).filter((l) => !/канат|опор|кабин|щит|указател|станци|метро|рельс|трек|лестниц/i.test(l.name)).map((l) => ({ x: l.model.x, z: l.model.z, title: l.name[0]!.toUpperCase() + l.name.slice(1) }));
    this.places = [...(sim.guide?.places ?? []).map((p) => ({ x: p.x, z: p.z, title: p.title })), ...own].filter((p) => !seen.has(p.title) && seen.add(p.title)).sort((a, b) => a.title.localeCompare(b.title, 'ru'));
    this.bind(); this.fillList('');
  }
  get open(): boolean { return this.dialog.open; }

  show(): void {
    if (!this.streets.length) this.trace();
    const p = this.sim.player; this.cx = p.x; this.cz = p.z; this.choose(null); this.k = Math.max(this.k, M.start);
    this.dialog.showModal(); this.canvas.focus({ preventScroll: true }); this.draw();
  }
  hide(): void { if (this.dialog.open) this.dialog.close(); }

  /** Контуры города: один раз, при первом открытии. */
  private trace(): void {
    const { edges, files, region } = this.city, { rivers, lakes } = files.index;
    this.streets = [0, 1, 2, 3, 4].map(() => new Path2D());
    const best = new Map<string, { x: number; z: number; a: number; len: number; rank: number; text: string }[]>();
    for (const e of edges) {
      const p = this.streets[e.rank]!, l = e.line; for (let i = 0; i < l.length; i += 2) p[i ? 'lineTo' : 'moveTo'](l[i]!, l[i + 1]!);
      if (!e.name || e.rank > 3) continue;
      for (let i = 2; i < l.length; i += 2) {
        const ax = l[i - 2]!, az = l[i - 1]!, dx = l[i]! - ax, dz = l[i + 1]! - az, len = Math.hypot(dx, dz); if (len < 45) continue;
        let a = Math.atan2(dz, dx); if (a > Math.PI / 2) a -= Math.PI; else if (a <= -Math.PI / 2) a += Math.PI;
        const x = ax + dx / 2, z = az + dz / 2, list = best.get(e.name) ?? []; if (list.some((q) => Math.hypot(q.x - x, q.z - z) < 480)) continue;
        list.push({ x, z, a, len, rank: e.rank, text: e.name.replace(/^(улица|проспект)\s+|\s+(улица|проспект)$/gi, '') }); best.set(e.name, list);
      }
    }
    this.labels = [...best.values()].flat().sort((a, b) => a.rank - b.rank || b.len - a.len);
    for (const r of rivers ?? []) for (let i = 0; i < r.p.length; i += 4) this.water[i ? 'lineTo' : 'moveTo'](r.p[i]!, r.p[i + 1]!);
    for (const l of lakes ?? []) for (const q of l.shore) { for (let i = 0; i < q.length; i += 2) this.lakes[i ? 'lineTo' : 'moveTo'](q[i]! * SHORE, q[i + 1]! * SHORE); this.lakes.closePath(); }
    if (region) {
      const { ways } = region, by = new Map<number, Path2D>(), total = ways.kind.length;
      for (let i = 0; i < total; i++) { const k = ways.kind[i]!, p = by.get(k) ?? new Path2D(); by.set(k, p); for (let q = ways.start[i]!; q < ways.start[i + 1]!; q++) p[q > ways.start[i]! ? 'lineTo' : 'moveTo'](ways.points[q * 2]!, ways.points[q * 2 + 1]!); }
      for (const [kind, col, w] of [[LINE.water, '#4b5b66', 1.4], [LINE.street, '#3c4144', 0.7], [LINE.middle, '#54595b', 1.1], [LINE.main, '#747a7c', 1.7], [LINE.highway, '#8b9091', 2.2]] as const) { const p = by.get(kind); if (p) this.wide.push([p, col, w]); }
      const { airfield } = region.land.info, run = new Path2D(); for (const r of airfield.runways) { run.moveTo(r.ax, r.az); run.lineTo(r.bx, r.bz); } this.wide.push([run, INK, 3]);
    }
    const { gorge } = this.city;
    if (gorge) { const p = new Path2D(); for (const w of gorge.ways) for (let i = 0; i < w.n; i++) p[i ? 'lineTo' : 'moveTo'](gorge.points[(w.from + i) * 3]!, gorge.points[(w.from + i) * 3 + 2]!); this.wide.push([p, '#9ca1a2', 2]); }
  }

  /** Дома одного квадрата: готовятся, когда впервые попали на экран. */
  private block(tx: number, tz: number): Path2D | null {
    const key = (tx + 512) * 1024 + tz + 512; let p = this.houses.get(key); if (p) return p;
    const { houses } = this.city.files, t = houses.tile(tx, tz); p = new Path2D();
    if (t >= 0) for (let i = houses.from[t]!; i < houses.from[t + 1]!; i++) { const h = houses.read(i, t), r = h.ring0, a = houses.ringFrom[r]!, n = houses.ringSize[r]!; for (let j = 0; j < n; j++) p[j ? 'lineTo' : 'moveTo'](houses.x(h, a + j), houses.z(h, a + j)); p.closePath(); }
    this.houses.set(key, p); return p;
  }

  /** Список слева закрывает часть карты: середина видимой части правее. */
  private mid(w: number): number { return w > 760 ? w / 2 + 136 : w / 2; }
  private ask(): void { if (!this.raf) this.raf = requestAnimationFrame(() => { this.raf = 0; if (this.dialog.open) this.draw(); }); }
  private draw(): void {
    const { canvas: c, g, k, sim } = this, dpr = Math.min(2, devicePixelRatio || 1), w = c.clientWidth, h = c.clientHeight; if (!w || !h) return;
    if (c.width !== Math.round(w * dpr) || c.height !== Math.round(h * dpr)) { c.width = Math.round(w * dpr); c.height = Math.round(h * dpr); }
    const mx = this.mid(w), south = w > 760 ? mx : 70, base = (): void => g.setTransform(dpr, 0, 0, dpr, 0, 0), X = (x: number): number => (x - this.cx) * k + mx, Y = (z: number): number => (z - this.cz) * k + h / 2, px = (n: number): number => n / k;
    base(); g.fillStyle = '#1b1e1f'; g.fillRect(0, 0, w, h);
    g.setTransform(dpr * k, 0, 0, dpr * k, (mx - this.cx * k) * dpr, (h / 2 - this.cz * k) * dpr); g.lineCap = g.lineJoin = 'round';
    const b = this.city.bounds; g.fillStyle = '#222627'; g.fillRect(b.x0, b.z0, b.x1 - b.x0, b.z1 - b.z0);
    for (const [p, col, s] of this.wide) { g.strokeStyle = col; g.lineWidth = Math.max(px(s), s * 6); g.stroke(p); }
    g.fillStyle = g.strokeStyle = '#4b5b66'; g.lineWidth = Math.max(px(1.6), 9); g.stroke(this.water); g.fill(this.lakes, 'evenodd');
    if (k > M.houses) {
      g.fillStyle = '#34383a'; let fresh = 10;
      for (let tx = Math.floor((this.cx - px(mx)) / TILE); tx <= (this.cx + px(w - mx)) / TILE; tx++) for (let tz = Math.floor((this.cz - px(h / 2)) / TILE); tz <= (this.cz + px(h / 2)) / TILE; tz++) { const have = this.houses.has((tx + 512) * 1024 + tz + 512); if (!have && fresh-- <= 0) { this.ask(); continue; } const p = this.block(tx, tz); if (p) g.fill(p); }
    }
    for (const r of [4, 3, 2, 1, 0]) { if (r === 4 && k < 0.22) continue; g.strokeStyle = ['#b6babb', '#a3a8a9', '#8b9091', '#686e70', '#4a5052'][r]!; g.lineWidth = Math.max(px([2.6, 2.1, 1.5, 0.9, 0.7][r]!), [20, 16, 12, 8, 4][r]!); g.stroke(this.streets[r]!); }
    const { route, goal } = sim.missions?.guide.goal ? sim.missions.guide : sim.guide!;
    if (goal && route.n > 1) { for (const [q, col] of [[8, DARK], [4.5, SUN]] as const) { g.lineWidth = px(q); g.strokeStyle = col; g.beginPath(); for (let i = 0; i < route.n; i++) g[i ? 'lineTo' : 'moveTo'](route.x[i]!, route.z[i]!); g.stroke(); } }
    base(); g.textAlign = 'center'; g.textBaseline = 'middle'; g.lineJoin = 'round';
    const taken: [number, number, number, number][] = [], fits = (x: number, y: number, a: number, d: number): boolean => { if (x < -a || y < -d || x > w + a || y > h + d || taken.some((t) => Math.abs(t[0] - x) < t[2] + a && Math.abs(t[1] - y) < t[3] + d)) return false; taken.push([x, y, a, d]); return true; };
    const write = (t: string, x: number, y: number, col = INK): void => { g.lineWidth = 3.5; g.strokeStyle = DARK; g.strokeText(t, x, y); g.fillStyle = col; g.fillText(t, x, y); };
    const dot = (x: number, z: number, r: number, col: string): void => { g.beginPath(); g.arc(X(x), Y(z), r, 0, 7); g.fillStyle = col; g.fill(); g.lineWidth = 2; g.strokeStyle = DARK; g.stroke(); };
    taken.push([south, h - 18, 60, 12]);
    // Места: точки видны всегда, подписи — где помещаются.
    g.font = `600 13px ${FONT}`;
    for (const p of this.places) { const x = X(p.x), y = Y(p.z); if (x < -40 || y < -40 || x > w + 40 || y > h + 40) continue; dot(p.x, p.z, 4, INK); if (k > 0.1) { const t = p.title.split(',')[0]!; if (fits(x, y - 14, g.measureText(t).width / 2 + 4, 9)) write(t, x, y - 14); } }
    for (const l of this.labels) { if (l.rank > (k > 0.55 ? 3 : k > 0.24 ? 2 : k > 0.1 ? 1 : 0)) break; const x = X(l.x), y = Y(l.z); g.font = `500 ${l.rank < 2 ? 13 : 12}px ${FONT}`; const a = g.measureText(l.text).width / 2, s = Math.abs(Math.sin(l.a)), q = Math.abs(Math.cos(l.a)); if (a * 2 > l.len * k * 2.2 || !fits(x, y, a * q + 8 * s + 4, a * s + 8 * q + 3)) continue; g.save(); g.translate(x, y); g.rotate(l.a); write(l.text, 0, 0, '#d4d7d7'); g.restore(); }
    // Где горы: в Алматы это «выше».
    g.font = `600 14px ${FONT}`; write('горы, выше', south, h - 18, '#d4d7d7');
    const { missions, trials, friends } = sim;
    if (missions) for (const m of missions.list) if (!m.stars && missions.open(m.i)) { const x = X(m.start.x), y = Y(m.start.z); g.beginPath(); g.moveTo(x, y - 9); g.lineTo(x + 9, y); g.lineTo(x, y + 9); g.lineTo(x - 9, y); g.closePath(); g.fillStyle = SUN; g.fill(); g.lineWidth = 2; g.strokeStyle = DARK; g.stroke(); g.fillStyle = DARK; g.font = `700 12px ${FONT}`; g.fillText('!', x, y + 1); }
    if (trials && k > 0.16) { g.font = `15px ${FONT}`; for (const t of trials.list) if (t.stars < 3) write('★', X(t.gate.x), Y(t.gate.z), t.stars ? '#b9bcbd' : SUN); }
    const { apples } = sim, orchard = CONFIG.apples;
    if (apples) {
      for (const a of orchard.list) if (apples.found.has(a.id)) { g.beginPath(); g.arc(X(a.at[0]), Y(a.at[1]), 3.5, 0, 7); g.fillStyle = SUN; g.fill(); }
      g.lineWidth = 2; g.strokeStyle = SUN; g.setLineDash([7, 6]);
      for (const { i } of apples.nearest(sim.player.x, sim.player.z)) { const c = apples.hazy(i); g.beginPath(); g.arc(X(c.x), Y(c.z), Math.max(9, orchard.blur * k), 0, 7); g.stroke(); }
      g.setLineDash([]);
    }
    for (const f of friends.list) if (f.on) { dot(f.at.x, f.at.z, 7, CONFIG.online.colours[f.slot]!); }
    if (!sim.inCar) dot(sim.car.pos.x, sim.car.pos.z, 6, '#b9bcbd');
    const p = sim.player, yaw = sim.onFoot ? sim.walker.yaw : sim.craft ? sim.craft.yaw : sim.car.yaw;
    g.save(); g.translate(X(p.x), Y(p.z)); g.rotate(Math.PI - yaw); g.beginPath(); g.moveTo(0, -12); g.lineTo(9, 10); g.lineTo(0, 5); g.lineTo(-9, 10); g.closePath(); g.lineWidth = 3; g.strokeStyle = DARK; g.stroke(); g.fillStyle = INK; g.fill(); g.restore();
    if (this.pick) { const x = X(this.pick.x), y = Y(this.pick.z); g.beginPath(); g.arc(x, y - 20, 11, Math.PI * 0.85, Math.PI * 2.15); g.lineTo(x, y); g.closePath(); g.fillStyle = SUN; g.fill(); g.lineWidth = 2.5; g.strokeStyle = DARK; g.stroke(); g.beginPath(); g.arc(x, y - 20, 4, 0, 7); g.fillStyle = DARK; g.fill(); }
  }

  private choose(p: Spot | null): void {
    this.pick = p; $('atlas-card').hidden = !p; if (!p) return;
    const me = this.sim.player, d = Math.hypot(p.x - me.x, p.z - me.z);
    $('atlas-name').textContent = p.title; $('atlas-far').textContent = d < 950 ? `${Math.round(d / 10) * 10} м отсюда` : `${(d / 1000).toFixed(1).replace('.', ',')} км отсюда`; this.ask();
  }
  private fillList(q: string): void {
    const box = $('atlas-list'), find = q.trim().toLowerCase(); box.textContent = '';
    for (const p of this.places) { if (find && !p.title.toLowerCase().includes(find)) continue; const b = document.createElement('button'); b.type = 'button'; b.textContent = p.title; b.addEventListener('click', () => { this.cx = p.x; this.cz = p.z; this.k = Math.max(this.k, 0.5); this.choose(p); }); box.append(b); }
    if (!box.childElementCount) { const s = document.createElement('p'); s.textContent = 'Такого места нет в списке. Нажмите точку прямо на карте.'; box.append(s); }
  }
  private zoom(f: number, x: number, y: number): void {
    const c = this.canvas, k = Math.min(M.most, Math.max(M.least, this.k * f)), ox = x - this.mid(c.clientWidth), oy = y - c.clientHeight / 2; this.cx += ox / this.k - ox / k; this.cz += oy / this.k - oy / k; this.k = k; this.ask();
  }

  private bind(): void {
    const { canvas: c, fingers } = this, at = (e: PointerEvent | WheelEvent): [number, number] => { const r = c.getBoundingClientRect(); return [e.clientX - r.left, e.clientY - r.top]; };
    c.addEventListener('wheel', (e) => { e.preventDefault(); this.zoom(Math.exp(-e.deltaY * (e.ctrlKey ? 0.01 : 0.0016)), ...at(e)); }, { passive: false });
    c.addEventListener('pointerdown', (e) => { const [x, y] = at(e); fingers.set(e.pointerId, { x, y }); if (fingers.size === 1) this.moved = 0; try { c.setPointerCapture(e.pointerId); } catch { /* палец уже поднят */ } });
    c.addEventListener('pointermove', (e) => {
      const f = fingers.get(e.pointerId); if (!f) return; const [x, y] = at(e), dx = x - f.x, dy = y - f.y;
      if (fingers.size === 2) { const o = [...fingers.entries()].find(([id]) => id !== e.pointerId)![1], was = Math.hypot(f.x - o.x, f.y - o.y) || 1; this.zoom(Math.hypot(x - o.x, y - o.y) / was, (x + o.x) / 2, (y + o.y) / 2); this.moved = 99; }
      this.cx -= dx / this.k / fingers.size; this.cz -= dy / this.k / fingers.size; this.moved += Math.hypot(dx, dy); f.x = x; f.y = y; this.ask();
    });
    const up = (e: PointerEvent): void => {
      if (!fingers.delete(e.pointerId) || this.moved > 7 || e.type !== 'pointerup') return;
      const [x, y] = at(e), wx = this.cx + (x - this.mid(c.clientWidth)) / this.k, wz = this.cz + (y - c.clientHeight / 2) / this.k; let near: Spot | null = null, best = 16 / this.k;
      for (const p of this.places) { const d = Math.hypot(p.x - wx, p.z - wz); if (d < best) { best = d; near = p; } }
      this.choose(near ?? { x: wx, z: wz, title: this.city.streetAt(wx, wz) || 'Точка на карте' });
    };
    c.addEventListener('pointerup', up); c.addEventListener('pointercancel', up);
    c.addEventListener('keydown', (e) => { const s = 90 / this.k, d: Record<string, () => void> = { ArrowLeft: () => { this.cx -= s; }, ArrowRight: () => { this.cx += s; }, ArrowUp: () => { this.cz -= s; }, ArrowDown: () => { this.cz += s; }, Equal: () => this.zoom(1.4, this.mid(c.clientWidth), c.clientHeight / 2), Minus: () => this.zoom(1 / 1.4, this.mid(c.clientWidth), c.clientHeight / 2) }, f = d[e.code]; if (f) { e.preventDefault(); f(); this.ask(); } });
    $('atlas-in').addEventListener('click', () => this.zoom(1.6, this.mid(c.clientWidth), c.clientHeight / 2)); $('atlas-out').addEventListener('click', () => this.zoom(1 / 1.6, this.mid(c.clientWidth), c.clientHeight / 2)); $('atlas-me').addEventListener('click', () => { const p = this.sim.player; this.cx = p.x; this.cz = p.z; this.ask(); });
    $('atlas-close').addEventListener('click', () => this.hide()); $<HTMLInputElement>('atlas-find').addEventListener('input', (e) => this.fillList((e.target as HTMLInputElement).value));
    $('atlas-lead').addEventListener('click', () => { const p = this.pick; this.hide(); if (p) this.hand.lead(p); }); $('atlas-ride').addEventListener('click', () => { const p = this.pick; this.hide(); if (p) this.hand.ride(p); });
    this.dialog.addEventListener('close', () => this.hand.closed()); addEventListener('resize', () => { if (this.dialog.open) this.ask(); });
  }
}
