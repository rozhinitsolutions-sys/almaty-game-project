import * as THREE from 'three/webgpu';
import { cameraPosition, dot, float, floor, fract, hash, length, max, mix, positionGeometry, positionWorld, sin, smoothstep, step, texture, uniform, uv, vec2, vec3, vec4 } from 'three/tsl';
import type { Season } from '../sim/season';
import { TREE } from '../world/format';
import { makeRandom } from '../world/math';
import { cityGlow, lampLight, U, type F, type V2, type V3 } from './light';

/** Время года в шейдерах: снег, осенняя листва, весеннее цветение. 0 или 1. */
export const Y = { snow: uniform(0), autumn: uniform(0), spring: uniform(0) };
export function setSeason(s: Season): void { Y.snow.value = s === 'winter' ? 1 : 0; Y.autumn.value = s === 'autumn' ? 1 : 0; Y.spring.value = s === 'spring' ? 1 : 0; }

/** Городской снег чуть серый: чистый белый выгорал бы на солнце. */
export const SNOW = vec3(0.5, 0.53, 0.585);
/** Сколько снега лежит на поверхности: up — насколько она смотрит вверх. */
export const snowOn = (noise: THREE.Texture, up: F, amount: F | number = 1): F => Y.snow.mul(smoothstep(0.42, 0.72, up.add(texture(noise, positionWorld.xz.div(2.7)).g.sub(0.5).mul(0.5)))).mul(amount as number);
export const snowed = (c: V3, k: F): V3 => mix(c, SNOW, k) as unknown as V3;

const isKind = (kind: F, k: number): F => step(k - 0.5, kind).mul(step(kind, k + 0.5));
/** Ель зимой зелёная, остальные стоят голые. */
export const bareness = (kind: F): F => Y.snow.mul(isKind(kind, TREE.spruce).oneMinus());
/**
 * Листва по времени года. Осенью у каждого дерева свой срок: рядом стоят золотые, рыжие и ещё зелёные.
 * Весной зелень молодая, яблони и урюк цветут.
 */
export function leafSeason(rgb: V3, kind: F, tint: F, rnd: F): V3 {
  const luma = dot(rgb, vec3(0.3, 0.62, 0.08)).div(0.1), green = isKind(kind, TREE.spruce).oneMinus(), warm = fract(tint.mul(7.13));
  const gold = mix(vec3(0.33, 0.2, 0.018), vec3(0.3, 0.105, 0.014), smoothstep(0.3, 0.9, warm).mul(isKind(kind, TREE.poplar).add(isKind(kind, TREE.birch)).mul(0.8).oneMinus())), turned = smoothstep(0.05, 0.32, fract(tint.mul(3.7)).add(rnd.sub(0.5).mul(0.3)));
  const autumn = mix(rgb, mix(rgb.mul(vec3(1.5, 1.05, 0.6)), gold.mul(luma), turned.mul(0.94)), Y.autumn.mul(green));
  const blossoms = isKind(kind, TREE.apple).add(isKind(kind, TREE.elm).mul(step(0.8, tint))).clamp(0, 1), petal = mix(vec3(0.62, 0.52, 0.53), vec3(0.66, 0.36, 0.42), step(0.55, warm)).mul(luma.mul(0.5).add(0.5));
  return mix(mix(autumn, autumn.mul(vec3(1.3, 1.24, 0.95)), Y.spring.mul(green)), petal, Y.spring.mul(blossoms).mul(smoothstep(0.1, 0.35, rnd))) as unknown as V3;
}
/** Трава: осенью жухнет, весной сочная. */
export const turfSeason = (c: V3): V3 => mix(mix(c, c.mul(vec3(1.35, 1.02, 0.7)), Y.autumn), c.mul(vec3(0.88, 1.16, 0.72)), Y.spring) as unknown as V3;
/** Опавшие листья на земле: густо под деревьями, редко на плитке. */
export function litter(noise: THREE.Texture, c: V3, xz: V2, amount: F): V3 {
  const cell = xz.div(0.13), id = floor(cell), h = hash(id.x.add(4000).add(id.y.add(4000).mul(911))), at = fract(cell).sub(0.5).add(vec2(h.sub(0.5), fract(h.mul(91.3)).sub(0.5)).mul(0.5)), turn = h.mul(6.28), q = vec2(at.x.mul(turn.cos()).add(at.y.mul(turn.sin())), at.y.mul(turn.cos()).sub(at.x.mul(turn.sin())));
  const leaf = smoothstep(0.34, 0.27, length(q.mul(vec2(1, 1.7)))), thick = texture(noise, xz.div(23)).r.mul(0.7).add(texture(noise, xz.div(4.1)).g.mul(0.4)).sub(0.12);
  const near = smoothstep(60, 25, length(positionWorld.sub(cameraPosition))), seen = mix(thick.mul(0.5), leaf.mul(step(fract(h.mul(37.7)), thick)), near), tone = mix(mix(vec3(0.4, 0.23, 0.03), vec3(0.3, 0.1, 0.02), step(0.45, fract(h.mul(17.7)))), vec3(0.2, 0.11, 0.04), step(0.75, fract(h.mul(53.1))));
  return mix(c, tone, seen.mul(amount).mul(Y.autumn).clamp(0, 1)) as unknown as V3;
}

