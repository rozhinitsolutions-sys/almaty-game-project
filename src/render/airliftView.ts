import * as THREE from 'three/webgpu';
import { abs, dFdx, dFdy, float, length, max, positionGeometry, smoothstep, uniform, uv, varying, vec3 } from 'three/tsl';
import { CONFIG } from '../config';
import type { Airlift } from '../sim/airlift';
import type { Glows } from './glow';
import { gloss } from './gloss';
import { crateGeometry, crateMaterial } from './heliView';
import { U, type F, type V3 } from './light';

const R = CONFIG.airlift.ring, TALL = 70;
/** Куда садиться: круг на крыше, огни по краю, столб света издалека. И оставленный ящик. */
export class AirliftView {
  readonly group = new THREE.Group();
  private readonly mark = new THREE.Group();
  private readonly crate: THREE.Mesh;
  private readonly strength = uniform(0);
  private readonly fill = uniform(0);
  private readonly lift: Airlift;
  private time = 0;

  constructor(lift: Airlift, noise: THREE.Texture) {
    this.lift = lift;
    const q = varying(uv()).sub(0.5).mul(R * 2), r = length(q), px = max(length(dFdx(q)), length(dFdy(q))).max(1e-3), cut = (d: F): F => d.div(px).add(0.5).clamp(0, 1) as F, x = abs(q.x), y = abs(q.y);
    const ring = cut(float(0.16).sub(abs(r.sub(R - 0.3))) as F), arm = max(cut(max(abs(x.sub(0.8)).sub(0.17), y.sub(1.3)).negate() as F), cut(max(y.sub(0.16), x.sub(0.8)).negate() as F));
    // Пока идёт разгрузка, круг заполняется.
    const full = cut(this.fill.mul(R - 0.6).sub(r) as F).mul(0.35), paint = max(ring, arm), tone = vec3(0.86, 0.45, 0.03);
    const plate = new THREE.Mesh(new THREE.PlaneGeometry(R * 2, R * 2).rotateX(-Math.PI / 2), gloss(noise, { albedo: tone as unknown as V3, f0: vec3(0.04) as unknown as V3, rough: float(0.8) as F, coat: float(0) as F, shade: float(1) as F, emissive: tone.mul(U.sky.y.mul(0.5).add(U.night.mul(0.5))) as V3, alpha: max(paint, full) as F }, { transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -3, polygonOffsetUnits: -3 }));
    plate.position.y = 0.03; plate.renderOrder = 2; plate.receiveShadow = true;
    const glow = new THREE.MeshBasicNodeMaterial({ transparent: true, depthWrite: false, side: THREE.DoubleSide, fog: false }), h = varying(positionGeometry).y.div(TALL);
    glow.colorNode = vec3(1, 0.4, 0.03).mul(U.sky.y.mul(1.9).add(0.35)); glow.opacityNode = h.oneMinus().pow(1.4).mul(smoothstep(0, 0.01, h)).mul(this.strength);
    const column = new THREE.Mesh(new THREE.CylinderGeometry(R - 0.3, R - 0.3, TALL, 40, 1, true).translate(0, TALL / 2, 0), glow);
    column.renderOrder = 7;
    this.mark.add(plate, column);
    this.crate = new THREE.Mesh(crateGeometry(), crateMaterial(noise)); this.crate.castShadow = this.crate.receiveShadow = true;
    this.group.add(this.mark, this.crate);
    this.mark.visible = this.crate.visible = false;
  }

  update(dt: number, night: number, eye: THREE.Vector3, glows: Glows): void {
    const { lift, mark, crate } = this, to = lift.on ? lift.haul!.to : null, d = lift.dropped;
    this.time += dt;
    crate.visible = d.on; if (d.on) crate.position.set(d.x, d.y, d.z);
    mark.visible = to !== null;
    if (!to) return;
    mark.position.set(to.x, to.y, to.z);
    const far = Math.hypot(eye.x - to.x, eye.y - to.y, eye.z - to.z);
    // Вблизи столб гаснет, чтобы не мешать садиться.
    this.strength.value = Math.min(1, Math.max(0, (far - 35) / 90)) * (0.42 - night * 0.2);
    this.fill.value = lift.unload;
    for (let i = 0; i < 8; i++) { const a = (i / 8) * Math.PI * 2, on = 0.45 + 0.55 * Math.max(0, Math.sin(this.time * 4 - i * 0.785)); glows.add(to.x + Math.sin(a) * R, to.y + 0.15, to.z + Math.cos(a) * R, 0.5 + far * 0.004, 1, 0.5, 0.08, on * (0.35 + night * 0.5)); }
  }
}
