import * as THREE from 'three/webgpu';
import { abs, attribute, exp, float, floor, fract, hash, length, max, mix, normalize, positionWorld, smoothstep, step, texture, transformNormalToView, varying, vec2, vec3 } from 'three/tsl';
import type { City } from '../world/city';
import { TILE } from '../world/format';
import type { WearMesh } from '../world/wear';
import { refined } from './gorgeMask';
import { lawn } from './grass';
import { bounce, cityGlow, lampLight, openSky, U, type F, type V2, type V3 } from './light';
import { puddles, soaked, wetShine } from './wet';
import { SURFACES } from '../world/surfaces';
import { litter, SNOW, snowed, turfSeason, Y } from './seasons';
import { bend, SURFACE, type Surfaces } from './surfaces';

/** Одно из чисел списка по номеру. */
const pickOf = (k: F, list: readonly number[]): F => list.reduce<F>((s, v, i) => s.add(step(i - 0.5, k).mul(step(k, i + 0.5)).mul(v)), float(0) as F);
const X = vec3(1, 0, 0), Z = vec3(0, 0, 1);

/** Общее освещение земли: небо сквозь дома и кроны, отсвет стен, фонари. */
function lightGround(mat: THREE.MeshStandardNodeMaterial, albedo: V3, cavity: F, open: F): void {
  mat.aoNode = open.mul(cavity);
  mat.emissiveNode = bounce(albedo, open).add(lampLight(albedo)).add(cityGlow(albedo, open));
}

