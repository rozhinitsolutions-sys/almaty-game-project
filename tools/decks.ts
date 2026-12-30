// Развязки: какие улицы идут под другими и над ними, и на какой высоте лежит их полотно.
import type { DeckData } from '../src/world/decks.ts';
import { along, boxOf, buffer, lineLength, Near, slice, toPath, type Paths, type Pt } from './geo.ts';
import type { Street } from './map-source.ts';

/** Узлы, которые строятся в два этажа, м. Мосты через реки лежат на земле: вода уходит под них сама. */
const ZONES: readonly { x0: number; z0: number; x1: number; z1: number }[] = [
  { x0: 1590, z0: 3560, x1: 2000, z1: 3700 }, // Восточная объездная: кольцо и улица Луганского
  { x0: 1340, z0: 3640, x1: 1510, z1: 3720 }, // Достык
  { x0: 510, z0: 3730, x1: 670, z1: 3810 }, // Назарбаева
  { x0: -260, z0: 3940, x1: -110, z1: 4060 }, // Сейфуллина
  { x0: -1290, z0: 4880, x1: -1130, z1: 5000 }, // развороты у Каппарова
  { x0: 2000, z0: 3340, x1: 2150, z1: 3480 }, // Восточная объездная над проездом
  { x0: 2250, z0: 560, x1: 2790, z1: 640 }, // Толе би: эстакада над Орманова и Многоводной, дальше тоннель
  { x0: -540, z0: 3200, x1: -440, z1: 3300 }, // Тимирязева над Сейфуллина
  { x0: -2480, z0: 2690, x1: -2220, z1: 2870 }, // Сатпаева над Жандосова и Байзакова
  { x0: -2290, z0: 2340, x1: -2170, z1: 2490 }, // Байзакова под Абая
  { x0: -2560, z0: -600, x1: -2400, z1: -450 }, // Бокейхана под Райымбека
  { x0: -4680, z0: 250, x1: -4430, z1: 420 }, // Райымбека под Кудерина
  { x0: -6860, z0: -200, x1: -6700, z1: 60 }, // Емцова над Рыскулова
  { x0: -6560, z0: 5920, x1: -6400, z1: 6080 }, // Саина под Жандосова
  { x0: -3170, z0: 6690, x1: -2950, z1: 6900 }, // Аль-Фараби над Жарокова
  { x0: -4390, z0: 7390, x1: -3860, z1: 7560 }, // Аль-Фараби над Розыбакиева
  { x0: -5040, z0: 7420, x1: -4880, z1: 7540 }, // Аль-Фараби под кольцом у Навои
  { x0: -6080, z0: 6640, x1: -5830, z1: 7060 }, // Саина, тоннель
];
/** Съезды и куски проспекта, на которые заходит насыпь соседней эстакады. */
const EXTRA = new Set(['56641', '27157', '73013', '71194', '44123',
  '74908', '6124', '18244', '18246', '69652', // Байзакова у Абая
  '37925', '46041', '68330', '71438', // Бокейхана
  '17768', '64138', '11182', '24823', // Толе би, спуск с востока
]);
/** Съезды вплотную к насыпи и проезды, которые к ним подходят: их высоту задаёт соседняя эстакада. */
const BESIDE = new Set(['8394', '8400', '13974', '13977', '60973', '60669', '76585']) /* Тимирязева */;
/** За сколько метров такой съезд спускается на землю. */
const DOWN = 60;
export const inZone = (x: number, z: number): boolean => ZONES.some((q) => x > q.x0 && x < q.x1 && z > q.z0 && z < q.z1);
/** Низ: полотно на столько ниже улицы над ним. Верх: на столько выше улицы под ним. Вместе с плитой перекрытия. */
const DEEP = 5.6, HIGH = 5.7, STEP = 4;
/** Улицы на крутом склоне: здесь въезды длиннее обычных, м, а просвет над переулками на полметра меньше. */
const LONG: Readonly<Record<string, number>> = { '24772': 110, '66892': 110, '3183': 90 };
/** Короткие мосты кольца: подняться на них негде, поэтому они лежат на земле, а главная дорога уходит под них. */
const FLAT = new Set(['17109', '24069']);
/** Въезды, от которых в самом начале отходит другая улица. */
const FORK = new Set(['49977']);
const toLine = (l: readonly Pt[], x: number, z: number): number => { let d = Infinity; for (let i = 1; i < l.length; i++) { const [ax, az] = l[i - 1]!, ex = l[i]![0] - ax, ez = l[i]![1] - az, t = Math.min(1, Math.max(0, ((x - ax) * ex + (z - az) * ez) / (ex * ex + ez * ez || 1))); d = Math.min(d, Math.hypot(ax + ex * t - x, az + ez * t - z)); } return d; };
/** Длина въезда: дальше этого места от перекрытия дорога лежит на земле, м. */
const RAMP = 140;

