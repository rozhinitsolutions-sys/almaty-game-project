import * as THREE from 'three/webgpu';
import { abs, acos, clamp, cos, cross, dot, exp, float, Fn, fract, If, interleavedGradientNoise, length, max, mix, normalize, perspectiveDepthToViewZ, pow, screenCoordinate, sign, sin, smoothstep, step, texture, uniform, uv, vec2, vec3, vec4 } from 'three/tsl';
import { CONFIG } from '../config';
import { U, type F, type V2, type V3, type V4 } from './light';

const P = CONFIG.render.post;
export interface PostLevel { samples: number; ao: boolean; bloom: boolean; shafts: boolean }

const target = (type: THREE.TextureDataType, format: THREE.PixelFormat, filter: THREE.MagnificationTextureFilter = THREE.LinearFilter): THREE.RenderTarget => {
  const t = new THREE.RenderTarget(1, 1, { type, format, depthBuffer: false, minFilter: filter as THREE.MinificationTextureFilter, magFilter: filter });
  t.texture.generateMipmaps = false;
  return t;
};
type Changing = F & { assign(v: F): void };
const luma = (c: V3): F => dot(c, vec3(0.2126, 0.7152, 0.0722));

/**
 * Кадр целиком: сцена в широком диапазоне яркости со сглаживанием, мягкое затенение в углах,
 * свечение ярких мест, плёночная кривая и лёгкая цветокоррекция. Проходы идут по порядку, без графа узлов.
 */
export class Post {
  readonly main: THREE.RenderTarget;
  exposure = uniform(1);
  private readonly depth = target(THREE.FloatType, THREE.RedFormat, THREE.NearestFilter);
  private readonly ao = [target(THREE.UnsignedByteType, THREE.RGFormat, THREE.NearestFilter), target(THREE.UnsignedByteType, THREE.RGFormat, THREE.NearestFilter)] as const;
  private readonly down: THREE.RenderTarget[] = [];
  private readonly up: THREE.RenderTarget[] = [];
  private readonly quad = new THREE.QuadMesh(new THREE.NodeMaterial());
  private readonly size = new THREE.Vector2();
  private readonly near = uniform(0.1);
  private readonly far = uniform(1000);
  /** Тангенсы половин угла обзора. */
  private readonly lens = uniform(new THREE.Vector2(1, 1));
  private readonly full = uniform(new THREE.Vector2(1, 1));
  private readonly half = uniform(new THREE.Vector2(1, 1));
  private readonly bloomK = uniform(0.05);
  /** Лучи солнца: место солнца на экране, их цвет (ноль — нет), мелкий лист. */
  private readonly rays = target(THREE.UnsignedByteType, THREE.RGFormat);
  private readonly sunAt = uniform(new THREE.Vector2(0.5, 0.5));
  private readonly rayColour = uniform(new THREE.Vector3());
  private readonly aspect = uniform(1.6);
  private readonly sight = new THREE.Vector3();
  private readonly aoOn = uniform(1);
  private readonly mats: { linear: THREE.NodeMaterial; ao: THREE.NodeMaterial; blurX: THREE.NodeMaterial; blurY: THREE.NodeMaterial; down: THREE.NodeMaterial[]; up: THREE.NodeMaterial[]; out: THREE.NodeMaterial; rays: THREE.NodeMaterial };
  private level: PostLevel;

  constructor(level: PostLevel) {
    this.level = level;
    this.main = new THREE.RenderTarget(1, 1, { type: THREE.HalfFloatType, samples: level.samples, depthTexture: new THREE.DepthTexture(1, 1) });
    this.main.texture.generateMipmaps = false;
    for (let i = 0; i < P.bloomLevels; i++) { this.down.push(target(THREE.HalfFloatType, THREE.RGBAFormat)); if (i < P.bloomLevels - 1) this.up.push(target(THREE.HalfFloatType, THREE.RGBAFormat)); }
    this.mats = this.materials();
  }

