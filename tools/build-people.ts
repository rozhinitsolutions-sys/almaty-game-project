// Люди: тело и целевые формы MakeHuman, одежда, причёски и рисунки из набора MakeHuman (всё CC0, см. tools/raw/people/LICENSE.txt).
// Для каждого человека получаются три сетки и один рисунок 1024×1024.
import { readFileSync, writeFileSync } from 'node:fs';
import { isMainThread, parentPort, Worker, workerData } from 'node:worker_threads';
import { gunzipSync, gzipSync } from 'node:zlib';
import { MeshoptSimplifier } from 'meshoptimizer';
import sharp from 'sharp';
import { BONES, PART, PEOPLE_ATLAS as A, type PeopleMeta } from '../src/world/bones.ts';
import { packModels, type PackedMesh } from '../src/world/models.ts';

const DIR = 'tools/raw/makehuman/', RAW = 'tools/raw/people/';
const text = (f: string) => gunzipSync(readFileSync(`${DIR}${f}.gz`)).toString('utf8');

interface Look {
  id: string;
  targets: [string, number][];
  skin: string; hair: string; shoes: string; outfit: string; brow: string; hat?: string;
  /** Одежда целиком остаётся как на рисунке. */
  keep?: boolean;
  /** Треугольников вблизи: у героев больше, их видно всегда. */
  count?: number;
}
const YM: [string, number][] = [['asian-male-young', 0.65], ['caucasian-male-young', 0.35]], YF: [string, number][] = [['asian-female-young', 0.65], ['caucasian-female-young', 0.35]];
const MM: [string, number][] = [['asian-male-young', 0.35], ['asian-male-old', 0.3], ['caucasian-male-young', 0.2], ['caucasian-male-old', 0.15]], MF: [string, number][] = [['asian-female-young', 0.4], ['asian-female-old', 0.25], ['caucasian-female-young', 0.35]];
/** Спокойное лицо: без этого брови сведены и человек смотрит сердито. */
const CALM: [string, number][] = [['mouth-angles-up', 0.55], ['eyebrows-angle-up', 0.8], ['eyebrows-trans-up', 0.35], ['l-eye-height2-incr', 0.12], ['r-eye-height2-incr', 0.12]];
const FIT_M: [string, number] = ['male-young-averagemuscle-averageweight-idealproportions', 0.5], FIT_F: [string, number] = ['female-young-averagemuscle-averageweight-idealproportions', 0.6], SLIM: [string, number] = ['universal-female-young-averagemuscle-minweight', 0.3];
/** Одежда, снятая с настоящей ткани: складки остаются с рисунка. */
/** Где на рисунке футболки эмблема: середина, радиус и сдвиг к чистой ткани, доли рисунка. */
const MARK: Record<string, [number, number, number, number, number]> = { female_casualsuit01: [0.791, 0.232, 0.085, -0.172, 0], male_casualsuit04: [0.557, 0.166, 0.07, 0, 0.142] };
const PHOTO = new Set(['male_casualsuit01']);
const LOOKS: Look[] = [
  { id: 'hero', targets: [['asian-male-young', 0.5], ['caucasian-male-young', 0.5], FIT_M, ['torso-vshape-decr', 0.35]], skin: 'skin_young_asian_male', hair: 'hair_short02', shoes: 'shoes02', outfit: 'male_casualsuit01', brow: 'eyebrow008', count: 12000 },
  { id: 'tee', targets: [...YM, FIT_M], skin: 'skin_young_asian_male', hair: 'hair_short04', shoes: 'shoes02', outfit: 'male_casualsuit04', brow: 'eyebrow008' },
  { id: 'shirt', targets: [...MM, FIT_M], skin: 'skin_middleage_asian_male', hair: 'hair_short02', shoes: 'shoes04', outfit: 'male_casualsuit03', brow: 'eyebrow008' },
  { id: 'suit', targets: [...MM, ['universal-male-old-averagemuscle-maxweight', 0.12]], skin: 'skin_middleage_caucasian_male', hair: 'hair_short02', shoes: 'shoes03', outfit: 'toigo_male_double-breasted_suit', brow: 'eyebrow008' },
  { id: 'elder', targets: [['asian-male-old', 0.75], ['caucasian-male-old', 0.25], ['universal-male-old-averagemuscle-maxweight', 0.3]], skin: 'skin_old_asian_male', hair: 'hair_short04', shoes: 'shoes01', outfit: 'male_casualsuit03', brow: 'eyebrow008', hat: 'hat_fedora01' },
  { id: 'girl', targets: [...YF, FIT_F, SLIM], skin: 'skin_young_asian_female', hair: 'hair_ponytail01', shoes: 'shoes02', outfit: 'female_casualsuit01', brow: 'eyebrow001' },
  { id: 'blouse', targets: [...MF, FIT_F], skin: 'skin_middleage_asian_female', hair: 'hair_bob02', shoes: 'shoes04', outfit: 'female_elegantsuit01', brow: 'eyebrow001' },
  { id: 'dress', targets: [['asian-female-young', 0.4], ['caucasian-female-young', 0.6], FIT_F, SLIM], skin: 'skin_young_caucasian_female', hair: 'hair_long01', shoes: 'shoes04', outfit: 'toigo_halter_dress_midi', brow: 'eyebrow001' },
  { id: 'office', targets: [...YF, FIT_F], skin: 'skin_young_asian_female', hair: 'hair_toigo_inverted_bob', shoes: 'shoes03', outfit: 'toigo_female_double-breasted_suit', brow: 'eyebrow001' },
  { id: 'granny', targets: [['asian-female-old', 0.75], ['caucasian-female-old', 0.25], ['universal-female-old-averagemuscle-maxweight', 0.3]], skin: 'skin_old_asian_female', hair: 'hair_bob02', shoes: 'shoes04', outfit: 'female_elegantsuit01', brow: 'eyebrow001' },
  { id: 'heroine', targets: [['asian-female-young', 0.55], ['caucasian-female-young', 0.45], FIT_F, SLIM], skin: 'skin_young_asian_female', hair: 'hair_long01', shoes: 'shoes02', outfit: 'female_casualsuit01', brow: 'eyebrow001', count: 12000 },
  { id: 'heroTee', targets: [['asian-male-young', 0.5], ['caucasian-male-young', 0.5], FIT_M, ['torso-vshape-decr', 0.35]], skin: 'skin_young_asian_male', hair: 'hair_short02', shoes: 'shoes02', outfit: 'male_casualsuit04', brow: 'eyebrow008', count: 8000 },
  { id: 'heroSuit', targets: [['asian-male-young', 0.5], ['caucasian-male-young', 0.5], FIT_M, ['torso-vshape-decr', 0.35]], skin: 'skin_young_asian_male', hair: 'hair_short02', shoes: 'shoes03', outfit: 'toigo_male_double-breasted_suit', brow: 'eyebrow008', count: 8000 },
  { id: 'heroineDress', targets: [['asian-female-young', 0.55], ['caucasian-female-young', 0.45], FIT_F, SLIM], skin: 'skin_young_asian_female', hair: 'hair_long01', shoes: 'shoes04', outfit: 'toigo_halter_dress_midi', brow: 'eyebrow001', count: 8000 },
  { id: 'heroineSuit', targets: [['asian-female-young', 0.55], ['caucasian-female-young', 0.45], FIT_F, SLIM], skin: 'skin_young_asian_female', hair: 'hair_long01', shoes: 'shoes03', outfit: 'toigo_female_double-breasted_suit', brow: 'eyebrow001', count: 8000 },
];

