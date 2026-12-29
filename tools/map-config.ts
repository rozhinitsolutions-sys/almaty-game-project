/** Общие параметры карты для скриптов подготовки. */
export const RELEASE = '2026-12-16.0';
/** Пересечение Жибек Жолы и Панфилова. */
export const CENTER = { lat: 43.262, lon: 76.943 };
/** Скачиваемый прямоугольник, метры от центра: от Райымбека на севере до предгорий, на востоке за Кок-Тобе. */
export const FETCH = { x0: -8200, z0: -2200, x1: 5400, z1: 9800 };

/** Весь город с аэропортом и предгорьями: простые объёмы и дороги, вид с самолёта. Кратно километру. */
export const REGION = { x0: -17000, z0: -15000, x1: 14000, z1: 16000 };

/** Подробная земля, тайлы по 250 м включительно: от Райымбека до начала дороги на Медеу, от озера Сайран до Кок-Тобе. */
export const DETAIL = { x0: -28, z0: -3, x1: 12, z1: 26 };
/** Рельеф и дома вокруг. */
export const OUTER = { x0: -32, z0: -7, x1: 16, z1: 30 };
/** Кусок сборки: столько тайлов по стороне считает один поток. */
export const BLOCK = 4;

const M_LAT = 111132.95 - 559.85 * Math.cos((2 * CENTER.lat * Math.PI) / 180);
const M_LON = 111412.88 * Math.cos((CENTER.lat * Math.PI) / 180) - 93.5 * Math.cos((3 * CENTER.lat * Math.PI) / 180);

/** Локальная проекция: x на восток, z на юг. */
export const lonLatToMeters = (lon: number, lat: number): [number, number] => [(lon - CENTER.lon) * M_LON, (CENTER.lat - lat) * M_LAT];
export const metersToLonLat = (x: number, z: number): [number, number] => [CENTER.lon + x / M_LON, CENTER.lat - z / M_LAT];

/** Геометрия в tools/raw: сантиметры, каждая точка записана сдвигом от предыдущей. */
export type RawGeometry = number | RawGeometry[];
export function packLine(points: readonly (readonly number[])[]): number[] {
  const out: number[] = [];
  let px = 0, pz = 0;
  for (const p of points) {
    const [x, z] = lonLatToMeters(p[0]!, p[1]!);
    const cx = Math.round(x * 100), cz = Math.round(z * 100);
    out.push(cx - px, cz - pz);
    px = cx; pz = cz;
  }
  return out;
}
export function unpackLine(g: readonly number[]): [number, number][] {
  const out: [number, number][] = [];
  let x = 0, z = 0;
  for (let i = 0; i < g.length; i += 2) { x += g[i]!; z += g[i + 1]!; out.push([x / 100, z / 100]); }
  return out;
}
