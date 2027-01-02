// Готовит карту для игры: tools/raw → public/data. Запуск: npm run map:build
// Флаги: --net только сеть движения (куски берутся из кэша), --svg обзорный план в shots/map.svg
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { cpus } from 'node:os';
import { deserialize, serialize } from 'node:v8';
import { gzipSync } from 'node:zlib';
import { Worker } from 'node:worker_threads';
import { encode16, FACADE, PACK, packSections, QUANT, TILE, type CityIndex, type GraphEdge, type Rect } from '../src/world/format.ts';
import { Decks } from '../src/world/decks.ts';
import type { BlockResult } from './build-block.ts';
import { footprint } from './decks.ts';
import { lakeData, profile } from './water.ts';
import { paintFar } from './far-map.ts';
import { along, lineLength, Region, slice, touches, union, within, type Path, type Paths, type Pt } from './geo.ts';
import { indexLines, netLines, squeeze } from '../src/world/lines.ts';
import { guessFloors } from './floors.ts';
import { draft, figures, finish, splitParts, tidy, type House } from './houses.ts';
import { BLOCK, DETAIL, OUTER } from './map-config.ts';
import { CORE, LEVELLED, load, loadHeights, loadStreets, metres, onSeam, pointOf, WORLD } from './map-source.ts';
import { buildNet } from './traffic-net.ts';

const t0 = Date.now();
const log = (...a: unknown[]) => console.log(`${((Date.now() - t0) / 1000).toFixed(1)}с`, ...a);
const netOnly = process.argv.includes('--net'), svg = process.argv.includes('--svg');
const OUT = 'public/data', CACHE = 'node_modules/.cache/almaty-map.bin';
/** Модели машин и людей лежат рядом с картой, их собирает build-models.ts. */
const KEEP = /^(track-\w+\.bin|sport\.bin|cars|people|trees|props|tex_|land|region).*/;

// ───────── Куски карты в отдельных потоках ─────────
const blocks: Rect[] = [];
for (let z = DETAIL.z0; z <= DETAIL.z1; z += BLOCK) for (let x = DETAIL.x0; x <= DETAIL.x1; x += BLOCK) blocks.push({ x0: x, z0: z, x1: Math.min(DETAIL.x1, x + BLOCK - 1), z1: Math.min(DETAIL.z1, z + BLOCK - 1) });
async function buildBlocks(): Promise<BlockResult[]> {
  if (netOnly && existsSync(CACHE)) { log('куски взяты из кэша'); return deserialize(readFileSync(CACHE)) as BlockResult[]; }
  mkdirSync(OUT, { recursive: true });
  for (const f of readdirSync(OUT)) if (!KEEP.test(f)) rmSync(`${OUT}/${f}`);
  const results: BlockResult[] = [];
  // Самые населённые куски вперёд, чтобы потоки закончили вместе.
  const queue = blocks.map((b, i) => ({ b, i })).sort((p, q) => Math.abs(p.b.z0 - 4) - Math.abs(q.b.z0 - 4));
  let left = queue.length;
  await new Promise<void>((done, fail) => {
    for (let n = 0; n < Math.min(cpus().length, queue.length); n++) {
      const w = new Worker(new URL('./build-block.ts', import.meta.url), { workerData: { net: netOnly, svg } });
      let mine = -1;
      w.on('error', fail);
      w.on('message', (m: 'ready' | BlockResult) => {
        if (m !== 'ready') { results[mine] = m; if (--left === 0) done(); if (left % 6 === 0) log(`кусков осталось ${left}`); }
        const next = queue.shift();
        if (next) { mine = next.i; w.postMessage(next.b); } else w.postMessage(null);
      });
    }
  });
  mkdirSync('node_modules/.cache', { recursive: true });
  writeFileSync(CACHE, serialize(results.map((r) => ({ ...r, svg: '' }))));
  return results;
}
const working = buildBlocks();

const heights = loadHeights(log);
const H = heights.at;
const buildingRows = load('building');
const { streets, walks, banned, decks, foot } = loadStreets(buildingRows, H, log);
const levels = new Decks(decks, H), sunk = new Region(union(...decks.map((d) => footprint(d, 0.4, true))));

