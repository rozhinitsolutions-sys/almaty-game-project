import * as THREE from 'three/webgpu';
import { atan, attribute, cameraPosition, cos, cross, diffuseColor, dot, float, floor, fwidth, hash, length, max, mix, mod, normalize, normalView, positionGeometry, positionViewDirection, positionWorld, sin, smoothstep, step, texture, transformNormalToView, uniform, varying, vec2, vec3, vec4 } from 'three/tsl';
import { CONFIG } from '../config';
import type { City } from '../world/city';
import { TILE, TREE, TREE_COUNT } from '../world/format';
import { buildTrees, treeLook, whitewashed, TREE_VARIANTS, type TreeShape } from '../world/treeShapes';
import { aboveGround, bounce, cityGlow, farSun, lampLight, openSky, U, type F, type V2, type V3, type V4 } from './light';
import { STATIC_LAYER } from './sun';
import { bareness, leafSeason, SNOW, Y } from './seasons';
import { SURFACE, type Surfaces } from './surfaces';

const T = CONFIG.city.trees;
/** Снимок дерева для дальнего плана: порода × (форма, четыре стороны и вид сверху для полёта). */
const SIDES = 4, VIEWS = SIDES + 1, COLS = TREE_VARIANTS * VIEWS, CELL_W = 192, CELL_H = 256;
/** Поля вокруг снимка: на мелких копиях соседние деревья не просвечивают друг в друга. */
const PAD = 0.05;
/** Дальние деревья лежат кусками 2×2 тайла. */
const CHUNK = 2;

/** Лист светится насквозь, когда солнце за ним; кора рассеивает свет обычно. */
class FoliageModel extends THREE.LightingModel {
  private readonly leaf: F;
  constructor(leaf: F) { super(); this.leaf = leaf; }
  override direct(input: unknown): void {
    const { lightDirection, lightColor, reflectedLight } = input as { lightDirection: V3; lightColor: V3; reflectedLight: { directDiffuse: V3 & { addAssign(v: V3): void } } };
    const nl = dot(normalView as unknown as V3, lightDirection), c = (diffuseColor as unknown as V4).rgb.div(Math.PI);
    // Лист гладкий и чуть восковой: повёрнутые к солнцу вспыхивают.
    const shine = max(dot(normalView as unknown as V3, normalize(lightDirection.add(positionViewDirection))), 0).pow(36).mul(0.03).mul(this.leaf).mul(Y.snow.oneMinus());
    const front = mix(max(nl, 0), max(nl.mul(0.8).add(0.2), 0), this.leaf), behind = max(nl.negate().mul(0.7).add(0.3), 0).mul(this.leaf).mul(0.42);
    reflectedLight.directDiffuse.addAssign(lightColor.mul(c).mul(vec3(front).add(mix(vec3(1.14, 1.16, 0.66), vec3(0.4), Y.snow).mul(behind))));
    reflectedLight.directDiffuse.addAssign(lightColor.mul(shine).mul(step(0, nl)));
  }
}

/** Чёткий край листа со сглаживанием по точкам экрана. */
const crisp = (a: F, threshold: number): F => a.sub(threshold).div(max(fwidth(a), 1e-4)).add(0.5).clamp(0, 1);
const paint = (rgb: V3, tint: F, rnd: F): V3 => rgb.mul(mix(vec3(0.76, 0.78, 0.98), vec3(1.05, 0.86, 0.8), tint)).mul(rnd.mul(0.26).add(0.78));

const at = () => attribute<'vec4'>('tree', 'vec4'), look = () => attribute<'vec4'>('look', 'vec4');
const away = (): F => length(at().xyz.sub(U.eye));

/** Смена подробности: новое дерево проявляется целиком и лишь потом тает прежнее, иначе сквозь оба видно небо. */
const arrive = (at: number, d: F): F => smoothstep(at - T.fade, at - T.fade / 2, d);
const leave = (at: number, d: F): F => smoothstep(at, at - T.fade / 2, d);

