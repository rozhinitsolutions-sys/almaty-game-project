import * as THREE from 'three/webgpu';
import { abs, attribute, float, fract, max, mix, normalWorld, normalize, positionWorld, smoothstep, step, texture, transformNormalToView, varying, vec2, vec3 } from 'three/tsl';
import type { City } from '../world/city';
import type { DeckMesh, DeckPart } from '../world/decks';
import { bounce, cityGlow, lampLight, openSky, U, type F, type V2, type V3 } from './light';
import { SNOW, Y } from './seasons';
import { STATIC_LAYER } from './sun';
import { bend, SURFACE, type Surfaces } from './surfaces';
import { puddles, soaked, wetShine } from './wet';

const UP = vec3(0, 1, 0), X = vec3(1, 0, 0), Z = vec3(0, 0, 1);
/** Свет натриевых ламп под сводом. */
const LAMP = vec3(1, 0.72, 0.42);
/** Развязки: каждый узел одним мешем на материал. */
export class DecksView {
  readonly group = new THREE.Group();

  constructor(city: City, S: Surfaces, noise: THREE.Texture) {
    const hubs: DeckPart[][] = [];
    for (const p of city.deckParts) { const h = hubs.find((q) => q.some((o) => Math.hypot(o.x - p.x, o.z - p.z) < 130)); if (h) h.push(p); else hubs.push([p]); }
    const road = asphalt(S, noise), wall = concrete(S, noise), paint = lines(noise), lamp = lamps();
    for (const h of hubs) for (const [key, mat] of [['road', road], ['walls', wall], ['paint', paint], ['lamps', lamp], ['steps', wall]] as const) {
      const g = join(h, key);
      if (!g) continue;
      const m = new THREE.Mesh(g, mat);
      m.position.set(h[0]!.x, 0, h[0]!.z); m.updateMatrix(); m.matrixAutoUpdate = false;
      m.receiveShadow = key !== 'lamps'; m.name = `развязка: ${key}`;
      if (key === 'walls' || key === 'road' || key === 'steps') { m.castShadow = true; m.layers.enable(STATIC_LAYER); }
      if (key === 'paint') m.renderOrder = 1;
      this.group.add(m);
    }
  }
}

function join(parts: readonly DeckPart[], key: 'road' | 'walls' | 'paint' | 'lamps' | 'steps'): THREE.BufferGeometry | null {
  const pos: number[] = [], nor: number[] = [], info: number[] = [], index: number[] = [], o = parts[0]!;
  for (const p of parts) {
    const m: DeckMesh | undefined = p[key];
    if (!m) continue;
    const from = pos.length / 3, dx = p.x - o.x, dz = p.z - o.z;
    for (let i = 0; i < m.position.length; i += 3) pos.push(m.position[i]! + dx, m.position[i + 1]!, m.position[i + 2]! + dz);
    for (const v of m.normal) nor.push(v);
    for (const v of m.info) info.push(v);
    for (const i of m.index) index.push(from + i);
  }
  if (!index.length) return null;
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3)); g.setAttribute('info', new THREE.Float32BufferAttribute(info, 2));
  g.setIndex(index);
  if (key === 'road') g.computeVertexNormals();
  g.computeBoundingSphere();
  return g;
}

/** Сколько света даёт ряд ламп под сводом: у каждой своё пятно. along — место по оси, м. */
const vault = (cover: F, along: F): F => { const d = abs(fract(along.div(5)).sub(0.5)); return cover.mul(d.mul(d).mul(1.2).add(0.7)).mul(0.62); };
const inside = (): { cover: F; along: F } => { const i = varying(attribute<'vec2'>('info', 'vec2')); return { cover: i.x, along: i.y }; };
function lit(mat: THREE.MeshStandardNodeMaterial, c: V3, cavity: F, cover: F, along: F): void {
  const shade = cover.mul(0.93).oneMinus(), open = openSky(0).mul(shade);
  mat.aoNode = open.mul(cavity);
  mat.emissiveNode = bounce(c, open).add(lampLight(c).mul(shade)).add(cityGlow(c, open)).add(c.mul(LAMP).mul(vault(cover, along)));
}

