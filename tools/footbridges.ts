// Надземные переходы над улицами: где пролёт, куда спускаются лестницы, где опоры.
import { FOOT, type FootData } from '../src/world/footbridges.ts';
import { along, buffer, lineLength, slice, toPath, type Paths, type Pt } from './geo.ts';
import { inZone } from './decks.ts';
import type { Street } from './map-source.ts';

/** Просвет над улицей вместе с пролётом, м. */
const OVER = 5.8;
/** Дорожки, которые в OSM подняты вместе с эстакадой: тротуары Толе би, Тимирязева и Абая. Отдельного моста там нет. */
const BESIDE = new Set(['21747', '47209', '44096', '69977']);
interface Raw { id: string | number; class?: string; levels?: [number, number?, number?][]; connectors: [string | number, number][]; box: { x0: number; z0: number; x1: number; z1: number } }
const PATH = /^(footway|path|pedestrian|cycleway)$/, BIG = /^(motorway|trunk|primary|secondary|tertiary)$/;

export interface Found { list: { line: Pt[]; span: [number, number] }[]; /** Куски дорожек, ставшие мостами: их нет на земле. */ taken: Map<string, [number, number]> }
/** Ищет переходы: дорожка на верхнем слое пересекает большую улицу на земле. */
export function findFootbridges(rows: readonly Raw[], lineOf: (r: never) => Pt[], inside: (r: Raw) => boolean): Found {
  const list: Found['list'] = [], taken: Found['taken'] = new Map(), roads = rows.filter((r) => BIG.test(r.class ?? '')), stairs = rows.filter((r) => r.class === 'steps');
  const L = (r: Raw): Pt[] => lineOf(r as never);
  for (const r of rows) {
    const up = r.levels?.find((l) => l[0] > 0);
    if (!up || !PATH.test(r.class ?? '') || BESIDE.has(String(r.id)) || !inside(r)) continue;
    const full = L(r), a = up[1] ?? 0, b = up[2] ?? 1, line = (a === 0 && b === 1 ? full : slice(full, a, b)).filter((q, i, o) => !i || Math.hypot(q[0] - o[i - 1]![0], q[1] - o[i - 1]![1]) > 0.05), len = lineLength(line);
    const mid = along(line, len / 2);
    // В узле эстакады это её тротуар, а не отдельный мост.
    if (len < 18 || len > 130 || inZone(mid.x, mid.z)) continue;
    if (!roads.some((o) => o.box.x0 <= r.box.x1 && o.box.x1 >= r.box.x0 && o.box.z0 <= r.box.z1 && o.box.z1 >= r.box.z0 && !o.levels?.some((l) => l[0] !== 0) && meets(line, L(o)))) continue;
    // Лестница из данных, если она есть у этого конца. Иначе прямо по ходу моста.
    const down = (end: 0 | 1): Pt[] => {
      const q = end ? line : [...line].reverse(), tip = q[q.length - 1]!, back = q[q.length - 2]!, l = Math.hypot(tip[0] - back[0], tip[1] - back[1]), d: Pt = [(tip[0] - back[0]) / l, (tip[1] - back[1]) / l];
      for (const s of stairs) {
        if (Math.abs(s.box.x0 - tip[0]) > 90 || Math.abs(s.box.z0 - tip[1]) > 90) continue;
        let w = L(s);
        const n = lineLength(w), far = Math.hypot(w[w.length - 1]![0] - tip[0], w[w.length - 1]![1] - tip[1]), close = Math.hypot(w[0]![0] - tip[0], w[0]![1] - tip[1]);
        if (Math.min(far, close) > 0.6 || n < 8) continue;
        if (far < close) w = [...w].reverse();
        if (n > 34) w = slice(w, 0, 16 / n);
        let bend = 1, px = d[0], pz = d[1];
        for (let i = 1; i < w.length; i++) { const ex = w[i]![0] - w[i - 1]![0], ez = w[i]![1] - w[i - 1]![1], k = Math.hypot(ex, ez) || 1; bend = Math.min(bend, (ex * px + ez * pz) / k); px = ex / k; pz = ez / k; }
        if (bend < -0.35) continue;
        taken.set(String(s.id), [0, 1]);
        return w.slice(1);
      }
      return [[tip[0] + d[0] * 13, tip[1] + d[1] * 13]];
    };
    const tail = down(1), head = down(0).reverse();
    taken.set(String(r.id), [a, b]);
    list.push({ line: [...head, ...line, ...tail], span: [head.length, head.length + line.length - 1] });
  }
  return { list, taken };
}
function meets(a: readonly Pt[], b: readonly Pt[]): boolean {
  for (let i = 1; i < a.length; i++) for (let k = 1; k < b.length; k++) {
    const [ax, az] = a[i - 1]!, ux = a[i]![0] - ax, uz = a[i]![1] - az, [bx, bz] = b[k - 1]!, vx = b[k]![0] - bx, vz = b[k]![1] - bz, c = ux * vz - uz * vx;
    if (Math.abs(c) < 1e-9) continue;
    const t = ((bx - ax) * vz - (bz - az) * vx) / c, q = ((bx - ax) * uz - (bz - az) * ux) / c;
    if (t > 0 && t < 1 && q > 0 && q < 1) return true;
  }
  return false;
}

