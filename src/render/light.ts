import * as THREE from 'three/webgpu';
import { cameraPosition, clamp, dot, exp, float, Fn, fwidth, If, length, log, max, mix, normalize, normalWorld, positionWorld, pow, smoothstep, step, texture, uniform, vec2, vec3, cubeTexture } from 'three/tsl';
import { CONFIG } from '../config';
import { SKY_H, SKY_W } from './atmosphere';

/** Общие для всех материалов значения: солнце, ночь, дымка, свет фонарей. Меняют их Daylight, StreetLight и OpenSky. */
const blank = (w: number, h: number, type: THREE.TextureDataType, data: Uint8Array | Uint16Array) => {
  const t = new THREE.DataTexture(data, w, h, THREE.RGBAFormat, type);
  t.minFilter = t.magFilter = THREE.LinearFilter;
  t.needsUpdate = true;
  return t;
};
export const skyMap = blank(SKY_W, SKY_H, THREE.HalfFloatType, new Uint16Array(SKY_W * SKY_H * 4));
export const LAMP_CELLS = 256, LAMP_SIZE = 512;
/** Свет фонарей сверху: rgb — цвет, a — запас. */
export const lampMap = blank(LAMP_CELLS, LAMP_CELLS, THREE.UnsignedByteType, new Uint8Array(LAMP_CELLS * LAMP_CELLS * 4));

export const U = {
  sun: uniform(new THREE.Vector3(0, 1, 0)),
  sunLight: uniform(new THREE.Color(1, 1, 1)),
  sky: uniform(new THREE.Color(0.4, 0.5, 0.7)),
  moon: uniform(new THREE.Vector3(0, 1, 0)),
  /** Сколько света даёт светило, которое сейчас бросает тени, и куда на него смотреть. */
  key: uniform(new THREE.Color(1, 1, 1)),
  keyDir: uniform(new THREE.Vector3(0, 1, 0)),
  /** То же светило над смогом: им освещены горы и верх слоя. */
  keyHigh: uniform(new THREE.Color(1, 1, 1)),
  /** Смог: сколько света гасит метр слоя и высота его верха над центром города, м. */
  smog: uniform(0),
  smogTop: uniform(CONFIG.smog.top),
  /** Какую долю неба смог закрывает от игрока. */
  veil: uniform(0),
  /** 0 на улице, 1 высоко над крышами. */
  aloft: uniform(0),
  /** 0 днём, 1 ночью: включает фонари, окна, фары. */
  night: uniform(0),
  haze: uniform(0.0006),
  /** Высота земли у камеры: дымка лежит на ней и редеет кверху. */
  hazeBase: uniform(0),
  /** Левый нижний угол карты фонарей. */
  lampAt: uniform(new THREE.Vector2()),
  /** Прожектор вертолёта: где он, куда светит, сила (0 — выключен) и на каком расстоянии луч упирается. */
  spotAt: uniform(new THREE.Vector3()), spotDir: uniform(new THREE.Vector3(0, -1, 0)), spot: uniform(0), spotEnd: uniform(100),
  time: uniform(0),
  /** Дождь: сколько льёт и насколько мокро, 0..1. */
  rain: uniform(0),
  wet: uniform(0),
  /** Глаз игрока: в проходах теней cameraPosition принадлежит солнцу. */
  eye: uniform(new THREE.Vector3()),
};

export type F = THREE.Node<'float'>;
export type V2 = THREE.Node<'vec2'>;
export type V3 = THREE.Node<'vec3'>;
export type V4 = THREE.Node<'vec4'>;

/** Небо у горизонта в сторону взгляда: этим цветом дымка сливается с небом. */
export const horizon = (dir: V3, el: number | F = 0.05): V3 => {
  const flat = normalize(dir.xz.add(vec2(1e-5, 0)));
  const s = normalize(U.sun.xz.add(vec2(1e-5, 0)));
  const az = clamp(dot(flat, s), -1, 1).acos().div(Math.PI);
  const v = typeof el === 'number' ? float(Math.sqrt((el * 2) / Math.PI)) : el.mul(2 / Math.PI).sqrt();
  // Уровень задан явно: так небо можно читать и внутри ветвления.
  const clear = texture(skyMap, vec2(az.mul((SKY_W - 1) / SKY_W).add(0.5 / SKY_W), v.mul((SKY_H - 1) / SKY_H).add(0.5 / SKY_H))).level(float(0)).rgb;
  // В дождь над городом ровная серая пелена, к горизонту она светлее.
  return mix(clear, (U.sky as unknown as V3).mul(float(1.1).sub(v.mul(0.35))), U.rain.mul(0.94)) as unknown as V3;
};
/**
 * Доля дымки до точки. Городская пыль лежит слоем и кончается за окраиной, дальше только чистый воздух:
 * с высоты город виден дальше, предгорья выступают из дымки, хребет стоит над ней.
 */
