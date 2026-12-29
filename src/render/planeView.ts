import * as THREE from 'three/webgpu';
import { abs, attribute, dFdx, dFdy, float, frontFacing, length, max, min, mix, positionGeometry, normalGeometry, smoothstep, step, texture, uniform, uv, varying, vec2, vec3 } from 'three/tsl';
import type { Plane } from '../sim/plane';
import type { Glows } from './glow';
import { Gauges } from './gauges';
import { gloss } from './gloss';
import { U, type F, type V3 } from './light';
import { HINGE, LEGS, planeParts, SKIN } from './planeShape';

const BLUE = vec3(0.012, 0.16, 0.27), GOLD = vec3(0.72, 0.36, 0.03), WHITE = vec3(0.74, 0.74, 0.72);

/** Расстояние до края остекления: внутри стекла меньше нуля. */
function windows(p: V3, n: V3): F {
  const x = abs(p.x), box = (z0: number, z1: number, y0: number, y1: number): F => max(max(p.z.sub(z1), float(z0).sub(p.z)), max(p.y.sub(y1), float(y0).sub(p.y)));
  const side = step(0.5, abs(n.x)), wall = step(0.47, x);
  // Перед крылом стойка между лобовым стеклом и дверью: линия её наклона.
  const pillar = p.z.add(p.y.sub(0.42).mul(0.86)).sub(0.9).mul(0.76);
  // Передняя дверь повторяет наклон лобового стекла, сзади окно сужается к хвосту.
  const door = max(box(-0.2, 1.0, 0.36, 0.8), pillar), back = box(-1.0, -0.3, 0.38, 0.79), tail = max(box(-1.62, -1.1, 0.4, 0.74), p.y.sub(0.8).sub(p.z.add(1.1).mul(0.62)).mul(0.85));
  const sides = min(min(door, back), tail), front = max(box(0.58, 1.04, 0.5, 0.9), x.sub(0.455)), rear = max(box(-1.5, -1.08, 0.5, 0.95), x.sub(0.37));
  return mix(mix(mix(float(9), rear, step(0.2, n.y)), sides, side), mix(front, door, wall), step(-0.25, p.z)) as F;
}

/** Самолёт «Беркут-2»: высокоплан без настоящей марки. */
export class PlaneView {
  readonly group = new THREE.Group();
  readonly position = new THREE.Vector3();
  readonly quaternion = new THREE.Quaternion();
  private readonly plane: Plane;
  private readonly flaps: THREE.Mesh[] = [];
  private readonly ailerons: THREE.Mesh[] = [];
  private readonly elevator: THREE.Mesh;
  private readonly rudder: THREE.Mesh;
  private readonly prop: THREE.Mesh;
  private readonly disc: THREE.Mesh;
  private readonly legs: THREE.Mesh[] = [];
  private readonly yokes: THREE.Mesh[] = [];
  private readonly panel: THREE.Mesh;
  private readonly gauges = new Gauges('UP-БРК2');
  private readonly burnt = uniform(0);
  private readonly blur = uniform(0);
  private readonly q2 = new THREE.Quaternion();
  private readonly p2 = new THREE.Vector3();
  private readonly m = new THREE.Matrix4();
  private time = 0;

  constructor(plane: Plane, noise: THREE.Texture) {
    this.plane = plane;
    const s = planeParts(), skin = this.skin(noise, false), add = (g: THREE.BufferGeometry, m: THREE.Material, x = 0, y = 0, z = 0) => { const o = new THREE.Mesh(g, m); o.position.set(x, y, z); o.castShadow = o.receiveShadow = true; this.group.add(o); return o; };
    add(s.body, skin); add(s.hull, this.skin(noise, true));
    const glass = add(s.hull, this.glass(noise)); glass.castShadow = false; glass.renderOrder = 5; glass.scale.setScalar(1.001);
    for (const g of s.flap) this.flaps.push(add(g, skin, 0, HINGE.wingY, HINGE.wing));
    for (const g of s.aileron) this.ailerons.push(add(g, skin, 0, HINGE.wingY + 0.06, HINGE.wing));
    this.elevator = add(s.elevator, skin, 0, HINGE.tailY, HINGE.tail); this.rudder = add(s.rudder, skin, 0, 0, HINGE.fin);
    this.prop = add(s.prop, skin, 0, 0, 2.52); add(s.spinner, skin, 0, 0, 2.52);
    [s.noseLeg, s.leg[0]!, s.leg[1]!].forEach((g, i) => this.legs.push(add(g, skin, ...LEGS[i]!)));
    for (const x of [0.27, -0.27]) this.yokes.push(add(s.yoke, skin, x, 0.18, 0.62));
    this.disc = new THREE.Mesh(new THREE.CircleGeometry(0.98, 48), this.discMaterial());
    this.prop.name = 'spin-z'; this.disc.userData.spare = true;
    this.disc.position.z = 2.56; this.disc.renderOrder = 6;
    this.panel = new THREE.Mesh(new THREE.PlaneGeometry(1.0, 0.41).rotateY(Math.PI).translate(0, 0.235, 0.875), this.panelMaterial(noise));
    this.group.add(this.disc, this.panel, ...this.names(noise));
  }