type V3 = [number, number, number];
/** Поза покоя, рад: насколько опущена ключица, рука отведена от отвеса и ладонь повёрнута назад. */
const DROP = 0.22, OPEN = 0.13, PALM = 0.35;
const NB = BONES.length, at = (k: string) => BONES.indexOf(k as (typeof BONES)[number]);
/** Кости лица двигают голову вместе с ней. */
const FACE = ['lids', 'eyeL', 'eyeR', 'jaw'].map(at), HEAD = [at('head'), ...FACE];
/** Подробная кость MakeHuman → одна из наших. */
function boneOf(n: string, parent: (n: string) => string | null): number {
  const side = n.endsWith('.L') ? 'L' : 'R';
  if (/^(root|pelvis|spine05)/.test(n)) return at('hips');
  if (/^spine0[34]/.test(n)) return at('spine');
  if (/^(spine0[12]|breast|clavicle|shoulder01)/.test(n)) return at('chest');
  if (/^neck/.test(n)) return at('neck');
  if (/^upperarm/.test(n)) return at(`arm${side}`);
  if (/^lowerarm/.test(n)) return at(`elbow${side}`);
  if (/^(wrist|metacarpal|finger)/.test(n)) return at(`hand${side}`);
  if (/^upperleg/.test(n)) return at(`leg${side}`);
  if (/^lowerleg/.test(n)) return at(`knee${side}`);
  if (/^(foot|toe)/.test(n)) return at(`foot${side}`);
  if (/^orbicularis03/.test(n)) return at('lids');
  for (let b: string | null = n; b; b = parent(b)) if (b === 'jaw') return at('jaw');
  return at('head');
}
const JOINT: Record<string, string> = { hips: 'spine05', spine: 'spine04', chest: 'spine02', neck: 'neck01', head: 'head', armL: 'upperarm01.L', armR: 'upperarm01.R', elbowL: 'lowerarm01.L', elbowR: 'lowerarm01.R', handL: 'wrist.L', handR: 'wrist.R', legL: 'upperleg01.L', legR: 'upperleg01.R', kneeL: 'lowerleg01.L', kneeR: 'lowerleg01.R', footL: 'foot.L', footR: 'foot.R', lids: 'eye.L', eyeL: 'eye.L', eyeR: 'eye.R', jaw: 'jaw' };

/** Кусок сетки со своим рисунком: точки, места на рисунке, грани (пары «точка, место»). */
interface Piece {
  kind: 'skin' | 'outfit' | 'shoes' | 'hair' | 'eye' | 'brow' | 'hat';
  P: V3[]; uv: [number, number][]; faces: [number, number][][];
  /** Доли семнадцати костей и доли суставов пальцев. */
  W: Float32Array; F: Float32Array;
  /** Доли ключиц, левой и правой: в игре их нет, нужны, чтобы опустить плечи. */
  C: Float32Array;
  tex: string; tint?: string; bumps?: string;
  /** Подробность рисунка относительно площади и доля треугольников. */
  fine: number; share: number;
}

const load = (name: string) => {
  const b = gunzipSync(readFileSync(`${RAW}${name}.pack`)), n = b.readUInt32LE(4), h = JSON.parse(b.subarray(8, 8 + n).toString()) as { meta: { scale: [number, number, number][]; vertexCount: number; material?: { diffuse: string; normal?: string } }; arrays: { name: string; type: string; offset: number; length: number }[] };
  const arr = (k: string): number[] => {
    const a = h.arrays.find((x) => x.name === k)!, o = b.byteOffset + 8 + n + a.offset, T = a.type === 'Uint8Array' ? Uint8Array : a.type === 'Float32Array' ? Float32Array : Uint32Array;
    return [...new T(b.buffer.slice(o, o + a.length * T.BYTES_PER_ELEMENT) as ArrayBuffer)];
  };
  return { meta: h.meta, arr };
};
const strip = (f: string) => f.replace(/\.\w+$/, '');

