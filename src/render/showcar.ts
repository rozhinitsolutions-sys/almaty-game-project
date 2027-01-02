import * as THREE from 'three/webgpu';
import { abs, attribute, cameraPosition, dot, float, floor, fract, length, max, mix, normalize, normalWorld, positionGeometry, positionWorld, pow, smoothstep, step, texture, varying, vec2, vec3 } from 'three/tsl';
import { POSE, type Parked } from '../sim/parked';
import { RARE } from '../world/kindSpecs';
import type { PackedMesh } from '../world/models';
import { SHOW } from '../world/showcar';
import { hullOf, packedGeometry, paintOf, plateMap, PLATES, type PaintInputs } from './cars';
import { CAR_SHAPES } from '../world/carShapes';
import { crumple, scars } from './dents';
import { gloss } from './gloss';
import { bumped } from './wheels';
import { Y } from './seasons';
import { U, type F, type V2, type V3, type V4 } from './light';

const HULL = hullOf(CAR_SHAPES.find((c) => c.id === 'coupe')!);
const { ID } = SHOW, NEAR = 3, FAR = 6, CLOSE = 32, VIEW = 210;

/** Материал спорткара: деталь узнаётся по номеру в вершине. */
function skin(noise: THREE.Texture, i: PaintInputs): THREE.Material {
  const e = varying(attribute<'vec4'>('extra', 'vec4')) as unknown as V4, id = floor(e.x.mul(255).add(0.5)), is = (k: number): F => step(abs(id.sub(k)), 0.5), p = varying(positionGeometry) as unknown as V3;
  const paint = is(ID.paint), trim = is(ID.trim), rim = is(ID.rim), disc = is(ID.disc), mirror = is(ID.mirror), metal = is(ID.metal), head = is(ID.head), brake = is(ID.brake), signal = is(ID.signal), plate = is(ID.plate);
  const tyre = is(ID.tyre), seat = is(ID.seat), caliper = is(ID.caliper), dash = is(ID.dash);
  // Металлик: мелкие блёстки в краске видны вблизи, снизу кузов чуть пыльный.
  const grain = texture(noise, vec2(p.x.add(p.y), p.z).mul(9) as unknown as V2).r, dust = smoothstep(0.55, 0.1, p.y).mul(texture(noise, vec2(p.z, p.y.add(p.x)).div(1.4) as unknown as V2).r).mul(0.4);
  const cap: F = i.snow ? Y.snow.mul(i.snow).mul(smoothstep(0.62, 0.85, (normalWorld as unknown as V3).y)) : float(0) as F;
  const scar = i.hurt ? scars(noise, p, i.hurt, HULL) : null, tint = i.paint.mul(grain.mul(0.24).add(0.88)) as unknown as V3;
  const coat = mix(scar ? mix(tint, mix(vec3(0.055, 0.05, 0.047), vec3(0.34, 0.33, 0.32), scar.shiny), scar.bare) as unknown as V3 : tint, vec3(0.2, 0.17, 0.13), dust) as unknown as V3, row = floor(fract(i.seed.mul(57.3)).mul(PLATES.length)), plateC = texture(plateMap(), vec2(e.z, float(1).sub(row.add(e.w.oneMinus()).div(PLATES.length))) as unknown as V2).rgb;
  const pick = (list: readonly (readonly [F, V3])[], other: V3): V3 => list.reduce<V3>((o, [k, v]) => mix(o, v, k) as unknown as V3, other);
  const albedo = pick([[paint, mix(coat.mul(0.6), vec3(0.8), cap) as unknown as V3], [trim, vec3(0.018)], [seat, mix(vec3(0.03), i.paint, 0.35) as unknown as V3], [tyre, vec3(0.022)], [plate, plateC.mul(0.85) as unknown as V3], [caliper, vec3(0.3, 0.012, 0.008)], [disc, vec3(0.08)], [metal, vec3(0.06)], [brake, vec3(0.16, 0.004, 0.003)], [signal, vec3(0.2, 0.07, 0.01)], [head, vec3(0.3)]], vec3(0.017));
  const f0 = pick([[paint, coat.mul(0.42).add(0.03) as unknown as V3], [trim, vec3(0.07)], [rim, vec3(0.62, 0.63, 0.65)], [mirror, vec3(0.8)], [disc, vec3(0.42)], [metal, vec3(0.3)], [caliper, vec3(0.1, 0.03, 0.03)]], vec3(0.035));
  const rough = [[paint, mix(float(0.36), float(0.95), cap)], [trim, float(0.34)], [rim, float(0.16)], [mirror, float(0.03)], [disc, float(0.38)], [metal, float(0.4)], [max(brake, max(signal, head)), float(0.12)], [caliper, float(0.3)], [plate, float(0.4)]].reduce<F>((o, [k, v]) => mix(o, v!, k!) as F, float(0.72) as F);
  const eye = max(dot(normalWorld as unknown as V3, normalize(cameraPosition.sub(positionWorld))), 0), beam = pow(eye, 2).mul(0.7).add(0.4), turn = mix(i.right, i.left, step(0, p.x));
  const glow = vec3(1, 0.94, 0.86).mul(head).mul(i.head.mul(11).mul(beam).add(U.night.oneMinus().mul(0.25))).add(vec3(1, 0.03, 0.012).mul(brake).mul(i.head.mul(0.8).add(i.brake.mul(6)).add(0.02))).add(vec3(1, 0.36, 0.03).mul(signal).mul(turn).mul(6)).add(vec3(1, 0.5, 0.12).mul(dash).mul(i.head).mul(0.12));
  const mat = gloss(noise, { albedo, f0, rough, coat: paint.mul(scar ? scar.bare.oneMinus() : float(1)).mul(dust.oneMinus()).mul(cap.oneMinus()).add(max(head, max(brake, signal)).mul(0.6)).add(trim.mul(0.35)) as F, shade: e.y.mul(e.y).mul(0.85).add(0.15) as F, emissive: (i.within ? glow.add(albedo.add(vec3(0.02, 0.019, 0.018)).mul(max(seat, max(is(ID.lining), max(is(ID.black), dash)))).mul(U.sky.x.add(U.sky.y).add(U.sky.z).div(3)).mul(i.within).mul(smoothstep(0.25, 0.85, p.y)).mul(1.1)) : glow) as unknown as V3 });
  if (i.hurt) { mat.positionNode = crumple(i.hurt, HULL) as never; mat.normalNode = bumped(scar!.height.mul(paint) as F) as never; }
  return mat;
}