  private skin(noise: THREE.Texture, shell: boolean): THREE.Material {
    const p = varying(positionGeometry) as unknown as V3, n = varying(normalGeometry) as unknown as V3, k = varying(attribute<'float'>('skin', 'float')), is = (v: number): F => step(abs(k.sub(v)), 0.3);
    const px = max(length(dFdx(p)), length(dFdy(p))).max(5e-4), line = (d: F, w: number): F => float(w).sub(abs(d)).div(px).add(0.5).clamp(0, 1).mul(min(float(1), float(w * 2).div(px)));
    // Полоса вдоль борта поднимается к хвосту.
    const mid = p.z.mul(-0.055).sub(0.07).add(smoothstep(-1.4, -5, p.z).mul(0.2)), wide = smoothstep(-5.4, 2.4, p.z).mul(0.1).add(0.03), d = p.y.sub(mid), cut = (v: F): F => v.div(px).add(0.5).clamp(0, 1);
    const band = cut(wide.sub(abs(d))), thin = cut(float(0.016).sub(abs(d.sub(wide).sub(0.05)))), belly = cut(p.y.negate().sub(0.47)).mul(step(-1.6, p.z));
    const hull = mix(mix(mix(WHITE, BLUE, band), GOLD, thin), vec3(0.3, 0.31, 0.32), belly);
    // Концы крыльев цветные, посередине обшивка с рядами стыков.
    const tip = cut(abs(p.x).sub(4.55)).mul(step(p.z, 1)), wing = mix(WHITE, BLUE, tip);
    let seams: F = float(0) as F;
    if (shell) for (const z of [2.12, 1.12, -0.25, -1.75, -2.7, -3.7]) seams = max(seams, line(p.z.sub(z), 0.0035)) as F;
    else for (const x of [0.7, 1.5, 2.3, 3.1, 3.9, 4.7]) seams = max(seams, line(abs(p.x).sub(x), 0.0035).mul(is(SKIN.wing))) as F;
    // Копоть за выхлопом и капоты.
    const soot = shell ? smoothstep(0.35, 0, length(vec2(p.x.sub(0.26), p.y.add(0.62)))).mul(smoothstep(1.6, 1.2, p.z)).mul(smoothstep(-2.6, 0.8, p.z)).mul(0.75) : float(0);
    const steel = is(SKIN.steel), rubber = is(SKIN.rubber), cabin = is(SKIN.cabin), seat = is(SKIN.seat), accent = is(SKIN.accent), dark = is(SKIN.dark);
    let albedo = mix(hull, wing, is(SKIN.wing)) as V3;
    for (const [w, c] of [[steel, vec3(0.45, 0.46, 0.48)], [rubber, vec3(0.022)], [cabin, vec3(0.2, 0.19, 0.17)], [seat, vec3(0.21, 0.12, 0.06)], [accent, BLUE], [dark, vec3(0.06, 0.052, 0.044)]] as const) albedo = mix(albedo, c, w) as V3;
    albedo = albedo.mul(seams.mul(0.55).oneMinus()).mul(soot.oneMinus()) as V3;
    const pane = shell ? windows(p, n) : null;
    if (pane) albedo = mix(albedo, vec3(0.03), smoothstep(0.02, 0.014, pane)) as V3;
    const matt = max(max(rubber, cabin), max(seat, dark.mul(0.7))), inner = shell ? frontFacing.select(float(0), float(1)) : float(0);
    albedo = mix(albedo, vec3(0.62, 0.52, 0.4), inner) as V3;
    const mat = gloss(noise, {
      albedo: mix(albedo, vec3(0.03, 0.027, 0.025), this.burnt.mul(0.88)) as V3, f0: mix(vec3(0.04), vec3(0.4), steel) as V3,
      rough: mix(mix(float(0.42), float(0.3), steel), float(0.85), max(matt, inner)) as F, coat: max(matt, max(steel, inner)).oneMinus().mul(this.burnt.oneMinus()) as F, shade: mix(float(1), float(0.55), max(max(cabin, seat), inner)) as F,
    }, { side: shell ? THREE.DoubleSide : THREE.FrontSide });
    // Стёкла вырезаны, вокруг них чёрный уплотнитель.
    if (pane) mat.maskNode = pane.greaterThan(0) as never;
    return mat;
  }
  private glass(noise: THREE.Texture): THREE.Material {
    const p = varying(positionGeometry) as unknown as V3, n = varying(normalGeometry) as unknown as V3, w = windows(p, n);
    const mat = gloss(noise, { albedo: vec3(0.015, 0.02, 0.022) as unknown as V3, f0: vec3(0.045) as unknown as V3, rough: float(0.05) as F, coat: float(1) as F, shade: float(1) as F, alpha: float(0.2) as F }, { transparent: true, depthWrite: false });
    mat.maskNode = w.lessThan(0.002) as never;
    return mat;
  }
  /** Вращающийся винт глаз видит полупрозрачным кругом с бликом. */
  private discMaterial(): THREE.Material {
    const mat = new THREE.MeshBasicNodeMaterial({ transparent: true, depthWrite: false, side: THREE.DoubleSide }), q = uv().sub(0.5).mul(2), r = length(q), a = THREE.TSL.atan(q.y, q.x).sub(this.blur.mul(3.1));
    const tip = smoothstep(0.9, 0.93, r).mul(smoothstep(1, 0.97, r)), streak = abs(THREE.TSL.sin(a)).pow(18).mul(0.5).add(0.5);
    mat.colorNode = mix(vec3(0.05), GOLD, tip.mul(0.7)).mul(U.sky.mul(0.8).add(U.key.mul(0.25)));
    mat.opacityNode = smoothstep(0.16, 0.24, r).mul(smoothstep(1, 0.98, r)).mul(streak).mul(tip.mul(0.35).add(0.17)).mul(smoothstep(0.25, 0.42, this.turning));
    return mat;
  }
  private readonly turning = uniform(0);

