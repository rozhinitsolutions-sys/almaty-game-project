import * as THREE from 'three/webgpu';
import { SNOW, Y } from './seasons';
import { attribute, cos, float, floor, fract, fwidth, hash, max, min, mix, positionGeometry, positionWorld, sin, smoothstep, step, texture, transformNormalToView, uniform, varying, vec2, vec3 } from 'three/tsl';
import { CONFIG } from '../config';
import { FACADE, ROOF } from '../world/format';
import { emptyBox, roofRise, type BoxSet, type Region } from '../world/region';
import { REGION_CELL } from '../world/regionFormat';
import { litShare } from './facade';
import { U, type F, type V3 } from './light';
import { STATIC_LAYER } from './sun';

/**
 * Дом из четырнадцати треугольников: четыре стены и крыша с коньком. Плоская крыша — тот же конёк на уровне стен.
 * y: 0 земля, 1 верх стен, 2 конёк. face: 0..3 стены, 4 и 5 длинные скаты, 6 и 7 торцы крыши.
 */
function shape(): THREE.BufferGeometry {
  const pos: number[] = [], face: number[] = [], idx: number[] = [];
  const quad = (f: number, ...p: number[][]) => { const b = pos.length / 3; for (const q of p) { pos.push(q[0]!, q[1]!, q[2]!); face.push(f); } idx.push(b, b + 1, b + 2); if (p.length > 3) idx.push(b, b + 2, b + 3); };
  const h = 0.5;
  quad(0, [h, 0, h], [h, 0, -h], [h, 1, -h], [h, 1, h]); quad(1, [-h, 0, -h], [-h, 0, h], [-h, 1, h], [-h, 1, -h]);
  quad(2, [-h, 0, h], [h, 0, h], [h, 1, h], [-h, 1, h]); quad(3, [h, 0, -h], [-h, 0, -h], [-h, 1, -h], [h, 1, -h]);
  quad(4, [h, 1, h], [h, 1, -h], [0, 2, -h], [0, 2, h]); quad(5, [-h, 1, -h], [-h, 1, h], [0, 2, h], [0, 2, -h]);
  quad(6, [-h, 1, h], [h, 1, h], [0, 2, h]); quad(7, [h, 1, -h], [-h, 1, -h], [0, 2, -h]);
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('face', new THREE.Float32BufferAttribute(face, 1)); g.setIndex(idx);
  return g;
}