  set(level: PostLevel): void {
    if (this.main.samples !== level.samples) { this.main.samples = level.samples; this.main.dispose(); }
    this.level = level;
    this.aoOn.value = level.ao ? 1 : 0;
  }

  private mat(node: THREE.Node, name: string): THREE.NodeMaterial {
    const m = new THREE.NodeMaterial();
    m.fragmentNode = node; m.name = name; m.depthTest = m.depthWrite = false;
    return m;
  }

  private materials(): Post['mats'] {
    const at = uv() as V2, depthTex = this.main.depthTexture!;
    const linear = this.mat(Fn(() => {
      // Одна из четырёх точек, в шахматном порядке.
      const p = screenCoordinate.xy.floor(), odd = fract(p.x.add(p.y).mul(0.5)).mul(2), q = p.mul(2).add(vec2(odd.add(0.5), 0.5));
      const z = perspectiveDepthToViewZ(texture(depthTex, q.div(this.full)).r, this.near, this.far).negate();
      return vec4(z, 0, 0, 1);
    })(), 'Глубина');

    const D = (p: V2): F => texture(this.depth.texture, p).r as unknown as F;
    const view = (p: V2, z: F): V3 => vec3(p.x.mul(2).sub(1).mul(this.lens.x).mul(z), float(1).sub(p.y.mul(2)).mul(this.lens.y).mul(z), z.negate());
    const ao = this.mat(Fn(() => {
      const z = D(at).toVar(), out = float(1).toVar();
      const px = vec2(1).div(this.half).toVar();
      If(z.lessThan(P.aoFar), () => {
        const c = view(at, z).toVar();
        const side = (o: V2): V3 => { const p = at.add(o.mul(px)); return view(p, D(p)); };
        const l = c.sub(side(vec2(-1, 0))).toVar(), r = side(vec2(1, 0)).sub(c).toVar(), t = side(vec2(0, -1)).sub(c).toVar(), b = c.sub(side(vec2(0, 1))).toVar();
        const dx = abs(l.z).lessThan(abs(r.z)).select(l, r), dy = abs(t.z).lessThan(abs(b.z)).select(t, b);
        const n = normalize(cross(dx, dy)).toVar(), v = normalize(c.negate()).toVar();
        // Чуть ближе к камере: плоские поверхности не затеняют сами себя.
        c.addAssign(v.mul(z.mul(0.0012))); c.addAssign(n.mul(z.mul(0.0018)));
        // У самой камеры (салон) радиус маленький: иначе тесное помещение чернеет целиком.
        const radius = float(P.aoRadius).add(z.mul(0.035)).min(P.aoRadiusFar).min(z.mul(P.aoNear)).toVar();
        const reach = radius.div(z.mul(this.lens.y).mul(2)).mul(this.half.y).min(this.half.y.mul(0.16)).toVar();
        const turn = interleavedGradientNoise(screenCoordinate.xy).toVar(), shift = fract(turn.mul(7.31).add(0.37)).toVar();
        const sum = float(0).toVar();
        const SLICES = 2, STEPS = 4;
        for (let i = 0; i < SLICES; i++) {
          const phi = turn.add(i).mul(Math.PI / SLICES).toVar(), w = vec2(cos(phi), sin(phi)).toVar();
          const dirV = vec3(w, 0), ortho = dirV.sub(v.mul(dot(dirV, v))).toVar(), axis = normalize(cross(ortho, v)).toVar();
          const pn = n.sub(axis.mul(dot(n, axis))).toVar(), len = length(pn).max(1e-4).toVar();
          const cosN = clamp(dot(pn, v).div(len), 0, 1).toVar(), gamma = sign(dot(ortho, pn)).mul(acos(cosN)).toVar();
          const low0 = cos(gamma.add(Math.PI / 2)).toVar(), low1 = cos(gamma.sub(Math.PI / 2)).toVar();
          const h0 = low0.toVar(), h1 = low1.toVar();
          for (let j = 0; j < STEPS; j++) {
            const s = shift.add(j).div(STEPS), k = s.mul(s).mul(reach).add(1.2), o = w.mul(vec2(1, -1)).mul(k).mul(px).toVar();
            const probe = (p: V2, low: F, best: Changing) => {
              const d = view(p, D(p)).sub(c).toVar(), q = length(d).max(1e-4).toVar();
              const fade = clamp(float(1).sub(q.div(radius).sub(0.35).div(0.65)), 0, 1);
              best.assign(max(best, mix(low, dot(d, v).div(q), fade)));
            };
            probe(at.add(o) as unknown as V2, low0, h0 as unknown as Changing);
            probe(at.sub(o) as unknown as V2, low1, h1 as unknown as Changing);
          }
          const a = acos(clamp(h1, -1, 1)).negate(), b2 = acos(clamp(h0, -1, 1)), sinN = sin(gamma);
          const arc = (h: F) => cosN.add(h.mul(2).mul(sinN)).sub(cos(h.mul(2).sub(gamma))).div(4);
          sum.addAssign(len.mul(arc(a as unknown as F).add(arc(b2 as unknown as F))));
        }
        out.assign(pow(clamp(sum.div(SLICES), 0.02, 1), P.aoPower));
        out.assign(mix(out, 1, smoothstep(P.aoFar * 0.5, P.aoFar, z)));
      });
      return vec4(out, 0, 0, 1);
    })(), 'Затенение');

    // Сглаживание шума, не перетекающее через края предметов.
    const blur = (from: THREE.Texture, dir: readonly [number, number]) => this.mat(Fn(() => {
      const z = D(at).toVar(), px = vec2(dir[0], dir[1]).div(this.half).toVar(), sum = texture(from, at).r.toVar(), w = float(1).toVar();
      for (const i of [-3, -2, -1, 1, 2, 3]) {
        const p = at.add(px.mul(i)), k = exp(abs(D(p).sub(z)).div(z.mul(0.012).add(0.02)).negate()).mul(Math.exp(-(i * i) / 7)).toVar();
        sum.addAssign(texture(from, p).r.mul(k)); w.addAssign(k);
      }
      return vec4(sum.div(w), 0, 0, 1);
    })(), 'Сглаживание затенения');

    // Свечение: тринадцать проб вниз, шатёр вверх.
    const down = this.down.map((_, i) => {
      const src = i === 0 ? this.main.texture : this.down[i - 1]!.texture, texel = uniform(new THREE.Vector2());
      const m = this.mat(Fn(() => {
        const s = (x: number, y: number): V3 => texture(src, at.add(vec2(x, y).mul(texel))).rgb.min(P.bloomMax);
        const group = (a: V3, b: V3, c: V3, d: V3): V4 => {
          const v = a.add(b).add(c).add(d).mul(0.25);
          // На первой ступени яркие одиночные точки гасятся, иначе они мерцают.
          const k = i === 0 ? float(1).div(luma(v).add(1)) : float(1);
          return vec4(v.mul(k), k);
        };
        const mid = s(0, 0).toVar(), a = s(-2, -2).toVar(), b = s(0, -2).toVar(), c = s(2, -2).toVar(), d = s(-2, 0).toVar(), e = s(2, 0).toVar(), f = s(-2, 2).toVar(), g = s(0, 2).toVar(), h = s(2, 2).toVar();
        const r = group(s(-1, -1), s(1, -1), s(-1, 1), s(1, 1)).mul(0.5).add(group(a, b, d, mid).add(group(b, c, mid, e)).add(group(d, mid, f, g)).add(group(mid, e, g, h)).mul(0.125));
        return vec4(r.rgb.div(r.a), 1);
      })(), `Свечение вниз ${i}`);
      m.userData.texel = texel;
      return m;
    });
    const up = this.up.map((_, i) => {
      const small = (i === this.up.length - 1 ? this.down[i + 1]! : this.up[i + 1]!).texture, texel = uniform(new THREE.Vector2());
      const m = this.mat(Fn(() => {
        const s = (x: number, y: number): V3 => texture(small, at.add(vec2(x, y).mul(texel))).rgb;
        const tent = s(0, 0).mul(4).add(s(-1, 0).add(s(1, 0)).add(s(0, -1)).add(s(0, 1)).mul(2)).add(s(-1, -1)).add(s(1, -1)).add(s(-1, 1)).add(s(1, 1)).div(16);
        return vec4(mix(texture(this.down[i]!.texture, at).rgb, tent, P.bloomSpread), 1);
      })(), `Свечение вверх ${i}`);
      m.userData.texel = texel;
      return m;
    });

    // Лучи: от точки к солнцу идём по экрану и считаем, где видно небо. Крона и крыши оставляют тёмные полосы.
    const rays = this.mat(Fn(() => {
      const N = P.rays.steps, way = this.sunAt.sub(at).toVar(), stepV = way.mul(P.rays.length / N).toVar(), sum = float(0).toVar(), w = float(1e-4).toVar();
      const p = at.add(stepV.mul(interleavedGradientNoise(screenCoordinate.xy))).toVar();
      for (let i = 0; i < N; i++) {
        const inside = step(0, p.x).mul(step(p.x, 1)).mul(step(0, p.y)).mul(step(p.y, 1)), open = smoothstep(P.rays.sky * 0.5, P.rays.sky, perspectiveDepthToViewZ(texture(depthTex, p.clamp(0.001, 0.999)).r, this.near, this.far).negate());
        const near = exp(length(p.sub(this.sunAt).mul(vec2(this.aspect, 1))).mul(-P.rays.focus)), k = 1 - (i / N) * 0.6;
        sum.addAssign(mix(float(0.35), open, inside).mul(near).mul(k)); w.addAssign(k); p.addAssign(stepV);
      }
      return vec4(sum.div(w), 0, 0, 1);
    })(), 'Лучи солнца');

    const out = this.mat(Fn(() => {
      const c = texture(this.main.texture, at).rgb.toVar();
      // Чёткость: деталь усиливается, но не выходит за яркость соседей, поэтому ореолов нет.
      const tap = (x: number, y: number): V3 => texture(this.main.texture, at.add(vec2(x, y).div(this.full))).rgb as unknown as V3, soft = (v: V3): V3 => v.div(luma(v).mul(this.exposure).add(1)) as unknown as V3;
      const n0 = soft(tap(0, -1)).toVar(), n1 = soft(tap(0, 1)).toVar(), n2 = soft(tap(-1, 0)).toVar(), n3 = soft(tap(1, 0)).toVar(), s0 = soft(c as unknown as V3).toVar();
      const lo = n0.min(n1).min(n2).min(n3).min(s0), hi = n0.max(n1).max(n2).max(n3).max(s0), crisp = s0.add(s0.mul(4).sub(n0).sub(n1).sub(n2).sub(n3).mul(P.sharp)).clamp(lo, hi).toVar();
      c.assign(crisp.div(luma(crisp as unknown as V3).mul(this.exposure).oneMinus().max(0.004)));
      // Затенение поднимается до полного разрешения с оглядкой на глубину.
      const z = perspectiveDepthToViewZ(texture(depthTex, at).r, this.near, this.far).negate().toVar();
      const g = at.mul(this.half).sub(0.5).toVar(), f = fract(g).toVar(), base = g.floor().add(0.5).toVar();
      // Нет соседа с похожей глубиной (край далёкого дома или дерева): затенения нет.
      const sum = float(1e-4).toVar(), w = float(1e-4).toVar();
      for (const [x, y] of [[0, 0], [1, 0], [0, 1], [1, 1]] as const) {
        const p = base.add(vec2(x, y)).div(this.half), k = (x ? f.x : f.x.oneMinus()).mul(y ? f.y : f.y.oneMinus()).add(0.02).mul(exp(abs(D(p).sub(z)).div(z.mul(0.02).add(0.03)).negate())).toVar();
        sum.addAssign(texture(this.ao[0].texture, p).r.mul(k)); w.addAssign(k);
      }
      const occ = mix(float(1), sum.div(w), this.aoOn).toVar();
      // Прямой свет углы не гасят: на ярких местах затенение слабее.
      const bright = luma(c).mul(this.exposure), keep = smoothstep(0.35, 1.5, bright).mul(0.65);
      c.mulAssign(mix(occ, float(1), keep));
      c.assign(mix(c, texture(this.up[0]!.texture, at).rgb, this.bloomK));
      // Луч — это воздух между глазом и предметом: чем дальше предмет, тем он заметнее.
      c.addAssign(this.rayColour.mul(texture(this.rays.texture, at).r).mul(float(1).sub(exp(z.div(-P.rays.air)))));
      c.mulAssign(this.exposure);
      const q = at.sub(0.5).mul(vec2(1.05, 0.95)), vignette = float(1).sub(dot(q, q).mul(P.vignette));
      c.mulAssign(vignette);
      // Вид снимка: насыщенность, тепло, контраст и тёмные края. В игре ничего не меняет.
      const t = this.tone, plain = grade(filmic(c)).toVar() as unknown as V3, tinted = mix(vec3(luma(plain)), plain, t.x).mul(vec3(t.y.add(1), 1, t.y.oneMinus())).max(0);
      const film = tinted.div(0.18).max(1e-5).pow(t.z).mul(0.18).mul(dot(q, q).mul(t.w).mul(1.6).oneMinus().max(0)) as unknown as V3;
      const noise = interleavedGradientNoise(screenCoordinate.xy).sub(0.5).div(255);
      return vec4(encode(film).add(noise), 1);
    })(), 'Кадр');
    return { linear, ao, blurX: blur(this.ao[0].texture, [1, 0]), blurY: blur(this.ao[1].texture, [0, 1]), down, up, out, rays };
  }

