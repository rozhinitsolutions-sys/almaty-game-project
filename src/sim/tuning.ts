import { CONFIG, type CarSpec } from '../config';

/** Доработки машины: мотор, шины, тормоза и закись азота. Уровень 0 — как с завода. */
export const PARTS = ['engine', 'tires', 'brakes', 'nitro'] as const;
export type Part = (typeof PARTS)[number];
export type Tune = Record<Part, number>;
const T = CONFIG.tuning;
export const stockTune = (): Tune => ({ engine: 0, tires: 0, brakes: 0, nitro: 0 });

/** Та же машина с доработками. Без доработок возвращает исходную. */
export function tuned(spec: CarSpec, t: Tune): CarSpec {
  if (!t.engine && !t.tires && !t.brakes) return spec;
  const g = 1 + T.tires[t.tires]!;
  return {
    ...spec, engine: { ...spec.engine, peakTorque: spec.engine.peakTorque * (1 + T.engine[t.engine]!) }, brakeForce: spec.brakeForce * (1 + T.brakes[t.brakes]!),
    tire: { ...spec.tire, frontGrip: spec.tire.frontGrip * g, rearGrip: spec.tire.rearGrip * g },
  };
}
