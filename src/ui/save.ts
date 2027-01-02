import { CONFIG, type CarId } from '../config';
import { PARTS } from '../sim/tuning';
import { CAR_IDS } from '../sim/career';
import type { Best } from '../sim/race';
import type { QuestSave } from '../sim/quests';
import type { Simulation } from '../sim/simulation';

/** Что помнит игра между запусками. */
export interface Save { money: number; xp: number; x: number; z: number; yaw: number; hours: number; cars: CarId[]; car: CarId; paints: number[]; licence: boolean; fine: number; tune: number[]; /** Битость машин: по четыре числа. */ hurt?: number[] }
const KEY = 'almaty.save.v1';
const num = (v: unknown, lo: number, hi: number): number | null => (typeof v === 'number' && Number.isFinite(v) && v >= lo && v <= hi ? v : null);

/** Разбирает сохранение. Всё испорченное отбрасывается целиком: лучше новая игра, чем сломанная. */
export function parseSave(raw: string | null): Save | null {
  if (!raw) return null;
  try {
    const o = JSON.parse(raw) as Record<string, unknown>;
    if (!o || typeof o !== 'object') return null;
    const money = num(o.money, 0, 1e9), x = num(o.x, -3e4, 3e4), z = num(o.z, -3e4, 3e4), yaw = num(o.yaw, -7, 7), hours = num(o.hours, 0, 24);
    if (money === null || x === null || z === null || yaw === null || hours === null) return null;
    // Гараж появился на шестом этапе: в старых сохранениях его нет, и это не поломка.
    // Белый седан появился позже: кто его ещё не видел, один раз пересаживается на него.
    const known = Array.isArray(o.cars) && (o.cars as unknown[]).includes('cab'), cars = Array.isArray(o.cars) ? CAR_IDS.filter((id) => (o.cars as unknown[]).includes(id)) : [], car = known ? cars.find((id) => id === o.car) ?? 'oldSedan' : 'cab';
    const paints = Array.isArray(o.paints) ? o.paints.slice(0, CAR_IDS.length).map((v, i) => num(v, 0, CONFIG.shop.paints.length - 1) ?? CONFIG.shop.stock[CAR_IDS[i]!]).map(Math.round) : [];
    return { money: Math.round(money), xp: Math.round(num(o.xp, 0, 1e7) ?? 0), x, z, yaw, hours, cars, car, paints, licence: o.licence === true, hurt: (Array.isArray(o.hurt) ? o.hurt : []).slice(0, CAR_IDS.length * 4).map((v) => num(v, 0, 1) ?? 0), tune: (Array.isArray(o.tune) ? o.tune : []).slice(0, CAR_IDS.length * PARTS.length).map((v) => Math.round(num(v, 0, 3) ?? 0)), fine: num(o.fine, 0, CONFIG.police.most) ?? 0 };
  } catch { return null; }
}
export function loadSave(): Save | null { try { return parseSave(localStorage.getItem(KEY)); } catch { return null; } }
export function writeSave(s: Save): boolean { try { localStorage.setItem(KEY, JSON.stringify(s)); return true; } catch { return false; } }
export function clearSave(): void { try { localStorage.removeItem(KEY); localStorage.removeItem(RACE); localStorage.removeItem(QUESTS); } catch { /* хранилище недоступно */ } }

export function snapshot(sim: Simulation): Save | null {
  const { wallet, driver, car, clock, career, police } = sim;
  if (!career) return null;
  const r = (v: number, k: number) => Math.round(v * k) / k;
  return { money: wallet.money, xp: driver.xp, x: r(car.pos.x, 10), z: r(car.pos.z, 10), yaw: r(car.yaw, 100), hours: r(clock.hours, 100), tune: CAR_IDS.flatMap((id) => PARTS.map((p) => career.tune[id][p])), hurt: CAR_IDS.flatMap((id) => Array.from(career.dents[id], (v) => r(v, 100))), cars: [...CAR_IDS], car: career.current, paints: CAR_IDS.map((id) => career.paint[id]), licence: career.licence, fine: Math.round(police?.fine ?? 0) };
}
/** Возвращает кошелёк и время. Место машины город узнаёт раньше, при загрузке. */
export function restore(sim: Simulation, s: Save): void {
  if (!sim.career) return;
  sim.wallet.money = s.money; sim.driver.recall(s.xp);
  sim.clock.hours = s.hours;
  sim.career.recall(s.car, s.paints, s.licence, s.tune, s.hurt);
  if (sim.police) sim.police.fine = s.fine;
}

