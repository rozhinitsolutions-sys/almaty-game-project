/** Длина шага по скорости: ровно столько проходит опорная стопа в pose.ts, поэтому она стоит на земле, а не скользит. */
const SPEED = [0, 0.3, 0.6, 0.9, 1.1, 1.4, 1.75, 2.2, 2.6, 3, 3.4, 3.8];
const STEP = [0.3, 0.36, 0.49, 0.676, 0.717, 0.775, 0.843, 0.864, 0.95, 1.22, 1.43, 1.584];

/** Шаг, м, человека ростом 1,78 на скорости v, м/с. */
export function stepOf(v: number): number {
  let i = 1; while (i < SPEED.length - 1 && v > SPEED[i]!) i++;
  const k = Math.min(1, Math.max(0, (v - SPEED[i - 1]!) / (SPEED[i]! - SPEED[i - 1]!)));
  return STEP[i - 1]! + (STEP[i]! - STEP[i - 1]!) * k;
}
