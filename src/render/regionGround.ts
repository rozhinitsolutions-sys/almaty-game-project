import * as THREE from 'three/webgpu';
import { attribute, float, floor, fract, fwidth, hash, max, mix, normalize, positionGeometry, positionWorld, smoothstep, step, texture, transformNormalToView, uniform, varying, vec2, vec3 } from 'three/tsl';
import { CONFIG } from '../config';
import { TILE } from '../world/format';
import type { City } from '../world/city';
import type { Land } from '../world/region';
import { LAND_STEP } from '../world/regionFormat';
import { townland } from './cityGround';
import { refined } from './gorgeMask';
import { U, type F, type V2, type V3 } from './light';
import { wildland } from './mountains';

/** Кольца сетки вокруг камеры: внутри шаг 50 м, в каждом следующем вдвое крупнее. */
const SIDE = 128, RINGS = 5, SKIRT = 900, SNAP = LAND_STEP * 2 ** (RINGS - 1);

const image = (data: Uint8Array<ArrayBuffer> | Uint16Array<ArrayBuffer>, w: number, h: number, format: THREE.PixelFormat, type: THREE.TextureDataType, mips: boolean) => {
  const t = new THREE.DataTexture(data, w, h, format, type);
  t.magFilter = THREE.LinearFilter; t.minFilter = mips ? THREE.LinearMipmapLinearFilter : THREE.LinearFilter;
  t.generateMipmaps = mips; if (mips) t.anisotropy = 4;
  t.needsUpdate = true;
  return t;
};

/** Огни города ночью: редкие тёплые и белые точки, издалека ровное свечение. */
export const cityLights = (xz: V2, town: F, road: F): V3 => {
  const cell = floor(xz.div(34)), h = hash(cell.x.add(700).add(cell.y.add(700).mul(719))), q = fract(xz.div(34)).sub(0.5), near = smoothstep(0.7, 0.2, fwidth(xz.x).add(fwidth(xz.y)).div(34));
  const dot = smoothstep(0.09, 0.02, q.dot(q)).mul(step(0.62, h));
  return mix(vec3(1, 0.62, 0.3), vec3(0.85, 0.92, 1), step(0.86, h)).mul(mix(float(0.05), dot.mul(1.1), near)).mul(town).add(vec3(1, 0.7, 0.4).mul(road).mul(0.24)).mul(U.night);
};

export type LandPaint = (n0: V3) => { color: V3; normal: V3; ao: F; glow: V3 };
/** Рисунок земли по карте поверхностей: поля, газоны, леса, крыши вдали. */
function landPaint(land: Land, noise: THREE.Texture, bare: F): LandPaint {
  const { info } = land, { map } = info, fine = image(land.fine, map.w, map.h, THREE.RGFormat, THREE.UnsignedByteType, true), coarse = image(land.coarse, map.w / 2, map.h / 2, THREE.RGBAFormat, THREE.UnsignedByteType, true);
  return (n0) => {
    const lo = vec2(info.x0, info.z0), hi = vec2(info.x1, info.z1), p = positionWorld, xz = p.xz, uv = xz.sub(lo).div(hi.sub(lo)), f = texture(fine, uv), q = texture(coarse, uv);
    const { albedo: wild, normal } = wildland(noise, p, n0, float(0.75)), town = q.a;
    // Поля вокруг города: полосы под разными посевами.
    const turned = vec2(xz.x.mul(0.94).add(xz.y.mul(0.34)), xz.y.mul(0.94).sub(xz.x.mul(0.34))).div(vec2(190, 430)), lot = floor(turned), k = hash(lot.x.add(300).add(lot.y.add(300).mul(613))), edge = fract(turned).sub(0.5).abs();
    const crop = mix(mix(vec3(0.2, 0.165, 0.09), vec3(0.09, 0.115, 0.035), step(0.4, k)), vec3(0.27, 0.23, 0.12), step(0.74, k)).mul(smoothstep(0.5, 0.47, max(edge.x, edge.y)).mul(0.25).add(0.75));
    const flat = smoothstep(0.985, 0.997, n0.y).mul(smoothstep(330, 200, p.y)).mul(f.g.oneMinus()), open = mix(wild, crop, flat.mul(0.8));
    let c = townland(noise, xz, f.r, f.g.mul(town.mul(0.6).add(0.4)), q.r, smoothstep(0.02, 0.6, q.g), { c: open, k: town.oneMinus().mul(0.92) });
    // Крыши там, где домов уже не видно.
    const far = smoothstep(bare.mul(0.86), bare, xz.sub(U.eye.xz).length()), tile = floor(xz.div(13)), t = hash(tile.x.add(1500).add(tile.y.add(1500).mul(2791)));
    const roofs = mix(mix(vec3(0.3, 0.29, 0.27), vec3(0.24, 0.11, 0.075), step(0.45, t)), vec3(0.5, 0.49, 0.47), step(0.82, t));
    c = mix(c, roofs, smoothstep(0.1, 0.55, q.b).mul(far).mul(0.85));
    return { color: c, normal, ao: float(1).sub(max(q.b, q.g.mul(0.7)).mul(0.3)) as F, glow: cityLights(xz, town, varying(float(1)).mul(f.r)).add(c.mul(vec3(0.021, 0.0165, 0.0125)).mul(U.night).mul(town).mul(0.45)) };
  };
}

