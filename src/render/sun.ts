import * as THREE from 'three/webgpu';
import { float, Fn, If, max, mix, positionWorld, shadow as shadowOf, smoothstep, uniform } from 'three/tsl';
import { CONFIG } from '../config';
import { aboveGround, farSun, type F } from './light';

const C = CONFIG.render.sun;
/** Слой для дальней тени: только дома и деревья, которые не двигаются. */
export const STATIC_LAYER = 1;

/** Невидимый источник, из которого смотрит камера одной карты теней. */
class Caster extends THREE.Object3D {
  readonly target = new THREE.Object3D();
  castShadow = true;
  shadow: THREE.DirectionalLightShadow;
  constructor(s: THREE.DirectionalLightShadow) { super(); this.shadow = s; }
}
type Level = { light: Caster; range: number; reach: { value: number }; centre: { value: THREE.Vector3 }; depth: number; node: THREE.Node; focus: THREE.Vector3; x: number; z: number; dir: THREE.Vector3 };

/**
 * Тень от солнца двух дальностей. Ближняя рисуется каждый кадр и видит всё, дальняя обновляется,
 * когда игрок проехал десятки метров или заметно сдвинулось солнце, и видит только дома с деревьями.
 */
export class SunShadow extends THREE.ShadowBaseNode {
  private readonly levels: Level[];
  private readonly dir = new THREE.Vector3(0, 1, 0);
  private readonly right = new THREE.Vector3();
  private readonly up = new THREE.Vector3();
  private readonly at = new THREE.Vector3();
  private readonly city: boolean;
  /** 1: дальняя тень рисуется, 0: за ближней сразу идёт тень из высот города. */
  private readonly far = uniform(1);

  constructor(light: THREE.DirectionalLight, city: boolean) {
    super(light);
    this.city = city;
    this.levels = [C.near, C.far].map((range, i) => {
      const s = new THREE.DirectionalLight().shadow;
      s.mapSize.setScalar(C.map[i]!);
      Object.assign(s.camera, { left: -range, right: range, top: range, bottom: -range, near: 1, far: C.depth * 2 });
      s.camera.updateProjectionMatrix();
      s.normalBias = i ? 0.34 : 0.045; s.bias = i ? -0.0007 : -0.00022; s.radius = i ? 1.2 : 1.5;
      if (i) { s.autoUpdate = false; s.camera.layers.set(STATIC_LAYER); }
      const caster = new Caster(s);
      return { light: caster, range, reach: uniform(range as number), centre: uniform(new THREE.Vector3()), depth: C.depth, node: shadowOf(caster as unknown as THREE.Light, s) as unknown as THREE.Node, focus: new THREE.Vector3(), x: 1e9, z: 1e9, dir: new THREE.Vector3() };
    });
  }

  /** Куда смотреть: центр ближней тени впереди игрока. */
  aim(x: number, y: number, z: number, dir: THREE.Vector3): void { this.levels[0]!.focus.set(x, y, z); this.dir.copy(dir); }
  /** Дальняя тень ложится на землю впереди. С высоты она накрывает больше: размер карты прежний, меняется только охват. */
  aimFar(x: number, y: number, z: number, high: number): void {
    const l = this.levels[1]!, [a, b] = C.wide, range = high > b[0]! ? b[1]! : high > a[0]! ? (l.range === b[1] && high > b[0]! * 0.85 ? b[1]! : a[1]!) : l.range > C.far && high > a[0]! * 0.8 ? a[1]! : C.far;
    l.focus.set(x, y, z);
    if (range === l.range) return;
    const s = l.light.shadow, k = range / C.far;
    l.range = l.reach.value = range; l.depth = Math.max(C.depth, range * 1.1);
    Object.assign(s.camera, { left: -range, right: range, top: range, bottom: -range, far: l.depth * 2 });
    s.camera.updateProjectionMatrix();
    s.normalBias = 0.34 * k; s.bias = (-0.0007 * k * C.depth) / l.depth;
    this.refresh();
  }
  set wide(on: boolean) { if ((this.far.value === 1) === on) return; this.far.value = on ? 1 : 0; this.refresh(); }
  /** Ближняя тень через кадр: на слабой машине она стоит почти как сама картинка. */
  calm = false;
  /** Кадр для зеркал берёт готовые тени и ничего не перерисовывает. */
  still = false;
  private turn = false;
  /** Дома или деревья рядом изменились: дальнюю тень пора перерисовать. */
  refresh(): void { this.levels[1]!.x = 1e9; }