/** Асфальт, плитка, грунт, трава, арыки: один материал, вид поверхности лежит в вершинах рядом с нормалью. */
export function groundMaterial(S: Surfaces, noise: THREE.Texture): THREE.MeshStandardNodeMaterial {
  const mat = new THREE.MeshStandardNodeMaterial({ metalness: 0 });
  const nk = varying(attribute<'vec4'>('nk', 'vec4')), kind = nk.w.mul(127).add(0.5).floor(), n0 = normalize(nk.xyz);
  const is = (k: number): F => step(k - 0.5, kind).mul(step(kind, k + 0.5));
  const p = positionWorld, xz = p.xz, wall = step(n0.y, 0.5);
  const mid = texture(noise, xz.div(31)).r, large = texture(noise, xz.div(167)).r, fine = texture(noise, xz.div(5.3));
  // Часть тротуаров закатана асфальтом, плитку перекладывают участками: стык идёт поперёк улицы.
  const grid = vec2(xz.x.sub(xz.y.mul(0.09)), xz.y.add(xz.x.mul(0.09))), plot = floor(grid.div(vec2(118, 94))), lot = hash(plot.x.add(500).add(plot.y.add(500).mul(173)));
  const rolled = is(1).mul(step(0.56, lot));
  const base = kind.lessThan(4.5).select(kind, kind.sub(3)), layer = base.mul(float(1).sub(rolled));
  const metres = pickOf(layer, SURFACES.slice(0, 5).map((q) => q.metres));
  const at = mix(xz, vec2(p.x.add(p.z), p.y), wall);
  const c1 = S.tone(layer, at, metres), k1 = S.bump(layer, at, metres);
  // Второй слой того же рисунка, повёрнутый и крупнее: повтор на больших площадях не читается.
  const turned = vec2(at.x.mul(0.8).add(at.y.mul(0.6)), at.y.mul(0.8).sub(at.x.mul(0.6))), more = float(0.46).mul(float(1).sub(step(0.5, layer).mul(step(layer, 1.5))));
  const c2 = S.tone(layer, turned, metres.mul(3.1)), k2 = S.bump(layer, turned, metres.mul(3.1));
  let c: V3 = mix(c1, c2, more), k = mix(k1, k2, more.mul(0.7));
  // Дорога выцвела и пошла пятнами, тротуар темнее в местах, где ходят.
  const tone = mid.sub(0.5).mul(0.24).add(large.sub(0.5).mul(0.34)).add(1);
  c = c.mul(tone);
  const road = is(0).add(rolled);
  c = mix(c, c.mul(vec3(1.06, 1.03, 0.98)).mul(1.12), road.mul(smoothstep(0.42, 0.7, large)));
  // Плитка разных партий: серая, желтоватая, красноватая.
  c = c.mul(mix(vec3(1), mix(mix(vec3(0.88, 0.9, 0.93), vec3(1.02, 0.94, 0.8), step(0.2, lot)), vec3(1.0, 0.8, 0.7), step(0.42, lot)), is(1).mul(rolled.oneMinus())));
  // Газон: где-то сочный, где-то подсох.
  c = mix(c, lawn(noise, xz, c), is(4));
  // Во дворах трава пробивается сквозь землю пятнами.
  const yard = is(3).mul(smoothstep(0.36, 0.56, mid.mul(0.5).add(fine.r.mul(0.3)).add(large.mul(0.2))));
  c = mix(c, c.mul(vec3(0.66, 0.64, 0.62)), is(3));
  c = mix(c, turfSeason(S.tone(SURFACE.grass, xz, 2.9).mul(vec3(0.78, 0.86, 0.62))), yard.mul(0.86));
  c = litter(noise, c, xz, is(4).add(is(3).mul(0.8)).add(is(1).mul(0.34)).add(is(5).mul(0.9)).add(is(0).mul(0.1)).mul(wall.oneMinus()));
  // Бордюр: светлый бетон, снизу грязный.
  const soot = is(2).mul(wall).mul(0.45).add(is(2).mul(fine.r.mul(0.25)));
  c = mix(c, c.mul(0.36), soot.add(is(5).mul(wall).mul(smoothstep(0.62, 0.3, fine.r).mul(0.5).add(0.3))));
  // Вода на дне арыка и речки.
  const wet = is(5).add(is(6)).mul(float(1).sub(wall)), flow = U.time.mul(0.55);
  const w1 = texture(noise, xz.div(1.7).add(vec2(0, flow.negate()))).rg.sub(0.5), w2 = texture(noise, xz.div(0.62).add(vec2(flow.mul(0.4), flow.mul(-1.7)))).rg.sub(0.5);
  const cover = wet.mul(smoothstep(0.28, 0.4, fine.r.add(is(6).mul(0.1)).add(Y.spring.mul(0.5)))).mul(is(5).mul(Y.snow).oneMinus());
  c = mix(c.mul(mix(float(1), float(0.45), wet)), vec3(0.022, 0.026, 0.021), cover.mul(0.82));
  // Снег: на газоне лежит целиной, на тротуаре притоптан, на дороге раскатан до серой каши.
  const slush = smoothstep(0.42, 0.74, mid.mul(0.45).add(fine.r.mul(0.35)).add(large.mul(0.25))), trodden = fine.g.mul(0.3).add(mid.mul(0.5)).add(0.42).clamp(0, 0.94);
  const white = Y.snow.mul(mix(is(0).mul(slush.mul(0.5).add(0.08)).add(is(1).mul(trodden)).add(is(2).mul(0.86)).add(is(3).add(is(4)).mul(0.97)).add(is(5).mul(0.93)).add(is(6).mul(0.0)), is(2).mul(0.15).add(is(5).add(is(6)).mul(0.62)), wall)), grey = mix(float(1), float(0.62), is(0)).mul(mix(float(1), mid.mul(0.3).add(0.72), is(1)));
  c = mix(c, SNOW.mul(grey), white) as unknown as V3;
  // Дождь: асфальт и плитка темнеют и блестят, в низких местах стоят лужи.
  const hard = is(0).add(is(1)).add(is(2)), flat = wall.oneMinus(), damp = U.wet.mul(hard.add(is(3).mul(0.8)).add(is(4).mul(0.35)).add(is(5).mul(0.5)).clamp(0, 1)).toVar(), pool = puddles(noise, xz as unknown as V2).mul(is(0).add(is(1).mul(0.7)).add(is(3).mul(0.8)).clamp(0, 1)).mul(flat).toVar();
  c = soaked(c, damp, pool);
  mat.colorNode = c;
  let n = bend(n0, mix(X, normalize(vec3(n0.z, 0, n0.x.negate()).add(1e-5)), wall), mix(Z, vec3(0, 1, 0), wall), k, float(1));
  n = normalize(mix(n, vec3(w1.x.add(w2.x.mul(0.6)).mul(0.16), 1, w1.y.add(w2.y.mul(0.6)).mul(0.16)), cover));
  n = normalize(mix(n, bend(n0, X, Z, texture(noise, xz.div(1.9)), float(0.22)), white.mul(wall.oneMinus()).mul(0.85)));
  mat.normalNode = transformNormalToView(n);
  mat.roughnessNode = mix(pickOf(layer, [0.9, 0.84, 0.9, 0.98, 0.97]).sub(road.mul(fine.g.mul(0.08))), float(0.07), cover).sub(damp.mul(hard).mul(0.38));
  const open = openSky(0);
  // Дно канавы видит неба вполовину меньше.
  lightGround(mat, c, mix(k.w, float(1), 0.35).mul(mix(float(1), float(0.55), is(5))), open);
  mat.emissiveNode = (mat.emissiveNode as V3).add(wetShine(noise, n as unknown as V3, damp.mul(hard).mul(flat), pool).mul(open.mul(0.5).add(0.5)));
  return mat;
}

