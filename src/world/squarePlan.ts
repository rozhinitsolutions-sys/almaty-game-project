type P2 = readonly [number, number];
/** Сквер на месте бывшей резиденции: середина и полуоси пруда, ширина дорожек. */
export const SQUARE = { x: 214, z: 3184, a: 22, b: 15, path: 3.2, turn: 0.087, long: 40, wide: 40 } as const;
/** Точка сквера: t вдоль, o поперёк. */
export const squareAt = (t: number, o: number): P2 => { const c = Math.cos(SQUARE.turn), s = Math.sin(SQUARE.turn); return [SQUARE.x + t * c + o * s, SQUARE.z - t * s + o * c]; };
