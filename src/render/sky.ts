import * as THREE from 'three/webgpu';
import { dot, float, floor, fract, hash, length, max, mix, normalize, positionLocal, pow, smoothstep, step, texture, vec2, vec3 } from 'three/tsl';
import type { Clock } from '../sim/clock';
import { CONFIG } from '../config';
import { clamp, lerp, smoothstep as sstep } from '../world/math';
import { rowElevation, skyColor, SKY_H, SKY_W, sunColor } from './atmosphere';
import type { Season } from '../sim/season';
import { horizon, skyMap, smogSky, U, veiled, type V3 as V3Node } from './light';

/** Небо: рассеяние, облака, солнце, луна и звёзды. */
function skyMaterial(noise: THREE.Texture, plain: boolean): THREE.MeshBasicNodeMaterial {
  const mat = new THREE.MeshBasicNodeMaterial({ side: THREE.BackSide, fog: false, depthWrite: false });
  const d = normalize(positionLocal);
  const el = max(d.y, 0.0005).asin();
  let c: V3Node = horizon(d, el);
  // Синева гуще: иначе небо сливается с дымкой.
  c = mix(vec3(dot(c, vec3(0.3, 0.5, 0.2))), c, plain ? 1 : 1.28).max(0) as unknown as V3Node;
  const low = smoothstep(0.02, 0.3, d.y);
  // Облака: слой на высоте, у горизонта сплющивается в полосы.
  const p = d.xz.div(d.y.add(0.12)).add(vec2(U.time.mul(0.0012), U.time.mul(0.0005)));
  const n = texture(noise, p.mul(0.09)).r.mul(0.55).add(texture(noise, p.mul(0.23).add(0.3)).r.mul(0.28)).add(texture(noise, p.mul(0.61)).r.mul(0.13)).add(texture(noise, p.mul(1.7)).r.mul(0.04));
  const cover = U.rain.oneMinus().mul(smoothstep(0.5, 0.74, n)).mul(smoothstep(0.01, 0.16, d.y)).mul(0.82);
  const toSun = max(dot(d, U.sun), 0);
  const thick = smoothstep(0.55, 0.85, n);
  const glow = pow(toSun, 14).mul(1.6).add(0.62);
  const lit = U.sunLight.mul(glow).mul(float(1).sub(thick.mul(0.45))).mul(0.62).add(U.sky.mul(0.85));
  c = mix(c, lit, cover);
  // Дождевые тучи: рваный низкий слой темнее и светлее общей пелены.
  c = c.mul(mix(float(1), n.mul(1.5).add(0.28), U.rain.mul(smoothstep(0.02, 0.3, d.y)))) as unknown as V3Node;
  if (!plain) {
    const sun = dot(d, U.sun);
    c = c.add(U.sunLight.mul(smoothstep(0.99994, 0.99997, sun).mul(42).add(pow(toSun, 900).mul(1.2))).mul(float(1).sub(cover)));
    // Звёзды: редкие ячейки сферы.
    const g = d.mul(190), cell = floor(g), h = hash(cell.x.mul(13.7).add(cell.y.mul(191.3)).add(cell.z.mul(2741.1)));
    const star = step(0.9965, h).mul(smoothstep(0.42, 0.06, length(fract(g).sub(0.5)))).mul(fract(h.mul(9173)).mul(0.8).add(0.2));
    const dark = smoothstep(0.55, 1, U.night).mul(U.rain.oneMinus());
    c = c.add(vec3(0.75, 0.83, 1).mul(star).mul(dark).mul(low).mul(float(1).sub(cover)).mul(0.85));
    const m = dot(d, U.moon), disc = smoothstep(0.99985, 0.99989, m);
    const maria = texture(noise, d.xy.mul(3.1)).r.mul(0.5).add(0.55);
    c = c.add(vec3(0.95, 0.93, 0.86).mul(disc.mul(maria).mul(1.5).add(pow(max(m, 0), 700).mul(0.09))).mul(dark).mul(float(1).sub(cover.mul(0.8))));
  }
  // Для рассеянного света небо бледнее видимого: баланс белого у камеры и глаза убирает синеву из теней.
  mat.colorNode = plain ? veiled(mix(c, vec3(dot(c, vec3(0.3, 0.5, 0.2))), 0.55).mul(1.25)) : smogSky(d, c);
  return mat;
}

