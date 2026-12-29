import * as THREE from 'three/webgpu';
import { attribute, float, mix, normalGeometry, normalWorld, positionGeometry, positionLocal, sin, uniform, varying, vec3 } from 'three/tsl';
import type { Chute } from '../sim/chute';
import { gloss } from './gloss';
import { merge } from './geometry';
import { U, type F, type V3 } from './light';

const CELLS = 9, LINE = 6.1, SPREAD = 0.62, CHORD = 2.75;
/** Точка купола: u поперёк −1..1, t вдоль хорды 0..1, side верх или низ. */
function cloth(u: number, t: number, side: number, out: number[]): void {
  const a = u * SPREAD, cell = ((u + 1) / 2) * CELLS, puff = Math.abs(Math.sin(cell * Math.PI)) ** 0.6, taper = 1 - Math.abs(u) ** 4 * 0.24, chord = CHORD * taper;
  const h = 0.6 * (0.2969 * Math.sqrt(t) - 0.126 * t - 0.3516 * t * t + 0.2843 * t ** 3 - 0.1036 * t ** 4) * 1.35 * chord, r = LINE + (side > 0 ? h * 1.5 + puff * 0.13 : -h * 0.35 - puff * 0.05) + (0.5 - t) * 0.12;
  out.push(Math.sin(a) * r, Math.cos(a) * r, chord * (0.34 - t));
}

/** Парашют «крыло»: девять надутых секций, стропы и ранец. */
export class ChuteView {
  readonly group = new THREE.Group();
  readonly pack: THREE.Mesh;
  private readonly chute: Chute;
  private readonly time = uniform(0);
  private readonly slack = uniform(1);

  constructor(chute: Chute, noise: THREE.Texture) {
    this.chute = chute;
    const v: number[] = [], ix: number[] = [], shade: number[] = [], across = CELLS * 6, along = 14, w = along + 1;
    for (const side of [1, -1]) for (let i = 0; i <= across; i++) for (let k = 0; k <= along; k++) { cloth((i / across) * 2 - 1, (k / along) ** 1.6, side, v); shade.push(Math.min(CELLS - 1, Math.floor((i / across) * CELLS - 1e-6)), side); }
    for (const [s, turn] of [[0, 1], [1, 0]] as const) for (let i = 0; i < across; i++) for (let k = 0; k < along; k++) { const a = s * (across + 1) * w + i * w + k, b = a + w; ix.push(...(turn ? [a, a + 1, b, a + 1, b + 1, b] : [a, b, a + 1, a + 1, b, b + 1])); }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(Float32Array.from(v), 3)); g.setAttribute('cell', new THREE.BufferAttribute(Float32Array.from(shade), 2)); g.setIndex(ix); g.computeVertexNormals();
    const cell = varying(attribute<'vec2'>('cell', 'vec2')), n = cell.x, mid = n.sub(4).abs();
    const paint = mix(mix(vec3(0.7, 0.7, 0.67), vec3(0.02, 0.23, 0.36), THREE.TSL.step(0.5, mid)), vec3(0.75, 0.36, 0.03), THREE.TSL.step(2.5, mid).mul(THREE.TSL.step(mid, 3.5))) as unknown as V3;
    const lower = THREE.TSL.step(cell.y, 0) as unknown as F, albedo = paint.mul(mix(float(1), float(0.72), lower)) as V3;
    // Солнце просвечивает ткань насквозь.
    const through = (U.key as unknown as V3).mul(albedo).mul(THREE.TSL.max(THREE.TSL.dot(normalWorld as unknown as V3, U.keyDir).negate(), 0).mul(0.22).add(0.03)) as V3;
    const mat = gloss(noise, { albedo, f0: vec3(0.03) as unknown as V3, rough: float(0.7) as F, coat: float(0) as F, shade: float(1) as F, emissive: through }, { side: THREE.DoubleSide });
    // Ткань дрожит у задней кромки, а пока купол не наполнен, полощется вся.
    const p = positionGeometry as unknown as V3, wave = sin(p.x.mul(5).add(p.z.mul(3.1)).add(this.time.mul(23))).mul(sin(p.z.mul(7).sub(this.time.mul(17)))), amp = THREE.TSL.smoothstep(0.2, -1.8, p.z).mul(0.03).add(this.slack.mul(0.34));
    mat.positionNode = positionLocal.add((normalGeometry as unknown as V3).mul(wave.mul(amp))) as never;
    const canopy = new THREE.Mesh(g, mat);