/** Земля всего города и предгорий: сетка едет за камерой, рисунок берётся из карты поверхностей. */
export class RegionGround {
  readonly mesh: THREE.Mesh;
  /** Дальше стольких метров мелкие дома не стоят: вместо них крыши рисует земля. */
  readonly bare = uniform(CONFIG.region.small as number);
  /** Тот же рисунок земли для уточнённого рельефа у дороги. */
  readonly paint: LandPaint;
  private readonly land: Land;
  private readonly lift: THREE.BufferAttribute;
  /** Узлы сетки в шагах по 50 м от начала; рядом два соседа, между которыми узел лежит на стыке колец. */
  private readonly nodes: Int16Array;
  private readonly seams: Int8Array;
  private readonly at = uniform(new THREE.Vector2(1e9, 1e9));

  constructor(city: City, land: Land, noise: THREE.Texture) {
    this.land = land;
    const { info, nx, nz, heights } = land, half = SIDE / 2, nodes: number[] = [], seams: number[] = [], index: number[] = [];
    for (let r = 0; r < RINGS; r++) {
      const s = 2 ** r, id = new Map<number, number>(), hole = r ? half / 2 : 0;
      const node = (i: number, k: number): number => {
        const key = (i + half) * 1024 + k + half;
        let v = id.get(key);
        if (v === undefined) {
          id.set(key, (v = nodes.length / 2));
          nodes.push(i * s, k * s);
          // На внешнем крае кольца нечётный узел ложится на ребро крупной сетки: щелей нет.
          seams.push(Math.abs(k) === half && i & 1 ? s : 0, Math.abs(i) === half && k & 1 ? s : 0);
        }
        return v;
      };
      for (let k = -half; k < half; k++) for (let i = -half; i < half; i++) {
        if (r && i >= -hole && i < hole && k >= -hole && k < hole) continue;
        const a = node(i, k), b = node(i + 1, k), c = node(i, k + 1), d = node(i + 1, k + 1);
        index.push(a, c, b, b, c, d);
      }
    }
    this.nodes = Int16Array.from(nodes); this.seams = Int8Array.from(seams);
    const n = nodes.length / 2, g = new THREE.BufferGeometry(), pos = new Float32Array(n * 3);
    for (let i = 0; i < n; i++) { pos[i * 3] = nodes[i * 2]! * LAND_STEP; pos[i * 3 + 2] = nodes[i * 2 + 1]! * LAND_STEP; }
    g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    this.lift = new THREE.BufferAttribute(new Float32Array(n), 1).setUsage(THREE.DynamicDrawUsage) as THREE.BufferAttribute;
    g.setAttribute('lift', this.lift);
    g.setIndex(new THREE.BufferAttribute(new Uint32Array(index), 1));

    // Нормали картой: свет на склонах одинаков при любой подробности сетки.
    const w = nx + 1, h = nz + 1, slope = new Uint16Array(w * h * 2), H = THREE.DataUtils.toHalfFloat, y = (i: number, k: number) => heights[Math.min(nz, Math.max(0, k)) * w + Math.min(nx, Math.max(0, i))]!;
    for (let k = 0, o = 0; k < h; k++) for (let i = 0; i < w; i++, o += 2) { slope[o] = H((y(i - 1, k) - y(i + 1, k)) / (2 * LAND_STEP)); slope[o + 1] = H((y(i, k - 1) - y(i, k + 1)) / (2 * LAND_STEP)); }
    const slopes = image(slope, w, h, THREE.RGFormat, THREE.HalfFloatType, false), paint = (this.paint = landPaint(land, noise, this.bare));

    const mat = new THREE.MeshStandardNodeMaterial({ metalness: 0, roughness: 0.96 });
    const lo = vec2(info.x0, info.z0), hi = vec2(info.x1, info.z1);
    mat.positionNode = vec3(positionGeometry.x, attribute<'float'>('lift', 'float'), positionGeometry.z);
    const xz = positionWorld.xz, uv = xz.sub(lo).div(hi.sub(lo));
    const s = texture(slopes, uv.mul(vec2(w - 1, h - 1)).add(0.5).div(vec2(w, h))).rg, n0 = normalize(vec3(s.x.mul(1.4), 1, s.y.mul(1.4))) as unknown as V3;
    // Центр города рисует подробная карта; под её край эта заходит на несколько метров.
    const o = city.files.index.outer, a = vec2(o.x0 * TILE + 24, o.z0 * TILE + 24), b = vec2((o.x1 + 1) * TILE - 24, (o.z1 + 1) * TILE - 24);
    const past = max(max(lo.x.sub(xz.x), xz.x.sub(hi.x)), max(lo.y.sub(xz.y), xz.y.sub(hi.y)));
    mat.maskNode = step(a.x, xz.x).mul(step(a.y, xz.y)).mul(step(xz.x, b.x)).mul(step(xz.y, b.y)).lessThan(0.5).and(past.lessThan(SKIRT)).and(refined(land, xz).lessThan(0.5));
    const look = paint(n0);
    mat.colorNode = look.color; mat.normalNode = transformNormalToView(look.normal); mat.aoNode = look.ao; mat.emissiveNode = look.glow;
    this.mesh = new THREE.Mesh(g, mat);
    this.mesh.receiveShadow = true; this.mesh.frustumCulled = false; this.mesh.matrixAutoUpdate = false; this.mesh.renderOrder = 1;
  }

