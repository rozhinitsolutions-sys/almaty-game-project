// Этажность домов, у которых она в данных не указана: как у похожих домов рядом.
// Проверено на домах с известной этажностью: средняя ошибка 1,6 этажа против 2,3 при оценке только по типу и площади.
import { QUANT } from '../src/world/format.ts';
import { Near } from './geo.ts';
import { draft, type Draft } from './houses.ts';
import type { Row } from './map-source.ts';

/** На сколько метров, во сколько раз по площади и на сколько метров по толщине ещё похоже; штраф за другое назначение. */
const PLACE = 100, SIZE = 0.2, DEPTH = 1.2, KIND = 2, REACH = 700;
/** Башен в городе единицы: выше этого без данных дом не бывает. */
const TOP = 14;
export interface Mark { d: Draft; y: number; s: number; t: number }
export interface FloorStats { exact: number; height: number; near: number; kind: number }

export function markOf(d: Draft): Mark {
  let round = 0;
  for (const p of d.polys) for (let i = 0; i < p.length; i++) { const q = p[i]!, r = p[(i + 1) % p.length]!; round += Math.hypot(q.X - r.X, q.Y - r.Y) / QUANT; }
  return { d, y: d.floors, s: Math.log(d.size), t: (2 * d.size) / round };
}
/** Части одного комплекса не голосуют: иначе башня из десяти частей перевесит весь квартал. */
export const votes = (d: Draft): boolean => !!(d.row.floors || d.row.height) && d.row.of === undefined && !d.garage && !d.canopy && d.size >= 190;
/** Взвешенная медиана этажности похожих домов рядом. 0, если сравнить не с чем. homes: доля жилых среди них. */
export function estimate(f: Mark, known: Near<Mark>): { floors: number; homes: number } {
  const list: [number, number][] = [];
  let sum = 0, homes = 0;
  for (const k of known.query({ x0: f.d.cx, z0: f.d.cz, x1: f.d.cx, z1: f.d.cz }, REACH)) {
    if (k.d.row === f.d.row) continue;
    const w = Math.exp(-Math.hypot(k.d.cx - f.d.cx, k.d.cz - f.d.cz) / PLACE - ((k.s - f.s) / SIZE) ** 2 - ((k.t - f.t) / DEPTH) ** 2 - (k.d.homes !== f.d.homes ? KIND : 0));
    if (w < 1e-9) continue;
    list.push([k.y, w]); sum += w; if (k.d.homes) homes += w;
  }
  if (list.length < 3) return { floors: 0, homes: 0 };
  list.sort((a, b) => a[0] - b[0]);
  let s = 0;
  for (const [y, w] of list) if ((s += w) >= sum / 2) return { floors: Math.min(TOP, y), homes: homes / sum };
  return { floors: 0, homes: 0 };
}

/** Дописывает в строки guess (этажи) и like (жилой по соседям). Возвращает, сколько домов с какой этажностью. */
export function guessFloors(rows: readonly Row[]): FloorStats {
  const known = new Near<Mark>(200), blank: Mark[] = [], stats: FloorStats = { exact: 0, height: 0, near: 0, kind: 0 };
  for (const b of rows) {
    const d = draft(b);
    if (!d) continue;
    if (b.floors) stats.exact++; else if (b.height) stats.height++; else stats.kind++;
    if (votes(d)) known.add({ x0: d.cx, z0: d.cz, x1: d.cx, z1: d.cz }, markOf(d));
    else if (!b.floors && !b.height && !d.garage && !d.canopy && d.size >= 190 && b.class !== 'house' && b.class !== 'detached') blank.push(markOf(d));
  }
  for (const f of blank) {
    const { floors, homes } = estimate(f, known);
    if (!floors) continue;
    f.d.row.guess = floors;
    if (!f.d.row.class && floors >= 3 && homes > 0.5) f.d.row.like = true;
    stats.near++; stats.kind--;
  }
  return stats;
}
