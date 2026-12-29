// Спорткар из открытой модели Khronos «Car Concept» (CC BY 4.0, Eric Chadwick, Darmstadt Graphics Group GmbH): node tools/build-showcar.ts
// Исходник: github.com/KhronosGroup/glTF-Sample-Assets, Models/CarConcept/glTF-Binary/CarConcept.glb → tools/raw/car/.
// Текстуры не берутся: на них знаки Khronos, а лицензия их не разрешает. Пропорции поправлены под настоящую ширину машины.
import { readFileSync, writeFileSync } from 'node:fs';
import { gzipSync } from 'node:zlib';
import { MeshoptSimplifier } from 'meshoptimizer/simplifier';
import * as THREE from 'three';
import { packModels, type PackedMesh } from '../src/world/models.ts';
import { SHOW } from '../src/world/showcar.ts';
import { simplify, type Raw } from './mesh.ts';

const file = readFileSync(new URL('./raw/car/CarConcept.glb', import.meta.url)), n = file.readUInt32LE(12), gltf = JSON.parse(file.subarray(20, 20 + n).toString()), bin = file.subarray(28 + n);
const { ID, SCALE, SHIFT } = SHOW;
/** Материал исходной модели → деталь в игре. */
const MAT: Record<number, number> = { 0: ID.black, 1: ID.glass, 2: ID.black, 3: ID.lining, 4: ID.lining, 5: ID.metal, 6: ID.seat, 7: ID.lining, 8: ID.dash, 9: ID.plate, 10: ID.trim, 11: ID.paint, 12: ID.signal, 13: ID.brake, 14: ID.head, 15: ID.mirror, 16: ID.caliper, 17: ID.disc, 18: ID.tyre, 19: ID.tread, 20: ID.rim, 21: ID.black, 28: ID.lining };
const accessor = (i: number): Float32Array => {
  const a = gltf.accessors[i], v = gltf.bufferViews[a.bufferView], size = ({ SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4 } as Record<string, number>)[a.type]!, wide = a.componentType === 5123 ? 2 : a.componentType === 5125 ? 4 : 4, stride = v.byteStride ?? size * wide, at = (v.byteOffset ?? 0) + (a.byteOffset ?? 0), out = new Float32Array(a.count * size);
  for (let k = 0; k < a.count; k++) for (let c = 0; c < size; c++) { const o = at + k * stride + c * wide; out[k * size + c] = a.componentType === 5123 ? bin.readUInt16LE(o) : a.componentType === 5125 ? bin.readUInt32LE(o) : bin.readFloatLE(o); }
  return out;
};
interface Part { group: string; id: number; mesh: Raw }
const parts: Part[] = [];
let before = 0;
const groupOf = (name: string, up: string): string => (/Wheel(Front|Rear)[LR]/.test(up) ? (up.startsWith('WheelRearL') ? 'wheel' : '') : /Door(L|R)/.test(name) ? `door${/DoorL/.test(name) ? 'L' : 'R'}` : name.startsWith('InteriorSteering') ? 'body' : 'body');
function walk(i: number, parent: THREE.Matrix4, up: string): void {
  const node = gltf.nodes[i], m = new THREE.Matrix4(), name: string = node.name ?? '';
  if (node.matrix) m.fromArray(node.matrix); else m.compose(new THREE.Vector3(...(node.translation ?? [0, 0, 0])), new THREE.Quaternion(...(node.rotation ?? [0, 0, 0, 1])), new THREE.Vector3(...(node.scale ?? [1, 1, 1])));
  const w = parent.clone().multiply(m), above = /^Wheel(Front|Rear)[LR]$/.test(name) ? name : up, group = groupOf(name, above);
  if (node.mesh !== undefined && group && !/Emblem/.test(name)) for (const p of gltf.meshes[node.mesh].primitives) {
    const pos = accessor(p.attributes.POSITION), nor = accessor(p.attributes.NORMAL), idx = Uint32Array.from(accessor(p.indices)), v = new THREE.Vector3(), nm = new THREE.Matrix3().getNormalMatrix(w), flip = w.determinant() < 0;
    for (let k = 0; k < pos.length; k += 3) {
      if (group === 'wheel') { v.fromArray(pos, k).applyMatrix4(w).toArray(pos, k); v.fromArray(nor, k).applyMatrix3(nm).normalize().toArray(nor, k); continue; }
      v.fromArray(pos, k).applyMatrix4(w); pos[k] = v.x * SCALE[0]; pos[k + 1] = v.y * SCALE[1]; pos[k + 2] = (v.z + SHIFT) * SCALE[2];
      v.fromArray(nor, k).applyMatrix3(nm); v.x /= SCALE[0]; v.y /= SCALE[1]; v.z /= SCALE[2]; v.normalize().toArray(nor, k);
    }
    if (flip) for (let k = 0; k < idx.length; k += 3) { const t = idx[k]!; idx[k] = idx[k + 1]!; idx[k + 1] = t; }
    const id = MAT[p.material] ?? ID.black, count = idx.length / 3, skin = id === ID.paint || id === ID.trim || id === ID.glass;
    before += count;
    const keep = /Wiper/.test(name) ? 900 : /BrakePad/.test(name) ? 500 : /Rim/.test(name) ? 4600 : /Interior/.test(name) ? Math.max(120, count * 0.4) : skin ? Math.max(500, count * 0.85) : Math.max(200, count * 0.55);
    parts.push({ group, id, mesh: count > keep ? simplify({ pos, nor, idx }, Math.round(keep), 0.6, skin ? 0.0006 : 0.01) : { pos, nor, idx } });
  }
  for (const c of node.children ?? []) walk(c, w, above);
}
for (const r of gltf.scenes[gltf.scene ?? 0].nodes) walk(r, new THREE.Matrix4(), '');

