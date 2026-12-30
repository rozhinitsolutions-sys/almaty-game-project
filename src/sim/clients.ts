import { CONFIG } from '../config';
import { bodyOf, isWoman, personRandom, type Body } from '../world/bones';
import { clamp, lerp } from '../world/math';

const { taxi: T } = CONFIG;
export type Group = 'student' | 'business' | 'elder' | 'usual';
/** Пассажир: имя и характер. Всё от 0 до 1. */
export interface Client {
  seed: number; name: string; group: Group; woman: boolean;
  /** Сколько готов переплатить и даст ли на чай. */
  generosity: number;
  /** Сколько раз даст поторговаться. */
  patience: number;
  /** Насколько спешит и насколько боится резкой езды. */
  hurry: number; care: number;
}

const MEN = ['Арман', 'Данияр', 'Тимур', 'Ерлан', 'Нурлан', 'Алихан', 'Санжар', 'Руслан', 'Дмитрий', 'Бауыржан', 'Азат', 'Сергей', 'Дамир', 'Игорь', 'Рустам', 'Максим'];
const WOMEN = ['Айгерим', 'Динара', 'Алия', 'Мадина', 'Жанна', 'Асель', 'Камила', 'Наталья', 'Елена', 'Гульнара', 'Аружан', 'Томирис', 'Дана', 'Ольга', 'Сабина', 'Жибек'];
const AGA = ['Серик-ага', 'Болат-ага', 'Марат-ага', 'Кайрат-ага', 'Николай Петрович', 'Ермек-ага', 'Виктор Иванович'];
const APA = ['Роза-апа', 'Сауле-апа', 'Раушан-апа', 'Тамара Ивановна', 'Куляш-апа', 'Бибигуль-апа', 'Галина Сергеевна'];
const GROUP: Record<Body, Group> = { hero: 'usual', heroine: 'usual', heroTee: 'usual', heroSuit: 'usual', heroineDress: 'usual', heroineSuit: 'usual', tee: 'student', girl: 'student', suit: 'business', office: 'business', elder: 'elder', granny: 'elder', shirt: 'usual', blouse: 'usual', dress: 'usual' };
/** Щедрость, терпение, спешка, осторожность: от и до. */
const RANGE: Record<Group, readonly (readonly [number, number])[]> = {
  student: [[0.1, 0.45], [0.5, 0.9], [0.2, 0.75], [0.1, 0.5]],
  business: [[0.6, 1], [0.2, 0.5], [0.65, 1], [0.3, 0.7]],
  elder: [[0.05, 0.5], [0.7, 1], [0, 0.3], [0.75, 1]],
  usual: [[0.3, 0.8], [0.4, 0.8], [0.2, 0.85], [0.3, 0.8]],
};

/** По номеру всегда один и тот же человек: внешность в render/humans.ts берётся из того же номера. */
export function makeClient(seed: number, easy = false): Client {
  const rnd = personRandom(seed), body = bodyOf(rnd), group = GROUP[body], woman = isWoman(body), own = personRandom(seed ^ 0x5bd1e995);
  const list = group === 'elder' ? (woman ? APA : AGA) : woman ? WOMEN : MEN, name = list[Math.floor(own() * list.length)]!;
  const [g, p, h, c] = RANGE[group].map(([a, b]) => lerp(a, b, own())) as [number, number, number, number];
  // Первый пассажир покладистый: на нём учатся.
  return { seed, name, group, woman, generosity: easy ? Math.max(g, 0.6) : g, patience: easy ? 0.95 : p, hurry: easy ? 0.2 : h, care: easy ? 0.3 : c };
}
/** Что о пассажире видно в приложении: оценка от водителей и число поездок. Оценка не случайна: терпеливых и щедрых ценят выше. */
export function fameOf(c: Client): { stars: number; trips: number } {
  const rnd = personRandom(c.seed ^ 0x2f6e2b1), trips = Math.floor(2 + rnd() * rnd() * 340);
  return { stars: Math.round(clamp(4.1 + c.patience * 0.45 + c.generosity * 0.4 + (rnd() - 0.5) * 0.3, 3.9, 5) * 10) / 10, trips };
}
/** Одна короткая примета: по ней решают, стоит ли торговаться. */
export function trait(c: Client): string {
  if (c.hurry > 0.75) return 'очень спешит';
  if (c.patience < 0.42) return 'торговаться не любит';
  if (c.generosity > 0.72) return c.woman ? 'щедрая' : 'щедрый';
  if (c.care > 0.8) return 'не любит быструю езду';
  if (c.generosity < 0.22) return 'считает каждый тенге';
  return c.patience > 0.7 ? 'любит поторговаться' : 'никуда не торопится';
}

