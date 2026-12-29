import * as THREE from 'three/webgpu';
import { abs, attribute, dFdx, dFdy, float, frontFacing, length, max, min, mix, positionGeometry, smoothstep, step, texture, uniform, uv, varying, vec2, vec3 } from 'three/tsl';
import { CONFIG } from '../config';
import type { Heli } from '../sim/heli';
import type { City } from '../world/city';
import { Gauges } from './gauges';
import type { Glows } from './glow';
import { gloss } from './gloss';
import { heliParts, HUB, TAIL, TAIL_R } from './heliShape';
import { U, type F, type V3 } from './light';
import { SKIN } from './planeShape';

const NAVY = vec3(0.012, 0.03, 0.062), SUN = vec3(0.82, 0.3, 0.02), PALE = vec3(0.7, 0.7, 0.68), NAME = 'UP-КРЛ4', { pad: PAD } = CONFIG.heli;

/** Расстояние до края остекления: внутри стекла меньше нуля. */
function windows(p: V3): F {
  const x = abs(p.x), pillar = p.z.add(p.y.mul(0.42)).sub(1.3);
  const front = max(max(float(0.045).sub(pillar), float(-0.02).sub(p.y)), max(p.y.sub(0.8), float(0.022).sub(x)));
  const door = max(max(pillar.add(0.045), float(0.4).sub(p.z)), max(max(float(0.02).sub(p.y), p.y.sub(0.76)), float(0.5).sub(x)));
  const rear = max(max(p.z.sub(0.28), float(-0.82).sub(p.z)), max(max(float(0.06).sub(p.y), p.y.sub(0.76)), float(0.5).sub(x)));
  const chin = max(max(float(1.55).sub(p.z), float(-0.54).sub(p.y)), max(max(p.y.add(0.2), float(0.1).sub(x)), p.z.sub(2.2)));
  return min(min(front, door), min(rear, chin)) as F;
}

/** Место двери лётчика на правом борту: меньше нуля внутри. */
function doorway(p: V3): F {
  return max(max(max(float(0.335).sub(p.z), p.z.add(p.y.mul(0.42)).sub(1.36)), max(float(-0.6).sub(p.y), p.y.sub(0.84))), p.x.add(0.4)) as F;
}
/** Вертолёт «Карлыгаш-4»: лёгкая машина без настоящей марки. Здесь же его площадка у Арбата. */
export class HeliView {
  readonly group = new THREE.Group();
  readonly ground = new THREE.Group();
  readonly position = new THREE.Vector3();
  readonly quaternion = new THREE.Quaternion();
  private readonly heli: Heli;
  private readonly rotor: THREE.Mesh;
  private readonly tail: THREE.Mesh;
  private readonly disc: THREE.Mesh;
  private readonly tailDisc: THREE.Mesh;
  private readonly sticks: THREE.Mesh[] = [];
  private readonly sock: THREE.Mesh;
  private readonly gauges = new Gauges(NAME);
  private readonly burnt = uniform(0);
  private readonly blur = uniform(0);
  private readonly turning = uniform(0);
  private readonly q2 = new THREE.Quaternion();
  private readonly p2 = new THREE.Vector3();
  private readonly m = new THREE.Matrix4();
  private readonly padY: number;
  private time = 0;
  /** Дверь лётчика: створка, вынута ли она из борта, сколько секунд назад её дёрнули. */
  private readonly leaf = new THREE.Group();
  private readonly gate = uniform(0);
  private pulse = 9;
  private away: boolean | null = null;
  private readonly crate: THREE.Mesh;
  private readonly shaft: THREE.Mesh;
  private readonly aim = new THREE.Vector3(0, -0.6, 0.8);
  private readonly want = new THREE.Vector3();
  private readonly back = new THREE.Quaternion();