// ── Затенение: сколько неба видно из точки, по сетке занятых ячеек ──
const H = 0.035, lo = [-1.2, -0.1, -2.5], dim = [70, 42, 145], solid = new Uint8Array(dim[0]! * dim[1]! * dim[2]!);
const cell = (x: number, y: number, z: number): number => { const i = Math.floor((x - lo[0]!) / H), j = Math.floor((y - lo[1]!) / H), k = Math.floor((z - lo[2]!) / H); return i < 0 || j < 0 || k < 0 || i >= dim[0]! || j >= dim[1]! || k >= dim[2]! ? -1 : (k * dim[1]! + j) * dim[0]! + i; };
for (const { id, group, mesh: { pos, idx } } of parts) if (id !== ID.glass && group !== 'wheel') for (let t = 0; t < idx.length; t += 3) {
  const [a, b, c] = [idx[t]! * 3, idx[t + 1]! * 3, idx[t + 2]! * 3], size = Math.max(Math.hypot(pos[a]! - pos[b]!, pos[a + 1]! - pos[b + 1]!, pos[a + 2]! - pos[b + 2]!), Math.hypot(pos[a]! - pos[c]!, pos[a + 1]! - pos[c + 1]!, pos[a + 2]! - pos[c + 2]!)), s = Math.ceil(size / (H * 0.6)) + 1;
  for (let i = 0; i <= s; i++) for (let j = 0; j <= s - i; j++) { const u = i / s, v = j / s, q = [0, 1, 2].map((k) => pos[a + k]! * (1 - u - v) + pos[b + k]! * u + pos[c + k]! * v), o = cell(q[0]!, q[1]!, q[2]!); if (o >= 0) solid[o] = 1; }
}
const DIRS = Array.from({ length: 40 }, (_, i) => { const y = 1 - (2 * i + 1) / 40, r = Math.sqrt(1 - y * y), a = i * 2.39996; return [Math.cos(a) * r, y, Math.sin(a) * r] as const; });
function open(p: Float32Array, m: Float32Array, k: number): number {
  let seen = 0, all = 0;
  for (const [dx, dy, dz] of DIRS) {
    const w = dx * m[k]! + dy * m[k + 1]! + dz * m[k + 2]!;
    if (w < 0.1) continue;
    all += w;
    let free = 1;
    for (let d = H * 2.2; d < 0.9; d += H) { const o = cell(p[k]! + m[k]! * H * 1.1 + dx * d, p[k + 1]! + m[k + 1]! * H * 1.1 + dy * d, p[k + 2]! + m[k + 2]! * H * 1.1 + dz * d); if (o < 0) break; if (solid[o]) { free = Math.min(1, d / 1.1); break; } }
    seen += w * free;
  }
  return all ? seen / all : 1;
}

