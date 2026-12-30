import { STREET_CELL, type City } from './city';
import type { Net } from './net';
import { emptySpot, Router, type Spot } from './route';

/** Известные места: название, оно же в родительном падеже, координаты по OpenStreetMap. Только общественные здания, без торговых марок. */
const LANDMARKS: readonly (readonly [name: string, of: string, x: number, z: number])[] = [
  ['Вознесенский собор', 'Вознесенского собора', 821, 357],
  ['Никольский собор', 'Никольского собора', -1210, 1511],
  ['Театр оперы и балета', 'Театра оперы и балета', 231, 1481],
  ['Театр Лермонтова', 'Театра Лермонтова', 87, 2090],
  ['Уйгурский театр', 'Уйгурского театра', -563, 1199],
  ['ТЮЗ', 'ТЮЗа', -116, -450],
  ['Театр кукол', 'Театра кукол', 763, 77],
  ['Дворец Республики', 'Дворца Республики', 1331, 2084],
  ['Гостиница «Казахстан»', 'гостиницы «Казахстан»', 1195, 1923],
  ['Канатка на Кок-Тобе', 'канатки на Кок-Тобе', 1300, 2182],
  ['Дворец школьников', 'Дворца школьников', 1302, 2703],
  ['Центральный музей', 'Центрального музея', 629, 2901],
  ['Музей Кастеева', 'Музея Кастеева', -1890, 2928],
  ['Музей Алматы', 'Музея Алматы', -562, 1478],
  ['Музей народных инструментов', 'Музея народных инструментов', 1125, 281],
  ['Национальная библиотека', 'Национальной библиотеки', 12, 2283],
  ['Академия наук', 'Академии наук', 824, 1791],
  ['Консерватория', 'консерватории', -11, 1175],
  ['Филармония', 'филармонии', 1194, 614],
  ['Дом Дружбы', 'Дома Дружбы', 601, 1950],
  ['Акимат', 'акимата', 221, 2855],
  ['Центральный стадион', 'Центрального стадиона', -1529, 2621],
  ['КазНУ', 'КазНУ', -1554, 4158],
  ['Дворец студентов', 'Дворца студентов', -1553, 4081],
  ['Политех', 'Политеха', -1003, 2968],
  ['Энергоинститут', 'Энергоинститута', -934, 3028],
  ['Медуниверситет', 'Медуниверситета', -745, 928],
  ['Академия спорта', 'Академии спорта', -1353, 2248],
  ['Роддом № 1', 'роддома № 1', -740, 1009],
  ['Больница скорой помощи', 'Больницы скорой помощи', -1117, 803],
  ['Детская поликлиника № 1', 'детской поликлиники № 1', -808, 129],
  ['Гимназия № 25', 'гимназии № 25', -432, 1510],
  ['Торговый центр на Розыбакиева', 'торгового центра на Розыбакиева', -4060, 6640],
  ['Торговый центр на Сейфуллина', 'торгового центра на Сейфуллина', -550, 3136],
  ['Торговый центр у Аль-Фараби', 'торгового центра у Аль-Фараби', 1286, 3752],
  ['Торговый центр на Сатпаева', 'торгового центра на Сатпаева', -5150, 3190],
  ['Зелёный базар', 'Зелёного базара', 960, -262],
  ['Казахский драмтеатр', 'Казахского драмтеатра', -2033, 2316],
  ['Цирк', 'цирка', -2087, 2500],
  ['Дворец спорта', 'Дворца спорта', -1342, 2390],
  ['Ботанический сад', 'Ботанического сада', -2420, 3962],
  ['Арки выставочного центра', 'арок выставочного центра', -3004, 4090],
  ['Музей искусств', 'Музея искусств', 459, 3826],
];

const WALK_CELL = 40;
const KIND = /^(улица|проспект|бульвар|переулок|набережная|площадь|микрорайон)\s+|\s+(улица|проспект|бульвар|переулок|набережная|көшесі)$/i;
/** «проспект Абая» → «Абая», «Кашгарская улица» → «Кашгарская». */
export const shortStreet = (name: string): string => name.replace(KIND, '').replace(/ батыра$/, ' Батыра').replace(/ би$/, ' Би').replace(/^Абылай Хана$/, 'Абылай хана').replace(/^([а-я])/, (c) => c.toUpperCase());
/** «выше Абая», «по Достыку»: большинство улиц уже в родительном падеже. */
export function ofStreet(name: string, along = false): string {
  const s = shortStreet(name);
  if (s === 'Достык') return along ? 'Достыку' : 'Достыка';
  return s.replace(/(ск|н|в)ая( |$)/, '$1ой$2');
}

