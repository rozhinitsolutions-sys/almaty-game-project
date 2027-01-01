import { CONFIG } from '../config';

const C = CONFIG.online.chat;
/** Сообщение с номером: номера у отправителя только растут. */
export type Note = readonly [number, string];
export interface Entry { readonly from: number; readonly name: string; readonly text: string; at: number }

/** Буквы, которыми обходят фильтр: латиница, цифры и знаки, похожие на кириллицу. */
const TWINS: Record<string, string> = { a: 'а', e: 'е', o: 'о', p: 'р', c: 'с', y: 'у', x: 'х', k: 'к', m: 'м', h: 'н', t: 'т', b: 'б', 'ё': 'е', '0': 'о', '3': 'з', '4': 'ч', '6': 'б', '@': 'а', i: 'и', u: 'у', d: 'д', z: 'з', l: 'л', n: 'н', r: 'р', s: 'с', g: 'г', v: 'в' };
const RUDE = [
  /^(?:на|по|о|до|за|ни|от|при|а)?ху[йяеи](?!ж)/, /^бля(?:$|д|т|х)/, /^(?:за|на|вы|у|по|до|про|с|с?ъ|от|отъ|объ|раз|разъ|въ|долбо|подъ|при|пере)?еб(?:а(?![кйс]?$)|у(?:т|ч|$)|л[аоиу]|н[уи]|ан|ись|ыв)/, /пизд/, /^сук(?:а|и|у|ой|ин)?$/, /^муда[кч]|^мудил/, /^пид[оа]р/, /^г[ао]ндон/, /^шлюх/, /залуп/, /^манд[аыу]$/,
  /^қотақ|^котак/, /^с[иі]г(?:ей|іп|ип)/, /^(?:ж|д)?жал[еә]п|^жәлеп/,
];
const ROUGH = [/fuck/, /^shit/, /^bitch/, /^cunt/, /nigg/, /^fag/, /^whore/];
const rude = (word: string): boolean => {
  const low = word.toLowerCase().replace(/(.)\1+/gu, '$1'), as = [...low].map((c) => TWINS[c] ?? c).join('');
  return RUDE.some((r) => r.test(as)) || ROUGH.some((r) => r.test(low) || r.test(word.toLowerCase()));
};
/** Грубые слова закрываются звёздочками, остальное остаётся как есть. */
export const soften = (text: string): string => text.replace(/[\p{L}\p{N}@*]+/gu, (w) => (rude(w) ? `${[...w][0]!}***` : w));
/** Чужой текст: одна строка без невидимых знаков и башен из надстрочных, не длиннее положенного. */
export const cleanText = (v: unknown): string => (typeof v === 'string' ? soften([...v.slice(0, 600).replace(/\s+/g, ' ').replace(/\p{C}/gu, '').replace(/(\p{M}{2})\p{M}+/gu, '$1').replace(/(.)\1{5,}/gu, '$1$1$1$1$1').trim()].slice(0, C.long).join('').trim()) : '');

/** Последние сообщения друга из его рассказа о себе. Негодное отбрасывается. */
export function parseNotes(v: unknown): Note[] {
  if (!Array.isArray(v)) return [];
  const out: Note[] = [];
  for (const q of v.slice(-C.carry) as unknown[]) {
    if (!Array.isArray(q) || !Number.isSafeInteger(q[0]) || (q[0] as number) < 1) continue;
    const text = cleanText(q[1]);
    if (text) out.push([q[0] as number, text]);
  }
  return out;
}

/** Переписка в городе. Сервера нет: каждый рассказывает свои последние сообщения, остальные берут новые. */
export class Chat {
  /** Свои последние сообщения: уходят вместе с рассказом о себе. */
  readonly mine: Note[] = [];
  readonly lines: Entry[] = [];
  /** Растёт с каждым изменением ленты. */
  version = 0;
  private readonly muted = new Set<number>();
  /** Какие номера уже прочитаны и сколько сообщений человек прислал недавно. */
  private readonly seen = new Map<number, { n: number; fresh: number; at: number }>();
  private readonly sent: number[] = [];
  private n = 0;

  /** Отправить своё. Ответ: пусто, если ушло, иначе почему нет. now — секунды. */
  say(raw: string, now: number): string {
    const text = cleanText(raw);
    if (!text) return 'Сообщение пустое';
    while (this.sent.length && now - this.sent[0]! > C.span) this.sent.shift();
    if (this.sent.length >= C.burst) return `Слишком часто. Подождите ${Math.ceil(C.span - (now - this.sent[0]!))} с`;
    this.sent.push(now);
    this.mine.push([++this.n, text]); if (this.mine.length > C.carry) this.mine.shift();
    this.push(0, 'Вы', text, now);
    return '';
  }
  /** Услышали друга. from — когда он вошёл (его номер в городе). Возвращает последнее новое. */
  hear(from: number, name: string, notes: readonly Note[], now: number): Entry | null {
    let s = this.seen.get(from), last: Entry | null = null;
    // Сказанное до нашей встречи не показываем: разговор был не с нами.
    if (!s) { if (this.seen.size > 64) this.seen.delete(this.seen.keys().next().value!); this.seen.set(from, { n: notes.at(-1)?.[0] ?? 0, fresh: 0, at: now }); return null; }
    for (const [n, text] of notes) {
      if (n <= s.n) continue;
      s.n = n;
      if (this.muted.has(from)) continue;
      // Чужая игра может не соблюдать правила: лишнее не показываем.
      s.fresh = Math.max(0, s.fresh - ((now - s.at) * C.burst) / C.span); s.at = now;
      if (s.fresh >= C.burst) continue;
      s.fresh++; last = this.push(from, name, text, now);
    }
    return last;
  }
  /** Не слышать человека до конца игры. Сказанное им уходит из ленты. */
  mute(from: number, on: boolean): void {
    if (on) { this.muted.add(from); for (let i = this.lines.length - 1; i >= 0; i--) if (this.lines[i]!.from === from) this.lines.splice(i, 1); } else this.muted.delete(from);
    this.version++;
  }
  silent(from: number): boolean { return this.muted.has(from); }
  private push(from: number, name: string, text: string, at: number): Entry {
    const e: Entry = { from, name, text, at };
    this.lines.push(e); if (this.lines.length > C.keep) this.lines.shift();
    this.version++; return e;
  }
}
