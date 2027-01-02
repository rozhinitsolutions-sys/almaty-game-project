import * as THREE from 'three/webgpu';
import { CONFIG } from '../config';
import { DARK, FALL, FOOT, type Friend, HELI, HIGH, PLANE, CAR, type Friends, unpackDents } from '../sim/friends';
import { wrapAngle } from '../world/math';
import type { PackedMesh } from '../world/models';
import { CarView } from './carView';
import type { CrowdView, Guest } from './crowdView';
import type { Glows } from './glow';
import type { HeliView } from './heliView';
import type { PlaneView } from './planeView';
import type { ChuteView } from './chuteView';
import type { StreetLight } from './streetLight';

interface Body { friend: Friend; car: CarView | null; /** Кузов, материалы которого уже собраны. */ ready: string; wants: string; guest: Guest; craft: THREE.Group | null; kind: number }
const FAR = 700;

/** Друзья на экране: их машины, они сами и то, на чём они летят. */
export class FriendsView {
  readonly group = new THREE.Group();
  private readonly bodies: Body[];
  private readonly models: Map<string, PackedMesh>;
  private readonly noise: THREE.Texture;
  private readonly craft: { plane: PlaneView | null; heli: HeliView | null; chute: ChuteView | null };
  private readonly compile: (g: THREE.Object3D) => Promise<unknown>;
  private show: Map<string, PackedMesh> | null = null;
  private readonly p = new THREE.Vector3();
  private readonly q = new THREE.Quaternion();
  private readonly q2 = new THREE.Quaternion();

  constructor(friends: Friends, models: Map<string, PackedMesh>, noise: THREE.Texture, crowd: CrowdView, craft: { plane: PlaneView | null; heli: HeliView | null; chute: ChuteView | null }, compile: (g: THREE.Object3D) => Promise<unknown>) {
    this.models = models; this.noise = noise; this.craft = craft; this.compile = compile;
    this.bodies = friends.list.map((friend, i) => ({ friend, car: null, ready: '', wants: '', guest: crowd.guests[i]!, craft: null, kind: -1 }));
  }

  /** Подробный спорткар загрузился. */
  lend(models: Map<string, PackedMesh>): void { this.show = models; for (const b of this.bodies) if (b.car) { b.car.lend(models); if (b.ready === 'coupe') b.ready = ''; } }

  /** Кузов друга собирается в стороне и появляется готовым: без рывка у нас. */
  private dress(b: Body, shape: string): void {
    if (b.wants === shape) return;
    b.wants = shape;
    if (!b.car) { b.car = new CarView(b.friend.car, this.models, this.noise); b.car.hero = true; if (this.show) b.car.lend(this.show); }
    const { group } = b.car, what = group.parent ? b.car.outfit(shape) : group;
    void this.compile(what).catch(() => undefined).then(() => { this.group.add(group); if (b.wants === shape) b.ready = shape; });
  }
  /** Самолёт, вертолёт или купол: копия своих, материалы общие. */
  private lift(b: Body, kind: number): THREE.Group | null {
    if (b.kind === kind) return b.craft;
    if (b.craft) this.group.remove(b.craft);
    b.kind = kind;
    const from = kind === PLANE ? this.craft.plane?.group : kind === HELI ? this.craft.heli?.group : kind === FALL ? this.craft.chute?.group : null;
    b.craft = from ? from.clone() : null;
    if (b.craft) {
      b.craft.traverse((o) => { o.visible = o.userData.spare !== true; });
      this.group.add(b.craft);
    }
    return b.craft;
  }

  /** Машина друга на экране, если она уже собрана. */
  carOf(f: Friend): CarView | null { const b = this.bodies[f.slot]!; return b.car && b.ready === f.car.spec.look.shape ? b.car : null; }