    const cords: THREE.BufferGeometry[] = [], P: number[] = [];
    const cord = (a: THREE.Vector3, b: THREE.Vector3, r: number) => { const q = new THREE.CylinderGeometry(r, r, a.distanceTo(b), 3, 1, true); q.deleteAttribute('uv'); cords.push(q.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(UP, b.clone().sub(a).normalize())).translate((a.x + b.x) / 2, (a.y + b.y) / 2, (a.z + b.z) / 2)); };
    for (let i = 0; i <= CELLS; i++) for (const [t, back] of [[0.08, 0.04], [0.45, 0], [0.8, -0.06]] as const) {
      const u = (i / CELLS) * 2 - 1; P.length = 0; cloth(u, t, -1, P);
      cord(new THREE.Vector3(Math.sign(u || 1) * 0.2, 0.95, back), new THREE.Vector3(P[0], P[1], P[2]), 0.006);
    }
    for (const k of [1, -1]) for (const z of [0.05, -0.06]) cord(new THREE.Vector3(k * 0.17, 0.12, 0), new THREE.Vector3(k * 0.2, 0.95, z), 0.014);
    const slider = new THREE.BoxGeometry(0.52, 0.012, 0.34).translate(0, 1.25, -0.01); slider.deleteAttribute('uv'); cords.push(slider.toNonIndexed());
    const dark = gloss(noise, { albedo: vec3(0.16, 0.16, 0.15) as unknown as V3, f0: vec3(0.03) as unknown as V3, rough: float(0.8) as F, coat: float(0) as F, shade: float(1) as F });
    const rig = new THREE.Mesh(merge(cords.map((q) => (q.index ? q.toNonIndexed() : q))), dark);
    for (const m of [canopy, rig]) { m.castShadow = m.receiveShadow = true; m.frustumCulled = false; this.group.add(m); }

    const bag = new THREE.BoxGeometry(0.34, 0.5, 0.17, 3, 4, 2), bp = bag.getAttribute('position');
    // Скруглённый ранец за спиной.
    for (let i = 0; i < bp.count; i++) { const x = bp.getX(i) / 0.17, y = bp.getY(i) / 0.25, z = bp.getZ(i) / 0.085, k = 1 - 0.09 * (Math.abs(x * y) + Math.abs(y * z) + Math.abs(x * z)); bp.setXYZ(i, bp.getX(i) * k, bp.getY(i) * k, bp.getZ(i) * k); }
    bag.computeVertexNormals();
    this.pack = new THREE.Mesh(bag, gloss(noise, { albedo: vec3(0.02, 0.1, 0.15) as unknown as V3, f0: vec3(0.03) as unknown as V3, rough: float(0.75) as F, coat: float(0) as F, shade: float(1) as F }));
    this.pack.castShadow = this.pack.receiveShadow = true; this.pack.matrixAutoUpdate = false; this.pack.frustumCulled = false;
    this.group.visible = this.pack.visible = false;
  }

  /** hero: ступни парашютиста; spine: матрица его спины, chest: сустав спины в позе покоя. */
  update(on: boolean, hero: THREE.Vector3, back: Float32Array, dt: number): void {
    const { chute: c, group, pack } = this;
    pack.visible = on; group.visible = on && c.open > 0.02;
    this.time.value += dt;
    // Свой купол убран, а такой же может быть у друга: ткань натянута.
    if (!on) { this.slack.value = 0; return; }
    pack.matrix.set(back[0]!, back[1]!, back[2]!, back[3]!, back[4]!, back[5]!, back[6]!, back[7]!, back[8]!, back[9]!, back[10]!, back[11]!, 0, 0, 0, 1).multiply(ON_BACK);
    pack.matrixWorldNeedsUpdate = true;
    const k = c.open, fill = k * k * (3 - 2 * k);
    this.slack.value = (1 - fill) * 1.2;
    group.position.set(hero.x, hero.y + 1.32, hero.z);
    // Пока купол вытягивается, он ложится по потоку: туда, откуда падаем.
    const v = Math.hypot(c.vel.x, c.vel.z), lay = Math.atan2(v, Math.max(1, -c.vel.y)) * (1 - fill);
    group.rotation.set(-c.swing * fill - lay, c.yaw, -c.bank * fill, 'YXZ');
    group.scale.set(0.09 + 0.91 * fill ** 1.6, 0.45 + 0.55 * Math.min(1, k * 2.2), 0.16 + 0.84 * fill);
  }
}
const UP = new THREE.Vector3(0, 1, 0), ON_BACK = new THREE.Matrix4().makeTranslation(0, 1.3, -0.2);
