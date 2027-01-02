// Контуры больших зданий, входы, павильоны метро и щиты: из карты в src/world/bigPlans.ts. Запуск: node tools/build-plans.ts
import { writeFileSync } from 'node:fs';
import { area, boxOf, buffer, grow, Near, subtract, Region, toPath, touches, type Pt } from './geo.ts';
import { QUANT } from '../src/world/format.ts';
import { CORE, load, loadHeights, loadStreets, pointOf, polygonsOf, read, type Row, type Street } from './map-source.ts';

/** Ключ, номер в карте, сколько входов искать. */
/** Последним можно указать, на какую сторону смотрит главный вход. */
const LIST: [string, number, number, Pt?][] = [
  ['mega', 99654, 4], ['forum', 131198, 3], ['park', 108214, 3], ['atakent', 108223, 3], ['samal', 301, 3], ['ritz', 159, 3], ['molly', 195047, 3], ['adk', 150701, 3], ['moskva', 188765, 3], ['bazaar', 43, 3], ['gallery', 97838, 2], ['globus', 132993, 3], ['megatau', 1325, 2], ['techno', 98011, 2], ['farabi', 151051, 3],
  ['stadium', 119988, 0], ['sport', 87, 1], ['auezov', 223, 1], ['library', 434, 1], ['school', 7, 1], ['arman', 110, 1], ['heroes', 492, 1], ['museum', 318, 1], ['pool', 62, 1], ['circus', 389, 1],
  ['csm', 312, 1], ['tv', 23, 1], ['rector', 236, 1], ['students', 152033, 1, [0, -1]], ['arches', 96741, 0], ['reception', 354, 1], ['north', 158737, 1], ['west', 79748, 1],
  ['wedding', 15, 1, [0, -1]], ['lermontov', 732, 1], ['stage', 252, 1], ['nur', 122323, 1], ['minaret', 126627, 0], ['peter', 88678, 0], ['koktem', 214, 1], ['archive', 609, 1], ['slab', 60, 1], ['inn', 250, 1], ['agrarian', 347, 1],
];
const STATIONS: Record<string, string> = { 'Жибек Жолы': 'ЖІБЕК ЖОЛЫ', Алмалы: 'АЛМАЛЫ', Абая: 'АБАЙ', Байконур: 'БАЙҚОҢЫР', 'Театр имени Мухтара Ауэзова': 'М. ӘУЕЗОВ ТЕАТРЫ', Алатау: 'АЛАТАУ', Сайран: 'САЙРАН', Москва: 'МӘСКЕУ', Сарыарка: 'САРЫАРҚА' };
const log = (): void => {};
console.time('готово');
const all = read<Row[]>('building'), parts = read<Row[]>('building_part');
for (const r of all) r.box = boxOf(polygonsOf(r).flatMap((p) => p[0]!));
const H = loadHeights(log);
console.timeLog('готово', 'рельеф');
const { streets, walks } = loadStreets(load('building'), H.at, log);
console.timeLog('готово', 'улицы');
/** Полосы дорог и дорожек: точка внутри, если до оси ближе полуширины. */
class Strips {
  private readonly near = new Near<[Pt, Pt, number]>(30);
  constructor(list: readonly { line: Pt[]; width: number }[], extra: number) { for (const s of list) for (let i = 1; i < s.line.length; i++) { const a = s.line[i - 1]!, b = s.line[i]!, h = s.width / 2 + extra; this.near.add({ x0: Math.min(a[0], b[0]) - h, z0: Math.min(a[1], b[1]) - h, x1: Math.max(a[0], b[0]) + h, z1: Math.max(a[1], b[1]) + h }, [a, b, h]); } }
  inside(x: number, z: number): boolean {
    for (const [a, b, h] of this.near.query({ x0: x, z0: z, x1: x, z1: z })) { const dx = b[0] - a[0], dz = b[1] - a[1], t = Math.max(0, Math.min(1, ((x - a[0]) * dx + (z - a[1]) * dz) / (dx * dx + dz * dz || 1))); if (Math.hypot(a[0] + dx * t - x, a[1] + dz * t - z) < h) return true; }
    return false;
  }
}
const roads = new Strips(streets, 0.4), paths = new Strips(walks, 0), homes = new Region(all.filter((b) => !b.under && touches(b.box, CORE)).flatMap((b) => polygonsOf(b).map((p) => toPath(p[0]!))));

