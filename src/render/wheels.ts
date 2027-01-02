import * as THREE from 'three/webgpu';
import { mergeVertices, toCreasedNormals } from 'three/addons/utils/BufferGeometryUtils.js';
import { abs, atan, attribute, cross, dFdx, dFdy, dot, faceDirection, float, floor, fract, length, max, min, mix, normalize, normalView, positionGeometry, positionView, sin, smoothstep, step, texture, varying, vec2, vec3 } from 'three/tsl';
import { merge, tint } from './geometry';
import { gloss } from './gloss';
import type { F, V2, V3 } from './light';

/** Рисунок колеса: городское литьё, спаренные спицы, внедорожное, штампованное с колпаком. */
export type Rim = 'city' | 'alloy' | 'tough' | 'steel';
export const RIMS = ['city', 'alloy', 'tough'] as const;
export const rimOf = (id: string): Rim => id === 'classic' ? 'steel' : id === 'offroad' || id === 'suv' ? 'tough' : id === 'sedan' || id === 'falcon' || id === 'volt' || id === 'breeze' || id === 'coupe' || id === 'crossover' ? 'alloy' : 'city';
/** Радиус посадки диска в долях радиуса колеса: остальное занимает резина. */
const SEAT: Record<Rim, number> = { city: 0.67, alloy: 0.72, tough: 0.6, steel: 0.62 };
/** Метки вместо цвета: резину, грубую резину и дальний диск рисует материал. */
const RUBBER = 0x0000ff, MUD = 0xff00ff, FAR = 0xffff00, W = 0.31;

/** Наклон поверхности от высоты h, м: работает при любом положении предмета, и у копий тоже. */
export function bumped(h: F): V3 {
  const n = normalView as unknown as V3, px = dFdx(positionView) as unknown as V3, py = dFdy(positionView) as unknown as V3, a = cross(py, n) as unknown as V3, b = cross(n, px) as unknown as V3, det = dot(px, a).mul(faceDirection) as unknown as F;
  return normalize(n.mul(abs(det).add(1e-9)).sub(a.mul(dFdx(h)).add(b.mul(dFdy(h))).mul(det.sign()))) as unknown as V3;
}

/** Спица: полоса со скошенными краями. Станции: [радиус, поворот, полуширина, высота лица, толщина]. */
function spoke(at: readonly (readonly [number, number, number, number, number])[], s: number): THREE.BufferGeometry {
  const pos: number[] = [], idx: number[] = [], n = 6;
  for (const [r, turn, half, top, thick] of at) {
    const c = Math.cos(turn), q = Math.sin(turn);
    for (const [u, y] of [[-1.15, top - thick], [-1, top - 0.022], [-0.72, top], [0.72, top], [1, top - 0.022], [1.15, top - thick]] as const) pos.push(r * c - u * half * q, y * s, r * q + u * half * c);
  }
  for (let i = 0; i + 1 < at.length; i++) for (let k = 0; k + 1 < n; k++) { const a = i * n + k, b = a + 1, c = a + n, d = c + 1; if (s > 0) idx.push(a, b, c, b, d, c); else idx.push(a, c, b, b, c, d); }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setIndex(idx);
  const out = toCreasedNormals(g, 0.55); g.dispose();
  return out;
}

