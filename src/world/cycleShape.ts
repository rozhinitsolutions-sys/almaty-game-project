/**
 * Размеры велосипеда и самоката, м: по ним строится модель и садится человек. Начало на земле посередине между осями, +z вперёд, +x влево.
 * Городской велосипед с рамой около 52 см и колёсами 28 дюймов; самокат из проката с колёсами 10 дюймов.
 */
export const BIKE = {
  wheel: 0.345, rear: -0.53, front: 0.53, bottom: [0.285, -0.095], crank: 0.17, foot: 0.125,
  saddle: [0.945, -0.335], head: [[0.79, 0.325], [0.95, 0.268]], grip: [0.285, 1.045, 0.235],
} as const;
export const KICK = { wheel: 0.127, rear: -0.44, front: 0.44, deck: 0.165, stem: [[0.2, 0.385], [1.1, 0.215]], grip: [0.235, 1.1, 0.195] } as const;
/** Точка руля после поворота: ось рулевой колонки в раме почти вертикальна. */
export function turned(x: number, z: number, axis: number, steer: number, out: { x: number; z: number }): void {
  const c = Math.cos(steer), s = Math.sin(steer), d = z - axis; out.x = x * c + d * s; out.z = axis - x * s + d * c;
}