const list: PackedMesh[] = [];
for (const group of ['body', 'glass', 'doorL', 'doorLg', 'doorR', 'doorRg', 'wheel']) {
  const pane = group === 'glass' || group.endsWith('g'), own = parts.filter((p) => (pane ? p.id === ID.glass && (group === 'glass' ? p.group === 'body' : p.group === group.slice(0, -1)) : p.group === group && p.id !== ID.glass));
  const pos: number[] = [], nor: number[] = [], extra: number[] = [], idx: number[] = [];
  for (const { id, mesh } of own) {
    const at = pos.length / 3;
    for (let k = 0; k < mesh.pos.length; k += 3) {
      const x = mesh.pos[k]!, y = mesh.pos[k + 1]!, z = mesh.pos[k + 2]!, ao = group === 'wheel' ? 1 : open(mesh.pos, mesh.nor, k);
      pos.push(x, y, z); nor.push(mesh.nor[k]!, mesh.nor[k + 1]!, mesh.nor[k + 2]!);
      const [u, v] = id === ID.plate ? [0.5 - x / (0.36 * SCALE[0]), (y / SCALE[1] - 0.262) / 0.108] : [0, 0];
      extra.push(id, Math.round(ao * 255), Math.round(Math.min(1, Math.max(0, u)) * 255), Math.round(Math.min(1, Math.max(0, v)) * 255));
    }
    for (const i of mesh.idx) idx.push(at + i);
  }
  if (group === 'wheel') {
    // Колесо одно на все четыре места: ставим в начало координат и повторяем диск с другой стороны.
    const a = [1e9, 1e9, 1e9], b = [-1e9, -1e9, -1e9]; pos.forEach((v, k) => { a[k % 3] = Math.min(a[k % 3]!, v); b[k % 3] = Math.max(b[k % 3]!, v); });
    const r = (b[1]! - a[1]!) / 2, mid = a.map((v, k) => (v + b[k]!) / 2);
    for (let k = 0; k < pos.length; k++) pos[k] = (pos[k]! - mid[k % 3]!) / r;
    const count = pos.length / 3, tris = idx.length;
    for (let k = 0; k < count; k++) { pos.push(-pos[k * 3]!, pos[k * 3 + 1]!, pos[k * 3 + 2]!); nor.push(-nor[k * 3]!, nor[k * 3 + 1]!, nor[k * 3 + 2]!); extra.push(...extra.slice(k * 4, k * 4 + 4)); }
    for (let t = 0; t < tris; t += 3) idx.push(idx[t]! + count, idx[t + 2]! + count, idx[t + 1]! + count);
  }
  list.push({ name: group, position: Float32Array.from(pos), normal: Float32Array.from(nor), index: Uint32Array.from(idx) as never, extra: Uint8Array.from(extra) });
  let a = [1e9, 1e9, 1e9], b = [-1e9, -1e9, -1e9]; pos.forEach((v, i) => { a[i % 3] = Math.min(a[i % 3]!, v); b[i % 3] = Math.max(b[i % 3]!, v); });
  console.log(group.padEnd(7), 'точек', pos.length / 3, 'треугольников', idx.length / 3, a.map((v) => v.toFixed(2)).join(' '), '…', b.map((v) => v.toFixed(2)).join(' '));
}
/** Грубая сетка: салон не нужен, мелочь отбрасывается. */
function coarse(m: PackedMesh, share: number): Raw & { from: number[] } {
  const inside = new Set<number>([ID.lining, ID.seat, ID.metal, ID.dash, ID.caliper]), idx: number[] = [];
  for (let t = 0; t < m.index.length; t += 3) if (!inside.has(m.extra![m.index[t]! * 4]!)) idx.push(m.index[t]!, m.index[t + 1]!, m.index[t + 2]!);
  const [out] = MeshoptSimplifier.simplifyWithAttributes(Uint32Array.from(idx), m.position, 3, m.normal, 3, [0.1, 0.1, 0.1], null, Math.round(m.index.length / 3 * share) * 3, 0.4, ['Prune']);
  const map = new Map<number, number>(), from: number[] = [];
  const list = Uint32Array.from(out, (v) => { let k = map.get(v); if (k === undefined) { map.set(v, (k = from.length)); from.push(v); } return k; });
  return { pos: Float32Array.from(from.flatMap((v) => [m.position[v * 3]!, m.position[v * 3 + 1]!, m.position[v * 3 + 2]!])), nor: Float32Array.from(from.flatMap((v) => [m.normal[v * 3]!, m.normal[v * 3 + 1]!, m.normal[v * 3 + 2]!])), idx: list, from };
}
// Издалека: вся машина с колёсами одной грубой сеткой.
{
  const pos: number[] = [], nor: number[] = [], extra: number[] = [], idx: number[] = [], add = (name: string, turn: (p: number[]) => number[], share: number) => {
    const m = list.find((v) => v.name === name)!, at = pos.length / 3, low = coarse(m, share);
    low.from.forEach((from, k) => { pos.push(...turn([low.pos[k * 3]!, low.pos[k * 3 + 1]!, low.pos[k * 3 + 2]!])); nor.push(low.nor[k * 3]!, low.nor[k * 3 + 1]!, low.nor[k * 3 + 2]!); for (let c = 0; c < 4; c++) extra.push(m.extra![from * 4 + c]!); });
    for (const v of low.idx) idx.push(at + v);
  };
  const same = (p: number[]) => p;
  add('body', same, 0.09); for (const n of ['doorL', 'doorR', 'glass', 'doorLg', 'doorRg']) add(n, same, 0.12);
  for (const x of [1, -1]) for (const z of SHOW.rows) add('wheel', (p) => [p[0]! * SHOW.wheel * 0.92 + x * SHOW.track, (p[1]! + 1) * SHOW.wheel, p[2]! * SHOW.wheel + z], 0.035);
  list.push({ name: 'far', position: Float32Array.from(pos), normal: Float32Array.from(nor), index: Uint32Array.from(idx) as never, extra: Uint8Array.from(extra) });
  console.log('издалека треугольников', idx.length / 3);
}
const out = gzipSync(packModels(list), { level: 9 });
writeFileSync('public/data/sport.bin', out);
console.log(`было ${before} треугольников; sport.bin ${(out.length / 1024).toFixed(0)} КБ`);
