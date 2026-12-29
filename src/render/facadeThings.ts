import * as THREE from 'three/webgpu';
import { snowed, snowOn } from './seasons';
import { abs, attribute, clamp, float, floor, fract, fwidth, max, min, mix, normalGeometry, normalWorld, positionGeometry, positionWorld, pow, reflect, smoothstep, step, texture, varying, vec2, vec3 } from 'three/tsl';
import { CONFIG } from '../config';
import type { City } from '../world/city';
import { TILE } from '../world/format';
import { DETAIL_KIND, DETAIL_STRIDE } from '../world/houses';
import { BALCONY_NEAR } from './facade';
import { around, bounce, lampLight, openSky, U, type F, type V3 } from './light';

/** Что рисует материал на грани: бетон и металл, лист ограждения, прутья, остекление, кондиционер, вывеска, маркиза. */
const K = { solid: 0, sheet: 1, bars: 2, glazing: 3, fan: 4, sign: 5, awning: 6 } as const;
/** Выдуманные вывески из обычных слов: ни одной настоящей марки. */
const WORDS = ['ДӘРІХАНА', 'КОФЕ', 'ПРОДУКТЫ', 'АЗЫҚ-ТҮЛІК', 'АПТЕКА 24', 'НАН • ХЛЕБ', 'ДӘМХАНА', 'САЛОН КРАСОТЫ', 'ГҮЛДЕР • ЦВЕТЫ', 'КІТАПТАР', 'ОПТИКА', 'СТОМАТОЛОГИЯ', 'НОТАРИУС', 'ШАШТАРАЗ', 'ПЕКАРНЯ', 'ДОНЕР', 'ХИМЧИСТКА', 'РЕМОНТ ТЕЛЕФОНОВ', 'КАНЦТОВАРЫ', 'КАФЕ', 'ЛОМБАРД', 'АЯҚ КИІМ', 'ОДЕЖДА', 'ОЙЫНШЫҚТАР', 'БИЛЬЯРД', 'ТУРАГЕНТСТВО', 'ШАЙХАНА', 'ФОТО • КӨШІРМЕ', 'ЗООТОВАРЫ', 'ТІГІН АТЕЛЬЕСІ', 'ХОЗТОВАРЫ', 'АСХАНА'];
/** Фон и буквы. Последние три: светлые буквы на тёмном коробе. */
const STYLE: readonly [string, string][] = [['#1f5f3f', '#f4f4ec'], ['#8c2222', '#f7f0e4'], ['#e9e6dc', '#23303d'], ['#224a78', '#f2f4f6'], ['#c98a1e', '#2a1c0c'], ['#e4e0d6', '#8a2323'], ['#20242a', '#f3dfb0'], ['#2a2422', '#f2f0ea'], ['#17201c', '#cfe8d2']];
const CW = 512, CH = 64;

function signAtlas(): THREE.CanvasTexture {
  const c = document.createElement('canvas'); c.width = CW * 2; c.height = CH * 16;
  const x = c.getContext('2d')!;
  x.textAlign = 'center'; x.textBaseline = 'middle';
  WORDS.forEach((w, i) => {
    const [bg, ink] = STYLE[(i * 5) % STYLE.length]!, ox = (i % 2) * CW, oy = Math.floor(i / 2) * CH;
    x.fillStyle = bg; x.fillRect(ox, oy, CW, CH);
    x.fillStyle = ink;
    x.font = `${i % 3 === 0 ? 800 : 600} ${i % 4 === 1 ? 40 : 36}px "Helvetica Neue", Arial, "Liberation Sans", sans-serif`;
    x.save(); x.translate(ox + CW / 2, oy + CH / 2 + 2);
    const wide = x.measureText(w).width; if (wide > 270) x.scale(270 / wide, 270 / wide);
    x.fillText(w, 0, 0); x.restore();
  });
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 8; t.generateMipmaps = true; t.minFilter = THREE.LinearMipmapLinearFilter;
  return t;
}