/** Свет неба, фонарей и города на листве и коре: солнце добавляется отдельно. */
const softLight = (c: V3, n: V3, ao: F, open: F, up: F): V3 =>
  c.mul(U.sky).mul(n.y.mul(0.32).add(0.68)).mul(open).mul(ao)
    // Свет, прошедший сквозь кроны сверху: под деревьями не темно, а зелено.
    .add(bounce(c, open).mul(ao)).add(c.mul(mix(vec3(1.02, 1.05, 0.8), vec3(1), Y.snow)).mul(U.key.mul(max(U.keyDir.y, 0.12)).mul(0.13).add(U.sky.mul(0.16))).mul(ao))
    .add(lampLight(c, smoothstep(14, 3, up).mul(0.62).mul(ao.mul(0.5).add(0.5)))).add(cityGlow(c, open.mul(ao)));

/** Рисунок веточки: летом с листвой, зимой голая. */
const sprig = (S: Surfaces, uv: V2, kind: F): V4 => {
  const c = mix(texture(S.leaves, uv), texture(S.twigs, uv), bareness(kind)) as unknown as V4;
  // Кадр в конце становится контрастнее и сочнее, поэтому сама листва приглушена: иначе она кислотная.
  return vec4(mix(vec3(dot(c.rgb, vec3(0.28, 0.62, 0.1))), c.rgb, 0.76), c.a) as unknown as V4;
};
/** Иней на голых веточках, снег на лапах ели и на толстых ветвях. */
const frosted = (c: V3, n: V3, leaf: F, kind: F, rnd: F): V3 => {
  const lies = smoothstep(0.25, 0.8, n.y.add(rnd.sub(0.5).mul(0.5))), bare = bareness(kind);
  return mix(c, SNOW, Y.snow.mul(mix(lies.mul(0.85), mix(lies.mul(0.8).add(0.06), lies.mul(0.35).add(0.3), bare), leaf))) as unknown as V3;
};