/** Стекло без рисунка: тонировка и отражение улицы, в дождь мелкие капли. */
function pane(noise: THREE.Texture, hurt: V4 | null = null): THREE.Material {
  const v = normalize(cameraPosition.sub(positionWorld)), graze = pow(float(1).sub(max(abs(dot(normalWorld as unknown as V3, v)), 0)), 5), tint = 0.34, mat = gloss(noise, { albedo: vec3(0.004, 0.006, 0.006), f0: vec3(0.05), rough: float(0.03), coat: float(0.7), shade: float(1) }, { transparent: true, depthWrite: false });
  const p = varying(positionGeometry), g = vec2(p.x.add(p.y.mul(0.4)), p.z.add(p.y)).div(0.026), cell = floor(g), h = fract(cell.x.mul(0.754877).add(cell.y.mul(0.569841)).add(fract(cell.x.mul(cell.y).mul(0.137)))), o = fract(g).sub(vec2(h.mul(0.4).add(0.3), fract(h.mul(57)).mul(0.4).add(0.3))), bead = smoothstep(1, 0.7, length(o).div(h.mul(0.2).add(0.1))).mul(step(fract(h.mul(733)), U.wet.mul(0.5)));
  const alpha = max(graze.mul(1 - tint).add(tint), bead.mul(0.55));
  mat.colorNode = THREE.TSL.vec4(vec3(0.004, 0.006, 0.006), alpha) as never;
  mat.emissiveNode = (mat.emissiveNode as unknown as V3).div(max(alpha, tint)).add(U.sky.mul(bead).mul(smoothstep(0.2, -0.3, o.y)).mul(0.25)) as never;
  if (hurt) mat.positionNode = crumple(hurt, HULL) as never;
  return mat;
}

/** Колёса и кузов одной сеткой: у стоящей машины ничего не движется. */
function whole(models: Map<string, PackedMesh>, names: readonly string[], wheels: boolean): THREE.BufferGeometry {
  const list = names.map((n) => ({ m: models.get(n)!, x: 0, z: 0, k: 1 }));
  if (wheels) for (const x of [1, -1]) for (const z of SHOW.rows) list.push({ m: models.get('wheel')!, x: x * SHOW.track, z, k: SHOW.wheel });
  const n = list.reduce((s, v) => s + v.m.position.length, 0), t = list.reduce((s, v) => s + v.m.index.length, 0), position = new Float32Array(n), normal = new Float32Array(n), extra = new Uint8Array((n / 3) * 4), index = new Uint32Array(t);
  let a = 0, b = 0;
  for (const { m, x, z, k } of list) {
    for (let i = 0; i < m.position.length; i += 3) { position[a + i] = m.position[i]! * k * (k === 1 ? 1 : WIDE) + x; position[a + i + 1] = m.position[i + 1]! * k + (k === 1 ? 0 : k); position[a + i + 2] = m.position[i + 2]! * k + z; }
    normal.set(m.normal, a); extra.set(m.extra!, (a / 3) * 4);
    for (let i = 0; i < m.index.length; i++) index[b + i] = m.index[i]! + a / 3;
    a += m.position.length; b += m.index.length;
  }
  return packedGeometry({ name: '', position, normal, extra, index } as unknown as PackedMesh);
}
/** Колесо чуть уже исходного: иначе торчит из арок. */
const WIDE = 0.92;