/** Где забирают и высаживают. */
export interface Stop extends Spot {
  /** Место машины у правого края дороги. */
  x: number; z: number; yaw: number;
  /** Место пассажира на тротуаре. */
  px: number; pz: number;
  /** Тротуар рядом, −1 во дворе. */
  walk: number;
  yard: boolean;
  /** «Назарбаева, выше Абая» и «до Назарбаева, выше Абая». */
  title: string;
  of: string;
}

/** Адреса и остановки: где может стоять пассажир и как это место называют. */
export class Places {
  readonly router: Router;
  private readonly city: City;
  private readonly net: Net;
  /** Тротуары по клеткам WALK_CELL с запасом 8 м. */
  private readonly walks = new Map<number, number[]>();
  private readonly at: number[][];
  private readonly spot = emptySpot();
  private readonly p = { x: 0, z: 0, tx: 0, tz: 0 };
  private readonly known = new Map<number, Stop | null>();

  constructor(city: City, net: Net) {
    this.city = city; this.net = net;
    this.router = new Router(city.files.index.graph, city.streets, STREET_CELL);
    net.data.walks.forEach((w, i) => {
      if (w.cross) return;
      let x0 = Infinity, x1 = -Infinity, z0 = Infinity, z1 = -Infinity;
      for (let k = 0; k < w.p.length; k += 2) { x0 = Math.min(x0, w.p[k]!); x1 = Math.max(x1, w.p[k]!); z0 = Math.min(z0, w.p[k + 1]!); z1 = Math.max(z1, w.p[k + 1]!); }
      const c = (v: number) => Math.floor(v / WALK_CELL);
      for (let cz = c(z0 - 8); cz <= c(z1 + 8); cz++) for (let cx = c(x0 - 8); cx <= c(x1 + 8); cx++) { const key = (cx + 512) * 1024 + cz + 512, q = this.walks.get(key); if (q) q.push(i); else this.walks.set(key, [i]); }
    });
    this.at = Array.from({ length: this.router.degree.length }, () => []);
    this.router.edges.forEach((e, i) => { this.at[e.a]!.push(i); this.at[e.b]!.push(i); });
  }

  /** Ближайшая точка тротуара не дальше r, r до 8 м. */
  walkNear(x: number, z: number, r: number, out: { x: number; z: number }): number {
    const { net, p } = this;
    let best = r, id = -1;
    for (const i of this.walks.get((Math.floor(x / WALK_CELL) + 512) * 1024 + Math.floor(z / WALK_CELL) + 512) ?? []) {
      const w = net.walkPaths[i]!;
      for (let s = Math.min(1, w.len / 2); s < w.len; s += 1) { w.at(s, p); const d = Math.hypot(p.x - x, p.z - z); if (d < best) { best = d; id = i; out.x = p.x; out.z = p.z; } }
    }
    return id;
  }

  /** Остановка на улице. null, если встать здесь негде. */
  make(edge: number, s: number, dir: 1 | -1): Stop | null {
    const { router, p } = this, e = router.edges[edge]!, len = router.len[edge]!;
    if (!router.core[e.a] || !router.core[e.b] || (e.oneway && dir < 0)) return null;
    if (s < (router.degree[e.a]! > 2 ? 13 : 0) || len - s < (router.degree[e.b]! > 2 ? 13 : 0)) return null;
    router.point(edge, s, p);
    // В тоннеле и на мосту не останавливаются.
    if (!this.city.inside(p.x, p.z, 45) || this.city.decks.aligned(p.x, p.z, p.tx, p.tz)) return null;
    const tx = p.tx * dir, tz = p.tz * dir, rx = -tz, rz = tx, yard = e.rank === 4;
    const lane = Math.max(0, e.width / 2 - 1.5), kerb = e.width / 2 + 0.75;
    const stop: Stop = { edge, s, dir, off: 0, x: p.x + rx * lane, z: p.z + rz * lane, yaw: Math.atan2(tx, tz), px: p.x + rx * kerb, pz: p.z + rz * kerb, walk: -1, yard, title: '', of: '' };
    const near = { x: 0, z: 0 }, side = { x: p.x, z: p.z };
    stop.walk = this.walkNear(stop.px, stop.pz, yard ? 4 : 7, near);
    if (stop.walk >= 0 && (near.x - side.x) * rx + (near.z - side.z) * rz > e.width / 2 - 0.4) { stop.px = near.x; stop.pz = near.z; } else if (!yard) return null; else stop.walk = -1;
    this.name(stop);
    return stop;
  }

