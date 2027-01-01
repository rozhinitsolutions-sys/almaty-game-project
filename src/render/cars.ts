import * as THREE from 'three/webgpu';
import { SNOW, Y } from './seasons';
import { abs, attribute, dFdx, dFdy, float, floor, fract, length, max, min, mix, normalize, positionGeometry, normalGeometry, positionWorld, cameraPosition, dot, frontFacing, normalWorld, pow, sin, smoothstep, step, texture, varying, vec2, vec3, vec4 } from 'three/tsl';
import { carMap, MAP } from '../world/carMaps';
import { doorsOf } from '../world/carDoors';
import { CAR_SHAPES, PART, SEATS, type CarShape } from '../world/carShapes';
import type { PackedMesh } from '../world/models';
import { merge, tint } from './geometry';
import { gloss } from './gloss';
import { U, type F, type V2, type V3, type V4 } from './light';

export function packedGeometry(m: PackedMesh): THREE.BufferGeometry {
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(m.position, 3));
  g.setAttribute('normal', new THREE.BufferAttribute(m.normal, 3));
  if (m.extra) g.setAttribute('extra', new THREE.BufferAttribute(m.extra, 4, true));
  g.setIndex(new THREE.BufferAttribute(m.index, 1));
  return g;
}

/** Номера на машинах: вымышленные, по одному на полосу. Первая полоса у машины игрока. */
export const PLATES = ['015 TLP 02', '482 KTR 02', '316 ALM 02', '750 NUR 02', '129 SAR 02', '904 ZHR 02', '637 AZA 02', '271 BKT 02', '558 DAN 02', '843 ERK 02', '190 GUL 02', '465 MRT 02', '728 OLZ 02', '312 SHN 02', '986 TMR 02', '207 YBK 02'];
let plates: THREE.Texture | null = null;
export function plateMap(): THREE.Texture {
  if (plates) return plates;
  const cv = document.createElement('canvas'), h = 64;
  cv.width = 300; cv.height = h * PLATES.length;
  const x = cv.getContext('2d')!;
  PLATES.forEach((t, i) => {
    const y = i * h, [num, word, region] = t.split(' ') as [string, string, string];
    x.fillStyle = '#16181a'; x.fillRect(0, y, 300, h); x.fillStyle = '#e9e9e4'; x.fillRect(3, y + 3, 294, h - 6);
    x.fillStyle = '#16181a'; x.fillRect(236, y + 3, 3, h - 6);
    x.font = 'bold 46px Arial, sans-serif'; x.textBaseline = 'middle'; x.textAlign = 'center'; x.fillText(`${num} ${word}`, 136, y + h / 2 + 3, 176); x.fillText(region, 268, y + h / 2 + 3);
    x.fillStyle = '#3aa3b8'; x.fillRect(10, y + 14, 26, 16); x.fillStyle = '#e6c33b'; x.beginPath(); x.arc(23, y + 22, 5, 0, 7); x.fill();
    x.fillStyle = '#16181a'; x.font = 'bold 15px Arial, sans-serif'; x.fillText('KZ', 23, y + 44);
  });
  plates = new THREE.CanvasTexture(cv);
  plates.colorSpace = THREE.SRGBColorSpace; plates.anisotropy = 8;
  return plates;
}

export interface PaintInputs { /** Камера в салоне. */ within?: F; paint: V3; seed: F; brake: F; left: F; right: F; head: F; reverse?: F; /** Шапка снега зимой: 1 у стоящих, у едущих тоньше. */ snow?: F; /** Раскраска патруля поверх краски. */ patrol?: boolean }
let liveryMap: THREE.CanvasTexture | null = null;
/** Белый кузов, синяя полоса по борту и надпись. Знаки свои, не настоящей полиции. */
function livery(paint: V3, p: V3, n: V3): V3 {
  if (!liveryMap) {
    const canvas = document.createElement('canvas'), w = (canvas.width = 1024), h = (canvas.height = 192), g = canvas.getContext('2d')!;
    g.fillStyle = '#000'; g.fillRect(0, 0, w, h); g.fillStyle = '#fff'; g.font = '800 150px "Avenir Next", "Segoe UI", system-ui, sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillText('ПАТРУЛЬ', w / 2, h / 2 + 8, w - 40);
    liveryMap = new THREE.CanvasTexture(canvas); liveryMap.anisotropy = 8;
  }
  const side = step(0.55, abs(n.x)), hood = step(0.8, n.y).mul(step(0.9, p.z)), blue = vec3(0.012, 0.07, 0.36), facing = step(0, p.x).mul(2).sub(1);
  const strip = step(0.72, p.y).mul(step(p.y, 1.0)).mul(side), slash = step(0.5, fract(p.z.add(p.y.mul(0.8)).mul(2.6))).mul(step(abs(p.z), 0.95).oneMinus());
  const inBox = (u: F, v: F): F => step(0, u).mul(step(u, 1)).mul(step(0, v)).mul(step(v, 1)), word = (u: F, v: F): F => (texture(liveryMap!, vec2(u, v) as unknown as V2).r as unknown as F).mul(inBox(u, v));
  const u1 = p.z.mul(facing).div(-1.72).add(0.5) as unknown as F, v1 = p.y.sub(0.72).div(0.28) as unknown as F, u2 = p.x.div(1.3).add(0.5) as unknown as F, v2 = p.z.sub(1.28).div(0.3) as unknown as F;
  const base = mix(paint, blue, strip.mul(slash.mul(0.7).add(step(abs(p.z), 0.95)))) as unknown as V3;
  return mix(mix(base, vec3(0.86), word(u1, v1).mul(side)), blue, word(u2, v2.oneMinus() as unknown as F).mul(hood)) as unknown as V3;
}
/** Ночью одинаково видно и габариты, и стоп-сигнал. */
const RED = vec3(1, 0.045, 0.02), AMBER = vec3(1, 0.36, 0.03), WHITE = vec3(1, 0.93, 0.8);

