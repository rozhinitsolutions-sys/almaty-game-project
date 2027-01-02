import { abs, atan, float, fract, length, max, min, mix, positionGeometry, sin, smoothstep, step, texture, vec2, vec3 } from 'three/tsl';
import type * as THREE from 'three/webgpu';
import type { F, V2, V3, V4 } from './light';

/** Края кузова, м: нос, корма, полуширина. */
export interface Hull { nose: number; tail: number; wide: number }

/** Насколько точка попадает в каждую из битых зон: перед, зад, левый и правый борт. */
function near(p: V3, h: V4, b: Hull): { f: F; r: F; l: F; d: F } {
  const door = smoothstep(1.5, 0.8, abs(p.z)).mul(0.85).add(0.15), deep = (x: F): F => smoothstep(b.wide - 0.34, b.wide - 0.02, x) as F;
  return { f: smoothstep(b.nose - 1.05, b.nose - 0.05, p.z).mul(h.x) as F, r: smoothstep(b.tail + 0.95, b.tail + 0.05, p.z).mul(h.y) as F, l: deep(p.x).mul(door).mul(h.z) as F, d: deep(p.x.negate() as F).mul(door).mul(h.w) as F };
}

/** Изломы листа: острые складки нескольких направлений, 0..1. Из них и сдвиг точек, и наклон поверхности, поэтому свет ложится верно. */
function folds(u: F, v: F, s: number): F {
  const ridge = (x: F): F => abs(fract(x).sub(0.5)).mul(2) as F, warp = sin(v.mul(6.1).add(s * 2)).mul(0.17);
  return ridge(u.mul(1.9).add(v.mul(0.9)).add(warp).add(s) as F).mul(0.5).add(ridge(u.mul(-1.3).add(v.mul(2.7)).add(warp).add(s * 1.7) as F).mul(0.32)).add(ridge(u.mul(4.3).add(v.mul(3.1)).add(s * 2.3) as F).mul(0.18)) as F;
}
/** Складки спереди, сзади и по борту в этой точке. */
const creases = (p: V3): { front: F; rear: F; side: F } => ({ front: folds(p.x, p.y.add(p.z.mul(0.6)) as F, 0.37), rear: folds(p.x, p.y.sub(p.z.mul(0.6)) as F, 0.81), side: smoothstep(0.1, 0.95, folds(p.z.mul(0.34) as F, p.y.mul(0.62) as F, 0.13)) as F });

/** Мятый кузов: точки уходят внутрь, один угол глубже другого, капот встаёт горбом. Рисунок держится за исходное место, поэтому не съезжает. */
export function crumple(h: V4, b: Hull): V3 {
  const p = positionGeometry as unknown as V3, { f, r, l, d } = near(p, h, b), c = creases(p);
  const corner = (k: number): F => sin(p.x.mul(1.7 * k).add(0.5)).mul(0.13).add(0.17) as F;
  const hump = smoothstep(0.62, 0.95, p.y).mul(f).mul(f.oneMinus()).mul(4).mul(c.front.mul(0.5).add(0.6)).mul(0.1);
  // Борт мнётся неглубоко: за ним сразу обивка двери, и она вылезла бы наружу.
  return vec3(
    p.x.sub(l.mul(c.side.mul(0.065).add(0.015))).add(d.mul(c.side.mul(0.065).add(0.015))).mul(f.mul(0.06).oneMinus()),
    p.y.add(hump).sub(f.mul(c.front).mul(0.05)).add(r.mul(c.rear).mul(0.03)),
    p.z.sub(f.mul(c.front.mul(0.2).add(corner(1)))).add(r.mul(c.rear.mul(0.18).add(corner(-1)))),
  ) as unknown as V3;
}

/** Содранная краска и изломы: bare — где виден грунт, shiny — где голый металл, height — неровность, м. */
export function scars(noise: THREE.Texture, p: V3, h: V4, b: Hull): { bare: F; shiny: F; height: F } {
  const { f, r, l, d } = near(p, h, b), ends = max(f, r), sides = max(l, d), w = max(ends, sides), map = (u: F, v: F, lod: number): F => texture(noise, vec2(u, v) as unknown as V2).level(float(lod)).r as unknown as F, c = creases(p);
  // По бортам царапины тянутся вдоль, спереди и сзади краска сбита пятнами, сильнее на гребнях складок.
  const long = map(p.z.mul(0.11) as F, p.y.mul(1.9) as F, 1.5), blot = map(p.x.mul(0.55).add(p.z.mul(0.2)) as F, p.y.mul(0.7).add(p.z.mul(0.35)) as F, 2), side = step(ends, sides);
  const n = mix(blot.add(mix(c.rear, c.front, step(r, f)).mul(0.22)), long.add(c.side.sub(0.5).mul(0.08)), side), edge = mix(float(0.93).sub(w.mul(0.27)), float(0.76).sub(w.mul(0.15)), side);
  return { bare: smoothstep(edge, edge.add(0.035), n).mul(step(0.06, w)) as F, shiny: smoothstep(edge.add(0.05), edge.add(0.1), n) as F, height: mix(mix(c.rear.mul(r), c.front.mul(f), step(r, f)), c.side.mul(sides).mul(0.5), side).mul(0.075) as F };
}

/** Разбитое стекло: 1 на трещине. Лучи расходятся от места удара, между ними дуги. */
export function cracks(at: V2, amount: F, px: F): F {
  const r = length(at).max(0.004), a = atan(at.y, at.x).div(Math.PI * 2).add(0.5), bent = a.add(sin(r.mul(19).add(a.mul(30))).mul(0.004)), N = 17;
  const ray = abs(fract(bent.mul(N)).sub(0.5)).mul(r).mul((Math.PI * 2) / N), ring = abs(fract(r.mul(6.5).add(sin(a.mul(Math.PI * 2 * 5)).mul(0.2))).sub(0.5)).div(6.5);
  // Вдали линия тоньше точки экрана: она не пропадает, а бледнеет.
  const thin = (d: F, w: number): F => float(w).sub(d).div(px).add(0.5).clamp(0, 1).mul(min(float(1), float(w * 3).div(px))) as F;
  const lines = max(thin(ray as F, 0.0028), thin(ring as F, 0.0018).mul(step(0.5, fract(a.mul(9.7).add(r.mul(2)))))), reach = amount.mul(0.95);
  return lines.mul(smoothstep(reach, reach.mul(0.55), r)).add(smoothstep(0.05, 0.02, r).mul(0.6)).mul(step(0.02, amount)).min(1) as F;
}