// ───────── Граф ─────────
function buildGraph() {
  const ids = new Map<string, number>();
  const nodes: number[] = [];
  const edges: GraphEdge[] = [];
  const segments: string[] = [];
  const node = (key: string, p: Pt) => { let i = ids.get(key); if (i === undefined) { ids.set(key, (i = nodes.length / 2)); nodes.push(+p[0].toFixed(2), +p[1].toFixed(2)); } return i; };
  for (const s of streets) {
    if (!touches(s.box, CORE)) continue;
    // Режем в каждой общей вершине: у Overture это коннекторы, включая середину линии.
    const stops = [...s.nodes].sort((a, b) => a.t - b.t);
    if (!stops.length || stops[0]!.t > 1e-6) stops.unshift({ t: 0, id: `${s.id}:0` });
    if (stops[stops.length - 1]!.t < 1 - 1e-6) stops.push({ t: 1, id: `${s.id}:1` });
    for (let i = 1; i < stops.length; i++) {
      const p = stops[i - 1]!, q = stops[i]!;
      const line = slice(s.line, p.t, q.t);
      if (line.length < 2 || lineLength(line) < 0.05) continue;
      const a = node(p.id, p.at ?? line[0]!), b = node(q.id, q.at ?? line[line.length - 1]!);
      edges.push({ a, b, line: line.flatMap(([x, z]) => [+x.toFixed(2), +z.toFixed(2)]), width: s.width, oneway: s.oneway ? 1 : 0, rank: s.rank, name: s.name });
      segments.push(s.id);
    }
  }
  const parent = Array.from({ length: nodes.length / 2 }, (_, i) => i);
  const find = (i: number): number => { while (parent[i] !== i) i = parent[i] = parent[parent[i]!]!; return i; };
  for (const e of edges) parent[find(e.a)] = find(e.b);
  const sizes = new Map<number, number>();
  for (let i = 0; i < parent.length; i++) sizes.set(find(i), (sizes.get(find(i)) ?? 0) + 1);
  let big = 0;
  for (const v of sizes.values()) big = Math.max(big, v);
  log(`граф: узлов ${parent.length}, рёбер ${edges.length}, в самой большой связной части ${((big / parent.length) * 100).toFixed(1)}% узлов (частей ${sizes.size})`);
  return { graph: { nodes, edges }, segments };
}
const { graph, segments } = buildGraph();

const results = await working;
const total: Record<string, number> = {};
for (const r of results) for (const [k, v] of Object.entries(r.report)) total[k] = (total[k] ?? 0) + v;
log('куски готовы:', Object.entries(total).map(([k, v]) => `${k} ${v >= 100 ? Math.round(v) : v.toFixed(1)}`).join(', '));

// ───────── Полосы, светофоры, тротуары ─────────
const unflat = (d: Int32Array): Paths => { const o: Paths = []; for (let i = 0; i < d.length;) { const n = d[i++]!, p: Path = []; for (let k = 0; k < n; k++, i += 2) p.push({ X: d[i]!, Y: d[i + 1]! }); o.push(p); } return o; };
const seam = onSeam(blocks.map(metres));
const merged = (k: 'road' | 'main' | 'homes' | 'wet') => new Region(results.flatMap((r) => unflat(r[k])), seam);
const roadRegion = merged('road'), mainRegion = merged('main'), homeRegion = merged('homes'), wetRegion = merged('wet');
const settle = (x: number, z: number, road: number, wet: number, wall: number): Pt | null => {
  for (let i = 0; i < 5; i++) {
    const a: Pt = [x, z];
    [x, z] = homeRegion.push(x, z, wall);
    [x, z] = wetRegion.push(x, z, wet);
    [x, z] = roadRegion.push(x, z, road);
    if (Math.hypot(a[0] - x, a[1] - z) < 0.01) break;
  }
  return !within(CORE, x, z, -1) || roadRegion.inside(x, z) || homeRegion.inside(x, z) || sunk.inside(x, z) ? null : [x, z];
};
const infra = load('infrastructure').filter((r) => r.t === 'Point' && touches(r.box, CORE));
const net = buildNet({
  graph, segments, banned, walks, bounds: { x0: CORE.x0 + 16, z0: CORE.z0 + 16, x1: CORE.x1 - 16, z1: CORE.z1 - 16 }, log,
  signals: [...infra.filter((r) => r.class === 'traffic_signals').map(pointOf), ...LEVELLED],
  signalCrossings: infra.filter((r) => r.class === 'crossing' && r.tags?.crossing === 'traffic_signals').map(pointOf),
  onRoad: (x, z) => roadRegion.inside(x, z), onStreet: (x, z) => mainRegion.inside(x, z), blocked: (x, z) => homeRegion.inside(x, z) || wetRegion.inside(x, z) || sunk.inside(x, z),
  split: (x, z) => levels.split(x, z), follows: (p) => levels.follows(p),
  settle: (x, z) => settle(x, z, 0.35, 0.3, 0.4), pushOff: (x, z) => roadRegion.push(x, z, 0.5),
});
log('сеть движения готова');
let bytes = 0;
const save = (name: string, data: Uint8Array) => { const z = gzipSync(data, { level: 9 }); writeFileSync(`${OUT}/${name}`, z); bytes += z.length; log(`${name}: ${(z.length / 1e6).toFixed(2)} МБ`); };
save('net.bin', squeeze(net, netLines(net)));
if (netOnly) { drawNet(); process.exit(); }