  resize(renderer: THREE.WebGPURenderer): void {
    const { size } = this;
    renderer.getDrawingBufferSize(size);
    const w = Math.max(2, size.x), h = Math.max(2, size.y);
    if (this.main.width === w && this.main.height === h) return;
    this.main.setSize(w, h);
    this.full.value.set(w, h);
    const hw = Math.ceil(w / 2), hh = Math.ceil(h / 2);
    this.half.value.set(hw, hh);
    this.rays.setSize(Math.ceil(w / 4), Math.ceil(h / 4)); this.aspect.value = w / h;
    this.depth.setSize(hw, hh); this.ao[0].setSize(hw, hh); this.ao[1].setSize(hw, hh);
    let x = w, y = h;
    this.down.forEach((d, i) => {
      (this.mats.down[i]!.userData.texel as { value: THREE.Vector2 }).value.set(1 / x, 1 / y);
      x = Math.max(1, x >> 1); y = Math.max(1, y >> 1);
      d.setSize(x, y);
      this.up[i]?.setSize(x, y);
    });
    this.up.forEach((_, i) => { const s = this.down[i + 1]!; (this.mats.up[i]!.userData.texel as { value: THREE.Vector2 }).value.set(1 / s.width, 1 / s.height); });
  }

  private pass(renderer: THREE.WebGPURenderer, to: THREE.RenderTarget | null, m: THREE.NodeMaterial): void {
    renderer.setRenderTarget(to);
    this.quad.material = m;
    this.quad.render(renderer);
  }

