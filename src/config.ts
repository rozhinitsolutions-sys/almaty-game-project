/** Все настройки игры. Единицы: метры, секунды, килограммы, ньютоны, радианы. */

export interface CarSpec {
  name: string;
  mass: number;
  /** Момент инерции вокруг вертикальной оси. */
  yawInertia: number;
  /** Расстояние от центра масс до передней и задней оси. */
  cgToFront: number;
  cgToRear: number;
  cgHeight: number;
  halfTrack: number;
  wheelRadius: number;
  /** Высота центра кузова над землёй в покое. */
  rideHeight: number;
  halfSize: { x: number; y: number; z: number };
  /** Высота крыши над землёй. */
  roof: number;
  /** Вездеход: насколько рыхлая земля и арык не мешают, 0..1. */
  offroad: number;
  /** Силуэт из src/world/carShapes.ts, место пассажира, проблесковые огни (высота, вперёд), камера на капоте от середины кузова и высота голоса мотора. */
  look: { shape: string; seat: readonly [number, number, number]; sign: readonly [number, number]; hood: readonly [number, number]; /** Голос мотора: цилиндры, неровность вспышек, длина выпуска в метрах, хрип, впуск и яркость, 0..1. */ voice: { cylinders: number; uneven: number; pipe: number; rasp: number; intake: number; electric?: number; open: number } };
  engine: {
    peakTorque: number;
    idleRpm: number;
    redlineRpm: number;
    upshiftRpm: number;
    downshiftRpm: number;
    gears: readonly number[];
    reverseGear: number;
    finalDrive: number;
    efficiency: number;
    shiftTime: number;
    coastBrake: number;
    /** Электромотор: до стольких оборотов тянет в полную силу, дальше держит мощность. Одна передача. */
    electric?: number;
  };
  /** Доля тяги на передней оси: 0 задний привод, 1 передний. */
  driveFront: number;
  brakeForce: number;
  brakeFrontShare: number;
  tire: {
    frontGrip: number;
    rearGrip: number;
    /** Крутизна кривой сцепления (B) и её форма (C). */
    frontStiffness: number;
    rearStiffness: number;
    shape: number;
    /** Доля бокового сцепления, которая остаётся при полной пробуксовке. */
    slideGrip: number;
    /** Сцепление заблокированных ручником колёс. */
    handbrakeGrip: number;
  };
  steer: {
    maxAngle: number;
    /** Насколько можно вывернуть руль сверх предела сцепления. */
    gripMargin: number;
    /** Скорость поворота руля, долей полного хода в секунду. */
    rate: number;
    returnRate: number;
    /** Автоматическое контрруление в заносе, 0..1. */
    driftAssist: number;
  };
  /** Занос под газом: насколько отпускает зад и сколько руля добавляется. */
  powerSlide: {
    rearLoss: number;
    extraSteer: number;
    /** Угол заноса при руле прямо и при полном руле в поворот. */
    baseAngle: number;
    steerAngle: number;
    /** Жёсткость удержания угла, 1/с. */
    angleGain: number;
    yawGain: number;
  };
  /** Угол заноса, после которого машину мягко удерживает от разворота. */
  maxDriftAngle: number;
  driftHold: number;
  dragCoef: number;
  rollingForce: number;
  suspension: { travel: number; frequency: number; damping: number };
  /** Видимый крен и клевок: радиан на м/с² и пружина. */
  body: { rollPerG: number; pitchPerG: number; frequency: number; damping: number };
}

const oldSedan: CarSpec = {
  name: 'Тулпар-1500',
  mass: 1150,
  yawInertia: 1700,
  cgToFront: 1.2,
  cgToRear: 1.28,
  cgHeight: 0.5,
  halfTrack: 0.7,
  wheelRadius: 0.31,
  rideHeight: 0.62,
  halfSize: { x: 0.8, y: 0.36, z: 2.08 },
  roof: 1.42,
  offroad: 0,
  look: { shape: 'classic', seat: [0.34, 0.545, -0.7], sign: [1.425, -0.36], hood: [0.5, 0.62], voice: { cylinders: 4, uneven: 0.34, pipe: 3.1, rasp: 1, intake: 0.5, open: 0.5 } },
  engine: {
    peakTorque: 205,
    idleRpm: 850,
    redlineRpm: 6400,
    upshiftRpm: 5700,
    downshiftRpm: 2500,
    gears: [3.4, 2.15, 1.5, 1.12, 0.88],
    reverseGear: 3.4,
    finalDrive: 3.9,
    efficiency: 0.9,
    shiftTime: 0.22,
    coastBrake: 650,
  },
  driveFront: 0,
  brakeForce: 11500,
  brakeFrontShare: 0.64,
  tire: {
    frontGrip: 1.08,
    rearGrip: 1.16,
    frontStiffness: 9,
    rearStiffness: 11,
    shape: 1.4,
    slideGrip: 0.55,
    handbrakeGrip: 0.7,
  },
  steer: { maxAngle: 0.62, gripMargin: 0.08, rate: 3.2, returnRate: 4.6, driftAssist: 0.8 },
  powerSlide: { rearLoss: 0.2, extraSteer: 0.09, baseAngle: 0.22, steerAngle: 0.4, angleGain: 2.6, yawGain: 5 },
  maxDriftAngle: 0.8,
  driftHold: 9,
  dragCoef: 0.55,
  rollingForce: 170,
  suspension: { travel: 0.3, frequency: 1.55, damping: 0.42 },
  body: { rollPerG: 0.1, pitchPerG: 0.065, frequency: 1.7, damping: 0.38 },
};

/** Рабочая лошадка: 4,48 × 1,73 × 1,51 м, база 2,62 м, передний привод, мотор 1,5 л. Мягкая, предсказуемая, в занос идёт неохотно. */
const cab: CarSpec = {
  name: 'Кобыз 1.5', mass: 1170, yawInertia: 1780, cgToFront: 1.26, cgToRear: 1.36, cgHeight: 0.54, halfTrack: 0.735, wheelRadius: 0.31, rideHeight: 0.66,
  halfSize: { x: 0.85, y: 0.39, z: 2.2 }, roof: 1.5, offroad: 0,
  look: { shape: 'cab', seat: [-0.36, 0.6, -0.86], sign: [1.505, -0.42], hood: [0.5, 0.6], voice: { cylinders: 4, uneven: 0.12, pipe: 2.7, rasp: 0.55, intake: 0.7, open: 0.22 } },
  engine: { ...oldSedan.engine, peakTorque: 178, redlineRpm: 6300, upshiftRpm: 5600, downshiftRpm: 2300, gears: [3.75, 2.2, 1.48, 1.1, 0.86], finalDrive: 4.1, efficiency: 0.91, shiftTime: 0.24, coastBrake: 620 },
  driveFront: 1, brakeForce: 12500, brakeFrontShare: 0.68,
  tire: { ...oldSedan.tire, frontGrip: 1.1, rearGrip: 1.16, frontStiffness: 9.5 },
  steer: { ...oldSedan.steer, rate: 3.1 }, powerSlide: { ...oldSedan.powerSlide, rearLoss: 0.06 },
  maxDriftAngle: 0.7, driftHold: 9, dragCoef: 0.5, rollingForce: 165,
  suspension: { travel: 0.3, frequency: 1.5, damping: 0.45 },
  body: { rollPerG: 0.095, pitchPerG: 0.06, frequency: 1.6, damping: 0.42 },
};