  constructor(heli: Heli, model: City, noise: THREE.Texture) {
    this.heli = heli;
    const s = heliParts(), skin = this.skin(noise, false), add = (g: THREE.BufferGeometry, m: THREE.Material, x = 0, y = 0, z = 0) => { const o = new THREE.Mesh(g, m); o.position.set(x, y, z); o.castShadow = o.receiveShadow = true; this.group.add(o); return o; };
    add(s.body, skin); add(s.hull, this.skin(noise, true));
    const wing = add(s.hull, this.skin(noise, true, true)), pane = add(s.hull, this.glass(noise, true)); pane.castShadow = false; pane.renderOrder = 5; this.leaf.add(wing, pane); this.leaf.visible = false; this.group.add(this.leaf);
    const glass = add(s.hull, this.glass(noise)); glass.castShadow = false; glass.renderOrder = 5; glass.scale.setScalar(1.001);
    this.rotor = add(s.rotor, skin, ...HUB); this.tail = add(s.tail, skin, ...TAIL);
    for (const x of [0.36, -0.36]) this.sticks.push(add(s.stick, skin, x, -0.54, 1.2));
    this.disc = new THREE.Mesh(new THREE.CircleGeometry(CONFIG.heli.rotor, 64).rotateX(-Math.PI / 2), this.discMaterial(3)); this.disc.position.set(...HUB); this.disc.position.y += 0.02;
    this.tailDisc = new THREE.Mesh(new THREE.CircleGeometry(TAIL_R, 40).rotateY(Math.PI / 2), this.discMaterial(2)); this.tailDisc.position.set(...TAIL);
    this.rotor.name = 'spin-y'; this.tail.name = 'spin-x'; this.leaf.userData.spare = this.disc.userData.spare = this.tailDisc.userData.spare = true;
    this.disc.renderOrder = this.tailDisc.renderOrder = 6;
    const panel = new THREE.Mesh(new THREE.PlaneGeometry(0.82, 0.336).rotateY(Math.PI).rotateX(0.2).translate(-0.14, 0.115, 1.585), this.panelMaterial(noise));
    this.group.add(this.disc, this.tailDisc, panel, ...this.names(noise));
    this.crate = add(crateGeometry().scale(0.92, 0.92, 0.92), crateMaterial(noise), 0, -0.52, -0.55); this.crate.visible = false; this.crate.userData.spare = true;
    // Видимый луч прожектора: пыль в воздухе ночью.
    const beam = new THREE.MeshBasicNodeMaterial({ transparent: true, depthWrite: false, side: THREE.DoubleSide, blending: THREE.AdditiveBlending, fog: false }), along = varying(positionGeometry).z.div(BEAM), look = THREE.TSL.normalize(THREE.TSL.cameraPosition.sub(THREE.TSL.positionWorld)), rim = abs(THREE.TSL.dot(THREE.TSL.normalize(THREE.TSL.normalWorld), look));
    beam.colorNode = vec3(1, 0.96, 0.86).mul(U.spot).mul(0.035).mul(along.oneMinus().pow(1.6)).mul(rim.pow(1.7)).mul(smoothstep(0, 0.03, along)); beam.opacityNode = float(1);
    this.shaft = new THREE.Mesh(new THREE.CylinderGeometry(BEAM * 0.19, 0.07, BEAM, 40, 1, true).translate(0, BEAM / 2, 0).rotateX(Math.PI / 2), beam); this.shaft.position.set(...LAMP); this.shaft.renderOrder = 7; this.group.add(this.shaft);

    this.padY = model.heightAt(PAD.x, PAD.z);
    this.ground.add(this.pad(model, noise));
    // Ветроуказатель: по нему видно, где площадка, ещё издалека.
    const paint = new THREE.CylinderGeometry(0.05, 0.07, 5.4, 10).translate(0, 2.7, 0), pole = new THREE.Mesh(paint, gloss(noise, { albedo: vec3(0.6) as unknown as V3, f0: vec3(0.04) as unknown as V3, rough: float(0.5) as F, coat: float(0) as F, shade: float(1) as F }));
    const bands = step(0.5, varying(uv()).y.mul(2.5).fract()), cloth = gloss(noise, { albedo: mix(vec3(0.75), vec3(0.78, 0.13, 0.015), bands) as V3, f0: vec3(0.02) as unknown as V3, rough: float(0.95) as F, coat: float(0) as F, shade: float(1) as F }, { side: THREE.DoubleSide });
    this.sock = new THREE.Mesh(new THREE.CylinderGeometry(0.17, 0.32, 1.9, 16, 5, true).translate(0, 0.95, 0).rotateX(Math.PI / 2), cloth);
    const px = PAD.x - 9.6, pz = PAD.z - 3, py = model.heightAt(px, pz);
    pole.position.set(px, py, pz); this.sock.position.set(px, py + 5.2, pz);
    for (const o of [pole, this.sock]) { o.castShadow = o.receiveShadow = true; this.ground.add(o); }
  }

