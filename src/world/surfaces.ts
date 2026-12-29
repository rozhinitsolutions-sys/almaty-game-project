/** Поверхности города: порядок слоёв в текстуре, размер повтора в метрах, сила рельефа. Общие для сборщика и игры. */
export const SURFACE_SIZE = 1024;
export interface Surface { name: string; metres: number; /** Перепад высот, м. */ relief: number; rough: number; /** Цвет даёт палитра, текстура только узор. */ neutral?: boolean }
export const SURFACES: readonly Surface[] = [
  { name: 'asphalt', metres: 4, relief: 0.007, rough: 0.92 },
  { name: 'paving', metres: 2.5, relief: 0.008, rough: 0.86 },
  { name: 'concrete', metres: 2.2, relief: 0.004, rough: 0.9, neutral: true },
  { name: 'soil', metres: 3.6, relief: 0.03, rough: 0.98 },
  { name: 'grass', metres: 2.6, relief: 0.04, rough: 0.97 },
  { name: 'plaster', metres: 3, relief: 0.0018, rough: 0.93, neutral: true },
  { name: 'brick', metres: 2, relief: 0.012, rough: 0.92, neutral: true },
  { name: 'stone', metres: 2, relief: 0.008, rough: 0.72, neutral: true },
  { name: 'bitumen', metres: 4, relief: 0.008, rough: 0.95, neutral: true },
  { name: 'metal', metres: 2, relief: 0.035, rough: 0.5, neutral: true },
  { name: 'bark', metres: 0.9, relief: 0.03, rough: 0.96 },
  { name: 'birch', metres: 0.9, relief: 0.008, rough: 0.85 },
];
export const SURFACE = Object.fromEntries(SURFACES.map((s, i) => [s.name, i])) as Record<'asphalt' | 'paving' | 'concrete' | 'soil' | 'grass' | 'plaster' | 'brick' | 'stone' | 'bitumen' | 'metal' | 'bark' | 'birch', number>;