// ───────── Дома окраин и общий файл ─────────
const houses: House[] = results.flatMap((r) => r.houses);
const rows = splitParts(buildingRows.filter((r) => touches(r.box, WORLD)), load('building_part'));
const floors = guessFloors(rows);
log(`этажность: из данных ${floors.exact}, по высоте ${floors.height}, по похожим домам рядом ${floors.near}, по типу ${floors.kind}`);
for (const b of rows) {
  const d = draft(b);
  if (!d || !within(WORLD, d.cx, d.cz, -5) || within(CORE, d.cx, d.cz)) continue;
  const polys = tidy(d.polys);
  if (polys.length) houses.push(finish(d, polys, H));
}
const wx = OUTER.x1 - OUTER.x0 + 1, wz = OUTER.z1 - OUTER.z0 + 1;
const byTile: House[][] = Array.from({ length: wx * wz }, () => []);
for (const h of houses) byTile[(Math.floor(h.cz / TILE) - OUTER.z0) * wx + Math.floor(h.cx / TILE) - OUTER.x0]!.push(h);
const palette = new Map<number, number>();
const coarse = (c: number) => ((((c >> 16) & 255) >> 3) << 19) | ((((c >> 8) & 255) >> 3) << 11) | (((c & 255) >> 3) << 3);
const tone = (c: number) => { let i = palette.get(c); if (i === undefined) { if (palette.size >= 255) { let best = 0, bd = Infinity; for (const [k, v] of palette) { const d = Math.abs(((k >> 16) & 255) - ((c >> 16) & 255)) + Math.abs(((k >> 8) & 255) - ((c >> 8) & 255)) + Math.abs((k & 255) - (c & 255)); if (d < bd) { bd = d; best = v; } } return best; } palette.set(c, (i = palette.size)); } return i; };
const bnum: number[] = [], bkind: number[] = [], bh: number[] = [], bseed: number[] = [], brn: number[] = [], bxz: number[] = [];
byTile.forEach((list, t) => {
  const ox = (OUTER.x0 + (t % wx)) * TILE, oz = (OUTER.z0 + Math.floor(t / wx)) * TILE;
  let n = 0;
  for (const h of list.sort((a, b) => a.cx + a.cz - b.cx - b.cz)) for (const rings of figures(h)) {
    const fh = Math.min(5, Math.max(2.4, (h.top - h.base - 0.5) / Math.max(0.5, h.floors)));
    const small = within(CORE, h.cx, h.cz) || h.facade !== FACADE.house;
    bkind.push(h.facade | (h.roof << 4), Math.round(fh * 50), h.flags, tone(small ? h.wall : coarse(h.wall)), tone(small ? h.cover : coarse(h.cover)), rings.length);
    bh.push(Math.round(h.base * 50), Math.round(h.bottom * 50), Math.round(h.top * 50));
    bseed.push(h.seed);
    for (const r of rings) { brn.push(r.length); for (const p of r) bxz.push(Math.round((p.X / QUANT - ox) * 64), Math.round((p.Y / QUANT - oz) * 64)); }
    n++;
  }
  bnum.push(n);
});
log(`домов ${houses.length}, цветов ${palette.size}`);