  /** Разметка площадки лежит по земле: круг, буква и светлая кайма. */
  private pad(model: City, noise: THREE.Texture): THREE.Mesh {
    const N = 16, R = PAD.r, g = new THREE.PlaneGeometry(R * 2, R * 2, N, N).rotateX(-Math.PI / 2), at = g.getAttribute('position') as THREE.BufferAttribute;
    for (let i = 0; i < at.count; i++) at.setY(i, model.topAt(PAD.x + at.getX(i), PAD.z + at.getZ(i)) + 0.02);
    g.computeVertexNormals();
    const q = varying(uv()).sub(0.5).mul(R * 2), r = length(q), px = max(length(dFdx(q)), length(dFdy(q))).max(1e-3), cut = (d: F): F => d.div(px).add(0.5).clamp(0, 1) as F, x = abs(q.x), y = abs(q.y);
    const ring = cut(float(0.16).sub(abs(r.sub(R - 1.3))) as F), letter = max(cut(min(float(0.24).sub(abs(x.sub(1.15))), float(1.9).sub(y)) as F), cut(min(float(0.22).sub(y), float(1.2).sub(x)) as F)), edge = cut(float(0.1).sub(abs(r.sub(R - 0.25))) as F);
    const grain = texture(noise, q.mul(0.21)).r, worn = smoothstep(0.18, 0.5, grain).mul(0.35).add(0.65), base = mix(vec3(0.075, 0.08, 0.085), vec3(0.11, 0.113, 0.115), grain);
    const albedo = mix(mix(base, vec3(0.62), max(ring, letter).mul(worn)), vec3(0.72, 0.4, 0.03), edge.mul(worn)) as V3;
    const mat = gloss(noise, { albedo, f0: vec3(0.04) as unknown as V3, rough: float(0.82) as F, coat: float(0) as F, shade: float(1) as F, alpha: cut(float(R - 0.05).sub(r) as F) }, { transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -3, polygonOffsetUnits: -3 });
    const o = new THREE.Mesh(g, mat); o.position.set(PAD.x, 0, PAD.z); o.receiveShadow = true; o.renderOrder = 2;
    return o;
  }

