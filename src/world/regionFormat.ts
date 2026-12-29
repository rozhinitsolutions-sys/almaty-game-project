/** Весь город с воздуха: общие числа сборщика (tools/build-region.ts) и игры. */
/** Шаг сетки высот и клетка, которой подгружаются дома и дороги, м. */
export const LAND_STEP = 50, REGION_CELL = 1000;
/** Высоты хранятся в дециметрах, места домов и дорог по полметра. */
export const LAND_UNIT = 0.1, SPOT = 0.5;
/** Байт вида дома: фасад, крыша, жилой ли. */
export const boxStyle = (facade: number, roof: number, homes: boolean): number => facade | (roof << 4) | (homes ? 128 : 0);
/** Виды лент на земле. */
export const LINE = { highway: 0, main: 1, middle: 2, street: 3, yard: 4, rail: 5, water: 6 } as const;
export interface Airfield {
  /** Ось полосы от начала к концу, ширина и номера у торцов. */
  runways: { ax: number; az: number; bx: number; bz: number; width: number; marks: [string, string]; paved: 'concrete' | 'asphalt' }[];
  taxiways: { line: number[]; width: number }[];
  aprons: number[][];
  /** Готовый к взлёту самолёт игрока и стоянки чужих. */
  start: { x: number; z: number; yaw: number };
  stands: { x: number; z: number; yaw: number }[];
}
export interface RegionInfo {
  x0: number; z0: number; x1: number; z1: number;
  palette: number[];
  /** Карта поверхностей: точек по сторонам и метров в точке. */
  map: { w: number; h: number; texel: number };
  airfield: Airfield;
  gorge: GorgeInfo;
}
/** Уточнённая клетка рельефа у дороги на Медеу делится на столько частей; высоты в пяти сантиметрах. */
export const FINE = 10, FINE_UNIT = 0.05;
/** Высоты уточнённых клеток хранятся от этой отметки: иначе склоны выше 1600 м не помещаются в 16 разрядов. */
export const FINE_BASE = 1000;
export interface Pad { x: number; z: number; a: number; b: number; yaw: number; y: number; paved: boolean }
export interface GorgeInfo {
  /** Метров между точками оси. */
  step: number;
  ways: { name: string; width: number; n: number }[];
  pads: Pad[];
}