const dx = DETAIL.x1 - DETAIL.x0 + 1, dz = DETAIL.z1 - DETAIL.z0 + 1;
const treeTiles: number[][][] = Array.from({ length: dx * dz }, () => []);
for (const { trees } of results) for (let i = 0; i < trees.length; i += 6) treeTiles[(trees[i + 1]! - DETAIL.z0) * dx + trees[i]! - DETAIL.x0]!.push([...trees.subarray(i + 2, i + 6)]);
const tnum: number[] = [], txz: number[] = [], tkind: number[] = [];
treeTiles.forEach((list, t) => {
  const ox = (DETAIL.x0 + (t % dx)) * TILE, oz = (DETAIL.z0 + Math.floor(t / dx)) * TILE;
  tnum.push(list.length);
  for (const [kind, x, z, size] of list.sort((a, b) => a[0]! - b[0]! || a[1]! - b[1]!)) { txz.push(Math.round((x! - ox) * QUANT), Math.round((z! - oz) * QUANT)); tkind.push(kind!, Math.round(size! * 128)); }
});
const lamps: number[][] = [];
for (const r of results) for (let i = 0; i < r.lamps.length; i += 3) lamps.push([...r.lamps.subarray(i, i + 3)]);
lamps.sort((a, b) => Math.floor(a[1]! / 60) - Math.floor(b[1]! / 60) || a[0]! - b[0]!);
const nx = heights.nx + 1, grid = new Int16Array(heights.grid.length);
// Сетка высот: сантиметры, разность со строкой выше.
for (let i = 0; i < grid.length; i++) grid[i] = Math.round(heights.grid[i]! * 50) - (i >= nx ? Math.round(heights.grid[i - nx]! * 50) : 0);
const far = paintFar(results.map((r, i) => ({ road: i ? unflat(r.road) : union(unflat(r.road), ...decks.map((d) => footprint(d, 0, true))), paving: unflat(r.paving), grass: unflat(r.grass), wet: unflat(r.wet), trees: r.trees })), log);
save('city.bin', packSections({
  grid: encode16(grid, 1), bnum: Uint16Array.from(bnum), bkind: columns(bkind, 6), bh: encode16(Int16Array.from(bh), 3), bseed: Uint16Array.from(bseed), brn: Uint16Array.from(brn), bxz: encode16(Int16Array.from(bxz), 2),
  tnum: Uint16Array.from(tnum), txz: encode16(Uint16Array.from(txz), 2), tkind: columns(tkind, 2),
  lxz: encode16(Int16Array.from(lamps.flatMap((l) => [Math.round(l[0]! * 4), Math.round(l[1]! * 4)])), 2), lyaw: Uint8Array.from(lamps.map((l) => Math.round((l[2]! / (Math.PI * 2)) * 256) & 255)),
}));
save('far.bin', packSections({ far: far.data }));
function columns(v: number[], stride: number): Uint8Array<ArrayBuffer> { const rows = v.length / stride, o = new Uint8Array(v.length); for (let i = 0; i < v.length; i++) o[(i % stride) * rows + Math.floor(i / stride)] = v[i]!; return o; }