  /** Где на экране солнце и видны ли лучи: только когда оно перед камерой, над горизонтом и не за тучами. */
  private shine(renderer: THREE.WebGPURenderer, camera: THREE.PerspectiveCamera): void {
    const { sight, sunAt, rayColour } = this, sun = U.sun.value as THREE.Vector3, key = U.key.value;
    sight.copy(sun).transformDirection(camera.matrixWorldInverse);
    const front = Math.min(1, Math.max(0, (-sight.z - 0.12) / 0.45)), day = Math.min(1, Math.max(0, sun.y / 0.06)) * (1 - U.night.value), power = this.level.shafts ? front * day * P.rays.power * (1 + P.rays.low * Math.max(0, 1 - sun.y / 0.5)) : 0;
    if (power <= 1e-4) { rayColour.value.set(0, 0, 0); return; }
    sunAt.value.set(0.5 + (0.5 * sight.x) / -sight.z / this.lens.value.x, 0.5 - (0.5 * sight.y) / -sight.z / this.lens.value.y);
    rayColour.value.set(key.r, key.g, key.b).multiplyScalar(power);
    this.pass(renderer, this.rays, this.mats.rays);
  }

  /** Насыщенность, тепло, контраст, тёмные края: вид снимка. */
  private readonly tone = uniform(new THREE.Vector4(1, 0, 1, 0));
  tint(t: readonly [number, number, number, number]): void { this.tone.value.set(...t); }
  /** Куда рисуется сцена, в нужном размере. */
  sized(renderer: THREE.WebGPURenderer): THREE.RenderTarget { this.resize(renderer); return this.main; }

