import * as THREE from 'three/webgpu';
import { abs, attribute, cameraPosition, dot, float, fract, max, mix, normalize, positionWorld, pow, reflect, smoothstep, step, texture, transformNormalToView, varying, vec2, vec3 } from 'three/tsl';
import type { City } from '../world/city';
import { FLOW, lakeMesh, type FlowMesh } from '../world/rivers';
import { around, bounce, cityGlow, lampLight, openSky, U, type F, type V2, type V3 } from './light';
import { SNOW, Y } from './seasons';
import { SURFACE, type Surfaces } from './surfaces';

const BLOCK = 420, FAR = 900;
/** Русла рек со ступенями и озёра. Каждый участок реки — один меш, дальние не рисуются. */
export class RiversView {
  readonly group = new THREE.Group();
  private readonly near: THREE.Mesh[] = [];
  constructor(city: City, S: Surfaces, noise: THREE.Texture) {
    const blocks = new Map<string, { x: number; z: number; list: [FlowMesh, number, number][] }>();
    for (const p of city.riverParts) {
      const i = Math.floor(p.x / BLOCK), k = Math.floor(p.z / BLOCK), key = `${i} ${k}`, x = (i + 0.5) * BLOCK, z = (k + 0.5) * BLOCK;
      const b = blocks.get(key) ?? blocks.set(key, { x, z, list: [] }).get(key)!;
      b.list.push([p.bed, p.x - x, p.z - z], [p.water, p.x - x, p.z - z]);
    }
    const mat = channel(S, noise);
    for (const b of blocks.values()) { const m = mesh(b.list, mat, b.x, b.z); m.name = 'река'; this.near.push(m); this.group.add(m); }
    const lake = lakeWater(noise);
    for (const l of city.lakes.list) { const m = mesh([[lakeMesh(l, (x, z) => city.terrainAt(x, z)), 0, 0]], lake, l.x0, l.z0); m.name = 'озеро'; this.group.add(m); }
  }
  update(c: THREE.Vector3): void {
    for (const m of this.near) { const s = m.geometry.boundingSphere!; m.visible = Math.hypot(m.position.x + s.center.x - c.x, m.position.z + s.center.z - c.z) - s.radius < FAR; }
  }
}
function mesh(list: readonly [FlowMesh, number, number][], mat: THREE.Material, x: number, z: number): THREE.Mesh {
  const pos: number[] = [], nor: number[] = [], info: number[] = [], index: number[] = [];
  for (const [m, dx, dz] of list) {
    const from = pos.length / 3;
    for (let i = 0; i < m.position.length; i += 3) { pos.push(m.position[i]! + dx, m.position[i + 1]!, m.position[i + 2]! + dz); nor.push(m.normal[i]!, m.normal[i + 1]!, m.normal[i + 2]!); info.push(m.info[i]!, m.info[i + 1]!, m.info[i + 2]!); }
    for (const i of m.index) index.push(from + i);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3)); g.setAttribute('info', new THREE.Float32BufferAttribute(info, 3));
  g.setIndex(index); g.computeBoundingSphere();
  const m = new THREE.Mesh(g, mat);
  m.position.set(x, 0, z); m.updateMatrix(); m.matrixAutoUpdate = false; m.receiveShadow = true;
  return m;
}
const mirror = (noise: THREE.Texture, n: V3): { sky: V3; graze: F } => {
  const v = normalize(cameraPosition.sub(positionWorld)), r = reflect(v.negate(), n), up = normalize(vec3(r.x, max(r.y, 0.02), r.z)) as unknown as V3;
  return { sky: around(noise, up), graze: pow(float(1).sub(max(dot(n, v), 0)), 5).mul(0.96).add(0.03) as unknown as F };
};