const wanted = LIST.map(([, id]) => all.find((r) => r.id === id)!.box);
const near = (b: { x0: number; z0: number; x1: number; z1: number }): boolean => wanted.some((w) => touches(w, b, 8));
// Стена не заходит на проезд: контур подрезан по краю асфальта.
const lanes = grow(streets.filter((s) => s.line.length > 1).flatMap((s) => { const b = s.box ?? boxOf(s.line); return near(b) ? buffer([toPath(s.line)], s.width / 2 + 0.45) : []; }), 0.001);
function trim(p: readonly Pt[]): Pt[] {
  const rest = subtract([toPath(p.slice(0, -1))], lanes), big = [...rest].sort((a, b) => Math.abs(area([b])) - Math.abs(area([a])))[0]!;
  const r = big.map((q) => [q.X / QUANT, q.Y / QUANT] as Pt); return [...r, r[0]!];
}
const simple = (p: readonly Pt[], e: number): Pt[] => {
  const r = p.slice(0, -1);
  for (;;) {
    let b = e, k = -1;
    if (r.length > 4) r.forEach((q, i) => { const a = r[(i + r.length - 1) % r.length]!, c = r[(i + 1) % r.length]!, l = Math.hypot(c[0] - a[0], c[1] - a[1]) || 1, d = Math.abs((q[0] - a[0]) * (c[1] - a[1]) - (q[1] - a[1]) * (c[0] - a[0])) / l; if (d < b) { b = d; k = i; } });
    if (k < 0) return r;
    r.splice(k, 1);
  }
};
const area2 = (r: readonly Pt[]): number => r.reduce((s, p, i) => { const q = r[(i + 1) % r.length]!; return s + p[0] * q[1] - q[0] * p[1]; }, 0);
const one = (v: number): number => Math.round(v * 10) / 10, ring = (r: readonly Pt[]): string => `[${r.map((p) => `[${one(p[0])}, ${one(p[1])}]`).join(', ')}]`;
/** Насколько улица рядом и как она важна. */
const pull = (x: number, z: number, nx: number, nz: number): number => {
  let best = 0;
  for (const s of streets) if (s.rank < 4) for (const p of s.line) { const dx = p[0] - x, dz = p[1] - z, d = Math.hypot(dx, dz); if (d < 160 && d > 1) best = Math.max(best, (((dx * nx + dz * nz) / d) * (4.5 - s.rank)) / (d + 25)); }
  return best;
};
function doors(r: readonly Pt[], want: number, face?: Pt): string {
  const o = area2(r) > 0 ? 1 : -1, found: { x: number; z: number; nx: number; nz: number; deep: number; half: number; w: number }[] = [];
  r.forEach((p, i) => {
    const q = r[(i + 1) % r.length]!, l = Math.hypot(q[0] - p[0], q[1] - p[1]);
    if (l < 12) return;
    const dx = (q[0] - p[0]) / l, dz = (q[1] - p[1]) / l, nx = dz * o, nz = -dx * o, n = Math.max(1, Math.floor((l - 10) / 8));
    for (let k = 0; k <= n; k++) {
      const t = n === 1 && k ? l / 2 : 6 + ((l - 12) * k) / n, x = p[0] + dx * t, z = p[1] + dz * t, half = Math.min(9, t - 1, l - t - 1);
      let deep = 0;
      for (; deep < 14; deep++) { let ok = true; for (let u = -half - 1; u <= half + 1; u += 2) { const a = x + dx * u + nx * (deep + 1.2), b = z + dz * u + nz * (deep + 1.2); if (roads.inside(a, b) || homes.inside(a, b)) ok = false; } if (!ok) break; }
      if (deep >= 4) found.push({ x, z, nx, nz, deep, half, w: (face ? Math.max(0, nx * face[0] + nz * face[1]) ** 8 : pull(x, z, nx, nz)) * (0.6 + half / 22) * (1 - Math.abs(t / l - 0.5) * 0.35) });
    }
  });
  found.sort((a, b) => b.w - a.w);
  const got: typeof found = [];
  for (const f of found) if (got.length < want && got.every((g) => Math.hypot(g.x - f.x, g.z - f.z) > 45)) got.push(f);
  return `[${got.map((d) => `[${one(d.x)}, ${one(d.z)}, ${d.nx.toFixed(3)}, ${d.nz.toFixed(3)}, ${d.deep}, ${one(d.half)}]`).join(', ')}]`;
}
let out = `/** Большие здания у проспектов: контуры, части, входы. Собирает tools/build-plans.ts из OpenStreetMap, руками не править. Вид задают malls.ts и civic.ts. */
export type P2 = readonly [number, number];
export interface Plan { ring: readonly P2[]; hole?: readonly P2[]; /** Части: высота в метрах, крыша, контур. */ parts: readonly (readonly [number, string, readonly P2[]])[]; /** Входы: x, z, наружная нормаль, свободно вперёд и вбок, м. */ doors: readonly (readonly [number, number, number, number, number, number])[] }
`;
const ids: number[] = [], text: string[] = [];
for (const [key, id, want, face] of LIST) {
  const b = all.find((r) => r.id === id);
  if (!b) throw new Error(`нет дома ${key} ${id}`);
  ids.push(id);
  const p = polygonsOf(b)[0]!, fine = key === 'stadium' || key === 'school' || key === 'circus' || key === 'csm' ? 0.35 : 0.8, r = simple(trim(p[0]!), fine), hole = [...p.slice(1)].sort((a, c) => Math.abs(area2(c)) - Math.abs(area2(a)))[0];
  const list = parts.filter((q) => q.of === id).map((q) => `[${q.height ?? (q.floors ?? 1) * 3.4 + 0.6}, '${q.roof ?? ''}', ${ring(simple(trim(polygonsOf(q)[0]![0]!), 0.4))}]`);
  const d = doors(r, want, face);
  console.log(key, r.length, 'точек, частей', list.length, 'входы', d);
  text.push(`  ${key}: { ring: ${ring(r)}${hole && key === 'stadium' ? `, hole: ${ring(simple(hole, fine))}` : ''}, parts: [${list.join(', ')}], doors: ${d} },`);
}
out += `export const PLANS = {\n${text.join('\n')}\n} satisfies Record<string, Plan>;\nexport const BIG_IDS: readonly number[] = [${ids.join(', ')}];\n`;

