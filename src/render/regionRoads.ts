import * as THREE from 'three/webgpu';
import { SNOW, Y } from './seasons';
import { abs, attribute, cameraPosition, exp, float, floor, fract, fwidth, hash, length, max, mix, positionGeometry, positionWorld, smoothstep, step, texture, varying, vec2, vec3 } from 'three/tsl';
import { CONFIG } from '../config';
import { TILE } from '../world/format';
import type { City } from '../world/city';
import type { Region } from '../world/region';
import { LINE, REGION_CELL } from '../world/regionFormat';
import { U, type F, type V3 } from './light';

/** Виды лент сверх дорог: полоса, рулёжка, перрон, белая и жёлтая краска. */
export const FIELD = { runway: 8, taxiway: 9, apron: 10, white: 11, yellow: 12, asphalt: 13 } as const;
/** Ширина одной стороны по классам: такая же, как у сборщика. По ней видно, односторонняя ли улица. */
const ONE_WAY: Record<number, readonly number[]> = { [LINE.highway]: [12], [LINE.main]: [12, 10], [LINE.middle]: [8.5], [LINE.street]: [6] };
/** Клетка лент, м. */
const SIZE = REGION_CELL * 2;

/** Точка чуть ближе к глазу: лента не мерцает на земле ни вблизи, ни за километры. */
const lifted = (rank: F): THREE.Node<'vec3'> => {
  const p = positionGeometry, w = THREE.TSL.modelWorldMatrix.mul(THREE.TSL.vec4(p, 1)).xyz, d = U.eye.sub(w);
  return p.add(d.mul(rank.mul(0.00026).add(0.0018))).add(vec3(0, rank.mul(0.012).add(0.012), 0)) as unknown as THREE.Node<'vec3'>;
};
/** Кто поверх кого: проспект над переулком, полоса над рулёжкой, краска над всем. */
const RANK: Record<number, number> = { [LINE.water]: 0, [LINE.yard]: 1, [LINE.rail]: 2, [LINE.street]: 3, [LINE.middle]: 4, [LINE.main]: 5, [LINE.highway]: 6, [FIELD.apron]: 1, [FIELD.taxiway]: 2, [FIELD.asphalt]: 4, [FIELD.runway]: 4, [FIELD.yellow]: 6, [FIELD.white]: 7 };