  private panelMaterial(noise: THREE.Texture): THREE.Material {
    const t = texture(this.gauges.texture, vec2(uv().x, uv().y)).rgb as unknown as V3;
    return gloss(noise, { albedo: t.mul(0.95) as V3, f0: vec3(0.03) as unknown as V3, rough: float(0.6) as F, coat: float(0) as F, shade: float(1) as F, emissive: t.mul(mix(U.sky.y.mul(0.5), float(0.16), U.night)) as V3 });
  }

  /** Имя на бортах и крыле. */
  private names(noise: THREE.Texture): THREE.Mesh[] {
    const cv = document.createElement('canvas'), g = cv.getContext('2d')!; cv.width = 512; cv.height = 160;
    g.fillStyle = '#fff'; g.textAlign = 'center'; g.textBaseline = 'middle';
    g.font = 'italic 700 74px "Avenir Next", "Segoe UI", Arial, sans-serif'; g.fillText('Беркут-2', 256, 42); g.font = '700 70px Arial, sans-serif'; g.fillText('UP-БРК2', 256, 120);
    const map = new THREE.CanvasTexture(cv); map.anisotropy = 8;
    const mat = gloss(noise, { albedo: BLUE as unknown as V3, f0: vec3(0.04) as unknown as V3, rough: float(0.4) as F, coat: float(1) as F, shade: float(1) as F, alpha: texture(map, uv()).a as unknown as F }, { transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -4 });
    const label = (w: number, h: number, row: number) => { const q = new THREE.PlaneGeometry(w, h), u = q.getAttribute('uv') as THREE.BufferAttribute; for (let i = 0; i < u.count; i++) u.setY(i, (u.getY(i) + 1 - row) / 2); return q; };
    const out: THREE.Mesh[] = [], put = (q: THREE.BufferGeometry) => { const m = new THREE.Mesh(q, mat); m.renderOrder = 3; m.receiveShadow = true; out.push(m); };
    for (const k of [1, -1]) {
      put(label(0.95, 0.15, 0).rotateY((k * Math.PI) / 2).translate(k * 0.566, 0.27, 0.2 - 0.75));
      put(label(1.25, 0.2, 1).rotateY(k * Math.PI / 2 + k * 0.115).translate(k * 0.335, 0.37, -2.72));
    }
    // Сверху на левом крыле, читается сзади.
    put(label(2.3, 0.56, 1).rotateX(-Math.PI / 2).rotateY(Math.PI).rotateZ(0.022).translate(2.9, 1.115, 0.02));
    return out;
  }