/** Внедорожник: высокий, тяжёлый, полный привод. Валится в поворотах, зато едет по целине и через арык. */
const offroad: CarSpec = {
  name: 'Аркар 4×4', mass: 2050, yawInertia: 3500, cgToFront: 1.38, cgToRear: 1.4, cgHeight: 0.74, halfTrack: 0.81, wheelRadius: 0.41, rideHeight: 0.96,
  halfSize: { x: 0.95, y: 0.5, z: 2.24 }, roof: 1.92, offroad: 0.85,
  look: { shape: 'offroad', seat: [0.4, 0.93, -0.84], sign: [1.925, -0.2], hood: [0.52, 0.6], voice: { cylinders: 8, uneven: 0.42, pipe: 3.9, rasp: 0.8, intake: 0.9, open: 0.36 } },
  engine: { peakTorque: 430, idleRpm: 720, redlineRpm: 5200, upshiftRpm: 4500, downshiftRpm: 1900, gears: [3.7, 2.3, 1.55, 1.15, 0.86, 0.68], reverseGear: 3.6, finalDrive: 4.1, efficiency: 0.86, shiftTime: 0.3, coastBrake: 1300 },
  driveFront: 0.48, brakeForce: 19000, brakeFrontShare: 0.62,
  tire: { frontGrip: 0.98, rearGrip: 1.04, frontStiffness: 7.5, rearStiffness: 9, shape: 1.35, slideGrip: 0.6, handbrakeGrip: 0.66 },
  steer: { maxAngle: 0.6, gripMargin: 0.08, rate: 2.5, returnRate: 3.6, driftAssist: 0.8 },
  powerSlide: { rearLoss: 0.12, extraSteer: 0.06, baseAngle: 0.18, steerAngle: 0.3, angleGain: 2.4, yawGain: 4 },
  maxDriftAngle: 0.7, driftHold: 9, dragCoef: 0.95, rollingForce: 320,
  suspension: { travel: 0.42, frequency: 1.25, damping: 0.4 },
  body: { rollPerG: 0.135, pitchPerG: 0.085, frequency: 1.25, damping: 0.36 },
};
/** Спорткар: низкий, мощный, задний привод. Требует аккуратного газа. */
const sport: CarSpec = {
  name: 'Жебе GT', mass: 1340, yawInertia: 2050, cgToFront: 1.375, cgToRear: 1.375, cgHeight: 0.44, halfTrack: 0.86, wheelRadius: 0.372, rideHeight: 0.565,
  halfSize: { x: 0.97, y: 0.34, z: 2.12 }, roof: 1.17, offroad: 0,
  look: { shape: 'coupe', seat: [-0.4, 0.4, -0.22], sign: [1.165, -0.2], hood: [0.42, 0.55], voice: { cylinders: 6, uneven: 0.1, pipe: 1.9, rasp: 1.15, intake: 1.1, open: 0.85 } },
  engine: { peakTorque: 440, idleRpm: 950, redlineRpm: 8200, upshiftRpm: 7600, downshiftRpm: 3600, gears: [3.1, 2.1, 1.6, 1.28, 1.05, 0.86], reverseGear: 3.2, finalDrive: 4.1, efficiency: 0.92, shiftTime: 0.09, coastBrake: 900 },
  driveFront: 0, brakeForce: 18500, brakeFrontShare: 0.6,
  tire: { frontGrip: 1.34, rearGrip: 1.44, frontStiffness: 11, rearStiffness: 13, shape: 1.42, slideGrip: 0.56, handbrakeGrip: 0.7 },
  steer: { maxAngle: 0.6, gripMargin: 0.07, rate: 3.8, returnRate: 5.4, driftAssist: 0.85 },
  powerSlide: { rearLoss: 0.22, extraSteer: 0.09, baseAngle: 0.24, steerAngle: 0.42, angleGain: 2.8, yawGain: 5.4 },
  maxDriftAngle: 0.85, driftHold: 9, dragCoef: 0.4, rollingForce: 190,
  suspension: { travel: 0.2, frequency: 2.1, damping: 0.5 },
  body: { rollPerG: 0.045, pitchPerG: 0.035, frequency: 2.3, damping: 0.5 },
};
/** Электрический лифтбек: тяжёлая батарея внизу, задний привод, тяга сразу и без передач. */
const volt: CarSpec = {
  ...cab, name: 'Найзагай E', mass: 1760, yawInertia: 2750, cgToFront: 1.44, cgToRear: 1.43, cgHeight: 0.43, halfTrack: 0.79, wheelRadius: 0.335, rideHeight: 0.645,
  halfSize: { x: 0.91, y: 0.37, z: 2.28 }, roof: 1.43,
  look: { shape: 'volt', seat: [-0.39, 0.52, -0.92], sign: [1.43, -0.4], hood: [0.48, 0.6], voice: { cylinders: 4, uneven: 0, pipe: 1, rasp: 0.5, intake: 0.5, open: 0.5, electric: 1 } },
  engine: { peakTorque: 385, idleRpm: 200, redlineRpm: 16000, upshiftRpm: 99999, downshiftRpm: 0, gears: [1], reverseGear: 1, finalDrive: 9, efficiency: 0.94, shiftTime: 0, coastBrake: 2100, electric: 5200 },
  driveFront: 0, brakeForce: 20500, brakeFrontShare: 0.6,
  tire: { ...oldSedan.tire, frontGrip: 1.22, rearGrip: 1.32, frontStiffness: 10.5, rearStiffness: 12.5 },
  steer: { ...oldSedan.steer, maxAngle: 0.6, rate: 3.5, returnRate: 5 }, powerSlide: { ...oldSedan.powerSlide, rearLoss: 0.14 },
  maxDriftAngle: 0.75, dragCoef: 0.37, rollingForce: 210,
  suspension: { travel: 0.24, frequency: 1.8, damping: 0.5 }, body: { rollPerG: 0.055, pitchPerG: 0.05, frequency: 2, damping: 0.5 },
};
/** Электрический кроссовер: спокойнее и выше, передний привод, мягкая подвеска. */
const breeze: CarSpec = {
  ...volt, name: 'Самал EV', mass: 1690, yawInertia: 2600, cgToFront: 1.37, cgToRear: 1.35, cgHeight: 0.52, halfTrack: 0.8, wheelRadius: 0.35, rideHeight: 0.72,
  halfSize: { x: 0.915, y: 0.42, z: 2.14 }, roof: 1.62, offroad: 0.25,
  look: { shape: 'breeze', seat: [-0.39, 0.66, -0.78], sign: [1.62, -0.4], hood: [0.5, 0.6], voice: { ...volt.look.voice, pipe: 1.4 } },
  engine: { ...volt.engine, peakTorque: 290, redlineRpm: 14000, finalDrive: 9.6, electric: 4700, coastBrake: 1900 },
  driveFront: 1, brakeForce: 18500, brakeFrontShare: 0.66,
  tire: { ...oldSedan.tire, frontGrip: 1.14, rearGrip: 1.2, frontStiffness: 9.5 }, powerSlide: { ...oldSedan.powerSlide, rearLoss: 0.05 }, maxDriftAngle: 0.7,
  dragCoef: 0.5, rollingForce: 215, suspension: { travel: 0.3, frequency: 1.5, damping: 0.46 }, body: { rollPerG: 0.085, pitchPerG: 0.055, frequency: 1.6, damping: 0.44 },
};
/** Деловой седан: шесть цилиндров, восемь передач, тихий и ровный на трассе. */
const falcon: CarSpec = {
  ...cab, name: 'Сункар 3.5', mass: 1560, yawInertia: 2550, cgToFront: 1.4, cgToRear: 1.42, cgHeight: 0.52, halfTrack: 0.785, wheelRadius: 0.335, rideHeight: 0.66,
  halfSize: { x: 0.9, y: 0.38, z: 2.33 }, roof: 1.445,
  look: { shape: 'falcon', seat: [-0.39, 0.54, -0.94], sign: [1.445, -0.42], hood: [0.5, 0.6], voice: { cylinders: 6, uneven: 0.06, pipe: 2.9, rasp: 0.45, intake: 0.75, open: 0.24 } },
  engine: { ...cab.engine, peakTorque: 356, idleRpm: 700, redlineRpm: 6600, upshiftRpm: 6000, downshiftRpm: 2000, gears: [4.6, 2.9, 1.95, 1.45, 1.2, 1, 0.8, 0.67], reverseGear: 3.9, finalDrive: 2.9, efficiency: 0.92, shiftTime: 0.16, coastBrake: 700 },
  driveFront: 1, brakeForce: 17000, tire: { ...cab.tire, frontGrip: 1.17, rearGrip: 1.23, frontStiffness: 10 }, dragCoef: 0.42, rollingForce: 185,
  suspension: { travel: 0.28, frequency: 1.55, damping: 0.48 }, body: { rollPerG: 0.075, pitchPerG: 0.055, frequency: 1.7, damping: 0.46 },
};
/** Патрульный вездеход: тот же «Аркар», но с мотором посильнее и цепкими шинами. */
const patrol: CarSpec = {
  ...offroad, name: 'Патруль', mass: 1900, look: { ...offroad.look, voice: { cylinders: 6, uneven: 0.2, pipe: 3.3, rasp: 0.6, intake: 0.8, open: 0.3 } },
  engine: { ...offroad.engine, peakTorque: 560 }, brakeForce: 23000,
  tire: { ...offroad.tire, frontGrip: 1.12, rearGrip: 1.22 }, steer: { ...offroad.steer, rate: 3.6, returnRate: 5 },
  powerSlide: { ...offroad.powerSlide, rearLoss: 0.04 },
};
export type CarId = 'oldSedan' | 'offroad' | 'sport' | 'cab' | 'volt' | 'breeze' | 'falcon';