const DUST_H = 105, DUST_L = 2300, AIR = 0.055, AIR_H = 1700;
const dust = (dist: F, height: F): F => {
  const layer = (h: number): F => {
    const a = max(cameraPosition.y.sub(U.hazeBase), 0).div(h), b = max(height.sub(U.hazeBase), 0).div(h), t = b.sub(a), ea = exp(a.negate()), level = t.abs().lessThan(0.01);
    // Средняя густота вдоль луча; на ровном луче предел равен густоте на его высоте.
    return level.select(ea, ea.sub(exp(b.negate())).div(level.select(float(1), t)));
  };
  const near = float(1).sub(exp(dist.div(-DUST_L))).mul(DUST_L).mul(layer(DUST_H)), far = dist.mul(AIR).mul(layer(AIR_H));
  return near.add(far).mul(U.haze).mul(U.rain.mul(2.4).add(1));
};
/** Сколько смога над высотой h: верх слоя размыт на S метров. */
const S = CONFIG.smog.soft;
const above = (h: F): F => log(exp(U.smogTop.sub(h).div(S)).add(1)).mul(S);
/** Зимний смог: слой с ровным верхом. Густота вдоль луча считается точно, клубы видны там, где луч проходит верх. */
const smogDepth = (noise: THREE.Texture, to: V3, dist: F): { depth: F; lump: F } => {
  const y0 = cameraPosition.y, dy = to.y.sub(y0), flat = dy.abs().lessThan(0.5), inside = float(1).div(exp(y0.sub(U.smogTop).div(S)).add(1));
  const mean = flat.select(inside, above(y0).sub(above(to.y)).div(flat.select(float(1), dy)));
  // Где луч сверху входит в слой.
  const t = clamp(y0.sub(U.smogTop).div(max(dy.negate(), 1)), 0, 1), at = mix(cameraPosition.xz, to.xz, t), drift = U.time.mul(3);
  const n = texture(noise, at.add(vec2(drift, drift.mul(0.4))).div(7300)).r.mul(0.55).add(texture(noise, at.add(vec2(drift.mul(1.6), 0)).div(2100)).r.mul(0.3)).add(texture(noise, at.div(610)).r.mul(0.15));
  const over = smoothstep(0, S * 2, y0.sub(U.smogTop)).mul(step(to.y, U.smogTop));
  return { depth: mean.mul(dist).mul(U.smog).mul(mix(float(1), n.mul(2.6).sub(0.35).max(0.12), over)), lump: n.sub(0.5).mul(over) };
};
/** Цвет самого смога: сверху его освещает солнце, внутри полумрак и желтизна. */
const smogColour = (dir: V3, lump: F | number = 0): V3 => {
  const under = above(cameraPosition.y).mul(U.smog), sun = exp(under.mul(-0.75).div(max(U.keyDir.y, 0.16))), sky = exp(under.mul(-0.55));
  const toward = max(dot(dir, U.keyDir), 0);
  // Верх слоя на солнце кремовый, впадины между клубами голубоватые.
  const relief = float(1).add(float(lump as number).mul(2.6)).max(0.35), direct = (U.keyHigh as unknown as V3).mul(vec3(1, 0.94, 0.82)).mul(max(U.keyDir.y, 0.05).mul(0.5).add(0.11).mul(relief)).add(U.keyHigh.mul(pow(toward, 5).mul(0.24)));
  return direct.mul(sun).add(U.sky.mul(sky.mul(0.5).add(0.32))).mul(mix(vec3(0.93, 0.84, 0.68), vec3(1, 0.985, 0.95), sky)).add(vec3(0.03, 0.021, 0.012).mul(U.night).mul(sky.oneMinus().mul(0.8).add(0.2)));
};
/** Воздух между глазом и точкой: дымка и смог вместе. low — на какой высоте неба брать цвет дымки. */
export const airTo = (noise: THREE.Texture, p: V3, low: number | F = 0.05): { color: V3; amount: F } => {
  const d = p.sub(cameraPosition), dist = length(d), a = dust(dist, p.y), s = smogDepth(noise, p, dist), dir = d.div(max(dist, 1e-3)) as unknown as V3;
  return { color: mix(horizon(d, low), smogColour(dir, s.lump), s.depth.div(a.add(s.depth).add(1e-5))), amount: float(1).sub(exp(a.add(s.depth).negate())) };
};
/** Какая доля света доходит от точки до глаза, без клубов: для огней вдали. */
export const clearTo = (p: V3): F => {
  const d = p.sub(cameraPosition), dist = length(d), dy = d.y, flat = dy.abs().lessThan(0.5), inside = float(1).div(exp(cameraPosition.y.sub(U.smogTop).div(S)).add(1));
  const mean = flat.select(inside, above(cameraPosition.y).sub(above(p.y)).div(flat.select(float(1), dy)));
  return exp(dust(dist, p.y).add(mean.mul(dist).mul(U.smog)).negate());
};
/** Небо сквозь смог: вверх слой кончается, у горизонта он бесконечен. */
export const smogSky = (dir: V3, sky: V3): V3 => mix(sky, smogColour(dir), float(1).sub(exp(above(cameraPosition.y).mul(U.smog).div(max(dir.y, 0).add(0.015)).negate())));
/** Для отражений и рассеянного света: небо, каким его видит игрок под слоем. */
export const veiled = (sky: V3): V3 => mix(sky, U.keyHigh.mul(max(U.keyDir.y, 0.05)).mul(0.16).add(U.sky.mul(0.62)).mul(vec3(1, 0.93, 0.8)), U.veil);
/** Ночью воздух над городом светится: стены и кроны не проваливаются в черноту. */
export const cityGlow = (albedo: V3, k: F | number = 1): V3 => albedo.mul(vec3(0.021, 0.0165, 0.0125)).mul(U.night).mul(U.aloft.mul(0.5).oneMinus()).mul(k as number);
/** Свет прожектора в этой точке. Пока он выключен, ветка не считается. */
const spotLight = (): F => Fn(() => {
  const out = float(0).toVar();
  If(U.spot.greaterThan(0.001), () => {
    const d = positionWorld.sub(U.spotAt), far = length(d), dir = d.div(max(far, 0.01)), cone = dot(dir, U.spotDir), facing = max(dot(normalWorld as unknown as V3, dir.negate()), 0).mul(0.8).add(0.2);
    // Ярче к середине, с мягким краем. Сквозь крышу, на которую луч уже попал, он не проходит.
    out.assign(smoothstep(0.93, 0.985, cone).mul(0.45).add(smoothstep(0.985, 0.998, cone)).mul(facing).mul(U.spot).div(far.mul(far).div(4200).add(1)).mul(smoothstep(U.spotEnd.add(22), U.spotEnd.add(7), far)));
  });
  return out;
})() as unknown as F;
/** Свет фонарей, упавший на поверхность: albedo × фонарь. h — доля света на этой высоте. */
export const lampLight = (albedo: V3, h: F = float(1)): V3 => {
  // За краем карты фонарей её крайние точки не тянутся до горизонта.
  const at = positionWorld.xz.sub(U.lampAt).div(LAMP_SIZE), rim = at.sub(0.5).abs(), t = texture(lampMap, at).rgb.mul(smoothstep(0.5, 0.46, max(rim.x, rim.y)));
  return albedo.mul(t).mul(h).mul(U.night).mul(vec3(3.9, 4.35, 5.6)).add(albedo.mul(vec3(1, 0.97, 0.9)).mul(spotLight()));
};
/** Френель: стекло и лак отражают сильнее под скользящим углом. */
export const fresnel = (n: V3, v: V3, f0: number): F => mix(float(f0), float(1), pow(float(1).sub(max(dot(n, v), 0)), 5));

