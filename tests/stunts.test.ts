import { describe, expect, it } from 'vitest';
import { CONFIG } from '../src/config';
import { Driver, levelOf, xpAt } from '../src/sim/driver';
import { Stunts } from '../src/sim/stunts';
import { DRIVE } from '../src/sim/traffic';
import { Wallet } from '../src/sim/wallet';

const S = CONFIG.stunts;
/** Машина на прямой, которая едет на север потока по +Z, и соседи по дороге. */
function world() {
  const car = { pos: { x: 0, y: 0, z: 0 }, spec: { halfSize: { x: 0.87 } }, yaw: 0, grounded: true, driftAngle: 0, vx: 10, speed: 10, impact: 0, hit: 0, throttle: 1, reversing: false, push: 0 };
  const other = { id: 3, on: true, x: 2.3, y: 0, z: 12, yaw: 0, v: 8, wide: 0.87, half: 2.2, mode: DRIVE as number };
  const wallet = new Wallet(), s = new Stunts(car as never, wallet, [other as never]);
  const go = (n: number, free = true): void => { for (let i = 0; i < n; i++) { s.step(false, 0, true, free); car.pos.z += car.vx * CONFIG.sim.step; other.z += other.v * CONFIG.sim.step; } };
  return { car, other, wallet, s, go };
}

describe('серия трюков', () => {
  it('занос копит очки, спокойная езда превращает их в деньги один раз', () => {
    const { car, wallet, s, go } = world(); car.vx = car.speed = 14; car.driftAngle = 0.6;
    go(180); expect(s.points).toBeGreaterThan(80); expect(wallet.money).toBe(0);
    car.driftAngle = 0; car.vx = 10; go(Math.ceil(S.calm * 60) - 5); expect(wallet.money).toBe(0);
    go(10); expect(s.prize!.drift).toBeGreaterThan(80); expect(wallet.money).toBe(s.prize!.money); expect(s.on).toBe(false);
    go(300); expect(wallet.money).toBe(s.prize!.money);
  });
  it('удар сжигает серию, денег нет', () => {
    const { car, wallet, s, go } = world(); car.driftAngle = 0.6; car.vx = car.speed = 14; go(180);
    const had = s.total; car.hit = 5; go(1); expect(s.burnt).toBe(had); expect(s.points).toBe(0);
    car.hit = 0; car.driftAngle = 0; go(600); expect(wallet.money).toBe(0);
  });
  it('обгон впритирку считается один раз и поднимает множитель', () => {
    const { car, s, go } = world(); car.vx = car.speed = 20;
    go(120); expect(s.passed).toBe(0); expect(s.last).toBe('pass'); expect(s.mult).toBe(2); expect(s.points).toBeGreaterThanOrEqual(S.pass.points);
    const was = s.points; go(30); expect(s.points).toBe(was);
  });
  it('далеко, медленно и стоящие машины обгоном впритирку не считаются', () => {
    for (const f of [(w: ReturnType<typeof world>) => { w.other.x = 4.4; }, (w: ReturnType<typeof world>) => { w.other.v = 17; }, (w: ReturnType<typeof world>) => { w.other.mode = -1; }]) {
      const w = world(); w.car.vx = w.car.speed = 20; f(w); w.go(300); expect(w.s.points).toBe(0);
    }
  });
  it('встречная машина впритирку стоит дороже попутной', () => {
    const a = world(), b = world(); for (const w of [a, b]) w.car.vx = w.car.speed = 20;
    b.other.yaw = Math.PI; b.other.z = 24; b.other.v = 8;
    a.go(120); for (let i = 0; i < 90; i++) { b.go(1); b.other.z -= 16 * CONFIG.sim.step; }
    expect(b.s.points).toBeCloseTo(a.s.points * 1.5, 5);
  });
  it('в гонке серия не копится, но занос для испытаний виден', () => {
    const { car, s, go } = world(); car.driftAngle = 0.6; car.vx = car.speed = 14; go(60, false);
    expect(s.points).toBe(0); expect(s.slid).toBeGreaterThan(0);
  });
  it('выше потолка множитель не растёт, за раз больше предела не платят', () => {
    const { car, wallet, s, go } = world(); s.points = 1e5; s.steps = 99; s.left = 0.01; car.vx = 5; go(5);
    expect(s.prize!.mult).toBe(S.mult); expect(wallet.money).toBe(S.most);
  });
});

describe('уровень водителя', () => {
  it('уровни растут всё медленнее, за каждый новый платят один раз', () => {
    expect(levelOf(0)).toBe(1);
    for (let n = 2; n < 20; n++) { expect(levelOf(xpAt(n))).toBe(n); expect(levelOf(xpAt(n) - 1)).toBe(n - 1); expect(xpAt(n + 1) - xpAt(n)).toBeGreaterThan(xpAt(n) - xpAt(n - 1)); }
    const wallet = new Wallet(), d = new Driver(wallet); let gifts = 0; d.gift = () => { gifts++; };
    d.add(xpAt(4)); expect(d.level).toBe(4); expect(gifts).toBe(1); expect(d.news.length).toBe(3); expect(wallet.money).toBe(CONFIG.driver.pay * (2 + 3 + 4));
    d.recall(xpAt(7)); expect(d.level).toBe(7); expect(gifts).toBe(1); expect(wallet.money).toBe(CONFIG.driver.pay * 9);
  });
});
