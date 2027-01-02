import * as THREE from 'three/webgpu';
import { attribute, cameraPosition, cameraProjectionMatrix, cameraViewMatrix, exp, float, length, positionGeometry, smoothstep, varying, vec4 } from 'three/tsl';
import type { City } from '../world/city';
import { KERB, TILE, INST } from '../world/format';
import type { Fallen, Felled } from '../sim/felled';
import { DETAIL_KIND, DETAIL_STRIDE } from '../world/houses';
import type { Glows } from './glow';
import { LAMP_CELLS as N, LAMP_SIZE, lampMap, U } from './light';

const CELL = LAMP_SIZE / N;
/** Тёплый натриевый и холодный светодиодный: в центре стоят и те и другие. */
const WARM = [1, 0.6, 0.28] as const, COLD = [0.88, 0.94, 1] as const;
type RGB = readonly [number, number, number];
/** Высота светильника и вынос над дорогой, м. */
const HEAD_Y = 7.6, ARM = 1.55;
/** Дальше этого фонарь рисует общая россыпь огней. */
const NEAR = 280;

/**
 * Свет сотен фонарей, витрин и фар без единого источника света в движке: карта сверху, которую читает каждый материал.
 */
export class StreetLight {
  /** Огни фонарей всего города: видны ночью издалека. */
  readonly far: THREE.Mesh;
  private readonly city: City;
  private readonly base = new Uint8Array(N * N * 4);
  private readonly live = lampMap.image.data as Uint8Array;
  /** x, y, z светильника и цвет: весь город. */
  private readonly all: Float32Array;
  /** Номера фонарей вокруг игрока. */
  private readonly near = new Uint16Array(1600);
  private count = 0;
  private beams = false;
  private wasNight = false;

  constructor(city: City) {
    this.city = city;
    const { xz, yaw, count } = city.files.lamps, all = (this.all = new Float32Array(count * 4));
    for (let i = 0; i < count; i++) {
      const x = xz[i * 2]! / 4, z = xz[i * 2 + 1]! / 4, a = (yaw[i]! / 256) * Math.PI * 2;
      // Улица целиком светит одним цветом: решает её положение.
      const cold = Math.sin(x * 0.0061 + 1.3) + Math.sin(z * 0.0073) > 0.2;
      all.set([x + Math.sin(a) * ARM, city.heightAt(x, z) + KERB + HEAD_Y, z + Math.cos(a) * ARM, cold ? 1 : 0], i * 4);
    }
    this.far = this.sparks();
  }

  private sparks(): THREE.Mesh {
    const g = new THREE.InstancedBufferGeometry(), quad = new THREE.PlaneGeometry(2, 2);
    g.setAttribute('position', quad.getAttribute('position')); g.setIndex(quad.getIndex());
    g.setAttribute('iLamp', new THREE.InstancedBufferAttribute(this.all, 4));
    g.instanceCount = this.all.length / 4;
    const mat = new THREE.MeshBasicNodeMaterial({ transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, fog: false });
    const l = attribute<'vec4'>('iLamp', 'vec4'), d = l.xyz.sub(cameraPosition).length();
    // Огонёк не мельче полутора точек экрана, дальше он просто тускнеет.
    const size = float(0.42).add(d.mul(0.0016)), show = smoothstep(NEAR - 40, NEAR, d).mul(smoothstep(0.02, 0.4, U.night)), q = positionGeometry.xy;
    mat.vertexNode = cameraProjectionMatrix.mul(cameraViewMatrix.mul(vec4(l.xyz, 1)).add(vec4(q.mul(size).mul(show), 0, 0)));
    const r = length(varying(q)), tint = varying(l.w), haze = varying(exp(d.mul(U.haze).negate()));
    mat.colorNode = THREE.TSL.mix(THREE.TSL.vec3(...WARM), THREE.TSL.vec3(...COLD), tint).mul(2.4);
    mat.opacityNode = smoothstep(1, 0.1, r).mul(haze).mul(varying(show)).mul(0.75);
    const mesh = new THREE.Mesh(g, mat);
    mesh.frustumCulled = false; mesh.renderOrder = 5;
    return mesh;
  }

  /** Пересобирает карту вокруг игрока: редко, когда он проехал несколько метров. */
  /** Сбитые фонари: место светильника. Погасший не светит ни на дорогу, ни сам. */
  private out: readonly Fallen[] = [];
  private broken(x: number, z: number): boolean { for (const f of this.out) if (f.kind === INST.lamp && Math.abs(f.x - x) < 2.2 && Math.abs(f.z - z) < 2.2) return true; return false; }