/** Карты всего города: видимость неба, высота земли, высота длинных теней. До загрузки неба видно всё. */
const bytes = (format: THREE.PixelFormat, data: number[]) => { const t = new THREE.DataTexture(new Uint8Array(data), 1, 1, format, THREE.UnsignedByteType); t.minFilter = t.magFilter = THREE.LinearFilter; t.needsUpdate = true; return t; };
const openMap = bytes(THREE.RGFormat, [255, 0]), shadeMap = bytes(THREE.RedFormat, [0]);
const groundMap = new THREE.DataTexture(new Uint16Array([0]), 1, 1, THREE.RedFormat, THREE.HalfFloatType);
groundMap.minFilter = groundMap.magFilter = THREE.LinearFilter; groundMap.needsUpdate = true;
const cityAt = uniform(new THREE.Vector2()), citySize = uniform(new THREE.Vector2(1, 1)), gridStep = uniform(1), gridCount = uniform(new THREE.Vector2(1, 1));
export const TALL = 80;

/** Размер меняется только до первого кадра: видеокарта не любит, когда текстуру подменяют на ходу. */
const swap = (t: THREE.DataTexture, data: Uint8Array<ArrayBuffer> | Uint16Array<ArrayBuffer>, width: number, height: number) => {
  t.image = { data, width, height };
  t.needsUpdate = true;
};
export function setGround(data: Float32Array, w: number, h: number, x: number, z: number, step: number): void {
  const half = new Uint16Array(data.length);
  for (let i = 0; i < half.length; i++) half[i] = THREE.DataUtils.toHalfFloat(data[i]!);
  swap(groundMap, half, w, h);
  cityAt.value.set(x, z);
  gridStep.value = step;
  gridCount.value.set(w, h);
}
/** Заготовка карт нужного размера: небо видно отовсюду, длинных теней нет. */
export function reserveSky(w: number, h: number, texel: number): void {
  const open = new Uint8Array(w * h * 2);
  for (let i = 0; i < open.length; i += 2) open[i] = 255;
  setOpen(open, w, h, texel);
  setShade(new Uint8Array(w * h), w, h);
}
export function setOpen(data: Uint8Array<ArrayBuffer>, w: number, h: number, texel: number): void { swap(openMap, data, w, h); citySize.value.set(w * texel, h * texel); }
export const setShade = (data: Uint8Array<ArrayBuffer>, w: number, h: number): void => swap(shadeMap, data, w, h);