/** Всё, из чего складывается машина игрока. */
export interface ShowParts { body: THREE.Mesh[]; doors: readonly [THREE.Group, THREE.Group]; wheel: THREE.BufferGeometry; tread: THREE.Material }
export function showParts(models: Map<string, PackedMesh>, noise: THREE.Texture, inputs: PaintInputs): ShowParts {
  const mat = skin(noise, inputs), glass = pane(noise, inputs.hurt ?? null), solid = (n: string) => { const m = new THREE.Mesh(packedGeometry(models.get(n)!), mat); m.castShadow = m.receiveShadow = true; return m; }, clear = (n: string) => { const m = new THREE.Mesh(packedGeometry(models.get(n)!), glass); m.renderOrder = 5; return m; };
  const door = (s: string) => { const g = new THREE.Group(); g.add(solid(`door${s}`), clear(`door${s}g`)); return g; };
  return { body: [solid('body'), clear('glass')], doors: [door('L'), door('R')], wheel: packedGeometry(models.get('wheel')!).scale(WIDE, 1, 1), tread: mat };
}

/** Спорткары на стоянках: ближние целиком, дальние одной грубой сеткой. */
export class RareView {
  readonly group = new THREE.Group();
  private readonly near: THREE.InstancedMesh;
  private readonly far: THREE.InstancedMesh;
  private readonly glass: THREE.InstancedMesh;
  private readonly paints: readonly [THREE.InstancedBufferAttribute, THREE.InstancedBufferAttribute];
  private readonly parked: Parked;
  private readonly m = new THREE.Matrix4();
  private readonly p = new THREE.Vector3();
  private readonly q = new THREE.Quaternion();
  private readonly q2 = new THREE.Quaternion();
  private readonly one = new THREE.Vector3(1, 1, 1);
  private readonly colour = new THREE.Color();

  constructor(parked: Parked, models: Map<string, PackedMesh>, noise: THREE.Texture) {
    this.parked = parked;
    const paint = attribute<'vec4'>('iPaint', 'vec4') as unknown as V4, off = float(0) as unknown as F, mat = skin(noise, { paint: paint.rgb as unknown as V3, seed: paint.a as unknown as F, brake: off, left: off, right: off, head: off, snow: float(1) as unknown as F });
    const make = (g: THREE.BufferGeometry, m: THREE.Material, n: number, cast: boolean) => { const mesh = new THREE.InstancedMesh(g, m, n); mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage); mesh.castShadow = cast; mesh.receiveShadow = true; mesh.frustumCulled = false; mesh.count = 0; mesh.visible = false; this.group.add(mesh); return mesh; };
    const tint = (g: THREE.BufferGeometry, n: number) => { const a = new THREE.InstancedBufferAttribute(new Float32Array(n * 4), 4).setUsage(THREE.DynamicDrawUsage) as THREE.InstancedBufferAttribute; g.setAttribute('iPaint', a); return a; };
    const a = whole(models, ['body', 'doorL', 'doorR'], true), b = packedGeometry(models.get('far')!);
    this.paints = [tint(a, NEAR), tint(b, FAR)];
    this.near = make(a, mat, NEAR, true); this.far = make(b, mat, FAR, true); this.glass = make(whole(models, ['glass', 'doorLg', 'doorRg'], false), pane(noise), NEAR, false);
    this.glass.renderOrder = 5;
  }

  update(alpha: number, cam: THREE.Vector3): void {
    const { near, far, glass, m, p, q } = this;
    near.count = far.count = glass.count = 0;
    for (const t of this.parked.tiles) {
      if (this.parked.misses(t, cam.x, cam.z, VIEW)) continue;
      for (let i = 0; i < t.n; i++) {
        if (t.kind[i] !== RARE || t.gone[i]) continue;
        const o = i * POSE, a = t.prev, b = t.pose, d = Math.hypot(b[o]! - cam.x, b[o + 2]! - cam.z), close = d < CLOSE && near.count < NEAR, mesh = close ? near : far;
        if (d > VIEW || (!close && far.count >= FAR)) continue;
        p.set(a[o]! + (b[o]! - a[o]!) * alpha, a[o + 1]! + (b[o + 1]! - a[o + 1]!) * alpha, a[o + 2]! + (b[o + 2]! - a[o + 2]!) * alpha);
        q.set(a[o + 3]!, a[o + 4]!, a[o + 5]!, a[o + 6]!).slerp(this.q2.set(b[o + 3]!, b[o + 4]!, b[o + 5]!, b[o + 6]!), alpha);
        m.compose(p, q, this.one);
        const c = this.colour.set(rarePaint(t.colour[i]!)), n = mesh.count++;
        this.paints[close ? 0 : 1].setXYZW(n, c.r, c.g, c.b, (t.colour[i]! * 0.137) % 1); mesh.setMatrixAt(n, m);
        if (close) glass.setMatrixAt(glass.count++, m);
      }
    }
    for (const v of [near, far, glass]) { v.visible = v.count > 0; if (v.count) v.instanceMatrix.needsUpdate = true; }
    for (const v of this.paints) v.needsUpdate = true;
  }
}
/** Спорткары яркие. */
const BRIGHT = [0x7d0f0c, 0x0c2f6b, 0xb8bcc0, 0xc06a08, 0x101216, 0x0d4a36];
export const rarePaint = (seed: number): number => BRIGHT[seed % BRIGHT.length]!;
export const anyPaint = (seed: number, kind: number): number => (kind === RARE ? rarePaint(seed) : paintOf(seed, kind));