function houseMaterial(noise: THREE.Texture, range: F): THREE.MeshStandardNodeMaterial {
  const mat = new THREE.MeshStandardNodeMaterial({ metalness: 0 });
  const at = attribute<'vec4'>('iAt', 'vec4'), size = attribute<'vec4'>('iSize', 'vec4'), look = attribute<'vec4'>('iLook', 'vec4'), wallC = attribute<'vec4'>('iWall', 'vec4'), roofC = attribute<'vec4'>('iRoof', 'vec4');
  const p = positionGeometry, face = attribute<'float'>('face', 'float'), w = size.x, d = size.y, top = size.z, rise = size.w, inset = look.z.mul(min(w, d)).mul(0.5);
  const base = step(p.y, 0.5), ridge = step(1.5, p.y), sink = max(w, d).mul(0.12).add(1.6), wall = step(face, 3.5);
  // У края видимости дома опускаются в землю: ничего не выскакивает.
  const seen = smoothstep(range, range.mul(0.88), at.xz.add(THREE.TSL.modelWorldMatrix.mul(THREE.TSL.vec4(0, 0, 0, 1)).xz).sub(U.eye.xz).length());
  const lx = p.x.mul(w).mul(ridge.oneMinus()), lz = p.z.mul(d.sub(inset.mul(2).mul(ridge))), ly = mix(top.add(rise.mul(ridge)).mul(seen), sink.negate(), base).sub(seen.oneMinus().mul(sink));
  const s = sin(at.w), c = cos(at.w), turn = (x: F, y: F, z: F): V3 => vec3(x.mul(c).add(z.mul(s)), y, z.mul(c).sub(x.mul(s)));
  // Невидимый дом стягивается в точку: на больших расстояниях глубины не хватает, чтобы спрятать его под землёй.
  mat.positionNode = turn(lx, ly, lz).mul(step(0.001, seen)).add(at.xyz);
  const side = (a: number, b: number): F => step(a - 0.5, face).mul(step(face, a + 0.5)).sub(step(b - 0.5, face).mul(step(face, b + 0.5)));
  // Стены смотрят прямо, скаты наклонены по высоте конька.
  const nx = side(0, 1).add(side(4, 5).mul(rise)), nz = side(2, 3).add(side(6, 7).mul(max(rise, 0.0001)));
  const ny = mix(face.lessThan(5.5).select(w.mul(0.5), inset), float(0), wall);
  mat.normalNode = transformNormalToView(varying(turn(nx, ny, nz)).normalize());

  const isWall = varying(wall), long = step(face, 1.5), u = varying(mix(p.x.mul(w), p.z.mul(d), long)), v = varying(ly), H = varying(top), kind = varying(look.x.mul(255)).add(0.5).floor(), homes = varying(look.y), seed = varying(look.w), f = varying(face);
  const is = (...k: number[]): F => k.reduce<F>((a, q) => a.add(step(q - 0.5, kind).mul(step(kind, q + 0.5))), float(0) as F);
  const plain = is(FACADE.shed, FACADE.canopy), low = is(FACADE.house, FACADE.service), glass = is(FACADE.glass), wide = is(FACADE.modern, FACADE.public);
  const bay = mix(mix(float(3.1), float(3.8), low), float(1.6), glass), storey = mix(float(2.95), float(3.6), glass.max(is(FACADE.stalinka)));
  const g = vec2(u.div(bay).add(0.5), v.div(storey)), cell = floor(g), q = fract(g), px = fwidth(g).max(1e-4);
  // Чёткое окно вблизи, вдали средний тон: стены не рябят.
  const band = (x: F, a: F | number, b: F | number, e: F): F => smoothstep(float(a as number).sub(e), float(a as number).add(e), x).mul(smoothstep(float(b as number).add(e), float(b as number).sub(e), x));
  const half = mix(mix(float(0.24), float(0.32), wide), float(0.44), glass), sharp = smoothstep(0.7, 0.25, px.x.max(px.y));
  const one = band(q.x, float(0.5).sub(half), float(0.5).add(half), px.x.mul(0.7)).mul(band(q.y, mix(float(0.3), float(0.08), glass), 0.82, px.y.mul(0.7)));
  const real = step(0, v).mul(step(cell.y.add(0.9).mul(storey), H)).mul(plain.oneMinus()).mul(isWall), win = mix(half.mul(mix(float(1.04), float(1.48), glass)), one, sharp).mul(real);
  const r1 = hash(cell.x.add(60).add(cell.y.mul(131)).add(f.mul(977)).add(seed.mul(4001))), r2 = hash(cell.x.add(90).add(f.mul(31)).add(seed.mul(811)));
  // Лоджии стоят стояками: светлые и тёмные панели одна над другой.
  const stack = step(0.62, r2).mul(is(FACADE.khrushchevka, FACADE.panel)).mul(real).mul(sharp), sill = stack.mul(band(q.y, 0.02, 0.4, px.y.mul(0.7)));
  const tone = texture(noise, vec2(u, v.mul(0.5)).div(17).add(seed.mul(13))).r, seams = is(FACADE.panel).mul(smoothstep(0.045, 0.02, q.x.min(q.y)).mul(sharp)).mul(0.3);
  const stone = wallC.rgb.mul(wallC.rgb), wallV = varying(stone) as unknown as V3;
  let front: V3 = wallV.mul(tone.mul(0.3).add(0.84)).mul(seams.oneMinus());
  front = mix(front, wallV.mul(r1.mul(0.5).add(0.62)), sill);
  front = mix(front, mix(vec3(0.035, 0.045, 0.055), vec3(0.16, 0.15, 0.135), step(0.7, r1).mul(glass.oneMinus()).mul(0.7)), win.mul(sill.oneMinus()));
  // Цоколь темнее, у земли грязнее.
  front = front.mul(mix(float(0.62), float(1), smoothstep(0, 3, v)));
  const tar = texture(noise, positionWorld.xz.div(23)).r, cover = varying(roofC.rgb.mul(roofC.rgb)) as unknown as V3, roof = mix(cover.mul(tar.mul(0.5).add(0.72)), SNOW, Y.snow.mul(tar.mul(0.3).add(0.7)));
  mat.colorNode = mix(roof, front, isWall);
  mat.roughnessNode = mix(float(0.92), float(0.16), win.mul(sill.oneMinus()));
  mat.aoNode = mix(float(1), mix(float(0.55), float(0.95), smoothstep(-1, 9, v)), isWall);
  const share = mix(litShare, litShare.mul(0.5), homes.oneMinus()), warm = mix(vec3(1, 0.62, 0.32), vec3(1, 0.86, 0.68), hash(r1.mul(913)));
  // Издалека окна сливаются: их общий свет слабее уличного.
  const lit = mix(share.mul(0.22), step(r1, share), sharp).mul(win).mul(smoothstep(0.02, 0.3, U.night.max(litShare.mul(0.4))));
  mat.emissiveNode = warm.mul(lit).mul(U.aloft.mul(0.6).add(0.62)).add(mix(roof, front, isWall).mul(vec3(0.03, 0.022, 0.015)).mul(U.night).mul(0.4));
  return mat;
}
interface Cell { x: number; z: number; r: number; mesh: THREE.Mesh | null; from: number[]; done: boolean }
interface Tier { set: BoxSet; range: number; step: number; cols: number; cells: Cell[]; mat: THREE.Material; limit: ReturnType<typeof uniform> }

/** Все дома города за подробной картой. Клетка строится, когда камера впервые подлетает ближе, и остаётся в памяти. */
export class RegionHouses {
  readonly group = new THREE.Group();
  /** Растёт с каждой новой клеткой: дальнюю тень пора обновить. */
  version = 0;
  private readonly region: Region;
  private readonly tiers: Tier[] = [];
  private readonly shape = shape();
  private readonly colours: Uint8Array;