/** Разметка, накат, пыль у бордюра, люки и заплатки одним полупрозрачным слоем. */
export function wearMaterial(S: Surfaces, noise: THREE.Texture): THREE.MeshStandardNodeMaterial {
  const mat = new THREE.MeshStandardNodeMaterial({ metalness: 0, transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 });
  const i = varying(attribute<'vec3'>('info', 'vec3')), kind = i.z.add(0.5).floor(), is = (k: number): F => step(k - 0.5, kind).mul(step(kind, k + 0.5));
  const xz = positionWorld.xz, k = S.bump(SURFACE.asphalt, xz), n1 = texture(noise, xz.div(3.1)).r, n2 = texture(noise, xz.div(19)).r, grain = texture(noise, xz.div(0.9)).g;
  const u = i.x, v = i.y, a = abs(u);
  // Краска держится на верхушках камней, на перекрёстках стёрта до пятен.
  const paint = is(0).mul(smoothstep(0.12, 0.5, k.z.mul(0.55).add(n1.mul(0.42)).add(n2.mul(0.34)).sub(0.18))).mul(0.86);
  const x = a.mul(1.72), g = (c: number, w: number): F => { const d = x.sub(c).div(w); return exp(d.mul(d).negate()); };
  const track = is(1).mul(g(0.76, 0.27).mul(0.2).add(g(0, 0.33).mul(n2.mul(0.24).add(0.02)))).mul(n1.mul(0.5).add(0.72)).mul(v).mul(smoothstep(1, 0.8, a));
  const litter = step(0.79, texture(noise, xz.div(1.3).add(0.4)).g).mul(step(0.5, texture(noise, xz.div(7)).r));
  const gutter = is(2).mul(float(1).sub(u)).mul(float(1).sub(u)).mul(n1.mul(1.1).add(n2.mul(0.5)).sub(0.24)).clamp(0, 0.62);
  const r = length(i.xy), lid = is(3).mul(smoothstep(1, 0.95, r)), rim = smoothstep(0.86, 0.9, r).mul(smoothstep(0.98, 0.94, r)), cast = step(0.5, fract(u.mul(5.5))).mul(step(0.5, fract(v.mul(5.5)))).mul(step(r, 0.8));
  const edge = max(a, abs(v)).add(n1.sub(0.5).mul(0.12)), patch = is(4).mul(smoothstep(1, 0.95, edge)).mul(0.62), tar = is(4).mul(smoothstep(0.86, 0.93, edge)).mul(smoothstep(1.02, 0.96, edge));
  const stain = is(5).mul(smoothstep(1, 0.1, r.add(n1.sub(0.5).mul(0.9)))).mul(0.34);
  const stone = S.tone(SURFACE.asphalt, xz);
  let c: V3 = vec3(0.62, 0.61, 0.57).mul(grain.mul(0.2).add(0.86));
  c = mix(c, vec3(0.03), is(1)); c = mix(c, mix(vec3(0.27, 0.225, 0.165), vec3(0.2, 0.1, 0.035), litter), is(2));
  c = mix(c, mix(vec3(0.06), vec3(0.13), rim.add(cast.mul(0.7))), is(3)); c = mix(c, stone.mul(0.55), is(4)); c = mix(c, vec3(0.012), max(tar, is(5)));
  // Зимой накат чернеет до мокрого асфальта, у бордюра вырастает грязный вал, краску местами заносит.
  const bank = is(2).mul(Y.snow);
  c = mix(c, SNOW.mul(n1.mul(0.35).add(0.52)), bank) as unknown as V3;
  const pool = puddles(noise, xz as unknown as V2);
  c = soaked(c, U.wet.mul(0.75), pool.mul(0.6));
  mat.colorNode = c;
  mat.opacityNode = paint.mul(Y.snow.mul(smoothstep(0.35, 0.6, n2)).mul(0.8).oneMinus()).add(track.mul(Y.snow.mul(1.6).add(1))).add(bank.mul(smoothstep(0.95, 0.25, u.add(n1.sub(0.5).mul(0.7)))).mul(0.9)).add(max(gutter, is(2).mul(litter).mul(0.85).mul(smoothstep(1, 0.3, u)))).add(lid).add(max(patch, tar.mul(0.8))).add(stain).clamp(0, 1);
  mat.roughnessNode = float(0.86).sub(is(3).mul(0.42)).sub(is(5).mul(0.4)).sub(is(1).mul(0.25)).sub(is(0).mul(0.16));
  mat.metalnessNode = is(3).mul(0.7);
  mat.normalNode = transformNormalToView(bend(vec3(0, 1, 0), X, Z, k, float(0.6)));
  lightGround(mat, c, float(1), openSky(0));
  mat.emissiveNode = (mat.emissiveNode as V3).add(wetShine(noise, vec3(0, 1, 0), U.wet, pool));
  return mat;
}
export function wearGeometry(w: WearMesh): THREE.BufferGeometry {
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(w.position, 3));
  g.setAttribute('info', new THREE.BufferAttribute(w.info, 3));
  g.setIndex(new THREE.BufferAttribute(w.index, 1));
  return g;
}

