/** Упрощённый скелет человека: номера костей общие для сборщика и анимации. Верхние веки — одна кость на оба глаза: оси глаз лежат на одной прямой. */
export const BONES = ['hips', 'spine', 'chest', 'neck', 'head', 'armL', 'armR', 'elbowL', 'elbowR', 'handL', 'handR', 'legL', 'legR', 'kneeL', 'kneeR', 'footL', 'footR', 'lids', 'eyeL', 'eyeR', 'jaw'] as const;
export const PARENT: readonly number[] = [-1, 0, 1, 2, 3, 2, 2, 5, 6, 7, 8, 0, 0, 11, 12, 13, 14, 4, 4, 4, 4];
/** Из чего сделана вершина. top, bottom, shoes, hair и hat перекрашиваются, plain и eye остаются как на рисунке. */
export const PART = { skin: 0, top: 1, bottom: 2, shoes: 3, hair: 4, plain: 5, eye: 6, hat: 7, lash: 8 } as const;
/** Сторона рисунка одного человека, пикселей: все рисунки лежат друг под другом. */
export const PEOPLE_ATLAS = 1024;
/** Данные людей рядом с сетками: суставы каждого тела, м, рост и пол. */
export interface PeopleMeta { bodies: { id: string; joints: number[][]; height: number }[] }

/** Порядок тел такой же, как в tools/build-people.ts. */
export const BODIES = ['hero', 'tee', 'shirt', 'suit', 'elder', 'girl', 'blouse', 'dress', 'office', 'granny', 'heroine', 'heroTee', 'heroSuit', 'heroineDress', 'heroineSuit'] as const;
export type Body = (typeof BODIES)[number];
const CROWD: readonly (readonly [Body, number])[] = [['tee', 0.24], ['shirt', 0.14], ['suit', 0.08], ['elder', 0.1], ['girl', 0.17], ['blouse', 0.09], ['dress', 0.07], ['office', 0.05], ['granny', 0.06]];
/** Случайные числа одного человека: по номеру всегда одни и те же. */
export function personRandom(seed: number): () => number {
  let s = Math.imul(seed + 11, 2654435761) >>> 0;
  const rnd = () => { s = (Math.imul(s ^ (s >>> 15), 2246822519) + 1013904223) >>> 0; return s / 4294967296; };
  rnd();
  return rnd;
}
/** Кто этот человек: по этому выбирают и одежду, и имя, и характер. */
export function bodyOf(rnd: () => number): Body {
  let r = rnd(), id: Body = 'tee';
  for (const [b, share] of CROWD) { id = b; r -= share; if (r <= 0) break; }
  return id;
}
export const isWoman = (b: Body): boolean => /^(girl|blouse|dress|office|granny|heroine)/.test(b);