const nice = (v: number) => Math.round(v / T.round) * T.round;
/** Обычная цена поездки, ₸. */
export const fairPrice = (metres: number, night: number, rain = 0): number => nice(Math.max(T.least, T.start + (metres / 1000) * T.perKm) * (1 + (T.nightRate - 1) * night) * (1 + (T.rainRate - 1) * rain));
/** «1 300 ₸» с неразрывными пробелами. */
export const tenge = (v: number): string => `${String(Math.round(v)).replace(/\B(?=(\d{3})+$)/g, '\u00a0')}\u00a0₸`;

export type Answer = 'deal' | 'counter' | 'last' | 'gone';
/** Торг об одной поездке. offer — цена пассажира, ask — сколько попросит водитель, max — предел, которого водитель не знает. */
export interface Haggle { fair: number; offer: number; ask: number; max: number; patience: number; rounds: number; last: boolean }

const nextAsk = (h: Haggle) => { h.ask = Math.max(h.offer + 100, Math.ceil((h.offer * (1 + T.askMore)) / T.round) * T.round); };
export function startHaggle(c: Client, metres: number, night: number, rating: number, rnd: () => number, rain = 0): Haggle {
  const fair = fairPrice(metres, night, rain), offer = nice(fair * (0.7 + 0.2 * c.generosity + 0.08 * rnd()));
  // Водителю с высокой оценкой платят чуть охотнее.
  const max = Math.max(offer, nice(fair * (0.92 + 0.5 * c.generosity + 0.14 * rnd()) * (1 + (rating - 4.5) * 0.12)));
  const h: Haggle = { fair, offer, ask: 0, max, patience: c.patience, rounds: 0, last: false };
  nextAsk(h);
  return h;
}
/** Готовые надбавки к цене пассажира: все разные и кратны шагу. */
export function raises(h: Haggle, out: number[]): number[] {
  out.length = 0;
  for (const k of T.raises) out.push(Math.max((out[out.length - 1] ?? h.offer) + T.round, Math.ceil((h.offer * (1 + k)) / T.round) * T.round));
  return out;
}
/** Водитель попросил h.ask. Чем больше просьба выше предела, тем быстрее кончается терпение. */
export function askMore(h: Haggle, rnd: () => number): Answer {
  const over = h.ask / h.max;
  h.rounds++;
  h.patience -= 0.18 + 0.14 * rnd() + Math.max(0, over - 1) * 1.1 + (h.last ? 0.35 : 0);
  if (h.patience <= 0) return 'gone';
  if (over <= 1 && rnd() < 0.5 + (1 - over) * 1.6) { h.offer = h.ask; return 'deal'; }
  const room = Math.min(h.max, h.ask) - h.offer, raise = nice(room * (0.45 + 0.3 * rnd()));
  if (raise < T.round) { h.last = true; return 'last'; }
  h.offer += raise;
  nextAsk(h);
  return 'counter';
}

/** Как проехали: mood — настроение 0..1, pace — время в пути к обычному. */
export function tipFor(c: Client, price: number, mood: number, pace: number): number {
  const calm = clamp((mood - 0.5) / 0.42, 0, 1), fast = pace < 1 ? 1.35 : pace < 1.5 ? 0.8 : 0.15;
  return nice(price * (0.05 + 0.24 * c.generosity) * calm * fast);
}
export const starsFor = (c: Client, mood: number, pace: number): number => clamp(Math.round(1 + mood * 4.2 - Math.max(0, pace - 1.4) * (1 + c.hurry * 2)), 1, 5);

