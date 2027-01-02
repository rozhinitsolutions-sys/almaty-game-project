import { CONFIG, type CarId, type CarSpec } from '../config';
import { SHOP } from '../world/landmarks';
import type { Car } from './car';
import type { Wallet } from './wallet';
import { PARTS, stockTune, tuned, type Part, type Tune } from './tuning';

const S = CONFIG.shop;
export const CAR_IDS = Object.keys(S.stock) as CarId[];
export type Deal = 'ok' | 'poor' | 'have';

/** Гараж игрока: все машины свои с самого начала, у каждой цвет и доработки. Деньги лежат в кошельке. */
export class Career {
  readonly paint: Record<CarId, number> = { ...S.stock };
  /** Доработки каждой машины. */
  readonly tune = Object.fromEntries(CAR_IDS.map((id) => [id, stockTune()])) as Record<CarId, Tune>;
  /** Битость каждой машины: перед, зад, левый и правый борт. */
  readonly dents = Object.fromEntries(CAR_IDS.map((id) => [id, new Float32Array(4)])) as Record<CarId, Float32Array>;
  current: CarId = 'oldSedan';
  licence = false;
  /** Меняется с каждой покупкой: экран салона и машина перерисовываются. */
  version = 0;
  private readonly purse: Wallet;
  private readonly car: Car;
  private readonly pose = { x: 0, y: 0, z: 0, yaw: 0 };

  constructor(purse: Wallet, car: Car) { this.purse = purse; this.car = car; car.frail = true; car.dents = this.dents[this.current]; }

  /** Цвет кузова сейчас. */
  get color(): number { return S.paints[this.paint[this.current]]![1]; }
  /** Доехал ли до салона: на машине остановился у входа, пешком подошёл. */
  near(x: number, z: number): boolean { return Math.hypot(x - SHOP.stop.x, z - SHOP.stop.z) < SHOP.reach; }

  private pay(price: number): boolean { if (this.purse.money < price) return false; this.purse.money -= price; return true; }
  /** Пересесть на другую машину. */
  take(id: CarId): Deal {
    if (id === this.current) return 'have';
    this.drive(id);
    return 'ok';
  }
  /** Открыта ли золотая краска. */
  golden: () => boolean = () => false;
  respray(i: number): Deal {
    if (i === S.gold && !this.golden()) return 'poor';
    if (this.paint[this.current] === i || !S.paints[i]) return 'have';
    if (!this.pay(S.paint)) return 'poor';
    this.paint[this.current] = i; this.version++;
    return 'ok';
  }
  /** Своя машина со всеми доработками. */
  get spec(): CarSpec { return tuned(CONFIG.cars[this.current], this.tune[this.current]); }
  /** Цена следующего уровня; null — дальше некуда. */
  next(p: Part): number | null { return CONFIG.tuning.price[p][this.tune[this.current][p]] ?? null; }
  upgrade(p: Part): Deal {
    const price = this.next(p);
    if (price === null) return 'have';
    if (!this.pay(price)) return 'poor';
    this.tune[this.current][p]++; this.drive(this.current);
    return 'ok';
  }
  /** Общая битость своей машины, 0..1. */
  get wear(): number { const d = this.dents[this.current]; return Math.min(1, d[0]! * 0.45 + d[1]! * 0.25 + (d[2]! + d[3]!) * 0.2); }
  /** Сколько стоит ремонт, ₸. share — доля полной цены. Не хватает — берут, сколько есть: без машины никто не останется. */
  bill(share = 1): number { const full = Math.ceil((this.wear * CONFIG.damage.price * share) / 100) * 100; return Math.min(full, Math.floor(this.purse.money)); }
  repair(share = 1): Deal {
    if (this.wear <= 0) return 'have';
    this.pay(this.bill(share)); this.dents[this.current].fill(0); this.version++;
    return 'ok';
  }
  /** Первый уровень закиси всем машинам, у которых её нет. */
  gift(): void { for (const id of CAR_IDS) if (!this.tune[id].nitro) this.tune[id].nitro = 1; this.version++; }
  learn(): Deal {
    if (this.licence) return 'have';
    if (!this.pay(S.licence)) return 'poor';
    this.licence = true; this.version++;
    return 'ok';
  }

  /** Другая машина встаёт ровно туда, где стояла прежняя. */
  private drive(id: CarId): void {
    const { car, pose } = this;
    pose.x = car.pos.x; pose.y = car.pos.y - car.spec.rideHeight; pose.z = car.pos.z; pose.yaw = car.yaw;
    this.current = id;
    car.fit(this.spec); car.dents = this.dents[id]; car.teleport(pose);
    this.version++;
  }
  /** Из сохранения. */
  recall(current: CarId, paint: readonly number[], licence: boolean, tune: readonly number[] = [], hurt: readonly number[] = []): void {
    CAR_IDS.forEach((id, i) => { for (let k = 0; k < 4; k++) this.dents[id][k] = hurt[i * 4 + k] ?? 0; });
    CAR_IDS.forEach((id, i) => PARTS.forEach((p, k) => { this.tune[id][p] = tune[i * PARTS.length + k] ?? 0; }));
    CAR_IDS.forEach((id, i) => { const p = paint[i]; if (p !== undefined && S.paints[p]) this.paint[id] = p; });
    this.licence = licence;
    if (current !== this.current || this.car.spec !== this.spec) this.drive(current); else this.version++;
  }
  /** Новая игра: сразу за рулём. */
  begin(): void { this.take('cab'); }
  reset(): void { Object.assign(this.paint, S.stock); this.recall('cab', [], false); }
}