/** Высоты и опоры. Пролёт ровный, лестница спускается равномерно после площадки. */
export function layFootbridges(found: Found, streets: readonly Street[], H: (x: number, z: number) => number, house: (x: number, z: number) => boolean, log: (...a: unknown[]) => void): FootData[] {
  const out: FootData[] = [];
  /** Сколько метров до края ближайшей проезжей части, внутри меньше нуля. */
  const free = (x: number, z: number): number => {
    let best = 99;
    for (const s of streets) {
      if (s.rank > 3 || x < s.box.x0 - 20 || x > s.box.x1 + 20 || z < s.box.z0 - 20 || z > s.box.z1 + 20) continue;
      for (let i = 1; i < s.line.length; i++) { const [ax, az] = s.line[i - 1]!, ex = s.line[i]![0] - ax, ez = s.line[i]![1] - az, t = Math.max(0, Math.min(1, ((x - ax) * ex + (z - az) * ez) / (ex * ex + ez * ez || 1))); best = Math.min(best, Math.hypot(x - ax - ex * t, z - az - ez * t) - s.width / 2); }
    }
    return best;
  };
  for (const { line, span } of found.list) {
    const deck = line.slice(span[0], span[1] + 1), len = lineLength(deck);
    const g = (d: number): number => { const q = along(deck, d); return H(q.x, q.z); };
    let y0 = g(0) + OVER, y1 = g(len) + OVER, lack = 0;
    for (let d = 0; d <= len; d += 2) lack = Math.max(lack, g(d) + OVER - (y0 + ((y1 - y0) * d) / len));
    y0 += lack; y1 += lack;
    /** Лестница от края пролёта вниз: площадка 1,6 м, дальше ровный спуск. */
    const flight = (pts: Pt[], y: number): number[] => {
      const n = lineLength(pts), end = pts[pts.length - 1]!, foot = H(end[0], end[1]) + 0.1, land = 1.6, o: number[] = [];
      const put = (d: number): void => { const q = along(pts, d); o.push(+q.x.toFixed(2), +q.z.toFixed(2), +(d <= land ? y : y + ((foot - y) * (d - land)) / (n - land)).toFixed(3)); };
      const stops = [land]; let s = 0;
      for (let i = 1; i < pts.length; i++) { s += Math.hypot(pts[i]![0] - pts[i - 1]![0], pts[i]![1] - pts[i - 1]![1]); if (Math.abs(s - land) > 0.8 && s > 0.5) stops.push(Math.min(s, n)); }
      stops.sort((a, b) => a - b).forEach(put);
      return o;
    };
    const stretch = (pts: Pt[], y: number): Pt[] => { // Слишком крутую лестницу удлиняем.
      const need = 1.6 + (y - H(pts[pts.length - 1]![0], pts[pts.length - 1]![1])) / 0.62, n = lineLength(pts);
      if (n >= need) return pts;
      const a = pts[pts.length - 2]!, b = pts[pts.length - 1]!, l = Math.hypot(b[0] - a[0], b[1] - a[1]), k = (need - n) / l;
      return [...pts.slice(0, -1), [b[0] + (b[0] - a[0]) * k, b[1] + (b[1] - a[1]) * k]];
    };
    /** Лестница не должна спускаться на проезжую часть или в дом: тогда поворачиваем её вбок. */
    const clear = (pts: Pt[], y: number): Pt[] => {
      const hits = (w: Pt[]): number => { let n = 0; for (let d = 3; d < lineLength(w); d++) { const q = along(w, d); if (free(q.x, q.z) < 0.8 || house(q.x, q.z)) n++; } return n; };
      const a = pts[0]!, b = pts[1]!, l = Math.hypot(b[0] - a[0], b[1] - a[1]), dx = (b[0] - a[0]) / l, dz = (b[1] - a[1]) / l;
      let best = stretch(pts, y), least = hits(best);
      for (const [ux, uz] of [[dz, -dx], [-dz, dx]] as const) { if (!least) break; const w = stretch([a, [a[0] + dx * 1.7, a[1] + dz * 1.7], [a[0] + dx * 1.7 + ux * 12, a[1] + dz * 1.7 + uz * 12]], y), n = hits(w); if (n < least) { best = w; least = n; } }
      return best;
    };
    const headLine = clear([...line.slice(0, span[0] + 1)].reverse(), y0), tailLine = clear(line.slice(span[1]), y1);
    const three = (a: number[]): number[][] => { const o: number[][] = []; for (let i = 0; i < a.length; i += 3) o.push(a.slice(i, i + 3)); return o; };
    const head = three(flight(headLine, y0)).reverse(), tail = three(flight(tailLine, y1));
    let s = 0;
    const mid = deck.map((q, i) => { if (i) s += Math.hypot(q[0] - deck[i - 1]![0], q[1] - deck[i - 1]![1]); return [+q[0].toFixed(2), +q[1].toFixed(2), +(y0 + ((y1 - y0) * s) / len).toFixed(3)]; });
    // Опоры: у обоих концов и на разделительных полосах, но не на проезжей части.
    const piers: number[] = [], room: { d: number; f: number }[] = [];
    for (let d = 0.8; d <= len - 0.7; d += 0.8) { const q = along(deck, d); room.push({ d, f: free(q.x, q.z) }); }
    let last = -99, bad = 0;
    room.forEach(({ d, f }, i) => {
      const peak = f > 0.55 && f >= (room[i - 1]?.f ?? 0) - 1e-6 && f > (room[i + 1]?.f ?? 0), edge = i === 0 || i === room.length - 1;
      if (!(edge ? f > 0.5 : peak) || (d - last < 9 && !edge)) return;
      const q = along(deck, d); last = d;
      piers.push(+q.x.toFixed(2), +q.z.toFixed(2), +(H(q.x, q.z) - 0.4).toFixed(2), +(y0 + ((y1 - y0) * d) / len - FOOT.slab + 0.02).toFixed(2));
    });
    for (const w of [headLine, tailLine]) for (let d = 3; d < lineLength(w); d += 1) { const q = along(w, d); if (free(q.x, q.z) < 0.8 || house(q.x, q.z)) bad++; }
    out.push({ p: [...head, ...mid, ...tail].flat(), span: [head.length, head.length + mid.length - 1], piers });
    log(`переход ${out.length - 1} (${deck[0]!.map(Math.round)}): пролёт ${len.toFixed(0)} м, лестницы ${lineLength(headLine).toFixed(0)} и ${lineLength(tailLine).toFixed(0)} м, опор ${piers.length / 4}${bad ? `, лестница мешает улице или дому ${bad} м` : ''}`);
  }
  return out;
}

/** Переход в плане: деревьям и столбам под ним не место. */
export function footPlan(d: FootData, extra: number): Paths {
  const line: Pt[] = [];
  for (let i = 0; i < d.p.length; i += 3) line.push([d.p[i]!, d.p[i + 1]!]);
  return buffer([toPath(line)], FOOT.width / 2 + extra, false);
}