/** Собирает четырёхугольники: начало, ось u, ось v. Нормаль u×v. */
class Shape {
  private readonly pos: number[] = [];
  private readonly nor: number[] = [];
  private readonly kind: number[] = [];
  private readonly idx: number[] = [];
  quad(o: readonly number[], u: readonly number[], v: readonly number[], kind: number): this {
    const n = new THREE.Vector3(...(u as [number, number, number])).cross(new THREE.Vector3(...(v as [number, number, number]))).normalize(), b = this.kind.length;
    for (const [s, t] of [[0, 0], [1, 0], [1, 1], [0, 1]] as const) { this.pos.push(o[0]! + u[0]! * s + v[0]! * t, o[1]! + u[1]! * s + v[1]! * t, o[2]! + u[2]! * s + v[2]! * t); this.nor.push(n.x, n.y, n.z); this.kind.push(kind); }
    this.idx.push(b, b + 1, b + 2, b, b + 2, b + 3);
    return this;
  }
  /** Коробка у стены: задней грани нет. */
  box(x0: number, x1: number, y0: number, y1: number, z0: number, z1: number, front: number = K.solid, side: number = K.solid, caps = true): this {
    const w = x1 - x0, h = y1 - y0, d = z1 - z0;
    this.quad([x0, y0, z1], [w, 0, 0], [0, h, 0], front).quad([x1, y0, z1], [0, 0, -d], [0, h, 0], side).quad([x0, y0, z0], [0, 0, d], [0, h, 0], side);
    if (caps) this.quad([x0, y1, z1], [w, 0, 0], [0, 0, -d], K.solid).quad([x0, y0, z0], [w, 0, 0], [0, 0, d], K.solid);
    return this;
  }
  done(max: number): THREE.BufferGeometry {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.pos, 3)); g.setAttribute('normal', new THREE.Float32BufferAttribute(this.nor, 3)); g.setAttribute('kind', new THREE.Float32BufferAttribute(this.kind, 1)); g.setIndex(this.idx);
    g.setAttribute('info', new THREE.InstancedBufferAttribute(new Float32Array(max * 3), 3).setUsage(THREE.DynamicDrawUsage));
    return g;
  }
}
const DEPTH = 1.05;
const balcony = () => new Shape().box(-0.5, 0.5, -0.02, 0.13, 0, DEPTH).box(-0.5, 0.5, 0.13, 1.05, 0, DEPTH - 0.04, K.bars, K.bars, false).box(-0.5, 0.5, 1.05, 1.1, DEPTH - 0.09, DEPTH).box(-0.5, -0.485, 1.05, 1.1, 0, DEPTH - 0.09).box(0.485, 0.5, 1.05, 1.1, 0, DEPTH - 0.09);
const loggia = () => new Shape().box(-0.5, 0.5, -0.02, 0.13, 0, DEPTH).box(-0.49, 0.49, 0.13, 1.08, 0, DEPTH - 0.05, K.sheet, K.sheet, false).box(-0.49, 0.49, 1.08, 2.55, 0, DEPTH - 0.09, K.glazing, K.glazing).box(-0.5, 0.5, 1.05, 1.1, DEPTH - 0.12, DEPTH - 0.02);
const aircon = () => new Shape().box(-0.5, 0.5, 0, 0.56, 0.09, 0.37, K.fan).box(-0.38, -0.33, -0.04, 0, 0, 0.36).box(0.33, 0.38, -0.04, 0, 0, 0.36);
const porch = () => new Shape().box(-0.5, 0.5, 0, 0.12, 0, 1.35).box(-0.5, 0.5, 0.12, 0.16, 0, 1.38).box(-0.46, -0.435, -2.35, 0, 1.2, 1.26).box(0.435, 0.46, -2.35, 0, 1.2, 1.26);
const sign = () => new Shape().box(-0.5, 0.5, 0, 0.62, 0, 0.13, K.sign);
const awning = () => new Shape().quad([-0.5, -0.32, 1.0], [1, 0, 0], [0, 0.42, -1.0], K.awning).quad([-0.5, -0.5, 1.0], [1, 0, 0], [0, 0.18, 0], K.awning).quad([0.5, -0.32, 1.0], [0, 0, -1], [0, 0.42, 0], K.awning).quad([-0.5, -0.32, 0], [0, 0, 1], [0, 0.42, 0], K.awning);