/** Дерево из ветвей и веточек. from, to: на каких расстояниях оно видно. */
function branchMaterial(S: Surfaces, from: number, to: number, fine: boolean): THREE.Material {
  const mat = new THREE.MeshLambertNodeMaterial({ side: THREE.DoubleSide, alphaToCoverage: true });
  const nk = attribute<'vec4'>('nk', 'vec4'), sh = attribute<'vec4'>('shade', 'vec4'), uv0 = attribute<'vec2'>('uv', 'vec2'), t = at(), l = look();
  const c = cos(l.x), s = sin(l.x), turn = (v: V3): V3 => vec3(v.x.mul(c).add(v.z.mul(s)), v.y, v.z.mul(c).sub(v.x.mul(s)));
  const d = away(), fade = arrive(from, d).mul(leave(to, d));
  // Ветер: дерево качается целиком, веточки дрожат каждая по-своему.
  const time = U.time, phase = t.x.mul(0.13).add(t.z.mul(0.17)), sway = sin(time.mul(0.85).add(phase)).mul(0.6).add(sin(time.mul(1.9).add(phase.mul(2.3))).mul(0.4)), own = time.mul(3.1).add(sh.z.mul(40)).add(positionGeometry.y);
  const wind = vec3(sway.mul(0.09), 0, sway.mul(0.06)).mul(positionGeometry.y.mul(0.1)).add(vec3(sin(own), sin(own.mul(1.3)).mul(0.6), cos(own.mul(0.9))).mul(0.034)).mul(sh.y);
  mat.positionNode = t.xyz.add(turn(positionGeometry).mul(t.w).add(wind).mul(step(0.001, fade)));
  const smoothN = varying(turn(nk.xyz)).normalize() as unknown as V3, leaf = varying(nk.w), kuv = varying(uv0), ao = varying(sh.x), tint = varying(l.y), rnd = varying(sh.z), shown = varying(fade), kind = varying(l.z);
  const near = smoothstep(0.45, 1.5, length(positionWorld.sub(cameraPosition)));
  const tex = sprig(S, kuv, kind), sharp = crisp(tex.a, 0.5);
  const wood = varying(sh.w.mul(SURFACE.birch - SURFACE.bark).add(SURFACE.bark)), rough = fine ? S.bump(wood, kuv, 1) : vec4(0.5, 0.5, 0.5, 1);
  // Рельеф коры и поворот каждого листа: у листьев оси веточки не нужны, наклоны всё равно случайные.
  const across = normalize(vec3(smoothN.z, 0, smoothN.x.negate()).add(vec3(1e-3, 0, 0))), alongN = cross(smoothN, across), lean = texture(S.tilt, kuv).xy.mul(2).sub(1).mul(leaf.mul(bareness(kind).oneMinus()).mul(0.62)), ribs = rough.xy.mul(2).sub(1).mul(leaf.oneMinus()).mul(1.5), slope = lean.add(ribs);
  const n = smoothN.add(across.mul(slope.x)).add(alongN.mul(slope.y)).normalize() as unknown as V3;
  // Побелка: в городе стволы вдоль улиц белят почти до пояса. Край неровный, снизу забрызгано.
  const tall = varying(positionGeometry.y.mul(t.w)), lime = varying(l.w).mul(leaf.oneMinus()).mul(smoothstep(0.05, -0.05, tall.sub(1.15).add(rough.z.sub(0.5).mul(0.22)))).mul(smoothstep(T.mid, T.mid - 40, varying(d))) as unknown as F;
  const plainBark = S.tone(wood, kuv, 1).mul(0.92).mul(rough.w.mul(0.45).add(0.55)), bark = mix(plainBark, vec3(0.6, 0.59, 0.55).mul(rough.z.mul(0.3).add(0.78)).mul(smoothstep(-0.1, 0.45, tall).mul(0.35).add(0.65)), lime.mul(0.9));
  const green = paint(tex.rgb, tint, rnd), colour: V3 = frosted(mix(bark, mix(leafSeason(green, kind, tint, rnd), tex.rgb, bareness(kind)), leaf) as unknown as V3, n, leaf, kind, rnd);
  const alpha = mix(float(1), sharp.mul(near), leaf).mul(shown);
  mat.colorNode = vec4(colour, alpha);
  mat.maskNode = alpha.greaterThan(0.01);
  mat.maskShadowNode = mix(float(1), tex.a, leaf).greaterThan(0.5).and(shown.greaterThan(0.5));
  mat.normalNode = transformNormalToView(n);
  const up = aboveGround(), open = varying(openSky(aboveGround()));
  mat.emissiveNode = softLight(colour, n, ao, open, up);
  mat.setupLightingModel = () => new FoliageModel(leaf.mul(step(kind.sub(TREE.spruce).abs(), 0.5).mul(-0.65).add(1)) as unknown as F) as never;
  return mat;
}