/** 1 внутри карты города, 0 за её краем: там небо открыто и длинных теней нет. */
const within = (p: V2): F => { const q = p.sub(cityAt).div(citySize); return step(0, q.x).mul(step(0, q.y)).mul(step(q.x, 1)).mul(step(q.y, 1)); };
/** Высота точки над землёй. */
export const aboveGround = (): F => positionWorld.y.sub(texture(groundMap, positionWorld.xz.sub(cityAt).div(gridStep).add(0.5).div(gridCount)).r);
/** Доля открытого неба: 1 в поле, 0.3 в узком дворе. out — сдвиг от стены наружу. */
export const openSky = (up: F | number = 0, out?: V3): F => {
  const p = out ? positionWorld.xz.add(out.xz.mul(2.6)) : positionWorld.xz;
  const t = texture(openMap, p.sub(cityAt).div(citySize)), tall = t.g.mul(TALL);
  return mix(t.r, float(1), smoothstep(0, 1, float(up as number).div(tall.add(1.5))).max(within(p as unknown as V2).oneMinus()));
};
/** Средняя высота домов вокруг: по ней видно, что отражается в окнах напротив. */
export const neighbours = (out: V3): F => texture(openMap, positionWorld.xz.add(out.xz.mul(6)).sub(cityAt).div(citySize)).g.mul(TALL);
/** Длинные тени там, куда не достают карты теней: по высоте тени над землёй. */
export const farSun = (up: F, out?: V3): F => {
  const p = out ? positionWorld.xz.add(out.xz.mul(2.6)) : positionWorld.xz;
  return smoothstep(-1.2, 1.6, up.sub(texture(shadeMap, p.sub(cityAt).div(citySize)).r.mul(TALL))).max(within(p as unknown as V2).oneMinus().max(U.aloft.mul(0.72)));
};
/** Живая картинка улицы вокруг игрока (`surround.ts`): откуда снята и на сколько метров вокруг годится. reach 0 — её нет. */
export const LIVE = { map: cubeTexture(new THREE.CubeRenderTarget(1, { type: THREE.HalfFloatType, depthBuffer: false }).texture as unknown as THREE.CubeTexture), at: uniform(new THREE.Vector3()), reach: uniform(0) };
/**
 * Что отражается в лаке, хроме и стекле: небо, под ним контур домов и деревьев, внизу асфальт.
 * Контур едет вместе с машиной: чем теснее улица, тем он выше. Ночью в отражениях горят фонари.
 */
