import * as THREE from 'three/webgpu';
import { abs, attribute, dot, float, length, max, mix, normalize, positionGeometry, reflect, smoothstep, step, texture, uniform, varying, vec2, vec3 } from 'three/tsl';
import { CONFIG } from '../config';
import { glassOf } from '../world/carMaps';
import { type CarShape, SEATS } from '../world/carShapes';
import type { PackedMesh } from '../world/models';
import { SHOW } from '../world/showcar';
import { U, type F, type V2, type V3 } from './light';

const M = CONFIG.render.mirrors, [TX, TY] = M.lens;

/**
 * Зеркала салона. Улица позади рисуется один раз широкой полосой, а каждое зеркало само находит в ней свой кусок
 * по направлению отражённого луча. Поэтому картинка в них верно едет, когда поворачиваешь голову.
 */
export class Rear {
  readonly target = new THREE.RenderTarget(M.size[0], M.size[1], { type: THREE.HalfFloatType, samples: 4, depthTexture: new THREE.DepthTexture(M.size[0], M.size[1]) });
  private readonly camera = new THREE.PerspectiveCamera((Math.atan(TY) * 360) / Math.PI, TX / TY, 0.3, M.far);
  private wait = 0;
  constructor() { this.target.texture.generateMipmaps = false; }

  /** stern — где у машины заднее стекло. Камера стоит у заднего стекла и смотрит назад вдоль машины. every: через сколько кадров обновлять. */
  render(renderer: THREE.WebGPURenderer, scene: THREE.Scene, car: THREE.Object3D, cabin: THREE.Object3D, stern: number, hide: readonly (THREE.Object3D | undefined)[], every: number): boolean {
    if (this.wait-- > 0) return false;
    this.wait = every - 1;
    const { camera } = this;
    cabin.updateWorldMatrix(true, false);
    // Камера и так смотрит вдоль −Z, а у машины это назад: поворот общий.
    camera.position.set(0, M.height, stern).applyMatrix4(cabin.matrixWorld); cabin.getWorldQuaternion(camera.quaternion); camera.updateMatrixWorld();
    for (let i = 0; i < hide.length; i++) { const o = hide[i]; this.was[i] = o?.visible === true; if (o) o.visible = false; }
    const own = car.visible; car.visible = false;
    renderer.setRenderTarget(this.target); renderer.render(scene, camera); renderer.setRenderTarget(null);
    car.visible = own;
    for (let i = 0; i < hide.length; i++) if (hide[i] && this.was[i]) hide[i]!.visible = true;
    return true;
  }
  private readonly was: boolean[] = [];
  /** Сел в машину: старая картинка не нужна. */
  fresh(): void { this.wait = 0; }
}
export const REAR = new Rear();

export interface Plate { centre: THREE.Vector3; normal: THREE.Vector3; geometry: THREE.BufferGeometry; /** 0 в салоне, 1 слева, −1 справа. */ side: number }

/** Где висит зеркало в салоне: высота и место вперёд. У крутого стекла ближе к водителю, иначе оно окажется снаружи. */
export const hangs = (c: CarShape): readonly [number, number] => { const [a, b] = c.windshield; return [b[1] - 0.085, b[0] + Math.min(0.1, (0.085 * (a[0] - b[0])) / (b[1] - a[1]) - 0.05)]; };
/** Пластинка со скруглёнными углами, лицом назад. */
function pane(w: number, h: number, r: number): THREE.BufferGeometry {
  const s = new THREE.Shape(), x = w / 2 - r, y = h / 2 - r;
  s.absarc(x, y, r, 0, Math.PI / 2); s.absarc(-x, y, r, Math.PI / 2, Math.PI); s.absarc(-x, -y, r, Math.PI, Math.PI * 1.5); s.absarc(x, -y, r, Math.PI * 1.5, Math.PI * 2);
  return new THREE.ShapeGeometry(s, 8).rotateY(Math.PI);
}

/** Как повёрнуто зеркало, чтобы водитель видел в нём want. */
export const tuned = (eye: THREE.Vector3, at: THREE.Vector3, want: THREE.Vector3): THREE.Vector3 => eye.clone().sub(at).normalize().add(want.clone().normalize()).normalize();