export function createSky(noise: THREE.Texture, plain = false): THREE.Mesh {
  const mesh = new THREE.Mesh(new THREE.SphereGeometry(7600, 32, 24), skyMaterial(noise, plain));
  mesh.frustumCulled = false;
  mesh.renderOrder = -10;
  return mesh;
}

const half = THREE.DataUtils.toHalfFloat;
type V3 = [number, number, number];

/** Густота смога по часам, 0..1. */
export const smogAt = (h: number): number => {
  const w = CONFIG.smog.hours;
  for (let i = 1; i < w.length; i++) if (h <= w[i]![0]!) { const [a, x] = w[i - 1]!, [b, y] = w[i]!; return x! + ((y! - x!) * (h - a!)) / (b! - a!); }
  return 0;
};

/** Солнце, луна, небо и экспозиция по часам игры. */
export class Daylight {
  readonly light = new THREE.DirectionalLight(0xffffff, 1);
  /** Направление на светило, которое сейчас бросает тени. */
  readonly dir = new THREE.Vector3(0, 1, 0);
  exposure = 1;
  /** Растёт, когда отражения пора переснять. */
  version = 0;
  private lastSun = new THREE.Vector3(9, 9, 9);
  private envSun = new THREE.Vector3(9, 9, 9);
  private row = SKY_H;
  private rowSun = 0;
  private readonly back = new Float32Array(SKY_W * SKY_H * 3);
  private readonly t: V3 = [0, 0, 0];
  private readonly s: V3 = [0, 0, 0];
  private readonly clock: Clock;
  /** Смог гуще всего зимой: печи и пробки, а ветра в котловине нет. */
  season: Season = 'summer';
  /** 'flow' меняется по часам, 'clear' и 'smog' постоянны. */
  air: 'flow' | 'clear' | 'smog' = 'flow';
  /** Высота игрока над центром города, м: под слоем смога солнце тусклее. */
  height = 0;
  private envVeil = 0;
  private envRain = 0;
  /** Дождь закрывает солнце тучами, 0..1. */
  rain = 0;
  private readonly skyBase = new THREE.Color();

  constructor(clock: Clock) { this.clock = clock; this.update(0, true); }

  /** Таблица неба считается по нескольку строк за кадр, чтобы не было рывков. */
  update(dt: number, whole = false): void {
    const { clock, lastSun } = this;
    const s = clock.sun;
    U.time.value += dt;
    U.sun.value.set(s.x, s.y, s.z);
    if (this.row >= SKY_H && (whole || lastSun.distanceToSquared(U.sun.value) > 2e-5)) { lastSun.copy(U.sun.value); this.row = 0; this.rowSun = s.y; }
    if (this.row < SKY_H) {
      const end = whole ? SKY_H : Math.min(SKY_H, this.row + 5);
      for (; this.row < end; this.row++) for (let i = 0; i < SKY_W; i++) {
        skyColor(rowElevation(this.row), (i / (SKY_W - 1)) * Math.PI, this.rowSun, this.t);
        this.back.set(this.t, (this.row * SKY_W + i) * 3);
      }
      if (this.row >= SKY_H) this.publish();
    }
    // Луна идёт навстречу солнцу.
    U.moon.value.set(-s.x * 0.8 + 0.25, Math.max(0.3, -s.y * 0.75 + 0.18), -s.z * 0.55 - 0.35).normalize();
    this.applyLight();
  }