// Старт: ближайшая к центру проезжая улица, правая полоса.
let spawn = { x: 0, z: 0, yaw: 0 };
let bestD = Infinity;
for (const s of streets) {
  if (s.rank > 3 || !touches(s.box, { x0: -200, z0: -200, x1: 200, z1: 200 })) continue;
  const len = lineLength(s.line);
  for (let d = 8; d < len - 8; d += 4) {
    const p = along(s.line, d);
    if (Math.hypot(p.x, p.z) < bestD) {
      bestD = Math.hypot(p.x, p.z);
      // Лицом к горам, если улица это разрешает.
      const f = !s.oneway && p.tz < 0 ? -1 : 1;
      const o = s.oneway ? 0 : -f * (s.width / 4);
      spawn = { x: +(p.x + p.tz * o).toFixed(2), z: +(p.z - p.tx * o).toFixed(2), yaw: +Math.atan2(p.tx * f, p.tz * f).toFixed(4) };
    }
  }
}
// Перекрытия на границе района: бетонные блоки поперёк каждой проезжей части.
const barriers: CityIndex['barriers'] = [];
for (const s of streets) {
  const len = lineLength(s.line);
  let prev = along(s.line, 0);
  for (let d = 0.5; d <= len; d += 0.5) {
    const p = along(s.line, d);
    if (within(CORE, prev.x, prev.z, -7) !== within(CORE, p.x, p.z, -7)) {
      const n = Math.ceil((s.width + 0.6) / 2.06);
      for (let i = 0; i < n; i++) { const o = (i - (n - 1) / 2) * 2.06; barriers.push({ x: +(p.x + p.tz * o).toFixed(2), z: +(p.z - p.tx * o).toFixed(2), yaw: +Math.atan2(p.tz, -p.tx).toFixed(3) }); }
    }
    prev = p;
  }
}
const riverRegion = new Region(results.flatMap((r) => unflat(r.river)));
const index: CityIndex = { detail: DETAIL, outer: OUTER, spawn, barriers, palette: [...palette.keys()], far: { w: far.w, h: far.h, texel: far.texel }, graph, decks, foot, rivers: profile(H, (x, z) => riverRegion.inside(x, z), log), lakes: lakeData() };
save('index.bin', squeeze(index, indexLines(index)));
log(`готово: общие файлы ${(bytes / 1e6).toFixed(1)} МБ, тайлы ${total['МБ тайлов']!.toFixed(1)} МБ в ${Math.ceil(dx / PACK) * Math.ceil(dz / PACK)} файлах; деревьев ${tkind.length / 2}, фонарей ${lamps.length}; старт`, spawn, `блоков на границе ${barriers.length}`);
const view = `${CORE.x0} ${CORE.z0} ${CORE.x1 - CORE.x0} ${CORE.z1 - CORE.z0}`;
if (svg) { mkdirSync('shots', { recursive: true }); writeFileSync('shots/map.svg', `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${view}">${results.map((r) => r.svg).join('')}${barriers.map((b) => `<circle cx="${b.x}" cy="${b.z}" r="1.2" fill="red"/>`).join('')}<circle cx="${spawn.x}" cy="${spawn.z}" r="3" fill="lime"/></svg>`); drawNet(); }

/** План сети движения для проверки глазами: shots/net.svg */
function drawNet(): void {
  const d = (ps: Paths) => ps.map((p) => `M${p.map((q) => `${(q.X / QUANT).toFixed(1)} ${(q.Y / QUANT).toFixed(1)}`).join('L')}Z`).join('');
  const l = (p: number[]) => { let s = ''; for (let i = 0; i < p.length; i += 2) s += `${i ? 'L' : 'M'}${p[i]} ${p[i + 1]}`; return s; };
  const pc = ['#ff5a4d', '#ffd23f'];
  mkdirSync('shots', { recursive: true });
  writeFileSync('shots/net.svg', `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${CORE.x0} ${CORE.z0} ${CORE.x1 - CORE.x0} ${CORE.z1 - CORE.z0}"><rect x="${CORE.x0}" y="${CORE.z0}" width="100%" height="100%" fill="#a9b18f"/>${results.map((r) => `<path fill="#4a4c52" d="${d(unflat(r.main))}"/><path fill="#8d4b3a" d="${d(unflat(r.homes))}"/><path fill="#1c6f8c" d="${d(unflat(r.wet))}"/>`).join('')}`
    + net.walks.map((w) => `<path fill="none" stroke="${w.cross ? (w.j >= 0 ? pc[w.phase] : '#fff') : '#3a6bd6'}" stroke-width="${w.cross ? 1.2 : 0.4}" stroke-opacity=".7" d="${l(w.p)}"/>`).join('')
    + net.lanes.map((q) => `<path fill="none" stroke="#7fe3ff" stroke-width=".35" d="${l(q.p)}"/><circle cx="${q.p[0]}" cy="${q.p[1]}" r=".7" fill="#7fe3ff"/>`).join('')
    + net.turns.map((q) => `<path fill="none" stroke="${q.phase < 0 ? '#9dff8a' : pc[q.phase]}" stroke-width=".3" d="${l(q.p)}"/>`).join('')
    + net.signals.map((q) => `<circle cx="${q.x}" cy="${q.z}" r="1" fill="${pc[q.phase]}" stroke="#000" stroke-width=".2"/>`).join('') + '</svg>');
}