/** Зеркальные треугольники подробного спорткара: они стоят на дверях. */
function cutOut(m: PackedMesh, id: number): THREE.BufferGeometry {
  const p: number[] = [], e = m.extra!;
  for (let i = 0; i < m.index.length; i += 3) if (e[m.index[i]! * 4] === id) for (let k = 0; k < 3; k++) { const v = m.index[i + k]!; p.push(m.position[v * 3]!, m.position[v * 3 + 1]!, m.position[v * 3 + 2]!); }
  return new THREE.BufferGeometry().setAttribute('position', new THREE.Float32BufferAttribute(p, 3));
}

/** Три зеркала машины. Наружные чуть выпуклые, поэтому захватывают больше. */
export function platesOf(c: CarShape, eye: THREE.Vector3, show: Map<string, PackedMesh> | null): Plate[] {
  const out: Plate[] = [], add = (geometry: THREE.BufferGeometry, side: number, want: THREE.Vector3) => {
    geometry.computeBoundingBox(); const centre = geometry.boundingBox!.getCenter(new THREE.Vector3());
    out.push({ geometry, side, centre, normal: tuned(eye, centre, want) });
  };
  if (!show) {
    const [my, mz] = hangs(c), [r0, r1] = c.rear, [mx, sy, sz] = c.mirror;
    add(pane(0.216, 0.05, 0.011).rotateX(-0.12).translate(0, my, mz - 0.0132), 0, new THREE.Vector3(0, r0[1] * 0.25 + r1[1] * 0.75 - my, (r0[0] + r1[0]) / 2 - mz));
    for (const s of [1, -1]) add(pane(0.2, 0.128, 0.04).translate(s * (mx + 0.045), sy, sz - 0.0335), s, new THREE.Vector3(s * M.out, M.down, -1));
  } else for (const [n, s] of [['doorL', 1], ['doorR', -1]] as const) {
    const g = cutOut(show.get(n)!, SHOW.ID.mirror); g.computeBoundingBox();
    const at = g.boundingBox!.getCenter(new THREE.Vector3()), lift = eye.clone().sub(at).setLength(0.004);
    add(g.translate(lift.x, lift.y, lift.z), s, new THREE.Vector3(s * M.out, M.down, -1));
  }
  return out;
}

/** Все зеркала машины одной сеткой. */
export function mirrorMesh(c: CarShape, eye: THREE.Vector3, show: Map<string, PackedMesh> | null, paint: V3): { mesh: THREE.Mesh; eye: { value: THREE.Vector3 }; live: { value: number } } {
  const P: number[] = [], C: number[] = [], N: number[] = [];
  for (const { geometry, side, centre, normal } of platesOf(c, eye, show)) {
    const g = geometry.index ? geometry.toNonIndexed() : geometry, a = g.getAttribute('position');
    for (let i = 0; i < a.count; i++) { P.push(a.getX(i), a.getY(i), a.getZ(i)); C.push(centre.x, centre.y, centre.z, side); N.push(normal.x, normal.y, normal.z); }
    geometry.dispose(); if (g !== geometry) g.dispose();
  }
  const g = new THREE.BufferGeometry().setAttribute('position', new THREE.Float32BufferAttribute(P, 3)).setAttribute('hub', new THREE.Float32BufferAttribute(C, 4)).setAttribute('face', new THREE.Float32BufferAttribute(N, 3));
  const at = uniform(eye.clone()), live = uniform(1), mat = new THREE.MeshBasicNodeMaterial({ fog: false, side: THREE.DoubleSide });
  mat.colorNode = seen(c, show !== null, at as unknown as V3, paint, live as unknown as F);
  const mesh = new THREE.Mesh(g, mat); mesh.frustumCulled = false; mesh.name = 'Зеркала';
  return { mesh, live, eye: at as unknown as { value: THREE.Vector3 } };
}