function material(noise: THREE.Texture): THREE.MeshStandardNodeMaterial {
  const mat = new THREE.MeshStandardNodeMaterial({ metalness: 0, side: THREE.DoubleSide });
  const kind = varying(attribute<'float'>('kind', 'float')), info = varying(attribute<'vec3'>('info', 'vec3')), g = varying(positionGeometry), nl = varying(normalGeometry), wide = info.x, rnd = info.y, night = info.z;
  const is = (k: number): F => step(k - 0.5, kind).mul(step(kind, k + 0.5)), pick = (k: number): F => fract(rnd.mul(k));
  // Метры вдоль грани: спереди по ширине, сбоку по глубине.
  const front = step(0.5, nl.z.abs()), along = mix(g.z, g.x.mul(wide), front), span = mix(float(DEPTH), wide, front);
  const wet = texture(noise, vec2(positionWorld.x.add(positionWorld.z), positionWorld.y.mul(0.45)).div(2.1)).r, fine = texture(noise, vec2(positionWorld.x.sub(positionWorld.z), positionWorld.y).div(0.5)).r;
  const line = (d: F, w: number): F => smoothstep(w, w * 0.45, abs(d));

  const steelC = mix(vec3(0.045, 0.06, 0.055), vec3(0.17, 0.17, 0.165), step(0.55, pick(7.3)));
  const paints = mix(mix(mix(vec3(0.36, 0.35, 0.33), vec3(0.3, 0.215, 0.14), step(0.38, pick(5.1))), vec3(0.17, 0.235, 0.29), step(0.6, pick(5.1))), vec3(0.42, 0.4, 0.35), step(0.8, pick(5.1)));
  // Профлист или вагонка на глухом ограждении.
  const ribs = smoothstep(0.1, 0.5, abs(fract(along.div(0.115)).sub(0.5))), sheet = paints.mul(ribs.mul(0.3).add(0.72));
  const px = fwidth(along), gap = mix(float(0.115), float(0.23), step(0.022, px)), thick = max(float(0.011), px.mul(0.55)), bar = max(smoothstep(thick, thick.mul(0.45), abs(fract(along.div(gap)).sub(0.5).mul(gap))), line(g.y.sub(0.2), 0.02)), solidRail = step(0.62, pick(3.7));

  // Остекление: рамы на две-четыре створки, за стеклом тёмная лоджия с занавеской.
  const panes = floor(span.div(0.72)).max(1), cell = span.div(panes), fx = min(fract(along.div(cell).add(0.5)), fract(along.div(cell).add(0.5)).oneMinus()).mul(cell), fy = min(g.y.sub(1.08), float(2.55).sub(g.y));
  const frame = max(max(line(min(fx, fy), 0.07), line(g.y.sub(2.12), 0.035).mul(step(0.5, pick(2.9)))), step(0.5, nl.y.abs())), frameC = mix(vec3(0.62, 0.62, 0.6), vec3(0.2, 0.13, 0.08), step(0.72, pick(9.7)));
  const paneId = floor(along.div(cell).add(0.5)), curtain = step(0.45, fract(paneId.mul(0.37).add(pick(11.3)))).mul(smoothstep(1.2, 1.9, g.y.add(fine.mul(0.1))));
  const V = positionWorld.sub(U.eye).normalize(), N = normalWorld.toVar(), R = reflect(V, N) as V3, fres = pow(clamp(float(1).add(V.dot(N)), 0, 1), 4).mul(0.85).add(0.09);
  const glazing = is(K.glazing), glass = glazing.mul(frame.oneMinus());
  const behind = mix(vec3(0.02, 0.022, 0.024), vec3(0.23, 0.22, 0.2), curtain);

  // Кондиционер: решётка вентилятора и гофр.
  const q = vec2(g.x.mul(wide).add(0.11), g.y.sub(0.28)), r = q.length(), fanFace = is(K.fan).mul(front), rings = smoothstep(0.35, 0.65, abs(fract(r.mul(46)).sub(0.5)).mul(2)), hole = smoothstep(0.225, 0.215, r);
  const ac = mix(vec3(0.6, 0.6, 0.57), vec3(0.6, 0.6, 0.57).mul(rings.mul(0.55).add(0.12)), hole.mul(fanFace)).mul(float(1).sub(wet.mul(0.35)));

  // Вывеска: буквы не растягиваются, лишняя ширина занята фоном.
  const zoom = float(2.9).div(wide).max(1), su = clamp(g.x.mul(wide).mul(zoom).div(4.96), -0.485, 0.485).add(0.5), sv = clamp(g.y.sub(0.31).mul(zoom).div(0.62), -0.47, 0.47).add(0.5);
  const word = floor(rnd.mul(31.99)), sheetUv = vec2(word.mod(2).add(su).div(2), float(1).sub(floor(word.div(2)).add(sv.oneMinus()).div(16)));
  const letters = texture(signAtlas(), sheetUv).rgb, signFace = is(K.sign).mul(front).mul(step(0.5, nl.z)), signC = letters.mul(wet.mul(0.3).add(0.72));

  const cloth = mix(mix(vec3(0.33, 0.05, 0.045), vec3(0.05, 0.16, 0.1), step(0.4, pick(4.3))), vec3(0.06, 0.1, 0.2), step(0.75, pick(4.3))), stripes = mix(vec3(0.55, 0.53, 0.48), cloth, step(0.5, fract(g.x.mul(wide).div(0.44))));
  const awn = mix(cloth, stripes, step(0.35, pick(6.1))).mul(wet.mul(0.35).add(0.75));

  const slab = vec3(0.36, 0.345, 0.32);
  let c: V3 = slab.mul(wet.mul(0.55).add(0.55)).mul(fine.mul(0.3).add(0.85));
  c = mix(c, mix(sheet, paints, step(0.55, pick(8.9)).mul(0.7)).mul(wet.mul(0.5).add(0.62)), is(K.sheet));
  c = mix(c, mix(steelC, sheet.mul(wet.mul(0.5).add(0.62)), solidRail), is(K.bars));
  c = mix(c, frameC.mul(wet.mul(0.35).add(0.7)), glazing.mul(frame)); c = mix(c, behind, glass);
  c = mix(c, ac, is(K.fan)); c = mix(c, vec3(0.05), is(K.sign)); c = mix(c, signC, signFace); c = mix(c, awn, is(K.awning));
  c = snowed(c, snowOn(noise, normalWorld.y as unknown as F, 0.85));
  mat.colorNode = c;
  mat.maskNode = is(K.bars).mul(solidRail.oneMinus()).mul(bar.oneMinus()).lessThan(0.5);
  mat.roughnessNode = mix(float(0.88), float(0.12), glass).sub(signFace.mul(0.45)).sub(is(K.fan).mul(0.3)).sub(is(K.bars).mul(0.3));
  const open = openSky(1.2, normalWorld as unknown as V3);
  mat.aoNode = open.mul(glass.mul(0.75).oneMinus());
  const lit = step(fract(rnd.mul(37.7)), night).mul(U.night), warm = mix(vec3(1, 0.62, 0.3), vec3(0.85, 0.85, 0.8), step(0.7, pick(13.1)));
  // Короб вывески светится сам: у светлых ярче фон, у тёмных буквы.
  const glow = letters.mul(1.15).add(letters.mul(letters).mul(1.2)).mul(signFace).mul(U.night).mul(step(0.12, pick(17.9)));
  mat.emissiveNode = bounce(c, open).add(lampLight(c, float(0.7))).add(around(noise, R).mul(fres).mul(glass)).add(warm.mul(behind.mul(1.6).add(0.03)).mul(lit).mul(glass)).add(glow);
  return mat;
}