  /** own, me: наша машина и когда мы вошли — друзья могут сидеть и у нас. */
  update(alpha: number, dt: number, night: number, eye: THREE.Vector3, glows: Glows, light: StreetLight | null, own: CarView, me: number, friends: Friends): void {
    for (const b of this.bodies) {
      const { friend: f, guest: g } = b;
      g.on = false;
      if (!f.on) { if (b.car) b.car.group.visible = false; if (b.craft) b.craft.visible = false; continue; }
      const { state: s, car } = f, { shape } = car.spec.look, near = Math.hypot(car.pos.x - eye.x, car.pos.z - eye.z) < FAR;
      if (near) this.dress(b, shape);
      g.hero = s.woman ? 'woman' : 'man'; g.wear = s.wear ?? 0;
      const seen = near && b.ready === shape && b.car !== null, inside = f.mode === CAR;
      if (b.car) {
        b.car.group.visible = seen;
        if (seen) {
          b.car.color(s.paint); unpackDents(s.hurt ?? 0, car.dents);
          b.car.update(alpha, dt, !inside || s.flags & DARK ? 0 : s.flags & HIGH ? 2 : night > 0.25 ? 1 : 0, !inside, glows, light);
          b.car.door(!inside, dt);
        }
      }
      if (f.riding) { this.lift(b, -1); continue; }
      const { now, was } = f;
      g.x = was[0]! + (now[0]! - was[0]!) * alpha; g.y = was[1]! + (now[1]! - was[1]!) * alpha; g.z = was[2]! + (now[2]! - was[2]!) * alpha;
      const far = inside ? !seen : Math.hypot(g.x - eye.x, g.z - eye.z) > (f.mode === FOOT ? 400 : 3000);
      const craft = f.mode === FOOT || inside ? this.lift(b, -1) : this.lift(b, f.mode);
      if (craft) craft.visible = !far;
      if (far) continue;
      g.on = true; g.steer = 0; g.calm = false;
      if (inside) { g.kind = 'seat'; g.steer = car.steerAngle / car.spec.steer.maxAngle; b.car!.driverSeat(g.seat, g.sitting); continue; }
      if (f.mode === PLANE || f.mode === HELI) {
        this.p.set(g.x, g.y, g.z); this.q.set(was[3]!, was[4]!, was[5]!, was[6]!).slerp(this.q2.set(now[3]!, now[4]!, now[5]!, now[6]!), alpha);
        craft!.position.copy(this.p); craft!.quaternion.copy(this.q);
        const spin = now[7]! * dt, a = craft!.getObjectByName('spin-y'), c = craft!.getObjectByName('spin-x'), d = craft!.getObjectByName('spin-z');
        if (a) a.rotation.y += spin * 21; if (c) c.rotation.x += spin * 31; if (d) d.rotation.z -= spin * 47;
        g.kind = 'seat'; (f.mode === PLANE ? this.craft.plane! : this.craft.heli!).seat(g.seat, this.p, this.q);
        const l = this.p.set(0, 0.6, -5).applyQuaternion(this.q).add(craft!.position); glows.add(l.x, l.y, l.z, 1.1, 1, 0.1, 0.06, 0.25 + night * 0.6);
        continue;
      }
      g.yaw = was[3]! + wrapAngle(now[3]! - was[3]!) * alpha;
      const mix = (o: number): number => was[o]! + (now[o]! - was[o]!) * alpha;
      if (f.mode === FALL) {
        const o = mix(4), open = o * o * (3 - 2 * o);
        g.kind = 'sky'; g.sky.open = open; g.sky.dive = mix(5) * (1 - open); g.sky.bank = mix(6); g.sky.swing = mix(7); g.sky.brake = 0;
        if (craft) { craft.visible = o > 0.02; craft.position.set(g.x, g.y + 1.32, g.z); craft.rotation.set(-mix(7) * open, g.yaw, -mix(6) * open, 'YXZ'); craft.scale.set(0.09 + 0.91 * open ** 1.6, 0.45 + 0.55 * Math.min(1, o * 2.2), 0.16 + 0.84 * open); }
        continue;
      }
      g.kind = 'walk'; g.ride = f.state.ride === 1 || f.state.ride === 2 ? f.state.ride : 0; g.gait = mix(4); g.speed = now[5]!; g.fall = mix(6); g.air = mix(7);
    }
    // Пассажиры: после всех машин, чтобы сидеть в уже сдвинутых.
    for (const { friend: f, guest: g } of this.bodies) {
      if (!f.on || !f.riding) continue;
      const { host, seat } = f.state, driver = host === me ? null : friends.driver(host), car = host === me ? own : driver ? this.carOf(driver) : null;
      if (!car || !car.group.visible) continue;
      g.on = true; g.kind = 'seat'; g.steer = 0; g.calm = true; car.pew(seat, g.seat, g.sitting);
    }
  }
}
/** Высота подписи над другом, м. */
export const tagUp = (mode: number, roof: number): number => (mode === CAR ? roof - 0.1 : mode === FOOT ? CONFIG.walker.height + 0.35 : mode === FALL ? 2.2 : 2.6);