/** Дороги, рельсы, реки и лётное поле одним материалом. Поток машин сверху тоже рисует он: тысячи машин ничего не стоят. */
export function stripMaterial(noise: THREE.Texture): THREE.MeshStandardNodeMaterial {
  const mat = new THREE.MeshStandardNodeMaterial({ metalness: 0 });
  const way = attribute<'vec4'>('way', 'vec4'), kind = varying(way.z).add(0.5).floor(), u = varying(way.x), v = varying(way.y), W = varying(way.w).abs(), one = step(varying(way.w), 0);
  const is = (...k: number[]): F => k.reduce<F>((a, q) => a.add(step(q - 0.5, kind).mul(step(kind, q + 0.5))), float(0) as F);
  mat.positionNode = lifted(Object.entries(RANK).reduce<F>((a, [q, r]) => (r ? a.add(step(Number(q) - 0.5, way.z).mul(step(way.z, Number(q) + 0.5)).mul(r)) : a), float(0) as F));
  const xz = positionWorld.xz, n1 = texture(noise, xz.div(43)).r, n2 = texture(noise, xz.div(9)).g, n3 = texture(noise, vec2(u.div(7), v.div(90))).r, px = max(fwidth(u), 1e-4), py = max(fwidth(v), 1e-4);
  const eye = length(cameraPosition.sub(positionWorld)), road = step(kind, LINE.yard + 0.5), wide = step(kind, LINE.middle + 0.5);
  let c: V3 = vec3(0.115, 0.112, 0.108).mul(n3.mul(0.3).add(0.85)).mul(n2.mul(0.3).add(0.84));
  c = mix(c, vec3(0.2, 0.18, 0.15).mul(n1.mul(0.4).add(0.8)), is(LINE.yard).mul(0.6));
  // Разметка: осевая и линии между полосами. Издалека она тоньше точки экрана и гаснет.
  const lanes = floor(W.div(3.4)).max(1), lane = u.div(W).add(0.5).mul(lanes), line = abs(fract(lane.add(0.5)).sub(0.5)).mul(W.div(lanes)), mid = abs(u), inside = smoothstep(0.4, 0.6, W.mul(0.5).sub(mid));
  const stroke = (d: F, half: number): F => smoothstep(px.add(half), half, d).mul(smoothstep(0.9, 0.12, px));
  const dash = step(fract(v.div(9)), 0.42), centre = mix(stroke(abs(mid.sub(0.14)), 0.07), stroke(mid, 0.07).mul(dash), one.max(is(LINE.middle, LINE.street))).mul(one.oneMinus());
  const paint = max(stroke(line, 0.06).mul(dash).mul(step(0.3, mid)), centre).mul(wide.max(is(LINE.street).mul(0.6))).mul(inside).mul(0.75);
  c = mix(c, vec3(0.62, 0.61, 0.57), paint);
  // Рельсы на щебне.
  const track = is(LINE.rail), gravel = vec3(0.16, 0.135, 0.11).mul(n2.mul(0.5).add(0.7)), rails = stroke(abs(mid.sub(0.76)), 0.05), ties = step(fract(v.div(0.6)), 0.4).mul(step(mid, 1.3)).mul(smoothstep(0.4, 0.1, py));
  c = mix(c, mix(mix(gravel, vec3(0.2, 0.19, 0.18), ties), vec3(0.3, 0.27, 0.25), rails), track);
  // Река в бетонных берегах.
  const river = is(LINE.water), bank = smoothstep(0.62, 0.72, mid.div(W.mul(0.5)));
  c = mix(c, mix(vec3(0.05, 0.06, 0.05), vec3(0.27, 0.26, 0.24), bank), river);
  // Лётное поле: бетонные плиты, следы шин посередине полосы, краска.
  const slab = fract(vec2(xz.x.mul(0.828).sub(xz.y.mul(0.561)), xz.y.mul(0.828).add(xz.x.mul(0.561))).div(7.5)), joint = smoothstep(0.012, 0.004, slab.x.min(slab.y)).mul(smoothstep(0.5, 0.15, px));
  const concrete = vec3(0.3, 0.29, 0.27).mul(n1.mul(0.35).add(0.8)).mul(n2.mul(0.2).add(0.9)).mul(joint.mul(0.35).oneMinus());
  const rubber = exp(u.div(7).pow(2).negate()).mul(n3.mul(0.7).add(0.25)).mul(smoothstep(1500, 300, abs(v).min(abs(v.sub(4400))))).mul(0.6);
  c = mix(c, concrete, is(FIELD.runway, FIELD.apron)); c = mix(c, concrete.mul(0.8), is(FIELD.taxiway)); c = mix(c, vec3(0.045), is(FIELD.runway).mul(rubber));
  c = mix(c, vec3(0.095, 0.094, 0.092).mul(n1.mul(0.4).add(0.8)), is(FIELD.asphalt));
  const worn = smoothstep(0.1, 0.4, n2.mul(0.6).add(n1.mul(0.4)));
  c = mix(c, vec3(0.7, 0.69, 0.66).mul(worn.mul(0.35).add(0.65)), is(FIELD.white)); c = mix(c, vec3(0.62, 0.42, 0.06).mul(worn.mul(0.35).add(0.65)), is(FIELD.yellow));

  // Поток машин. Едут по правой стороне, каждая полоса со своим сдвигом. Вблизи их сменяют настоящие.
  const id = floor(lane), away = mix(step(u, 0).mul(2).sub(1).negate(), float(1), one), speed = mix(mix(float(17), float(12), is(LINE.main)), float(9), is(LINE.middle)), gap = 24;
  const run = v.mul(away).sub(U.time.mul(speed)).div(gap).add(hash(id.add(way.z.mul(17)).add(40)).mul(7)), car = floor(run), at = fract(run).sub(0.5).mul(gap), r = hash(car.add(9000).add(id.mul(57)).add(away.mul(311))), r2 = fract(r.mul(97.3));
  const busy = mix(float(0.62), float(0.26), U.night), on = step(r, busy).mul(wide).mul(smoothstep(90, 150, eye)), off = fract(lane).sub(0.5).mul(W.div(lanes)), half = r2.mul(0.35).add(2.1);
  const fade = smoothstep(1.6, 0.4, px), body = smoothstep(px.mul(0.6).add(0.92), 0.92, abs(off)).mul(smoothstep(py.mul(0.6).add(half), half, abs(at))).mul(on).mul(fade), shade = smoothstep(1.25, 0.95, abs(off.add(0.25))).mul(smoothstep(half.add(0.5), half, abs(at))).mul(on).mul(fade);
  const paintOf = mix(mix(mix(vec3(0.62), vec3(0.03), step(0.3, r2)), vec3(0.3, 0.31, 0.33), step(0.52, r2)), mix(vec3(0.3, 0.03, 0.025), vec3(0.04, 0.08, 0.2), step(0.9, r2)), step(0.78, r2));
  const glass = smoothstep(0.55, 0.75, abs(at.add(0.15))).mul(smoothstep(1.5, 1.3, abs(at.add(0.15)))).mul(step(abs(off), 0.76));
  c = mix(c, c.mul(0.35), shade.mul(U.night.oneMinus())); c = mix(c, mix(paintOf, vec3(0.02, 0.025, 0.03), glass), body);
  c = mix(c, SNOW.mul(0.7), Y.snow.mul(body.oneMinus()).mul(river.mul(bank).mul(0.8).add(is(LINE.yard, LINE.rail).mul(0.55)).add(river.oneMinus().mul(n1.mul(0.3)).mul(is(FIELD.runway).mul(0.6).oneMinus())).clamp(0, 1))) as unknown as V3;
  // Дождь: асфальт и бетон темнеют и блестят, вода и крыши машин и так блестят.
  const damp = U.wet.mul(river.oneMinus()).mul(track.oneMinus()).mul(body.oneMinus());
  c = c.mul(mix(float(1), float(0.6), damp)) as unknown as V3;
  mat.colorNode = c;
  mat.roughnessNode = mix(mix(mix(float(0.93), float(0.09), river.mul(bank.oneMinus())), float(0.42), damp), float(0.35), body);
  // Ночь: пятна фонарей вдоль улицы, белый свет спереди, красный сзади.
  const lamp = fract(v.div(36)).sub(0.5).mul(36), side = W.mul(0.5).sub(mid), pool = exp(lamp.mul(lamp).add(side.mul(side)).div(-60)), lit = road.mul(is(LINE.yard).mul(0.75).oneMinus()), mean = float(0.24);
  const tint = mix(vec3(1, 0.62, 0.3), vec3(0.9, 0.95, 1), step(0.2, texture(noise, xz.div(2900)).r.sub(0.32))), glow = mix(mean, pool.mul(0.75).add(0.03), smoothstep(12, 4, py));
  const beam = smoothstep(half, half.add(2), at).mul(smoothstep(half.add(9), half.add(2), at)).mul(smoothstep(1.7, 0.4, abs(off))), front = smoothstep(half.sub(0.5), half.sub(0.1), at), back = smoothstep(half.sub(0.45), half.sub(0.1), at.negate());
  const cars = vec3(1, 0.94, 0.8).mul(front.mul(body).mul(5).add(beam.mul(on).mul(0.35))).add(vec3(1, 0.05, 0.02).mul(back).mul(body).mul(2.2));
  mat.emissiveNode = tint.mul(glow).mul(lit).mul(U.aloft.mul(0.6).add(0.5)).add(cars.mul(fade)).mul(U.night).add(c.mul(vec3(0.03, 0.022, 0.015)).mul(U.night));
  return mat;
}