  /** Сетка переезжает на крупный шаг: высоты пересчитываются раз в несколько секунд полёта. */
  update(x: number, z: number): void {
    const { land, nodes, seams, at, mesh } = this, { info, nx, nz, heights } = land, w = nx + 1;
    const ax = info.x0 + Math.round((x - info.x0) / SNAP) * SNAP, az = info.z0 + Math.round((z - info.z0) / SNAP) * SNAP;
    if (ax === at.value.x && az === at.value.y) return;
    at.value.set(ax, az);
    const i0 = (ax - info.x0) / LAND_STEP, k0 = (az - info.z0) / LAND_STEP, out = this.lift.array as Float32Array;
    const y = (i: number, k: number): number => {
      const ci = i < 0 ? 0 : i > nx ? nx : i, ck = k < 0 ? 0 : k > nz ? nz : k;
      // За краем карты земля полого уходит вниз, под горное кольцо.
      return heights[ck * w + ci]! - Math.max(Math.abs(ci - i), Math.abs(ck - k)) * LAND_STEP * 0.35;
    };
    for (let q = 0; q < out.length; q++) {
      const i = i0 + nodes[q * 2]!, k = k0 + nodes[q * 2 + 1]!, sx = seams[q * 2]!, sz = seams[q * 2 + 1]!;
      out[q] = sx || sz ? (y(i - sx, k - sz) + y(i + sx, k + sz)) / 2 : y(i, k);
    }
    this.lift.needsUpdate = true;
    mesh.position.set(ax, 0, az); mesh.updateMatrix(); mesh.updateMatrixWorld(true);
  }
}
