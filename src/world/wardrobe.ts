import { CONFIG } from '../config';
import type { Body } from './bones';

export type HeroId = keyof typeof CONFIG.heroes;
/** Комплект и цвет одним числом: комплект × STEP + цвет. Так его хранят настройки и видят друзья. */
export const STEP = 8;
export interface Wear { title: string; body: Body; shoes: number; colours: readonly (readonly [name: string, top: number, bottom: number])[] }
export const wardrobe = (hero: HeroId): readonly Wear[] => CONFIG.heroes[hero].wear as readonly Wear[];
/** Номер из сохранения или от другого игрока может быть любым: негодный становится первым комплектом. */
export function cleanWear(hero: HeroId, v: unknown): number {
  if (typeof v !== 'number' || !Number.isInteger(v) || v < 0) return 0;
  const set = wardrobe(hero)[Math.floor(v / STEP)];
  return set?.colours[v % STEP] ? v : 0;
}