const mapOf = new Map<string, THREE.DataTexture>(), drawn = new Map<string, Uint8Array<ArrayBuffer>>();
/** Считает развёртки в фоновом потоке. Если он не запустился, их посчитает сама игра: чуть дольше, но так же. */
export function drawCarMaps(): Promise<void> {
  return new Promise((done) => {
    try {
      const worker = new Worker(new URL('../world/cars.worker.ts', import.meta.url), { type: 'module' }), end = (): void => { worker.terminate(); done(); };
      worker.onmessage = (e: MessageEvent<{ id: string; data: Uint8Array<ArrayBuffer> } | null>) => { if (e.data) drawn.set(e.data.id, e.data.data); else end(); };
      worker.onerror = end;
      worker.postMessage(0);
    } catch { done(); }
  });
}
function shapeMap(c: CarShape): THREE.DataTexture {
  let t = mapOf.get(c.id);
  if (!t) {
    t = new THREE.DataTexture(drawn.get(c.id) ?? carMap(c), MAP.size, MAP.size, THREE.RGBAFormat, THREE.UnsignedByteType);
    t.minFilter = t.magFilter = THREE.LinearFilter; t.needsUpdate = true;
    // Развёртка уже в видеопамяти: копия в обычной не нужна.
    const sent = t; sent.onUpdate = () => { sent.image.data = null; sent.onUpdate = null; };
    mapOf.set(c.id, t); drawn.delete(c.id);
  }
  return t;
}

/** Место точки на развёртке кузова и всё, что на ней нарисовано. */
function layout(c: CarShape) {
  const p = varying(positionGeometry) as unknown as V3, n = normalize(varying(normalGeometry)) as unknown as V3, a = abs(n), [w0, w1] = c.windshield, [r0, r1] = c.rear;
  const px = max(length(dFdx(p)), length(dFdy(p))).max(1e-4);
  const between = (v: F, lo: number, hi: number): F => step(lo, v).mul(step(v, hi));
  const side = step(max(a.z, max(float(0.42), n.y.mul(0.75))), a.x), high = step(w0[1] - 0.05, p.y);
  // Наклон поверхности не проверяем: у верхнего края стекла он уже как у крыши, а где кончается стекло, знает развёртка.
  const pane = max(between(p.z, w1[0] - 0.14, w0[0] + 0.03), between(p.z, r0[0] - 0.03, r1[0] + 0.14)).mul(high), end = max(pane, step(n.y, 0.68)), front = step(0, p.z);
  const us = vec2(p.z.div(MAP.span).add(0.5), p.y.div(MAP.span)), ut = vec2(p.z.div(MAP.span).add(0.5), abs(p.x).add(MAP.side + MAP.pad).div(MAP.span)), ue = vec2(abs(p.x).add(mix(float(MAP.rear), float(0), front)).add(MAP.pad).div(MAP.span), p.y.add(MAP.side + MAP.top).div(MAP.span));
  const at = (uv: unknown): V4 => texture(shapeMap(c), uv as V2) as unknown as V4, m = at(mix(mix(ut, ue, end), us, side)), R = MAP.reach;
  // Стенки ниш и загнутые края фар смотрят вбок и вверх: для них рисунок берётся с вида спереди и сзади.
  const face = at(ue), zs = c.side.map((v) => v[0]), tip = max(step(Math.max(...zs) - 0.42, p.z), step(p.z, Math.min(...zs) + 0.3)).mul(step(p.y, w0[1] - 0.06)), lit = tip.mul(step(0.1, a.z)), pit = tip.mul(step(c.sill + 0.02, p.y));
  // Стекло спереди и сзади хранится с большим размахом: там шире уплотнитель.
  return { p, n, px, side, end: end.mul(side.oneMinus()), front, glass: m.r.sub(0.5).mul(2).mul(R).mul(mix(float(1), float(1.8), end.mul(side.oneMinus()))), gap: m.g.mul(R), lamp: mix(m.b, min(m.b, face.b), lit).sub(0.5).mul(2).mul(R), black: mix(m.a, min(m.a, face.a.sub(0.06)), pit).sub(0.5).mul(2).mul(R) };
}
/** Открытая дверь: side 1 слева и −1 справа, row 0 передняя, on — вынута ли она из кузова. */
export interface DoorInputs { side: F; row: F; on: F }
/** 1 там, где на кузове открытая сейчас дверь. */
function doorMask(c: CarShape, d: DoorInputs, p: V3, shell: F): F {
  const wide = Math.max(...c.plan.map((v) => v[1])), first = c.doors[0]!, last = c.doors[c.doors.length - 1]!;
  const edge = (e: readonly (readonly [number, number])[]): F => e.slice(1).reduce<F>((z, [y, v], i) => mix(z, float(v), p.y.sub(e[i]![0]).div(y - e[i]![0]).clamp(0, 1)), float(e[0]![1]));
  const low = mix(float(first[3]), float(last[3]), p.z.sub(first[1]).div(last[1] - first[1]).clamp(0, 1));
  const one = doorsOf(c).reduce<F>((s, w, i) => s.add(step(edge(w.rear), p.z).mul(step(p.z, edge(w.front))).mul(step(p.y, w.high)).mul(step(d.row.sub(i).abs(), 0.5))), float(0));
  // Салон за дверью остаётся на месте: снимается обшивка и то, что прикреплено снаружи.
  const outer = max(shell.mul(step(0.35, abs(p.x))), step(wide - 0.075, abs(p.x)));
  return one.mul(step(low, p.y)).mul(outer).mul(step(0, p.x.mul(d.side)));
}
/** Только самый нос: дальше та же отметка на развёртке значит пороги. */
const tipOf = (c: CarShape, p: V3): F => step(Math.max(...c.side.map((v) => v[0])) - 0.42, p.z);
/** Край стекла: чёрная кайма внутри лобового, у боковых узкая. */
const rim = (c: CarShape, end: F): F => c.id === 'classic' ? float(0.002) : mix(float(0.004), float(0.02), end);