  constructor(region: Region, noise: THREE.Texture) {
    this.region = region;
    const { info } = region.land, c = new THREE.Color();
    this.colours = new Uint8Array(info.palette.length * 3);
    // Корень из яркости: тёмным крышам хватает восьми бит.
    info.palette.forEach((hex, i) => { c.setHex(hex); this.colours.set([Math.round(Math.sqrt(c.r) * 255), Math.round(Math.sqrt(c.g) * 255), Math.round(Math.sqrt(c.b) * 255)], i * 3); });
    for (const [set, range, step] of [[region.big, CONFIG.region.big, 2], [region.small, CONFIG.region.small, 1]] as const) {
      const cols = Math.ceil(region.cols / step), rows = Math.ceil(region.rows / step), cells: Cell[] = [], size = step * REGION_CELL, limit = uniform(range as number);
      for (let k = 0; k < rows; k++) for (let i = 0; i < cols; i++) {
        const from: number[] = [];
        let n = 0;
        for (let b = 0; b < step; b++) for (let a = 0; a < step; a++) { const x = i * step + a, z = k * step + b; if (x < region.cols && z < region.rows) { const id = z * region.cols + x; from.push(id); n += set.from[id + 1]! - set.from[id]!; } }
        cells.push({ x: info.x0 + (i + 0.5) * size, z: info.z0 + (k + 0.5) * size, r: size * 0.71 + 60, mesh: null, from, done: n === 0 });
      }
      this.tiers.push({ set, range, step, cols, cells, mat: houseMaterial(noise, limit as unknown as F), limit });
    }
  }

  private build(t: Tier, c: Cell): void {
    c.done = true;
    const { region, colours } = this, { land } = region, b = emptyBox();
    let n = 0;
    for (const id of c.from) n += t.set.from[id + 1]! - t.set.from[id]!;
    const at = new Float32Array(n * 4), size = new Float32Array(n * 4), look = new Uint8Array(n * 4), wall = new Uint8Array(n * 4), roof = new Uint8Array(n * 4);
    let o = 0, low = 1e9, high = -1e9;
    for (const id of c.from) for (let i = t.set.from[id]!; i < t.set.from[id + 1]!; i++, o += 4) {
      t.set.read(i, b);
      const y = land.heightAt(b.x, b.z), rise = roofRise(b);
      at[o] = b.x - c.x; at[o + 1] = y; at[o + 2] = b.z - c.z; at[o + 3] = b.yaw;
      size[o] = b.w; size[o + 1] = b.d; size[o + 2] = b.top; size[o + 3] = rise;
      look[o] = b.facade; look[o + 1] = b.homes ? 255 : 0; look[o + 2] = b.roof === ROOF.gable || b.roof === ROOF.flat ? 0 : b.roof === ROOF.pyramid ? 250 : 215; look[o + 3] = (i * 97) & 255;
      for (let k = 0; k < 3; k++) { wall[o + k] = colours[b.wall * 3 + k]!; roof[o + k] = colours[b.cover * 3 + k]!; }
      low = Math.min(low, y - 8); high = Math.max(high, y + b.top + rise);
    }
    const g = new THREE.InstancedBufferGeometry();
    for (const [name, a] of Object.entries(this.shape.attributes)) g.setAttribute(name, a);
    g.setIndex(this.shape.index);
    g.setAttribute('iAt', new THREE.InstancedBufferAttribute(at, 4)); g.setAttribute('iSize', new THREE.InstancedBufferAttribute(size, 4));
    g.setAttribute('iLook', new THREE.InstancedBufferAttribute(look, 4, true)); g.setAttribute('iWall', new THREE.InstancedBufferAttribute(wall, 4, true)); g.setAttribute('iRoof', new THREE.InstancedBufferAttribute(roof, 4, true));
    g.instanceCount = n;
    g.boundingSphere = new THREE.Sphere(new THREE.Vector3(0, (low + high) / 2, 0), Math.hypot(c.r, (high - low) / 2));
    const m = (c.mesh = new THREE.Mesh(g, t.mat));
    m.position.set(c.x, 0, c.z); m.matrixAutoUpdate = false; m.updateMatrix();
    m.castShadow = m.receiveShadow = true; m.layers.enable(STATIC_LAYER);
    this.group.add(m); m.updateMatrixWorld(true);
    this.version++;
  }

  /** Показывает клетки в пределах видимости и строит до budget новых, ближние первыми. near сокращает дальность у земли. */
  update(x: number, z: number, near: number, budget = 1): void {
    for (const t of this.tiers) t.limit.value = t.range * near;
    for (const t of this.tiers) for (let left = budget; ; left--) {
      let best: Cell | null = null, bd = Infinity;
      for (const c of t.cells) {
        const d = Math.hypot(c.x - x, c.z - z) - c.r;
        if (c.mesh) c.mesh.visible = d < t.range * near;
        // Чуть дальше видимости: к приходу камеры всё уже стоит.
        else if (!c.done && d < t.range + 900 && d < bd) { bd = d; best = c; }
      }
      if (!best || left <= 0) break;
      this.build(t, best);
    }
  }
}
