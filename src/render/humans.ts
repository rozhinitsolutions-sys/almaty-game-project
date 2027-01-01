import * as THREE from 'three/webgpu';
import { attribute, cross, dFdx, dFdy, faceDirection, float, Fn, int, ivec2, max, mix, normalize, normalLocal, normalView, positionGeometry, positionView, positionViewDirection, sign, sin, smoothstep, step, texture, textureLoad, uv, varying, vec2, vec3, vec4 } from 'three/tsl';
import { BODIES, bodyOf, BONES, isWoman, PART, personRandom, type Body, type PeopleMeta } from '../world/bones';
import type { PackedMesh } from '../world/models';
import { packedGeometry } from './cars';
import { lampLight, type F } from './light';
import { pose, poseMatrices, type Stance } from './pose';
import { Y } from './seasons';

const N = BONES.length, COLOURS = 9, WIDTH = N * 3 + COLOURS;

/** Во что одет человек: линейные цвета по частям тела. */
export interface Outfit { body: number; scale: number; colours: Float32Array }
const HAIR = [0x15110f, 0x1d1613, 0x2a1d16, 0x120f0e, 0x3a2618, 0x4a3020];
const TEES = [0x1c2027, 0x2c3542, 0x6a6f73, 0xe6e4de, 0x3b4a3c, 0x7a2c28, 0xa39577, 0x27384f, 0xd8d3c6, 0x14161a, 0x8a969e, 0xe9e8e4];
const SHIRTS = [0xe8e8e6, 0xb9c6d6, 0x2f3a4c, 0x8b8f92, 0xd9cfbd, 0x4b5a4a, 0x5d2f33, 0xc4d0da];
const JEANS = [0x26354e, 0x1b2334, 0x3f5673, 0x16181d, 0x5b7089, 0x4a4a48, 0x7c6f57];
const SUITS = [0x1c2029, 0x2a2d33, 0x23304a, 0x3b3936, 0x15161a];
const DRESSES = [0x6b2030, 0x2b3a55, 0x3d5a4c, 0xb08a5a, 0x1f1f26, 0x8c9db0, 0xa8604a];
const SKIRTS = [0x1f2026, 0x2b3042, 0x4a3a34, 0x6f675a, 0x37313c];
const SHOES = [0x17161a, 0x2a2320, 0x3b2f28, 0x5a4636, 0x15171c], SNEAKERS = [0xd9d6cf, 0x2a2c30, 0x8d9096, 0xe4e2dc, 0x3b4658];
/** Один и тот же номер всегда даёт одного и того же человека. */
export function outfit(seed: number, fixed?: Body): Outfit {
  const rnd = personRandom(seed), pick = (l: readonly number[]) => new THREE.Color(l[Math.floor(rnd() * l.length)]!), own = bodyOf(rnd), id = fixed ?? own;
  const old = id === 'elder' || id === 'granny', woman = isWoman(id);
  const top = pick(id === 'suit' || id === 'office' ? SUITS : id === 'dress' ? DRESSES : id === 'tee' || id === 'girl' ? TEES : SHIRTS);
  const bottom = id === 'suit' || id === 'office' || id === 'dress' ? top.clone() : pick(id === 'blouse' || id === 'granny' ? SKIRTS : id === 'elder' ? SUITS : JEANS);
  const shoes = pick(id === 'tee' || id === 'girl' ? SNEAKERS : SHOES), hair = old ? new THREE.Color(rnd() < 0.7 ? 0x9a9790 : 0x4a4642) : pick(HAIR);
  // Загар: рисунок кожи умножается на оттенок.
  const tan = 0.86 + rnd() * 0.24, skin = new THREE.Color(tan * (old ? 0.84 : 0.94), tan * (0.97 + rnd() * 0.04), tan * (0.98 + rnd() * 0.08));
  // Рисунок кожи пожилых слишком рыжий.
  if (old) { skin.g *= woman ? 1.2 : 1.33; skin.b *= woman ? 1.5 : 1.8; }
  const colours = new Float32Array(COLOURS * 4).fill(1);
  // Серая ткань на рисунке средней яркостью 0,4: делим на неё здесь.
  const dye = (c: THREE.Color) => c.multiplyScalar(2.5), white = new THREE.Color(1, 1, 1);
  const list: Record<keyof typeof PART, THREE.Color> = { skin, top: dye(top), bottom: dye(bottom), shoes: dye(shoes), hair: dye(hair), plain: white, eye: white, hat: dye(pick([0x2a2723, 0x4a4238, 0x1b1c20, 0x7a6f5e])), lash: new THREE.Color(0x1a1412) };
  for (const k of Object.keys(PART) as (keyof typeof PART)[]) list[k].toArray(colours, PART[k] * 4);
  return { body: BODIES.indexOf(id), scale: (woman ? 1.055 : 1.035) * (0.965 + rnd() * 0.075), colours };
}