  private skin(noise: THREE.Texture, shell: boolean, leaf = false): THREE.Material {
    const p = varying(positionGeometry) as unknown as V3, k = varying(attribute<'float'>('skin', 'float')), is = (v: number): F => step(abs(k.sub(v)), 0.3);
    const px = max(length(dFdx(p)), length(dFdy(p))).max(5e-4), cut = (v: F): F => v.div(px).add(0.5).clamp(0, 1), line = (d: F, w: number): F => float(w).sub(abs(d)).div(px).add(0.5).clamp(0, 1).mul(min(float(1), float(w * 2).div(px)));
    // Тёмно-синий борт, светлый верх и янтарная волна от носа к хвосту.
    const wave = p.z.mul(-0.075).add(smoothstep(0.6, -3.2, p.z).mul(0.36)).sub(0.2), d = p.y.sub(wave), band = cut(smoothstep(2.5, 0.2, p.z).mul(0.075).add(0.02).sub(abs(d)) as F), top = cut(d.sub(0.02) as F);
    const hull = mix(mix(NAVY, PALE, top), SUN, band);
    let seams: F = float(0) as F;
    if (shell) {
      // Двери: контур с ручками, дальше стыки балки.
      const x = step(0.45, abs(p.x)), pillar = p.z.add(p.y.mul(0.42)).sub(1.36), door = (z0: F, z1: F): F => max(max(z0.sub(p.z), p.z.sub(z1)), max(float(-0.6).sub(p.y), p.y.sub(0.84)).max(-0.5)) as F;
      const a = max(max(float(0.335).sub(p.z), pillar), max(float(-0.6).sub(p.y), p.y.sub(0.84))) as F, b = door(float(-0.9) as F, float(0.305) as F);
      seams = max(line(a, 0.005), line(b, 0.005)).mul(x) as F;
      for (const z of [-1.55, -2.7, -3.9, -5.1]) seams = max(seams, line(p.z.sub(z), 0.0035)) as F;
      for (const z of [0.46, -0.76]) seams = max(seams, cut(max(abs(p.z.sub(z)).sub(0.06), abs(p.y.add(0.12)).sub(0.014)).negate() as F).mul(x)) as F;
    }
    const steel = is(SKIN.steel), cabin = is(SKIN.cabin), seat = is(SKIN.seat), accent = is(SKIN.accent), dark = is(SKIN.dark);
    let albedo = hull as V3;
    for (const [w, c] of [[steel, vec3(0.42, 0.43, 0.45)], [cabin, vec3(0.13, 0.13, 0.135)], [seat, vec3(0.16, 0.075, 0.035)], [accent, SUN], [dark, vec3(0.03, 0.031, 0.034)]] as const) albedo = mix(albedo, c, w) as V3;
    albedo = albedo.mul(seams.mul(0.7).oneMinus()) as V3;
    // Копоть за выхлопом.
    albedo = albedo.mul(smoothstep(0.5, 0.1, abs(p.x)).mul(smoothstep(-2.0, -2.5, p.z)).mul(smoothstep(-4.6, -2.6, p.z)).mul(smoothstep(0.5, 0.75, p.y)).mul(shell ? 0.5 : 0).oneMinus()) as V3;
    const pane = shell ? windows(p) : null;
    if (pane) albedo = mix(albedo, vec3(0.02), smoothstep(0.022, 0.015, pane)) as V3;
    const matt = max(max(cabin, seat), dark.mul(0.7)), inner = shell ? frontFacing.select(float(0), float(1)) : float(0);
    albedo = mix(albedo, vec3(0.2, 0.2, 0.205), inner) as V3;
    const mat = gloss(noise, {
      albedo: mix(albedo, vec3(0.03, 0.027, 0.025), this.burnt.mul(0.88)) as V3, f0: mix(vec3(0.04), vec3(0.4), steel) as V3,
      rough: mix(mix(float(0.32), float(0.3), steel), float(0.85), max(matt, inner)) as F, coat: max(matt, max(steel, inner)).oneMinus().mul(this.burnt.oneMinus()) as F, shade: mix(float(1), float(0.55), max(max(cabin, seat), inner)) as F,
    }, { side: shell ? THREE.DoubleSide : THREE.FrontSide });
    if (pane) { const door = step(doorway(p), 0); mat.maskNode = step(0.0001, pane).mul(leaf ? door : door.mul(this.gate).oneMinus()).greaterThan(0.5) as never; }
    return mat;
  }
  private glass(noise: THREE.Texture, leaf = false): THREE.Material {
    const p = varying(positionGeometry) as unknown as V3, w = windows(p), door = step(doorway(p), 0);
    const mat = gloss(noise, { albedo: vec3(0.015, 0.02, 0.022) as unknown as V3, f0: vec3(0.045) as unknown as V3, rough: float(0.05) as F, coat: float(1) as F, shade: float(1) as F, alpha: float(0.2) as F }, { transparent: true, depthWrite: false });
    mat.maskNode = step(w, 0.002).mul(leaf ? door : door.mul(this.gate).oneMinus()).greaterThan(0.5) as never;
    return mat;
  }
  /** Вращающийся винт глаз видит полупрозрачным кругом. */
  private discMaterial(blades: number): THREE.Material {
    const mat = new THREE.MeshBasicNodeMaterial({ transparent: true, depthWrite: false, side: THREE.DoubleSide }), q = uv().sub(0.5).mul(2), r = length(q), a = THREE.TSL.atan(q.y, q.x).sub(this.blur.mul(2.3));
    const tip = smoothstep(0.94, 0.955, r).mul(smoothstep(1, 0.985, r)), streak = abs(THREE.TSL.sin(a.mul(blades / 2))).pow(14).mul(0.6).add(0.4);
    mat.colorNode = mix(vec3(0.045), SUN, tip.mul(0.6)).mul(U.sky.mul(0.8).add(U.key.mul(0.25)));
    mat.opacityNode = smoothstep(0.05, 0.1, r).mul(smoothstep(1, 0.99, r)).mul(streak).mul(tip.mul(0.3).add(0.24)).mul(smoothstep(0.3, 0.55, this.turning));
    return mat;
  }
  private panelMaterial(noise: THREE.Texture): THREE.Material {
    const t = texture(this.gauges.texture, vec2(uv().x, uv().y)).rgb as unknown as V3;
    return gloss(noise, { albedo: t.mul(0.95) as V3, f0: vec3(0.03) as unknown as V3, rough: float(0.6) as F, coat: float(0) as F, shade: float(1) as F, emissive: t.mul(mix(U.sky.y.mul(0.5), float(0.16), U.night)) as V3 });
  }
  /** Номер на балке и имя на дверях. */
  private names(noise: THREE.Texture): THREE.Mesh[] {
    const cv = document.createElement('canvas'), g = cv.getContext('2d')!; cv.width = 512; cv.height = 160;
    g.fillStyle = '#fff'; g.textAlign = 'center'; g.textBaseline = 'middle';
    g.font = 'italic 700 66px "Avenir Next", "Segoe UI", Arial, sans-serif'; g.fillText('Карлыгаш-4', 256, 42); g.font = '700 74px Arial, sans-serif'; g.fillText(NAME, 256, 120);
    const map = new THREE.CanvasTexture(cv); map.anisotropy = 8;
    const ink = (albedo: V3) => gloss(noise, { albedo, f0: vec3(0.04) as unknown as V3, rough: float(0.4) as F, coat: float(1) as F, shade: float(1) as F, alpha: texture(map, uv()).a as unknown as F }, { transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 });
    const label = (w: number, h: number, row: number) => { const q = new THREE.PlaneGeometry(w, h), u = q.getAttribute('uv') as THREE.BufferAttribute; for (let i = 0; i < u.count; i++) u.setY(i, (u.getY(i) + 1 - row) / 2); return q; };
    const out: THREE.Mesh[] = [], light = ink(PALE as unknown as V3), navy = ink(NAVY as unknown as V3), put = (q: THREE.BufferGeometry, m: THREE.Material) => { const o = new THREE.Mesh(q, m); o.renderOrder = 3; o.receiveShadow = true; out.push(o); };
    for (const k of [1, -1]) {
      put(label(0.86, 0.135, 0).rotateY((k * Math.PI) / 2).translate(k * 0.782, -0.42, -0.3), light);
      put(label(1.35, 0.21, 1).rotateY(k * Math.PI / 2 + k * 0.03).translate(k * 0.196, 0.56, -3.55), navy);
    }
    return out;
  }

