import * as THREE from 'three/webgpu';
import { BRDF_GGX, cameraPosition, dot, float, max, mix, normalize, normalView, normalWorld, positionWorld, pow, reflect, smoothstep, vec3, vec4 } from 'three/tsl';
import { around, bounce, cityGlow, lampLight, openSky, U, type F, type V3 } from './light';

/** Свойства блестящей поверхности. */
export interface Gloss {
  albedo: V3;
  /** Отражение в лоб: 0.04 у лака и стекла, цвет металла у хрома. */
  f0: V3;
  rough: F;
  /** Слой лака сверху: свой резкий блик. */
  coat: F;
  /** Сколько света доходит: ниши, салон. */
  shade: F;
  emissive?: V3;
  alpha?: F;
}

/** Солнце даёт блик, всё остальное отражается из окружения. */
class GlossModel extends THREE.LightingModel {
  private readonly g: Gloss;
  constructor(g: Gloss) { super(); this.g = g; }
  override direct(input: unknown): void {
    type Sum = V3 & { addAssign(v: V3): void };
    const { lightDirection, lightColor, reflectedLight } = input as { lightDirection: V3; lightColor: V3; reflectedLight: { directDiffuse: Sum; directSpecular: Sum } }, { albedo, f0, rough, coat } = this.g;
    const e = lightColor.mul(max(dot(normalView as unknown as V3, lightDirection), 0)).toVar(), lobe = (f: V3, r: F): V3 => (BRDF_GGX as unknown as (o: object) => V3)({ lightDirection, f0: f, f90: float(1), roughness: r });
    reflectedLight.directDiffuse.addAssign(e.mul(albedo).div(Math.PI));
    reflectedLight.directSpecular.addAssign(e.mul(lobe(f0, rough).add(lobe(vec3(0.04), float(0.1)).mul(coat))));
  }
}

/** Лак, хром, стекло, пластик и салон: один способ считать свет на всех. */
export function gloss(noise: THREE.Texture, g: Gloss, set: THREE.MaterialParameters = {}): THREE.MeshLambertNodeMaterial {
  const mat = new THREE.MeshLambertNodeMaterial(set), n = normalize(normalWorld as unknown as V3), v = normalize(cameraPosition.sub(positionWorld)), r = reflect(v.negate(), n) as unknown as V3;
  const open = openSky(1), graze = pow(float(1).sub(max(dot(n, v), 0)), 5), smooth = smoothstep(0.42, 0.14, g.rough);
  // Матовое отражает общий свет сверху, гладкое — улицу целиком.
  const soft = U.sky.mul(smoothstep(-0.5, 0.7, r.y).mul(0.8).add(0.2)).mul(open).add(bounce(vec3(1), open).mul(0.7)), sharp = around(noise, r);
  const base = g.f0.add(vec3(1).sub(g.f0).mul(graze).mul(float(1).sub(g.rough).mul(0.8))), top = graze.mul(0.94).add(0.06).mul(g.coat);
  const up = n.y.mul(0.36).add(0.64), ambient = g.albedo.mul(U.sky.mul(up).mul(open)).add(bounce(g.albedo, open)).add(U.key.mul(max(U.keyDir.y, 0)).mul(open).mul(0.055).mul(g.albedo).mul(max(n.y.negate(), 0).add(0.25)));
  const lamps = lampLight(g.albedo, float(0.8)).mul(n.y.mul(0.35).add(0.65)).add(cityGlow(g.albedo, open));
  const mirror = mix(soft, sharp, smooth).mul(base).add(sharp.mul(top)).mul(g.shade.mul(0.85).add(0.15));
  mat.colorNode = vec4(g.albedo, g.alpha ?? float(1));
  mat.emissiveNode = ambient.add(lamps).mul(g.shade).add(mirror).add(g.emissive ?? vec3(0));
  mat.setupLightingModel = () => new GlossModel(g) as never;
  return mat;
}