/**
 * Все люди одной текстурой: строка на человека, в ней матрицы костей и цвета одежды.
 * Вершинный шейдер сам берёт свою строку, поэтому толпа рисуется дюжиной вызовов.
 */
export class Humans {
  readonly group = new THREE.Group();
  private readonly data: Float32Array;
  private readonly tex: THREE.DataTexture;
  private readonly meshes: THREE.Mesh<THREE.InstancedBufferGeometry>[][] = [];
  private readonly rows: THREE.InstancedBufferAttribute[][] = [];
  private readonly joints: number[][][];

  constructor(models: { meta: PeopleMeta; meshes: Map<string, PackedMesh> }, count: number, noise: THREE.Texture, atlas: THREE.DataArrayTexture) {
    this.data = new Float32Array(WIDTH * count * 4);
    this.tex = new THREE.DataTexture(this.data, WIDTH, count, THREE.RGBAFormat, THREE.FloatType);
    this.tex.needsUpdate = true;
    this.joints = models.meta.bodies.map((b) => b.joints);
    const mats = BODIES.map((_, b) => this.material(noise, atlas, b));
    BODIES.forEach((name, b) => {
      this.meshes[b] = []; this.rows[b] = [];
      for (let lod = 0; lod < 3; lod++) {
        const packed = models.meshes.get(`${name}${lod}`)!, src = packedGeometry(packed);
        const g = new THREE.InstancedBufferGeometry();
        g.setAttribute('position', src.getAttribute('position')); g.setAttribute('normal', src.getAttribute('normal')); g.setAttribute('extra', new THREE.BufferAttribute(packed.extra!, 4)); g.setAttribute('uv', new THREE.BufferAttribute(packed.uv!, 2, true)); g.setIndex(src.getIndex());
        const row = new THREE.InstancedBufferAttribute(new Float32Array(count), 1);
        row.setUsage(THREE.DynamicDrawUsage);
        g.setAttribute('row', row);
        g.instanceCount = 0;
        const mesh = new THREE.Mesh(g, mats[b]!);
        mesh.frustumCulled = false; mesh.visible = false;
        mesh.castShadow = lod < 2; mesh.receiveShadow = true;
        this.meshes[b]!.push(mesh); this.rows[b]!.push(row);
        this.group.add(mesh);
      }
    });
  }