export const CONFIG = {
  sim: {
    step: 1 / 60,
    /** Не больше стольких шагов за кадр: иначе медленный кадр тормозит следующий. */
    maxStepsPerFrame: 5,
    tireSubsteps: 4,
    gravity: 9.81,
  },
  /**
   * Сбитые столбы. kinds: номер предмета — с какой скорости сближения падает, м/с, сколько скорости теряет машина в 1,5 т, высота, м.
   * least — медленнее не проверяем, back — на каком расстоянии от игрока упавшее убирают и ставят новое, most — сколько лежит одновременно.
   */
  felled: {
    least: 2, back: 620, most: 60, bounce: 0.22, grip: 5, mass: 1500, toss: 0.55,
    kinds: { 0: [6.5, 3.2, 7.7], 1: [5, 1, 0.8], 2: [2.5, 0.25, 0.9], 3: [4, 0.9, 0.8], 6: [2.5, 0.5, 1], 7: [2.5, 0.4, 1.1], 8: [5, 1, 0.8], 10: [6, 2, 2.6], 100: [6.5, 2.8, 6], 101: [3, 0.5, 3.1] } as Record<number, readonly [number, number, number]>,
  },
  /**
   * Поломки машины игрока. from — удар слабее, м/с, не оставляет следа; gain — сколько битости за каждый м/с сверх него, most — не больше за один удар.
   * weak — с какой битости переда мотор слабеет и сколько силы теряет совсем; pull — на сколько битый бок уводит руль, рад.
   * smoke — с какой битости переда идёт дым и когда он чёрный. ask — с какой общей битости предлагают ремонт, price — ₸ за полностью разбитую, shop — доля этой цены в салоне.
   */
  damage: { from: 2.6, gain: 0.05, most: 0.8, weak: [0.6, 0.55], pull: 0.045, smoke: [0.55, 0.85], ask: 0.3, price: 9000, shop: 0.5 },
  /** Общее для всех машин. */
  driving: {
    /** Педали: доля хода в секунду при нажатии и отпускании. С клавиш газ и тормоз нарастают, как от ноги. */
    gas: [4.5, 9], brake: [7, 14],
    /** На скорости руль крутят медленнее: с какой скорости, на скольких м/с до предела и насколько. */
    calm: { from: 12, over: 28, loss: 0.45 },
    /** Руль трогается и останавливается плавно: во сколько раз частота его хода выше steer.rate (в городе и на трассе, между скоростями from, м/с) и returnRate. */
    hand: { turn: [4.8, 2.4], from: [7, 18], back: 4.2 },
    /** Как быстро рука останавливает руль, когда клавишу отпустили, 1/с. */
    release: 30,
    /** Машина сама гасит рыскание: сила, 1/с, с какой скорости, м/с, при каком угле заноса отпускает и доля предела сцепления в повороте. */
    steady: { gain: 7, from: [6, 16], slide: [0.14, 0.26], most: 0.94 },
    /** Сколько сцепления теряет ось, когда поворот перекладывает вес на внешние колёса: спереди и сзади. */
    sideways: [0.13, 0.1],
    /** Догруженное колесо держит лучше, но не вдвое: доля прибавки и предел. */
    load: { gain: 0.6, most: 1.35, rate: 14 },
    /** Удар не подбрасывает машину быстрее этого, м/с: тяжёлые кузова мнутся, а не отскакивают. */
    hop: 2.5,
  },
  cars: { oldSedan, offroad, sport, cab, volt, breeze, falcon },
  /** Сцепление, сопротивление и высота мелких неровностей, м. */
  surfaces: {
    asphalt: { grip: 1, drag: 0, rough: 0 },
    paving: { grip: 0.95, drag: 60, rough: 0.005 },
    ground: { grip: 0.76, drag: 450, rough: 0.02 },
    grass: { grip: 0.64, drag: 900, rough: 0.026 },
    /** Арык: колесо проваливается, тяги почти нет, вода и стенки тормозят. */
    ditch: { grip: 0.3, drag: 9000, rough: 0.03 },
  },
  city: {
    /** Высота центра карты над морем, м: ноль всех высот в игре. */
    altitude: 785,
    /** Подробная земля и предметы грузятся ближе load и выгружаются дальше unload, м. */
    load: 430,
    unload: 520,
    /** Rapier держит только то, что ближе colliders. */
    colliders: 150,
    dropColliders: 210,
    /** Тайл ближе этого получает столкновения сразу, а не по частям. */
    urgent: 45,
    /** Деревья: до near со всеми ветвями, до mid упрощённые, до far картинкой; fade — на скольких метрах одно сменяет другое. */
    trees: { near: 44, mid: 100, far: 1900, fade: 7 },
    /** Живая трава: сторона ячейки, м, ячеек по стороне круга, высота травинки, м. */
    grass: { cell: 0.26, side: 124, rise: 0.1 },
    /** Через сколько метров пересчитывать, какие деревья какой детализации. */
    refresh: 9,
    fogDensity: 0.00046,
  },
  region: {
    /** До какого расстояния видны мелкие и крупные дома, дороги лентами и отдельные деревья за подробной картой, м. */
    small: 5200, big: 11000, roads: 5200, trees: 1500,
    /** Выше стольких метров над землёй улица под игроком не живёт: ни машин, ни людей, ни подробной земли. */
    street: 240,
  },
  plane: {
    mass: 1000, area: 15.2, span: 10.8,
    /** Моменты инерции: тангаж, рыскание, крен, кг·м². */
    inertia: { pitch: 1750, yaw: 2600, roll: 1250 },
    /** Подъёмная сила: при нулевом угле, на радиан, угол сваливания; прибавка закрылков по положениям. */
    lift: { zero: 0.3, slope: 4.9, stall: 0.27, flaps: [0, 0.42, 0.85] },
    drag: { body: 0.027, induced: 0.052, gear: 0.013, flaps: [0, 0.018, 0.062], side: 0.9 },
    /** Мощность у винта, Вт, и тяга на месте, Н. */
    power: 185000, pull: 4300,
    /** Плотность воздуха над центром города и высота, на которой она падает в e раз. */
    air: 1.13, airFall: 9200,
    /** Рычаг газа и шасси: доля в секунду. */
    lever: 0.55, gearTime: 3.2, flapTime: 2.2,
    /**
     * «Аркада»: наибольший крен и угол набора и снижения, рад; насколько круто уходит к нужному углу и чем это ограничено
     * (push и pull — перегрузка сверх обычной); скорость рулей, сила и успокоение крена; even — как быстро выравнивается, когда рули отпустили.
     */
    arcade: { bank: 0.95, climb: 0.42, dive: 0.62, pitch: 4.2, push: 1.1, pull: 1.7, servo: 18, aileron: 3.4, calm: 0.72, roll: 9.5, even: 1.2 },
    /** Стойки: место колеса, жёсткость, гашение. Нос на +Z, лево +X. */
    wheels: [[0, -1.32, 1.62], [1.32, -1.32, -0.42], [-1.32, -1.32, -0.42]], spring: 52000, damper: 5600, grip: 0.85, brake: 0.42, roll: 0.018,
    /** Касание с большей вертикальной скоростью ломает самолёт, м/с. */
    hard: 6.5,
    /** Ниже стольких метров над землёй под самолётом живёт улица. */
    street: 130,
  },
  heli: {
    /** Площадка у Арбата: место и курс, носом к горам. */
    pad: { x: 44, z: 5, yaw: 0, r: 7.5 },
    /** Высота центра над полозьями, м; радиус винта. */
    skid: 1.4, rotor: 5.2,
    /** Раскрутка и остановка винта, с. С каких оборотов он держит машину. */
    spool: 3.4, wind: 7, lift: 0.82,
    /** Наклон вперёд, назад и в стороны, рад, и как быстро он меняется. */
    tilt: 0.42, bank: 0.55, brake: 0.3, ease: 3.2,
    /** Подъём и снижение, м/с, и насколько резко. */
    climb: 10, sink: 8, pull: 1.6,
    /** Поворот на месте, рад/с. На скорости педали слабее, а поворачивает крен. */
    turn: 1.25,
    /** Сопротивление воздуха: на скорости и вбок. Наибольшая скорость около 240 км/ч. */
    drag: 0.00098, side: 0.35,
    /** Выше винту не хватает воздуха, м над центром города. */
    ceiling: 3600,
    /** Касание быстрее этого ломает машину, м/с; удар корпусом о стену; запас прочности. */
    hard: 6, wall: 8, tough: 24,
    /** «Симулятор»: рычаг шага, доля в секунду. */
    lever: 0.32,
  },
  chute: {
    /** Наибольшая скорость падения плашмя и вниз головой, м/с, и скорость, с которой падающий скользит вбок. */
    flat: 53, dive: 74, track: 13,
    /** Купол: сколько раскрывается, с; скорости вперёд и вниз обычно, на разгоне и на торможении. */
    open: 1.7, glide: [9.5, 4.6], fast: [13.5, 8.2], slow: [5.5, 3.3], turn: 1.15,
    /** Если игрок забыл о куполе, он раскроется сам на такой высоте, м. */
    rescue: 190,
    /** Приземление быстрее этого сбивает с ног, м/с. */
    hard: 6.2,
    /** Ниже этого прыгать нельзя, м; ниже prepare под парашютистом грузится подробная карта. */
    least: 60, prepare: 900,
    /** Прыжок со смотровой: крыло уже раскрыто и летит дальше парашюта, доля обычного снижения. */
    wing: 0.34,
  },
  smog: {
    /** Верх слоя над центром города и насколько он размыт, м. */
    top: 235, soft: 20,
    /** Сколько света гасит метр самого густого смога. */
    dense: 0.0023,
    /** Густота по часам, когда погода меняется: гуще всего утром, вечером печи и пробки. */
    hours: [[0, 0.3], [4, 0.55], [7, 1], [9, 0.95], [11.5, 0.35], [13, 0], [18.5, 0], [21, 0.18], [24, 0.3]],
  },
  clock: {
    /** С какого часа начинается игра. */
    start: 17.2,
    /** Часов игры в секунду: светлая часть суток идёт около 13 минут, ночь около 6. */
    dayRate: 0.0192,
    nightRate: 0.025,
    declination: 0.14,
  },
  /** Герои на выбор: рост, м, волосы, оттенок кожи и гардероб: тело из tools/build-people.ts, обувь и цвета верха и низа. */
  heroes: {
    man: { height: 1.78, hair: 0x1a1411, skin: [0.95, 0.9, 0.84], wear: [
      { title: 'Рубашка', body: 'hero', shoes: 0xcfcbc2, colours: [['Синяя', 0x2f3a4c, 0x39424e], ['Белая', 0xdedcd6, 0x26354e], ['Бордовая', 0x5e2529, 0x1b2334], ['Оливковая', 0x4a5138, 0x4a4a48], ['Чёрная', 0x17181b, 0x1b1d22]] },
      { title: 'Футболка', body: 'heroTee', shoes: 0xdedbd4, colours: [['Белая', 0xe4e2dc, 0x3f5673], ['Чёрная', 0x15171b, 0x26354e], ['Красная', 0x8e2623, 0x1b2334], ['Бирюзовая', 0x1f7f86, 0x3f5673], ['Жёлтая', 0xd29a24, 0x26354e]] },
      { title: 'Костюм', body: 'heroSuit', shoes: 0x1d1714, colours: [['Синий', 0x202c46, 0x202c46], ['Чёрный', 0x15161a, 0x15161a], ['Серый', 0x5a5d62, 0x5a5d62], ['Коричневый', 0x4a372a, 0x4a372a]] },
    ] },
    woman: { height: 1.68, hair: 0x2a1a12, skin: [0.98, 0.93, 0.88], wear: [
      { title: 'Футболка', body: 'heroine', shoes: 0xdedad2, colours: [['Светлая', 0xd9d2c4, 0x3b4a60], ['Чёрная', 0x15171b, 0x1b2334], ['Коралловая', 0xc4574a, 0x3f5673], ['Бирюзовая', 0x1f7f86, 0x26354e], ['Лавандовая', 0x9488b8, 0x5b7089]] },
      { title: 'Платье', body: 'heroineDress', shoes: 0x2a2320, colours: [['Красное', 0x8a1f2c, 0x8a1f2c], ['Чёрное', 0x17171c, 0x17171c], ['Синее', 0x24407a, 0x24407a], ['Изумрудное', 0x1c5a48, 0x1c5a48], ['Песочное', 0xb59468, 0xb59468]] },
      { title: 'Костюм', body: 'heroineSuit', shoes: 0x1d1714, colours: [['Чёрный', 0x17181c, 0x17181c], ['Белый', 0xd8d5cc, 0xd8d5cc], ['Синий', 0x24304c, 0x24304c], ['Пудровый', 0xb5857e, 0xb5857e]] },
    ] },
  },
  walker: { radius: 0.27, height: 1.78, walk: 1.75, run: 5.4, jump: 4.6, knock: 2.4, reach: 1.7, start: 7.5, stop: 10, turn: 9 },
  /**
   * Два колеса. Масса с седоком, кг; сила и мощность ног или мотора, Н и Вт (sprint — стоя на педалях); drag — воздух на единицу
   * массы, 1/м; roll и soft — качение по асфальту и траве; brake м/с²; base — между осями, м; corner — боковое ускорение, м/с²;
   * lock и hand — предел руля и скорость рук, рад и рад/с; top — предел самоката, 25 км/ч.
   */
  cycle: {
    bicycle: { mass: 86, force: 190, power: 260, sprint: 640, drag: 0.0031, roll: 0.006, soft: 0.05, brake: 5.2, base: 1.06, corner: 4.4, lock: 0.75, hand: 2.6, back: 0.9, top: 99 },
    scooter: { mass: 92, force: 150, power: 520, sprint: 520, drag: 0.0036, roll: 0.011, soft: 0.11, brake: 4.4, base: 0.88, corner: 3.4, lock: 0.7, hand: 2.8, back: 0.8, top: 6.94 },
    /** Ось переднего колеса и запас до стены, м; быстрее crash падают, м/с. */
    nose: 0.95,
    crash: 5.2,
    /** Взять со стойки или поднять свой, м. */
    reach: 2.4,
    camera: { distance: 4.7, height: 1.45, follow: 3.4 },
  },
  traffic: {
    /** Машин в памяти и на улицах вокруг игрока днём и ночью. */
    pool: 130,
    day: 112,
    night: 42,
    radius: 380,
    /** Ближе этого появление и исчезновение на глазах заметно, м. */
    hide: 230,
    /** Зазор в очереди, м, и обычное торможение, м/с². */
    gap: 2.1,
    brake: 2.3,
    /** Прождав столько секунд, водитель заставляет себя пропустить. */
    patience: 7,
    /** Застряв на столько, машина убирается, когда её не видно. */
    giveUp: 40,
    /** Через сколько секунд задетая машина встаёт в полосу вплотную к тем, кто её ждёт. */
    share: 6,
    /** Размеры и частота. Порядок тот же, что у моделей в render/cars.ts. */
    kinds: [
      { length: 4.5, width: 1.8, height: 1.45, wheelbase: 2.68, mass: 1350, share: 22 },
      { length: 4.1, width: 1.74, height: 1.5, wheelbase: 2.55, mass: 1150, share: 18 },
      { length: 4.55, width: 1.87, height: 1.68, wheelbase: 2.7, mass: 1600, share: 26 },
      { length: 4.95, width: 1.96, height: 1.88, wheelbase: 2.85, mass: 2200, share: 13 },
      { length: 5.2, width: 1.98, height: 2.25, wheelbase: 3.2, mass: 2100, share: 9 },
      { length: 4.48, width: 1.735, height: 1.51, wheelbase: 2.62, mass: 1170, share: 20 },
      // Редкий спорткар: в потоке его нет, только на стоянках.
      { length: 4.3, width: 1.97, height: 1.17, wheelbase: 2.75, mass: 1340, share: 0 },
    ],
  },
  parked: {
    /** Одно из стольких мест занимает спорткар. */
    rare: 170,
    /** Тела в физике только у машин ближе range, м. */
    bodies: 40,
    range: 45,
    /** Дальше этого припаркованные машины не рисуются, м; не больше стольких сразу. */
    view: 210,
    max: 260,
  },
  people: {
    pool: 120,
    day: 104,
    night: 26,
    radius: 145,
    /** Ближе этого появление человека перед глазами заметно, м. */
    hide: 95,
    run: 4.6,
    /** Нерегулируемый переход: сколько люди ждут, прежде чем машины уступят, и сколько потом едут машины, с. */
    hold: 4,
    flow: 14,
    /** С какой скорости машина сбивает с ног, а не отодвигает, м/с. */
    knock: 2,
  },
  cable: {
    /** Ход канатки и ускоренный, м/с. Не дальше стольких метров от середины станции садятся в кабинку. */
    speed: 6, fast: 46, reach: 15,
  },
  /** Доработки в автосалоне. Прибавка по уровням и цены уровней 1, 2, 3. */
  tuning: {
    engine: [0, 0.1, 0.2, 0.32], tires: [0, 0.03, 0.06, 0.1], brakes: [0, 0.12, 0.24, 0.4], nitro: [0, 1, 2, 3],
    price: { engine: [6000, 14000, 30000], tires: [4000, 9000, 20000], brakes: [3000, 7000, 15000], nitro: [8000, 16000, 32000] },
  },
  /** Серия трюков. */
  stunts: {
    /** Занос: угол, рад, и скорость, м/с, с которых он считается, очки за секунду и сколько очков поднимают множитель. */
    angle: 0.24, slow: 6, rate: 4.2, drift: 350,
    /** С какой скорости считаются обгоны и встречная полоса, м/с. */
    fast: 12,
    /** Обгон впритирку: зазор, м, и совсем близко, насколько быстрее той машины, м/с, очки и доля баллона закиси. */
    pass: { gap: 1.15, near: 0.5, faster: 4, points: 100, gas: 0.12 },
    /** Встречная: насколько левее середины, м, очки за метр, сколько метров поднимают множитель. */
    oncoming: { over: 1, rate: 1.1, step: 180 },
    /** Прыжок: не короче, с, очки за секунду в воздухе. */
    jump: { least: 0.45, rate: 260 },
    /** Скорость: с какой, м/с, очки за каждый м/с сверх неё в секунду, сколько метров поднимают множитель. */
    speed: { from: 30, rate: 1.6, step: 700 },
    /** Больше этого множитель не бывает. Через сколько секунд без трюков серия закрывается. Удар сильнее crash, м/с, её сжигает. */
    mult: 10, calm: 2.8, crash: 2.2,
    /** Наименьшая серия, ₸ за очко и не больше чего за раз. Одна единица опыта за столько очков. */
    least: 60, pay: 1, most: 9000, xp: 12,
    /** Закись: на сколько секунд баллона по уровням, за сколько наполняется сам, ускорение, м/с², и до какой скорости, м/с. */
    burn: [1, 2.6, 4, 6], refill: 45, push: 5.2, top: 72,
  },
  /** Уровень водителя: опыт до второго и на сколько больше до каждого следующего, последний уровень, ₸ за уровень × его номер, на каком дарят закись. За медаль, задание дня и уход от патруля дают опыт. */
  driver: {
    first: 250, grow: 150, top: 50, pay: 1000, nitro: 2, medal: [500, 300, 150], quest: 150, escape: 200,
    titles: [[1, 'Новичок'], [3, 'Местный'], [6, 'Шустрый'], [10, 'Мастер заноса'], [15, 'Гроза Аль-Фараби'], [22, 'Хозяин дороги'], [30, 'Легенда Алматы']] as readonly (readonly [number, string])[],
  },
  /** Испытания на улицах города. */
  trials: {
    kinds: {
      radar: { title: 'Радар', about: 'проехать ворота как можно быстрее', unit: 'км/ч' },
      drift: { title: 'Зона заноса', about: 'набрать очки заноса до финиша', unit: 'очков' },
      pass: { title: 'Впритирку', about: 'обгонять машины вплотную до финиша', unit: 'обгонов' },
    },
    /** Столбы ворот дальше края дороги на aside, м. Ушли в сторону дальше lost, м, или дольше longest, с, — зона прервана. Удар снимает долю очков заноса. */
    aside: 0.9, lost: 32, longest: 240, crash: 0.25,
    /** ₸ за первую, вторую и третью звезду и за новый рекорд без звезды. Опыт за звезду. */
    prize: [1500, 2500, 5000], better: 400, xp: 150,
    /** Насколько «дальше» кажется испытание за каждую уже взятую звезду, м. С какого расстояния начинать снова, м: радару нужен разгон. Скорость, с которой начинается новая попытка, м/с. */
    repeat: 700, run: [320, 260, 200, 140, 90], near: [70, 45, 25], roll: 14,
    /** С какого расстояния видны ворота, м, и сколько сразу. */
    far: 520, show: 3,
    /** id, название, вид, ворота (x, z, курс), финиш зоны (x, z и, где есть разделительная, курс) и цели на три звезды. */
    places: [
      // Первые ворота новичка: на стартовой улице, по прямой.
      { id: 'first', title: 'Байсеитова, у Арбата', kind: 'radar', at: [-41, 176, 0.11], goals: [40, 60, 85] },
      { id: 'abylai', title: 'Абылай Хана, от Арбата вверх', kind: 'radar', at: [-170, 304, 0.09], goals: [80, 110, 165] },
      { id: 'nazarbaev', title: 'Назарбаева, выше Толе би', kind: 'radar', at: [323, 1002, 0.09], goals: [80, 110, 165] },
      { id: 'dostyk', title: 'Достык, к горам', kind: 'radar', at: [1312, 3254, 0.28], goals: [80, 110, 165] },
      { id: 'abay', title: 'Абая, у Назарбаева', kind: 'radar', at: [-151, 2216, -1.47], goals: [80, 120, 170] },
      { id: 'abay-west', title: 'Абая, у цирка', kind: 'radar', at: [-2386, 2404, -1.49], goals: [80, 115, 165] },
      { id: 'farabi', title: 'Аль-Фараби, на запад', kind: 'radar', at: [-1912, 5580, -0.79], goals: [80, 115, 165] },
      { id: 'farabi-east', title: 'Аль-Фараби, к Назарбаева', kind: 'radar', at: [-108, 3947, 2.31], goals: [80, 115, 165] },
      { id: 'sain', title: 'Саина, вниз', kind: 'radar', at: [-6957, 5379, -2.52], goals: [80, 125, 170] },
      { id: 'raimbek', title: 'Райымбека', kind: 'radar', at: [-4333, 202, -1.11], goals: [80, 120, 165] },
      { id: 'vostok', title: 'Восточная объездная', kind: 'radar', at: [2591, 2172, -0.57], goals: [80, 105, 160] },
      { id: 'seifullin', title: 'Сейфуллина, ниже Абая', kind: 'radar', at: [-818, 942, 0.09], goals: [80, 110, 165] },
      { id: 'rozybakiev', title: 'Розыбакиева, у Тимирязева', kind: 'radar', at: [-4218, 3679, 0.11], goals: [80, 110, 165] },
      { id: 'zhandosov', title: 'Жандосова', kind: 'radar', at: [-4704, 4352, -0.81], goals: [80, 115, 165] },
      { id: 'd-arbat', title: 'Панфилова и Гоголя', kind: 'drift', at: [60, -278, 0.09], to: [464, 205], goals: [150, 360, 650] },
      { id: 'd-square', title: 'Площадь Республики', kind: 'drift', at: [-194, 2662, 1.66], to: [481, 2980], goals: [180, 450, 800] },
      { id: 'd-timir', title: 'Тимирязева и Байзакова', kind: 'drift', at: [-2539, 3971, 1.65], to: [-2276, 3600], goals: [120, 300, 530] },
      { id: 'd-lugan', title: 'Луганского, змейка', kind: 'drift', at: [1485, 2530, 0.25], to: [1860, 3697], goals: [210, 520, 930] },
      { id: 'd-ospan', title: 'Оспанова, предгорья', kind: 'drift', at: [2455, 6850, 0], to: [2341, 7473], goals: [130, 320, 570] },
      { id: 'd-koktobe', title: 'Радлова, склон Кок-Тобе', kind: 'drift', at: [2309, 2475, 2.55], to: [2634, 1903], goals: [110, 280, 500] },
      { id: 'd-shym', title: 'Серпантин Шымбулака', kind: 'drift', at: [10000, 13300, 0.8], to: [11050, 14700], goals: [390, 970, 1730] },
      { id: 'p-abay', title: 'Абая, к Достыку', kind: 'pass', at: [-1031, 2313, 1.67], to: [300, 2190, 1.67], goals: [3, 7, 12] },
      { id: 'p-tole', title: 'Толе би', kind: 'pass', at: [-868, 888, -1.47], to: [-2200, 1030, -1.46], goals: [3, 7, 12] },
      { id: 'p-dostyk', title: 'Достык, вверх', kind: 'pass', at: [1750, 4958, 0.27], to: [2250, 5900], goals: [3, 7, 12] },
      { id: 'p-farabi', title: 'Аль-Фараби, на восток', kind: 'pass', at: [-1398, 5109, 2.24], to: [-300, 4120], goals: [3, 7, 12] },
    ] as readonly { id: string; title: string; kind: 'radar' | 'drift' | 'pass'; at: readonly [number, number, number]; to?: readonly [number, number, number?]; goals: readonly [number, number, number] }[],
  },
  /** Гудок: на сколько метров его слышат впереди и сколько секунд пешеход отбегает. */
  honk: { reach: 16, wide: 3 },
  /** Парк на Кок-Тобе. */
  park: {
    /** Посадка не дальше, м. Настил станции ниже рельсов, м. Оборот колеса, с. */
    reach: 4.6, deck: 0.35, wheel: 130,
    /** Сани, м/с: толчок, цепь подъёмника, сами по себе, с отпущенным тормозом, с тормозом, не медленнее. */
    push: 2, chain: 5, cruise: 10, brave: 17, calm: 4, least: 2.2,
    /** Сопротивление воздуха и колёс. */
    drag: 0.006, roll: 0.25,
  },
  race: {
    /** Старт и финиш на петле серпантина, м от её начала и до конца. Очки за занос: угол, с которого он считается, рад, и цена. */
    start: 46, finish: 40, drift: 0.2, rate: 34,
    /** Обратный отсчёт, с. Дальше стольких метров от дороги заезд сорван. Штраф за возврат на дорогу, с. */
    count: 3, lost: 42, reset: 5,
    /** Время золота, серебра и бронзы, с, и призы, ₸. Новый рекорд после золота тоже оплачивается. */
    medals: [165, 192, 228], prize: [25000, 12000, 6000], record: 3000,
    /** Записей призрака в секунду и наибольшая длина заезда, с. */
    ghost: 5, longest: 420,
  },
  rally: {
    /** Гонки с друзьями. from: x, z и курс, to: финиш. Путь между ними прокладывает навигатор, у всех одинаково. */
    courses: [
      { title: 'Проспект Абая', about: 'прямая для скорости', from: [-3800, 2560, 1.6], to: [900, 2130], pace: 27 },
      { title: 'Аль-Фараби', about: 'мимо башен на запад', from: [1590, 3657, -1.5], to: [-2541, 6590], pace: 29 },
      { title: 'Центр', about: 'короткая, пять поворотов', from: [-328, 2248, 1.6], to: [927, 0], pace: 20 },
      { title: 'Подъём по Достыку', about: 'всё время в гору', from: [1040, 1500, 0.1], to: [2997, 6612], pace: 24 },
      { title: 'Медеу — Шымбулак', about: 'горный серпантин', from: [9500, 11600, 0.6], to: [11110, 14796], pace: 17 },
      { title: 'Большой Аль-Фараби', about: 'через весь город под горами', from: [1590, 3657, -1.5], to: [-5500, 7330], pace: 29 },
      { title: 'Розыбакиева в гору', about: 'вся улица снизу вверх, к предгорьям', from: [-4327.7, 2557.9, 0], to: [-4043, 7466], pace: 24 },
    ] as readonly { title: string; about: string; from: readonly [number, number, number]; to: readonly [number, number]; pace: number }[],
    /** Заезд в одиночку: золото за среднюю скорость pace, м/с; серебро и бронза во столько раз медленнее. Призы, ₸, и за новый рекорд. */
    medals: [1, 1.25, 1.7], solo: [12000, 6000, 3000], better: 1500,
    /** Линия старта от начала пути и финиш до его конца, м. На решётке по двое: ряд row, от оси side. */
    line: 46, tail: 70, row: 9, side: 1.9,
    /** От команды хозяина до старта, с. Столько ждут остальных после первого на финише. Дольше longest не ездят. */
    lead: 5, after: 90, longest: 1200,
    /** За сколько секунд сходятся итоги. Призы за места, ₸: последнему не платят. */
    settle: 1.5, prize: [8000, 4000, 2000],
    /** Доля обычных прохожих, пока идёт гонка. Машин на улицах нет. */
    people: 0.6,
  },
  board: {
    /** Рекорды друзей. edition поменять, если трассы переделаны и прежние времена нечестны. */
    edition: 1,
    /** Скольких помним, о скольких рассказываем другим, сколько строк в таблице, длина имени, самое быстрое возможное время, с. */
    most: 40, relay: 12, show: 10, name: 16, least: 20,
  },
  /** Режим фото. reach: как далеко камера уходит от игрока на земле и в воздухе, м; zoom: угол зрения, градусы; width: ширина снимка, точек. tone: насыщенность, тепло, контраст, тёмные края. */
  photo: {
    fov: 50, zoom: [14, 80], reach: [35, 140], speed: 4, skin: 0.3, width: 2560,
    looks: [
      { title: 'Как в игре', tone: [1, 0, 1, 0] }, { title: 'Тёплый', tone: [1.06, 0.07, 1.03, 0.15] }, { title: 'Холодный', tone: [0.88, -0.07, 1.05, 0.15] },
      { title: 'Сочный', tone: [1.35, 0.01, 1.1, 0.1] }, { title: 'Выцветший', tone: [0.55, 0.04, 0.84, 0.1] }, { title: 'Чёрно-белый', tone: [0, 0, 1.14, 0.35] },
    ] as readonly { title: string; tone: readonly [number, number, number, number] }[],
  },
  /** Золотые яблоки (апорт): тайники города. near: с какого расстояния берётся, м; hint: когда подсказать, что рядом, м; find, sets: за каждое и за 10, 20 и 30, ₸. roof: лежит на крыше. */
  apples: {
    near: 2.6, wide: 5, hint: 45, seen: 170, find: 1500, sets: [[10, 15000], [20, 30000], [30, 100000]], xp: 120,
    /** Сколько тайников показано в меню и на карте и с какой точностью на карте, м. */
    shown: 3, blur: 90,
    list: [
      { id: 'bazaar', title: 'Кислые и сладкие, но это не продают', where: 'За Зелёным базаром, со стороны гор', at: [1005, -106] },
      { id: 'arbat', title: 'Двор в двух шагах от Арбата', where: 'От начала игры вверх, за домами', at: [-37, 64] },
      { id: 'cathedral', title: 'Под звон колоколов', where: 'В парке у деревянного собора', at: [772, 329] },
      { id: 'heroes', title: 'Ждёт вместе с богатырями', where: 'На Достык, за памятником трём батырам', at: [1158, 1483] },
      { id: 'opera', title: 'За кулисами', where: 'Обойдите театр оперы и балета', at: [234, 1540] },
      { id: 'house', title: 'Там, где решали судьбу города', where: 'Бывший Дом правительства, во внутреннем углу', at: [-17, 679] },
      { id: 'hotel', title: 'Двор самой известной гостиницы', where: 'Гостиница «Казахстан», со стороны гор', at: [1229, 1944] },
      { id: 'palace', title: 'Служебный вход', where: 'За Дворцом Республики, со стороны города', at: [1354, 2037] },
      { id: 'library', title: 'Тихо, здесь читают', where: 'Национальная библиотека, сбоку', at: [63, 2271] },
      { id: 'school', title: 'После уроков', where: 'Двор Дворца школьников на Достык', at: [1330, 2757] },
      { id: 'akimat', title: 'За главной площадью', where: 'Сбоку от здания акимата на площади', at: [255, 2833] },
      { id: 'museum', title: 'Не экспонат', where: 'Центральный музей, со стороны города', at: [638, 2841] },
      { id: 'pond', title: 'Где плавают уточки', where: 'Сквер с прудом выше акимата', at: [190, 3183] },
      { id: 'terrenkur', title: 'По дорожке здоровья', where: 'Теренкур вдоль Малой Алматинки', at: [1589, 3101] },
      { id: 'koktobe', title: 'Яблоки привезли канаткой', where: 'Кок-Тобе, ниже фонтана «Яблоко»', at: [2677, 3073] },
      { id: 'tower', title: 'Самая высокая соседка', where: 'Кок-Тобе, у телебашни', at: [2730, 3687] },
      { id: 'circus', title: 'Вход без билета', where: 'Цирк, со стороны гор', at: [-2067, 2619] },
      { id: 'theatre', title: 'Антракт', where: 'За театром Ауэзова', at: [-2069, 2290] },
      { id: 'expo', title: 'Между павильонами', where: 'Выставочный центр на Тимирязева', at: [-2958, 4070] },
      { id: 'kaznu', title: 'Сдать до сессии', where: 'Городок университета, рядом с ректоратом', at: [-1830, 4044] },
      { id: 'garden', title: 'Растёт не на дереве', where: 'Ботанический сад, у западного входа', at: [-2659, 4742] },
      { id: 'mosque', title: 'За голубым минаретом', where: 'Университет исламской культуры, под стеной', at: [-1984, 5490] },
      { id: 'esentai', title: 'Шум воды и тень', where: 'Двор у набережной Есентая', at: [-1722, 3271] },
      { id: 'almatinka', title: 'У большой реки', where: 'Набережная Большой Алматинки', at: [-4658, 5174] },
      { id: 'sairan', title: 'Городской берег', where: 'Озеро Сайран, дворы у воды', at: [-6303, 1524] },
      { id: 'church', title: 'Конец Розыбакиева', where: 'Дворы у храма Петра и Павла', at: [-3815, 7588] },
      { id: 'medeu', title: 'Самое холодное', where: 'Каток Медеу, за трибунами', at: [9488, 11598] },
      { id: 'shymbulak', title: 'Самое высокое', where: 'Шымбулак, выше стоянки, у домиков курорта', at: [11101, 14867] },
      { id: 'roof1', title: 'Взлётная полоса не нужна', where: 'Плоская крыша дома в тринадцать этажей у Желтоксан', at: [-219.3, 544.4], roof: true },
      { id: 'roof2', title: 'Вид на обе стороны', where: 'Высокая крыша у Снегина, рядом с Аль-Фараби', at: [1353.6, 3561.6], roof: true },
    ] as readonly { id: string; title: string; where: string; at: readonly [number, number]; roof?: boolean }[],
  },
  quests: {
    /** Задания дня: три из этого списка. goal: м, очки, км/ч или разы. */
    kinds: {
      drift: { title: 'Набрать очки в заносах', goal: 2500, pay: 4000 },
      slide: { title: 'Серия с 600 очками заноса', goal: 600, pay: 3500 },
      speed: { title: 'Разогнаться до 150 км/ч', goal: 150, pay: 2500 },
      road: { title: 'Проехать за рулём', goal: 15000, pay: 3000 },
      clean: { title: 'Проехать без единого удара', goal: 4000, pay: 4000 },
      night: { title: 'Проехать по ночному городу', goal: 5000, pay: 3000 },
      pass: { title: 'Обогнать впритирку', goal: 12, pay: 3500 },
      series: { title: 'Серия трюков на 3000 очков', goal: 3000, pay: 4500 },
      stars: { title: 'Взять новые звёзды в испытаниях', goal: 2, pay: 4500 },
      visit: { title: 'Побывать в известных местах', goal: 3, pay: 3500 },
      medal: { title: 'Взять медаль в заезде на время', goal: 1, pay: 5000 },
    },
    /** За все три, ₸, и до скольких дней подряд награда растёт. */
    all: 8000, streak: 5,
    /** Удар сильнее этого прерывает чистую езду, м/с. */
    hit: 1.2,
    /** Места города: подойти ближе near, м. За каждое новое и за все сразу, ₸. */
    near: 90, found: 2000, every: 60000,
    spots: [
      { id: 'arbat', title: 'Арбат', at: [-60, 29] },
      { id: 'abay', title: 'Проспект Абая', at: [-328, 2248] },
      { id: 'towers', title: 'Башни на Аль-Фараби', at: [-384, 4172] },
      { id: 'dostyk', title: 'Проспект Достык', at: [1184, 2699] },
      { id: 'timiryazev', title: 'Университет на Тимирязева', at: [-2251, 3943] },
      { id: 'museum', title: 'Центральный музей', at: [595, 2935] },
      { id: 'esentai', title: 'Набережная Есентая', at: [-1700, 3200] },
      { id: 'almatinka', title: 'Большая Алматинка', at: [-4690, 5106] },
      { id: 'mall', title: 'Торговый центр на Розыбакиева', at: [-4020, 6640] },
      { id: 'heights', title: 'Верх Розыбакиева', at: [-4063, 7551] },
      { id: 'circus', title: 'Цирк и театр', at: [-2030, 2420] },
      { id: 'stadium', title: 'Центральный стадион', at: [-1531, 2495] },
      { id: 'terrenkur', title: 'Теренкур', at: [1558, 3048] },
      { id: 'sairan', title: 'Озеро Сайран', at: [-6330, 1560] },
      { id: 'koktobe', title: 'Парк на Кок-Тобе', at: [2680, 3166] },
      { id: 'medeu', title: 'Каток Медеу', at: [9500, 11600] },
      { id: 'shymbulak', title: 'Шымбулак', at: [11110, 14796] },
    ] as readonly { id: string; title: string; at: readonly [number, number] }[],
  },
  season: {
    /** Сцепление шин с дорогой: зимой накатанный снег. Насколько медленнее едет поток. */
    grip: { summer: 1, autumn: 0.95, winter: 0.62, spring: 0.97 }, pace: { summer: 1, autumn: 1, winter: 0.8, spring: 1 },
    /** Смог: сколько держится весь день и сколько добавляет самое дымное время. */
    smog: { summer: [0, 0.14], autumn: [0, 0.7], winter: [0.18, 0.82], spring: [0, 0.16] },
  },
  weather: {
    /** Полный круг погоды, с, и какую его долю идёт дождь. */
    cycle: 900, share: { summer: 0.16, autumn: 0.36, winter: 0, spring: 0.32 },
    /** За сколько секунд собираются и расходятся тучи, намокает и сохнет асфальт. */
    gather: 14, part: 22, soak: 16, dry: 110,
    /** Насколько мокрый асфальт скользче сухого и насколько медленнее едет поток. */
    slip: 0.2, slow: 0.14,
  },
  /** Автосалон: цены, ₸, и краски (название и цвет). Каждой машине своя заводская. */
  shop: {
    paint: 5000, licence: 30000,
    paints: [['Вишнёвая', 0x66140f], ['Белая', 0xd6d8d6], ['Серебро', 0x8f969c], ['Графит', 0x31363c], ['Чёрная', 0x0b0c0e], ['Синяя', 0x123a7a], ['Бирюза', 0x0d6f78], ['Лесная', 0x1d4a2e], ['Горчица', 0xc78a10], ['Апельсин', 0xc04611], ['Золотая', 0xc98b1c]],
    /** Эту краску открывают все золотые яблоки. */
    gold: 10,
    stock: { oldSedan: 0, offroad: 7, sport: 9, cab: 1, volt: 1, breeze: 6, falcon: 4 },
  },
  /** Облёт города для тех, у кого есть лицензия: точки (название, x, z, в пределах скольких метров и не выше какой высоты над землёй) и плата, ₸. */
  tour: { pay: 15000, bonus: 5000, points: [['Кок-Тобе', 2653, 3093, 700, 900], ['Медеу', 9419, 11591, 900, 900], ['Центр города', 0, 1500, 900, 900]] },
  /** Рейсы вертолёта на крыши. */
  airlift: {
    /** Как далеко крыша, м, какая она не ниже и не уже, м, и радиус метки. */
    range: [450, 1900], tall: 11, wide: 10, ring: 4.6,
    /** Плата: за вылет, за метр, за мягкую посадку; доля платы, если опоздали. */
    pay: 3000, rate: 3, bonus: 1500, late: 0.5,
    /** Срок: секунды на взлёт и посадку и средняя скорость, м/с. Касание мягче gentle, м/с, считается мягким. */
    base: 55, pace: 19, gentle: 1.6,
    /** Разгрузка, с; пауза до следующего рейса, с; как далеко можно отойти от вертолёта, м. */
    unload: 2.5, rest: 4, leave: 60,
  },
  /** Угон: быстрее какой скорости машину не остановить, м/с; сколько высаживать водителя и заводить стоящую, с; сигнализация, с. */
  theft: {
    slow: 2.2, jack: 0.7, wire: 1.6, alarm: 11,
    /** Штраф за угон у водителя и за вскрытую на глазах, ₸; с какого расстояния видят, м; сколько брошенных машин помнить. */
    fine: 9000, wired: 6000, witness: 26, keep: 5,
  },
  /** Водитель чужой машины: на каких расстояниях впереди смотрит повороты, м, по какой дуге их меряет, м, и как тормозит, м/с². */
  pilot: { ahead: [9, 15, 22, 30, 40, 52, 66, 84, 104], arc: 9, brake: 5.5 },
  /** Соперник в миссиях: с какого расстояния едет настоящей машиной и с какого снова точкой, м; насколько спокойнее вдали; где для него финиш, м; насколько может разойтись с компьютером друга, м. */
  rival: { solid: [92, 112], calm: 0.86, finish: 14, apart: 30 },
  calls: {
    /** Вызов раз в every секунд по часам на стене, живёт live. Меньше late до конца — уже не зовём. */
    every: 600, live: 480, late: 150,
    /** Сколько секунд новичка не зовут, сколько висит приглашение и итог. */
    quiet: 60, ring: 25, linger: 12,
    /** Дел в вызове не больше most, не ближе apart метров друг к другу. */
    most: 8, apart: 260,
    /** С какого расстояния видно пропавшего сверху и с земли, м. Телефон слышно ближе signal. */
    sight: { air: 190, ground: 55 }, signal: 500,
    /** Подъехать, сесть рядом, подойти, м. Сколько стоять, с. */
    near: { car: 16, heli: 20, foot: 4 }, stay: 1.5,
    /** Сколько помещается в машину и в вертолёт. Запас времени на обратную дорогу, с. */
    /** pace: с какой средней скоростью успеют вернуться, м/с; spare: запас, с. */
    room: 3, spare: 25, pace: 11.5,
    /** Дальше walk метров от штаба игрока переносит туда. */
    walk: 900,
    /** Плата за одну, две и три звезды, надбавка за помощь вместе, опыт за звезду. */
    pay: [3000, 7000, 12000], together: 1.25, xp: 250,
    areas: [[-120, 1500, 'Центр, у Толе би'], [-328, 2248, 'У проспекта Абая'], [-384, 4000, 'У Аль-Фараби'], [1000, 2900, 'У Достык'], [-2251, 3800, 'У Тимирязева'], [-2030, 2420, 'У цирка'], [-4400, 5000, 'У Большой Алматинки'], [-4020, 6300, 'Верх Розыбакиева'], [-5600, 1900, 'У озера Сайран'], [-3500, 1300, 'У Райымбека']] as readonly (readonly [number, number, string])[],
    kinds: {
      lost: { title: 'Пропали туристы', about: 'Трое ушли гулять и заблудились. С вертолёта их видно издалека, на машине можно забрать.', seek: 'Ищите туристов в круге', what: 'Заберите туриста', to: 'К спасателям', spotted: 'Турист найден', taken: 'Турист с вами. Везите или ищите ещё', finished: 'Туристы у спасателей', dropped: 'Турист остался ждать на месте', hidden: true, carry: true, items: 3, radius: 700, levels: [1, 2, 3] },
      blood: { title: 'Нужна кровь', about: 'Больница просит привезти донорскую кровь из пунктов в округе.', seek: '', what: 'Заберите контейнер', to: 'В больницу', spotted: '', taken: 'Контейнер с вами', finished: 'Контейнеры в больнице', dropped: 'Контейнер остался на месте', hidden: false, carry: true, items: 5, radius: 950, levels: [2, 3, 5] },
      power: { title: 'Погас свет', about: 'Отключились подстанции. Объедьте их и включите, город можно поделить.', seek: '', what: 'Включите подстанцию', to: '', spotted: '', taken: '', finished: 'Подстанция включена', dropped: '', hidden: false, carry: false, items: 8, radius: 1200, levels: [3, 5, 8] },
    } as const satisfies Record<string, { title: string; about: string; seek: string; what: string; to: string; spotted: string; taken: string; finished: string; dropped: string; hidden: boolean; carry: boolean; items: number; radius: number; levels: readonly number[] }>,
  },
  missions: {
    /** Сколько непройденных миссий открыто сразу. */
    ahead: 3,
    /** Круг начала, круг цели, где надо встать, где достаточно проехать, и пешком, м. */
    near: 9, reach: 11, past: 17, touchOn: 3.2,
    /** Запас срока на разгон и остановку, с. Отсчёт перед гонкой, с. */
    slack: 14, count: 3,
    /** Со второй неудачи подряд каждая делает шаг легче на ease, но не больше most. После skip неудач шаг можно пропустить. */
    ease: 0.07, most: 0.28, skip: 3,
    /** Удар слабее touch, м/с, не считается. Каждый удар снимает с груза ещё и chip. */
    touch: 1.6, chip: 0.06,
    /** Гонка: разрыв, м, на котором соперник меняет ход, и на какую долю. Сбоку от игрока на старте, м. */
    band: [130, 0.16], beside: 3.5,
    /** Вор: сколько метров форы; ближе flee прибавляет, дальше wait подпускает. */
    start: 55, flee: [26, 1.06], wait: [95, 0.78],
    /** Смелость в поворотах, м/с²: в гонке и в бегстве. */
    grip: [6.4, 5.6],
    /** Догнал: ближе close, м. Упустил: дальше lost столько секунд. */
    close: 15, lost: 260, away: 7,
    /** «Не ниже»: сколько секунд на разгон и сколько можно ехать медленнее. */
    warm: 25, cough: 6,
    /** Доля машин на улицах в погоне. */
    crowd: 0.55,
    /** Доля платы за звезду и за повтор, надбавка за прохождение вместе, опыт за звезду. */
    star: 0.4, repeat: 0.2, together: 1.25, xp: 200,
    /** Помощник появляется позади хозяина, м. */
    behind: 14,
    /** Круги начала видны отсюда, м. Итог висит столько секунд. */
    seen: 900, linger: 25,
  },
  /** Штрафы и патруль. */
  police: {
    car: patrol,
    /** ₸: удар по машине, наезд на человека, тротуар за секунду, бегство от остановившего патруля. */
    crash: 2500, person: 7000, kerb: 450, flee: 3000,
    /** Удар, за который берут полный штраф, м/с. За лёгкое касание — такая доля. */
    hard: 3.5, touch: 0.2,
    /** Быстрее какой скорости тротуар считается нарушением, м/с. С какого штрафа выезжает патруль; меньший со временем прощают: через сколько секунд и по сколько ₸ в секунду. */
    slow: 5, call: 4000, most: 40000, calm: 20, forgive: 60,
    /** Где появляется, м от игрока. На каком расстоянии едет настоящей машиной. Скорость за пределами видимости, м/с. */
    spawn: [150, 260], solid: [92, 112], pace: 16,
    /** Остановил: ближе стольких метров, стоим столько секунд. Оторвались: дальше стольких метров столько секунд подряд. */
    near: 13, hold: 1.1, lost: 210, away: 12,
    /** Не дождался ответа столько секунд: сам выписывает штраф и уезжает, чтобы не стоять поперёк улицы. */
    write: 30,
    top: 34,
  },
  /** Большая карта: точек экрана на метр при открытии, меньше и больше всего, с какого масштаба видны дома. reach — дальше от дороги машина не приедет, м. */
  atlas: { start: 0.5, least: 0.022, most: 3, houses: 0.42, reach: 600 },
  minimap: {
    /** Размер вместе с горами и высота гор на ободе, точек экрана. Сколько метров от центра до края: стоя и на скорости. */
    size: 232, rim: 18, near: 130, far: 260,
    /** В полёте: у земли, на высоте 900 м, точек листа на метр и сколько листов по 1 км помнить. */
    air: { low: 420, high: 1700, scale: 0.25, sheets: 40 },
    /** Точек листа на метр и сколько листов держать в памяти. */
    scale: 1.5, sheets: 14,
  },
  testground: {
    seed: 7,
    size: 640,
    cells: 200,
    padHalfX: 70,
    padHalfZ: 100,
    roadHalfWidth: 6,
    hillHeight: 5,
    grassBump: 0.16,
    /** Земляной вал по краю вместо невидимой стены. */
    bermWidth: 36,
    bermHeight: 20,
    trees: 260,
  },
  camera: {
    distance: 5.9,
    /** Если окно уже этого отношения ширины к высоте, камера отъезжает: иначе машина закрывает дорогу. */
    narrow: 1.1,
    farDistance: 8.6,
    height: 1.75,
    lookHeight: 0.95,
    lookAhead: 2.2,
    /** Быстрота следования за направлением движения, 1/с. */
    yawFollow: 4.2,
    positionLag: 0.055,
    maxLag: 1.7,
    fov: 58,
    fovSpeedGain: 22,
    /** С места водителя. */
    cabFov: 64,
    fovSpeed: 48,
    mouseSensitivity: 0.0032,
    mouseReturnDelay: 1.6,
    minGround: 0.45,
    /** Пешком: за правым плечом, через сколько секунд без мыши камера сама заходит за спину. */
    /** За самолётом. */
    plane: { near: 11.5, far: 20, fov: 58, eye: [0.27, 0.67, -0.12], gaze: -0.05, follow: 3.4, tip: 0.55 },
    heli: { near: 12.5, far: 22, fov: 58, eye: [-0.36, 0.62, 0.74], gaze: -0.14, follow: 3.4, tip: 0.15 },
    walk: { distance: 3.3, height: 1.52, shoulder: 0.42, fov: 60, returnDelay: 1.4, follow: 1.5 },
  },
  effects: {
    smokeMax: 320,
    skidSegments: 2400,
    smokeSlip: 2.6,
    skidSlip: 1.9,
  },
  /** Экран старта. */
  online: {
    /** Сколько друзей видно сразу и сколько раз в секунду рассказываем о себе. */
    most: 7,
    rate: 15,
    /** Стоящий на месте напоминает о себе раз в столько секунд; кто молчит дольше away, тот отошёл. */
    calm: 1,
    away: 6,
    /** Показываем друзей с задержкой, с: за неё успевает прийти следующее положение. Если нет, едем дальше не больше ahead. */
    delay: 0.14,
    ahead: 0.3,
    /** Столкновения считаются не дальше range, м. Появившийся вплотную сначала прозрачный, пока не разъедетесь на apart. */
    range: 110,
    apart: 6.5,
    /** Подписи над друзьями видны до label, м; имя не длиннее name знаков; фраза держится talk секунд. */
    label: 500,
    name: 16,
    talk: 6,
    colours: ['#5fd3c4', '#ff8fa3', '#9fd356', '#c79bff', '#6fb7ff', '#ffb067', '#f0e14a'],
    phrases: ['Привет!', 'Поехали за мной', 'Жду тебя здесь', 'Кто быстрее?', 'Давай на Медеу', 'Спасибо!', 'Садись ко мне', 'Останови здесь'],
    /** Чат: длина сообщения, знаков; не чаще burst штук за span секунд; с собой носим carry последних, чтобы ничего не потерялось. В ленте keep строк, на улице видны brief свежих, не старше fade секунд. */
    chat: { long: 120, burst: 4, span: 12, carry: 3, keep: 12, brief: 4, fade: 14 },
    /** Фраза, которую пассажир говорит сам, когда хочет выйти на ходу. */
    halt: 7,
    /** Сесть к другу и выйти можно, пока его машина едет не быстрее, м/с. Свои машины потока пропадают у пассажира с пути друга в радиусе way, м. */
    board: 2,
    way: 2.2,
  },
  start: {
    /** Камера над городом: на сколько метров позади героя, какие высоты пробует, пока дома не закроют вид, куда смотрит. */
    back: 74, heights: [44, 56, 72, 95, 125], ahead: 90, aim: 8,
    /** Размах поворота, рад, его скорость, рад/с, и сколько секунд камера спускается к герою. */
    /** Герой и машина вблизи: сколько метров от камеры до героя, её высота, куда смотреть, сдвиг вбок и углы, из которых выбирают открытый. */
    portrait: { back: 3.6, up: 1.5, aim: 0.95, aside: 1.15, angles: [0.55, -0.55, 0.95, -0.95, 0.2, -0.2, 1.4, -1.4] },
    /** Откуда можно начать: название, точка у дороги и куда смотреть. Пустая точка — у своей машины на Арбате. */
    places: [
      { id: 'arbat', title: 'Арбат, центр', at: null },
      { id: 'abay', title: 'Проспект Абая', at: [-328, 2248, 1.6] },
      { id: 'farabi', title: 'Аль-Фараби, башни', at: [-384, 4172, 2.4] },
      { id: 'dostyk', title: 'Проспект Достык', at: [1184, 2699, 0.1] },
      { id: 'timiryazev', title: 'Улица Тимирязева', at: [-2251, 3943, 1.6] },
      { id: 'museum', title: 'Центральный музей', at: [595, 2935, -3.05] },
      { id: 'esentai', title: 'Река Есентай, набережная', at: [-1700, 3200, 3.1] },
      { id: 'almatinka', title: 'Большая Алматинка, набережная', at: [-4690, 5106, 3.1] },
      { id: 'mall', title: 'Торговый центр на Розыбакиева', at: [-4020, 6640, -1.6] },
      { id: 'circus', title: 'Цирк и театр на Абая', at: [-2030, 2420, 3.0] },
      { id: 'stadium', title: 'Центральный стадион', at: [-1531, 2495, 1.5] },
      { id: 'terrenkur', title: 'Теренкур, Малая Алматинка', at: [1558, 3048, 0.4] },
      { id: 'sairan', title: 'Озеро Сайран', at: [-6330, 1560, 1.6] },
      { id: 'park', title: 'Кок-Тобе, парк', at: [2680, 3166, 0] },
      { id: 'medeu', title: 'Каток Медеу', at: [9500, 11600, 0.6] },
      { id: 'shymbulak', title: 'Шымбулак', at: [11110, 14796, 0.5] },
    ],
    /** Старт в небе: точка и курс (на горы), высота над землёй, м, и скорость, м/с. */
    sky: { at: [-150, -1300, 0.05], above: 420, speed: 52 },
    sway: 0.42, pace: 0.045, dive: 1.9,
  },
  /** Замер скорости из меню. */
  bench: {
    /** Секунды на подготовку места и на сам замер, рывок в мс, предел числа кадров. */
    settle: 2.5, run: 5, hitch: 50, most: 2400,
    /** Место: x, z и курс. speed в м/с, fly: высота полёта. Первая сцена идёт на трёх ступенях, чтобы отличить видеокарту от процессора. */
    scenes: [
      { title: 'Назарбаева, день', tier: 1, hour: 14, at: [333, 1115, 0.09], speed: 14 },
      { title: 'Назарбаева, день', tier: 0, hour: 14, at: [333, 1115, 0.09], speed: 14 },
      { title: 'Назарбаева, день', tier: 4, hour: 14, at: [333, 1115, 0.09], speed: 14 },
      { title: 'Аль-Фараби, быстро', tier: 1, hour: 15, at: [169, 3794, 1.55], speed: 27 },
      { title: 'Аль-Фараби, ночь', tier: 1, hour: 22, at: [1315, 3674, -1.47], speed: 16 },
      { title: 'Двор у Арбата', tier: 1, hour: 14, at: [95, 85, 2.6], speed: 0 },
      { title: 'Полёт над центром', tier: 1, hour: 11, at: [0, 300, 0.1], speed: 70, fly: 420 },
    ],
  },
  load: {
    /** Размеры файлов до старта, МБ: сверяет tests/release.test.ts. */
    files: { 'index.bin': 1.04, 'city.bin': 4.05, 'net.bin': 2.41, 'far.bin': 2.49, 'land.bin': 2.97, 'cars.bin': 1.97, 'people.bin': 2.38, 'surfaces.webp': 2.00, 'heights.webp': 1.49, 'leaves.webp': 0.40, 'tilt.webp': 0.05, 'twigs.webp': 0.16, 'people.webp': 0.76, 'people-mask.webp': 0.16 },
    /** Какую часть полосы занимает скачивание, остальное: подготовка города. */
    fetchShare: 0.7,
  },
  render: {
    /** Тени от солнца: дальность двух карт, их размер, через сколько метров и радиан обновлять дальнюю. */
    /** wide: с какой высоты над землёй какой охват дальней тени, м. */
    sun: { near: 46, far: 270, wide: [[120, 800], [420, 2100]], map: [2048, 2048], depth: 420, move: 22, turn: 0.012 },
    fogDensity: 0.00075,
    /** Обработка кадра. */
    post: {
      aoRadius: 1.1, aoRadiusFar: 4.5, /** Радиус затенения вблизи: доля расстояния до камеры. */ aoNear: 0.22, aoFar: 160, aoPower: 1.55,
      bloomLevels: 6, bloomMax: 60, bloomSpread: 0.72, bloomDay: 0.035, bloomNight: 0.085,
      vignette: 0.42,
      /** Усиление мелких деталей. */
      sharp: 0.16,
      /** Лучи солнца: проб, доля пути до солнца, с какого расстояния видно небо, м, как быстро гаснут от солнца, толщина воздуха, м, сила и прибавка у горизонта. */
      rays: { steps: 20, length: 0.85, sky: 1500, focus: 2.1, air: 60, power: 0.17, low: 1.6 },
      /** Ступеней экспозиции ниже и выше середины. */
      film: { low: 12.47393, high: 4.026069 },
      grade: { saturation: 1.2, contrast: 1.24, shadows: [0.965, 1, 1.045], lights: [1.035, 1.0, 0.95] },
    },
    /** Зеркала в салоне: полоса с видом назад, тангенсы половин её обзора, дальность; out и down — куда смотрят наружные, radius — их выпуклость, м. */
    mirrors: { size: [1024, 392], lens: [0.72, 0.275], far: 50000, height: 1.2, out: 0.15, down: -0.055, radius: 1.25, cars: 150, people: 60 },
    /** Живые отражения: сторона грани, дальность, предел яркости, на сколько метров вокруг годятся, после какого скачка снимаются заново, высота камеры. */
    surround: { size: 256, near: 0.4, far: 50000, most: 40, reach: 48, lost: 40, height: 1.5 },
    /** Ступени качества. «Высокое» держит первую, «Авто» начинает со второй и спускается, если кадры не успевают. */
    /** far: дальняя тень, grass: живая трава, crowd: доля машин и прохожих, calm: ближняя тень через кадр, probe: грань живого отражения раз в столько кадров (0 — расчёт), shafts: лучи солнца, mirrors: зеркала раз в столько кадров, 0 — без улицы. */
    tiers: [
      { ratio: 1.5, samples: 4, ao: true, bloom: true, far: true, grass: true, calm: false, crowd: 1, mirrors: 2, probe: 2, shafts: true },
      { ratio: 1.25, samples: 4, ao: true, bloom: true, far: true, grass: true, calm: false, crowd: 1, mirrors: 2, probe: 2, shafts: true },
      { ratio: 1, samples: 4, ao: true, bloom: true, far: true, grass: true, calm: false, crowd: 1, mirrors: 2, probe: 3, shafts: true },
      { ratio: 1, samples: 4, ao: false, bloom: true, far: true, grass: true, calm: false, crowd: 1, mirrors: 2, probe: 4, shafts: true },
      { ratio: 0.85, samples: 4, ao: false, bloom: true, far: false, grass: false, calm: false, crowd: 0.8, mirrors: 2, probe: 0, shafts: false },
      { ratio: 0.7, samples: 4, ao: false, bloom: false, far: false, grass: false, calm: false, crowd: 0.6, mirrors: 3, probe: 0, shafts: false },
      { ratio: 0.5, samples: 4, ao: false, bloom: false, far: false, grass: false, calm: true, crowd: 0.35, mirrors: 0, probe: 0, shafts: false },
    ],
    /** Настройка «Машины и люди». */
    crowds: { full: 1, half: 0.55, few: 0.2 },
    // Размер карты теней от ступени не зависит: в WebGL2 её подмена на ходу ломает кадр.
    /** С какой ступени начинает «Авто» и какие держат «Среднее» и «Низкое». */
    autoTier: 1,
    mediumTier: 2,
    lowTier: 4,
    /** С чего «Авто» начинает на слабой видеокарте и там, где браузер рисует без неё. */
    weakTier: 4,
    softTier: 6,
    /** Доля горящих окон по часам. */
    windows: [[0, 0.26], [1.5, 0.12], [5, 0.08], [6.7, 0.24], [8.2, 0.08], [9.5, 0.02], [16.5, 0.03], [18.5, 0.24], [20, 0.46], [22.6, 0.44], [24, 0.26]],
    /** Ниже этого FPS качество снижается автоматически. */
    lowFps: 50,
    /** Дальняя граница кадра: хребет стоит в полусотне километров. */
    far: 62000,
    /** Во сколько раз светлеет картинка там, где неба почти не видно. */
    adapt: 2.5,
  },
  /** Радио: станции, их записи (`public/data/track-*.bin`, готовит `tools/build-music.py`) и длина в секундах. theme — музыка экрана старта. */
  radio: {
    stations: [
      { name: 'Степной ветер', tracks: [['kui', 124], ['foothills', 137]] },
      { name: 'Арбат после полуночи', tracks: [['arbat', 139], ['rain', 134]] },
      { name: 'Пятая передача', tracks: [['drive', 133], ['bypass', 132]] },
      { name: 'Проспект', tracks: [['avenue', 132], ['block', 140]] },
    ] as readonly { name: string; tracks: readonly (readonly [string, number])[] }[],
    theme: 'theme', themeLevel: 0.5,
  },
  audio: {
    /** Радио и сирена. */
    radio: 0.5, siren: 0.16,
    /** Качение шин, отзвук улицы и тоннеля, срез верхов в салоне, Гц. */
    roll: 0.2, street: 0.13, tunnel: 0.75, cabin: 2400,
    chime: 0.16, master: 0.7, engine: 0.5, skid: 0.34, wind: 0.3, impact: 0.8,
    /** Город: гул вдали, проезжающие машины, сигналы, шаги, птицы днём и сверчки ночью. */
    hum: 0.16, pass: 0.5, horn: 0.2, step: 0.3, rubber: 0.22, whine: 0.035, pawl: 0.05, bell: 0.16, birds: 0.05, crickets: 0.012, rain: 0.2,
    /** Самолёт: винт и мотор, сигнал сваливания, ветер в падении, хлопок купола. */
    prop: 0.55, rotor: 0.9, stallHorn: 0.05, rush: 0.75, canopy: 0.8,
    /** Сколько чужих машин слышно по отдельности и с какого расстояния, м. */
    voices: 5, hear: 55,
    /** Меню: общая громкость и сила каждого звука. Наведение еле слышно, иначе надоедает. */
    menu: 0.7, cues: { hover: 0.035, pick: 0.13, turn: 0.13, open: 0.16, back: 0.14, go: 0.24, buy: 0.22, no: 0.16, warn: 0.2 },
  },
} as const;
