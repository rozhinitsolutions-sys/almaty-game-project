import { CONFIG } from '../config';

const B = CONFIG.board;
/** Сколько трасс в таблице: заезды по городу и круг на Медеу последним. */
export const TRACKS = CONFIG.rally.courses.length + 1;
/** Игрок в таблице. at — когда он сам в последний раз менял свои результаты, с. laps: 0 — ещё не ездил. */
export interface Entry { readonly id: string; name: string; at: number; laps: number[] }
export interface Row { readonly name: string; readonly time: number; readonly me: boolean; readonly place: number }

/** Чужая запись: всё, что не похоже на правду, отбрасывается. */
export function parseEntry(raw: unknown, now: number): Entry | null {
  if (typeof raw !== 'object' || raw === null) return null;
  const { i, n, a, l } = raw as Record<string, unknown>;
  if (typeof i !== 'string' || !/^[a-z0-9]{6,16}$/.test(i) || typeof a !== 'number' || !Number.isFinite(a) || a < 1 || a > now + 86400 || !Array.isArray(l) || l.length !== TRACKS) return null;
  if (l.some((t) => typeof t !== 'number' || !Number.isFinite(t) || t < 0 || t > CONFIG.rally.longest || (t > 0 && t < B.least))) return null;
  // Невидимые и управляющие знаки в имени ломают строку таблицы.
  const name = typeof n === 'string' ? [...n.replace(/[\p{C}\p{Zl}\p{Zp}]/gu, '').trim()].slice(0, B.name).join('') : '';
  return { id: i, name, at: Math.floor(a), laps: l as number[] };
}
const pack = (e: Entry): unknown => ({ i: e.id, n: e.name, a: e.at, l: e.laps });

/** Таблица рекордов. Сервера нет: каждый помнит всех, кого встречал, и пересказывает другим. Новее та запись, которую позже поменял её хозяин. */
export class Board {
  readonly me: Entry;
  readonly others = new Map<string, Entry>();
  /** Меняется, когда пора рассказать друзьям и сохранить. */
  version = 0;
  /** Кто только что обошёл нас и на какой трассе. */
  readonly news: { name: string; track: number; time: number }[] = [];
  constructor(id: string) { this.me = { id, name: '', at: 0, laps: new Array<number>(TRACKS).fill(0) }; }

  /** Наши времена и имя. Без изменений ничего не делает. */
  mine(name: string, track: (i: number) => number, now: number): void {
    const { me } = this;
    let same = name === me.name;
    for (let i = 0; i < TRACKS; i++) { const t = Math.round(track(i) * 100) / 100; if (t !== me.laps[i]) { me.laps[i] = t; same = false; } }
    if (same && me.at) return;
    me.name = name; me.at = Math.max(me.at + 1, Math.floor(now)); this.version++;
  }
  /** Что рассказал друг: сначала о себе, потом о тех, кого помнит. */
  hear(raw: unknown, now: number): void {
    const { v, e } = (raw ?? {}) as Record<string, unknown>;
    if (v !== B.edition || !Array.isArray(e)) return;
    for (let k = 0; k < Math.min(e.length, B.relay + 1); k++) this.learn(parseEntry(e[k], now));
  }
  private learn(e: Entry | null): void {
    if (!e || e.id === this.me.id) return;
    const was = this.others.get(e.id);
    if (was && was.at >= e.at) return;
    for (let i = 0; i < TRACKS; i++) { const t = e.laps[i]!, own = this.me.laps[i]!, old = was?.laps[i] ?? 0; if (was && t && own && t < own && (!old || old >= own)) this.news.push({ name: e.name || 'Друг', track: i, time: t }); }
    this.others.set(e.id, e);
    if (this.others.size > B.most) { let last = e; for (const o of this.others.values()) if (o.at < last.at) last = o; this.others.delete(last.id); }
    this.version++;
  }
  /** Рассказ о себе и о недавних: место в сообщении ограничено. */
  tell(): unknown {
    const near = [...this.others.values()].sort((a, b) => b.at - a.at).slice(0, B.relay);
    return { v: B.edition, e: [this.me, ...near].map(pack) };
  }

  /** Все, кто проехал трассу, от быстрого к медленному. */
  rows(track: number): Row[] {
    const all = [this.me, ...this.others.values()].filter((e) => e.laps[track]! > 0).sort((a, b) => a.laps[track]! - b.laps[track]!);
    return all.map((e, i) => ({ name: e.name || (e === this.me ? 'Вы' : 'Без имени'), time: e.laps[track]!, me: e === this.me, place: i + 1 }));
  }
  /** Ближайший, кто быстрее этого времени. */
  ahead(track: number, time: number): Entry | null {
    let best: Entry | null = null;
    for (const e of this.others.values()) { const t = e.laps[track]!; if (t > 0 && t < time && (!best || t > best.laps[track]!)) best = e; }
    return best;
  }
  /** Самый быстрый из друзей. */
  top(track: number): Entry | null {
    let best: Entry | null = null;
    for (const e of this.others.values()) { const t = e.laps[track]!; if (t > 0 && (!best || t < best.laps[track]!)) best = e; }
    return best;
  }
  /** Сколько первых мест у каждого: лидер города сверху. */
  crowns(): { name: string; me: boolean; count: number }[] {
    const out = new Map<string, { name: string; me: boolean; count: number }>();
    for (let i = 0; i < TRACKS; i++) {
      const own = this.me.laps[i]!, top = this.top(i), e = own && (!top || own <= top.laps[i]!) ? this.me : top;
      if (!e) continue;
      const c = out.get(e.id) ?? { name: e.name || (e === this.me ? 'Вы' : 'Без имени'), me: e === this.me, count: 0 };
      c.count++; out.set(e.id, c);
    }
    return [...out.values()].sort((a, b) => b.count - a.count);
  }

  save(): unknown { return { v: B.edition, me: pack(this.me), e: [...this.others.values()].map(pack) }; }
  /** Прежняя таблица. Испорченные строки пропускаются. */
  static recall(raw: string | null, id: string, now: number): Board {
    let o: Record<string, unknown> = {};
    try { o = (JSON.parse(raw ?? '{}') ?? {}) as Record<string, unknown>; } catch { /* начнём с пустой */ }
    const own = parseEntry(o.me, now), b = new Board(own?.id ?? id);
    if (o.v !== B.edition) return b;
    if (own) Object.assign(b.me, own);
    if (Array.isArray(o.e)) for (const x of o.e) { const e = parseEntry(x, now); if (e && e.id !== b.me.id && b.others.size < B.most) b.others.set(e.id, e); }
    return b;
  }
}