/** Дальнее дерево: снимок со стороны зрителя, свет считается по запечённым нормалям. */
function pictureMaterial(colour: THREE.Texture, normal: THREE.Texture, from: number = T.mid, to: number = T.far): THREE.MeshBasicNodeMaterial {
  const mat = new THREE.MeshBasicNodeMaterial({ side: THREE.DoubleSide, alphaToCoverage: true });
  const t = at(), l = look(), size = attribute<'vec2'>('size', 'vec2'), q = positionGeometry.xy, d = away();
  const fade = arrive(from, d).mul(smoothstep(to, to - 160, d));
  // С самолёта дерево видно сверху: картинка ложится на высоту кроны.
  const gaze = U.eye.sub(t.xyz), above = step(0.7, gaze.y.div(length(gaze))), k = t.w.mul(step(0.001, fade)), wide = size.x.mul(k).div(1 - PAD * 2);
  /** dir: на какую сторону дерево смотрит, в плоскости земли. */
  const face = (dir0: V2, top: F | number) => {
    const dir = mix(dir0, vec2(sin(l.x), cos(l.x)), top), side = mix(mod(floor(l.x.sub(atan(dir0.x, dir0.y)).div(Math.PI / 2).add(0.5)), SIDES), float(SIDES), top), right = vec3(dir.y, 0, dir.x.negate());
    const stand = vec3(0, q.y.sub(PAD).div(1 - PAD * 2).mul(size.y).mul(k), 0), lie = vec3(dir.x.negate(), 0, dir.y.negate()).mul(q.y.sub(0.5).mul(wide)).add(vec3(0, size.y.mul(k).mul(0.62), 0));
    return {
      right, position: t.xyz.add(right.mul(q.x.mul(wide))).add(mix(stand, lie, top)),
      // Снимок хранится сверху вниз.
      uv: vec2(l.w.mul(VIEWS).add(side).add(q.x).add(0.5).div(COLS), float(1).sub(l.z.add(q.y).div(TREE_COUNT))),
    };
  };
  const eye = face(normalize(U.eye.xz.sub(t.xz).add(vec2(1e-4, 0))), above), sun = face(normalize(U.keyDir.xz.add(vec2(1e-4, 0))), 0);
  mat.positionNode = eye.position;
  mat.castShadowPositionNode = sun.position;
  const kuv = varying(eye.uv), pic = texture(colour, kuv), nor = texture(normal, kuv), sharp = crisp(pic.a, 0.42), shown = varying(fade);
  mat.maskNode = sharp.mul(shown).greaterThan(0.01);
  mat.maskShadowNode = texture(colour, varying(sun.uv)).a.greaterThan(0.4).and(shown.greaterThan(0.5));
  const right = varying(eye.right), v = nor.xyz.mul(2).sub(1), n = normalize(right.mul(v.x).add(vec3(0, v.y, 0)).add(vec3(right.z.negate(), 0, right.x).mul(v.z))) as unknown as V3, ao = nor.w;
  const kind = varying(l.z), raw = pic.rgb.mul(pic.rgb) as unknown as V3, tone = varying(l.y), full = paint(raw, tone, float(0.5)), albedo = mix(full, leafSeason(full, kind, tone, hash(floor(kuv.x.mul(CELL_W * COLS / 5)).add(floor(kuv.y.mul(CELL_H * TREE_COUNT / 5)).mul(631)))), step(raw.r, raw.g).mul(bareness(kind).oneMinus())) as unknown as V3, up = varying(q.y.mul(size.y).mul(t.w)), open = varying(openSky(up));
  const nl = dot(n, U.keyDir), lit = max(nl.mul(0.8).add(0.2), 0).add(max(nl.negate().mul(0.7).add(0.3), 0).mul(0.3));
  mat.colorNode = vec4(albedo.mul(U.key).mul(lit).mul(farSun(up)).mul(ao.mul(ao).mul(0.8).add(0.12)).add(softLight(albedo, n, ao, open, up)), sharp.mul(shown));
  return mat;
}

interface Pool { mesh: THREE.Mesh; geometry: THREE.InstancedBufferGeometry; tree: THREE.InstancedBufferAttribute; look: THREE.InstancedBufferAttribute; n: number }
interface Chunk { x: number; z: number; seen: THREE.Mesh; far: number }
/** Деревья одного куска, пока он собирается. */
interface Bed { list: number[]; sizes: number[]; looks: number[]; low: number; high: number }

/** Все деревья города: вокруг игрока с ветвями, дальше снимками. */
export class Trees {
  readonly group = new THREE.Group();
  private readonly city: City;
  private readonly near: Pool[] = [];
  private readonly mid: Pool[] = [];
  private readonly chunks: Chunk[] = [];
  private readonly pictures: THREE.RenderTarget[];
  private readonly shapes: TreeShape[];
  private readonly studio: { targets: THREE.RenderTarget[]; shoot: () => void; dispose: () => void };
  private frozen = false;
  private readonly own = { yaw: 0, tint: 0, variant: 0 };
  private readonly tree = { x: 0, z: 0, kind: 0, scale: 0 };

  constructor(city: City, surfaces: Surfaces, renderer: THREE.WebGPURenderer) {
    this.city = city;
    const detailed = buildTrees(0), simple = buildTrees(1);
    const nearMat = branchMaterial(surfaces, -99, T.near, true), midMat = branchMaterial(surfaces, T.near, T.mid, false);
    const base = detailed.map(geometryOf);
    detailed.forEach((_, i) => { this.near.push(this.pool(base[i]!, nearMat, 110)); this.mid.push(this.pool(geometryOf(simple[i]!), midMat, 420)); });
    this.studio = photograph(renderer, detailed, base, surfaces);
    this.studio.shoot();
    this.pictures = this.studio.targets;
    this.shapes = detailed;
    this.plant(pictureMaterial(this.pictures[0]!.texture, this.pictures[1]!.texture), detailed);
  }