async function buildLook(look: Look): Promise<{ meshes: PackedMesh[]; meta: PeopleMeta['bodies'][number]; rgb: Uint8Array; alpha: Uint8Array }> {
  await MeshoptSimplifier.ready;
  // Тело: базовая сетка и её места на рисунке кожи.
  const base: number[] = [], vt: [number, number][] = [], bodyFaces: [number, number][][] = [];
  let g = '';
  for (const l of text('base.obj').split('\n')) {
    const p = l.trim().split(/\s+/);
    if (p[0] === 'v') base.push(+p[1]!, +p[2]!, +p[3]!);
    else if (p[0] === 'vt') vt.push([+p[1]!, 1 - +p[2]!]);
    else if (p[0] === 'g') g = p[1]!;
    else if (p[0] === 'f' && g === 'body') bodyFaces.push(p.slice(1).map((q) => q.split('/').map((x) => +x - 1) as [number, number]));
  }
  const nv = base.length / 3, FN = 30;
  const skeleton = JSON.parse(text('default.mhskel')) as { bones: Record<string, { head: string; tail: string; parent: string | null }>; joints: Record<string, number[]> };
  const weights = new Float32Array(nv * NB), fingers = new Float32Array(nv * FN), collar = new Float32Array(nv * 2);
  for (const [n, list] of Object.entries((JSON.parse(text('default_weights.mhw')) as { weights: Record<string, [number, number][]> }).weights)) {
    const b = boneOf(n, (q) => skeleton.bones[q]?.parent ?? null), f = /^finger(\d)-(\d)\.(L|R)/.exec(n), k = f ? (f[3] === 'L' ? 0 : 15) + (+f[1]! - 1) * 3 + +f[2]! - 1 : -1;
    for (const [i, w] of list) { weights[i * NB + b]! += w; if (k >= 0) fingers[i * FN + k]! += w; if (/^(clavicle|shoulder01)/.test(n)) collar[i * 2 + (n.endsWith('.L') ? 0 : 1)]! += w; }
  }
  const v = Float64Array.from(base);
  for (const [name, w] of [...look.targets, ...CALM]) for (const l of text(`${name}.target`).split('\n')) {
    if (!l || l[0] === '#') continue;
    const [i, x, y, z] = l.trim().split(/\s+/).map(Number) as [number, number, number, number];
    v[i * 3]! += x * w; v[i * 3 + 1]! += y * w; v[i * 3 + 2]! += z * w;
  }
  const P: V3[] = Array.from({ length: nv }, (_, i) => [v[i * 3]!, v[i * 3 + 1]!, v[i * 3 + 2]!]);
  const joint = (n: string): V3 => { const l = skeleton.joints[n]!, o: V3 = [0, 0, 0]; for (const i of l) for (let k = 0; k < 3; k++) o[k]! += P[i]![k]! / l.length; return o; };
  const J = BONES.map((b) => joint(skeleton.bones[JOINT[b]!]!.head));
  J[at('lids')]![0] = 0;
  const K = Array.from({ length: FN }, (_, k) => joint(skeleton.bones[`finger${(Math.floor((k % 15) / 3)) + 1}-${(k % 3) + 1}.${k < 15 ? 'L' : 'R'}`]!.head));
  const Cl = ['L', 'R'].map((q) => joint(skeleton.bones[`clavicle.${q}`]!.head));
  const tips = Array.from({ length: 10 }, (_, k) => joint(skeleton.bones[`finger${(k % 5) + 1}-3.${k < 5 ? 'L' : 'R'}`]!.tail));

  // Доли костей в исходнике в сумме не дают единицу: без этого рука или нога поворачивалась лишь отчасти и выходила кривой.
  const bare: number[] = [], full: number[] = [];
  for (let i = 0; i < nv; i++) {
    let t = 0; for (let b = 0; b < NB; b++) t += weights[i * NB + b]!;
    if (t < 0.05) { bare.push(i); continue; }
    full.push(i);
    for (let b = 0; b < NB; b++) weights[i * NB + b]! /= t;
    for (let b = 0; b < FN; b++) fingers[i * FN + b]! /= t;
    collar[i * 2]! /= t; collar[i * 2 + 1]! /= t;
  }
  for (const i of bare) {
    let best = Infinity, to = full[0]!; const p = P[i]!;
    for (const j of full) { const q = P[j]!, d = (p[0] - q[0]) ** 2 + (p[1] - q[1]) ** 2 + (p[2] - q[2]) ** 2; if (d < best) { best = d; to = j; } }
    weights.copyWithin(i * NB, to * NB, to * NB + NB); fingers.copyWithin(i * FN, to * FN, to * FN + FN); collar.copyWithin(i * 2, to * 2, to * 2 + 2);
  }

  // Одежда привязана к точкам тела: каждая её точка лежит между тремя точками тела.
  const gone = new Set<number>();
  const wear = (name: string, kind: Piece['kind'], fine: number, share: number, over: Partial<Piece> = {}): Piece => {
    const { meta, arr } = load(name), refs = arr('refs'), w = arr('weights'), off = arr('offsets'), size = arr('faceSizes'), fv = arr('faceVerts'), fu = arr('faceUVs'), uvs = arr('uvs');
    const s = meta.scale.map(([a, b, d], k) => Math.abs(P[a]![k]! - P[b]![k]!) / d);
    for (const i of kind === 'outfit' || kind === 'shoes' ? arr('deleteVerts') : []) gone.add(i);
    const n = meta.vertexCount, out: V3[] = [], W = new Float32Array(n * NB), F = new Float32Array(n * FN), C = new Float32Array(n * 2);
    for (let i = 0; i < n; i++) {
      const p: V3 = [0, 1, 2].map((k) => off[i * 3 + k]! * s[k]!) as V3;
      for (let q = 0; q < 3; q++) {
        const r = refs[i * 3 + q]!, t = w[i * 3 + q]!;
        for (let k = 0; k < 3; k++) p[k]! += P[r]![k]! * t;
        for (let b = 0; b < NB; b++) W[i * NB + b]! += Math.max(0, t) * weights[r * NB + b]!;
        for (let b = 0; b < FN; b++) F[i * FN + b]! += t * fingers[r * FN + b]!;
        for (let b = 0; b < 2; b++) C[i * 2 + b]! += Math.max(0, t) * collar[r * 2 + b]!;
      }
      { let t = 0; for (let b = 0; b < NB; b++) t += W[i * NB + b]!; if (t > 0) { for (let b = 0; b < NB; b++) W[i * NB + b]! /= t; C[i * 2]! /= t; C[i * 2 + 1]! /= t; } }
      out.push(p);
      // Манжеты держатся предплечья, а не кисти.
      if (kind === 'outfit') for (const q of ['L', 'R']) { W[i * NB + at(`elbow${q}`)]! += W[i * NB + at(`hand${q}`)]!; W[i * NB + at(`hand${q}`)] = 0; F.fill(0, i * FN, i * FN + FN); }
      if (kind === 'hair' || kind === 'hat' || kind === 'eye' || kind === 'brow') {
        const lash = /lashes/.test(name) ? W[i * NB + at('lids')]! : 0;
        W.fill(0, i * NB, i * NB + NB); W[i * NB + (kind === 'eye' ? at(p[0]! > 0 ? 'eyeL' : 'eyeR') : at('head'))] = 1 - lash; W[i * NB + at('lids')]! += lash; C.fill(0, i * 2, i * 2 + 2);
      }
    }
    const faces: Piece['faces'] = [], uv: Piece['uv'] = [];
    for (let i = 0; i < uvs.length; i += 2) uv.push([uvs[i]!, 1 - uvs[i + 1]!]);
    let o = 0; const quad = fv.length === size.length * 4;
    for (const c of size) { faces.push(Array.from({ length: c }, (_, k) => [fv[o + k]!, fu[o + k]!])); o += quad ? 4 : c; }
    // В этом наборе ботинки нарисованы вместе с одеждой: свои надеваются отдельно.
    if (name === 'outfit_male_casualsuit01') { const own = (f: [number, number][]) => f.every(([, u]) => { const [x, y] = uv[u]!; return (x < 0.31 && y < 0.285) || (x > 0.71 && y < 0.2); }); const left = faces.filter((f) => !own(f)); faces.length = 0; faces.push(...left); }
    const m = meta.material;
    return { kind, P: out, uv, faces, W, F, C, tex: m ? strip(m.diffuse) : 'eyes_brown', ...(m?.normal ? { bumps: strip(m.normal) } : {}), fine, share, ...over };
  };
  const pieces: Piece[] = [
    wear(`outfit_${look.outfit}`, 'outfit', 1, 0.36),
    wear(`shoes_${look.shoes}`, 'shoes', 0.9, 0.09),
    wear(look.hair, 'hair', look.count ? 1.7 : 1.4, 0.17),
    wear('eyes_low-poly', 'eye', 3.4, 0.025, { tex: 'eyes_darkbrown' }),
    wear('eyelashes_eyelashes01', 'brow', 3, 0.02),
    ...(look.hat ? [wear(look.hat, 'hat', 0.9, 0.05)] : []),
  ];
  // Брови ложатся прямо на рисунок кожи: отдельной полоской они рассыпались в точки.
  const brow = wear(`eyebrows_${look.brow}`, 'brow', 1, 0);
  pieces.unshift({ kind: 'skin', P, uv: vt, W: weights, F: fingers, C: collar, tex: look.skin, fine: 1.9, share: 0.36, faces: bodyFaces.filter((f) => f.filter(([i]) => gone.has(i)).length < 2) });

  // Рукав и полочка сшиты встык из отдельных кусков: края держатся вместе, иначе при движении шов расходится.
  for (const pc of pieces) if (pc.kind === 'outfit') {
    const edges = new Map<string, number>(), rim = new Set<number>(), key = (a: number, b: number) => a < b ? `${a},${b}` : `${b},${a}`;
    for (const f of pc.faces) f.forEach(([a], k) => { const e = key(a, f[(k + 1) % f.length]![0]); edges.set(e, (edges.get(e) ?? 0) + 1); });
    for (const [e, n] of edges) if (n === 1) for (const v of e.split(',')) rim.add(+v);
    const list = [...rim], done = new Set<number>();
    for (const i of list) {
      if (done.has(i)) continue;
      const same = list.filter((j) => !done.has(j) && Math.hypot(pc.P[i]![0] - pc.P[j]![0], pc.P[i]![1] - pc.P[j]![1], pc.P[i]![2] - pc.P[j]![2]) < 0.03);
      same.forEach((j) => done.add(j));
      if (same.length < 2) continue;
      const mean = Array.from({ length: NB }, (_, b) => same.reduce((t, j) => t + pc.W[j * NB + b]!, 0) / same.length), at0 = [0, 1, 2].map((k) => same.reduce((t, j) => t + pc.P[j]![k]!, 0) / same.length);
      const meanC = [0, 1].map((b) => same.reduce((t, j) => t + pc.C[j * 2 + b]!, 0) / same.length);
      for (const j of same) { pc.W.set(mean, j * NB); pc.C.set(meanC, j * 2); at0.forEach((q, k) => { pc.P[j]![k] = q; }); }
    }
  }

  // Сантиметры и земля под подошвой.
  let low = Infinity, high = -Infinity;
  for (const pc of pieces) if (pc.kind === 'shoes') for (const p of pc.P) low = Math.min(low, p[1]);
  for (const f of bodyFaces) for (const [i] of f) high = Math.max(high, P[i]![1]);
  const zc = (J[at('footL')]![2] + J[at('hips')]![2]) / 2;
  const points = new Set<V3>([...J, ...K, ...tips, ...Cl]);
  for (const pc of [...pieces, brow]) for (const p of pc.P) points.add(p);
  for (const p of points) { p[0] *= 0.1; p[1] = (p[1] - low) * 0.1; p[2] = (p[2] - zc) * 0.1; }
  const H = (high - low) * 0.1;

  /** Поворот вокруг оси через точку на долю угла: точка идёт по дуге, поэтому сустав не раздувается и не сплющивается. Суставы целиком. */
  const turn = (o: V3, ax: V3, a: number, share: (pc: Piece, i: number) => number, rigid: V3[]) => {
    const l = Math.hypot(...ax), [ux, uy, uz] = ax.map((q) => q / l) as V3, [ox, oy, oz] = o;
    const go = (p: V3, w: number) => {
      const c = Math.cos(a * w), s = Math.sin(a * w);
      const x = p[0] - ox, y = p[1] - oy, z = p[2] - oz, d = (ux * x + uy * y + uz * z) * (1 - c);
      const nx = x * c + (uy * z - uz * y) * s + ux * d, ny = y * c + (uz * x - ux * z) * s + uy * d, nz = z * c + (ux * y - uy * x) * s + uz * d;
      p[0] = ox + nx; p[1] = oy + ny; p[2] = oz + nz;
    };
    for (const pc of pieces) pc.P.forEach((p, i) => { const w = share(pc, i); if (w > 1e-4) go(p, Math.min(1, w)); });
    for (const p of rigid) go(p, 1);
  };
  const cross = (a: V3, b: V3): V3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]], sub = (a: V3, b: V3): V3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
  // В исходной позе ноги расставлены, пальцы растопырены: ставим спокойно.
  for (const s of ['L', 'R']) {
    const hip = J[at(`leg${s}`)]!, foot = J[at(`foot${s}`)]!, chain = ['leg', 'knee', 'foot'].map((n) => at(n + s)), sg = s === 'L' ? 1 : -1;
    const a = -sg * (Math.atan2(Math.abs(foot[0] - hip[0]), hip[1] - foot[1]) + 0.035);
    turn([...hip], [0, 0, 1], a, (pc, i) => chain.reduce((t, b) => t + pc.W[i * NB + b]!, 0), chain.map((b) => J[b]!));
    // Локоть и запястье выпрямляются: сгибает их уже игра.
    const arm = J[at(`arm${s}`)]!, elbow = J[at(`elbow${s}`)]!, hand = J[at(`hand${s}`)]!, first = s === 'L' ? 0 : 15;
    const align = (pivot: V3, from: V3, to: V3, part: number, bones: string[], rigid: V3[]) => {
      const c = cross(from, to), ang = Math.atan2(Math.hypot(...c), from[0] * to[0] + from[1] * to[1] + from[2] * to[2]) * part;
      if (Math.hypot(...c) > 1e-6) turn([...pivot], c, ang, (pc, i) => bones.reduce((t, b) => t + pc.W[i * NB + at(b + s)]!, 0), rigid);
    };
    const ks = [...K.slice(first, first + 15), ...tips.slice(first / 3, first / 3 + 5)];
    align(elbow, sub(hand, elbow), sub(elbow, arm), 0.95, ['elbow', 'hand'], [hand, ...ks]);
    align(hand, sub(K[first + 6]!, hand), sub(hand, elbow), 0.8, ['hand'], ks);
    const o = first, wrist = J[at(`hand${s}`)]!;
    let palm = cross(sub(K[o + 3]!, wrist), sub(K[o + 12]!, wrist));
    if (palm[1] > 0) palm = palm.map((q) => -q) as V3;
    // Растопыренные пальцы сводятся к среднему, большой прижимается к ладони.
    const pn = Math.hypot(...palm), un = palm.map((q) => q / pn) as V3, flat = (d: V3): V3 => { const t = d[0] * un[0] + d[1] * un[1] + d[2] * un[2]; return [d[0] - un[0] * t, d[1] - un[1] * t, d[2] - un[2] * t]; };
    const mid = flat(sub(tips[o / 3 + 2]!, K[o + 6]!));
    for (const [f, part] of [[1, 0.92], [3, 0.92], [4, 0.92], [0, 0.85]] as const) {
      const j = o + f * 3, d = flat(sub(tips[o / 3 + f]!, K[j]!)), c = cross(d, mid), ang = Math.atan2(c[0] * un[0] + c[1] * un[1] + c[2] * un[2], d[0] * mid[0] + d[1] * mid[1] + d[2] * mid[2]) * part;
      turn([...K[j]!], un, ang, (pc, i) => pc.F[i * FN + j]! + pc.F[i * FN + j + 1]! + pc.F[i * FN + j + 2]!, [K[j + 1]!, K[j + 2]!, tips[o / 3 + f]!]);
    }
    for (let f = 0; f < 5; f++) for (let k = 0; k < 3; k++) {
      const j = o + f * 3 + k, next = k < 2 ? K[j + 1]! : tips[o / 3 + f]!, dir = sub(next, K[j]!);
// Спокойная кисть: мизинец согнут сильнее указательного, кончик пальца идёт за средним суставом.
      const bend = f === 0 ? [0.16, 0.24, 0.3][k]! : [0.26, 0.42, 0.28][k]! * (0.72 + f * 0.15);
      turn([...K[j]!], cross(dir, palm), bend, (pc, i) => { let w = 0; for (let q = k; q < 3; q++) w += pc.F[i * FN + o + f * 3 + q]!; return w; }, [...K.slice(j + 1, o + f * 3 + 3), tips[o / 3 + f]!]);
    }
    // Руки опускаются: сначала ключица, потом плечо. Поза покоя такая же, как у стоящего человека, и ткань на плечах не дыбится.
    const q = s === 'L' ? 0 : 1, limb = ['arm', 'elbow', 'hand'].map((n) => at(n + s)), out = s === 'L' ? 1 : -1;
    const held = (pc: Piece, i: number) => limb.reduce((t, b) => t + pc.W[i * NB + b]!, 0), all = [arm, elbow, hand, ...ks];
    const spin = (d: V3, a: number): V3 => [d[0] * Math.cos(a) - d[1] * Math.sin(a), d[0] * Math.sin(a) + d[1] * Math.cos(a), d[2]];
    turn(Cl[q]!, [0, 0, 1], -out * DROP, (pc, i) => held(pc, i) + pc.C[i * 2 + q]!, all);
    const hang = Math.atan2(Math.abs(elbow[0] - arm[0]), arm[1] - elbow[1]) - OPEN;
    turn([...arm], [0, 0, 1], -out * hang, held, all.slice(1));
    // У опущенной руки дельтовидная мышца расслаблена: плечо уже, чем в расставленной позе.
    for (const pc of pieces) if (pc.kind === 'skin' || pc.kind === 'outfit') for (const p of pc.P) {
      const dx = p[0] - arm[0], dy = p[1] - arm[1], dz = p[2] - arm[2], k = Math.exp(-(dx * dx + dy * dy + dz * dz) / 0.0095);
      if (dx * out > 0) p[0] -= dx * 0.24 * k;
      if (dy > 0) p[1] -= dy * 0.16 * k;
      p[2] -= dz * 0.1 * k;
    }
    // Ладонь смотрит на бедро и чуть назад. Предплечье скручивается постепенно, как у человека.
    palm = spin(palm, -out * (DROP + hang));
    const along = sub(hand, elbow), long = Math.hypot(...along), ax = along.map((t) => t / long) as V3, side = (d: V3): V3 => { const t = d[0] * ax[0] + d[1] * ax[1] + d[2] * ax[2]; return [d[0] - ax[0] * t, d[1] - ax[1] * t, d[2] - ax[2] * t]; };
    const from = side(palm), to = side([-out * Math.cos(PALM), 0, -Math.sin(PALM)]), cr = cross(from, to), twist = Math.atan2(cr[0] * ax[0] + cr[1] * ax[1] + cr[2] * ax[2], from[0] * to[0] + from[1] * to[1] + from[2] * to[2]), root = [...elbow] as V3;
    turn(root, along, twist, (pc, i) => {
      const p = pc.P[i]!, t = Math.min(1, Math.max(0, ((p[0] - root[0]) * ax[0] + (p[1] - root[1]) * ax[1] + (p[2] - root[2]) * ax[2]) / long));
      return pc.W[i * NB + at(`hand${s}`)]! + pc.W[i * NB + at(`elbow${s}`)]! * t * 0.85;
    }, ks);
    console.log(look.id, s, 'рука опущена на', (hang * 57.3).toFixed(0), 'скрут', (twist * 57.3).toFixed(0), 'плечи', (arm[0] * 200).toFixed(0), 'см');
  }

  // Кожа под тканью уходит вглубь: на сгибах она не проступает наружу.
  {
    const skin = pieces[0]!, S = 0.03, cell = new Map<string, V3[]>(), key = (p: V3) => p.map((q) => Math.floor(q / S)).join();
    for (const pc of pieces) if (pc.kind === 'outfit' || pc.kind === 'shoes') for (const p of pc.P) (cell.get(key(p)) ?? cell.set(key(p), []).get(key(p))!).push(p);
    const N = new Float32Array(nv * 3), used = new Set<number>();
    for (const f of bodyFaces) { const n = cross(sub(P[f[1]![0]]!, P[f[0]![0]]!), sub(P[f[2]![0]]!, P[f[0]![0]]!)); for (const [i] of f) { used.add(i); for (let k = 0; k < 3; k++) N[i * 3 + k]! += n[k]!; } }
    for (const i of used) {
      if (HEAD.reduce((t, b) => t + skin.W[i * NB + b]!, 0) > 0.3 || skin.W[i * NB + at('handL')]! + skin.W[i * NB + at('handR')]! > 0.4) continue;
      const p = P[i]!, l = Math.hypot(N[i * 3]!, N[i * 3 + 1]!, N[i * 3 + 2]!) || 1; let near = 9;
      for (let a = -1; a <= 1; a++) for (let b = -1; b <= 1; b++) for (let c = -1; c <= 1; c++) for (const q of cell.get(key([p[0] + a * S, p[1] + b * S, p[2] + c * S])) ?? []) near = Math.min(near, Math.hypot(q[0] - p[0], q[1] - p[1], q[2] - p[2]));
      if (near < 0.022) for (let k = 0; k < 3; k++) p[k]! -= (N[i * 3 + k]! / l) * 0.011;
    }
    // Темя под причёской чуть глубже: иначе на макушке сквозь волосы светится кожа.
    const wig = new Map<string, V3[]>();
    for (const pc of pieces) if (pc.kind === 'hair') for (const f of pc.faces) { const c = [0, 1, 2].map((k) => f.reduce((t, [i]) => t + pc.P[i]![k]!, 0) / f.length) as V3; (wig.get(key(c)) ?? wig.set(key(c), []).get(key(c))!).push(c); }
    const crown = J[at('lids')]![1] + 0.065;
    for (const i of used) {
      const p = P[i]!, l = Math.hypot(N[i * 3]!, N[i * 3 + 1]!, N[i * 3 + 2]!) || 1; if (p[1] < crown) continue;
      let near = 9; for (let a = -1; a <= 1; a++) for (let b = -1; b <= 1; b++) for (let c = -1; c <= 1; c++) for (const q of wig.get(key([p[0] + a * S, p[1] + b * S, p[2] + c * S])) ?? []) near = Math.min(near, Math.hypot(q[0] - p[0], q[1] - p[1], q[2] - p[2]));
      if (near < 0.02) for (let k = 0; k < 3; k++) p[k]! -= (N[i * 3 + k]! / l) * 0.007 * Math.min(1, (p[1] - crown) / 0.02);
    }
    // Верх ботинка прячется под штаниной: сжимаем его к середине лодыжки.
    const hem = Math.min(...pieces.filter((pc) => pc.kind === 'outfit').flatMap((pc) => pc.P.map((p) => p[1])));
    if (hem < 0.3) for (const pc of pieces) if (pc.kind === 'shoes') for (const p of pc.P) {
      const c = J[at(p[0] > 0 ? 'footL' : 'footR')]!, k = Math.min(1, Math.max(0, (p[1] - hem + 0.004) / 0.02));
      p[0] += (c[0] - p[0]) * 0.45 * k; p[2] += (c[2] - 0.012 - p[2]) * 0.4 * k;
    }
    console.log(look.id, 'стопы', J[at('footL')]![0].toFixed(3), 'бёдра', J[at('legL')]![0].toFixed(3));
  }

  // Острова рисунков: связные куски граней. Каждый получает своё место на общем рисунке.
  interface Island { pc: Piece; faces: [number, number][][]; box: number[]; dens: number; y: number; w: number; h: number; x: number; ty: number; part: number; s: number }
  const islands: Island[] = [], size = new Map<string, { w: number; h: number; data: Buffer; ch: number }>();
  const image = async (n: string) => { let r = size.get(n); if (!r) { const q = await sharp(`${RAW}${n}.webp`).ensureAlpha().raw().toBuffer({ resolveWithObject: true }); size.set(n, (r = { w: q.info.width, h: q.info.height, data: q.data, ch: 4 })); } return r; };
  for (const pc of pieces) {
    const img = await image(pc.tex), up = pc.uv.map((_, i) => i), find = (i: number): number => { while (up[i] !== i) i = up[i] = up[up[i]!]!; return i; };
    for (const f of pc.faces) for (const [, u] of f) up[find(u)] = find(f[0]![1]);
    const by = new Map<number, [number, number][][]>();
    for (const f of pc.faces) { const k = find(f[0]![1]); (by.get(k) ?? by.set(k, []).get(k)!).push(f); }
    // Мелкие лоскуты с перекрывающимися местами объединяются.
    let list = [...by.values()].map((faces) => { const b = [9, 9, -9, -9]; for (const f of faces) for (const [, u] of f) { const [x, y] = pc.uv[u]!; b[0] = Math.min(b[0]!, x); b[1] = Math.min(b[1]!, y); b[2] = Math.max(b[2]!, x); b[3] = Math.max(b[3]!, y); } return { faces, b }; });
    for (let again = true; again;) {
      again = false;
      const next: typeof list = [];
      for (const i of list.sort((p, q) => (q.b[2]! - q.b[0]!) * (q.b[3]! - q.b[1]!) - (p.b[2]! - p.b[0]!) * (p.b[3]! - p.b[1]!))) {
        const a = (b: number[]) => (b[2]! - b[0]!) * (b[3]! - b[1]!);
        const host = next.find(({ b }) => { const w = Math.min(b[2]!, i.b[2]!) - Math.max(b[0]!, i.b[0]!), h = Math.min(b[3]!, i.b[3]!) - Math.max(b[1]!, i.b[1]!); return w > 0 && h > 0 && w * h > a(i.b) * 0.6; });
        if (host) { host.faces.push(...i.faces); host.b = [Math.min(host.b[0]!, i.b[0]!), Math.min(host.b[1]!, i.b[1]!), Math.max(host.b[2]!, i.b[2]!), Math.max(host.b[3]!, i.b[3]!)]; again = true; } else next.push(i);
      }
      list = next;
    }
    for (const { faces, b } of list) {
      let area = 0, flat = 0, y = 0;
      for (const f of faces) for (let k = 2; k < f.length; k++) {
        const [a, c, d] = [f[0]!, f[k - 1]!, f[k]!], t = Math.hypot(...cross(sub(pc.P[c[0]]!, pc.P[a[0]]!), sub(pc.P[d[0]]!, pc.P[a[0]]!))) / 2;
        const [ua, uc, ud] = [pc.uv[a[1]]!, pc.uv[c[1]]!, pc.uv[d[1]]!];
        flat += Math.abs((uc[0] - ua[0]) * (ud[1] - ua[1]) - (uc[1] - ua[1]) * (ud[0] - ua[0])) / 2 * img.w * img.h; area += t; y += t * (pc.P[a[0]]![1] + pc.P[c[0]]![1] + pc.P[d[0]]![1]) / 3;
      }
      islands.push({ pc, faces, box: [b[0]! * img.w, b[1]! * img.h, b[2]! * img.w, b[3]! * img.h], dens: Math.sqrt(area / Math.max(flat, 1e-6)) * pc.fine * (pc.kind === 'skin' && y / area < 0.62 * H ? 0.55 : pc.kind === 'skin' && y / area > 0.85 * H ? 1.35 : 1), y: y / Math.max(area, 1e-9), w: 0, h: 0, x: 0, ty: 0, part: 0, s: 1 });
    }
  }
  // Плотность подбирается: самая большая, при которой всё помещается полками.
  const mean = async (i: Island): Promise<V3> => { const im = await image(i.pc.tex), m: V3 = [0, 0, 0]; let n = 0; for (const f of i.faces) for (const [, u] of f) { const o = (Math.min(im.h - 1, Math.max(0, Math.floor(i.pc.uv[u]![1] * im.h))) * im.w + Math.min(im.w - 1, Math.max(0, Math.floor(i.pc.uv[u]![0] * im.w)))) * 4; for (let k = 0; k < 3; k++) m[k]! += im.data[o + k]!; n++; } return m.map((q) => q / n) as V3; };
  // Изнанка рта видна только щелью: место на рисунке нужнее лицу и волосам.
  for (const i of islands) if (i.pc.kind === 'skin') { const [r, g] = await mean(i); if (g < r * 0.6) i.dens *= 0.25; }
  const PAD = 5, fit = (px: number) => {
    for (const i of islands) { i.s = Math.min(1.5, i.dens * px); i.w = Math.ceil((i.box[2]! - i.box[0]!) * i.s) + PAD * 2 + 1; i.h = Math.ceil((i.box[3]! - i.box[1]!) * i.s) + PAD * 2 + 1; if (i.w > A) return false; }
    // Небо: высота занятого в каждом столбце.
    const sky = new Int32Array(A);
    for (const i of [...islands].sort((a, b) => b.h - a.h)) {
      let best = Infinity, bx = 0;
      for (let x = 0; x + i.w <= A; x += 2) { let t = 0; for (let k = x; k < x + i.w; k++) if (sky[k]! > t) { t = sky[k]!; if (t >= best) break; } if (t < best) { best = t; bx = x; } }
      if (best + i.h > A) return false;
      i.x = bx; i.ty = best; sky.fill(best + i.h, bx, bx + i.w);
    }
    return true;
  };
  let lo = 50, hi = 4000;
  for (let k = 0; k < 14; k++) { const m = (lo + hi) / 2; if (fit(m)) lo = m; else hi = m; }
  fit(lo);

  // Рисуем острова: цвет исходника или серая ткань под перекраску, тени складок из карты нормалей.
  const rgb = new Float32Array(A * A * 3), alpha = new Uint8Array(A * A).fill(255), done = new Uint8Array(A * A);
  const tone = new Map<Island, V3>();
  const cloth = islands.filter((i) => i.pc.kind === 'outfit'), suit = /double/.test(look.outfit);
  for (const i of cloth) tone.set(i, await mean(i));
  const main = [...cloth].sort((a, b) => b.w * b.h - a.w * a.h)[0]!;
  for (const i of islands) {
    const k = i.pc.kind, d = k === 'outfit' ? Math.hypot(...sub(tone.get(i)!, tone.get(main)!)) : 0;
    i.part = k === 'skin' ? PART.skin : k === 'shoes' ? PART.shoes : k === 'hair' ? PART.hair : k === 'brow' ? PART.lash : k === 'eye' ? PART.eye : k === 'hat' ? PART.hat
      : look.outfit === 'male_casualsuit05' ? (i.y < 0.55 * H ? PART.bottom : tone.get(i)![0] > tone.get(i)![1] + 12 ? PART.plain : PART.top)
      : suit && d > 45 ? PART.plain : i.y < 0.55 * H ? PART.bottom : PART.top;
  }
  // Точки причёски там, где она плотная: по ним ложится тень на кожу.
  const ROOTS = 0.016, BROW = 0.004, strands = new Map<string, V3[]>(), hairs = new Map<string, [number, number, number, number][]>(), browCell = (x: number, y: number, z: number) => `${Math.floor(x / BROW)},${Math.floor(y / BROW)},${Math.floor(z / BROW)}`, cellOf = (x: number, y: number, z: number) => `${Math.floor(x / ROOTS)},${Math.floor(y / ROOTS)},${Math.floor(z / ROOTS)}`;
  for (const pc of [...pieces, brow]) if (pc.kind === 'hair' || pc.kind === 'hat' || pc === brow) {
    const im = await image(pc.tex);
    for (const f of pc.faces) for (let k = 2; k < f.length; k++) {
      const c = [f[0]!, f[k - 1]!, f[k]!], p = c.map(([n]) => pc.P[n]!), t = c.map(([, n]) => pc.uv[n]!), m = Math.max(1, Math.ceil(Math.max(Math.hypot(...sub(p[1]!, p[0]!)), Math.hypot(...sub(p[2]!, p[0]!))) / (pc === brow ? 0.0006 : 0.004)));
      for (let a = 0; a <= m; a++) for (let b = 0; a + b <= m; b++) {
        const q = [1 - (a + b) / m, a / m, b / m], mix = (l: number[][], n: number) => q.reduce((s, e, r) => s + e * l[r]![n]!, 0);
        const x = Math.min(im.w - 1, Math.max(0, Math.floor(mix(t, 0) * im.w))), y = Math.min(im.h - 1, Math.max(0, Math.floor(mix(t, 1) * im.h)));
        if (pc === brow) {
          const o: [number, number, number, number] = [mix(p, 0), mix(p, 1), mix(p, 2), im.data[(y * im.w + x) * 4 + 3]! / 255], key = browCell(o[0], o[1], o[2]);
          (hairs.get(key) ?? hairs.set(key, []).get(key)!).push(o); continue;
        }
        if (im.data[(y * im.w + x) * 4 + 3]! < 110) continue;
        const o: V3 = [mix(p, 0), mix(p, 1), mix(p, 2)], key = cellOf(...o); (strands.get(key) ?? strands.set(key, []).get(key)!).push(o);
      }
    }
  }
  const rooted = (x: number, y: number, z: number): number => {
    let d = 9;
    for (let a = -1; a <= 1; a++) for (let b = -1; b <= 1; b++) for (let c = -1; c <= 1; c++) for (const q of strands.get(cellOf(x + a * ROOTS, y + b * ROOTS, z + c * ROOTS)) ?? []) d = Math.min(d, Math.hypot(q[0] - x, q[1] - y, q[2] - z));
    return d;
  };
  // Темя под причёской тёмное: причёска стоит над кожей на сантиметр-другой, и в просветах иначе видна светлая кожа. Корзины по направлению от середины головы.
  const mid: V3 = [0, J[at('lids')]![1] + 0.03, J[at('lids')]![2] - 0.07], RING = 90, dome = new Float32Array(RING * RING / 2);
  const bin = (x: number, y: number, z: number): [number, number, number] => { const l = Math.hypot(x, y, z); return [Math.min(RING - 1, Math.floor((Math.atan2(x, z) / Math.PI / 2 + 0.5) * RING)), Math.min(RING / 2 - 1, Math.floor((Math.asin(y / l) / Math.PI + 0.5) * RING / 2)), l]; };
  for (const list of strands.values()) for (const q of list) if (q[1] > mid[1] - 0.12) { const [a, e, l] = bin(q[0] - mid[0], q[1] - mid[1], q[2] - mid[2]); dome[e * RING + a] = Math.max(dome[e * RING + a]!, l); }
  const under = (p: V3): number => {
    if (p[1] < mid[1] - 0.1) return 0;
    const [a, e, l] = bin(p[0] - mid[0], p[1] - mid[1], p[2] - mid[2]); let t = 0, n = 0;
    for (let y = -2; y <= 2; y++) for (let x = -2; x <= 2; x++) { const q = e + y; if (q < 0 || q >= RING / 2) continue; n++; if (dome[q * RING + ((a + x + RING) % RING)]! > l - 0.002) t++; }
    return Math.max(0, (t / n - 0.45) / 0.55);
  };
  /** Густота брови над точкой кожи: среднее по ближайшим волоскам. */
  const browAt = (x: number, y: number, z: number): number => {
    let t = 0, n = 0;
    for (let a = -1; a <= 1; a++) for (let b = -1; b <= 1; b++) for (let c = -1; c <= 1; c++) for (const q of hairs.get(browCell(x + a * BROW, y + b * BROW, z + c * BROW)) ?? []) { const d = (q[0] - x) ** 2 + (q[1] - y) ** 2, w = Math.exp(-d / 0.0000012); t += q[3] * w; n += w; }
    return n > 1e-3 ? t / Math.max(n, 0.6) : 0;
  };
  const lin = (q: number) => (q / 255) ** 2.2;
  for (const part of new Set(islands.map((i) => i.part))) {
    const mine = islands.filter((i) => i.part === part), dyed = part !== PART.skin && part !== PART.plain && part !== PART.eye;
    let sum = 0, cnt = 0; const px: number[] = [];
    for (const i of mine) {
      const src = i.pc.tex, name = !dyed || i.pc.kind !== 'outfit' || PHOTO.has(look.outfit) ? src : part === PART.bottom && !suit && !/dress|elegant/.test(look.outfit) ? `${src}_dye` : `${src}_solid`;
      const im = await image(src), use = await image(name), nm = i.pc.bumps && i.pc.kind === 'outfit' ? await image(i.pc.bumps) : null;
      // Эмблема программы MakeHuman на груди футболок закрывается тканью рядом с ней.
      const mark = MARK[look.outfit], clean = mark && i.pc.kind === 'outfit' ? mark : null;
      const sample = (t: { w: number; h: number; data: Buffer }, x: number, y: number, c: number) => {
        // Среднее по следу пикселя: x, y в пикселях исходного рисунка.
        const fx = (x / im.w) * t.w, fy = (y / im.h) * t.h, r = Math.max(0.5, (0.5 / i.s) * (t.w / im.w)), n = Math.max(1, Math.min(4, Math.ceil(r * 2))); let a = 0;
        for (let q = 0; q < n; q++) for (let p = 0; p < n; p++) { const gx = Math.min(t.w - 1, Math.max(0, Math.floor(fx + ((p + 0.5) / n - 0.5) * r * 2))), gy = Math.min(t.h - 1, Math.max(0, Math.floor(fy + ((q + 0.5) / n - 0.5) * r * 2))); a += t.data[(gy * t.w + gx) * 4 + c]!; }
        return a / (n * n);
      };
      // Покрытие: пиксели внутри граней.
      for (const f of i.faces) for (let k = 2; k < f.length; k++) {
        const q = [f[0]!, f[k - 1]!, f[k]!].map(([, u]) => [(i.pc.uv[u]![0] * im.w - i.box[0]!) * i.s + i.x + PAD, (i.pc.uv[u]![1] * im.h - i.box[1]!) * i.s + i.ty + PAD]) as [number, number][];
        const [a, b, c] = q as [[number, number], [number, number], [number, number]], ar = (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
        if (Math.abs(ar) < 1e-9) continue;
        for (let y = Math.floor(Math.min(a[1], b[1], c[1])); y <= Math.max(a[1], b[1], c[1]); y++) for (let x = Math.floor(Math.min(a[0], b[0], c[0])); x <= Math.max(a[0], b[0], c[0]); x++) {
          const X = x + 0.5, Y = y + 0.5, u = ((b[0] - X) * (c[1] - Y) - (b[1] - Y) * (c[0] - X)) / ar, w = ((c[0] - X) * (a[1] - Y) - (c[1] - Y) * (a[0] - X)) / ar, o = y * A + x;
          if (u < -0.02 || w < -0.02 || u + w > 1.02 || done[o]) continue;
          let sx = (X - i.x - PAD) / i.s + i.box[0]!, sy = (Y - i.ty - PAD) / i.s + i.box[1]!;
          if (clean && Math.hypot(sx / im.w - clean[0], sy / im.h - clean[1]) < clean[2]) { sx += clean[3] * im.w; sy += clean[4] * im.h; }
          done[o] = 1;
          let c3: V3 = [lin(sample(use, sx, sy, 0)), lin(sample(use, sx, sy, 1)), lin(sample(use, sx, sy, 2))];
          if (nm) { const nx = sample(nm, sx, sy, 0) / 127.5 - 1, ny = sample(nm, sx, sy, 1) / 127.5 - 1, sh = Math.max(0.45, 1 - (nx * nx + ny * ny) * 0.9 + ny * 0.28); c3 = c3.map((e) => e * sh) as V3; }
          // Радужка издали сливается со зрачком в чёрное пятно: делаем её светлее.
          if (i.pc.kind === 'eye') { const up = 1 + 2.4 * Math.max(0, 1 - (c3[0] + c3[1] + c3[2]) / 0.45); c3 = c3.map((e) => e * up) as V3; if (c3[0] < 0.3) { const g = (c3[0] + c3[1] + c3[2]) / 3; c3 = [c3[0] * 0.6 + g * 0.4, c3[1] * 0.7 + g * 0.3, c3[2]]; } else c3 = c3.map((e) => Math.min(0.92, e * 1.25)) as V3; }
          const al = i.pc.kind === 'hair' || i.pc.kind === 'brow' ? sample(im, sx, sy, 3) * (i.pc.kind === 'brow' ? 1.1 : 1) : 255;
          alpha[o] = al; if (al < 90) done[o] = 2;
          if (dyed) { const gray = c3[0] * 0.3 + c3[1] * 0.5 + c3[2] * 0.2; c3 = [gray, gray, gray]; if (al >= 90) { sum += gray; cnt++; } }
          // У корней волос кожа в тени: без этого причёска похожа на надетую шапочку.
          if (i.pc.kind === 'skin') {
            const v = 1 - u - w, [pa, pb, pc] = [f[0]!, f[k - 1]!, f[k]!].map(([n]) => i.pc.P[n]!) as [V3, V3, V3];
            const at3: V3 = [pa[0] * u + pb[0] * w + pc[0] * v, pa[1] * u + pb[1] * w + pc[1] * v, pa[2] * u + pb[2] * w + pc[2] * v], d = rooted(...at3) / ROOTS, br = at3[2] > 0.02 ? Math.min(1, browAt(...at3) * 1.25) : 0;
            if (br > 0) c3 = [c3[0] * (1 - 0.86 * br), c3[1] * (1 - 0.87 * br), c3[2] * (1 - 0.86 * br)];
            const cap = under(at3); if (cap > 0) c3 = c3.map((e) => e * (1 - 0.88 * cap)) as V3;
            if (d < 1) { const t = (1 - d) ** 1.6; c3 = [c3[0] * (1 - 0.66 * t), c3[1] * (1 - 0.7 * t), c3[2] * (1 - 0.7 * t)]; }
          }
          // Подмышка всегда в тени: без этого там светится подкладка.
          if (i.pc.kind === 'outfit') {
            const v = 1 - u - w, [pa, pb, pc] = [f[0]!, f[k - 1]!, f[k]!].map(([n]) => i.pc.P[n]!) as [V3, V3, V3];
            for (const m of [J[at('armL')]!, J[at('armR')]!]) {
              const d = Math.hypot(pa[0] * u + pb[0] * w + pc[0] * v - m[0] * 0.85, pa[1] * u + pb[1] * w + pc[1] * v - m[1] + 0.09, pa[2] * u + pb[2] * w + pc[2] * v - m[2]) / 0.085;
              if (d < 1) c3 = c3.map((e) => e * (0.6 + 0.4 * d * d)) as V3;
            }
          }
          rgb.set(c3, o * 3); px.push(o);
        }
      }
    }
    // Большие пятна света на рисунке волос чужие: свет считает игра, от рисунка нужны только пряди.
    if (part === PART.hair) {
      const R = 14, at2 = new Set(px), grey = new Map<number, number>();
      for (const o of px) { let t = 0, n = 0; for (let y = -R; y <= R; y += 2) for (let x = -R; x <= R; x += 2) { const q = o + y * A + x; if (at2.has(q) && done[q] === 1) { t += rgb[q * 3]!; n++; } } grey.set(o, n ? t / n : 0); }
      const whole = sum / Math.max(1, cnt);
      for (const o of px) { const g = grey.get(o)!, k = g > 1e-5 ? Math.min(2.2, (whole / g) ** 0.72) : 1; for (let c = 0; c < 3; c++) { const q = (rgb[o * 3 + c]! * k) / whole; rgb[o * 3 + c] = whole * (q > 1.15 ? 1.15 + (q - 1.15) * 0.3 : q); } }
    }
    // Серая ткань приводится к одной средней яркости: цвет задаёт игра.
    if (dyed && cnt) { const k = 0.4 / (sum / cnt), hard = part === PART.hair ? 0.75 : 1; for (const o of px) for (let c = 0; c < 3; c++) rgb[o * 3 + c] = Math.min(1, 0.4 * Math.max(0, (rgb[o * 3 + c]! * k) / 0.4) ** hard); }
  }
  // Края расплываются наружу, чтобы на уменьшенных копиях не было кайм.
  let edge = done.map((d) => (d === 1 ? 1 : 0));
  for (let r = 0; r < 24; r++) {
    const next = edge.slice();
    for (let y = 0; y < A; y++) for (let x = 0; x < A; x++) {
      const o = y * A + x; if (edge[o]) continue;
      let n = 0; const c: V3 = [0, 0, 0];
      for (const [p, q] of [[1, 0], [-1, 0], [0, 1], [0, -1]] as const) { const X = x + p, Y = y + q; if (X < 0 || Y < 0 || X >= A || Y >= A) continue; const e = Y * A + X; if (edge[e]) { n++; for (let k = 0; k < 3; k++) c[k]! += rgb[e * 3 + k]!; } }
      if (n) { for (let k = 0; k < 3; k++) rgb[o * 3 + k] = c[k]! / n; next[o] = 1; if (!done[o]) { let t = 255; for (const [p, q] of [[1, 0], [-1, 0], [0, 1], [0, -1]] as const) { const X = x + p, Y = y + q; if (X >= 0 && Y >= 0 && X < A && Y < A && edge[Y * A + X]) t = Math.min(t, alpha[Y * A + X]!); } alpha[o] = t; } }
    }
    edge = next;
  }

  // Точки сеток: пара «точка, место» становится вершиной.
  const two = (pc: Piece, i: number): [number, number, number] => { const w = Array.from({ length: NB }, (_, b) => [pc.W[i * NB + b]!, b] as const).sort((a, b) => b[0] - a[0]); return [w[0]![1], w[1]![0] > 0 ? w[1]![1] : w[0]![1], w[0]![0] / (w[0]![0] + w[1]![0] || 1)]; };
  const make = (total: number, level: number): PackedMesh => {
    const pos: number[] = [], nor: number[] = [], idx: number[] = [], extra: number[] = [], uvs: number[] = [];
    for (const pc of pieces) {
      if (level > 0 && pc.kind === 'brow' && level === 2) continue;
      const own = islands.filter((i) => i.pc === pc), N = new Float32Array(pc.P.length * 3);
      for (const f of pc.faces) for (let k = 2; k < f.length; k++) { const n = cross(sub(pc.P[f[k - 1]![0]]!, pc.P[f[0]![0]]!), sub(pc.P[f[k]![0]]!, pc.P[f[0]![0]]!)); for (const [i] of [f[0]!, f[k - 1]!, f[k]!]) for (let c = 0; c < 3; c++) N[i * 3 + c]! += n[c]!; }
      const map = new Map<string, number>(), vp: number[] = [], vn: number[] = [], vu: number[] = [], id: number[] = [], part: number[] = [], tri: number[] = [];
      for (const s of own) for (const f of s.faces) {
        const im = size.get(pc.tex)!, q = f.map(([i, u]) => {
          const key = `${i}_${u}`, old = map.get(key); if (old !== undefined) return old;
          const l = Math.hypot(N[i * 3]!, N[i * 3 + 1]!, N[i * 3 + 2]!) || 1, k = id.length;
          map.set(key, k); id.push(i); part.push(s.part); vp.push(...pc.P[i]!); vn.push(N[i * 3]! / l, N[i * 3 + 1]! / l, N[i * 3 + 2]! / l);
          vu.push(((pc.uv[u]![0] * im.w - s.box[0]!) * s.s + s.x + PAD) / A, ((pc.uv[u]![1] * im.h - s.box[1]!) * s.s + s.ty + PAD) / A);
          return k;
        });
        for (let k = 2; k < q.length; k++) tri.push(q[0]!, q[k - 1]!, q[k]!);
      }
      const n = id.length, held = new Uint8Array(n), attr = new Float32Array(n * 5);
      for (let i = 0; i < n; i++) { attr.set(vn.slice(i * 3, i * 3 + 3), i * 5); attr[i * 5 + 3] = vu[i * 2]!; attr[i * 5 + 4] = vu[i * 2 + 1]!; held[i] = level === 0 && pc.kind !== 'hair' && pc.W[id[i]! * NB + at('lids')]! > 0.12 ? 1 : 0; }
      const want = Math.round((total * pc.share) / (pc.kind === 'eye' && level ? 2 : 1)) * 3;
      const soft = pc.kind === 'hair' ? 0.05 : 0.18;
      let [out] = MeshoptSimplifier.simplifyWithAttributes(Uint32Array.from(tri), Float32Array.from(vp), 3, attr, 5, [soft, soft, soft, 1.5, 1.5], held, Math.min(tri.length, want), level === 0 ? 0.03 : 0.3, level ? ['Permissive' as never] : []);
      if (level && out.length > want * 1.4) [out] = MeshoptSimplifier.simplifySloppy(Uint32Array.from(tri), Float32Array.from(vp), 3, null, want, 0.3);
      const go = new Map<number, number>();
      for (const i of out) {
        let k = go.get(i);
        if (k === undefined) {
          go.set(i, (k = pos.length / 3)); pos.push(vp[i * 3]!, vp[i * 3 + 1]!, vp[i * 3 + 2]!); nor.push(vn[i * 3]!, vn[i * 3 + 1]!, vn[i * 3 + 2]!); uvs.push(vu[i * 2]! * 65535, vu[i * 2 + 1]! * 65535);
          const [a, b, w] = two(pc, id[i]!).map((e, n) => (level > 0 && n < 2 && FACE.includes(e) ? at('head') : e)) as [number, number, number]; extra.push(a, b, Math.round(w * 255), part[i]!);
        }
        idx.push(k);
      }
    }
    return { name: `${look.id}${level}`, position: new Float32Array(pos), normal: new Float32Array(nor), index: new Uint32Array(idx), extra: new Uint8Array(extra), uv: Uint16Array.from(uvs, Math.round) };
  };
  const meshes = [make(look.count ?? 8600, 0), make(1900, 1), make(520, 2)];
  console.log(look.id, 'рост', H.toFixed(2), 'пикс/м', lo.toFixed(0), 'островов', islands.length, 'треугольников', meshes.map((m) => m.index.length / 3).join(', '));
  return { meshes, meta: { id: look.id, joints: J.map((j) => j.map((q) => +q.toFixed(4))), height: +H.toFixed(3) }, rgb: Uint8Array.from(rgb, (q) => Math.round(255 * Math.min(1, q) ** (1 / 2.2))), alpha };
}