  /** Место лётчика справа: матрица 3×4 строками, начало в тазу. */
  seat(out: Float32Array, position = this.position, quaternion = this.quaternion): void {
    const e = this.m.compose(position, quaternion, ONE).elements, x = -0.36, y = -0.15, z = 0.58;
    for (let r = 0; r < 3; r++) { out[r * 4] = e[r]!; out[r * 4 + 1] = e[r + 4]!; out[r * 4 + 2] = e[r + 8]!; out[r * 4 + 3] = e[r]! * x + e[r + 4]! * y + e[r + 8]! * z + e[r + 12]!; }
  }

  /** Дверь открывается, когда лётчик садится или выходит, и закрывается сама. */
  private door(empty: boolean, dt: number): void {
    if (this.away === null) this.away = empty; else if (empty !== this.away) { this.away = empty; this.pulse = 0; }
    this.pulse += dt;
    const t = this.pulse, k = Math.max(0, Math.min(1, t / 0.2, (1.15 - t) / 0.4)), { leaf } = this;
    leaf.visible = k > 0.005; this.gate.value = leaf.visible ? 1 : 0;
    if (!leaf.visible) return;
    const a = 1.15 * k * k * (3 - 2 * k), s = Math.sin(a), c = Math.cos(a), [x, z] = HINGE;
    leaf.rotation.y = a; leaf.position.set(x - (c * x + s * z), 0, z - (c * z - s * x));
  }
  /** Прожектор: ночью светит вперёд и вниз, у земли под себя, рядом с целью рейса прямо на неё. */
  private searchlight(dt: number, night: number, floor: (x: number, z: number) => number, goal: { x: number; y: number; z: number } | null): void {
    const { heli: h, group, aim, want, shaft } = this, on = !h.crashed && h.rpm > 0.3 && night > 0.12;
    U.spot.value = on ? Math.min(1, night * 1.4) * 4.2 : 0; shaft.visible = on;
    if (!on) return;
    const at = (U.spotAt.value as THREE.Vector3).set(...LAMP).applyMatrix4(group.matrixWorld), low = Math.max(0, 1 - h.gap / 26);
    want.set(0, -0.62 - low * 0.5, 0.8 - low * 0.35).normalize();
    if (goal) {
      const d = this.p2.set(goal.x, goal.y, goal.z).sub(at), far = d.length();
      if (far < 320 && far > 3) { d.divideScalar(far).applyQuaternion(this.back.copy(this.quaternion).invert()); if (d.y < 0.05 && d.z > -0.45) want.copy(d); }
    }
    aim.lerp(want, 1 - Math.exp(-3.5 * dt)).normalize();
    shaft.quaternion.setFromUnitVectors(FORWARD, aim);
    const dir = (U.spotDir.value as THREE.Vector3).copy(aim).applyQuaternion(this.quaternion);
    // Где луч упирается в землю или крышу.
    let end = 260;
    for (let s = 4, step = 4; s < 260; s += step, step *= 1.13) if (at.y + dir.y * s < floor(at.x + dir.x * s, at.z + dir.z * s)) { end = s; break; }
    U.spotEnd.value += (end - U.spotEnd.value) * (1 - Math.exp(-10 * dt));
  }