/** Земля города издалека: общая для центра и для всего остального, что видно с самолёта. */
export function townland(noise: THREE.Texture, xz: V2, road: F, green: F, paving: F, crown: F, wild?: { c: V3; k: F }): V3 {
  const mid = texture(noise, xz.div(43)).r, fine = texture(noise, xz.div(9)), large = texture(noise, xz.div(310)).r;
  const soil = mix(vec3(0.15, 0.125, 0.09), vec3(0.215, 0.185, 0.135), mid), grass = turfSeason(mix(vec3(0.06, 0.083, 0.026), vec3(0.135, 0.125, 0.055), smoothstep(0.3, 0.75, mid.mul(0.6).add(large.mul(0.4)))));
  let c: V3 = mix(soil, grass, green.max(smoothstep(0.5, 0.75, large).mul(0.35)));
  if (wild) c = mix(c, wild.c, wild.k);
  c = mix(c, vec3(0.2, 0.188, 0.168), paving); c = mix(c, vec3(0.115, 0.112, 0.108), road);
  // Снег закрывает всё, кроме чищеных дорог; кроны осенью золотые, зимой голые.
  c = snowed(c, Y.snow.mul(mix(float(0.95), float(0.5), paving)).mul(mix(float(1), float(0.22), road)));
  const leaf = mix(mix(mix(vec3(0.036, 0.055, 0.018), vec3(0.09, 0.112, 0.036), fine.r), mix(vec3(0.13, 0.075, 0.012), vec3(0.23, 0.13, 0.022), fine.r), Y.autumn.mul(0.8)), mix(vec3(0.13, 0.12, 0.11), vec3(0.34, 0.345, 0.36), fine.r), Y.snow);
  c = mix(c, leaf, crown.mul(smoothstep(0.25, 0.6, fine.r.add(crown.mul(0.3)))).mul(0.85));
  return c.mul(fine.g.mul(0.3).add(0.84));
}