  private pool(base: THREE.BufferGeometry, mat: THREE.Material, max: number): Pool {
    const geometry = new THREE.InstancedBufferGeometry();
    for (const [name, a] of Object.entries(base.attributes)) geometry.setAttribute(name, a);
    geometry.setIndex(base.index);
    const make = (name: string) => { const a = new THREE.InstancedBufferAttribute(new Float32Array(max * 4), 4); a.setUsage(THREE.DynamicDrawUsage); geometry.setAttribute(name, a); return a; };
    const p: Pool = { mesh: new THREE.Mesh(geometry, mat), geometry, tree: make('tree'), look: make('look'), n: 0 };
    geometry.instanceCount = 0;
    Object.assign(p.mesh, { castShadow: true, receiveShadow: true, frustumCulled: false, visible: false, renderOrder: 3 });
    p.mesh.layers.enable(STATIC_LAYER);
    this.group.add(p.mesh);
    return p;
  }

  /** Раскладывает снимки по кускам: дальше их рисует видеокарта, без участия процессора. */
  private plant(mat: THREE.Material, shapes: TreeShape[]): void {
    const { files } = this.city, { trees } = files, d = files.index.detail, cols = d.x1 - d.x0 + 1, rows = d.z1 - d.z0 + 1, total = trees.from[trees.from.length - 1]!;
    const quad = new THREE.PlaneGeometry(1, 1).translate(0, 0.5, 0), { own } = this;
    const bed: Bed = { list: [], sizes: [], looks: [], low: 1e9, high: -1e9 };
    const add = (x: number, y: number, z: number, kind: number, scale: number) => {
      treeLook(x, z, own);
      const s = shapes[kind * TREE_VARIANTS + own.variant]!;
      bed.list.push(x, y, z, scale); bed.looks.push(own.yaw, own.tint, kind, own.variant); bed.sizes.push(s.half * 2, s.height);
      bed.low = Math.min(bed.low, y); bed.high = Math.max(bed.high, y + 26);
    };
    for (let cz = 0; cz < rows; cz += CHUNK) for (let cx = 0; cx < cols; cx += CHUNK) {
      for (let tz = cz; tz < Math.min(rows, cz + CHUNK); tz++) for (let tx = cx; tx < Math.min(cols, cx + CHUNK); tx++) {
        const id = tz * cols + tx;
        for (let i = trees.from[id]!; i < trees.from[id + 1]!; i++) { const x = (d.x0 + tx) * TILE + trees.xz[i * 2]! / 256, z = (d.z0 + tz) * TILE + trees.xz[i * 2 + 1]! / 256; add(x, this.city.heightAt(x, z), z, trees.kind[i]!, trees.kind[total + i]! / 128); }
      }
      const size = CHUNK * TILE;
      this.bed(bed, quad, mat, (d.x0 + cx) * TILE + size / 2, (d.z0 + cz) * TILE + size / 2, size, T.far);
    }
    // Лес вдоль дороги на Медеу: куски по 400 м.
    const g = this.city.gorge, blocks = new Map<string, number[]>(), size = 400;
    if (!g) return;
    g.ids.forEach((_, c) => { const k = `${Math.floor(g.cornerX(c) / size)} ${Math.floor(g.cornerZ(c) / size)}`; (blocks.get(k) ?? blocks.set(k, []).get(k)!).push(c); });
    const far = CONFIG.region.trees * 1.35, wood = pictureMaterial(this.pictures[0]!.texture, this.pictures[1]!.texture, T.mid, far), { tree } = this;
    for (const [k, cells] of blocks) {
      for (const c of cells) for (let i = g.treeFrom[c]!; i < g.treeFrom[c + 1]!; i++) { g.tree(c, i, tree); add(tree.x, g.heightIn(c, tree.x, tree.z), tree.z, tree.kind, tree.scale); }
      const [i, j] = k.split(' ').map(Number);
      this.bed(bed, quad, wood, (i! + 0.5) * size, (j! + 0.5) * size, size, far);
    }
  }

