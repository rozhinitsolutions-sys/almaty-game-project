import * as THREE from 'three/webgpu';
import { cameraPosition, dot, float, floor, Fn, fract, hash, If, length, max, mix, normalize, positionWorld, pow, reflect, smoothstep, texture, vec2, vec3 } from 'three/tsl';
import { around, U, type F, type V2, type V3 } from './light';

/** Где стоят лужи: в низких местах, пятнами в несколько метров. Чем мокрее, тем они шире. */
export const puddles = (noise: THREE.Texture, xz: V2): F => {
  const low = texture(noise, xz.div(23)).r.mul(0.5).add(texture(noise, xz.div(6.7)).g.mul(0.35)).add(texture(noise, xz.div(2.1)).r.mul(0.15)), edge = mix(float(0.75), float(0.5), U.wet);
  return smoothstep(edge, edge.add(0.045), low).mul(smoothstep(0.2, 0.6, U.wet)) as unknown as F;
};
/** Круги от капель на воде: наклон поверхности по x и z. */
const drops = (xz: V2): V2 => {
  let sum: V2 = vec2(0) as unknown as V2;
  for (const [size, shift] of [[0.34, 0], [0.47, 7.3]] as const) {
    const at = xz.div(size).add(shift), cell = floor(at), h = hash(cell.x.add(4000).add(cell.y.add(4000).mul(733))), age = fract(U.time.mul(1.5).add(h.mul(17))), q = fract(at).sub(vec2(h.mul(0.4).add(0.3), fract(h.mul(71)).mul(0.4).add(0.3))), r = length(q);
    const ring = smoothstep(0.09, 0, r.sub(age.mul(0.42)).abs()).mul(age.oneMinus());
    sum = sum.add(q.div(max(r, 0.02)).mul(ring)) as unknown as V2;
  }
  return sum;
};
/**
 * Отражение улицы в мокрой поверхности: в луже чёткое, на мокром асфальте размытое и слабее.
 * Пока сухо, эта ветка не считается.
 */
export const wetShine = (noise: THREE.Texture, n: V3, damp: F, pool: F): V3 => Fn(() => {
  const out = vec3(0).toVar();
  If(U.wet.greaterThan(0.01), () => {
    const v = normalize(cameraPosition.sub(positionWorld)), far = smoothstep(70, 20, length(cameraPosition.sub(positionWorld))), wave = drops(positionWorld.xz).mul(U.rain).mul(far).mul(0.13);
    const m = normalize(mix(n, vec3(wave.x, 1, wave.y), pool)), graze = pow(float(1).sub(max(dot(m, v), 0)), 5), r = reflect(v.negate(), m), up = normalize(vec3(r.x, max(r.y, 0.012), r.z)) as unknown as V3;
    out.assign(around(noise, up, true).mul(graze.mul(0.88).add(0.055)).mul(damp.mul(0.6).mul(pool.oneMinus()).add(pool.mul(0.95))));
  });
  return out;
})() as unknown as V3;
/** Мокрое темнее сухого: вода заполняет поры. */
export const soaked = (c: V3, damp: F, pool: F): V3 => c.mul(mix(float(1), float(0.56), damp)).mul(mix(float(1), float(0.6), pool)) as unknown as V3;
