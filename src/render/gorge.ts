import * as THREE from 'three/webgpu';
import { SNOW, Y } from './seasons';
import { abs, attribute, float, fract, fwidth, max, min, mix, normalize, positionWorld, smoothstep, step, texture, transformNormalToView, varying, vec2, vec3 } from 'three/tsl';
import type { City } from '../world/city';
import { RAIL_OUT, ribbon, RIBBON, type Gorge } from '../world/gorge';
import type { Land } from '../world/region';
import { FINE, LAND_STEP } from '../world/regionFormat';
import { CHUNK_CELLS, SHOW } from './gorgeMask';
import { bounce, lampLight, openSky, U, type F, type V3 } from './light';
import type { LandPaint } from './regionGround';
import { bend, SURFACE, type Surfaces } from './surfaces';
import { STATIC_LAYER } from './sun';

const SIDE = FINE + 1, SIZE = CHUNK_CELLS * LAND_STEP, UP = vec3(0, 1, 0);
interface Piece { x: number; z: number; mesh: THREE.Object3D; far: number }

/** Склоны, полотно, отбойники и стоянка дороги на Медеу. */
export class GorgeView {
  readonly group = new THREE.Group();
  private readonly pieces: Piece[] = [];

  constructor(city: City, S: Surfaces, noise: THREE.Texture, paint: LandPaint) {
    const land = city.files.land!, { gorge } = land;
    this.slopes(land, gorge, slopeMaterial(S, noise, paint));
    this.roads(gorge, roadMaterial(S, noise), railMaterial(noise));
    const lot = lotMaterial(S, noise);
    for (const p of gorge.pads) if (p.paved) {
      const m = new THREE.Mesh(new THREE.PlaneGeometry(p.b * 2, p.a * 2).rotateX(-Math.PI / 2), lot);
      m.position.set(p.x, p.y, p.z); m.rotation.y = p.yaw; m.receiveShadow = true;
      this.add(m, p.x, p.z, SHOW - 300);
    }
  }
  private add(mesh: THREE.Mesh, x: number, z: number, far: number): void { mesh.updateMatrixWorld(); mesh.matrixAutoUpdate = false; this.group.add(mesh); this.pieces.push({ x, z, mesh, far }); }