  private publish(): void {
    const data = skyMap.image.data as Uint16Array, night = clamp((0.02 - this.rowSun) / 0.16, 0, 1), one = half(1);
    let r = 0, g = 0, b = 0, w = 0;
    for (let j = 0; j < SKY_H; j++) {
      const el = rowElevation(j), glow = night * 0.02 * Math.exp(-el * 5);
      for (let i = 0; i < SKY_W; i++) {
        const o = j * SKY_W + i, c = this.back;
        // Ночью остаётся глубокая синева и отсвет города у горизонта.
        const R = c[o * 3]! + night * 0.0042 + glow * 1.25, Gr = c[o * 3 + 1]! + night * 0.0062 + glow * 0.86, B = c[o * 3 + 2]! + night * 0.0128 + glow * 0.6;
        data[o * 4] = half(R); data[o * 4 + 1] = half(Gr); data[o * 4 + 2] = half(B); data[o * 4 + 3] = one;
        const k = (Math.cos(el) * (Math.sin(el) + 0.15)) * (j + 1);
        r += R * k; g += Gr * k; b += B * k; w += k;
      }
    }
    skyMap.needsUpdate = true;
    this.skyBase.setRGB(r / w, g / w, b / w);
    if (this.envSun.distanceToSquared(U.sun.value) > 0.0012) { this.envSun.copy(U.sun.value); this.version++; }
  }

  private smog(): void {
    const { top, soft, dense } = CONFIG.smog, want = this.air === 'clear' ? 0 : this.air === 'smog' ? 1 : CONFIG.season.smog[this.season][0] + CONFIG.season.smog[this.season][1] * smogAt(this.clock.hours);
    U.smog.value = dense * want;
    // Сколько слоя осталось над головой.
    const over = Math.log(1 + Math.exp((top - this.height) / soft)) * soft * U.smog.value, sy = Math.max(U.keyDir.value.y, 0.16);
    U.veil.value = 1 - Math.exp(-over * 2.2);
    const cut = 0.24 + 0.76 * Math.exp((-over * 0.9) / sy);
    this.light.intensity *= cut; U.key.value.copy(U.keyHigh.value).multiplyScalar(cut);
    if (Math.abs(U.veil.value - this.envVeil) > 0.07) { this.envVeil = U.veil.value; this.version++; }
  }

  /** Тучи: солнце почти гаснет, а рассеянный свет становится серым. */
  private clouds(): void {
    const { rain, skyBase: b, light } = this, sky = U.sky.value as THREE.Color, sun = U.keyHigh.value as THREE.Color, day = sun.r * 0.3 + sun.g * 0.5 + sun.b * 0.2;
    U.rain.value = rain;
    const grey = (b.r * 0.3 + b.g * 0.5 + b.b * 0.2) * 0.62 + day * 0.07, k = rain * 0.96;
    sky.setRGB(lerp(b.r, grey * 0.95, k), lerp(b.g, grey, k), lerp(b.b, grey * 1.07, k));
    const cut = 1 - 0.95 * rain;
    light.intensity *= cut; sun.multiplyScalar(cut); (U.sunLight.value as THREE.Color).multiplyScalar(1 - rain);
    if (Math.abs(rain - this.envRain) > 0.09 || (rain !== this.envRain && (rain === 0 || rain === 1))) { this.envRain = rain; this.version++; }
  }

  private applyLight(): void {
    const { light, dir, s } = this, sy = this.clock.sun.y, night = this.clock.night;
    sunColor(sy, s);
    U.sunLight.value.setRGB(s[0], s[1], s[2]);
    U.night.value = night;
    const moon = clamp((-0.035 - sy) / 0.08, 0, 1);
    if (sy > -0.035) {
      dir.copy(U.sun.value);
      dir.y = Math.max(dir.y, 0.035);
      dir.normalize();
      const top = Math.max(s[0], s[1], s[2], 1e-4);
      light.color.setRGB(s[0] / top, s[1] / top, s[2] / top);
      light.intensity = 6.1 * top * clamp((sy + 0.02) / 0.07, 0, 1);
    } else {
      dir.copy(U.moon.value);
      light.color.setRGB(0.62, 0.75, 1);
      light.intensity = 0.2 * moon;
    }
    U.keyHigh.value.copy(light.color).multiplyScalar(light.intensity / Math.PI);
    U.keyDir.value.copy(dir);
    this.clouds();
    this.smog();
    // Глаз привыкает к темноте.
    // На закате свет слабеет раньше, чем темнеет небо: глаз успевает привыкнуть.
    this.exposure = lerp(1, 2.3, sstep(0.16, -0.12, sy)) + 0.75 * sstep(0.34, 0.12, sy) * sstep(-0.1, 0.06, sy);
  }
}
