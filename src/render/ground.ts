import * as THREE from 'three/webgpu';
import { abs, color, float, fwidth, mix, positionWorld, smoothstep, texture } from 'three/tsl';
import { makeNoise } from '../world/math';
import type { Road, TestgroundModel } from '../world/types';

/** Карта расстояний до края асфальта. Берётся из той же функции, что и сцепление в физике. */
function createDistanceMap(model: TestgroundModel): THREE.DataTexture {
  const n = 1024;
  const size = model.terrain.size;
  const data = new Uint16Array(n * n * 4);
  const one = THREE.DataUtils.toHalfFloat(1);
  for (let k = 0; k < n; k++) {
    for (let i = 0; i < n; i++) {
      const d = model.asphaltDistance(((i + 0.5) / n - 0.5) * size, ((k + 0.5) / n - 0.5) * size);
      const o = (k * n + i) * 4;
      data[o] = THREE.DataUtils.toHalfFloat(Math.max(-20, Math.min(20, d)));
      data[o + 3] = one;
    }
  }
  const t = new THREE.DataTexture(data, n, n, THREE.RGBAFormat, THREE.HalfFloatType);
  t.minFilter = t.magFilter = THREE.LinearFilter;
  t.needsUpdate = true;
  return t;
}

/** Бесшовный шум: r — крупные пятна, g — зерно. */
export function createNoiseMap(): THREE.DataTexture {
  const n = 256;
  const noise = makeNoise(11);
  const data = new Uint8Array(n * n * 4);
  for (let k = 0; k < n; k++) {
    for (let i = 0; i < n; i++) {
      let big = 0;
      let amp = 0.5;
      // Решётка шума периодична по 64 узлам, поэтому текстура стыкуется сама с собой.
      for (let f = 64 / 256; f <= 1; f *= 2) { big += noise(i * f, k * f) * amp; amp *= 0.5; }
      const o = (k * n + i) * 4;
      data[o] = 128 + big * 120;
      data[o + 1] = 128 + noise(i + 0.5, k + 0.5) * 60 + noise(k * 1.0, i * 1.0) * 60;
      data[o + 3] = 255;
    }
  }
  const t = new THREE.DataTexture(data, n, n, THREE.RGBAFormat, THREE.UnsignedByteType);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.magFilter = THREE.LinearFilter;
  t.minFilter = THREE.LinearMipmapLinearFilter;
  t.generateMipmaps = true;
  t.anisotropy = 8;
  t.needsUpdate = true;
  return t;
}

export function createGround(model: TestgroundModel): THREE.Mesh {
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(model.terrain.vertices, 3));
  g.setIndex(new THREE.BufferAttribute(model.terrain.indices, 1));
  g.computeVertexNormals();

  const mat = new THREE.MeshStandardNodeMaterial({ metalness: 0 });
  const xz = positionWorld.xz;
  const edge = texture(createDistanceMap(model), xz.div(model.terrain.size).add(0.5)).r;
  const map = createNoiseMap();
  const fine = texture(map, xz.div(5.3));
  const mid = texture(map, xz.div(37)).r;
  const large = texture(map, xz.div(171)).r;
  // Рваная кромка: трава слегка наползает на асфальт.
  const ragged = edge.add(fine.r.sub(0.5).mul(0.3));
  const aa = fwidth(edge).max(0.02);
  const road = smoothstep(aa.negate(), aa, ragged);

  const asphalt = mix(color(0x3a3b3e), color(0x55555a), mid.mul(0.75).add(large.mul(0.4)))
    .mul(fine.g.mul(0.42).add(0.78));
  const grass = mix(color(0x5d6b2e), color(0xa3914f), smoothstep(0.32, 0.72, mid.mul(0.55).add(large.mul(0.5))))
    .mul(fine.r.mul(0.7).add(0.62));
  const shoulder = mix(grass, color(0x83745a), smoothstep(-2.4, -0.2, ragged).mul(0.8));
  const line = float(1).sub(smoothstep(0.075, aa.add(0.075), abs(edge.sub(0.42)))).mul(smoothstep(0.25, 0.5, fine.g).mul(0.35).add(0.55));
  mat.colorNode = mix(shoulder, mix(asphalt, color(0xdcdcd4), line), road);
  mat.roughnessNode = mix(float(1), float(0.86), road);

  const mesh = new THREE.Mesh(g, mat);
  mesh.receiveShadow = true;
  return mesh;
}

/** Разметка и поребрики одним мешем, уложенным на рельеф. */
export function createMarkings(model: TestgroundModel): THREE.Mesh {
  const pos: number[] = [];
  const col: number[] = [];
  const idx: number[] = [];
  const c = new THREE.Color();
  const quad = (p: ReadonlyArray<readonly [number, number]>, hex: number, lift: number) => {
    const base = pos.length / 3;
    c.set(hex);
    for (const [x, z] of p) {
      pos.push(x, model.heightAt(x, z) + lift, z);
      col.push(c.r, c.g, c.b);
    }
    idx.push(base, base + 1, base + 2, base, base + 2, base + 3);
  };
  /** Полоса вдоль дороги: смещение влево off, ширина w. */
  const strip = (road: Road, i: number, off: number, w: number, hex: number, lift: number) => {
    const a = road.samples[i]!;
    const b = road.samples[(i + 1) % road.samples.length]!;
    const at = (s: typeof a, o: number) => [s.x + s.tz * o, s.z - s.tx * o] as const;
    quad([at(a, off + w / 2), at(a, off - w / 2), at(b, off - w / 2), at(b, off + w / 2)], hex, lift);
  };
  model.roads.forEach((road, r) => {
    const n = road.samples.length;
    for (let i = 0; i < n - (road.closed ? 0 : 1); i++) {
      if (r === 0 && i % 5 < 2) strip(road, i, 0, 0.13, 0xd8d8d0, 0.014);
      const k = road.samples[i]!.curvature;
      if (r === 0 && Math.abs(k) > 1 / 65) {
        const off = Math.sign(k) * (road.halfWidth + 0.15);
        const s = road.samples[i]!;
        // Не рисуем поребрик поперёк примыканий.
        if (model.asphaltDistance(s.x + s.tz * off * 1.25, s.z - s.tx * off * 1.25) < 0) {
          strip(road, i, off, 0.75, i % 2 ? 0xb23a2c : 0xdedbd2, 0.02);
        }
      }
    }
  });
  const rect = (x: number, z: number, w: number, l: number, hex: number) =>
    quad([[x + w / 2, z - l / 2], [x - w / 2, z - l / 2], [x - w / 2, z + l / 2], [x + w / 2, z + l / 2]], hex, 0.014);
  // Разгонная прямая: шашечный старт и отметки через 20 м.
  for (let i = 0; i < 16; i++) for (let k = 0; k < 2; k++) if ((i + k) % 2 === 0) rect(1.25 + i * 0.5, -74 + k * 0.5, 0.5, 0.5, 0xdcdcd4);
  for (const x of [1, 9]) for (let z = -72; z < 78; z += 1.5) rect(x, z + 0.75, 0.12, 1.5, 0xd2d2ca);
  for (let z = -54; z < 78; z += 20) rect(5, z, 1.6, 0.18, 0xd9a92e);
  // Стояночные места у западного края.
  for (let i = 0; i < 12; i++) rect(-66, 60 + i * 2.8, 5, 0.11, 0xd2d2ca);

  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  g.setIndex(idx);
  g.computeVertexNormals();
  const mat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.75, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 });
  const mesh = new THREE.Mesh(g, mat);
  mesh.receiveShadow = true;
  return mesh;
}