  private slopes(land: Land, g: Gorge, mat: THREE.Material): void {
    const { info, nx } = land, chunks = new Map<number, number[]>();
    g.ids.forEach((id, c) => { const k = Math.floor(Math.floor(id / nx) / CHUNK_CELLS) * 1024 + Math.floor((id % nx) / CHUNK_CELLS); (chunks.get(k) ?? chunks.set(k, []).get(k)!).push(c); });
    const sub = LAND_STEP / FINE;
    for (const [key, cells] of chunks) {
      const mx = info.x0 + ((key % 1024) + 0.5) * SIZE, mz = info.z0 + (Math.floor(key / 1024) + 0.5) * SIZE, n = cells.length * SIDE * SIDE, pos = new Float32Array(n * 3), nor = new Int8Array(n * 4), idx = new Uint32Array(cells.length * FINE * FINE * 6);
      let v = 0, q = 0;
      for (const c of cells) {
        const x0 = g.cornerX(c), z0 = g.cornerZ(c), from = v;
        for (let b = 0; b < SIDE; b++) for (let a = 0; a < SIDE; a++, v++) {
          const x = x0 + a * sub, z = z0 + b * sub, dx = land.heightAt(x - sub, z) - land.heightAt(x + sub, z), dz = land.heightAt(x, z - sub) - land.heightAt(x, z + sub), l = Math.hypot(dx, sub * 2, dz);
          pos[v * 3] = x - mx; pos[v * 3 + 1] = g.heights[c * SIDE * SIDE + b * SIDE + a]!; pos[v * 3 + 2] = z - mz;
          nor[v * 4] = (dx / l) * 127; nor[v * 4 + 1] = ((sub * 2) / l) * 127; nor[v * 4 + 2] = (dz / l) * 127;
        }
        for (let b = 0; b < FINE; b++) for (let a = 0; a < FINE; a++) { const o = from + b * SIDE + a; idx[q++] = o; idx[q++] = o + SIDE; idx[q++] = o + 1; idx[q++] = o + 1; idx[q++] = o + SIDE; idx[q++] = o + SIDE + 1; }
      }
      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.BufferAttribute(pos, 3)); geo.setAttribute('normal', new THREE.BufferAttribute(nor, 4, true)); geo.setIndex(new THREE.BufferAttribute(idx, 1));
      const m = new THREE.Mesh(geo, mat);
      m.position.set(mx, 0, mz); m.receiveShadow = m.castShadow = true; m.layers.enable(STATIC_LAYER);
      this.add(m, mx, mz, SHOW);
    }
  }

  private roads(g: Gorge, road: THREE.Material, steel: THREE.Material): void {
    const LONG = 90, p = g.points;
    g.ways.forEach((w, way) => {
      for (let a = 0; a < w.n - 1; a += LONG) {
        const b = Math.min(w.n - 1, a + LONG), o = (w.from + Math.floor((a + b) / 2)) * 3, x = p[o]!, z = p[o + 2]!, r = ribbon(g, way, a, b, x, z), geo = new THREE.BufferGeometry();
        geo.setAttribute('position', new THREE.BufferAttribute(r.position, 3)); geo.setAttribute('side', new THREE.BufferAttribute(r.side, 1)); geo.setAttribute('run', new THREE.BufferAttribute(r.run, 1));
        geo.setAttribute('reach', new THREE.BufferAttribute(new Float32Array(r.side.length).fill(w.width / 2), 1));
        // Уклон вдоль дороги: нормаль наклоняется вместе с полотном.
        const nor = new Int8Array(r.side.length * 4), at = r.position;
        for (let k = 0; k < r.side.length; k++) {
          const row = Math.floor(k / RIBBON), c = Math.max(0, row - 1) * RIBBON + 2, d = Math.min(b - a, row + 1) * RIBBON + 2, tx = at[d * 3]! - at[c * 3]!, ty = at[d * 3 + 1]! - at[c * 3 + 1]!, tz = at[d * 3 + 2]! - at[c * 3 + 2]!, l = Math.hypot(tx, tz) || 1, s = ty / l, m = Math.hypot(s, 1);
          nor[k * 4] = ((-tx / l) * s / m) * 127; nor[k * 4 + 1] = 127 / m; nor[k * 4 + 2] = ((-tz / l) * s / m) * 127;
        }
        geo.setAttribute('normal', new THREE.BufferAttribute(nor, 4, true)); geo.setIndex(new THREE.BufferAttribute(r.index, 1));
        const m = new THREE.Mesh(geo, road);
        m.position.set(x, 0, z); m.receiveShadow = true;
        this.add(m, x, z, SHOW - 300);
        const guard = rails(g, way, a, b, x, z);
        if (guard) { const s = new THREE.Mesh(guard, steel); s.position.set(x, 0, z); s.castShadow = s.receiveShadow = true; this.add(s, x, z, 700); }
      }
    });
  }

  update(c: THREE.Vector3): void { for (const p of this.pieces) p.mesh.visible = Math.hypot(p.x - c.x, p.z - c.z) <= p.far; }
  dispose(): void { this.group.traverse((o) => { if (o instanceof THREE.Mesh) { o.geometry.dispose(); (o.material as THREE.Material).dispose(); } }); }
}