  private bed(q: Bed, quad: THREE.BufferGeometry, mat: THREE.Material, x: number, z: number, size: number, far: number): void {
    if (q.list.length) {
      const g = new THREE.InstancedBufferGeometry();
      g.setAttribute('position', quad.getAttribute('position')); g.setIndex(quad.getIndex());
      g.setAttribute('tree', new THREE.InstancedBufferAttribute(new Float32Array(q.list), 4));
      g.setAttribute('look', new THREE.InstancedBufferAttribute(new Float32Array(q.looks), 4));
      g.setAttribute('size', new THREE.InstancedBufferAttribute(new Float32Array(q.sizes), 2));
      g.instanceCount = q.list.length / 4;
      g.boundingSphere = new THREE.Sphere(new THREE.Vector3(x, (q.low + q.high) / 2, z), Math.hypot(size / 2 + 8, size / 2 + 8, (q.high - q.low) / 2));
      const seen = new THREE.Mesh(g, mat), caster = new THREE.Mesh(g, mat);
      seen.renderOrder = 4;
      // Тень от снимков нужна только дальней карте: ближняя их даже не перебирает.
      caster.castShadow = true; caster.layers.set(STATIC_LAYER);
      this.chunks.push({ x, z, seen, far: far + size * 0.71 });
      this.group.add(seen, caster);
    }
    q.list.length = q.sizes.length = q.looks.length = 0; q.low = 1e9; q.high = -1e9;
  }

  /** Кто из деревьев вокруг какой подробности. Вызывается раз в несколько метров. */
  refresh(x: number, z: number, eye = -1e4): void {
    const { files } = this.city, { trees } = files, d = files.index.detail, cols = d.x1 - d.x0 + 1, total = trees.from[trees.from.length - 1]!, slack = CONFIG.city.refresh + 4, r = T.mid + slack, up = Math.max(0, eye - this.city.heightAt(x, z));
    for (const p of this.near) p.n = 0;
    for (const p of this.mid) p.n = 0;
    if (up < r) for (let tz = Math.max(d.z0, Math.floor((z - r) / TILE)); tz <= Math.min(d.z1, Math.floor((z + r) / TILE)); tz++) for (let tx = Math.max(d.x0, Math.floor((x - r) / TILE)); tx <= Math.min(d.x1, Math.floor((x + r) / TILE)); tx++) {
      const id = (tz - d.z0) * cols + tx - d.x0;
      for (let i = trees.from[id]!; i < trees.from[id + 1]!; i++) {
        const px = tx * TILE + trees.xz[i * 2]! / 256, pz = tz * TILE + trees.xz[i * 2 + 1]! / 256, dist = Math.hypot(px - x, pz - z, up);
        if (dist > r) continue;
        this.place(px, this.city.heightAt(px, pz), pz, dist, trees.kind[i]!, trees.kind[total + i]! / 128, slack, true);
      }
    }
    const { gorge } = this.city, { tree } = this;
    if (gorge && up < r && !this.city.inside(x, z, r)) for (let b = z - r; b < z + r + 50; b += 50) for (let a = x - r; a < x + r + 50; a += 50) {
      const c = gorge.cellAt(a, b);
      if (c >= 0) for (let i = gorge.treeFrom[c]!; i < gorge.treeFrom[c + 1]!; i++) {
        gorge.tree(c, i, tree);
        const dist = Math.hypot(tree.x - x, tree.z - z, up);
        if (dist <= r) this.place(tree.x, gorge.heightIn(c, tree.x, tree.z), tree.z, dist, tree.kind, tree.scale, slack, false);
      }
    }
    for (const p of this.near) this.send(p);
    for (const p of this.mid) this.send(p);
  }
  private place(x: number, y: number, z: number, dist: number, kind: number, scale: number, slack: number, city: boolean): void {
    treeLook(x, z, this.own);
    // Белят целыми улицами и дворами, поэтому решает место, а не дерево.
    const lime = city && kind !== TREE.spruce && kind !== TREE.birch && whitewashed(x, z) ? 1 : 0;
    const k = kind * TREE_VARIANTS + this.own.variant;
    if (dist < T.near + slack) this.put(this.near[k]!, x, y, z, scale, kind, lime);
    if (dist > T.near - T.fade - slack) this.put(this.mid[k]!, x, y, z, scale, kind, lime);
  }
  private put(p: Pool, x: number, y: number, z: number, scale: number, kind: number, lime: number): void {
    if (p.n >= p.tree.count) return;
    const { own } = this;
    p.tree.setXYZW(p.n, x, y, z, scale); p.look.setXYZW(p.n++, own.yaw, own.tint, kind, lime);
  }
  private send(p: Pool): void {
    p.geometry.instanceCount = p.n;
    p.mesh.visible = p.n > 0;
    if (!p.n) return;
    for (const a of [p.tree, p.look]) { a.clearUpdateRanges(); a.addUpdateRange(0, p.n * 4); a.needsUpdate = true; }
  }