  private place(l: Level, texel: number): void {
    const { right, up, at, dir } = this, { focus } = l;
    right.set(dir.z, 0, -dir.x);
    if (right.lengthSq() < 1e-6) right.set(1, 0, 0);
    right.normalize(); up.crossVectors(dir, right).normalize();
    // Карта сдвигается целыми точками: края теней не дрожат.
    const a = Math.round(focus.dot(right) / texel) * texel, b = Math.round(focus.dot(up) / texel) * texel, d = focus.dot(dir);
    at.set(0, 0, 0).addScaledVector(right, a).addScaledVector(up, b).addScaledVector(dir, d);
    l.light.position.copy(at).addScaledVector(dir, l.depth);
    l.light.target.position.copy(at);
    l.light.updateMatrixWorld(); l.light.target.updateMatrixWorld();
    l.x = focus.x; l.z = focus.z; l.centre.value.copy(focus); l.dir.copy(dir);
  }

  override updateBefore(): undefined {
    const parent = this.light.parent, [near, far] = this.levels as [Level, Level];
    for (const l of this.levels) if (parent && !l.light.parent) parent.add(l.light.target, l.light);
    const s = near.light.shadow;
    if (this.still) { s.autoUpdate = s.needsUpdate = false; return undefined; }
    this.turn = !this.turn;
    s.autoUpdate = !this.calm;
    if (!this.calm || this.turn) { this.place(near, (near.range * 2) / s.mapSize.x); s.needsUpdate = true; }
    if (this.far.value === 1 && (Math.hypot(far.focus.x - far.x, far.focus.z - far.z) > (C.move * far.range) / C.far || far.dir.distanceToSquared(this.dir) > C.turn * C.turn)) {
      this.place(far, (far.range * 2) / far.light.shadow.mapSize.x);
      far.light.shadow.needsUpdate = true;
    }
    return undefined;
  }

  // Камеры теней должны встать на место раньше, чем карты нарисуются.
  override build(builder: THREE.NodeBuilder, output?: string | THREE.Node | null): THREE.Node | string | null {
    (builder as unknown as { addSequentialNode(n: THREE.Node): void }).addSequentialNode(this);
    return super.build(builder, output);
  }

  override setup(builder: THREE.NodeBuilder): THREE.Node {
    const [near, far] = this.levels as [Level, Level];
    // Дальше второй карты тень берётся из высот города: её знает только городская карта.
    const beyond = (builder.material as THREE.Material & { farSunNode?: F }).farSunNode ?? (this.city ? farSun(aboveGround()) : float(1));
    return Fn(() => {
      this.setupShadowPosition(builder as unknown as Parameters<THREE.ShadowBaseNode['setupShadowPosition']>[0]);
      const reach = (l: Level) => l.reach as unknown as F, from = (l: Level) => positionWorld.sub(l.centre as unknown as THREE.Node<'vec3'>).length(), lit = float(1).toVar();
      const edge = smoothstep(near.range * 0.76, near.range * 0.94, from(near)).toVar(), end = smoothstep(reach(far).mul(0.78), reach(far).mul(0.96), from(far)).toVar();
      If(edge.lessThan(1), () => { lit.assign(near.node as unknown as F); });
      If(edge.greaterThan(0), () => {
        const on = this.far as unknown as F, other = float(1).toVar(), k = max(end, on.oneMinus()).toVar();
        If(k.lessThan(1), () => { other.assign(far.node as unknown as F); });
        If(k.greaterThan(0), () => { other.assign(mix(other, beyond, k)); });
        lit.assign(mix(lit, other, edge));
      });
      return lit;
    })() as unknown as THREE.Node;
  }

  override dispose(): void {
    for (const l of this.levels) { l.light.parent?.remove(l.light, l.light.target); l.light.shadow.dispose(); }
    super.dispose();
  }
}
