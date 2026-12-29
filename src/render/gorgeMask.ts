import * as THREE from 'three/webgpu';
import { float, floor, step, texture, vec2 } from 'three/tsl';
import type { Land } from '../world/region';
import { LAND_STEP } from '../world/regionFormat';
import { U, type F, type V2 } from './light';

/** Уточнённый рельеф рисуется кусками 400 м и только ближе этого расстояния, дальше хватает общей сетки. */
export const CHUNK_CELLS = 8, SHOW = 2300;
const known = new WeakMap<Land, THREE.DataTexture>();
const maskOf = (land: Land): THREE.DataTexture => {
  let t = known.get(land);
  if (t) return t;
  const { gorge, nx, nz } = land, data = new Uint8Array(nx * nz);
  for (let i = 0; i < data.length; i++) data[i] = gorge.cells[i]! >= 0 ? 255 : 0;
  t = new THREE.DataTexture(data, nx, nz, THREE.RedFormat, THREE.UnsignedByteType);
  t.needsUpdate = true;
  known.set(land, t);
  return t;
};
/** 1 там, где землю рисует уточнённый рельеф. Общая сетка заходит под его край на полметра: на стыке нет щелей. */
export const refined = (land: Land, xz: V2): F => {
  const { info, nx, nz } = land, lo = vec2(info.x0, info.z0), size = CHUNK_CELLS * LAND_STEP, t = maskOf(land);
  const at = (x: number, z: number): F => texture(t, floor(xz.add(vec2(x, z)).sub(lo).div(LAND_STEP)).add(0.5).div(vec2(nx, nz))).r;
  const middle = floor(xz.sub(lo).div(size)).add(0.5).mul(size).add(lo), e = 0.5;
  return step(0.5, at(-e, 0).min(at(e, 0)).min(at(0, -e)).min(at(0, e))).mul(step(middle.sub(U.eye.xz).length(), float(SHOW)));
};
