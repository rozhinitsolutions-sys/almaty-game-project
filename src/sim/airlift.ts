import { CONFIG } from '../config';
import { ofStreet } from '../world/places';
import type { Router } from '../world/route';
import { emptySpot } from '../world/route';
import { makeRandom } from '../world/math';
import type { Heli } from './heli';
import type { Surroundings } from './surroundings';

const A = CONFIG.airlift, H = CONFIG.heli;
/** Что везём. rush: насколько меньше времени, soft: насколько дороже мягкая посадка. */
export interface Goods { title: string; text: string; rush: number; soft: number }
const GOODS: readonly Goods[] = [
  { title: 'Лекарства', text: 'Нужны срочно: во дворе не протолкнуться, ждут на крыше', rush: 0.75, soft: 1 },
  { title: 'Аппаратура', text: 'Хрупкий груз: садитесь мягко', rush: 1.15, soft: 2 },
  { title: 'Торт на юбилей', text: 'Гости уже на крыше. Довезите целым', rush: 0.95, soft: 1.6 },
  { title: 'Антенны', text: 'Монтажники ждут наверху', rush: 1.1, soft: 0.8 },
  { title: 'Почта', text: 'Обычный рейс', rush: 1, soft: 1 },
];
export interface RoofSpot { x: number; y: number; z: number; /** Высота над землёй, м. */ tall: number; title: string }
export interface Haul { goods: Goods; to: RoofSpot; metres: number; pay: number; bonus: number; limit: number }
export interface HaulResult { pay: number; soft: boolean; late: boolean }

/** Рейсы вертолёта: взять груз там, где стоишь, и сесть с ним на крышу дома. */
export class Airlift {
  phase: 'idle' | 'offer' | 'flight' = 'idle';
  haul: Haul | null = null;
  /** Сколько секунд осталось; меньше нуля — опоздали. */
  left = 0;
  /** Разгрузка, 0..1. */
  unload = 0;
  /** Груз уже на крыше: где лежит. */
  readonly dropped = { on: false, x: 0, y: 0, z: 0 };
  /** Рейс закончен. Интерфейс читает и сбрасывает. */
  result: HaulResult | null = null;
  broken = '';
  done = 0;
  private hard = 0;
  private rest = 0;
  private readonly rnd: () => number;
  private readonly spot = emptySpot();
  private readonly air: Surroundings;
  private readonly router: Router;

  constructor(air: Surroundings, router: Router, seed: number) { this.air = air; this.router = router; this.rnd = makeRandom(seed * 131 + 17); }

  get on(): boolean { return this.phase === 'flight'; }

  accept(): boolean {
    if (this.phase !== 'offer' || !this.haul) return false;
    this.phase = 'flight'; this.left = this.haul.limit; this.hard = this.unload = 0; this.dropped.on = false;
    return true;
  }
  stop(why = ''): void {
    if (this.on) this.broken = why;
    this.phase = 'idle'; this.haul = null; this.unload = 0; this.rest = A.rest;
  }
  /** Другой рейс вместо этого. */
  another(): void { if (this.phase === 'offer') { this.phase = 'idle'; this.haul = null; this.rest = 0.4; } }