  refresh(x: number, z: number, felled: Felled | null = null): void {
    this.out = felled?.list ?? [];
    const { base, all, near } = this, R = LAMP_SIZE / 2;
    // Угол карты стоит на целых ячейках, иначе свет дрожит.
    U.lampAt.value.set(Math.round((x - R) / CELL) * CELL, Math.round((z - R) / CELL) * CELL);
    base.fill(0);
    this.count = 0;
    for (let i = 0; i < all.length / 4; i++) {
      const o = i * 4, dx = all[o]! - x, dz = all[o + 2]! - z;
      if (Math.abs(dx) > R + 10 || Math.abs(dz) > R + 10) continue;
      if (this.out.length && this.broken(all[o]!, all[o + 2]!)) continue;
      if (this.count < near.length && dx * dx + dz * dz < NEAR * NEAR) near[this.count++] = i;
      const cold = all[o + 3]! > 0;
      this.splat(base, all[o]!, all[o + 2]!, cold ? COLD : WARM, cold ? 0.46 : 0.52, 6.4, 18);
    }
    // Витрины светят на тротуар.
    for (const { mesh: t } of this.city.tiles.values()) {
      if (Math.abs((t.tx + 0.5) * TILE - x) > R + 125 || Math.abs((t.tz + 0.5) * TILE - z) > R + 125) continue;
      const d = t.details;
      for (let i = 0; i < d.length; i += DETAIL_STRIDE) {
        if (d[i] !== DETAIL_KIND.sign) continue;
        const s = d[i + 7]!, yaw = d[i + 4]!;
        this.splat(base, d[i + 1]! + Math.sin(yaw) * 2, d[i + 3]! + Math.cos(yaw) * 2, s < 0.5 ? [1, 0.82, 0.58] : [0.86, 0.94, 1], 0.17, 2.6, 6.5);
      }
    }
    for (let i = 3; i < base.length; i += 4) base[i] = 255;
    this.live.set(base);
    lampMap.needsUpdate = true;
  }

  private splat(to: Uint8Array, x: number, z: number, c: RGB, power: number, h: number, reach: number): void {
    const cx = (x - U.lampAt.value.x) / CELL - 0.5, cz = (z - U.lampAt.value.y) / CELL - 0.5, r = reach / CELL;
    for (let k = Math.max(0, Math.ceil(cz - r)); k <= Math.min(N - 1, cz + r); k++) for (let i = Math.max(0, Math.ceil(cx - r)); i <= Math.min(N - 1, cx + r); i++) {
      const d2 = ((i - cx) ** 2 + (k - cz) ** 2) * CELL * CELL, f = 1 - Math.sqrt(d2) / reach;
      if (f <= 0) continue;
      const v = 255 * power * Math.pow(1 + d2 / (h * h), -1.5) * Math.min(1, f * 2.5), o = (k * N + i) * 4;
      to[o] = Math.min(255, to[o]! + v * c[0]); to[o + 1] = Math.min(255, to[o + 1]! + v * c[1]); to[o + 2] = Math.min(255, to[o + 2]! + v * c[2]);
    }
  }

  /** Перед расстановкой машин: стирает прошлые пятна фар. */
  begin(night: number): void {
    this.beams = night > 0.25;
    if (this.beams || this.wasNight) { this.live.set(this.base); lampMap.needsUpdate = true; }
    this.wasNight = this.beams;
  }
  /** Пятно света перед машиной. */
  beam(x: number, z: number, s: number, c: number, front: number, power = 1): void {
    if (!this.beams || Math.abs(x - U.lampAt.value.x - LAMP_SIZE / 2) > 120 || Math.abs(z - U.lampAt.value.y - LAMP_SIZE / 2) > 120) return;
    for (let i = 0; i < 4; i++) { const d = front + 2.2 + i * 3.4; this.splat(this.live, x + s * d, z + c * d, HEADLIGHT, (0.2 - i * 0.04) * power, 2.4 + i * 0.7, 5 + i * 1.4); }
  }

  glow(glows: Glows, cx: number, cz: number, night: number): void {
    if (night < 0.05) return;
    for (let i = 0; i < this.count; i++) {
      const o = this.near[i]! * 4, x = this.all[o]!, z = this.all[o + 2]!, d = Math.hypot(x - cx, z - cz);
      if (d > NEAR) continue;
      const c = this.all[o + 3]! ? COLD : WARM;
      glows.add(x, this.all[o + 1]!, z, 0.7 + d * 0.005, c[0], c[1], c[2], night * 0.6 * Math.min(1, (NEAR - d) / 40));
    }
  }
}
const HEADLIGHT: RGB = [1, 0.95, 0.84];