function seen(c: CarShape, low: boolean, eye: V3, paint: V3, live: F): V3 {
  const p = varying(positionGeometry) as unknown as V3, hub = varying(attribute<'vec4'>('hub', 'vec4')), face = varying(attribute<'vec3'>('face', 'vec3')) as unknown as V3;
  const side = hub.w as unknown as F, outer = step(0.5, abs(side)), bent = normalize(face.add(p.sub(hub.xyz).mul(outer).div(M.radius)));
  const d = reflect(normalize(p.sub(eye)), bent).toVar() as unknown as V3, back = max(d.z.negate(), 0.05);
  const q = vec2(d.x.div(back).div(TX), d.y.div(back).div(TY)), shot = texture(REAR.target.texture, vec2(q.x.mul(0.5).add(0.5), float(0.5).sub(q.y.mul(0.5))).clamp(0.002, 0.998) as unknown as V2).rgb as unknown as V3;
  const lum = U.sky.x.add(U.sky.y).add(U.sky.z).div(3), street = mix(mix(vec3(0.13), vec3(0.75), smoothstep(-0.04, 0.05, d.y)).mul(lum), shot, live) as unknown as V3, dark = vec3(0.09, 0.085, 0.078).mul(lum).add(0.0006) as unknown as V3;

  // В салоне вокруг заднего стекла видно обшивку, в самом стекле — подголовники заднего ряда.
  const [r0, r1] = c.rear, w = glassOf(c), k = (r1[0] - r0[0]) / (r1[1] - r0[1]), wide = Math.max(...c.plan.map((v) => v[1]));
  const t = float(r0[0]).add(p.y.sub(r0[1]).mul(k)).sub(p.z).div(d.z.sub(d.y.mul(k)).min(-0.05)), gx = p.x.add(d.x.mul(t)), gy = p.y.add(d.y.mul(t)), v = gy.sub(r0[1]).div(r1[1] - r0[1]);
  const half = mix(float(w.widthAt(r0[1]) - 0.1), float(w.widthAt(r1[1]) - 0.1), v.clamp(0, 1)), e = float(0.012), pane = smoothstep(half.add(e), half.sub(e), abs(gx)).mul(smoothstep(0, 0.05, v)).mul(smoothstep(1, 0.95, v));
  let heads: F = float(0) as F, plump: F = float(0) as F;
  const rows = SEATS[c.id]!, belt = c.windshield[0][1];
  rows.forEach((z, i) => {
    const s = float(z - 0.13).sub(p.z).div(d.z.min(-0.05)), hx = abs(p.x.add(d.x.mul(s))).sub(i ? wide * 0.36 : wide * 0.42), hy = p.y.add(d.y.mul(s)).sub(belt + 0.2), r = length(max(vec2(abs(hx).sub(0.085), abs(hy).sub(0.045)), 0));
    heads = max(heads, smoothstep(0.05, 0.042, r)) as F; plump = max(plump, smoothstep(0.05, 0, r).mul(smoothstep(-0.12, 0.1, hy).mul(0.75).add(0.25))) as F;
  });
  const cabin = mix(mix(dark, street.mul(0.82), pane), vec3(0.15, 0.14, 0.13).mul(lum).mul(plump).add(dark.mul(0.5)), heads) as unknown as V3;

  // У наружных внутренний край занимает свой борт: крашеный низ и тёмные стёкла.
  const body = wide - (low ? 0.04 : 0.02), sx = side.mul(body), f = sx.sub(p.x).div(d.x.mul(side).min(-0.0001).mul(side)), fz = p.z.add(d.z.mul(f)), fy = p.y.add(d.y.mul(f)), hit = step(d.x.mul(side), -0.0002).mul(smoothstep(0, 0.05, fz.sub(Math.min(...c.side.map((o) => o[0])) + 0.12))).mul(step(fy, r1[1]));
  const lit = max(dot(U.keyDir, vec3(side, 0.35, 0)), 0), steel = paint.mul(lum.mul(0.62).add(U.key.x.mul(lit).mul(0.16))).add(lum.mul(0.045)), flank = mix(steel, vec3(0.05, 0.055, 0.06).mul(lum), smoothstep(belt - 0.01, belt + 0.01, fy)) as unknown as V3;
  return mix(cabin, mix(street.mul(0.86), flank, hit), outer) as unknown as V3;
}