/** Волнистая полоса отбойника на столбиках. */
function rails(g: Gorge, way: number, a: number, b: number, ox: number, oz: number): THREE.BufferGeometry | null {
  const w = g.ways[way]!, p = g.points, pos: number[] = [], nor: number[] = [], idx: number[] = [];
  const profile = [[0.42, 0, 0.5], [0.5, 0.075, 1], [0.585, 0.02, -0.3], [0.67, 0.075, 1], [0.75, 0, -0.5]] as const;
  for (const side of [1, 2]) {
    const k = side === 1 ? -1 : 1, d = (w.width / 2 + RAIL_OUT) * k;
    let open = false;
    for (let i = a; i <= b; i++) {
      if (!(g.rails[w.from + i]! & side)) { open = false; continue; }
      const e = (w.from + Math.max(0, i - 1)) * 3, f = (w.from + Math.min(w.n - 1, i + 1)) * 3, c = (w.from + i) * 3, l = Math.hypot(p[f]! - p[e]!, p[f + 2]! - p[e + 2]!) || 1, tx = (p[f]! - p[e]!) / l, tz = (p[f + 2]! - p[e + 2]!) / l, x = p[c]! - tz * d - ox, z = p[c + 2]! + tx * d - oz, y = p[c + 1]! - 0.05, inX = tz * k, inZ = -tx * k, o = pos.length / 3;
      for (const [h, out, up] of profile) { pos.push(x + inX * out, y + h, z + inZ * out); const m = Math.hypot(1, up * 0.7); nor.push((inX / m) * 127, ((up * -0.7) / m) * 127, (inZ / m) * 127, 0); }
      if (open) for (let q = 0; q < profile.length - 1; q++) idx.push(o + q - 5, o + q, o + q - 4, o + q - 4, o + q, o + q + 1);
      open = true;
      // Столбик с внешней стороны.
      const s = pos.length / 3, hw = 0.06;
      for (const [u, v] of [[-hw, 0.02], [hw, 0.02], [hw, -0.12], [-hw, -0.12]] as const) for (const h of [-0.6, 0.72]) { pos.push(x + tx * u + inX * v, y + h, z + tz * u + inZ * v); nor.push(((tx * u) / hw + inX * Math.sign(v)) * 90, 10, ((tz * u) / hw + inZ * Math.sign(v)) * 90, 0); }
      for (let q = 0; q < 4; q++) { const u = s + q * 2, v = s + ((q + 1) % 4) * 2; idx.push(u, v, u + 1, u + 1, v, v + 1); }
    }
  }
  if (!idx.length) return null;
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); geo.setAttribute('normal', new THREE.BufferAttribute(Int8Array.from(nor, (v) => Math.max(-127, Math.min(127, v))), 4, true)); geo.setIndex(idx);
  return geo;
}

const upright = (): V3 => normalize(varying(attribute<'vec4'>('normal', 'vec4').xyz));

