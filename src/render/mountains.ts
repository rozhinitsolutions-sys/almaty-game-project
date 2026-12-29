import * as THREE from 'three/webgpu';
import { dot, float, max, mix, normalize, positionWorld, smoothstep, texture, vec2, vec3 } from 'three/tsl';
import { MOUNTAINS } from '../world/format';
import { clamp, makeNoise, smoothstep as sstep } from '../world/math';
import type { Land } from '../world/region';
import { Y } from './seasons';
import { airTo, U, type F, type V3 } from './light';

/** Дикая земля по высоте: степь, луга, ельник, скалы, снег. Общая для предгорий и дальнего хребта, иначе видна граница. */
export function wildland(noise: THREE.Texture, p: V3, n0: V3, close: F = float(0)): { albedo: V3; normal: V3 } {
  const big = texture(noise, p.xz.div(9000)).r, mid = texture(noise, vec2(p.x.add(p.y.mul(0.7)), p.z.sub(p.y)).div(2600)).r, fine = texture(noise, vec2(p.x.add(p.y), p.z.sub(p.y.mul(0.6))).div(620)).r;
  // Мелкие отроги, которых нет в сетке: наклоняют нормаль поперёк склона. Вблизи рельеф уже настоящий.
  const rugged = close.oneMinus().mul(smoothstep(0.995, 0.93, n0.y)), n = normalize(n0.add(vec3(mid.sub(0.5).mul(0.9).add(fine.sub(0.5).mul(0.55)), 0, fine.sub(0.5).mul(0.35)).mul(rugged))) as unknown as V3;
  const y = p.y.add(big.sub(0.5).mul(500)).add(fine.sub(0.5).mul(420)), flat = n0.y, north = smoothstep(0.25, -0.35, n.z);
  const steppe = mix(vec3(0.16, 0.135, 0.07), vec3(0.085, 0.1, 0.04), smoothstep(0.35, 0.65, mid)), meadow = mix(vec3(0.115, 0.125, 0.05), vec3(0.17, 0.145, 0.075), smoothstep(1300, 2100, y));
  const spruce = smoothstep(0.42, 0.56, mid.mul(0.45).add(fine.mul(0.35)).add(north.mul(0.22))).mul(smoothstep(450, 800, y)).mul(smoothstep(2150, 1850, y));
  // Склоны прилавков, что смотрят на север, и ложбины зарастают кустарником.
  const shrub = smoothstep(-0.02, 0.24, n0.z.negate().add(mid.sub(0.5).mul(0.8)).add(fine.sub(0.5).mul(0.8))).mul(smoothstep(20, 260, y)).mul(smoothstep(1500, 1100, y));
  const rock = mix(vec3(0.16, 0.145, 0.13), vec3(0.27, 0.25, 0.225), fine), bare = smoothstep(1900, 2400, y).max(smoothstep(0.62, 0.45, flat.add(fine.sub(0.5).mul(0.25))).mul(smoothstep(500, 1200, y)));
  // Зимой снег лежит до самой степи, весной ещё держится на верхних лугах.
  const lie = smoothstep(0.36, 0.56, flat.add(fine.sub(0.5).mul(0.3))), snow = smoothstep(2150, 2600, y.add(north.mul(260)).add(Y.spring.mul(420))).mul(lie).max(Y.snow.mul(lie).mul(spruce.mul(0.72).oneMinus()).mul(shrub.mul(0.35).oneMinus()).mul(0.95));
  const grassy = mix(mix(vec3(1), vec3(1.25, 0.94, 0.62), Y.autumn), vec3(0.62, 1.12, 0.5), Y.spring), bush = mix(vec3(0.032, 0.046, 0.018), vec3(0.15, 0.07, 0.016), Y.autumn.mul(0.8));
  return { albedo: mix(mix(mix(mix(mix(steppe, meadow, smoothstep(300, 900, y)).mul(0.66).mul(grassy), bush, shrub.mul(0.85)), vec3(0.022, 0.036, 0.018), spruce.mul(0.9)), rock, bare), vec3(0.86, 0.88, 0.92), snow), normal: n };
}

/** Хребет для площадки, где настоящих высот нет. */
function madeUpRidge(): Int16Array {
  const { cols, rows, near, far } = MOUNTAINS, noise = makeNoise(42), out = new Int16Array(cols * rows), ridge = (x: number, y: number) => 1 - Math.abs(noise(x, y));
  for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) {
    const a = (c / cols) * Math.PI * 2, d = near * Math.pow(far / near, r / (rows - 1)), x = Math.sin(a) * d, z = Math.cos(a) * d;
    const n = ridge(x / 9000, z / 9000) * 0.6 + ridge(x / 3600 + 7, z / 3600) * 0.25 + ridge(x / 1500, z / 1500 + 3) * 0.15;
    out[r * cols + c] = sstep(0, 0.75, r / rows) * (600 + 4200 * Math.pow(clamp(n - 0.25, 0, 1), 1.3)) * sstep(-0.45, 0.35, Math.cos(a));
  }
  return out;
}

/**
 * Всё за краем города: Заилийский Алатау на юге, степь на севере. Настоящие места и высоты в метрах,
 * поэтому с самолёта хребет растёт и расходится, как и должен.
 */
export function createMountains(noise: THREE.Texture, land: Land | null): THREE.Mesh {
  const { cols, rows, near, far } = MOUNTAINS, data = land?.fan ?? madeUpRidge(), pos = new Float32Array(cols * rows * 3);
  for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) {
    const a = (c / cols) * Math.PI * 2, d = near * Math.pow(far / near, r / (rows - 1)), x = Math.sin(a) * d, z = Math.cos(a) * d;
    // Земля круглая: далёкие вершины чуть ниже. Под подробной землёй этот слой прячется.
    let y = data[r * cols + c]! - (Math.max(0, d - near) ** 2) / 14e6;
    if (land) { const { x0, x1, z0, z1 } = land.info, deep = Math.min(x - x0, x1 - x, z - z0, z1 - z); if (deep > 0) y = Math.min(y, land.heightAt(x, z)) - Math.min(220, deep * 0.5); }
    pos.set([x, y, z], (r * cols + c) * 3);
  }
  const index = new Uint32Array(cols * (rows - 1) * 6);
  for (let r = 0, o = 0; r < rows - 1; r++) for (let c = 0; c < cols; c++, o += 6) { const a = r * cols + c, b = r * cols + ((c + 1) % cols); index.set([a, a + cols, b, b, a + cols, b + cols], o); }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  g.setIndex(new THREE.BufferAttribute(index, 1));
  g.computeVertexNormals();
  const nr = g.getAttribute('normal');
  for (let i = 0; i < nr.count; i++) if (nr.getY(i) < 0) nr.setXYZ(i, -nr.getX(i), -nr.getY(i), -nr.getZ(i));
  const mat = new THREE.MeshBasicNodeMaterial({ fog: false, side: THREE.DoubleSide });
  const p = positionWorld, { albedo, normal } = wildland(noise, p, normalize(THREE.TSL.normalWorldGeometry) as unknown as V3);
  const light = U.keyHigh.mul(max(dot(normal, U.keyDir), 0)).mul(0.78).add(U.sky.mul(normal.y.mul(0.4).add(0.6)).mul(0.8)), air = airTo(noise, p, 0.11);
  mat.colorNode = mix(albedo.mul(light), air.color, air.amount);
  const mesh = new THREE.Mesh(g, mat);
  mesh.frustumCulled = false; mesh.matrixAutoUpdate = false;
  // После города: закрытое домами видеокарта не считает.
  mesh.renderOrder = 2;
  return mesh;
}
