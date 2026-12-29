import { CONFIG } from '../config';

/** Время года выбирают в меню: от него зависят снег, листва, сцепление и вода в арыках. */
export type Season = 'summer' | 'autumn' | 'winter' | 'spring';
/** Во сколько раз цепкость шин отличается от летней. */
export const gripIn = (s: Season): number => CONFIG.season.grip[s];