const FLAKES = 5200, BOX = 34;
/** Снегопад, осенние листья и лепестки: частицы живут в кубе вокруг камеры, считает их видеокарта. */
export class Fall {
  readonly mesh: THREE.Mesh;
  private readonly amount = uniform(0);
  private readonly geometry = new THREE.InstancedBufferGeometry();
  private season: Season = 'summer';

  constructor() {
    const g = this.geometry, quad = new THREE.PlaneGeometry(1, 1), rnd = makeRandom(77), at = new Float32Array(FLAKES * 4);
    for (let i = 0; i < at.length; i++) at[i] = rnd();
    g.setAttribute('position', quad.getAttribute('position')); g.setAttribute('uv', quad.getAttribute('uv')); g.setIndex(quad.getIndex());
    g.setAttribute('spot', new THREE.InstancedBufferAttribute(at, 4));
    g.instanceCount = 0;
    const mat = new THREE.MeshBasicNodeMaterial({ transparent: true, depthWrite: false, side: THREE.DoubleSide }), s = THREE.TSL.attribute<'vec4'>('spot', 'vec4'), leafy = Y.snow.oneMinus(), t = U.time;
    const speed = mix(s.w.mul(0.7).add(1.1), s.w.mul(0.5).add(0.7), leafy), swing = vec3(sin(t.mul(s.w.add(0.7)).add(s.x.mul(50))), 0, sin(t.mul(s.w.add(0.5)).add(s.z.mul(50)))).mul(mix(float(0.35), float(0.8), leafy));
    const drift = vec3(t.mul(0.7), t.mul(speed).negate(), t.mul(0.35)), local = fract(s.xyz.add(drift.sub(U.eye).div(BOX))).sub(0.5).mul(BOX), centre = U.eye.add(local).add(swing);
    const away = length(local), size = mix(s.w.mul(0.022).add(0.022), s.w.mul(0.05).add(0.05).mul(mix(float(1), float(0.55), Y.spring)), leafy).mul(mix(float(1), smoothstep(2, 14, away).add(1), leafy.oneMinus()));
    // Снежинка смотрит на камеру, лист кувыркается.
    const gaze = local.normalize(), right = vec3(gaze.z, 0, gaze.x.negate()).add(vec3(1e-4, 0, 0)).normalize(), up = right.cross(gaze), a = t.mul(s.w.mul(2).add(1.5)).add(s.y.mul(40));
    const flip = vec3(a.cos(), a.sin().mul(0.5), a.sin()), other = vec3(a.sin().negate().mul(0.6), 0.5, a.cos()), p = positionGeometry;
    mat.positionNode = centre.add(mix(right, flip, leafy).mul(p.x.mul(size))).add(mix(up, other, leafy).mul(p.y.mul(size).mul(mix(float(1), float(0.62), leafy)))) as never;
    const r = length(uv().sub(0.5)).mul(2), hue = THREE.TSL.varying(s.w), tone = mix(vec3(0.75), mix(mix(vec3(0.45, 0.27, 0.03), vec3(0.36, 0.13, 0.02), step(0.5, hue)), vec3(0.7, 0.52, 0.56), Y.spring), leafy) as unknown as V3;
    const light = tone.mul(U.sky.mul(0.85).add(U.key.mul(max(U.keyDir.y, 0.1)).mul(0.3))).add(lampLight(tone)).add(cityGlow(tone)), near = smoothstep(0.7, 1.8, THREE.TSL.varying(away)).mul(smoothstep(BOX * 0.5, BOX * 0.36, THREE.TSL.varying(away)));
    mat.colorNode = vec4(light, mix(smoothstep(1, 0.25, r).mul(0.85), smoothstep(1, 0.86, r), leafy).mul(near).mul(this.amount)) as never;
    this.mesh = new THREE.Mesh(g, mat);
    this.mesh.frustumCulled = false; this.mesh.renderOrder = 7; this.mesh.matrixAutoUpdate = false; this.mesh.visible = false;
  }