/** Колесо: шина, диск, тормозной диск. Ось вдоль X, радиус 1. */
export function wheelGeometry(detail: number, rim: Rim = 'alloy'): THREE.BufferGeometry {
  const near = detail > 0, seg = near ? 44 : 14, R = SEAT[rim], parts: THREE.BufferGeometry[] = [], rubber = rim === 'tough' ? MUD : RUBBER;
  // Боковина выпуклая, плечо скруглено, у диска видна закраина.
  const half: readonly (readonly [number, number])[] = near ? [[R - 0.005, 0.25], [R + 0.03, 0.283], [R + (1 - R) * 0.38, 0.306], [R + (1 - R) * 0.62, W], [0.94, 0.3], [0.975, 0.278], [0.993, 0.245], [1, 0.2]] : [[R, 0.27], [R + (1 - R) * 0.5, W], [0.96, 0.29], [1, 0.22]];
  const tire = [...half.map(([r, y]) => [r, -y] as const), ...[...half].reverse()];
  parts.push(tint(new THREE.LatheGeometry(tire.map(([r, y]) => new THREE.Vector2(r, y)), seg), rubber));
  for (const s of [1, -1]) {
    const lathe = (pts: readonly (readonly [number, number])[], hex: number, n = seg): void => { parts.push(tint(new THREE.LatheGeometry((s > 0 ? [...pts].reverse() : pts).map(([r, y]) => new THREE.Vector2(r, y * s)), n), hex)); };
    const ring = (count: number, make: () => THREE.BufferGeometry, hex: number, shift = 0): void => { for (let i = 0; i < count; i++) parts.push(tint(make().rotateY((i / count) * Math.PI * 2 + shift), hex)); };
    if (!near) { lathe([[0.02, 0.2], [0.16, 0.2], [R - 0.07, 0.19]], FAR); lathe([[R - 0.08, 0.16], [R - 0.03, 0.26], [R + 0.01, 0.275]], 0xa4a8ac); continue; }
    if (rim === 'steel') {
      // Штампованный диск с прорезями и хромированным колпаком.
      lathe([[0.28, 0.2], [0.41, 0.13], [0.52, 0.16], [R - 0.05, 0.235], [R - 0.02, 0.262], [R + 0.01, 0.268]], 0x8f9396); lathe([[0, 0.33], [0.1, 0.325], [0.19, 0.3], [0.27, 0.245], [0.3, 0.19]], 0xdfe2e5);
      ring(12, () => new THREE.SphereGeometry(1, 8, 6).scale(0.025, 0.03, 0.05).translate(0.465, 0.143 * s, 0), 0x070707);
      continue;
    }
    // Бочка диска в глубину, закраина, тёмная середина и тормозной диск со ступицей.
    lathe([[R - 0.055, 0.0], [R - 0.05, 0.15], [R - 0.035, 0.235], [R - 0.012, 0.268], [R + 0.012, 0.272]], rim === 'tough' ? 0x868a8d : 0xa4a8ac); lathe([[0, 0.0], [R - 0.05, 0.0]], 0x0b0b0c);
    lathe([[0.2, 0.072], [0.235, 0.05], [0.46, 0.05], [0.47, 0.02]], 0x8d8f90); lathe([[0.02, 0.1], [0.19, 0.095], [0.2, 0.06]], 0x3a3330, 16);
    const e = R - 0.035;
    if (rim === 'city') {
      // Семь спиц, к ободу каждая расширяется.
      ring(7, () => spoke([[0.1, 0, 0.058, 0.2, 0.06], [0.24, 0, 0.046, 0.192, 0.075], [0.42, 0, 0.042, 0.206, 0.075], [0.55, 0, 0.056, 0.232, 0.07], [e, 0, 0.088, 0.252, 0.06]], s), 0xa4a8ac);
    } else if (rim === 'alloy') {
      for (const o of [-1, 1]) ring(5, () => spoke([[0.1, o * 0.2, 0.034, 0.2, 0.06], [0.24, o * 0.15, 0.032, 0.188, 0.08], [0.44, o * 0.165, 0.03, 0.2, 0.08], [0.6, o * 0.18, 0.033, 0.23, 0.07], [e, o * 0.185, 0.04, 0.254, 0.06]], s), 0xa9adb1);
    } else {
      // Шесть толстых спиц и кольцо с болтами.
      ring(6, () => spoke([[0.1, 0, 0.07, 0.215, 0.07], [0.28, 0, 0.062, 0.205, 0.1], [0.42, 0, 0.066, 0.215, 0.1], [e, 0, 0.1, 0.24, 0.08]], s), 0x868a8d);
      ring(18, () => new THREE.CylinderGeometry(0.0115, 0.0115, 0.02, 6).translate(R - 0.016, 0.272 * s, 0), 0xa4a8ac, 0.1);
    }
    // Ступица с утопленными гайками и колпачок без знака.
    lathe([[0.072, 0.19], [0.155, 0.2], [0.17, 0.185], [0.175, 0.14]], rim === 'tough' ? 0x868a8d : 0xa4a8ac, 24); lathe([[0, 0.226], [0.045, 0.223], [0.062, 0.21], [0.066, 0.185]], rim === 'tough' ? 0x2c2d2f : 0x9a9ea2, 20);
    ring(rim === 'tough' ? 6 : 5, () => new THREE.CylinderGeometry(0.0165, 0.019, 0.03, 6).translate(0.114, 0.198 * s, 0), 0x55585b, 0.3);
  }
  const all = merge(parts), g = mergeVertices(all, 1e-4); all.dispose();
  return g.rotateZ(Math.PI / 2);
}