  /** Зимой дальние деревья переснимаются: те же снимки, но без листвы и в инее. */
  season(): void {
    const frozen = Y.snow.value > 0.5;
    if (frozen !== this.frozen) { this.frozen = frozen; this.studio.shoot(); }
  }

  update(camera: THREE.Vector3): void {
    for (const c of this.chunks) c.seen.visible = Math.hypot(c.x - camera.x, c.z - camera.z) < c.far;
  }

  /** Те же снимки для деревьев за подробной картой. */
  aerial(range: number): { material: THREE.Material; shapes: TreeShape[] } { return { material: pictureMaterial(this.pictures[0]!.texture, this.pictures[1]!.texture, -1e4, range), shapes: this.shapes }; }

  dispose(): void {
    this.group.traverse((o) => { if (o instanceof THREE.Mesh) { o.geometry.dispose(); (o.material as THREE.Material).dispose(); } });
    this.studio.dispose();
  }
}

const geometryOf = (s: TreeShape): THREE.BufferGeometry => {
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(s.position, 3));
  g.setAttribute('nk', new THREE.BufferAttribute(s.normal, 4, true));
  g.setAttribute('uv', new THREE.BufferAttribute(s.uv, 2));
  g.setAttribute('shade', new THREE.BufferAttribute(s.shade, 4, true));
  g.setIndex(new THREE.BufferAttribute(s.index, 1));
  return g;
};