interface Pool { mesh: THREE.InstancedMesh; info: THREE.InstancedBufferAttribute; n: number; range: number }
/** Балконы, кондиционеры, козырьки и вывески у ближних домов. Дальше балконы дорисовывает материал стены. */
export class FacadeThings {
  readonly group = new THREE.Group();
  private readonly pools: Pool[] = [];
  private readonly m = new THREE.Matrix4();

  constructor(noise: THREE.Texture) {
    const mat = material(noise), near = BALCONY_NEAR + CONFIG.city.refresh + 6;
    const pool = (kind: number, shape: Shape, max: number, range: number, cast: boolean) => {
      const g = shape.done(max), mesh = new THREE.InstancedMesh(g, mat, max);
      mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      mesh.castShadow = cast; mesh.receiveShadow = true; mesh.frustumCulled = false; mesh.count = 0; mesh.visible = false; mesh.name = `фасад ${kind}`;
      this.pools[kind] = { mesh, info: g.getAttribute('info') as THREE.InstancedBufferAttribute, n: 0, range };
      this.group.add(mesh);
    };
    pool(DETAIL_KIND.balcony, balcony(), 5000, near, true);
    pool(DETAIL_KIND.loggia, loggia(), 5000, near, true);
    pool(DETAIL_KIND.aircon, aircon(), 3000, 110, false);
    pool(DETAIL_KIND.porch, porch(), 700, 170, true);
    pool(DETAIL_KIND.sign, sign(), 1600, 260, false);
    pool(DETAIL_KIND.awning, awning(), 700, 170, true);
  }

