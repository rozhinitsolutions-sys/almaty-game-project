import { CONFIG, type CarSpec } from '../config';
import { CAR_SHAPES } from './carShapes';

const { cab, offroad } = CONFIG.cars;
/** Как едет каждая модель из потока, если её угнать: название, масса, сила мотора, во сколько раз выше центр масс, похожа ли на вездеход. */
const DRIVE: readonly (readonly [string, number, number, number, boolean, number])[] = [
  ['Седан', 1.12, 1.25, 1, false, 1], ['Хэтчбек', 1, 0.95, 1, false, 1.1], ['Кроссовер', 1.35, 1.4, 1.14, false, 0.92],
  ['Большой внедорожник', 1.05, 1.05, 0.98, true, 0.8], ['Микроавтобус', 1.75, 1.6, 1.34, false, 0.72], ['Седан', 1, 1, 1, false, 1.06],
];
/** Модель спорткара: у неё свой рисунок и настоящие настройки «Жебе GT». */
export const RARE = 6;
export const KIND_SPECS: readonly CarSpec[] = CONFIG.traffic.kinds.map((k, i): CarSpec => {
  if (i === RARE) return CONFIG.cars.sport;
  const [name, mass, power, tall, big, voice] = DRIVE[i]!, c = CAR_SHAPES[i]!, base = big ? offroad : cab, m = big ? offroad.mass * mass : cab.mass * mass;
  const [front, rear] = c.axles, w = k.width / 2, y = big ? 0.46 : k.height > 2 ? 0.55 : 0.39, ride = c.wheel + (big ? 0.46 : k.height > 2 ? 0.45 : 0.35);
  return {
    ...base, name, mass: m, yawInertia: base.yawInertia * mass * (k.length / 4.5) ** 2, cgToFront: front, cgToRear: -rear, cgHeight: base.cgHeight * tall,
    halfTrack: c.front[3]![0] - 0.115, wheelRadius: c.wheel, rideHeight: ride, halfSize: { x: w - 0.02, y, z: k.length / 2 - 0.05 }, roof: k.height, offroad: big ? 0.5 : i === 2 ? 0.2 : 0,
    look: { shape: c.id, seat: base.look.seat, sign: base.look.sign, hood: [k.height * 0.4, 0.6], voice: { ...base.look.voice, pipe: base.look.voice.pipe / voice, intake: base.look.voice.intake * voice } },
    engine: { ...base.engine, peakTorque: base.engine.peakTorque * power }, brakeForce: base.brakeForce * mass,
  };
});