  update(alpha: number, dt: number, night: number, cockpit: boolean, zero: number, glows: Glows, eye: THREE.Vector3, aboard: boolean, floor: (x: number, z: number) => number, goal: { x: number; y: number; z: number } | null): void {
    const { heli: h, group, position, quaternion } = this;
    this.time += dt;
    position.set(h.prev.x, h.prev.y, h.prev.z).lerp(this.p2.set(h.pos.x, h.pos.y, h.pos.z), alpha);
    quaternion.set(h.prevRot.x, h.prevRot.y, h.prevRot.z, h.prevRot.w).slerp(this.q2.set(h.rot.x, h.rot.y, h.rot.z, h.rot.w), alpha);
    const near = Math.hypot(PAD.x - eye.x, PAD.z - eye.z);
    this.ground.visible = near < 1400;
    if (this.ground.visible) {
      this.sock.rotation.set(0.22 + Math.sin(this.time * 1.7) * 0.05, 0.9 + Math.sin(this.time * 0.31) * 0.25 + Math.sin(this.time * 2.3) * 0.04, 0);
      if (night > 0.15) for (let i = 0; i < 12; i++) { const a = (i / 12) * Math.PI * 2; glows.add(PAD.x + Math.sin(a) * (PAD.r - 0.2), this.padY + 0.22, PAD.z + Math.cos(a) * (PAD.r - 0.2), 0.42, 0.25, 1, 0.45, night * 0.8); }
    }
    group.visible = position.distanceTo(eye) < 3000;
    if (!group.visible) { U.spot.value = 0; return; }
    this.door(!aboard, dt); this.crate.visible = goal !== null;
    group.position.copy(position); group.quaternion.copy(quaternion);
    if (h.crashed) group.quaternion.multiply(WRECK);
    this.burnt.value += ((h.crashed ? 1 : 0) - this.burnt.value) * (h.crashed ? Math.min(1, dt * 1.5) : 1);
    this.rotor.rotation.y += (h.rpm * 38 * (h.rpm > 0.45 ? 0.3 : 1)) * dt; this.tail.rotation.x += h.rpm * 90 * (h.rpm > 0.45 ? 0.2 : 0.5) * dt;
    this.turning.value = h.rpm; this.blur.value = this.time * 1.9;
    // Винт наклоняется вслед за ручкой чуть раньше корпуса.
    this.disc.rotation.set(-h.stick.pitch * 0.06, 0, -h.stick.roll * 0.06);
    this.disc.visible = this.tailDisc.visible = h.rpm > 0.3 && !h.crashed; this.rotor.visible = h.rpm < 0.62; this.tail.visible = h.rpm < 0.5;
    for (const s of this.sticks) s.rotation.set(-h.stick.pitch * 0.2, 0, -h.stick.roll * 0.22);
    if (cockpit) this.gauges.update(h, zero, dt);
    group.updateMatrixWorld();
    this.searchlight(dt, night, floor, goal);
    if (h.crashed || (!h.running && h.rpm < 0.05)) return;
    const lamp = (x: number, y: number, z: number, size: number, r: number, g: number, b: number, a: number) => { const v = this.p2.set(x, y, z).applyMatrix4(group.matrixWorld); glows.add(v.x, v.y, v.z, size, r, g, b, a); }, dim = 0.18 + night * 0.6;
    lamp(-1.2, 0.55, -4.65, 0.55, 0.1, 1, 0.35, dim); lamp(1.2, 0.55, -4.65, 0.55, 1, 0.08, 0.05, dim); lamp(0, 1.4, -6.95, 0.45, 1, 1, 1, dim * 0.8);
    if (this.time % 1.1 < 0.12) { lamp(0, 1.55, -1.5, 1.5, 1, 0.08, 0.05, 0.7); lamp(0, -0.85, -0.9, 1.2, 1, 0.08, 0.05, 0.6); }
    if (night > 0.2) lamp(0, -0.76, 1.72, 1.5, 1, 0.96, 0.85, 0.75);
  }
}
const FORWARD = new THREE.Vector3(0, 0, 1), LAMP = [0, -0.77, 1.7] as const, HINGE = [-0.66, 1.5] as const, BEAM = 60;
/** Ящик с грузом: доски по краям, лента. */
export const crateGeometry = (): THREE.BufferGeometry => new THREE.BoxGeometry(0.8, 0.52, 0.56).translate(0, 0.26, 0);
export function crateMaterial(noise: THREE.Texture): THREE.Material {
  const q = varying(uv()), rim = min(min(q.x, q.x.oneMinus()), min(q.y, q.y.oneMinus())), tape = step(abs(q.x.sub(0.5)), 0.05), grain = texture(noise, vec2(q.x.mul(0.35), q.y.mul(1.7))).r;
  const wood = mix(vec3(0.3, 0.19, 0.09), vec3(0.46, 0.31, 0.16), grain).mul(smoothstep(0.075, 0.085, rim).mul(0.22).add(0.72));
  return gloss(noise, { albedo: mix(wood, vec3(0.75, 0.32, 0.03), tape) as V3, f0: vec3(0.03) as unknown as V3, rough: float(0.8) as F, coat: float(0) as F, shade: float(1) as F });
}
const ONE = new THREE.Vector3(1, 1, 1), WRECK = new THREE.Quaternion().setFromEuler(new THREE.Euler(0.1, 0.15, 0.28));