/** Рельеф за пределами загруженных тайлов. Дороги, зелень и кроны берутся из карты издалека. */
export class FarGround {
  readonly group = new THREE.Group();
  private readonly mask: THREE.DataTexture;
  private readonly data: Uint8Array<ArrayBuffer>;
  private readonly w: number;
  private readonly city: City;

  constructor(city: City, noise: THREE.Texture) {
    this.city = city;
    const { outer, far: size } = city.files.index, cols = outer.x1 - outer.x0 + 1, rows = outer.z1 - outer.z0 + 1, x0 = outer.x0 * TILE, z0 = outer.z0 * TILE, W = cols * TILE, H = rows * TILE;
    this.w = cols;
    this.data = new Uint8Array(cols * rows);
    this.mask = new THREE.DataTexture(this.data, cols, rows, THREE.RedFormat, THREE.UnsignedByteType);
    this.mask.needsUpdate = true;
    const map = new THREE.DataTexture(city.files.far as Uint8Array<ArrayBuffer>, size.w, size.h, THREE.RGBAFormat, THREE.UnsignedByteType);
    map.minFilter = THREE.LinearMipmapLinearFilter; map.magFilter = THREE.LinearFilter; map.generateMipmaps = true; map.anisotropy = 4; map.needsUpdate = true;

    const step1 = 50, nx = W / step1, nz = H / step1, pos = new Float32Array((nx + 1) * (nz + 1) * 3), index = new Uint32Array(nx * nz * 6);
    for (let k = 0, o = 0; k <= nz; k++) for (let i = 0; i <= nx; i++, o += 3) { const x = x0 + i * step1, z = z0 + k * step1; pos[o] = x; pos[o + 1] = city.terrainAt(x, z); pos[o + 2] = z; }
    for (let k = 0, o = 0; k < nz; k++) for (let i = 0; i < nx; i++, o += 6) { const a = k * (nx + 1) + i; index.set([a, a + nx + 1, a + 1, a + 1, a + nx + 1, a + nx + 2], o); }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(pos, 3)); g.setIndex(new THREE.BufferAttribute(index, 1));
    g.computeVertexNormals();

    const mat = new THREE.MeshStandardNodeMaterial({ metalness: 0, roughness: 0.96 });
    const xz = positionWorld.xz, uv = xz.sub(vec2(x0, z0)).div(vec2(W, H)), m = texture(map, uv);
    // Под загруженными тайлами дальней земли нет: остаётся узкий нахлёст, чтобы на стыке не было щели.
    const cell = xz.sub(vec2(x0, z0)).div(TILE), q = fract(cell), rim = smoothstep(0.022, 0.018, q.x.min(q.y).min(float(1).sub(q.x.max(q.y))));
    const loaded = texture(this.mask, floor(cell).add(0.5).div(vec2(cols, rows))).r;
    const own = city.files.land;
    mat.maskNode = own ? loaded.mul(float(1).sub(rim)).lessThan(0.5).and(refined(own, xz).lessThan(0.5)) : loaded.mul(float(1).sub(rim)).lessThan(0.5);
    mat.positionNode = attribute<'vec3'>('position', 'vec3').sub(vec3(0, texture(this.mask, attribute<'vec3'>('position', 'vec3').xz.sub(vec2(x0, z0)).div(vec2(W, H))).r.mul(0.35).add(0.05), 0));
    const c = townland(noise, xz, m.r, m.g, m.b, m.a);
    mat.colorNode = c;
    const open = openSky(0).mul(float(1).sub(m.a.mul(0.25)));
    lightGround(mat, c, float(1), open);
    const mesh = new THREE.Mesh(g, mat);
    mesh.receiveShadow = true; mesh.frustumCulled = false; mesh.matrixAutoUpdate = false;
    this.group.add(mesh);
  }

  mark(): void {
    const { outer } = this.city.files.index;
    this.data.fill(0);
    for (const { mesh: t } of this.city.tiles.values()) this.data[(t.tz - outer.z0) * this.w + t.tx - outer.x0] = 255;
    this.mask.needsUpdate = true;
  }
}