/** Свободен ли прямоугольник: ни дорог, ни домов, ни дорожек. */
const free = (x: number, z: number, yaw: number, w: number, d: number, walk = true): boolean => {
  const s = Math.sin(yaw), c = Math.cos(yaw);
  for (let u = -w / 2; u <= w / 2 + 0.01; u += w / 4) for (let v = -d / 2; v <= d / 2 + 0.01; v += d / 6) { const a = x + v * s + u * c, b = z + v * c - u * s; if (roads.inside(a, b) || homes.inside(a, b) || homes.nearest(a, b, 1) || (walk && paths.inside(a, b))) return false; }
  return true;
};
const metro: string[] = [];
for (const r of load('infrastructure')) {
  const name = STATIONS[r.name ?? ''];
  if (!name || r.class !== 'subway_station' || r.t !== 'Point') continue;
  const [x, z] = pointOf(r), spots: { x: number; z: number; yaw: number; w: number; side: number }[] = [];
  for (const s of streets) if (s.rank < 3 && !s.deck) for (let i = 1; i < s.line.length; i++) {
    const a = s.line[i - 1]!, b = s.line[i]!, l = Math.hypot(b[0] - a[0], b[1] - a[1]), dx = (b[0] - a[0]) / l, dz = (b[1] - a[1]) / l;
    for (let t = 6; t < l - 6; t += 4) for (const side of [1, -1]) for (const off of [6, 9, 12]) {
      const o = side * (s.width / 2 + off), px = a[0] + dx * t + dz * o, pz = a[1] + dz * t - dx * o, d = Math.hypot(px - x, pz - z);
      if (d < 150 && free(px, pz, Math.atan2(dx, dz), 6.4, 12.4)) spots.push({ x: px, z: pz, yaw: Math.atan2(dx, dz), w: d + s.rank * 15 + off, side: Math.sign((px - x) * dz - (pz - z) * dx) });
    }
  }
  spots.sort((a, b) => a.w - b.w);
  const got: typeof spots = [];
  for (const q of spots) if (got.length < 2 && got.every((g) => Math.hypot(g.x - q.x, g.z - q.z) > 28)) got.push(q);
  console.log('метро', name, got.map((g) => `${one(g.x)},${one(g.z)} ${g.w.toFixed(0)}`).join(' | '));
  for (const g of got) metro.push(`  { x: ${one(g.x)}, z: ${one(g.z)}, yaw: ${g.yaw.toFixed(3)}, name: '${name}' },`);
}
out += `/** Павильоны метро: середина, вдоль улицы. Станции из карты, место у тротуара подобрано. */\nexport const METRO: readonly { x: number; z: number; yaw: number; name: string }[] = [\n${metro.join('\n')}\n];\n`;
const signs: string[] = [], placed: Pt[] = [];
const avenue = (s: Street): boolean => /Аль-Фараби|Абая|Достык/.test(s.name) && s.rank < 3 && s.deck === undefined;
for (const s of streets) if (avenue(s)) for (let i = 1; i < s.line.length; i++) {
  const a = s.line[i - 1]!, b = s.line[i]!, l = Math.hypot(b[0] - a[0], b[1] - a[1]), dx = (b[0] - a[0]) / l, dz = (b[1] - a[1]) / l;
  for (let t = 5; t < l - 5; t += 6) {
    // Правая сторона по ходу: водитель видит щит перед собой.
    const o = -(s.width / 2 + 4.6), x = a[0] + dx * t + dz * o, z = a[1] + dz * t - dx * o;
    if (placed.some((q) => Math.hypot(q[0] - x, q[1] - z) < 430) || !free(x, z, Math.atan2(dx, dz), 7.4, 2.4)) continue;
    placed.push([x, z]); signs.push(`[${one(x)}, ${one(z)}, ${Math.atan2(dx, dz).toFixed(3)}]`);
  }
}
console.log('щитов', signs.length);
out += `/** Щиты у проспектов: место и курс движения. */\nexport const BILLBOARDS: readonly (readonly [number, number, number])[] = [${signs.join(', ')}];\n`;
writeFileSync(new URL('../src/world/bigPlans.ts', import.meta.url), out);
console.timeEnd('готово');