/**
 * Кузов со всеми деталями: лак, резинки, фонари, хром, салон.
 * cut: стёкла вырезаны, за ними настоящий салон. Иначе стекло тёмное, салон только угадывается.
 */
export function carMaterial(c: CarShape, noise: THREE.Texture, i: PaintInputs, cut: boolean, door?: DoorInputs, leaf = false, within: F | null = null): THREE.Material {
  const classic = c.id === 'classic', q = layout(c), { p, n, px, front } = q, e = varying(attribute<'vec4'>('extra', 'vec4')) as unknown as V4, id = e.x.mul(255), is = (k: number): F => step(abs(id.sub(k)), 0.5), shell = is(PART.shell);
  const fill = (d: F): F => float(0.5).sub(d.div(px)).clamp(0, 1), band = (d: F, w: number): F => float(w).sub(abs(d)).div(px).add(0.5).clamp(0, 1).mul(min(float(1), float(w * 2.4).div(px)));
  const wide = Math.max(...c.plan.map((v) => v[1])), inner = frontFacing.select(float(0), float(1)).mul(shell);
  const wheelAt = (z: number): F => length(vec2(p.z.sub(z), p.y.sub(c.wheel + 0.015))).sub(c.arch), arch = min(wheelAt(c.axles[0]), wheelAt(c.axles[1])), sideOn = step(wide - 0.32, abs(p.x));
  const pane = fill(q.glass.add(rim(c, q.end))).mul(shell), hole = max(cut ? pane : float(0), fill(arch).mul(sideOn).mul(shell));

  // Краска: пыль снизу и за колёсами, щели между панелями, резинки вокруг стёкол.
  const dustN = texture(noise, vec2(p.z.add(i.seed.mul(5)), p.y.add(p.x.mul(0.6))).div(1.3) as unknown as V2).r, dust = smoothstep(0.62, 0.12, p.y).mul(dustN.mul(0.9).add(0.12)).add(smoothstep(0.62, 0.8, n.y).mul(dustN).mul(0.09)).mul(classic ? 0.3 : 0.36).mul(fract(i.seed.mul(13.37)).mul(0.8).add(0.3)).clamp(0, 0.75);
  const gap = max(band(q.gap, 0.0028), band(q.lamp.sub(0.002), 0.0028)).mul(shell), under = smoothstep(-0.25, -0.55, n.y).mul(shell), seal = max(fill(q.glass.sub(classic ? 0.013 : 0.011)), under).mul(shell), plastic = max(fill(q.black), seal).mul(shell).mul(inner.oneMinus());
  const trimC = classic ? band(q.glass.sub(0.0175), 0.0042).mul(shell) : float(0), lampAny = fill(q.lamp).mul(shell);
  const painted = shell.add(is(PART.paint)).mul(plastic.oneMinus()).mul(gap.oneMinus()).mul(inner.oneMinus()).mul(lampAny.oneMinus()).mul(trimC.oneMinus());
  const coatOf: V3 = i.patrol ? livery(i.paint, p, n) : i.paint, cap: F = i.snow ? Y.snow.mul(i.snow).mul(smoothstep(0.6, 0.8, n.y.add(dustN.sub(0.5).mul(0.5)).add(i.snow.sub(1).mul(0.12)))) : float(0), facing = max(dot(normalize(normalWorld as unknown as V3), normalize(cameraPosition.sub(positionWorld))), 0),
    // Металлик: в лоб светлее, к краю темнее, вблизи видны блёстки. Белая и пастельная краска без них.
    flakes = smoothstep(0.62, 0.3, dot(i.paint, vec3(0.33))).mul(i.patrol ? 0 : classic ? 0.25 : 1), grain = texture(noise, p.zy.add(p.xx.mul(0.7)).mul(9) as unknown as V2).r.sub(0.5).mul(smoothstep(0.006, 0.0015, px)), flop = mix(float(1), pow(facing, 1.4).mul(0.75).add(0.55).add(grain.mul(0.5)), flakes),
    body: V3 = mix(mix(coatOf.mul(flop), vec3(0.27, 0.23, 0.17), dust), SNOW, cap), metal = flakes.mul(0.55).add(0.08).mul(cap.oneMinus());

  // Фонари: тёмный корпус, светящийся контур, отражатели, поворотник снаружи.
  const span = (l: readonly (readonly [number, number])[]) => { const xs = l.map((v) => v[0]), ys = l.map((v) => v[1]); return l.length ? { x0: Math.min(...xs), x1: Math.max(...xs), y: (Math.min(...ys) + Math.max(...ys)) / 2, h: Math.max(...ys) - Math.min(...ys) } : { x0: 9, x1: 9.1, y: 0, h: 0.1 }; };
  const H = span(c.head), T = span(c.tail), ax = abs(p.x), outline = band(q.lamp.add(0.017), 0.0045), headL = lampAny.mul(front), tailL = lampAny.mul(front.oneMinus());
  // Тёмный корпус, одна линза с узким ободком, рядом рифлёный отражатель, по низу светлая полоса ходовых огней.
  const ld = vec2(ax.sub(H.x0 + (H.x1 - H.x0) * 0.52), p.y.sub(H.y)).div(H.h * 0.33), lr = length(ld), rings = smoothstep(1.03, 0.99, lr).mul(smoothstep(0.92, 0.96, lr)), eyes = smoothstep(0.93, 0.89, lr), glint = smoothstep(0.34, 0.08, length(ld.sub(vec2(-0.25, 0.34)))).mul(0.8).add(smoothstep(0.12, 0.0, abs(lr.sub(0.68))).mul(smoothstep(0.15, 0.6, ld.y.negate())).mul(0.35)),
    flutes = sin(ax.mul(330)).mul(0.5).add(0.5).mul(smoothstep(0.006, 0.002, px)).mul(0.5).add(0.5), cups = smoothstep(-0.012, -0.02, q.lamp).mul(smoothstep(1.16, 1.22, lr));
  const amberT = classic ? step(0.625, ax) : step(T.x1 - 0.075, ax).mul(step(T.y - T.h * 0.05, p.y)), whiteT = classic ? step(ax, 0.455) : float(0), split = classic ? max(band(ax.sub(0.625), 0.003), band(ax.sub(0.455), 0.003)) : float(0);
  const ribs = sin(p.x.mul(520)).mul(0.5).add(0.5).mul(smoothstep(0.006, 0.002, px));
  const amberF = step(H.x1 - 0.06, ax).mul(step(p.y, H.y - H.h * 0.12)), isLeft = step(0, p.x), turn = mix(i.right, i.left, isLeft);
  const headC = mix(mix(mix(mix(vec3(0.012), vec3(0.16, 0.165, 0.175).mul(flutes).mul(smoothstep(H.y - H.h * 0.6, H.y + H.h * 0.5, p.y).mul(0.9).add(0.35)), cups), vec3(0.5), rings), mix(vec3(0.01, 0.014, 0.024), vec3(0.6, 0.68, 0.8), glint), eyes), vec3(0.62), outline.mul(step(p.y, H.y))) as unknown as V3, tailC = mix(mix(vec3(0.36, 0.008, 0.008), vec3(0.4, 0.11, 0.01), amberT), vec3(0.42), whiteT).mul(outline.mul(1.1).add(0.5)).mul(smoothstep(T.y - T.h * 0.55, T.y + T.h * 0.5, p.y).mul(0.7).add(0.65)).mul(band(p.y.sub(T.y - T.h * 0.12), 0.006).mul(0.75).oneMinus()).mul(ribs.mul(0.35).add(0.75)).mul(split.oneMinus());
  const eyeDot = max(dot(normalWorld as unknown as V3, normalize(cameraPosition.sub(positionWorld))), 0), beam = pow(eyeDot, 2);
  const emissive: V3 = WHITE.mul(headL).mul(i.head).mul(eyes.mul(9).add(rings.mul(1.6)).add(outline.mul(1.1)).add(0.22)).mul(beam.mul(0.8).add(0.3))
    .add(WHITE.mul(headL).mul(outline).mul(step(p.y, H.y)).mul(i.head.mul(0.5).add(0.05)).mul(U.night.oneMinus()))
    .add(RED.mul(tailL).mul(max(amberT, whiteT).oneMinus()).mul(ribs.mul(0.4).add(0.7)).mul(i.head.mul(outline.mul(1.3).add(0.32)).add(i.brake.mul(outline.mul(3).add(3.6)))))
    .add(AMBER.mul(max(tailL.mul(amberT), headL.mul(amberF).add(is(PART.amber).mul(step(1.5, abs(p.z))))).mul(turn).mul(6)))
    .add(WHITE.mul(tailL).mul(whiteT).mul(i.reverse ?? float(0)).mul(3.2));

  // Круглая фара старого седана: рёбра на стекле, перевёрнутая улица в чаше.
  const lens = is(PART.lens), disc = e.zw.sub(0.5).mul(2) as unknown as V2, rr = length(disc), rib = sin(disc.x.mul(46)).mul(0.5).add(0.5), bowl = mix(vec3(0.62, 0.65, 0.66), vec3(0.2, 0.22, 0.23), smoothstep(0.25, 0.95, rr.add(disc.y.mul(0.35)))).mul(rib.mul(0.22).add(0.8)).mul(smoothstep(0.1, 0.24, rr).mul(0.7).add(0.3));
  const glow = lens.mul(i.head).mul(smoothstep(1, 0, rr).mul(9).add(1.8)).mul(beam.mul(0.8).add(0.3));

  // Салон.
  const seatC: V3 = classic ? vec3(0.085, 0.038, 0.022) : mix(vec3(0.03), vec3(0.16, 0.14, 0.115), step(0.62, fract(i.seed.mul(7.7)))), lining: V3 = mix(vec3(leaf ? 0.075 : 0.025), classic ? vec3(0.3, 0.27, 0.22) : vec3(0.2), smoothstep(c.windshield[0][1] - 0.02, c.windshield[0][1] + 0.12, p.y));
  const seam = mix(float(1), smoothstep(0.0, 0.14, abs(fract(p.x.mul(9.5)).sub(0.5))).mul(0.4).add(0.6), smoothstep(0.02, 0.006, px)), coat3 = hashed(i.seed.mul(91.7)), hairC = mix(vec3(0.012, 0.009, 0.007), vec3(0.055, 0.03, 0.016), step(0.7, fract(i.seed.mul(33.1))));
  const row = floor(fract(i.seed.mul(57.3)).mul(PLATES.length)), plateC = texture(plateMap(), vec2(e.z, float(1).sub(row.add(e.w.oneMinus()).div(PLATES.length))) as unknown as V2).rgb;
  const pick = (list: readonly (readonly [F, V3])[], other: V3): V3 => list.reduce<V3>((o, [k, v]) => mix(o, v, k), other);
  // Решётка и нижний воздухозаборник: соты в глубине, по верхней решётке светлые планки и ободок.
  const g0 = c.grille.map((v) => v[1]), mesh = fill(q.black.add(0.012)).mul(q.front).mul(step(c.sill + 0.03, p.y)).mul(step(0.05, p.z)).mul(shell).mul(tipOf(c, p)), far = smoothstep(0.004, 0.0012, px), hx = p.x.mul(38), hy = p.y.mul(66), cell = sin(hx.mul(Math.PI)).mul(sin(hy.mul(Math.PI))), comb = mix(float(0.4), smoothstep(0.1, 0.32, abs(cell)).oneMinus(), far);
  const upper = step(Math.min(...g0) - 0.01, p.y).mul(step(p.y, Math.max(...g0) + 0.01)).mul(classic ? 0 : 1), slat = mesh.mul(upper).mul(smoothstep(0.2, 0.13, abs(fract(p.y.sub(Math.min(...g0)).div((Math.max(...g0) - Math.min(...g0)) / 3)).sub(0.5)))), frame = classic ? float(0) : band(q.black.add(0.004), 0.0055).mul(upper).mul(q.front).mul(shell).mul(tipOf(c, p)).mul(step(0.05, p.z)), bright = max(slat.mul(0.4), frame);
  const albedo = pick([
    [painted, body.mul(metal.mul(0.55).oneMinus())], [plastic, mix(vec3(0.016), vec3(0.1, 0.09, 0.075), dust.mul(tipOf(c, p).mul(step(c.sill + 0.03, p.y)).oneMinus()))], [mesh, mix(vec3(0.003), vec3(0.075), comb.mul(slat.oneMinus()))], [gap, vec3(0.004)], [headL, headC.mul(0.42)], [tailL, tailC], [inner, within ? mix(lining, (classic ? vec3(0.4, 0.36, 0.29) : vec3(0.33, 0.32, 0.305)).mul(smoothstep(c.windshield[0][1] - 0.16, c.windshield[0][1] - 0.1, p.y).mul(0.85).add(0.15)), within) as unknown as V3 : lining],
    [is(PART.black), vec3(0.018)], [is(PART.seat), seatC.mul(seam)], [is(PART.trim), vec3(0.022)], [is(PART.skin), vec3(0.42, 0.25, 0.17)], [is(PART.cloth), coat3], [is(PART.hair), hairC], [lens, bowl.mul(0.35)], [is(PART.plate), plateC.mul(0.85)], [is(PART.amber), vec3(0.5, 0.14, 0.012)], [is(PART.tissue), vec3(0.75)], [is(PART.well), vec3(0.02, 0.018, 0.016)], ...(cut ? [] : [[pane, vec3(0.012, 0.014, 0.016)]] as const),
  ], vec3(0.02)).mul(max(is(PART.chrome), max(trimC, is(PART.mirror))).oneMinus());
  const chrome = max(max(is(PART.chrome), trimC), is(PART.mirror)), glassy = max(max(lampAny, lens), cut ? float(0) : pane), shine = painted.mul(dust.mul(0.9).oneMinus()).mul(cap.oneMinus());
  const f0 = pick([[painted, body.mul(metal).mul(0.95).add(0.02)], [chrome, vec3(0.72, 0.73, 0.75)], [bright, vec3(0.62, 0.63, 0.65)], [glassy, vec3(0.05).add(headC.mul(headL).mul(0.35))], [lens, bowl.mul(0.55)]], vec3(0.03));
  const rough = pick1([[painted, mix(mix(float(0.5), float(0.31), flakes), float(0.95), cap)], [chrome, float(0.1)], [glassy, float(0.05)], [plastic, float(0.55)], [bright, float(0.16)], [is(PART.plate), float(0.4)]], float(0.75));
  const inside = max(inner, max(max(is(PART.seat), is(PART.trim)), max(is(PART.skin), max(is(PART.cloth), is(PART.hair))))), shade = mix(e.y, within ? mix(float(0.5), float(1.15), within) as unknown as F : float(0.5), inner).mul(mix(float(1), float(0.62), inside)).mul(gap.mul(0.85).oneMinus()).mul(smoothstep(0.02, 0.34, p.y).mul(0.45).add(0.55));
  const mat = gloss(noise, { albedo, f0, rough, coat: shine.add(glassy.mul(0.7)), shade, emissive: emissive.mul(inner.oneMinus()).add(within ? albedo.mul(vec3(1.12, 1, 0.86)).mul(U.sky.x.add(U.sky.y).add(U.sky.z).div(3)).mul(inner).mul(within).mul(0.75) as unknown as V3 : vec3(0)).add(WHITE.mul(glow)).add(plateC.mul(is(PART.plate)).mul(front.oneMinus()).mul(U.night).mul(0.16)), alpha: hole.oneMinus() }, { side: THREE.DoubleSide, alphaToCoverage: true });
  // Дверь рисует та же сетка: кузов пропускает её место, створка оставляет только его.
  const gone = door ? (leaf ? doorMask(c, door, p, shell).oneMinus() : doorMask(c, door, p, shell).mul(door.on)) : float(0);
  // Камера в салоне: простые сиденья и панель уступают место подробным.
  const [w0, w1] = c.windshield, behind = step(p.z, float(w0[0] - 0.02).add(p.y.sub(w0[1]).mul((w1[0] - w0[0]) / (w1[1] - w0[1])))), simple = max(max(is(PART.seat), is(PART.trim)), max(is(PART.black), is(PART.chrome)).mul(step(abs(p.x), wide - 0.16)).mul(step(c.sill + 0.12, p.y)).mul(step(Math.min(...SEATS[c.id]!) - 0.3, p.z))).mul(behind);
  mat.maskNode = max(max(hole, gone), within ? max(max(simple, is(PART.mirror)), inner.mul(step(w0[1] + 0.02, p.y)).mul(step(SEATS[c.id]![0]! - 0.1, p.z))).mul(within) : float(0)).lessThan(0.99) as never;
  mat.maskShadowNode = max(hole, gone).lessThan(0.5) as never;
  return mat;
}
const pick1 = (list: readonly (readonly [F, F])[], other: F): F => list.reduce<F>((o, [k, v]) => mix(o, v, k), other);
/** Цвет куртки водителя. */
const hashed = (s: F): V3 => { const a = fract(s), b = fract(s.mul(3.7)); return mix(mix(vec3(0.03, 0.035, 0.05), vec3(0.3, 0.29, 0.27), step(0.5, a)), mix(vec3(0.16, 0.03, 0.025), vec3(0.04, 0.09, 0.15), step(0.5, b)), step(0.72, a)); };