interface Station { x: number; z: number; g: number; y: number; lo: number; hi: number; pin: boolean; fix?: number; links: [number, number][] }
/** Делит улицы на обычные куски и куски с полотном на своей высоте. */
export function raise(streets: Street[], H: (x: number, z: number) => number, log: (...a: unknown[]) => void): DeckData[] {
  const near = new Near<Street>();
  for (const s of streets) near.add(s.box, s);
  const levelAt = (s: Street, t: number): number => { for (const [v, a, b] of s.levels ?? []) if (t >= a - 1e-6 && t <= b + 1e-6) return v; return 0; };
  interface Need { s: Street; at: number; reach: number; v: number; over: Street | null }
  const needs: Need[] = [];
  const mine = streets.filter((s) => s.levels?.length);
  for (const s of mine) {
    const len = lineLength(s.line);
    for (const [v, a, b] of s.levels!) if (v < 0 && a > 0.01 && b < 0.99) needs.push({ s, at: ((a + b) / 2) * len, reach: ((b - a) / 2) * len, v: -1, over: null });
    for (const o of near.query(s.box)) if (o !== s) for (const [da, db, sin] of cross(s.line, o.line)) {
      const la = levelAt(s, da / len), lb = levelAt(o, db / lineLength(o.line));
      if (!la || la === lb || (la > 0) !== (la > lb)) continue;
      // Один над другим и оба не на земле: хватает того, что нижний уходит вниз.
      if (la > 0 && lb < 0) continue;
      // В общем узле улицы сходятся, а не пересекаются.
      const lo = lineLength(o.line);
      if (s.nodes.some((n) => Math.abs(n.t * len - da) < 6 && o.nodes.some((m) => m.id === n.id && Math.abs(m.t * lo - db) < 6))) continue;
      if (FLAT.has(s.id)) { needs.push({ s: o, at: db, reach: Math.min(20, (s.width / 2 + 1.6) / Math.max(0.35, sin)), v: -1, over: s }); continue; }
      needs.push({ s, at: da, reach: Math.min(20, (o.width / 2 + 1.6) / Math.max(0.35, sin)), v: Math.sign(la), over: o });
    }
  }
  const set = new Set<Street>(needs.map((n) => n.s));
  for (const s of streets) if (EXTRA.has(s.id) || BESIDE.has(s.id)) set.add(s);
  // ── Высоты: гладкая линия, которая в нужных местах уходит на этаж ниже или выше, а в концах ложится на землю ──
  const S: Station[] = [], nodes = new Map<string, number>(), rows = new Map<Street, { ids: number[]; ds: number[] }>();
  const outside = new Set<string>();
  for (const s of streets) if (!set.has(s)) for (const n of s.nodes) outside.add(n.id);
  const uses = new Map<string, number>();
  for (const s of set) for (const n of s.nodes) uses.set(n.id, (uses.get(n.id) ?? 0) + 1);
  for (const s of set) {
    const len = lineLength(s.line), inner = s.nodes.map((n) => ({ d: n.t * len, id: n.id })), ends = [{ d: 0, id: `${s.id}a` }, { d: len, id: `${s.id}b` }];
    for (const e of ends) if (!inner.some((n) => Math.abs(n.d - e.d) < 0.5)) inner.push(e);
    inner.sort((a, b) => a.d - b.d);
    const ids: number[] = [], ds: number[] = [];
    const put = (d: number): number => { const p = along(s.line, d), g = H(p.x, p.z); S.push({ x: p.x, z: p.z, g, y: g, lo: -Infinity, hi: Infinity, pin: false, links: [] }); return S.length - 1; };
    inner.forEach((n, i) => {
      if (i) { const a = inner[i - 1]!.d, m = Math.max(1, Math.round((n.d - a) / STEP)); for (let k = 1; k < m; k++) { ds.push(a + ((n.d - a) * k) / m); ids.push(put(ds[ds.length - 1]!)); } }
      let id = nodes.get(n.id);
      if (id === undefined) { nodes.set(n.id, (id = put(n.d))); S[id]!.pin = outside.has(n.id) || (uses.get(n.id) ?? 1) < 2; }
      ds.push(n.d); ids.push(id);
    });
    for (let i = 1; i < ids.length - 1; i++) S[ids[i]!]!.links.push([ids[i - 1]!, ids[i + 1]!]);
    rows.set(s, { ids, ds });
  }
  // Через общий узел профиль идёт без перелома: пары улиц, продолжающих друг друга.
  const tips: { node: number; next: number; x: number; z: number }[] = [];
  for (const { ids } of rows.values()) for (const [a, b] of [[ids[0]!, ids[1]!], [ids[ids.length - 1]!, ids[ids.length - 2]!]] as const) { const l = Math.hypot(S[b]!.x - S[a]!.x, S[b]!.z - S[a]!.z) || 1; tips.push({ node: a, next: b, x: (S[b]!.x - S[a]!.x) / l, z: (S[b]!.z - S[a]!.z) / l }); }
  for (const p of tips) for (const q of tips) if (p.next < q.next && p.node === q.node && p.x * q.x + p.z * q.z < -0.7) S[p.node]!.links.push([p.next, q.next]);
  for (const n of needs) {
    const r = rows.get(n.s)!;
    r.ds.forEach((d, i) => { if (Math.abs(d - n.at) > n.reach + STEP / 2) return; const q = S[r.ids[i]!]!; const less = LONG[n.s.id] ? 0.5 : 0; if (n.v < 0) q.hi = Math.min(q.hi, q.g - DEEP + less); else q.lo = Math.max(q.lo, q.g + HIGH - less); });
  }
  // Упругая балка на мягком основании: чем слабее основание, тем длиннее и положе въезды.
  const extra = new Map<number, number>();
  for (const [s, { ids }] of rows) if (LONG[s.id]) for (const i of ids) extra.set(i, LONG[s.id]!);
  const far = S.map((q, i) => (q.lo > -Infinity ? -50 : q.hi < Infinity ? 0 : Infinity) - (extra.get(i) ?? 0)), queue = far.flatMap((d, i) => (d <= 0 ? [i] : [])), beside: number[][] = S.map(() => []);
  for (const { ids } of rows.values()) for (let i = 1; i < ids.length; i++) { beside[ids[i]!]!.push(ids[i - 1]!); beside[ids[i - 1]!]!.push(ids[i]!); }
  for (let i = 0; i < queue.length; i++) for (const k of beside[queue[i]!]!) { const d = far[queue[i]!]! + Math.hypot(S[k]!.x - S[queue[i]!]!.x, S[k]!.z - S[queue[i]!]!.z); if (d < far[k]! - 1e-6) { far[k] = d; queue.push(k); } }
  const hard = new Set<number>();
  for (const [id, i] of nodes) if (outside.has(id)) hard.add(i);
  S.forEach((q, i) => { if (far[i]! > RAMP) q.pin = true; });
  // На развилке въезд ждёт, пока соседняя улица не отойдёт в сторону: иначе она начинается со ступеньки.
  for (const [s, { ids, ds }] of rows) if (FORK.has(s.id)) for (const o of near.query(s.box)) if (o !== s && !set.has(o)) for (const n of s.nodes) if (o.nodes.some((m) => m.id === n.id)) {
    const at = n.t * lineLength(s.line);
    ids.forEach((i, k) => { if (Math.abs(ds[k]! - at) < 45 && toLine(o.line, S[i]!.x, S[i]!.z) < (s.width + o.width) / 2 + 0.6) S[i]!.pin = true; });
  }
  solve(S);
  // Съезд, который идёт вплотную к насыпи, поднимается вместе с ней: иначе он упирается в её стенку.
  const joined: number[] = [], away = new Float64Array(S.length).fill(Infinity);
  for (const [s, { ids }] of rows) if (BESIDE.has(s.id)) for (const i of ids) {
    const q = S[i]!;
    let best = Infinity;
    for (const [o, r] of rows) if (o.rank < 3 && !BESIDE.has(o.id)) for (let k = 1; k < r.ids.length; k++) {
      const a = S[r.ids[k - 1]!]!, b = S[r.ids[k]!]!, ex = b.x - a.x, ez = b.z - a.z, t = Math.min(1, Math.max(0, ((q.x - a.x) * ex + (q.z - a.z) * ez) / (ex * ex + ez * ez || 1)));
      const off = Math.hypot(a.x + ex * t - q.x, a.z + ez * t - q.z);
      if (off < best && off < (o.width + s.width) / 2 + 0.6) { best = off; q.pin = true; q.fix = Math.max(q.g, a.y + (b.y - a.y) * t); away[i] = 0; joined.push(i); }
    }
  }
  // Дальше от насыпи съезд плавно спускается на землю.
  for (let i = 0; i < joined.length; i++) for (const k of beside[joined[i]!]!) { const d = away[joined[i]!]! + Math.hypot(S[k]!.x - S[joined[i]!]!.x, S[k]!.z - S[joined[i]!]!.z); if (d < away[k]! - 1e-6) { away[k] = d; joined.push(k); } }
  for (const [s, { ids }] of rows) if (BESIDE.has(s.id)) for (const i of ids) if (S[i]!.fix === undefined) S[i]!.pin = hard.has(i) || away[i]! > DOWN;
  if (joined.length) solve(S);
  // ── Куски с полотном ──
  const decks: DeckData[] = [];
  for (const [s, { ids, ds }] of rows) {
    const off = ids.map((i) => S[i]!.y - S[i]!.g), len = lineLength(s.line), n = off.length;
    let a = 0, b = n - 1;
    while (a < n && Math.abs(off[a]!) < 0.03) a++;
    while (b >= 0 && Math.abs(off[b]!) < 0.03) b--;
    if (b < a) continue;
    a = Math.max(0, a - 1); b = Math.min(n - 1, b + 1);
    const p: number[] = [];
    let worst = 0;
    for (let i = a; i <= b; i++) {
      const q = S[ids[i]!]!, end = (i === a && Math.abs(off[i]!) < 0.03) || (i === b && Math.abs(off[i]!) < 0.03);
      p.push(+q.x.toFixed(2), +q.z.toFixed(2), +(end ? q.g : q.y).toFixed(3));
      if (i > a) worst = Math.max(worst, Math.abs(q.y - S[ids[i - 1]!]!.y) / (ds[i]! - ds[i - 1]!));
    }
    // Где над полотном или под ним проходит другая улица, остаются оба этажа.
    const free = needs.filter((q) => q.s === s).map((q): [number, number] => [Math.max(0, q.at - q.reach - ds[a]!), Math.min(ds[b]! - ds[a]!, q.at + q.reach - ds[a]!)]).sort((x, y) => x[0] - y[0]);
    const spans: [number, number][] = [], piers: number[] = [];
    for (const f of free) {
      const last = spans[spans.length - 1], up = off[ds.findIndex((d) => d - ds[a]! >= f[0])]! > 0;
      if (last && f[0] - last[1] < (up ? 45 : 14)) { if (up && f[0] - last[1] > 2.5) piers.push(+((f[0] + last[1]) / 2).toFixed(1)); last[1] = Math.max(last[1], f[1]); } else spans.push([...f]);
    }
    const id = decks.length;
    decks.push({ p, w: s.width, free: spans.map(([u, v]) => [+u.toFixed(1), +v.toFixed(1)]), piers, name: s.name });
    const cut = (t0: number, t1: number, deck: number, tag: string): Street => {
      const line = slice(s.line, t0, t1), nn = s.nodes.filter((q) => q.t >= t0 - 1e-9 && q.t <= t1 + 1e-9).map((q) => ({ ...q, t: (q.t - t0) / (t1 - t0) }));
      if (t0 > 0) nn.push({ t: 0, id: `${s.id}:d0` });
      if (t1 < 1) nn.push({ t: 1, id: `${s.id}:d1` });
      return { ...s, line, box: boxOf(line), nodes: nn, levels: undefined, deck: deck < 0 ? undefined : deck, tag };
    };
    const t0 = ds[a]! / len, t1 = ds[b]! / len, parts = [cut(t0 < 1e-6 ? 0 : t0, t1 > 1 - 1e-6 ? 1 : t1, id, 'd')];
    if (t0 > 1e-6) { parts.push(cut(0, t0, -1, 'a')); parts[1]!.nodes = parts[1]!.nodes.map((q) => (q.id === `${s.id}:d1` ? { ...q, id: `${s.id}:d0` } : q)); }
    if (t1 < 1 - 1e-6) { const q = cut(t1, 1, -1, 'b'); q.nodes = q.nodes.map((k) => (k.id === `${s.id}:d0` ? { ...k, id: `${s.id}:d1` } : k)); parts.push(q); }
    streets.splice(streets.indexOf(s), 1, ...parts);
    log(`полотно ${id} ${s.name || 'съезд'} (${s.id}): ${(ds[b]! - ds[a]!).toFixed(0)} м из ${len.toFixed(0)}, от ${Math.min(...off).toFixed(1)} до ${Math.max(...off).toFixed(1)} м, уклон до ${(worst * 100).toFixed(1)}%, два этажа ${spans.map(([u, v]) => `${u.toFixed(0)}–${v.toFixed(0)}`).join(', ') || 'нет'}`);
  }
  return decks;
}