/** Каждый человек считается в своём потоке, не больше четырёх сразу. */
export async function buildPeople(): Promise<void> {
  const all: Awaited<ReturnType<typeof buildLook>>[] = [];
  let next = 0;
  await Promise.all(Array.from({ length: 4 }, async () => {
    while (next < LOOKS.length) { const i = next++; all[i] = await new Promise((ok, fail) => new Worker(new URL(import.meta.url), { workerData: i }).once('message', ok).once('error', fail)); }
  }));
  const bin = gzipSync(packModels(all.flatMap((a) => a.meshes), { bodies: all.map((a) => a.meta) } satisfies PeopleMeta), { level: 9 });
  writeFileSync('public/data/people.bin', bin);
  const n = all.length, colour = await sharp(Buffer.concat(all.map((a) => Buffer.from(a.rgb))), { raw: { width: A, height: A * n, channels: 3 } }).webp({ quality: 74, effort: 6 }).toFile('public/textures/people.webp');
  const mask = await sharp(Buffer.concat(all.map((a) => Buffer.from(a.alpha))), { raw: { width: A, height: A * n, channels: 1 } }).webp({ quality: 70, effort: 6 }).toFile('public/textures/people-mask.webp');
  console.log('people.bin', (bin.byteLength / 1024).toFixed(0), 'КБ, рисунки', (colour.size / 1024).toFixed(0), '+', (mask.size / 1024).toFixed(0), 'КБ');
}
if (!isMainThread) parentPort!.postMessage(await buildLook(LOOKS[workerData as number]!));