/** Суппорт держится за подвеску и с колесом не вращается. */
export function caliperGeometry(): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];
  for (const s of [1, -1]) {
    const pts: THREE.Vector2[] = [], a = 0.42;
    for (let i = 0; i <= 8; i++) pts.push(new THREE.Vector2(Math.cos(a * (i / 4 - 1)) * 0.5, Math.sin(a * (i / 4 - 1)) * 0.5));
    for (let i = 8; i >= 0; i--) pts.push(new THREE.Vector2(Math.cos(a * 0.9 * (i / 4 - 1)) * 0.33, Math.sin(a * 0.9 * (i / 4 - 1)) * 0.33));
    parts.push(tint(new THREE.ExtrudeGeometry(new THREE.Shape(pts), { depth: 0.07, bevelEnabled: true, bevelThickness: 0.012, bevelSize: 0.012, bevelSegments: 2 }).rotateX(-Math.PI / 2).translate(0, s > 0 ? 0.035 : -0.105, 0), 0xa0a4a8));
  }
  // За осью и чуть выше неё.
  return merge(parts).rotateZ(Math.PI / 2).rotateX(-1.0);
}

/** Надпись на боковине: марка и размер вымышленные. */
let words: THREE.CanvasTexture | null = null;
function lettering(): THREE.CanvasTexture {
  if (words) return words;
  const canvas = document.createElement('canvas'), w = (canvas.width = 1024), h = (canvas.height = 64), g = canvas.getContext('2d')!;
  g.fillStyle = '#000'; g.fillRect(0, 0, w, h); g.fillStyle = '#fff'; g.textBaseline = 'middle'; g.textAlign = 'center';
  g.font = '800 52px "Avenir Next", "Segoe UI", system-ui, sans-serif'; g.fillText('ТҰЛПАР ЖОЛ', 300, 34, 400);
  g.font = '600 32px "Avenir Next", "Segoe UI", system-ui, sans-serif'; g.fillText('185/65 R15', 790, 34, 230);
  words = new THREE.CanvasTexture(canvas); words.anisotropy = 8;
  return words;
}

