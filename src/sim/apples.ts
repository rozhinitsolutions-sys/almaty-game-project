import { CONFIG } from '../config';
import type { Driver } from './driver';
import type { Wallet } from './wallet';

const A = CONFIG.apples, L = A.list;
/** Что под ногами в этой точке: верх плоской крыши или земля. */
export type Floor = (x: number, z: number, roof: boolean) => number;

/** Золотые яблоки: тридцать тайников. Лежат всегда на одном месте, берутся один раз. */
export class Apples {
  readonly found = new Set<string>();
  /** Ближайшее ненайденное и расстояние до него по земле, м. */
  near = -1; far = Infinity;
  /** Высота, на которой оно висит. */
  y = 0;
  /** Последнее взятое: вид показывает, как оно улетает. */
  taken = -1;
  version = 0;
  /** Звук и сообщения для экрана. */
  readonly news: { text: string; big: boolean }[] = [];
  private hinted = -1; private tick = 0;
  private readonly floor: Floor; private readonly wallet: Wallet; private readonly driver: Driver;
  constructor(floor: Floor, wallet: Wallet, driver: Driver) { this.floor = floor; this.wallet = wallet; this.driver = driver; }

  get done(): boolean { return this.found.size === L.length; }
  /** wide: игрок сидит в машине, в вертолёте или на велосипеде и дотянуться может дальше. */
  step(x: number, y: number, z: number, wide: boolean): void {
    if (--this.tick <= 0) { this.tick = 15; this.look(x, z); }
    if (this.near < 0) return;
    const a = L[this.near]!, dx = a.at[0] - x, dz = a.at[1] - z, d = Math.hypot(dx, dz);
    this.far = d;
    if (d < (wide ? A.wide : A.near) && Math.abs(this.y - 1 - y) < 2.5) this.take(this.near);
  }
  private look(x: number, z: number): void {
    let best = -1, far: number = A.seen;
    for (let i = 0; i < L.length; i++) { const a = L[i]!, d = Math.hypot(a.at[0] - x, a.at[1] - z); if (d < far && !this.found.has(a.id)) { far = d; best = i; } }
    this.near = best; this.far = best < 0 ? Infinity : far;
    if (best < 0) { this.hinted = -1; return; }
    const a = L[best]!;
    this.y = this.floor(a.at[0], a.at[1], a.roof === true) + 1;
    if (far < A.hint && this.hinted !== best) { this.hinted = best; this.news.push({ text: a.roof ? 'Золотое яблоко рядом: оно на крыше' : 'Золотое яблоко где-то рядом', big: false }); }
  }
  private take(i: number): void {
    const a = L[i]!, n = this.found.add(a.id).size, sum = (v: number): string => v.toLocaleString('ru-RU');
    this.taken = i; this.near = -1; this.far = Infinity; this.version++;
    this.wallet.earn(A.find); this.driver.add(A.xp);
    this.news.push({ text: `Золотое яблоко: ${n} из ${L.length}. +${sum(A.find)} ₸`, big: true });
    for (const [at, pay] of A.sets) if (n === at) { this.wallet.earn(pay); this.news.push({ text: at === L.length ? `Все яблоки собраны! +${sum(pay)} ₸ и золотая краска в салоне` : `Собрано ${at} яблок! +${sum(pay)} ₸`, big: true }); }
  }
  /** Ближайшие ненайденные: для меню и карты. */
  nearest(x: number, z: number, n = A.shown): { i: number; far: number }[] {
    return L.map((a, i) => ({ i, far: Math.hypot(a.at[0] - x, a.at[1] - z) })).filter((q) => !this.found.has(L[q.i]!.id)).sort((p, q) => p.far - q.far).slice(0, n);
  }
  /** Середина круга на карте: яблоко внутри, но не в центре. */
  hazy(i: number): { x: number; z: number } { const a = L[i]!, t = i * 2.4; return { x: a.at[0] + Math.sin(t) * A.blur * 0.55, z: a.at[1] + Math.cos(t) * A.blur * 0.55 }; }
  save(): string[] { return [...this.found]; }
  recall(ids: readonly string[]): void { this.found.clear(); this.taken = -1; for (const a of L) if (ids.includes(a.id)) this.found.add(a.id); this.near = -1; this.tick = 0; this.version++; }
  reset(): void { this.news.length = 0; this.recall([]); }
}