/** Собирает ленты в один меш. */
export class Strips {
  private readonly pos: number[] = [];
  private readonly way: number[] = [];
  private readonly idx: number[] = [];
  private readonly height: (x: number, z: number) => number;
  private readonly ox: number;
  private readonly oz: number;
  low = 1e9;
  high = -1e9;
  constructor(ox: number, oz: number, height: (x: number, z: number) => number) { this.ox = ox; this.oz = oz; this.height = height; }

  private vertex(x: number, z: number, u: number, v: number, kind: number, width: number): number {
    const y = this.height(x, z);
    this.low = Math.min(this.low, y); this.high = Math.max(this.high, y);
    this.pos.push(x - this.ox, y, z - this.oz); this.way.push(u, v, kind, width);
    return this.pos.length / 3 - 1;
  }
  /** Треугольник всегда смотрит вверх, как бы ни шла лента. */
  private tri(a: number, b: number, c: number): void {
    const { pos } = this, ax = pos[a * 3]!, az = pos[a * 3 + 2]!, up = (pos[b * 3 + 2]! - az) * (pos[c * 3]! - ax) - (pos[b * 3]! - ax) * (pos[c * 3 + 2]! - az);
    if (up > 0) this.idx.push(a, b, c); else this.idx.push(a, c, b);
  }
  /** p: x, z подряд. step: длинные отрезки дробятся, чтобы лечь на рельеф. oneway прячется в знаке ширины. */
  ribbon(p: ArrayLike<number>, from: number, to: number, kind: number, width: number, oneway: boolean, step = 60, v = 0): void {
    const h = width / 2, w = oneway ? -width : width;
    let a = -1, b = -1;
    for (let i = from; i < to; i++) {
      const x = p[i * 2]!, z = p[i * 2 + 1]!, q = Math.max(from, i - 1), n = Math.min(to - 1, i + 1);
      let ax = x - p[q * 2]!, az = z - p[q * 2 + 1]!, bx = p[n * 2]! - x, bz = p[n * 2 + 1]! - z;
      const la = Math.hypot(ax, az), lb = Math.hypot(bx, bz);
      if (la < 0.01) { ax = bx / (lb || 1); az = bz / (lb || 1); } else { ax /= la; az /= la; }
      if (lb < 0.01) { bx = ax; bz = az; } else { bx /= lb; bz /= lb; }
      // На изломе край идёт по биссектрисе; на остром углу срез ограничен.
      let mx = ax + bx, mz = az + bz;
      const lm = Math.hypot(mx, mz) || 1, k = Math.min(1.6, 1 / Math.max(0.3, (mx * bx + mz * bz) / lm));
      mx /= lm; mz /= lm;
      // Лево движения вперёд: (dz, −dx).
      const px = mz * h * k, pz = -mx * h * k;
      if (i > from) {
        const cuts = Math.max(1, Math.ceil(la / step)), x0 = p[q * 2]!, z0 = p[q * 2 + 1]!;
        for (let c = 1; c < cuts; c++) { const t = c / cuts, cx = x0 + (x - x0) * t, cz = z0 + (z - z0) * t; const l = this.vertex(cx + az * h, cz - ax * h, -h, v + la * t, kind, w), r = this.vertex(cx - az * h, cz + ax * h, h, v + la * t, kind, w); this.tri(a, l, b); this.tri(b, l, r); a = l; b = r; }
        v += la;
      }
      const l = this.vertex(x + px, z + pz, -h, v, kind, w), r = this.vertex(x - px, z - pz, h, v, kind, w);
      if (i > from) { this.tri(a, l, b); this.tri(b, l, r); }
      a = l; b = r;
    }
  }
  polygon(ring: readonly number[], kind: number): void {
    const pts = Array.from({ length: ring.length / 2 }, (_, i) => new THREE.Vector2(ring[i * 2]!, ring[i * 2 + 1]!)), at = pts.map((p) => this.vertex(p.x, p.y, 0, 0, kind, 100));
    for (const t of THREE.ShapeUtils.triangulateShape(pts, [])) this.tri(at[t[0]!]!, at[t[1]!]!, at[t[2]!]!);
  }
  get size(): number { return this.idx.length; }
  geometry(radius: number): THREE.BufferGeometry {
    const g = new THREE.BufferGeometry(), n = this.pos.length / 3, up = new Int8Array(n * 4);
    for (let i = 0; i < n; i++) up[i * 4 + 1] = 127;
    g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(this.pos), 3)); g.setAttribute('way', new THREE.BufferAttribute(new Float32Array(this.way), 4)); g.setAttribute('normal', new THREE.BufferAttribute(up, 4, true));
    g.setIndex(new THREE.BufferAttribute(new Uint32Array(this.idx), 1));
    g.boundingSphere = new THREE.Sphere(new THREE.Vector3(0, (this.low + this.high) / 2, 0), Math.hypot(radius, (this.high - this.low) / 2 + 20));
    return g;
  }
}