/** Дождь на стекле: капли, дуги дворников на лобовом и сами дворники. */
function rainOn(c: CarShape, q: ReturnType<typeof layout>, seed: F): { bead: F; light: F; blade: F } {
  const [w0, w1] = c.windshield, L = Math.hypot(w1[0] - w0[0], w1[1] - w0[1]), screen = q.end.mul(q.front), up = q.p.y.sub(w0[1]).mul(L / (w1[1] - w0[1])).add(0.02), x = q.p.x;
  // Поводки ходят вместе: полтора взмаха в секунду, без дождя лежат внизу.
  const swing = sin(U.time.mul(4.6).add(seed.mul(60))).mul(0.5).add(0.5).mul(smoothstep(0.12, 0.4, U.rain)), turn = swing.mul(1.72).add(0.07), s = sin(turn), k = THREE.TSL.cos(turn), half = c.plan.reduce((m, v) => Math.max(m, v[1]), 0) * 0.62;
  let blade: F = float(0) as F, swept: F = float(0) as F;
  for (const [at, len] of [[half * 0.82, half * 1.06], [-half * 0.2, half * 0.94]] as const) {
    const dx = float(at).sub(x), dy = up, along = dx.mul(k).add(dy.mul(s)), off = abs(dx.mul(s).sub(dy.mul(k))), r = length(vec2(dx, dy)), a = THREE.TSL.atan(dy, dx);
    const rubber = float(0.011).sub(max(off, max(float(len * 0.22).sub(along), along.sub(len)))), arm = float(0.006).sub(max(off.sub(0.004), max(along.negate(), along.sub(len * 0.6))));
    blade = max(blade, max(rubber, arm).div(q.px).add(0.5).clamp(0, 1)) as F;
    swept = max(swept, step(len * 0.22, r).mul(step(r, len)).mul(step(0.05, a)).mul(step(a, 1.82))) as F;
  }
  const flat = mix(vec2(x, up), vec2(q.p.z, q.p.y), q.side) as unknown as V2;
  let bead: F = float(0) as F, light: F = float(0) as F;
  for (const [size, shift] of [[0.021, 0], [0.037, 5.7]] as const) {
    const g = flat.div(size).add(shift), cell = floor(g), h = THREE.TSL.hash(cell.x.add(900).add(cell.y.add(900).mul(613)).add(floor(seed.mul(1000)))), o = fract(g).sub(vec2(h.mul(0.4).add(0.3), fract(h.mul(57)).mul(0.4).add(0.3))) as unknown as V2, r = length(o).div(fract(h.mul(191)).mul(0.17).add(0.12));
    const drop = smoothstep(1, 0.75, r).mul(step(fract(h.mul(733)), U.wet.mul(0.62)));
    // В капле улица перевёрнута: снизу небо, сверху темно.
    light = mix(light, smoothstep(0.25, -0.3, o.y).mul(0.9).add(0.06), drop) as F; bead = max(bead, drop) as F;
  }
  const show = smoothstep(0.012, 0.004, q.px).mul(max(q.end, q.side)).mul(swept.mul(screen).mul(smoothstep(0.1, 0.3, U.rain)).mul(0.88).oneMinus());
  return { bead: bead.mul(show) as F, light, blade: blade.mul(screen) as F };
}
/** Прозрачное стекло поверх салона: отражает улицу и чуть затемняет. */
export function glassMaterial(c: CarShape, noise: THREE.Texture, door?: DoorInputs, leaf = false, seed: F = float(0.37) as F): THREE.Material {
  const q = layout(c), inside = float(0.5).sub(q.glass.add(rim(c, q.end)).sub(0.003).div(q.px)).clamp(0, 1), v = normalize(cameraPosition.sub(positionWorld)), graze = pow(float(1).sub(max(dot(normalWorld as unknown as V3, v), 0)), 5);
  const tintK = c.id === 'classic' ? 0.16 : 0.42, mat = gloss(noise, { albedo: vec3(0.004, 0.006, 0.006), f0: vec3(0.05), rough: float(0.05), coat: float(0.6), shade: float(1) }, { transparent: true, depthWrite: false });
  // Отражение складывается с тем, что видно сквозь стекло, поэтому цвет заранее поделён на непрозрачность.
  const alpha = graze.mul(1 - tintK).add(tintK);
  const wet = rainOn(c, q, seed), full = max(alpha, max(wet.bead.mul(0.62), wet.blade));
  mat.colorNode = vec4(vec3(0.004, 0.006, 0.006), full.mul(inside));
  mat.emissiveNode = mix((mat.emissiveNode as unknown as V3).div(alpha), U.sky.mul(wet.light).mul(0.36), wet.bead).mul(wet.blade.oneMinus()) as never;
  const gone = door ? (leaf ? doorMask(c, door, q.p, float(1)).oneMinus() : doorMask(c, door, q.p, float(1)).mul(door.on)) : float(0);
  mat.maskNode = inside.mul(step(gone, 0.5)).greaterThan(0.01) as never;
  return mat;
}