function asphalt(S: Surfaces, noise: THREE.Texture): THREE.Material {
  const mat = new THREE.MeshStandardNodeMaterial({ metalness: 0 }), { cover, along } = inside(), xz = positionWorld.xz as unknown as V2, dry = smoothstep(0.55, 0.05, cover);
  const k = S.bump(SURFACE.asphalt, xz), mid = texture(noise, xz.div(31)).r, large = texture(noise, xz.div(167)).r, fine = texture(noise, xz.div(5.3));
  let c: V3 = S.tone(SURFACE.asphalt, xz).mul(mid.sub(0.5).mul(0.24).add(large.sub(0.5).mul(0.34)).add(1)) as unknown as V3;
  // Поперечные швы: на полотне асфальт лежит на плитах.
  c = c.mul(smoothstep(0.012, 0.004, abs(fract(along.div(20)).sub(0.5))).mul(0.45).oneMinus()) as unknown as V3;
  c = mix(c, SNOW.mul(0.5), Y.snow.mul(smoothstep(0.42, 0.74, mid.mul(0.45).add(fine.r.mul(0.35)).add(large.mul(0.25))).mul(0.5).add(0.08)).mul(dry)) as unknown as V3;
  const damp = U.wet.mul(dry), pool = puddles(noise, xz).mul(0.5).mul(dry) as unknown as F;
  c = soaked(c, damp, pool);
  const n0 = normalize(normalWorld) as unknown as V3, n = bend(n0, X, Z, k, float(1));
  mat.colorNode = c; mat.normalNode = transformNormalToView(n);
  mat.roughnessNode = float(0.9).sub(fine.g.mul(0.08)).sub(damp.mul(0.38));
  lit(mat, c, mix(k.w, float(1), 0.35), cover, along);
  mat.emissiveNode = (mat.emissiveNode as V3).add(wetShine(noise, n, damp, pool).mul(dry));
  return mat;
}

/** Бетон стен, перекрытий и опор: швы опалубки, подтёки сверху, грязь снизу. */
function concrete(S: Surfaces, noise: THREE.Texture): THREE.Material {
  const mat = new THREE.MeshStandardNodeMaterial({ metalness: 0, side: THREE.DoubleSide }), { cover, along } = inside(), n = normalize(normalWorld) as unknown as V3, p = positionWorld, flat = step(0.6, abs(n.y));
  const at = mix(vec2(along, p.y), p.xz, flat) as unknown as V2, k = S.bump(SURFACE.concrete, at, 3), mid = texture(noise, at.div(vec2(9, 14))).r, drip = texture(noise, at.div(vec2(1.7, 26))).g;
  let c: V3 = mix(vec3(0.36, 0.35, 0.325), vec3(0.46, 0.45, 0.425), mid) as unknown as V3;
  c = c.mul(k.z.mul(0.3).add(0.82)).mul(smoothstep(0.5, 0.78, drip).mul(0.34).mul(flat.oneMinus()).oneMinus()) as unknown as V3;
  const seam = max(smoothstep(0.007, 0.002, abs(fract(along.div(3)).sub(0.5))), smoothstep(0.012, 0.004, abs(fract(p.y.div(1.5)).sub(0.5))).mul(0.6)).mul(flat.oneMinus());
  c = c.mul(seam.mul(0.5).oneMinus()) as unknown as V3;
  c = mix(c, SNOW.mul(0.8), Y.snow.mul(step(0.6, n.y)).mul(cover.oneMinus()).mul(0.85)) as unknown as V3;
  c = c.mul(U.wet.mul(cover.oneMinus()).mul(0.3).oneMinus()) as unknown as V3;
  mat.colorNode = c; mat.roughnessNode = float(0.92);
  mat.normalNode = transformNormalToView(bend(n, mix(normalize(vec3(n.z, 0, n.x.negate()).add(1e-5)), X, flat) as unknown as V3, mix(UP, Z, flat) as unknown as V3, k, float(0.8)));
  lit(mat, c, mix(k.w, float(1), 0.4), cover, along);
  return mat;
}

function lines(noise: THREE.Texture): THREE.Material {
  const mat = new THREE.MeshStandardNodeMaterial({ metalness: 0, transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 }), { cover, along } = inside(), xz = positionWorld.xz;
  const n1 = texture(noise, xz.div(3.1)).r, grain = texture(noise, xz.div(0.9)).g, c = vec3(0.62, 0.61, 0.57).mul(grain.mul(0.2).add(0.86)) as unknown as V3;
  mat.colorNode = c; mat.roughnessNode = float(0.7);
  mat.opacityNode = smoothstep(0.2, 0.5, n1.mul(0.6).add(grain.mul(0.45))).mul(0.86);
  lit(mat, c, float(1), cover, along);
  return mat;
}

function lamps(): THREE.Material {
  const mat = new THREE.MeshBasicNodeMaterial({ side: THREE.DoubleSide });
  mat.colorNode = LAMP.mul(2.4);
  return mat;
}