/** Резина и диски. Металл светлый, резина помечена цветом: её рисунок считается здесь, без новых треугольников. */
export function wheelMaterial(noise: THREE.Texture): THREE.Material {
  const c = varying(attribute<'vec3'>('color', 'vec3')) as unknown as V3, p = varying(positionGeometry) as unknown as V3, tyre = step(0.9, c.z).mul(step(c.y, 0.1)), mud = tyre.mul(step(0.5, c.x)), far = step(0.9, c.x).mul(step(0.9, c.y)).mul(step(c.z, 0.1)), solid = tyre.oneMinus();
  const r = length(p.yz) as unknown as F, turn = atan(p.z, p.y).div(Math.PI * 2).add(0.5) as unknown as F, ax = abs(p.x), px = max(length(dFdx(p)), length(dFdy(p))).max(1e-4) as unknown as F, near = smoothstep(0.014, 0.004, px);
  const line = (d: F, w: number): F => smoothstep(float(w).add(px), float(w).sub(px).max(0), abs(d)) as unknown as F, wave = (v: F): F => abs(fract(v).sub(0.5)).mul(2) as unknown as F;

  // Протектор: канавки вдоль, косые прорези поперёк. У внедорожного крупные шашки.
  const tread = smoothstep(0.962, 0.985, r), long = max(line(ax.sub(0.06) as F, 0.011), line(ax.sub(0.158) as F, 0.011)), sipes = smoothstep(0.24, 0.12, wave(turn.mul(64).add(ax.mul(4.5)) as F)).mul(smoothstep(0.065, 0.09, ax));
  const row = floor(ax.div(0.13)), lugs = max(smoothstep(0.4, 0.28, wave(turn.mul(28).add(row.mul(0.5)).add(ax.mul(1.2)) as F)), line(fract(ax.div(0.13)).sub(0.5).abs().sub(0.5).mul(0.13) as F, 0.016));
  const cut = mix(max(long, sipes.mul(0.8)), lugs, mud).mul(tread) as F;
  // Боковина: кольцевые рёбра, надпись, защитный буртик у диска.
  const wall = smoothstep(0.235, 0.27, ax).mul(smoothstep(0.985, 0.965, r)), seat = mix(float(0.69), float(0.6), mud), k = r.sub(seat).div(seat.oneMinus()) as F, rings = wave(r.mul(95) as F).mul(smoothstep(0.03, 0, abs(k.sub(0.84)).sub(0.05)).add(smoothstep(0.03, 0, abs(k.sub(0.2)).sub(0.03)))).clamp(0, 1);
  const u = fract(turn.mul(2).mul(step(0, p.x).mul(-2).add(1)).add(0.25)) as F, v = k.sub(0.36).div(0.27) as F, box = step(0, v).mul(step(v, 1)), word = (texture(lettering(), vec2(u, v) as unknown as V2).r as unknown as F).mul(box).mul(wall);
  const high = cut.mul(-0.018).add(rings.mul(wall).mul(0.0022)).add(word.mul(0.0035)).add(line(k.sub(0.72) as F, 0.01).mul(wall).mul(0.003)).mul(near).mul(tyre).mul(0.33) as F;

  // Дорожная пыль в канавках и на плече, след торможения на диске.
  const grime = texture(noise, vec2(turn.mul(5), r.mul(1.3).add(ax)) as unknown as V2).r as unknown as F, dust = smoothstep(0.25, 0.8, grime).mul(mix(float(0.2), float(0.42), tread)).add(cut.mul(0.15)) as F;
  const rubber = mix(vec3(0.03, 0.03, 0.031), vec3(0.11, 0.098, 0.083), dust).mul(cut.mul(0.72).oneMinus()).mul(word.mul(0.9).add(1)) as unknown as V3;
  const spokes = mix(float(1), smoothstep(0.62, 0.4, wave(turn.mul(5) as F)).mul(smoothstep(0.17, 0.24, r)).mul(0.88).oneMinus(), far), pads = smoothstep(0.2, 0.55, r).mul(grime.mul(0.5).add(0.12)).mul(solid) as F;
  const tone = mix(c, vec3(0.37, 0.385, 0.4), far) as unknown as V3, metal = smoothstep(0.05, 0.16, tone.y).mul(solid), bright = smoothstep(0.55, 0.7, tone.y).mul(solid);
  // Лицо спиц гладкое, у тормозного диска видны круги от колодок.
  const disc = step(0.2, r).mul(step(r, 0.475)).mul(step(ax, 0.054)).mul(metal), turned = disc.mul(sin(r.mul(420)).mul(0.5).add(0.5)).mul(near), soil = mix(vec3(1), vec3(0.5, 0.42, 0.35), pads.mul(bright.oneMinus())) as unknown as V3;
  const albedo = mix(tone.mul(metal.mul(0.62).oneMinus()).mul(bright.mul(0.9).oneMinus()).mul(soil), rubber, tyre).mul(spokes) as unknown as V3;
  const mat = gloss(noise, { albedo, f0: mix(vec3(0.03), tone.mul(0.9).mul(soil).mul(turned.mul(0.35).oneMinus()), metal).mul(spokes) as unknown as V3, rough: mix(mix(mix(float(0.85), float(0.34).add(pads.mul(0.25)), metal), float(0.1), bright), mix(float(0.72), float(0.55), word), tyre) as unknown as F, coat: float(0), shade: mix(float(1), float(0.9), tyre).mul(min(float(1), ax.div(0.16).mul(0.4).add(0.6))) as unknown as F }, { side: THREE.DoubleSide });
  mat.normalNode = bumped(high) as never;
  return mat;
}