/** Общий рисунок земли города, а вблизи — настоящая трава, грунт и камень. */
function slopeMaterial(S: Surfaces, noise: THREE.Texture, paint: LandPaint): THREE.MeshStandardNodeMaterial {
  const mat = new THREE.MeshStandardNodeMaterial({ metalness: 0, roughness: 0.96 }), n0 = upright(), look = paint(n0), xz = positionWorld.xz, d = positionWorld.sub(U.eye).length();
  const close = smoothstep(210, 30, d), fine = texture(noise, xz.div(7.3)).r, mid = texture(noise, xz.div(41)).g, steep = smoothstep(0.8, 0.62, n0.y.add(fine.sub(0.5).mul(0.2)));
  // Крутой склон раскрашен сбоку: с той из двух сторон, куда он больше повёрнут.
  const across = smoothstep(-0.12, 0.12, abs(n0.x).sub(abs(n0.z))), wx = vec2(xz.x, positionWorld.y), wz = vec2(xz.y, positionWorld.y), bald = smoothstep(0.46, 0.8, fine.mul(0.5).add(mid.mul(0.5)));
  const turf = mix(S.tone(SURFACE.grass, xz, 2.9), S.tone(SURFACE.grass, vec2(xz.y, xz.x.negate()), 8.7), 0.4), dirt = S.tone(SURFACE.soil, xz, 3.6), stone = mix(S.tone(SURFACE.soil, wx, 6.5), S.tone(SURFACE.soil, wz, 6.5), across);
  // Цвет задаёт склон, рисунок — фотография: средняя яркость каждой приведена к единице.
  const grain = mix(mix(turf.div(vec3(0.1, 0.125, 0.05)), dirt.div(vec3(0.2, 0.16, 0.115)), bald), stone.div(vec3(0.2, 0.16, 0.115)), steep);
  const own = mix(look.color, mix(vec3(0.13, 0.12, 0.075), vec3(0.17, 0.155, 0.13), steep), max(bald.mul(0.5).mul(Y.snow.oneMinus()), steep.mul(0.75)).mul(close.mul(0.5).add(0.5)));
  // Снег уже лежит в общем рисунке: зернистость травы под ним не видна, на крутизне проступает земля.
  mat.colorNode = own.mul(mix(vec3(1), mix(grain.clamp(0.3, 1.9), vec3(1), Y.snow.mul(steep.mul(0.6).oneMinus())), close.mul(0.75)));
  const k = mix(mix(S.bump(SURFACE.grass, xz, 2.9), S.bump(SURFACE.soil, xz, 3.6), bald), mix(S.bump(SURFACE.soil, wx, 6.5), S.bump(SURFACE.soil, wz, 6.5), across), steep);
  mat.normalNode = transformNormalToView(bend(normalize(mix(look.normal, n0, close)) as unknown as V3, vec3(1, 0, 0), vec3(0, 0, 1), k, close));
  mat.aoNode = look.ao.mul(mix(float(1), k.w, close.mul(0.6))); mat.emissiveNode = look.glow;
  return mat;
}

/** Асфальт с трещинами и накатом, разметка горной дороги, щебень обочин. */
function roadMaterial(S: Surfaces, noise: THREE.Texture): THREE.MeshStandardNodeMaterial {
  const mat = new THREE.MeshStandardNodeMaterial({ metalness: 0 }), side = varying(attribute<'float'>('side', 'float')), run = varying(attribute<'float'>('run', 'float')), half = varying(attribute<'float'>('reach', 'float')), n0 = upright();
  const xz = positionWorld.xz, off = abs(side), px = fwidth(side).max(0.004), large = texture(noise, vec2(run.div(97), side.div(60))).r, fine = texture(noise, xz.div(5.3));
  const line = (at: F | number, wide: number): F => smoothstep(px, 0, abs(off.sub(at as number)).sub(wide / 2)).mul(min(float(1), float(wide).div(px)));
  const verge = smoothstep(0.12, -0.12, half.sub(off).add(fine.r.sub(0.5).mul(0.5)));
  const a1 = S.tone(SURFACE.asphalt, xz, 4), a2 = S.tone(SURFACE.asphalt, vec2(xz.x.mul(0.8).add(xz.y.mul(0.6)), xz.y.mul(0.8).sub(xz.x.mul(0.6))), 12.4);
  let c: V3 = mix(a1, a2, 0.42).mul(large.sub(0.5).mul(0.5).add(1.05));
  // Накатанные колеи и заплатки.
  const lane = abs(off.sub(half.mul(0.5))), track = smoothstep(0.5, 0.1, abs(lane.sub(0.85)));
  c = c.mul(track.mul(-0.12).add(1));
  const patch = step(0.72, texture(noise, vec2(run.div(9).floor().mul(0.137), side.div(3).floor().mul(0.31))).r).mul(0.16);
  c = c.mul(patch.oneMinus());
  const worn = smoothstep(0.2, 0.52, fine.g.add(large.mul(0.4))).mul(0.4).add(0.6);
  // Там, где дорога петляет, осевая сплошная; на прямых участках прерывистая.
  const dash = step(fract(run.div(12)), 0.34).max(step(0.52, texture(noise, vec2(run.div(700), 0.37)).r)), paint = line(0, 0.13).mul(dash).add(line(half.sub(0.32), 0.12)).clamp(0, 1).mul(worn).mul(verge.oneMinus());
  c = mix(c, vec3(0.5, 0.49, 0.46), paint.mul(0.86));
  const gravel = S.tone(SURFACE.soil, xz, 2.2).dot(vec3(0.36, 0.44, 0.2)).mul(vec3(0.98, 0.93, 0.85));
  c = mix(c, gravel, verge);
  c = mix(c, SNOW.mul(verge.mul(0.12).add(0.8)), Y.snow.mul(verge.mul(0.8).add(fine.r.mul(0.5).add(large.mul(0.4)).sub(track.mul(0.55))).clamp(0, 0.95))) as unknown as V3;
  mat.colorNode = c;
  const k = mix(S.bump(SURFACE.asphalt, xz, 4), S.bump(SURFACE.soil, xz, 2.2), verge), open = openSky(0);
  mat.normalNode = transformNormalToView(bend(n0, vec3(1, 0, 0), vec3(0, 0, 1), k, float(1)));
  mat.roughnessNode = mix(float(0.88).sub(track.mul(0.08)), float(0.98), verge);
  mat.aoNode = open.mul(mix(k.w, float(1), 0.4)); mat.emissiveNode = bounce(c, open).add(lampLight(c));
  return mat;
}

