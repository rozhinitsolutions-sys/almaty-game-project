// Дома: этажность, тип фасада, цвет и форма крыши. Общее для подробной части и окраин.
import { BLD_FLAG, FACADE, QUANT, ROOF } from '../src/world/format.ts';
import { makeRandom } from '../src/world/math.ts';
import { area, clean, intersect, shapes, type Path, type Paths } from './geo.ts';
import { polysOf, type Row } from './map-source.ts';

export interface House { polys: Paths; base: number; bottom: number; top: number; facade: number; floors: number; seed: number; flags: number; roof: number; wall: number; cover: number; cx: number; cz: number }

/** Цвета без ярких тонов: штукатурка, бетон и кирпич выгорают на солнце. */
const WALL: Record<number, readonly number[]> = {
  [FACADE.khrushchevka]: [0xc9bda3, 0xbfb5a2, 0xc6ab8d, 0xb9bbb2, 0xccc3ae, 0xb5a48c, 0xa98f78],
  [FACADE.panel]: [0xbdbab2, 0xb0b5b7, 0xc6bca6, 0xb8aa94, 0xc9c5ba, 0xa9a79f],
  [FACADE.stalinka]: [0xcfb478, 0xd0c19c, 0xc79c70, 0xc6c2b5, 0xbd937b, 0xd6caaf, 0xb8a57f, 0xc8a98a],
  [FACADE.modern]: [0xd2cbbd, 0xa6825f, 0xc3c5c4, 0x99866c, 0xb7a68e, 0x8f7a68, 0xdad5ca],
  [FACADE.glass]: [0x73858d, 0x5f7a87, 0x7d8282, 0x6d7472, 0x566a78],
  [FACADE.house]: [0xd5cdba, 0xa9b6b0, 0xc8b38c, 0xa5745a, 0xd8d3c7, 0xb79f7f, 0x9c8a74, 0xc9c0ae],
  [FACADE.service]: [0xa49d90, 0x99705a, 0xb0aa9d, 0x8d8a82, 0xa88468],
  [FACADE.canopy]: [0xb9bcbd, 0x8f8f8c, 0x9aa3a8],
  [FACADE.public]: [0xcdbf9c, 0xc9c4b6, 0xbfae92, 0xd3cbb9, 0xb8b4aa, 0xc2a688],
  [FACADE.shed]: [0xb4b8b9, 0x9ea6aa, 0xbfb8a8, 0x8e979d, 0xc4c5c1],
};
const COVER: Record<number, readonly number[]> = {
  [FACADE.khrushchevka]: [0x6c6460, 0x6a6864, 0x75594d, 0x5f5d5a], [FACADE.stalinka]: [0x6b453b, 0x576156, 0x6d6862, 0x7a5a4a],
  [FACADE.house]: [0x74433a, 0x55625b, 0x6f6d69, 0x5e473d, 0x4d5358, 0x7d6656], [FACADE.canopy]: [0xa8abad, 0x7c4a42, 0x55707f],
};
const GREY = [0x6b6965, 0x61605e, 0x76726c, 0x57565a];
const FLOOR: Record<number, number> = { [FACADE.khrushchevka]: 2.75, [FACADE.panel]: 2.85, [FACADE.stalinka]: 3.5, [FACADE.modern]: 3.15, [FACADE.glass]: 3.6, [FACADE.public]: 3.7, [FACADE.shed]: 4.4 };
const hex = (v: unknown): number | null => (typeof v === 'string' && /^#[0-9a-f]{6}$/i.test(v) ? parseInt(v.slice(1), 16) : null);
/** Цвета из OSM бывают кричащими: приглушаем. */
const calm = (c: number): number => {
  const r = (c >> 16) & 255, g = (c >> 8) & 255, b = c & 255, m = r * 0.3 + g * 0.55 + b * 0.15;
  const f = (v: number) => Math.round(Math.min(235, (m + (v - m) * 0.72) * 0.94));
  return (f(r) << 16) | (f(g) << 8) | f(b);
};

export interface Draft { row: Row; polys: Paths; size: number; cx: number; cz: number; garage: boolean; homes: boolean; canopy: boolean; osm: boolean; floors: number; height: number; min: number; facade: number; seed: number; flags: number; roof: number; wall: number; cover: number }

/** Части дома из OSM: корпуса разной высоты. Если они покрывают контур, рисуем их вместо него. */
export function splitParts(buildings: Row[], parts: Row[]): Row[] {
  const by = new Map<number, Row[]>();
  for (const p of parts) if (p.of !== undefined) (by.get(p.of) ?? by.set(p.of, []).get(p.of)!).push(p);
  return buildings.flatMap((b) => {
    if (b.under || (b.level ?? 0) < 0) return [];
    const list = by.get(b.id!);
    if (!list) return [b];
    const whole = area(polysOf([b])), sum = area(polysOf(list.filter((p) => !((p.min ?? 0) > 1 || (p.minFloor ?? 0) > 0))));
    if (sum < whole * 0.55) return [b];
    return settle(list).map((p) => ({ ...p, id: b.id! * 7 + (p.id ?? 0), osm: true, class: b.class, subtype: b.subtype, wall: p.wall ?? b.wall, roofColor: p.roofColor ?? b.roofColor, height: p.height ?? (p.floors ? undefined : b.height), floors: p.floors ?? (p.height ? undefined : b.floors) }) as Row);
  });
}

/** Верхние части дома опускаются до крыши под ними: в данных между ними бывает разрыв в несколько метров, и верхушка висит в воздухе. */
export function settle(parts: Row[]): Row[] {
  const low = (p: Row): number => p.min ?? (p.minFloor ? p.minFloor * 3.2 : 0), high = (p: Row): number => p.height ?? (p.floors ?? 0) * 3;
  return parts.map((p) => {
    const min = low(p);
    if (min <= 1) return p;
    const own = polysOf([p]), size = area(own);
    let roof = 0;
    for (const q of parts) if (q !== p && low(q) < min - 0.3 && high(q) > roof && area(intersect(own, polysOf([q]))) > size * 0.5) roof = high(q);
    return roof > 0 && roof < min - 0.3 && min - roof < 8 ? { ...p, min: roof - 0.1 } : p;
  });
}

export function draft(b: Row): Draft | null {
  const polys = polysOf([b]);
  const size = area(polys);
  if (size < 9) return null;
  const rnd = makeRandom((b.id ?? 0) * 7919 + 13);
  const ring = polys.reduce((m, p) => (area([p]) > area([m]) ? p : m), polys[0]!);
  let cx = 0, cz = 0;
  for (const p of ring) { cx += p.X / QUANT / ring.length; cz += p.Y / QUANT / ring.length; }
  const cls = b.class ?? '', sub = b.subtype ?? '', kind = cls + sub;
  const canopy = cls === 'roof' || cls === 'carport';
  const garage = /garage|shed|service|storage|transformer|kiosk|toilets/.test(cls);
  const homes = /apartments|residential|dormitory/.test(cls) || sub === 'residential' || b.like === true;
  const official = /school|kindergarten|university|college|hospital|clinic|government|civic|public|theatre|museum|library|education|medical|religious|mosque|church|cathedral|entertainment|train_station|transportation/.test(kind);
  const trade = /commercial|retail|industrial|warehouse|supermarket|hangar|manufacture/.test(kind);
  // Этажность: этажи, затем высота, затем похожие дома рядом (floors.ts), затем оценка по типу и площади.
  let floors: number = b.floors ?? (b.height ? Math.max(1, Math.round((b.height - 0.6) / 3.1)) : b.guess ?? 0);
  if (!floors) {
    if (garage || size < 60) floors = 1;
    else if (cls === 'house' || cls === 'detached' || size < 190) floors = rnd() < 0.66 ? 1 : 2;
    else if (cls === 'apartments' || cls === 'dormitory') floors = size > 700 ? 5 : 4;
    else if (official) floors = size > 900 ? 3 : 2;
    else if (trade) floors = size > 1500 ? 1 : 2;
    else floors = size < 350 ? 2 : 3;
  }
  const seed = Math.floor(rnd() * 65536);
  const facade = canopy ? FACADE.canopy
    : garage || (floors === 1 && size < 45) ? FACADE.service
    : cls === 'house' || cls === 'detached' || (floors <= 2 && size < 260 && !trade && !official) ? FACADE.house
    : b.wallMat === 'glass' ? FACADE.glass
    : trade && floors <= 2 && size > 900 ? FACADE.shed
    : /office|commercial|hotel/.test(kind) && floors >= 7 ? FACADE.glass
    : official ? FACADE.public
    : floors >= 10 ? (homes || seed % 3 ? FACADE.modern : FACADE.glass)
    : floors >= 6 ? (homes || seed % 2 ? FACADE.panel : FACADE.modern)
    : homes && floors >= 4 ? (seed % 5 < 3 ? FACADE.khrushchevka : FACADE.stalinka)
    : FACADE.stalinka;
  const pick = (list: readonly number[]) => list[Math.floor(rnd() * list.length)]!;
  const own = hex(b.wall), top = hex(b.roofColor);
  const wall = own !== null ? calm(own) : pick(WALL[facade]!), cover = top !== null ? calm(top) : pick(COVER[facade] ?? GREY);
  const quad = polys.length === 1 && polys[0]!.length === 4;
  const roof = /dome|round/.test(b.roof ?? '') && size > 60 && /religious|mosque|church|cathedral|entertainment/.test(kind) ? ROOF.dome
    : !quad ? ROOF.flat
    : b.roof === 'gabled' ? ROOF.gable : b.roof === 'pyramidal' ? ROOF.pyramid : b.roof === 'hipped' ? ROOF.hip
    : facade === FACADE.house && size < 320 ? (seed % 3 ? ROOF.hip : ROOF.gable)
    : (facade === FACADE.khrushchevka || facade === FACADE.stalinka) && !b.roof && size < 1100 && floors <= 5 && seed % 4 ? ROOF.hip : ROOF.flat;
  return {
    row: b, polys, size, cx, cz, garage, homes, canopy, osm: b.osm === true, floors, height: b.height ?? floors * (FLOOR[facade] ?? 3) + (facade === FACADE.house ? 0.5 : 0.9),
    min: b.min ?? (b.minFloor ? b.minFloor * 3.2 : 0), facade, seed, flags: homes ? BLD_FLAG.homes : 0, roof, wall, cover,
  };
}

/** Перепад земли под домом. */
export function footing(polys: Paths, H: (x: number, z: number) => number): { base: number; high: number } {
  let base = Infinity, high = -Infinity;
  for (const r of polys) for (const p of r) { const h = H(p.X / QUANT, p.Y / QUANT); base = Math.min(base, h); high = Math.max(high, h); }
  return { base, high };
}
export function finish(d: Draft, polys: Paths, H: (x: number, z: number) => number): House {
  const { base, high } = footing(polys, H), ground = (base + high) / 2;
  const common = { facade: d.facade, floors: d.floors, seed: d.seed, roof: d.roof, wall: d.wall, cover: d.cover, flags: d.flags, base: ground, cx: d.cx, cz: d.cz, polys };
  if (d.canopy) return { ...common, bottom: ground + 3.6, top: ground + 3.95, roof: ROOF.flat };
  return { ...common, bottom: d.min > 1 ? ground + d.min : base - 0.4, top: ground + Math.max(d.height, d.min + 1) };
}

/** Дом как набор фигур с дырками, в целых 1/64 м от угла тайла. */
export const figures = (h: House): Path[][] => shapes(h.polys).map((s) => [s.outer, ...s.holes]);
export const tidy = (polys: Paths): Paths => clean(polys, 0.05).filter((p) => area([p]) < 0 || area([p]) > 4);