/** Колесо: шина, диск со спицами, тормоз. Ось вдоль X, радиус 1. */
export function wheelGeometry(detail: number, steel = false): THREE.BufferGeometry {
  const w = 0.62, seg = detail > 0 ? 28 : 12;
  const parts: THREE.BufferGeometry[] = [], R = steel ? 0.66 : 0.735;
  const tire = [[R, -w / 2 + 0.02], [R + 0.05, -w / 2], [0.93, -w / 2], [0.985, -w / 2 + 0.05], [1, -w / 2 + 0.12], [1, -0.13], [0.975, -0.12], [0.975, -0.08], [1, -0.07], [1, 0.07], [0.975, 0.08], [0.975, 0.12], [1, 0.13], [1, w / 2 - 0.12], [0.985, w / 2 - 0.05], [0.93, w / 2], [R + 0.05, w / 2], [R, w / 2 - 0.02]];
  parts.push(tint(new THREE.LatheGeometry(tire.map(([r, y]) => new THREE.Vector2(r, y)), seg), 0x19191b));
  for (const s of [1, -1]) {
    const disc = [[0.0, 0.2], [0.13, 0.21], [0.17, 0.17]], rim = [[0.665, 0.02], [0.68, 0.14], [0.71, 0.25], [0.735, 0.285], [0.755, 0.285]], back = [[0, 0.0], [0.69, 0.0]], brake = [[0.2, 0.055], [0.5, 0.055], [0.51, 0.03]];
    const lathe = (pts: number[][], hex: number) => parts.push(tint(new THREE.LatheGeometry((s > 0 ? [...pts].reverse() : pts).map(([r, y]) => new THREE.Vector2(r, y! * s)), seg), hex));
    if (steel) {
      // Штампованный диск с прорезями и хромированным колпаком.
      lathe([[0.3, 0.2], [0.44, 0.13], [0.56, 0.16], [0.61, 0.24], [0.66, 0.27]], 0x8f9396); lathe([[0, 0.34], [0.1, 0.335], [0.2, 0.31], [0.29, 0.25], [0.32, 0.19]], 0xdfe2e5);
      for (let i = 0; i < 12; i++) parts.push(tint(new THREE.SphereGeometry(1, 8, 6).scale(0.026, 0.03, 0.055).translate(0.5, 0.145 * s, 0).rotateY((i / 12) * Math.PI * 2), 0x070707));
      continue;
    }
    lathe(disc, 0x8d9195); lathe(rim, 0x9ea2a6); lathe(back, 0x0b0b0c);
    if (detail === 0) { lathe([[0.17, 0.15], [0.67, 0.14]], 0x64686b); continue; }
    lathe(brake, 0x6f7072);
    for (let i = 0; i < 5; i++) for (const o of [-0.13, 0.13]) {
      // Спица сужается к середине, к ободу выгнута наружу, грани скошены.
      const g = new THREE.BoxGeometry(0.58, 0.07, 0.1, 3, 1, 2), q = g.getAttribute('position');
      for (let k = 0; k < q.count; k++) { const t = q.getX(k) / 0.58 + 0.5, mid = Math.abs(q.getZ(k)) < 0.01; q.setXYZ(k, q.getX(k), q.getY(k) + s * (0.065 * t * t + (mid && q.getY(k) * s > 0 ? 0.018 : 0)), q.getZ(k) * (0.62 + 0.5 * t)); }
      g.computeVertexNormals();
      parts.push(tint(g.translate(0.4, 0.155 * s, 0).rotateY((i / 5) * Math.PI * 2 + o * 1.25), 0x93979b));
    }
    for (let i = 0; i < 5; i++) parts.push(tint(new THREE.CylinderGeometry(0.021, 0.021, 0.03, 6).translate(0.1, 0.205 * s, 0).rotateY((i / 5) * Math.PI * 2 + 0.6), 0x3a3b3d));
    parts.push(tint(new THREE.BoxGeometry(0.16, 0.05, 0.34).translate(0.48, 0.075 * s, 0), 0x232425));
  }
  return merge(parts).rotateZ(Math.PI / 2);
}
/** Резина и диски. Металл светлый, резина тёмная: различаются по цвету вершин. */
export function wheelMaterial(noise: THREE.Texture): THREE.Material {
  const c = varying(attribute<'vec3'>('color', 'vec3')) as unknown as V3, metal = smoothstep(0.12, 0.24, c.g), bright = smoothstep(0.55, 0.7, c.g);
  return gloss(noise, { albedo: c.mul(metal.mul(0.62).oneMinus()).mul(bright.mul(0.9).oneMinus()), f0: mix(vec3(0.03), c.mul(0.9), metal), rough: mix(mix(float(0.85), float(0.36), metal), float(0.1), bright), coat: float(0), shade: mix(float(0.75), float(1), metal) }, { side: THREE.DoubleSide });
}