function railMaterial(noise: THREE.Texture): THREE.MeshStandardNodeMaterial {
  const mat = new THREE.MeshStandardNodeMaterial({ metalness: 0.55, roughness: 0.46, side: THREE.DoubleSide }), n = upright(), rust = smoothstep(0.62, 0.74, texture(noise, vec2(positionWorld.x.add(positionWorld.z), positionWorld.y).div(2.3)).r);
  mat.colorNode = mix(vec3(0.42, 0.43, 0.44), vec3(0.2, 0.1, 0.05), rust.mul(0.7));
  mat.roughnessNode = mix(float(0.42), float(0.9), rust);
  mat.normalNode = transformNormalToView(n.mul(step(0, n.dot(U.eye.sub(positionWorld))).mul(2).sub(1)) as unknown as V3);
  return mat;
}

/** Стоянка перед катком: разметка мест вдоль длинной стороны. */
function lotMaterial(S: Surfaces, noise: THREE.Texture): THREE.MeshStandardNodeMaterial {
  const mat = new THREE.MeshStandardNodeMaterial({ metalness: 0, roughness: 0.9 }), xz = positionWorld.xz, p = varying(attribute<'vec3'>('position', 'vec3')), q = varying(attribute<'vec2'>('uv', 'vec2'));
  const x = p.x, z = p.z, half = abs(x).div(abs(q.x.sub(0.5)).max(1e-4)).mul(0.5), row = half.sub(abs(x)), px = fwidth(z).max(0.004);
  const marks = smoothstep(px, 0, abs(fract(z.div(2.7)).sub(0.5).mul(2.7)).sub(0.06)).mul(step(row, 5.4)).mul(step(0.3, row));
  // Тот же асфальт, что на дороге: иначе на въезде виден шов.
  const base = mix(S.tone(SURFACE.asphalt, xz, 4), S.tone(SURFACE.asphalt, vec2(xz.x.mul(0.8).add(xz.y.mul(0.6)), xz.y.mul(0.8).sub(xz.x.mul(0.6))), 12.4), 0.42).mul(texture(noise, xz.div(97)).r.sub(0.5).mul(0.5).add(1.05));
  const c = mix(mix(base, vec3(0.5, 0.49, 0.46), marks.mul(0.75)), SNOW.mul(0.8), Y.snow.mul(texture(noise, xz.div(5.3)).r.mul(0.5).add(0.3)).clamp(0, 0.95)) as unknown as V3, k = S.bump(SURFACE.asphalt, xz, 4);
  mat.colorNode = c; mat.aoNode = openSky(0).mul(mix(k.w, float(1), 0.4)); mat.normalNode = transformNormalToView(bend(UP, vec3(1, 0, 0), vec3(0, 0, 1), k, float(1))); mat.emissiveNode = bounce(c, openSky(0)).add(lampLight(c));
  return mat;
}
