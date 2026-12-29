import type { Rect } from './format';

export type SurfaceKind = 'asphalt' | 'paving' | 'ground' | 'grass' | 'ditch';

/** Регулярная сетка рельефа. Одни и те же треугольники идут в рендер и в физику. */
export interface Terrain {
  size: number;
  cells: number;
  vertices: Float32Array;
  indices: Uint32Array;
}

export interface RoadSample {
  x: number;
  z: number;
  /** Единичная касательная. */
  tx: number;
  tz: number;
  /** Кривизна: плюс — поворот налево (к +X при движении на +Z). */
  curvature: number;
  s: number;
}

export interface Road {
  closed: boolean;
  halfWidth: number;
  samples: RoadSample[];
}

/** Неподвижная коробка (ограждение). */
export interface StaticBox {
  kind: 'barrier';
  x: number; y: number; z: number;
  hx: number; hy: number; hz: number;
  yaw: number;
}

/** Клин: низкий край на -Z, высокий на +Z (в своих осях). */
export interface Ramp {
  x: number; y: number; z: number;
  yaw: number;
  width: number; length: number; height: number;
}

export interface Prop {
  kind: 'cone' | 'crate';
  x: number; y: number; z: number;
  yaw: number;
}

export interface Tree {
  x: number; y: number; z: number;
  scale: number;
  yaw: number;
  kind: 'poplar' | 'round';
}

export interface Pose { x: number; y: number; z: number; yaw: number }

/** Общее для всех карт: этого достаточно машине, камере и физике. */
export interface WorldModel {
  barriers: StaticBox[];
  props: Prop[];
  spawn: Pose;
  /** Верх земли или дороги. y — откуда смотрим: на развязках в два этажа берётся поверхность под этой высотой. */
  heightAt(x: number, z: number, y?: number): number;
  /** Ближайшее безопасное место на дороге. */
  nearestRoadPose(x: number, z: number, yaw: number, out: Pose): Pose;
  /** Прямоугольник, за которым карта кончается, м. */
  bounds: Rect;
}

export interface TestgroundModel extends WorldModel {
  kind: 'testground';
  terrain: Terrain;
  roads: Road[];
  ramps: Ramp[];
  trees: Tree[];
  /** Расстояние до края асфальта: плюс внутри, минус снаружи. */
  asphaltDistance(x: number, z: number): number;
  surfaceAt(x: number, z: number): SurfaceKind;
}
