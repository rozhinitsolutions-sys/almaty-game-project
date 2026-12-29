/** Спорткар из открытой модели: размеры и номера деталей. Общее для сборщика и игры. */
const SCALE = [0.88, 1.02, 0.98] as const, SHIFT = -0.085, R = 0.372;
export const SHOW = {
  /** Исходная машина шире настоящих: сужаем до 1,95 м. Затем сдвиг, чтобы центр масс оказался в начале координат. */
  SCALE, SHIFT,
  /** Радиус колеса, оси вперёд от середины и колея вбок. */
  wheel: R, rows: [(1.49 + SHIFT) * SCALE[2], (-1.315 + SHIFT) * SCALE[2]] as const, track: 0.98 * SCALE[0],
  /** Петля двери: вбок и вперёд. */
  hinge: [1.06 * SCALE[0], (0.95 + SHIFT) * SCALE[2]] as const,
  /** Сдвиг водителя из обычного купе на среднее место. */
  driver: [-0.38, -0.02, 0.1] as const,
  /** Фары и фонари: вбок, вверх, вперёд. */
  head: [0.57, 0.67, 2.1] as const, tail: [0.41, 0.98, -1.7] as const,
  ID: { paint: 0, trim: 1, black: 2, glass: 3, lining: 4, seat: 5, metal: 6, dash: 7, plate: 8, signal: 9, brake: 10, head: 11, mirror: 12, caliper: 13, disc: 14, tyre: 15, tread: 16, rim: 17 },
} as const;
