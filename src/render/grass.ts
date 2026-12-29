import * as THREE from 'three/webgpu';
import { attribute, cos, float, hash, length, mix, normalize, positionGeometry, positionWorld, sin, smoothstep, step, texture, transformNormalToView, varying, vec3 } from 'three/tsl';
import { CONFIG } from '../config';
import { City } from '../world/city';
import { KERB, SURF, TILE } from '../world/format';
import { makeRandom } from '../world/math';
import type { TileMesh } from '../world/tile';
import { bounce, cityGlow, lampLight, openSky, U, type F, type V2, type V3 } from './light';
import { turfSeason, Y } from './seasons';
import { SURFACE, type Surfaces } from './surfaces';

const { cell: CELL, side: N, rise: RISE } = CONFIG.city.grass, HALF = (N * CELL) / 2, MASK = 0.5, M = TILE / MASK;

/** Цвет газона в точке: общий для земли и травинок, иначе видна граница. */
export function lawn(noise: THREE.Texture, xz: V2, c: V3): V3 {
  const mid = texture(noise, xz.div(31)).r, large = texture(noise, xz.div(167)).r, dry = smoothstep(0.36, 0.76, mid.mul(0.62).add(large.mul(0.42)));
  return turfSeason(mix(c.mul(vec3(0.66, 0.84, 0.56)), c.mul(vec3(1.08, 0.98, 0.72)), dry));
}