/** Бетонное русло и мелкая быстрая вода. Вид поверхности лежит в вершинах. */
function channel(S: Surfaces, noise: THREE.Texture): THREE.Material {
  const mat = new THREE.MeshStandardNodeMaterial({ metalness: 0, side: THREE.DoubleSide });
  const info = varying(attribute<'vec3'>('info', 'vec3')), kind = info.x, s = info.y, lat = info.z, n0 = normalize(varying(attribute<'vec3'>('normal', 'vec3'))) as unknown as V3;
  const is = (k: number): F => step(k - 0.5, kind).mul(step(kind, k + 0.5)), flow = is(FLOW.water), fall = is(FLOW.fall), dark = is(FLOW.dark), wet = flow.add(fall);
  const at = vec2(s, lat) as unknown as V2, mid = texture(noise, at.div(vec2(13, 9))).r, fine = texture(noise, at.div(vec2(3.1, 1.9))).g;
  // Бетон: плиты по три метра, мокрая полоса у воды, водоросли и ржавые подтёки.
  const k = S.bump(SURFACE.concrete, at, 3), seam = max(smoothstep(0.012, 0.004, abs(fract(s.div(3)).sub(0.5))), smoothstep(0.012, 0.004, abs(fract(lat.div(3)).sub(0.5))));
  let c: V3 = mix(vec3(0.27, 0.262, 0.24), vec3(0.4, 0.39, 0.36), mid) as unknown as V3;
  c = c.mul(k.z.mul(0.34).add(0.8)).mul(seam.mul(0.42).oneMinus()) as unknown as V3;
  c = mix(c, vec3(0.1, 0.115, 0.06), smoothstep(0.52, 0.74, fine.mul(0.55).add(mid.mul(0.5))).mul(0.5)) as unknown as V3;
  c = mix(c, SNOW.mul(0.8), Y.snow.mul(step(0.35, n0.y)).mul(smoothstep(0.35, 0.6, mid)).mul(0.85)) as unknown as V3;
  // Вода бежит вдоль русла; струи вытянуты по течению, в быстрых местах белые гребни. Ледниковая муть делает её серо-зелёной.
  const t = U.time, run = (l: number, w: number, v: number) => texture(noise, vec2(s.sub(t.mul(v)).div(l), lat.div(w)));
  const a = run(23, 2.6, 2.4), b = run(8, 0.9, 3.2), c3 = run(41, 1.3, 2.9), boil = kind.sub(1).mul(2.6).clamp(0, 1).mul(flow), foam = max(smoothstep(0.47, 0.68, a.r.mul(0.36).add(b.g.mul(0.32)).add(c3.r.mul(0.34))), boil.mul(b.r.mul(0.7).add(0.55)).clamp(0, 1));
  const bed = mix(vec3(0.075, 0.085, 0.07), vec3(0.13, 0.135, 0.11), mid);
  const river = mix(bed, vec3(0.52, 0.55, 0.54), foam.mul(0.7)) as unknown as V3;
  // Водослив: s здесь — сколько воде ещё падать.
  const curtain = texture(noise, vec2(lat.div(0.42), s.div(3.2).add(t.mul(0.9)))).r, spill = mix(vec3(0.16, 0.19, 0.18), vec3(0.72, 0.76, 0.76), smoothstep(0.3, 0.66, curtain)) as unknown as V3;
  c = mix(c, river, flow) as unknown as V3; c = mix(c, spill, fall) as unknown as V3; c = mix(c, vec3(0.004), dark) as unknown as V3;
  const tilt = a.rg.sub(0.5).mul(0.55).add(b.rg.sub(0.5).mul(0.75)).add(c3.rg.sub(0.5).mul(0.5)), n = normalize(n0.add(vec3(tilt.x, 0, tilt.y).mul(flow))) as unknown as V3;
  const open = openSky(0).mul(0.86).mul(dark.oneMinus()), m = mirror(noise, n), sheen = wet.mul(foam.mul(0.8).oneMinus()).mul(m.graze.min(0.15)).mul(fall.mul(0.75).oneMinus());
  mat.colorNode = c; mat.roughnessNode = mix(float(0.93), float(0.24), wet);
  mat.normalNode = transformNormalToView(n);
  mat.aoNode = open.mul(mix(k.w, float(1), 0.4));
  mat.emissiveNode = bounce(c, open).add(lampLight(c)).add(cityGlow(c, open)).mul(dark.oneMinus()).add(m.sky.mul(sheen));
  return mat;
}

/** Озеро: у берега видно дно, на глубине вода тёмно-зелёная, ветер гонит рябь. В info.x глубина. */
function lakeWater(noise: THREE.Texture): THREE.Material {
  const mat = new THREE.MeshStandardNodeMaterial({ metalness: 0, transparent: true, depthWrite: true });
  const depth = varying(attribute<'vec3'>('info', 'vec3')).x, xz = positionWorld.xz, t = U.time;
  const w = (l: number, x: number, z: number) => texture(noise, xz.add(vec2(t.mul(x), t.mul(z))).div(l)).rg.sub(0.5), far = smoothstep(700, 60, cameraPosition.sub(positionWorld).length());
  const tilt = w(17, 0.7, 0.3).mul(0.09).add(w(5.3, 0.5, -0.4).mul(0.13)).add(w(1.7, -0.3, 0.45).mul(0.11)).mul(far.mul(0.8).add(0.2)), n = normalize(vec3(tilt.x, 1, tilt.y)) as unknown as V3;
  const calm = texture(noise, xz.div(210).add(t.mul(0.003))).r, deep = smoothstep(0, 3.2, depth), m = mirror(noise, n);
  // Зимой у берегов лёд.
  const ice = Y.snow.mul(smoothstep(0.35, 0.62, calm.add(smoothstep(2.6, 0.2, depth).mul(0.4))));
  let c: V3 = mix(vec3(0.085, 0.1, 0.07), vec3(0.014, 0.034, 0.03), deep).mul(calm.mul(0.4).add(0.8)) as unknown as V3;
  c = mix(c, SNOW.mul(0.62), ice.mul(0.9)) as unknown as V3;
  const lap = smoothstep(0.24, 0.05, depth.add(texture(noise, xz.div(2.3).add(t.mul(0.05))).r.sub(0.5).mul(0.22))).mul(0.32);
  c = mix(c, vec3(0.5, 0.53, 0.52), lap) as unknown as V3;
  const shine = m.graze.mul(0.8).mul(ice.mul(0.85).oneMinus());
  mat.colorNode = c; mat.roughnessNode = mix(float(0.16), float(0.7), ice); mat.normalNode = transformNormalToView(n);
  mat.opacityNode = max(max(smoothstep(-0.02, 1.5, depth).mul(0.62).add(0.36), shine), ice);
  mat.emissiveNode = bounce(c, float(0.92) as unknown as F).add(lampLight(c)).add(cityGlow(c)).add(m.sky.mul(shine));
  return mat;
}