  /** aboard: игрок за штурвалом. Возвращает, сколько заработано на этом шаге. */
  step(heli: Heli, aboard: boolean, away: number, dt: number): number {
    const { pos } = heli;
    if (this.on) {
      const { to, pay, bonus } = this.haul!;
      if (heli.crashed) { this.stop('Груз разбит, рейс не оплачен'); return 0; }
      if (!aboard && away > A.leave) { this.stop('Вы ушли от вертолёта, рейс отменён'); return 0; }
      this.left -= dt;
      if (heli.touch > 0) this.hard = Math.max(this.hard, heli.touch);
      const there = heli.onGround && heli.speed < 1 && Math.hypot(pos.x - to.x, pos.z - to.z) < A.ring && Math.abs(pos.y - H.skid - to.y) < 0.8;
      this.unload = there ? Math.min(1, this.unload + dt / A.unload) : 0;
      // Удар при посадке мимо метки не считается: важна последняя.
      if (!heli.onGround) this.hard = 0;
      if (this.unload < 1) return 0;
      const late = this.left < 0, soft = this.hard < A.gentle, sum = Math.round((pay * (late ? A.late : 1) + (soft ? bonus : 0)) / 100) * 100;
      this.result = { pay: sum, soft, late }; this.done++;
      const s = Math.sin(heli.yaw), c = Math.cos(heli.yaw);
      this.dropped.on = true; this.dropped.x = pos.x + c * 2.1 - s * 0.4; this.dropped.z = pos.z - s * 2.1 - c * 0.4; this.dropped.y = to.y;
      this.phase = 'idle'; this.haul = null; this.unload = 0; this.rest = A.rest;
      return sum;
    }
    const ready = aboard && heli.onGround && !heli.crashed && heli.speed < 0.5;
    if (!ready) { if (this.phase === 'offer' && (!aboard || heli.gap > 6)) { this.phase = 'idle'; this.haul = null; this.rest = A.rest; } return 0; }
    if ((this.rest -= dt) > 0 || this.phase === 'offer') return 0;
    const to = this.find(pos.x, pos.z);
    if (!to) return 0;
    const metres = Math.hypot(to.x - pos.x, to.z - pos.z), goods = GOODS[Math.floor(this.rnd() * GOODS.length)]!;
    const round = (v: number) => Math.round(v / 100) * 100;
    this.haul = { goods, to, metres, pay: round((A.pay + metres * A.rate) / goods.rush), bonus: round(A.bonus * goods.soft), limit: Math.round((A.base + metres / A.pace) * goods.rush) };
    this.phase = 'offer';
    return 0;
  }

  /** Одна попытка за шаг: случайная точка города, под ней крыша, её середина. */
  private find(x: number, z: number): RoofSpot | null {
    const { rnd } = this, a = rnd() * Math.PI * 2, r = A.range[0] + (A.range[1] - A.range[0]) * rnd();
    return this.roofAt(x + Math.sin(a) * r, z + Math.cos(a) * r);
  }
  /** Место для посадки на крыше под этой точкой или null. */
  roofAt(px: number, pz: number): RoofSpot | null {
    const { air } = this, y = air.deck(px, pz);
    if (!(y > air.ground(px, pz) + A.tall) || !air.detailed(px, pz)) return null;
    let x = px, z = pz;
    // К середине: дважды по двум осям той стороны, где крыша уже.
    for (let k = 0; k < 2; k++) {
      let best = Infinity, sx = 0, sz = 0;
      for (let i = 0; i < 12; i++) {
        const t = (i / 12) * Math.PI, s = Math.sin(t), c = Math.cos(t), f = this.reach(x, z, y, s, c), b = this.reach(x, z, y, -s, -c);
        if (f + b < best) { best = f + b; sx = s * (f - b) * 0.5; sz = c * (f - b) * 0.5; }
      }
      if (best < A.wide) return null;
      x += sx; z += sz;
    }
    for (let i = 0; i < 12; i++) {
      const t = (i / 12) * Math.PI * 2, s = Math.sin(t), c = Math.cos(t);
      if (Math.abs(air.deck(x + s * A.wide * 0.45, z + c * A.wide * 0.45) - y) > 0.1) return null;
      for (const r of [5, 8.5]) if (air.roof(x + s * r, z + c * r) > y + 1.4 || air.tree(x + s * r, z + c * r) > y + 1.4) return null;
    }
    if (air.special(x, z, 14)) return null;
    const { router } = this, near = router.snap(x, z, null, this.spot, (q) => q.name !== '' && q.rank < 4) ? router.edges[this.spot.edge]!.name : '';
    return { x, y, z, tall: Math.round(y - air.ground(x, z)), title: near ? `Крыша у ${ofStreet(near)}` : 'Крыша дома' };
  }
  private reach(x: number, z: number, y: number, s: number, c: number): number {
    let d = 0;
    while (d < 16 && Math.abs(this.air.deck(x + s * (d + 0.5), z + c * (d + 0.5)) - y) < 0.1) d += 0.5;
    return d;
  }
}