  refresh(city: City, x: number, z: number): void {
    for (const p of this.pools) p.n = 0;
    const e = this.m.elements;
    for (const { mesh: t } of city.tiles.values()) {
      const ox = t.tx * TILE, oz = t.tz * TILE, d = t.details;
      if (Math.max(ox - x, x - ox - TILE, oz - z, z - oz - TILE) > 275) continue;
      for (let i = 0; i < d.length; i += DETAIL_STRIDE) {
        const p = this.pools[d[i]!]!, px = d[i + 1]!, pz = d[i + 3]!, dx = px - x, dz = pz - z;
        if (dx * dx + dz * dz > p.range * p.range || p.n >= p.info.count) continue;
        const yaw = d[i + 4]!, c = Math.cos(yaw), s = Math.sin(yaw), w = d[i + 5]!, low = d[i] === DETAIL_KIND.loggia ? Math.min(1.18, (d[i + 6]! - 0.12) / 2.57) : 1;
        e[0] = c * w; e[1] = 0; e[2] = -s * w; e[4] = 0; e[5] = low; e[6] = 0; e[8] = s; e[9] = 0; e[10] = c;
        e[12] = px; e[13] = d[i + 2]!; e[14] = pz;
        p.mesh.setMatrixAt(p.n, this.m); p.info.setXYZ(p.n++, w, d[i + 7]!, 0.34);
      }
    }
    for (const p of this.pools) {
      p.mesh.count = p.n; p.mesh.visible = p.n > 0;
      if (!p.n) continue;
      const b = p.mesh.instanceMatrix;
      b.clearUpdateRanges(); b.addUpdateRange(0, p.n * 16); b.needsUpdate = true;
      p.info.clearUpdateRanges(); p.info.addUpdateRange(0, p.n * 3); p.info.needsUpdate = true;
    }
  }
}