/** Дороги всего города лентами вокруг камеры. */
export class RegionRoads {
  readonly group = new THREE.Group();
  private readonly region: Region;
  private readonly mat: THREE.Material;
  private readonly cells: { x: number; z: number; from: number[]; mesh: THREE.Mesh | null; done: boolean; home: boolean }[] = [];

  constructor(region: Region, city: City, mat: THREE.Material) {
    this.region = region; this.mat = mat;
    const { info } = region.land, o = city.files.index.outer, k2 = SIZE / REGION_CELL;
    for (let k = 0; k < Math.ceil(region.rows / k2); k++) for (let i = 0; i < Math.ceil(region.cols / k2); i++) {
      const from: number[] = [];
      for (let b = 0; b < k2; b++) for (let a = 0; a < k2; a++) if (i * k2 + a < region.cols && k * k2 + b < region.rows) from.push((k * k2 + b) * region.cols + i * k2 + a);
      const x = info.x0 + (i + 0.5) * SIZE, z = info.z0 + (k + 0.5) * SIZE;
      this.cells.push({ x, z, from, mesh: null, done: false, home: x > o.x0 * TILE && x < (o.x1 + 1) * TILE && z > o.z0 * TILE && z < (o.z1 + 1) * TILE });
    }
  }

  private build(c: RegionRoads['cells'][number]): void {
    c.done = true;
    const { ways, land } = this.region, s = new Strips(c.x, c.z, (x, z) => land.heightAt(x, z));
    // Мелкие ленты первыми: проспект ложится поверх переулка.
    const list: number[] = [];
    for (const id of c.from) for (let i = ways.from[id]!; i < ways.from[id + 1]!; i++) list.push(i);
    const rank = (i: number) => (ways.kind[i] === LINE.water ? 9 : ways.kind[i]!);
    list.sort((a, b) => rank(b) - rank(a));
    for (const i of list) { const kind = ways.kind[i]!, width = ways.width[i]! / 2; s.ribbon(ways.points, ways.start[i]!, ways.start[i + 1]!, kind, width, ONE_WAY[kind]?.includes(width) ?? false); }
    if (!s.size) return;
    const m = (c.mesh = new THREE.Mesh(s.geometry(SIZE * 0.71 + 400), this.mat));
    m.position.set(c.x, 0, c.z); m.matrixAutoUpdate = false; m.updateMatrix(); m.receiveShadow = true; m.renderOrder = 2;
    this.group.add(m); m.updateMatrixWorld(true);
  }

  /** street: игрок у самой земли, там ленты центра прячутся под настоящими улицами. */
  update(x: number, z: number, street: boolean, budget = 1): void {
    const R = CONFIG.region.roads;
    for (let left = budget; ; left--) {
      let best = null, bd = Infinity;
      for (const c of this.cells) {
        const d = Math.hypot(c.x - x, c.z - z) - SIZE * 0.71;
        if (c.mesh) c.mesh.visible = d < R && !(street && c.home);
        else if (!c.done && d < R + 900 && d < bd) { bd = d; best = c; }
      }
      if (!best || left <= 0) break;
      this.build(best);
    }
  }
}