  /** Ближайшая поперечная улица вдоль той же улицы. */
  private cross(edge: number, s: number): { name: string; d: number; node: number } | null {
    const { router, at } = this, e0 = router.edges[edge]!, own = shortStreet(e0.name);
    let best: { name: string; d: number; node: number } | null = null;
    for (const start of [0, 1]) {
      let id = edge, node = start ? e0.b : e0.a, d = start ? router.len[edge]! - s : s;
      for (let k = 0; k < 24 && d < 230 && d < (best?.d ?? Infinity); k++) {
        const side = at[node]!.map((i) => router.edges[i]!).find((e) => e.name && e.rank < 4 && shortStreet(e.name) !== own);
        if (side) { best = { name: side.name, d, node }; break; }
        const next = at[node]!.find((i) => i !== id && shortStreet(router.edges[i]!.name) === own && own !== '');
        if (next === undefined) break;
        d += router.len[next]!; id = next;
        node = router.edges[next]!.a === node ? router.edges[next]!.b : router.edges[next]!.a;
      }
    }
    return best;
  }

  private name(t: Stop): void {
    const e = this.router.edges[t.edge]!, { nodes } = this.city.files.index.graph;
    if (!e.name) {
      // Двор называют по ближайшей улице.
      const near = this.router.snap(t.x, t.z, null, this.spot, (q) => q.name !== '' && q.rank < 4) ? this.router.edges[this.spot.edge]!.name : '';
      t.title = near ? `Двор у ${ofStreet(near)}` : 'Двор';
      t.of = near ? `двора у ${ofStreet(near)}` : 'двора';
      return;
    }
    const own = shortStreet(e.name), c = this.cross(t.edge, t.s);
    let tail = '';
    if (c) {
      const dz = t.z - nodes[c.node * 2 + 1]!, up = Math.abs(Math.cos(t.yaw)) > 0.75;
      tail = c.d < 50 ? `, угол ${ofStreet(c.name)}` : up ? `, ${dz > 0 ? 'выше' : 'ниже'} ${ofStreet(c.name)}` : `, у ${ofStreet(c.name)}`;
    }
    t.title = own + tail; t.of = ofStreet(e.name) + tail;
  }

  /** Случайная остановка на расстоянии от r0 до r1. На улице или, если yard, во дворе. */
  random(rnd: () => number, x: number, z: number, r0: number, r1: number, yard = false): Stop | null {
    const a = rnd() * Math.PI * 2, r = r0 + (r1 - r0) * rnd(), { router, spot } = this;
    if (!router.snap(x + Math.sin(a) * r, z + Math.cos(a) * r, a, spot, (e) => (yard ? e.rank === 4 && !e.name : e.rank > 0 && e.rank < 4 && e.name !== '')) || spot.off > 90) return null;
    const len = router.len[spot.edge]!, stop = this.make(spot.edge, Math.min(len - 14, Math.max(14, spot.s)), spot.dir);
    return stop && Math.hypot(stop.x - x, stop.z - z) > r0 * 0.7 ? stop : null;
  }

  /** Известное место на расстоянии от r0 до r1. */
  landmark(rnd: () => number, x: number, z: number, r0: number, r1: number): Stop | null {
    const i = Math.floor(rnd() * LANDMARKS.length), [, , lx, lz] = LANDMARKS[i]!, d = Math.hypot(lx - x, lz - z);
    return d < r0 || d > r1 ? null : this.famous(i);
  }
  get landmarks(): number { return LANDMARKS.length; }
  famous(i: number): Stop | null {
    let stop = this.known.get(i);
    if (stop === undefined) {
      const [title, of, x, z] = LANDMARKS[i]!;
      let best = 300;
      stop = null;
      // Все места на улицах вокруг здания: берём ближайшее, где можно встать.
      for (const [id, e] of this.router.edges.entries()) {
        if (e.rank > 3 || Math.abs(e.line[0]! - x) > 700 || Math.abs(e.line[1]! - z) > 700) continue;
        for (let s = 14; s < this.router.len[id]! - 13; s += 12) {
          this.router.point(id, s, this.p);
          if (Math.hypot(this.p.x - x, this.p.z - z) > best) continue;
          for (const dir of [1, -1] as const) { const t = this.make(id, s, dir), d = t ? Math.hypot(t.px - x, t.pz - z) : Infinity; if (t && d < best) { best = d; stop = t; } }
        }
      }
      if (stop) { stop.title = title; stop.of = of; }
      this.known.set(i, stop);
    }
    return stop;
  }
}