export const around = (noise: THREE.Texture, R: V3, even = false): V3 => {
  // even: размытие одно для всех точек. На ряби его нельзя выбирать по соседним пикселям: видны квадраты.
  const mip = (t: ReturnType<typeof texture>, soft: number) => (even ? t.level(float(soft + 1.5)) : t.bias(float(soft))) as unknown as V4;
  const seen = texture(openMap, positionWorld.xz.sub(cityAt).div(citySize)).r, o = mix(seen, float(1), U.aloft.max(within(positionWorld.xz).oneMinus())), flat = length(R.xz).max(0.03), rise = R.y.div(flat), az = R.xz.div(flat) as unknown as V2;
  const big = mip(texture(noise, az.mul(0.34).add(positionWorld.xz.div(67))), 2).r, small = mip(texture(noise, az.mul(1.6).add(positionWorld.xz.div(29))), 3).r;
  // Стены и кроны пёстрые и по высоте, иначе на капоте тянутся полосы.
  const patch = mip(texture(noise, az.mul(1.1).add(positionWorld.xz.div(41)).add(vec2(rise.mul(0.9), rise.mul(-0.7)).clamp(-2, 2)) as unknown as V2), 3).r;
  // На узких и гнутых деталях отражение меняется за пиксель: там контур размывается.
  const blur = even ? float(0.35) : fwidth(R.x).add(fwidth(R.y)).add(fwidth(R.z)).mul(0.8).clamp(0, 1.5);
  const top = float(1).sub(o).mul(1.7).add(0.1).mul(big.mul(1.7).sub(0.1)).add(small.sub(0.5).mul(0.16)).sub(U.aloft.mul(0.25));
  const wall = U.key.mul(0.24).add(U.sky.mul(0.5)).mul(mix(vec3(0.075, 0.1, 0.04), vec3(0.36, 0.32, 0.26), smoothstep(0.3, 0.7, patch)));
  const road = U.key.mul(max(U.keyDir.y, 0)).mul(o).mul(0.09).add(U.sky.mul(0.11));
  const far = texture(lampMap, positionWorld.xz.add(az.mul(13)).sub(U.lampAt).div(LAMP_SIZE)).level(float(0)).rgb, near = texture(lampMap, positionWorld.xz.add(az.mul(2.5)).sub(U.lampAt).div(LAMP_SIZE)).level(float(0)).rgb;
  const glint = far.mul(smoothstep(0.32, 0, rise.sub(0.55).abs())).mul(smoothstep(0.46, 0.72, patch)).mul(4);
  const upper = mix(wall, horizon(R, max(R.y, 0.0005).asin()), smoothstep(blur.add(0.2).negate(), blur.add(0.28), rise.sub(top))).add(glint.add(vec3(0.011, 0.0085, 0.0065)).mul(U.night));
  const guess = mix(upper, road.add(near.mul(U.night).mul(0.5)), smoothstep(0.03, -0.06, R.y));
  // Рядом с игроком вместо расчёта настоящая улица. Поправка на место: стены и деревья стоят примерно в HIT метрах.
  const HIT = 14, off = positionWorld.sub(LIVE.at), away = length(off), dir = R.mul(HIT).add(off.div(away.div(HIT).add(1)));
  const hit = LIVE.map.sample(dir), shot = (even ? hit.level(float(1)) : hit).rgb as unknown as V3, fit = smoothstep(LIVE.reach, LIVE.reach.mul(0.55), away).mul(step(0.5, LIVE.reach)).mul(smoothstep(-0.4, -0.16, R.y)).mul(smoothstep(-0.55, -0.3, dir.y.div(length(dir))));
  return mix(guess, shot, fit);
};
/** Свет, отражённый от освещённых солнцем стен и земли: чем меньше видно неба, тем его больше. */
export const bounce = (albedo: V3, open: F): V3 => {
  const lit = U.key.mul(max(U.keyDir.y, 0).mul(0.5).add(0.2)).mul(vec3(0.3, 0.265, 0.22)).add(U.sky.mul(0.22));
  return albedo.mul(lit).mul(float(1).sub(open)).mul(0.62);
};