/** Мягкая тень под машиной: сажает её на асфальт и вдали, и в тени домов. */
export function contactMaterial(): THREE.MeshBasicNodeMaterial {
  const mat = new THREE.MeshBasicNodeMaterial({ transparent: true, depthWrite: false, color: 0x000000 });
  const q = abs(varying(positionGeometry).xz), d = vec2(smoothstep(0.5, 0.26, q.x), smoothstep(0.5, 0.36, q.y));
  mat.opacityNode = d.x.mul(d.y).mul(0.62);
  mat.polygonOffset = true; mat.polygonOffsetFactor = -3; mat.polygonOffsetUnits = -3;
  return mat;
}

/** Мягкая тень под ногами: без неё в тени домов и ночью человек висит над землёй. */
export function feetMaterial(): THREE.MeshBasicNodeMaterial {
  const mat = new THREE.MeshBasicNodeMaterial({ transparent: true, depthWrite: false, color: 0x000000 });
  const d = smoothstep(0.5, 0.05, varying(positionGeometry).xz.length());
  mat.opacityNode = d.mul(d).mul(0.62);
  mat.polygonOffset = true; mat.polygonOffsetFactor = -3; mat.polygonOffsetUnits = -3;
  return mat;
}

/** Цвета кузовов: на улицах больше всего белых, серых и чёрных. */
export const PAINTS: readonly (readonly [number, number])[] = [[0xd9dad8, 27], [0xc9ccce, 8], [0x8d9296, 15], [0x5d6266, 12], [0x15171a, 17], [0x23303f, 5], [0x1f3f66, 4], [0x6b1713, 4], [0x7a6a52, 4], [0x3c4a3c, 2], [0xa88b5a, 2]];
/** Краска машины потока. Таксистский седан (вид 5) чаще всего белый. */
export const paintOf = (seed: number, kind = 0): number => { if (kind === 5 && (seed * 0.37) % 1 < 0.6) return 0xd6d8d6; let k = (seed * 0.61803) % 1 * PAINTS.reduce((s, p) => s + p[1], 0); for (const [hex, w] of PAINTS) { if ((k -= w) <= 0) return hex; } return PAINTS[0]![0]; };
export { CAR_SHAPES };