/** Пучок травинок: каждая сужается и наклонена в свою сторону. y от 0 до 1. */
const BLADES = 15;
function tuft(): THREE.BufferGeometry {
  const rnd = makeRandom(17), pos: number[] = [], idx: number[] = [];
  for (let i = 0; i < BLADES; i++) {
    const a = i * 2.4, r = Math.sqrt((i + 0.5) / BLADES) * CELL * 0.72, x = Math.cos(a) * r, z = Math.sin(a) * r, t = rnd() * 6.28, h = 0.4 + rnd() ** 1.6 * 0.6, w = 0.007 + rnd() * 0.005, lean = 0.02 + rnd() * 0.06, b = pos.length / 3;
    const [dx, dz, lx, lz] = [Math.cos(t) * w, Math.sin(t) * w, -Math.sin(t) * lean, Math.cos(t) * lean];
    pos.push(x - dx, 0, z - dz, x + dx, 0, z + dz, x + lx, h, z + lz);
    idx.push(b, b + 1, b + 2);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setIndex(idx);
  return g;
}

/**
 * Живая трава рядом с камерой. Ячейки свёрнуты в кольцо: при движении пересчитываются только те,
 * что вошли в круг, поэтому на ходу это почти бесплатно.
 */
export class Grass {
  readonly mesh: THREE.Mesh;
  private readonly city: City;
  private readonly at = new Float32Array(N * N * 4);
  private readonly attr: THREE.InstancedBufferAttribute;
  /** Какая ячейка мира сейчас лежит в гнезде. */
  private readonly has = new Int32Array(N * N * 2).fill(1 << 30);
  private readonly masks = new Map<number, Uint8Array>();
  private cx = 1 << 30;
  private cz = 1 << 30;
  private version = -1;
  private shown = 0;

  constructor(city: City, S: Surfaces, noise: THREE.Texture) {
    this.city = city;
    const base = tuft(), g = new THREE.InstancedBufferGeometry();
    g.setAttribute('position', base.getAttribute('position'));
    g.setIndex(base.getIndex());
    this.attr = new THREE.InstancedBufferAttribute(this.at, 4).setUsage(THREE.DynamicDrawUsage) as THREE.InstancedBufferAttribute;
    g.setAttribute('iAt', this.attr);
    g.instanceCount = N * N;
    const mat = new THREE.MeshStandardNodeMaterial({ metalness: 0, roughness: 0.78, side: THREE.DoubleSide }), i = attribute<'vec4'>('iAt', 'vec4');
    const far = length(i.xz.sub(U.eye.xz)), grow = i.w.mul(smoothstep(HALF, HALF * 0.55, far)).mul(Y.snow.oneMinus()), turn = hash(i.x.mul(31.7).add(i.z.mul(17.3)).abs()).mul(6.283), c = cos(turn), s = sin(turn), p = positionGeometry;
    // К краю круга травинки ниже и шире: переход к рисунку на земле не виден.
    const wide = mix(float(1), float(2.4), smoothstep(3, HALF, far)), sway = sin(U.time.mul(1.7).add(i.x.mul(0.6)).add(i.z.mul(0.45))).mul(0.012).add(sin(U.time.mul(4.1).add(turn)).mul(0.006)).mul(p.y).mul(p.y);
    // Пустая ячейка сжимается в точку, иначе её травинки лягут плашмя на высоту ноль.
    mat.positionNode = i.xyz.add(vec3(p.x.mul(c).sub(p.z.mul(s)).mul(wide).add(sway), p.y.mul(grow), p.x.mul(s).add(p.z.mul(c)).mul(wide).add(sway.mul(0.6))).mul(step(0.004, grow)));
    const y = varying(p.y) as F, tint = varying(hash(i.z.mul(23.1).add(i.x.mul(7.7)).abs())) as F, xz = positionWorld.xz;
    const albedo = lawn(noise, xz, S.tone(SURFACE.grass, xz, 2.6)).mul(mix(float(0.75), float(1.75), y)).mul(tint.mul(0.35).add(0.85)).mul(mix(vec3(1), vec3(1.12, 1.03, 0.75), tint.mul(y)));
    mat.colorNode = albedo;
    mat.normalNode = transformNormalToView(normalize(vec3(sin(turn).mul(0.35), 1, cos(turn).mul(0.35))));
    const open = openSky(0);
    mat.aoNode = open.mul(mix(float(0.7), float(1), y));
    // На просвет травинка светится против солнца.
    const through = U.key.mul(smoothstep(0.2, 1, normalize(positionWorld.sub(U.eye)).dot(U.keyDir))).mul(open).mul(y).mul(0.05);
    mat.emissiveNode = bounce(albedo, open).add(lampLight(albedo)).add(cityGlow(albedo, open)).add(albedo.mul(through));
    this.mesh = new THREE.Mesh(g, mat);
    this.mesh.frustumCulled = false; this.mesh.receiveShadow = true; this.mesh.visible = false; this.mesh.matrixAutoUpdate = false;
  }

  update(x: number, z: number): void {
    const cx = Math.floor(x / CELL), cz = Math.floor(z / CELL), { version } = this.city;
    if (cx === this.cx && cz === this.cz && version === this.version) return;
    if (version !== this.version) {
      for (const k of this.masks.keys()) if (!this.city.tiles.has(k)) this.masks.delete(k);
      // Тайл мог догрузиться под уже посаженными пустыми ячейками.
      this.has.fill(1 << 30); this.shown = 0; this.at.fill(0);
      this.version = version;
    }
    this.cx = cx; this.cz = cz;
    const { at, has } = this, h = N >> 1;
    let changed = false;
    for (let k = cz - h; k < cz - h + N; k++) {
      const row = (((k % N) + N) % N) * N;
      for (let i = cx - h; i < cx - h + N; i++) {
        const o = row + (((i % N) + N) % N);
        if (has[o * 2] === i && has[o * 2 + 1] === k) continue;
        has[o * 2] = i; has[o * 2 + 1] = k;
        changed = true;
        const r = Math.imul(i, 374761393) ^ Math.imul(k, 668265263), n = Math.imul(r ^ (r >>> 13), 1274126177) >>> 0, px = (i + (n & 255) / 256) * CELL, pz = (k + ((n >>> 8) & 255) / 256) * CELL, kind = Math.min(this.kind(px - 0.24, pz - 0.24), this.kind(px + 0.24, pz - 0.24), this.kind(px - 0.24, pz + 0.24), this.kind(px + 0.24, pz + 0.24)), v = ((n >>> 16) & 255) / 256;
        if (at[o * 4 + 3]! > 0) this.shown--;
        // На голой земле двора трава растёт редкими пучками.
        const size = kind === 2 ? RISE * (0.55 + v * 0.75) : kind === 1 && v > 0.86 ? RISE * (v * 2.2 - 1.3) : 0;
        at[o * 4] = px; at[o * 4 + 1] = size ? this.city.heightAt(px, pz) + KERB - 0.006 : -500; at[o * 4 + 2] = pz; at[o * 4 + 3] = size;
        if (size) this.shown++;
      }
    }
    if (changed) this.attr.needsUpdate = true;
    this.mesh.visible = this.shown > 0;
  }

  /** 2 — газон, 1 — земля, 0 — остальное. */
  private kind(x: number, z: number): number {
    const tx = Math.floor(x / TILE), tz = Math.floor(z / TILE), key = City.key(tx, tz);
    let m = this.masks.get(key);
    if (!m) {
      const t = this.city.tiles.get(key);
      if (!t) return 0;
      this.masks.set(key, (m = rasterize(t.mesh)));
    }
    return m[Math.floor((z - tz * TILE) / MASK) * M + Math.floor((x - tx * TILE) / MASK)]!;
  }
}

/** Где в тайле газон и где земля: те же треугольники, что рисуются и сталкиваются. */
export function rasterize(t: TileMesh): Uint8Array {
  const out = new Uint8Array(M * M), p = t.position;
  for (const [surf, value] of [[SURF.ground, 1], [SURF.grass, 2]] as const) {
    const start = t.ranges[surf * 2]!, end = start + t.ranges[surf * 2 + 1]!;
    for (let i = start; i < end; i += 3) {
      const a = t.index[i]! * 3, b = t.index[i + 1]! * 3, c = t.index[i + 2]! * 3;
      const ax = p[a]! / MASK, az = p[a + 2]! / MASK, bx = p[b]! / MASK, bz = p[b + 2]! / MASK, qx = p[c]! / MASK, qz = p[c + 2]! / MASK;
      const z0 = Math.max(0, Math.ceil(Math.min(az, bz, qz) - 0.5)), z1 = Math.min(M - 1, Math.floor(Math.max(az, bz, qz) - 0.5));
      for (let k = z0; k <= z1; k++) {
        const z = k + 0.5;
        let lo = Infinity, hi = -Infinity;
        for (let e = 0; e < 3; e++) {
          const x0 = e === 0 ? ax : e === 1 ? bx : qx, y0 = e === 0 ? az : e === 1 ? bz : qz, x1 = e === 0 ? bx : e === 1 ? qx : ax, y1 = e === 0 ? bz : e === 1 ? qz : az;
          if (y0 === y1 || z < Math.min(y0, y1) || z > Math.max(y0, y1)) continue;
          const x = x0 + ((z - y0) / (y1 - y0)) * (x1 - x0);
          lo = Math.min(lo, x); hi = Math.max(hi, x);
        }
        for (let x = Math.max(0, Math.ceil(lo - 0.5)); x <= Math.min(M - 1, Math.floor(hi - 0.5)); x++) out[k * M + x] = value;
      }
    }
  }
  return out;
}