  /** Место пилота: матрица 3×4 строками, начало в тазу. */
  seat(out: Float32Array, position = this.position, quaternion = this.quaternion): void {
    const e = this.m.compose(position, quaternion, ONE).elements, x = 0.27, y = -0.13, z = -0.16;
    for (let r = 0; r < 3; r++) { out[r * 4] = e[r]!; out[r * 4 + 1] = e[r + 4]!; out[r * 4 + 2] = e[r + 8]!; out[r * 4 + 3] = e[r]! * x + e[r + 4]! * y + e[r + 8]! * z + e[r + 12]!; }
  }

  /** cockpit: камера внутри, приборы нужны живыми. zero — высота центра города над морем. */
  update(alpha: number, dt: number, night: number, cockpit: boolean, zero: number, glows: Glows): void {
    const { plane: p, group, position, quaternion } = this;
    this.time += dt;
    position.set(p.prev.x, p.prev.y, p.prev.z).lerp(this.p2.set(p.pos.x, p.pos.y, p.pos.z), alpha);
    quaternion.set(p.prevRot.x, p.prevRot.y, p.prevRot.z, p.prevRot.w).slerp(this.q2.set(p.rot.x, p.rot.y, p.rot.z, p.rot.w), alpha);
    group.position.copy(position); group.quaternion.copy(quaternion);
    if (p.crashed) group.quaternion.multiply(WRECK);
    this.burnt.value += ((p.crashed ? 1 : 0) - this.burnt.value) * (p.crashed ? Math.min(1, dt * 1.5) : 1);
    const { surface: s } = p, flap = p.flapsAt * 0.3;
    // Лево это +X: крен влево поднимает правый элерон задней кромкой вниз.
    for (const f of this.flaps) f.rotation.x = -flap;
    this.ailerons[0]!.rotation.x = s.aileron * 0.32; this.ailerons[1]!.rotation.x = -s.aileron * 0.32;
    this.elevator.rotation.x = s.elevator * 0.4; this.rudder.rotation.y = -s.rudder * 0.42;
    for (const y of this.yokes) { y.rotation.z = -s.aileron * 1.1; y.position.z = 0.62 - s.elevator * 0.08; }
    this.prop.rotation.z -= (p.rpm * 280 + 2 * Math.min(1, p.rpm * 9)) * dt * (p.rpm > 0.3 ? 0.21 : 0.4);
    this.turning.value = p.rpm; this.blur.value = this.time * 1.7;
    // На оборотах глаз видит только круг: лопасть, застывшая от частоты кадров, выглядела бы поломкой.
    this.disc.visible = p.rpm > 0.24; this.prop.visible = p.rpm < 0.42;
    const swing = (1 - p.gear) * (1 - p.gear) * (3 - 2 * (1 - p.gear));
    this.legs.forEach((l, i) => { l.visible = p.gear > 0.02; l.rotation.x = swing * (i ? 1.35 : -1.75); l.position.y = LEGS[i]![1] + p.squash[i]! * 0.8; if (i) l.scale.x = 1 - swing * 0.62; });
    if (cockpit) this.gauges.update(p, zero, dt);
    // Огни: зелёный справа, красный слева, белый на хвосте и вспышки.
    if (!p.crashed) {
      const e = group.matrixWorld; group.updateMatrixWorld();
      const lamp = (x: number, y: number, z: number, size: number, r: number, g: number, b: number, a: number) => { const v = this.p2.set(x, y, z).applyMatrix4(e); glows.add(v.x, v.y, v.z, size, r, g, b, a); };
      const dim = 0.18 + night * 0.6, flash = this.time % 1.3 < 0.06 || (this.time % 1.3 > 0.16 && this.time % 1.3 < 0.2);
      lamp(-5.42, 1.08, 0.12, 0.7, 0.1, 1, 0.35, dim); lamp(5.42, 1.08, 0.12, 0.7, 1, 0.08, 0.05, dim); lamp(0, 0.24, -5.4, 0.5, 1, 1, 1, dim * 0.8);
      if (flash) { lamp(-5.42, 1.08, -0.1, 1.5, 1, 1, 1, 0.5); lamp(5.42, 1.08, -0.1, 1.5, 1, 1, 1, 0.5); }
      if (this.time % 1.1 < 0.12) lamp(0, 1.72, -4.8, 1.6, 1, 0.08, 0.05, 0.7);
      if (p.gear > 0.9 && night > 0.2) lamp(1.9, 0.9, 0.55, 1.4, 1, 0.96, 0.85, 0.7);
    }
  }
}
const ONE = new THREE.Vector3(1, 1, 1), WRECK = new THREE.Quaternion().setFromEuler(new THREE.Euler(0.16, 0.2, 0.2));