  set(s: Season): void { this.season = s; this.geometry.instanceCount = s === 'winter' ? FLAKES : s === 'summer' ? 0 : s === 'autumn' ? 90 : 60; }
  /** Снег идёт не всё время: пару часов сыплет, потом небо проясняется. С самолёта частиц не видно. */
  update(hours: number, aloft: number): void {
    const k = this.season === 'winter' ? Math.min(1, Math.max(0, 0.75 + Math.sin(hours * 1.35 + 0.6) * 0.95)) : this.season === 'summer' ? 0 : 1;
    this.amount.value = k * (1 - Math.min(1, aloft * 3));
    this.mesh.visible = this.amount.value > 0.01;
  }
}

const DROPS = 5200, SPAN = 22;
/** Дождь: вытянутые капли в кубе вокруг камеры. Летят быстро и чуть наискось, ветер общий с облаками. */
export class Rain {
  readonly mesh: THREE.Mesh;
  private readonly amount = uniform(0);
  private readonly geometry = new THREE.InstancedBufferGeometry();

  constructor() {
    const g = this.geometry, quad = new THREE.PlaneGeometry(1, 1), rnd = makeRandom(131), at = new Float32Array(DROPS * 4);
    for (let i = 0; i < at.length; i++) at[i] = rnd();
    g.setAttribute('position', quad.getAttribute('position')); g.setAttribute('uv', quad.getAttribute('uv')); g.setIndex(quad.getIndex());
    g.setAttribute('spot', new THREE.InstancedBufferAttribute(at, 4));
    g.instanceCount = DROPS;
    const mat = new THREE.MeshBasicNodeMaterial({ transparent: true, depthWrite: false, side: THREE.DoubleSide }), s = THREE.TSL.attribute<'vec4'>('spot', 'vec4');
    const speed = s.w.mul(2).add(8.5), wind = vec3(1.1, 0, 0.6), drift = vec3(U.time.mul(1.1), U.time.mul(speed).negate(), U.time.mul(0.6)), local = fract(s.xyz.add(drift.sub(U.eye).div(SPAN))).sub(0.5).mul(SPAN);
    const along = vec3(wind.x, speed.negate(), wind.z).normalize(), side = along.cross(local.normalize()).normalize(), away = length(local), p = positionGeometry;
    mat.positionNode = U.eye.add(local).add(side.mul(p.x.mul(away.mul(0.0007).add(0.0035)))).add(along.mul(p.y.mul(s.w.mul(0.25).add(0.34)))) as never;
    const far = THREE.TSL.varying(away), tone = vec3(0.8, 0.84, 0.9), light = tone.mul(U.sky.mul(1.25)).add(lampLight(tone as unknown as V3).mul(0.7)).add(cityGlow(tone as unknown as V3));
    const shape = smoothstep(0.5, 0.05, uv().x.sub(0.5).abs()).mul(smoothstep(0.5, 0.2, uv().y.sub(0.5).abs()));
    mat.colorNode = vec4(light, shape.mul(smoothstep(0.9, 2.4, far)).mul(smoothstep(SPAN * 0.5, SPAN * 0.32, far)).mul(0.34).mul(this.amount)) as never;
    this.mesh = new THREE.Mesh(g, mat);
    this.mesh.frustumCulled = false; this.mesh.renderOrder = 7; this.mesh.matrixAutoUpdate = false; this.mesh.visible = false;
  }
  update(rain: number, aloft: number): void {
    this.amount.value = rain * (1 - Math.min(1, aloft * 3));
    this.geometry.instanceCount = Math.ceil(DROPS * Math.min(1, 0.25 + rain));
    this.mesh.visible = this.amount.value > 0.01;
  }
}