/** Полотно в плане. solid — только там, где земли под ним или над ним не остаётся: этот кусок из неё вырезан. */
export function footprint(d: DeckData, extra: number, solid: boolean): Paths {
  const line: Pt[] = [];
  for (let i = 0; i < d.p.length; i += 3) line.push([d.p[i]!, d.p[i + 1]!]);
  const len = lineLength(line), out: Paths = [];
  let from = 0;
  for (const [a, b] of [...(solid ? d.free : []), [len, len]] as [number, number][]) { if (a - from > 0.3) out.push(...buffer([toPath(slice(line, from / len, a / len))], d.w / 2 + extra, false)); from = b; }
  return out;
}

/** Самая гладкая линия при заданных пределах: в каждой связной группе решаем точно, нарушенные пределы становятся опорами. */
function solve(S: Station[]): void {
  const root = S.map((_, i) => i), find = (i: number): number => { while (root[i] !== i) i = root[i] = root[root[i]!]!; return i; };
  S.forEach((q, i) => { for (const [a, b] of q.links) { root[find(a)] = find(i); root[find(b)] = find(i); } });
  const groups = new Map<number, number[]>();
  S.forEach((_, i) => { const r = find(i); (groups.get(r) ?? groups.set(r, []).get(r)!).push(i); });
  for (const list of groups.values()) {
    // Если над улицей нет эстакад, она не должна вспучиваться перед спуском, и наоборот.
    const low = list.some((i) => S[i]!.hi < Infinity), high = list.some((i) => S[i]!.lo > -Infinity);
    for (const i of list) { const q = S[i]!; if (low && !high) q.hi = Math.min(q.hi, q.g); if (high && !low) q.lo = Math.max(q.lo, q.g); }
    const SOFT = low && high ? 1.2e-5 : 1e-7;
    const at = new Map(list.map((i, k) => [i, k])), n = list.length, A = new Float64Array(n * n), f = new Float64Array(n), held = new Int8Array(n);
    list.forEach((i, k) => {
      A[k * n + k]! += SOFT; f[k]! += SOFT * S[i]!.g;
      for (const [a, b] of S[i]!.links) { const e: [number, number][] = [[at.get(a)!, 1], [k, -2], [at.get(b)!, 1]]; for (const [p, u] of e) for (const [q, v] of e) A[p * n + q]! += u * v; }
    });
    const bound = (k: number): number => { const q = S[list[k]!]!; return held[k] === 1 ? q.hi : held[k] === -1 ? q.lo : q.fix ?? q.g; };
    list.forEach((i, k) => { if (S[i]!.pin) held[k] = 2; });
    for (let round = 0; round < 80; round++) {
      const M = A.slice(), y = f.slice();
      for (let k = 0; k < n; k++) if (held[k]) { const v = bound(k); for (let i = 0; i < n; i++) { y[i]! -= M[i * n + k]! * v; M[i * n + k] = 0; M[k * n + i] = 0; } M[k * n + k] = 1; }
      for (let k = 0; k < n; k++) if (held[k]) y[k] = bound(k);
      for (let c = 0; c < n; c++) for (let i = c + 1; i < n; i++) { const m = M[i * n + c]! / M[c * n + c]!; if (m) { for (let k = c; k < n; k++) M[i * n + k]! -= m * M[c * n + k]!; y[i]! -= m * y[c]!; } }
      for (let i = n - 1; i >= 0; i--) { let v = y[i]!; for (let k = i + 1; k < n; k++) v -= M[i * n + k]! * y[k]!; y[i] = v / M[i * n + i]!; }
      let changed = 0;
      for (let k = 0; k < n; k++) {
        const q = S[list[k]!]!;
        if (held[k] === 0) { if (y[k]! > q.hi + 1e-4) { held[k] = 1; changed++; } else if (y[k]! < q.lo - 1e-4) { held[k] = -1; changed++; } }
        else if (held[k] !== 2) { let r = -f[k]!; for (let i = 0; i < n; i++) r += A[k * n + i]! * y[i]!; if (held[k]! * r > 1e-9) { held[k] = 0; changed++; } }
      }
      for (let k = 0; k < n; k++) { const q = S[list[k]!]!; q.y = Math.min(q.hi, Math.max(q.lo, y[k]!)); if (q.pin) q.y = q.fix ?? q.g; }
      if (!changed) break;
    }
  }
}

/** Пересечения двух линий: место на каждой и синус угла. */
function cross(a: readonly Pt[], b: readonly Pt[]): [number, number, number][] {
  const out: [number, number, number][] = [];
  for (let i = 1, sa = 0; i < a.length; i++) {
    const [ax, az] = a[i - 1]!, ux = a[i]![0] - ax, uz = a[i]![1] - az, ul = Math.hypot(ux, uz);
    for (let k = 1, sb = 0; k < b.length; k++) {
      const [bx, bz] = b[k - 1]!, vx = b[k]![0] - bx, vz = b[k]![1] - bz, vl = Math.hypot(vx, vz), c = ux * vz - uz * vx;
      if (Math.abs(c) > 1e-9) { const t = ((bx - ax) * vz - (bz - az) * vx) / c, q = ((bx - ax) * uz - (bz - az) * ux) / c; if (t >= 0 && t <= 1 && q >= 0 && q <= 1) out.push([sa + t * ul, sb + q * vl, Math.abs(c) / (ul * vl || 1)]); }
      sb += vl;
    }
    sa += ul;
  }
  return out;
}
