import { CONFIG } from '../config';
import { SHOP, VIEW } from '../world/landmarks';
import { CABLE, GONDOLA } from '../world/cableway';
import { WHEEL } from '../world/parkPlan';
import { emptySpot, Route, type Router, type Step } from '../world/route';
import type { Car } from './car';

const STEP = CONFIG.sim.step;
/** Куда можно попросить дорогу из меню. */
export interface Place { id: string; title: string; x: number; z: number; /** С какой стороны подъехать. */ yaw?: number }
const PLACES = (start: { x: number; z: number }): Place[] => [
  { id: 'medeu', title: 'Медеу, старт заезда', x: start.x, z: start.z },
  { id: 'shymbulak', title: 'Шымбулак, стоянка наверху', x: 11110, z: 14796 },
  { id: 'gondola', title: 'Канатка Медеу — Шымбулак', x: GONDOLA.low.x + 80, z: GONDOLA.low.z },
  { id: 'cable', title: 'Канатка на Кок-Тобе', x: CABLE.low.x - 26, z: CABLE.low.z },
  { id: 'view', title: 'Кок-Тобе, наверх на машине', x: VIEW.x, z: VIEW.z },
  { id: 'park', title: 'Кок-Тобе, парк: колесо и горки', x: WHEEL.x - 26, z: WHEEL.z },
  { id: 'esentai', title: 'Река Есентай, набережная', x: -1700, z: 3200 },
  { id: 'terrenkur', title: 'Теренкур, Малая Алматинка', x: 1558, z: 3048 },
  { id: 'sairan', title: 'Озеро Сайран, плотина', x: -6330, z: 1560 },
  { id: 'shop', title: 'Автосалон «Алатау»', x: SHOP.stop.x, z: SHOP.stop.z },
];

/** Навигатор: ведёт к выбранному месту или к воротам испытания. */
export class Guide {
  goal: Place | null = null;
  readonly route = new Route();
  /** Приехали. Интерфейс читает и сбрасывает. */
  arrived = '';
  readonly places: readonly Place[];
  private readonly router: Router;
  private readonly car: Car;
  private readonly here = emptySpot();
  private readonly there = emptySpot();
  private lost = 0;
  private against = 0;
  private readonly p = { x: 0, z: 0 };
  private readonly q = { x: 0, z: 0 };

  private readonly near: number;
  /** near: за сколько метров до места навигатор прощается. */
  constructor(router: Router, car: Car, start: { x: number; z: number }, near = 24) { this.near = near; this.router = router; this.car = car; this.places = PLACES(start); }
  get turn(): Step | null { return this.goal ? this.route.next : null; }
  get wrongWay(): boolean { return this.against > 0.4; }

  /** false: туда не проехать. */
  lead(place: Place): boolean {
    this.goal = place; this.lost = this.against = 0;
    if (this.aim()) return true;
    this.stop();
    return false;
  }
  stop(): void { this.goal = null; this.route.clear(); }

  private aim(): boolean {
    const { router, car, here, there, goal } = this, { core } = router, real = (e: { a: number; b: number }) => core[e.a] === 1 && core[e.b] === 1;
    if (!goal || !router.snap(car.pos.x, car.pos.z, car.yaw, here, real) || !router.snap(goal.x, goal.z, goal.yaw ?? null, there, real)) return false;
    return router.find(here, there, this.route);
  }

  step(driving: boolean): void {
    const { goal, route, car, p, q } = this, { x, z } = car.pos;
    if (!goal || !driving) return;
    route.follow(x, z, car.yaw);
    if (Math.hypot(goal.x - x, goal.z - z) < this.near || route.left < this.near / 2) { this.arrived = goal.title; this.stop(); return; }
    route.at(route.done, p); route.at(Math.min(route.total, route.done + 8), q);
    const dx = q.x - p.x, dz = q.z - p.z;
    this.against = route.left > 25 && dx * Math.sin(car.yaw) + dz * Math.cos(car.yaw) < -0.6 * Math.hypot(dx, dz) ? this.against + STEP : 0;
    this.lost = route.off > 26 ? this.lost + STEP : 0;
    if (this.lost > 1) { this.lost = 0; this.aim(); }
  }
}