const QUESTS = 'almaty.quests.v1';
type Laps = ({ time: number; medal: number } | null)[];
type Stars = Record<string, [number, number]>;
/** Задания, открытые места, рекорды заездов и звёзды испытаний. Испорченное отбрасывается целиком. */
export function parseQuests(raw: string | null): { quests: QuestSave; laps: Laps; trials: Stars; missions: Stars; apples: string[] } | null {
  if (!raw) return null;
  try {
    const o = JSON.parse(raw) as Record<string, unknown>, day = num(o.day, 0, 1e6), seen = num(o.seen, 0, 2 ** 31), streak = num(o.streak, 0, 1e5), last = num(o.last, 0, 1e6), { count, paid, spots, laps } = o, trials: Stars = {}, missions: Stars = {};
    if (day === null || seen === null || streak === null || last === null || !Array.isArray(count) || count.length !== 3 || count.some((v) => num(v, 0, 1e9) === null) || !Array.isArray(paid) || paid.length !== 3 || !Array.isArray(spots) || !Array.isArray(laps)) return null;
    // Испытания появились позже: в старых сохранениях их нет.
    for (const [id, q] of Object.entries((o.trials ?? {}) as Record<string, unknown>).slice(0, 200)) { const a = Array.isArray(q) ? num(q[0], 0, 3) : null, b = Array.isArray(q) ? num(q[1], 0, 1e6) : null; if (a !== null && b !== null) trials[id] = [Math.round(a), b]; }
    for (const [id, q] of Object.entries((o.missions ?? {}) as Record<string, unknown>).slice(0, 100)) { const a = Array.isArray(q) ? num(q[0], 0, 3) : null, b = Array.isArray(q) ? num(q[1], 0, 1e5) : null; if (a !== null && b !== null) missions[id] = [a, b]; }
    return {
      trials, missions, apples: Array.isArray(o.apples) ? o.apples.filter((v): v is string => typeof v === 'string').slice(0, 100) : [],
      quests: { set: num(o.set, 0, 1000) ?? 0, day, seen, streak, last, count: count as number[], paid: paid.map((v) => v === true), spots: spots.filter((v): v is string => typeof v === 'string').slice(0, 100) },
      laps: CONFIG.rally.courses.map((_, i) => { const q = laps[i] as unknown[] | null, time = num(q?.[0], 5, CONFIG.rally.longest), medal = num(q?.[1], 0, 3); return time === null || medal === null ? null : { time, medal: Math.round(medal) }; }),
    };
  } catch { return null; }
}
export function loadQuests(sim: Simulation): void {
  let s: ReturnType<typeof parseQuests> = null;
  try { s = parseQuests(localStorage.getItem(QUESTS)); } catch { /* хранилище недоступно */ }
  if (!s || !sim.quests || !sim.rally) return;
  sim.quests.recall(s.quests); sim.trials?.recall(s.trials); sim.missions?.recall(s.missions); sim.apples?.recall(s.apples); s.laps.forEach((l, i) => { sim.rally!.records[i] = l; });
}
export function writeQuests(sim: Simulation): void {
  if (!sim.quests || !sim.rally) return;
  try { localStorage.setItem(QUESTS, JSON.stringify({ ...sim.quests.save(), trials: sim.trials?.save() ?? {}, missions: sim.missions?.save() ?? {}, apples: sim.apples?.save() ?? [], laps: sim.rally.records.map((r) => (r ? [Math.round(r.time * 100) / 100, r.medal] : null)) })); } catch { /* места нет: дела живут до закрытия вкладки */ }
}

const RACE = 'almaty.race.v1';
/** Лучший заезд хранится отдельно: запись пути длинная и меняется редко. Числа пишутся разностями, так короче. */
export function packBest(best: Best, medal: number): string {
  const p = best.path, out: number[] = [];
  if (p) for (let i = 0; i < p.length; i++) out.push(p[i]! - (i > 3 ? p[i - 4]! : 0));
  return JSON.stringify({ time: Math.round(best.time * 1000) / 1000, drift: best.drift, car: best.car, medal, path: out });
}
export function parseBest(raw: string | null): { best: Best; medal: number } | null {
  if (!raw) return null;
  try {
    const o = JSON.parse(raw) as Record<string, unknown>, time = num(o.time, 30, CONFIG.race.longest), drift = num(o.drift, 0, 1e7), medal = num(o.medal, 0, 3), d = o.path;
    if (time === null || drift === null || medal === null || !Array.isArray(d) || d.length % 4 || d.length > CONFIG.race.longest * CONFIG.race.ghost * 4) return null;
    const path = new Int16Array(d.length);
    for (let i = 0; i < d.length; i++) { const v = num(d[i], -65536, 65536); if (v === null) return null; path[i] = v + (i > 3 ? path[i - 4]! : 0); }
    return { best: { time, drift, car: typeof o.car === 'string' ? o.car.slice(0, 40) : '', path: d.length ? path : null }, medal: Math.round(medal) };
  } catch { return null; }
}
export function loadBest(): { best: Best; medal: number } | null { try { return parseBest(localStorage.getItem(RACE)); } catch { return null; } }
export function writeBest(best: Best, medal: number): void { try { localStorage.setItem(RACE, packBest(best, medal)); } catch { /* места нет: рекорд живёт до закрытия вкладки */ } }