  private material(noise: THREE.Texture, atlas: THREE.DataArrayTexture, layer: number): THREE.MeshStandardNodeMaterial {
    const mat = new THREE.MeshStandardNodeMaterial({ metalness: 0, side: THREE.DoubleSide, alphaToCoverage: true });
    const row = int(attribute<'float'>('row', 'float')), ex = attribute<'vec4'>('extra', 'vec4');
    const at = (x: THREE.Node<'int'>) => textureLoad(this.tex, ivec2(x, row));
    const part = varying(ex.w);
    // Зимой голые руки закрывают рукава, ноги под платьем — плотные колготки, а верх становится курткой: толще и без летнего рисунка.
    const bone = (...names: (typeof BONES)[number][]): F => names.reduce<F>((sum, n) => sum.add(step(BONES.indexOf(n) - 0.5, ex.x).mul(step(ex.x, BONES.indexOf(n) + 0.5))) as unknown as F, float(0) as unknown as F);
    const bare = step(ex.w, 0.5), cold = Y.snow, isTop = step(PART.top - 0.5, ex.w).mul(step(ex.w, PART.top + 0.5));
    const sleeve = cold.mul(bare).mul(bone('armL', 'armR', 'elbowL', 'elbowR', 'chest', 'spine', 'hips')), tights = cold.mul(bare).mul(bone('legL', 'legR', 'kneeL', 'kneeR')), coat = cold.mul(isTop).add(sleeve);
    mat.positionNode = Fn(() => {
      const a = int(ex.x).mul(3).toVar(), b = int(ex.y).mul(3).toVar(), w = ex.z.div(255).toVar();
      const r0 = at(a).mul(w).add(at(b).mul(w.oneMinus())).toVar(), r1 = at(a.add(1)).mul(w).add(at(b.add(1)).mul(w.oneMinus())).toVar(), r2 = at(a.add(2)).mul(w).add(at(b.add(2)).mul(w.oneMinus())).toVar();
      const n = normalLocal, p = positionGeometry.add(n.mul(coat.mul(0.018)));
      normalLocal.assign(normalize(vec3(r0.xyz.dot(n), r1.xyz.dot(n), r2.xyz.dot(n))));
      return vec3(r0.xyz.dot(p).add(r0.w), r1.xyz.dot(p).add(r1.w), r2.xyz.dot(p).add(r2.w));
    })();
    const own = textureLoad(this.tex, ivec2(int(ex.w.add(0.5)).add(N * 3), row)).rgb, top = textureLoad(this.tex, ivec2(int(N * 3 + PART.top), row)).rgb;
    const dye = varying(mix(mix(own, top, sleeve), vec3(0.09), tights)), warm = varying(coat), covered = varying(sleeve.add(tights).clamp(0, 1));
    const map = texture(atlas, uv()).depth(int(layer)), q = varying(positionGeometry);
    const is = (k: number) => step(k - 0.5, part).mul(step(part, k + 0.5));
    const cloth = is(PART.top).add(is(PART.bottom)).add(is(PART.hat)), hair = is(PART.hair), skin = is(PART.skin), eye = is(PART.eye), lash = is(PART.lash);
    // Ткань: крупные складки и плетение, которых нет на рисунке.
    const fold = texture(noise, vec2(q.x.mul(1.3).add(q.z), q.y.mul(0.55)).mul(1.9)).r.mul(0.22).add(texture(noise, vec2(q.x.add(q.z), q.y).mul(9)).r.mul(0.1)).add(0.84);
    // Стёжка куртки: ровные валики поперёк тела, свой рисунок ткани под ними не нужен.
    const quilt = sin(q.y.mul(70)).abs().pow(0.6).mul(0.4).add(0.66), plainMap = mix(map.rgb, vec3(0.4), max(warm.mul(0.85), covered));
    const strand = texture(noise, vec2(q.x.add(q.z).mul(7), q.y.mul(0.7))).r.add(texture(noise, vec2(q.x.sub(q.z).mul(13), q.y.mul(1.1))).r).sub(1);
    // Отдельные пряди светлее и темнее соседних.
    const lockTone = hair.mix(float(1), strand.mul(0.7).add(1));
    const c = plainMap.mul(dye).mul(lockTone).mul(cloth.add(covered).clamp(0, 1).mix(float(1), fold)).mul(warm.mix(float(1), quilt.mul(0.8))).min(0.85);
    // Изнанка одежды в тени: в пройме рукава она иначе светится щелью.
    // Край причёски, бровей и ресниц мягкий: пряди редеют, а не обрываются ступенькой.
    const lock = smoothstep(0.2, 0.72, map.a.add(strand.mul(map.a.mul(map.a.oneMinus())).mul(3.2))), alpha = mix(hair.mix(float(1), lock), map.a.mul(0.85), lash);
    mat.colorNode = vec4(c.mul(mix(float(1), float(0.15), cloth.clamp(0, 1).mul(step(faceDirection, 0)))), alpha);
    // Изнанка кожи видна только на самом краю силуэта, с чужим светом: белые точки по челюсти.
    mat.maskNode = alpha.sub(skin.add(eye).mul(step(faceDirection, 0)).mul(2)).greaterThan(0.02);
    // Ресницы тени не отбрасывают: полоска под ними ложилась на щёку тёмным прямоугольником.
    mat.maskShadowNode = map.a.greaterThan(hair.mix(float(-1), float(0.3)).add(lash.mul(3)));
    // Рельеф: швы, складки и вязка ткани, пряди и кожа ловят свет. Высота в метрах берётся с рисунка, поэтому вдали рельеф пропадает сам.
    const lum = (at: THREE.Node<'vec2'>): F => texture(atlas, at).depth(int(layer)).rgb.dot(vec3(0.4, 0.45, 0.15)) as unknown as F, here = uv();
    const deep = cloth.mul(warm.oneMinus()).mul(0.007).add(hair.mul(0.004)).add(skin.mul(0.004)).add(is(PART.shoes).mul(0.006)).add(is(PART.plain).mul(0.006)), h0 = lum(here), rim = smoothstep(0.05, 0.4, positionViewDirection.dot(normalView).abs());
    const hx = lum(here.add(dFdx(here))).sub(h0).mul(deep).mul(rim), hy = lum(here.add(dFdy(here))).sub(h0).mul(deep).mul(rim);
    const sx = dFdx(positionView), sy = dFdy(positionView), r1 = cross(sy, normalView), r2 = cross(normalView, sx), det = sx.dot(r1).mul(faceDirection);
    mat.normalNode = normalize(normalView.mul(det.abs()).sub(r1.mul(hx).add(r2.mul(hy)).mul(sign(det)))) as unknown as THREE.Node<'vec3'>;
    // У самого края силуэта кожа матовая: скользящий блик рассыпался там белыми точками.
    mat.roughnessNode = float(0.92).sub(hair.mul(0.3)).sub(eye.mul(0.75)).sub(skin.mul(covered.oneMinus()).mul(rim).mul(0.38)).sub(is(PART.shoes).mul(0.35));
    mat.emissiveNode = lampLight(c, max(normalLocal.y, 0).mul(0.4).add(0.5));
    return mat;
  }

  dress(row: number, o: Outfit): void { this.data.set(o.colours, (row * WIDTH + N * 3) * 4); }
  /** Поза, в которой человека нарисовали последней. */
  recall(row: number, out: Float32Array): void { out.set(this.data.subarray(row * WIDTH * 4, row * WIDTH * 4 + out.length)); }
  begin(): void { for (const b of this.meshes) for (const m of b) m.geometry.instanceCount = 0; }
  /** Ставит человека: строка, тело, поза и детализация. */
  put(row: number, body: number, scale: number, s: Stance, lod: number, move = true): void {
    if (move) { pose(s, this.joints[body]!, scale); this.data.set(poseMatrices, row * WIDTH * 4); }
    const g = this.meshes[body]![lod]!.geometry;
    this.rows[body]![lod]!.setX(g.instanceCount++, row);
  }
  end(): void {
    this.tex.needsUpdate = true;
    this.meshes.forEach((list, b) => list.forEach((m, l) => {
      const n = m.geometry.instanceCount, r = this.rows[b]![l]!;
      m.visible = n > 0;
      if (n) { r.clearUpdateRanges(); r.addUpdateRange(0, n); r.needsUpdate = true; }
    }));
  }
}
export { PART };