  render(renderer: THREE.WebGPURenderer, scene: THREE.Scene, camera: THREE.PerspectiveCamera): void {
    this.resize(renderer);
    const { mats, level } = this, e = camera.projectionMatrix.elements;
    this.near.value = camera.near; this.far.value = camera.far;
    this.lens.value.set(1 / e[0]!, 1 / e[5]!);
    renderer.setRenderTarget(this.main);
    renderer.render(scene, camera);
    if (level.ao) {
      this.pass(renderer, this.depth, mats.linear);
      this.pass(renderer, this.ao[0], mats.ao);
      this.pass(renderer, this.ao[1], mats.blurX);
      this.pass(renderer, this.ao[0], mats.blurY);
    }
    if (level.bloom) {
      this.down.forEach((d, i) => this.pass(renderer, d, mats.down[i]!));
      for (let i = this.up.length - 1; i >= 0; i--) this.pass(renderer, this.up[i]!, mats.up[i]!);
    }
    this.shine(renderer, camera);
    this.bloomK.value = level.bloom ? P.bloomDay + (P.bloomNight - P.bloomDay) * U.night.value : 0;
    this.pass(renderer, null, mats.out);
  }
}

/** Плёночная кривая: мягкие света без выгорания в чистый цвет, плотные тени. */
const filmic = (c: V3): V3 => {
  // Перекрёстное смешение каналов перед кривой: яркий цвет уходит к белому, как на плёнке.
  const k = vec3(dot(c, vec3(0.842, 0.0784, 0.0796)), dot(c, vec3(0.0423, 0.8784, 0.0793)), dot(c, vec3(0.0424, 0.0784, 0.8792)));
  const l = clamp(max(k, 1e-6).log2().add(P.film.low).div(P.film.low + P.film.high), 0, 1);
  // Сигмоида в логарифме яркости.
  const x = l, x2 = x.mul(x), x4 = x2.mul(x2);
  const s = x4.mul(x2).mul(15.5).sub(x4.mul(x).mul(40.14)).add(x4.mul(31.96)).sub(x2.mul(x).mul(6.868)).add(x2.mul(0.4298)).add(x.mul(0.1191)).sub(0.00232);
  const o = clamp(s, 0, 1);
  const m = vec3(dot(o, vec3(1.1969, -0.098, -0.099)), dot(o, vec3(-0.0529, 1.1519, -0.099)), dot(o, vec3(-0.053, -0.098, 1.151)));
  return max(m, 0).pow(2.2);
};
/** Контраст, насыщенность, тёплые света и холодные тени. */
const grade = (c: V3): V3 => {
  const G = P.grade, l = luma(c);
  let v: V3 = mix(vec3(l), c, G.saturation);
  const p = v.max(1e-5).pow(1 / 2.2), t = p.sub(0.435).mul(G.contrast).add(0.435).max(0);
  const tone = mix(vec3(...G.shadows), vec3(...G.lights), smoothstep(0.05, 0.85, t.dot(vec3(0.3, 0.59, 0.11))));
  v = t.mul(tone).pow(2.2);
  return v;
};
const encode = (c: V3): V3 => mix(c.mul(12.92), c.max(1e-6).pow(1 / 2.4).mul(1.055).sub(0.055), step(0.0031308, c));