/** Снимает каждое дерево с четырёх сторон: цвет и нормали. При запуске и когда приходит или уходит зима. */
function photograph(renderer: THREE.WebGPURenderer, shapes: TreeShape[], base: THREE.BufferGeometry[], S: Surfaces): { targets: THREE.RenderTarget[]; shoot: () => void; dispose: () => void } {
  const scene = new THREE.Scene(), camera = new THREE.OrthographicCamera(0, COLS, TREE_COUNT, 0, -50, 50), yaw = uniform(0).onObjectUpdate(({ object }) => object!.userData.yaw as number), kind = uniform(0).onObjectUpdate(({ object }) => object!.userData.kind as number) as unknown as F;
  const nk = attribute<'vec4'>('nk', 'vec4'), sh = attribute<'vec4'>('shade', 'vec4'), kuv = varying(attribute<'vec2'>('uv', 'vec2')), leaf = varying(nk.w), tex = sprig(S, kuv as unknown as V2, kind);
  // Корни уходят под землю и вылезли бы в верх соседнего снимка: тёмная чёрточка в небе над деревом.
  const plain = () => { const m = new THREE.MeshBasicNodeMaterial({ side: THREE.DoubleSide, fog: false, blending: THREE.NoBlending }); m.maskNode = mix(float(1), tex.a, leaf).mul(step(kind.add(PAD * 0.5), positionWorld.y)).greaterThan(0.5); return m; };
  const colour = plain(), normal = plain(), c = cos(yaw), s = sin(yaw), n = varying(vec3(nk.x.mul(c).add(nk.z.mul(s)), nk.y, nk.z.mul(c).sub(nk.x.mul(s)))).normalize();
  const bark = S.tone(varying(sh.w.mul(SURFACE.birch - SURFACE.bark).add(SURFACE.bark)), kuv, 1).mul(0.92), rgb: V3 = frosted(mix(bark, tex.rgb.mul(varying(sh.z).mul(0.26).add(0.78)).div(0.91), leaf) as unknown as V3, n as unknown as V3, leaf, kind, varying(sh.z));
  // Корень из яркости: тёмной зелени хватает восьми бит.
  colour.colorNode = vec4(rgb.clamp(0, 1).sqrt(), 1);
  normal.colorNode = vec4(n.mul(0.5).add(0.5), varying(sh.x));
  // Под прозрачным лежит цвет листвы: по краям уменьшенных копий не будет чужой каймы.
  const under: Record<number, [number, number, number]> = { [TREE.poplar]: [0.125, 0.16, 0.05], [TREE.elm]: [0.09, 0.125, 0.036], [TREE.oak]: [0.072, 0.105, 0.032], [TREE.birch]: [0.125, 0.16, 0.05], [TREE.spruce]: [0.032, 0.056, 0.033], [TREE.apple]: [0.09, 0.125, 0.036] };
  const meshes: THREE.Mesh[] = [], backs: THREE.Mesh[] = [], plane = new THREE.PlaneGeometry(COLS, 1);
  for (let kind = 0; kind < TREE_COUNT; kind++) {
    const m = new THREE.MeshBasicNodeMaterial({ fog: false, blending: THREE.NoBlending, depthWrite: false }), back = new THREE.Mesh(plane, m);
    m.colorNode = vec4(mix(vec3(...under[kind]!), vec3(...(kind === TREE.spruce ? [0.16, 0.19, 0.16] as const : [0.3, 0.28, 0.26] as const)), Y.snow).sqrt(), 0);
    back.position.set(COLS / 2, kind + 0.5, -20); back.renderOrder = -1;
    backs.push(back); scene.add(back);
    for (let k = 0; k < COLS; k++) {
      const i = kind * TREE_VARIANTS + Math.floor(k / VIEWS), q = shapes[i]!, mesh = new THREE.Mesh(base[i]!, colour), top = k % VIEWS === SIDES, a = top ? 0 : ((k % VIEWS) * Math.PI) / 2;
      mesh.userData.yaw = a; mesh.userData.kind = kind; mesh.frustumCulled = false; mesh.matrixAutoUpdate = false;
      const w = (1 - PAD * 2) / (q.half * 2);
      if (top) mesh.matrix.makeScale(w, w, 1 / q.height).multiply(new THREE.Matrix4().makeRotationX(Math.PI / 2)).setPosition(k + 0.5, kind + 0.5, 0);
      else mesh.matrix.makeScale(w, (1 - PAD * 2) / q.height, 1 / (q.half * 2)).multiply(new THREE.Matrix4().makeRotationY(a)).setPosition(k + 0.5, kind + PAD, 0);
      meshes.push(mesh); scene.add(mesh);
    }
  }
  camera.position.z = 0;
  const film = () => {
    const target = new THREE.RenderTarget(CELL_W * COLS, CELL_H * TREE_COUNT, { type: THREE.UnsignedByteType, format: THREE.RGBAFormat, colorSpace: THREE.NoColorSpace, minFilter: THREE.LinearMipmapLinearFilter, magFilter: THREE.LinearFilter, generateMipmaps: true, depthBuffer: true });
    target.texture.anisotropy = 2;
    return target;
  };
  const targets = [film(), film()], grey = new THREE.MeshBasicNodeMaterial({ fog: false, blending: THREE.NoBlending, depthWrite: false }), tinted = backs.map((b) => b.material as THREE.Material);
  grey.colorNode = vec4(0.5, 0.75, 0.75, 0.75);
  const shoot = () => {
    const before = renderer.getRenderTarget();
    targets.forEach((target, k) => {
      for (const mesh of meshes) mesh.material = k ? normal : colour;
      backs.forEach((b, i) => { b.material = k ? grey : tinted[i]!; });
      renderer.setRenderTarget(target); renderer.render(scene, camera);
    });
    renderer.setRenderTarget(before);
  };
  return { targets, shoot, dispose: () => { plane.dispose(); for (const m of [colour, normal, grey, ...tinted]) m.dispose(); for (const t of targets) t.dispose(); } };
}