export type Say = 'parcel' | 'drenched' | 'loaded' | 'received' | 'broken' | 'call' | 'hail' | 'counter' | 'last' | 'deal' | 'gone' | 'accept' | 'refused' | 'cancel' | 'tired' | 'late' | 'wait' | 'away' | 'hello' | 'crash' | 'rough' | 'kerb' | 'people' | 'slow' | 'nice' | 'left' | 'stop' | 'bail' | 'thanks' | 'fine' | 'bad' | 'hurt';
type Lines = Partial<Record<Group, readonly string[]>> & { any: readonly string[] };
/** Реплики. {to} — «Дворца Республики», {price} — цена. */
const LINES: Record<Say, Lines> = {
  call: {
    student: ['Здравствуйте! До {to} за {price} доедем?', 'Мне до {to}. Есть {price}, я студент.'],
    business: ['Срочно до {to}. {price}.', 'До {to}, даю {price}. Когда будете?'],
    elder: ['Балам, до {to} довезёшь? Дам {price}.', 'Сынок, до {to}. {price} хватит?'],
    any: ['Добрый день! До {to}, {price}.', 'Машина нужна до {to}. {price} нормально?'],
  },
  parcel: { any: ['Нужна машина побольше: отвезти груз до {to}. {price}.', 'Доставка до {to}, {price}. Возьмётесь?', 'Посылка до {to}. Хрупкая. {price}.'] },
  loaded: { any: ['Аккуратнее, хрупкое. Вас там ждут.', 'Всё, поставил. Не трясите, пожалуйста.'] },
  received: { any: ['Рахмет, всё на месте.', 'Довезли! Спасибо.'] },
  broken: { any: ['Ну всё, там одни осколки. Платить не буду.'] },
  hail: {
    student: ['До {to} за {price} подбросите?', 'Шеф, до {to}? {price} есть.'],
    business: ['До {to}, быстро. {price}.', 'До {to}. {price}, поехали?'],
    elder: ['Балам, до {to} по пути? {price} дам.', 'До {to} довези, сынок. {price}.'],
    any: ['До {to} сколько? {price} пойдёт?', 'Свободны? До {to}, {price}.'],
  },
  counter: {
    student: ['Ой, дорого. Давайте {price}?', 'Наскребу {price}.'],
    business: ['{price}, и едем.', 'Хорошо, {price}.'],
    elder: ['Э, балам, побойся бога. {price}.', 'За такие деньги всей семьёй ездили. {price}.'],
    any: ['Много. {price}?', 'Давайте посередине: {price}.'],
  },
  last: {
    student: ['Больше правда нет. {price}.'], business: ['{price}. Больше не дам.'], elder: ['Всё, {price}, последняя цена.'],
    any: ['{price}, это потолок.'],
  },
  deal: { elder: ['Ладно, уговорил. {price}.'], business: ['Идёт, {price}. Жду.'], any: ['Договорились, {price}.', 'Ладно, {price}. Жду.'] },
  gone: { elder: ['Жадный какой! На автобусе доеду.'], business: ['Некогда торговаться. До свидания.'], any: ['Нет, спасибо, найду другого.', 'За такие деньги пешком дойду.'] },
  accept: { elder: ['Рахмет, балам. Жду.'], business: ['Хорошо. Не задерживайтесь.'], any: ['Отлично, жду вас!', 'Супер, стою на месте.'] },
  refused: { any: ['Жаль. Ну ладно.', 'Понятно, поищу ещё.'] },
  cancel: { elder: ['Эх, балам, договорились же.'], any: ['Мы же договорились!', 'Понятно. Вызову другую машину.'] },
  tired: { any: ['Не дождались ответа.', 'Ладно, вызову другую машину.'] },
  late: { any: ['Сколько можно ждать! Уехали с другим.'] },
  wait: { any: ['Эй, вы куда? Я же не в машине!', 'Стойте, я ещё на тротуаре!'] },
  away: { any: ['Вы куда? Я долго ждать не буду.'] },
  hello: { elder: ['Рахмет, что подождал. Поехали потихоньку.'], business: ['Поехали. Опаздываю.'], student: ['О, классная тачка! Поехали.'], any: ['Добрый день. Поехали!'] },
  drenched: { elder: ['Рахмет, балам, промок до нитки.'], business: ['Наконец-то. Льёт как из ведра.'], any: ['Фух, хоть обсохну. Поехали!', 'Ну и ливень! Спасибо, что забрали.'] },
  crash: { elder: ['Ойбай! Осторожнее, балам!'], business: ['Вы что творите?!'], any: ['Ай! Осторожнее!', 'Вы права где покупали?'] },
  rough: { elder: ['Тише, тише, не дрова везёшь.'], student: ['Ого, как в гонках. Но потише.'], any: ['Полегче на поворотах!', 'Меня укачивает, помягче.'] },
  kerb: { any: ['Мы же по тротуару едем!', 'Тут люди ходят, а не ездят.'] },
  people: { any: ['Там же человек!', 'Вы чуть человека не сбили!'] },
  slow: { business: ['Побыстрее можно? Встреча горит.'], any: ['Можно чуть быстрее? Опаздываю.'] },
  nice: { elder: ['Хорошо едешь, балам. Спокойно.'], any: ['Хорошо едем.', 'Приятно, когда водитель спокойный.'] },
  left: { business: ['Чего стоим? Я опаздываю.'], any: ['Чего стоим?', 'Мы сегодня поедем?'] },
  stop: { any: ['Вот здесь остановите.', 'Приехали, тормозите.'] },
  bail: { any: ['Всё, остановите! Я выхожу и платить не буду.'] },
  thanks: { elder: ['Рахмет, балам! Дай бог здоровья.'], business: ['Отлично. Сдачи не надо.'], student: ['Спасибо, вы лучший!'], any: ['Спасибо, приятно было ехать!'] },
  fine: { elder: ['Рахмет, доехали.'], any: ['Спасибо, до свидания.'] },
  bad: { elder: ['Больше с тобой не поеду.'], any: ['Держите деньги. Ну и поездочка.'] },
  hurt: { any: ['Вы что, ослепли?!'] },
};
export function line(what: Say, c: Client, rnd: () => number, to = '', price = 0): string {
  const all = LINES[what], own = all[c.group] ?? all.any, s = own[Math.floor(rnd() * own.length)]!;
  return s.replace('{to}', to).replace('{price}', tenge(price));
}
