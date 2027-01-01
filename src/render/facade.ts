import * as THREE from 'three/webgpu';
import { snowed, snowOn } from './seasons';
import { abs, attribute, cameraPosition, clamp, dot, exp, float, floor, Fn, fract, fwidth, hash, If, max, min, mix, mod, normalize, positionWorld, pow, reflect, sin, smoothstep, step, texture, transformNormalToView, uniform, varying, vec2, vec3 } from 'three/tsl';
import { DOOR_STEP, WALL, type BlockMesh } from '../world/houses';
import { FACADE } from '../world/format';
import { bounce, cityGlow, farSun, fresnel, horizon, lampLight, neighbours, openSky, U, type F, type V2, type V3 } from './light';
import { bend, SURFACE, type Surfaces } from './surfaces';
import { puddles, soaked, wetShine } from './wet';

/** Доля окон, где горит свет: вечером половина, глубокой ночью единицы. */
export const litShare = uniform(0);
/** Дальше этой границы балконы рисует стена, ближе стоят настоящие. */
export const BALCONY_NEAR = 150;

const UP = vec3(0, 1, 0);
const L = SURFACE;
/** Отделка по типу дома: два варианта и доля первого. */
const COATS: readonly (readonly [number, number, number])[] = [
  [L.brick, L.plaster, 0.45], [L.concrete, L.concrete, 1], [L.plaster, L.plaster, 1], [L.stone, L.plaster, 0.45], [L.concrete, L.metal, 0.5],
  [L.brick, L.plaster, 0.5], [L.brick, L.plaster, 0.55], [L.metal, L.metal, 1], [L.stone, L.plaster, 0.5], [L.metal, L.metal, 1],
];
/** Глубина окна в стене, м. */
const DEEP = [0.13, 0.15, 0.24, 0.16, 0.04, 0.12, 0.1, 0.1, 0.22, 0.1];

/** Дома целиком: стены с окнами в глубине, комнаты за стёклами, крыши. Один материал на весь город. */
export function facadeMaterial(S: Surfaces, noise: THREE.Texture): THREE.MeshStandardNodeMaterial {
  const mat = new THREE.MeshStandardNodeMaterial({ metalness: 0 }) as THREE.MeshStandardNodeMaterial & { farSunNode?: F };
  const nk = varying(attribute<'vec4'>('nk', 'vec4')), win = varying(attribute<'vec4'>('win', 'vec4')), m = varying(attribute<'vec4'>('mat', 'vec4')), tint = varying(attribute<'vec4'>('tint', 'vec4')), size = varying(attribute<'vec4'>('size', 'vec4')).mul(255);
  const uv = varying(attribute<'vec2'>('uv', 'vec2')).mul(32767 / 256);
  const kind = nk.w.mul(127).add(0.5).floor(), is = (k: number): F => step(k - 0.5, kind).mul(step(kind, k + 0.5));
  const wall = is(0), deck = is(1), slope = is(2);
  const n0 = normalize(nk.xyz), tan = normalize(mix(vec3(1, 0, 0), vec3(n0.z.negate(), 0, n0.x), wall.max(slope)).add(vec3(1e-5, 0, 0)));
  const up3 = mix(vec3(0, 0, 1), UP, wall.max(is(3)));
  const cellW = max(size.x.div(40), 0.5), floorH = max(size.y.div(40), 2), cell = vec2(cellW, floorH);
  const id = floor(uv), f = fract(uv), q = f.mul(cell), p = uv.mul(mix(vec2(1), cell, wall)), up = p.y;
  const px = fwidth(uv).mul(cell).max(1e-4);
  const near = smoothstep(0.8, 0.3, max(px.x.div(cellW), px.y.div(floorH)));

  const seed = m.x.mul(255).add(0.5).floor().add(m.y.mul(255).add(0.5).floor().mul(256)), side = floor(n0.x.mul(3.9)).add(floor(n0.z.mul(3.9)).mul(9)).add(40);
  const s1 = hash(seed), s2 = hash(seed.add(7001)), s3 = hash(seed.add(15013));
  const w0 = id.x.add(2000).add(id.y.mul(137)).add(seed.mul(3)).add(side.mul(911));
  // Издалека каждое окно меньше пикселя: случайность сходит к среднему, иначе стены рябят.
  const rnd = (k: number): F => mix(float(0.5), hash(w0.add(k * 7919)), near);
  // Но совсем одинаковые окна издалека выглядят листом: случайность переходит к группам окон по две, четыре, восемь, всегда крупнее точки экрана.
  const level = max(px.x.div(cellW), px.y.div(floorH)).mul(5).max(1).log2(), step0 = floor(level);
  const bunch = (l: F): F => { const k = pow(float(2), l).add(0.01).floor(); return hash(floor(id.x.div(k)).add(2000).add(floor(id.y.div(k)).mul(137)).add(seed.mul(3)).add(side.mul(911)).add(l.mul(1777))); };
  const spread = mix(mix(bunch(step0), bunch(step0.add(1)), fract(level)), float(0.5), near).toVar() as unknown as F;
  const r1 = rnd(1), r2 = rnd(2), r3 = rnd(3), r4 = rnd(4);
  const flags = m.z.mul(255).add(0.5).floor(), flag = (b: number): F => step(0.5, mod(floor(flags.div(b)), 2));
  const fac = win.w.mul(255).add(0.5).floor(), F_ = (...k: number[]): F => k.reduce<F>((a, v) => a.add(step(v - 0.5, fac).mul(step(fac, v + 0.5))), float(0) as F);
  const table = (list: readonly number[]): F => list.reduce<F>((a, v, i) => a.add(F_(i).mul(v)), float(0) as F);
  const floors = tint.w.mul(255).add(0.5).floor(), ground = step(id.y, 0.5).mul(step(-0.01, uv.y));
  const shop = flag(WALL.shop).mul(ground), homes = flag(WALL.homes);
  const door = flag(WALL.doors).mul(homes).mul(ground).mul(step(mod(id.x.sub(1).sub(mod(seed, 4)).add(DOOR_STEP * 40), DOOR_STEP), 0.5));

  // Окно, витрина или дверь: прямоугольник в метрах от центра ячейки.
  const has = step(0.02, win.x).mul(step(id.y.add(0.5), floors)).mul(step(-0.01, uv.y)).mul(wall);
  const half = vec2(mix(mix(win.x, 0.9, shop).mul(cellW).mul(0.5), 0.62, door), mix(mix(win.y, 0.7, shop).mul(floorH).mul(0.5), 1.06, door));
  const sill = mix(mix(win.z, 0.05, shop).mul(floorH), 0.02, door), mid = vec2(cellW.mul(0.5), sill.add(half.y));
  const inside = (d: V2): F => clamp(float(0.5).sub(d.x.div(px.x)), 0, 1).mul(clamp(float(0.5).sub(d.y.div(px.y)), 0, 1));
  const hole0 = abs(q.sub(mid)).sub(half), hole = mix(half.x.mul(half.y).mul(4).div(cellW.mul(floorH)), inside(hole0), near).mul(has).toVar();

  // Взгляд уходит в глубину проёма: видны откосы, рама и комната.
  const V = normalize(positionWorld.sub(cameraPosition)), ray = vec3(dot(V, tan), V.y, max(dot(V, n0).negate(), 0.06));
  const deep = mix(table(DEEP), 0.22, shop), o = q.add(ray.xy.div(ray.z).mul(deep)), rel = o.sub(mid), g0 = abs(rel).sub(half);
  const plane = mix(float(1), inside(g0), near).toVar(), jamb = hole.mul(plane.oneMinus());
  const sideways = step(g0.y, g0.x), jambN = mix(UP.mul(step(rel.y, 0).mul(2).sub(1)), tan.mul(step(rel.x, 0).mul(2).sub(1)), sideways);

  // Рама: белый пластик, старое дерево или тёмный профиль. Створки по ширине окна.
  const e = max(g0.x, g0.y).negate(), wide = half.x.mul(2), parts = mix(mix(step(1.75, wide).add(2), floor(wide.div(1.7)).add(1), shop), 1, F_(FACADE.glass)).mul(door.oneMinus()).add(door);
  const line = (d: F, w: number, a: F): F => clamp(float(w).sub(abs(d)).div(a).add(0.5), 0, 1);
  const sash = fract(rel.x.add(half.x).div(wide).mul(parts).add(0.5)).sub(0.5).mul(wide).div(parts), inner = step(abs(rel.x), half.x.sub(0.1));
  const transom = line(rel.y.sub(half.y.mul(0.42)), 0.028, px.y).mul(step(0.45, s2)).mul(shop.max(F_(FACADE.glass)).oneMinus());
  const frame = max(max(clamp(float(0.06).sub(e).div(max(px.x, px.y)).add(0.5), 0, 1), line(sash, 0.045, px.x).mul(inner)), transom).mul(near).mul(plane).mul(hole).toVar();
  const plastic = step(r4, 0.62), frameC = mix(mix(vec3(0.17, 0.1, 0.055), vec3(0.09, 0.085, 0.08), step(0.86, r4)), vec3(0.62, 0.62, 0.6), plastic.mul(F_(FACADE.glass, FACADE.modern).mul(step(s1, 0.6)).oneMinus()).mul(shop.oneMinus()));
  const steel = door.mul(plane).mul(hole), leaf = mix(vec3(0.075, 0.055, 0.045), vec3(0.11, 0.12, 0.125), step(0.5, s2)).mul(line(abs(rel.x).sub(0.31), 0.012, px.x).mul(0.5).oneMinus());
  const glass = plane.mul(hole).mul(frame.oneMinus()).mul(door.oneMinus()).toVar();

  // Тень откоса: луч к солнцу от рамы упирается в край проёма.
  const sunN = dot(U.keyDir as unknown as V3, n0), slant = vec2(dot(U.keyDir as unknown as V3, tan), U.keyDir.y).div(sunN.max(0.12)), cut = abs(rel.add(slant.mul(deep))).sub(half);
  const recess = smoothstep(-0.02, 0.03, max(cut.x, cut.y)).mul(step(0.02, sunN)).mul(near).mul(plane).mul(hole).mul(0.62);

  const office = F_(FACADE.glass, FACADE.public), dim = F_(FACADE.public, FACADE.glass, FACADE.modern).mul(homes.oneMinus());
  // Шторы: тюль, портьеры по бокам или задёрнутые.
  const bare = shop.max(office).oneMinus(), fold = sin(o.x.mul(41).add(r1.mul(40))).mul(0.5).add(0.5), folds = mix(float(0.86), fold.mul(0.34).add(0.66), smoothstep(0.06, 0.015, px.x));
  const drapes = step(half.x.mul(r1.mul(0.35).add(0.42)), abs(rel.x)), cloth = clamp(step(r3, 0.36).mul(0.62).add(step(0.36, r3).mul(step(r3, 0.66)).mul(drapes)).add(step(0.88, r3)), 0, 1).mul(bare).mul(glass);
  const clothC = mix(mix(vec3(0.6, 0.58, 0.53), vec3(0.42, 0.33, 0.22), step(0.5, r3)), vec3(0.3, 0.11, 0.09), step(0.94, r3)).mul(folds);

  // Отражение: небо, а ниже крыш соседей их стены. Полным зеркалом стекло не бывает даже под острым углом: пыль, покрытие, кривизна.
  const pane = normalize(n0.add(tan.mul(r1.sub(0.5).mul(0.035))).add(UP.mul(r2.sub(0.5).mul(0.03)))), R = reflect(V, pane);
  const Fr = fresnel(pane, V.negate(), 0.15).sub(0.15).mul(0.68).add(0.15).add(F_(FACADE.glass).mul(0.17)).clamp(0, 1), tone = mix(vec3(1), vec3(0.62, 0.78, 0.84), F_(FACADE.glass));

  // Стена: отделка, цоколь, швы, наличники, грязь.
  const layer = COATS.reduce<F>((a, [x, y, k], i) => a.add(F_(i).mul(mix(float(y), float(x), step(s1, k)))), float(0) as F);
  const coat = layer.mul(wall).add(deck.mul(L.bitumen)).add(slope.mul(L.metal)).add(is(3).mul(L.plaster)), metres = mix(mix(float(3), float(2), step(abs(coat.sub(L.brick)), 0.5).add(step(abs(coat.sub(L.stone)), 0.5))), float(4), deck);
  const at = mix(positionWorld.xz, p, wall.max(slope)), tex = S.tone(coat, at, metres), k = S.bump(coat, at, metres);
  const n1 = texture(noise, vec2(at.x, at.y).div(19).add(s1)).r, n2 = texture(noise, vec2(p.x.div(2.3), p.y.div(17)).add(s2)).r, n3 = texture(noise, at.div(4.3)).r;
  let paint: V3 = pow(tint.xyz, vec3(2.2)).mul(0.92);
  const old = F_(FACADE.stalinka, FACADE.public), panel = F_(FACADE.panel, FACADE.khrushchevka).mul(step(abs(layer.sub(L.brick)), 0.5).oneMinus());
  // Новые дома облицованы двумя цветами, полосами по этажам или столбцам.
  const second = F_(FACADE.modern).mul(step(0.5, hash(mix(id.x, id.y, step(0.55, s2)).add(seed.mul(5)))));
  paint = mix(paint, mix(vec3(0.16, 0.115, 0.085), vec3(0.42, 0.42, 0.41), step(0.5, s3)), second.mul(0.75));
  paint = paint.mul(mix(float(1), hash(id.x.add(id.y.mul(57)).add(seed)).mul(0.13).add(0.93), panel.mul(near)));
  // Ограждающие панели между стёклами небоскрёба темнее стекла.
  paint = mix(paint, paint.mul(0.45), F_(FACADE.glass));
  const front = mix(mix(vec3(0.1, 0.095, 0.09), vec3(0.36, 0.33, 0.29), step(0.4, s3)), vec3(0.2, 0.12, 0.085), step(0.8, s3));
  paint = mix(paint, front, flag(WALL.shop).mul(ground).mul(0.85));
  let c: V3 = paint.mul(tex).div(0.42);
  const plinth = wall.mul(step(up, 0.62)).mul(F_(FACADE.shed, FACADE.canopy, FACADE.glass).oneMinus()).mul(shop.oneMinus());
  c = mix(c, vec3(0.19, 0.18, 0.165).mul(tex).div(0.42), plinth.mul(0.8));
  const edge = min(q, cell.sub(q)), seamA = max(line(edge.x, 0.016, px.x), line(edge.y, 0.018, px.y)), seams = seamA.mul(panel).mul(near).mul(0.55);
  // Руст первого этажа и межэтажная тяга у старых домов.
  const rust = old.mul(ground).mul(step(0.62, up)).mul(near), course = floor(up.div(0.42)), grooves = max(line(fract(up.div(0.42)).sub(0.5).abs().sub(0.5).mul(0.42), 0.016, px.y), line(fract(p.x.div(0.9).add(course.mul(0.5))).sub(0.5).abs().sub(0.5).mul(0.9), 0.014, px.x)).mul(rust);
  const belt = old.mul(clamp(float(0.13).sub(abs(up.sub(floorH))).div(px.y).add(0.5), 0, 1)).mul(step(1.5, floors)), beltShade = old.mul(smoothstep(0.24, 0, floorH.sub(0.13).sub(up))).mul(step(up, floorH.sub(0.13)));
  const ring = max(hole0.x, hole0.y), casing = old.mul(clamp(float(0.15).sub(ring).div(max(px.x, px.y)).add(0.5), 0, 1)).mul(hole.oneMinus()).mul(has).mul(near), casingEdge = old.mul(line(ring.sub(0.165), 0.018, max(px.x, px.y))).mul(has).mul(near);
  c = mix(c, vec3(dot(c, vec3(0.3, 0.6, 0.1))).mul(1.1).add(0.1), belt.max(casing).mul(0.45));
  // Отлив под окном и тень от него: длиннее, когда солнце высоко.
  const lip = has.mul(near).mul(shop.max(door).max(F_(FACADE.glass)).oneMinus()).mul(step(abs(q.x.sub(mid.x)), half.x.add(0.07))), below2 = sill.sub(q.y);
  const ledge = lip.mul(clamp(float(0.045).sub(below2).div(px.y).add(0.5), 0, 1)).mul(step(0, below2)), cast = clamp(U.keyDir.y.div(sunN.max(0.2)).mul(0.09), 0.05, 0.34);
  const ledgeShade = lip.mul(step(0.045, below2)).mul(smoothstep(cast.add(0.09), cast.mul(0.6).add(0.03), below2)).mul(0.42);
  // Цоколь из плит: на склоне он высокий и без швов выглядел голым.
  const slab = plinth.mul(near), slabY = up.sub(0.62).div(0.52), slabX = p.x.div(1.15).add(floor(slabY).mul(0.5)), slabs = max(line(fract(slabY).sub(0.5).abs().sub(0.5).mul(0.52), 0.012, px.y), line(fract(slabX).sub(0.5).abs().sub(0.5).mul(1.15), 0.012, px.x)).mul(slab);
  c = c.mul(mix(float(1), hash(floor(slabX).add(floor(slabY).mul(131)).add(seed)).mul(0.26).add(0.87), slab)).mul(slabs.mul(0.5).oneMinus());
  c = mix(c, vec3(0.5, 0.5, 0.49), ledge.mul(0.8)).mul(ledgeShade.oneMinus());
  // Потёки: под окнами, от парапета, брызги от земли.
  const drip = smoothstep(0.38, 0.72, n2), underSill = has.mul(near).mul(smoothstep(half.x.add(0.16), half.x.sub(0.05), abs(q.x.sub(mid.x)))).mul(step(q.y, sill)).mul(smoothstep(-0.2, 1, q.y.div(sill.max(0.2))));
  const topD = floors.mul(floorH).add(0.5).sub(up), fromTop = smoothstep(2.8, 0, topD).mul(wall), splash = smoothstep(1.1, 0, up).mul(wall).mul(n3.mul(0.7).add(0.25));
  const care = hash(seed.add(30011)).mul(0.75).add(0.25), grime = clamp(drip.mul(underSill.mul(0.42).add(fromTop.mul(0.36)).add(0.06)).add(splash.mul(0.5)).add(smoothstep(0.35, 0.75, n1).mul(0.16)).mul(care), 0, 0.6);
  c = c.mul(mix(vec3(1), vec3(0.4, 0.36, 0.31), grime)).mul(seams.max(grooves.mul(0.6)).max(beltShade.mul(0.45)).max(casingEdge.mul(0.4)).oneMinus()).mul(k.w.mul(0.35).add(0.68));
  // У каждой крыши свой возраст: новая светлее, старая темнее и серее. Одним тоном город сверху выглядел ковром.
  const age = hash(seed.add(41017)), roofs2 = deck.add(slope).clamp(0, 1), sheets = hash(floor(at.x.div(7)).add(floor(at.y.div(11)).mul(61)).add(seed).add(900)).sub(0.5).mul(0.16);
  c = mix(c, mix(c, vec3(dot(c, vec3(0.3, 0.6, 0.1))).mul(vec3(1.02, 1, 0.97)), age.sub(0.35).max(0).mul(0.85)).mul(age.oneMinus().mul(0.72).add(0.66).add(sheets.mul(smoothstep(1.2, 0.3, px.x)))), roofs2);
  // Крыши: рулонные заплатки, металл со швами, шифер волнами.
  const puddle = deck.mul(smoothstep(0.62, 0.7, n1)).mul(0.35), sheet = step(0.42, s1), run = p.x, seamR = line(fract(run.div(0.54)).sub(0.5).mul(0.54), 0.02, px.x.div(cellW)).mul(slope).mul(sheet), wave = sin(run.mul(41)).mul(slope).mul(sheet.oneMinus()).mul(smoothstep(0.09, 0.03, fwidth(run)));
  c = c.mul(mix(vec3(1), vec3(0.55), puddle)).mul(seamR.mul(0.35).oneMinus()).mul(wave.mul(0.16).add(1));
  c = mix(c, c.mul(vec3(0.95, 0.62, 0.42)), slope.mul(sheet).mul(smoothstep(0.55, 0.78, n3.mul(0.6).add(n1.mul(0.5)))).mul(0.75));

  // Дождь: мокнут стены со стороны ветра. Край сырого пятна резкий: от парапета тянутся подтёки, внизу брызги, под подоконниками и плитами сухо.
  const lash = smoothstep(-0.35, 0.6, dot(n0, vec3(-0.8, 0, -0.6))), trail = texture(noise, vec2(p.x.mul(0.21), up.mul(0.013)).add(s2)).r.mul(0.6).add(texture(noise, vec2(p.x.mul(0.83), up.mul(0.035)).add(s1)).r.mul(0.4)) as F;
  const reach = lash.mul(0.2).add(0.1).add(smoothstep(9, 0, topD).mul(0.34)).add(smoothstep(2.6, 0.1, up).mul(0.42)).sub(underSill.mul(0.12));
  const damp = U.wet.mul(smoothstep(0.73, 0.81, trail.add(reach)).mul(0.8).add(reach.clamp(0, 1).mul(0.2))).mul(wall);
  const pool = puddles(noise, positionWorld.xz as unknown as V2).mul(deck), soak = damp.max(U.wet.mul(deck.max(slope)));
  c = soaked(c, soak.mul(0.85), pool.mul(0.7));

  // Балконы издалека: плита, ограждение или остекление и тень под ними.
  const mask = m.w.mul(255).add(0.5).floor(), column = mod(id.x, 8), balcony = step(0.5, mod(floor(mask.div(pow(float(2), column).add(0.01).floor())), 2)).mul(step(0.5, id.y)).mul(has);
  const far = smoothstep(BALCONY_NEAR - 6, BALCONY_NEAR + 2, positionWorld.sub(cameraPosition).length()), body = balcony.mul(far).mul(step(abs(q.x.sub(mid.x)), cellW.mul(0.46))), rail = body.mul(step(q.y, 1.08)), glazed = body.mul(step(r2, 0.6)).mul(step(1.08, q.y)).mul(step(q.y, floorH.sub(0.35)));
  const railC = mix(mix(vec3(0.42, 0.42, 0.41), vec3(0.34, 0.24, 0.16), step(0.55, r3)), vec3(0.2, 0.27, 0.32), step(0.82, r3)).mul(tex).div(0.42);
  const shadeB = balcony.mul(far).mul(smoothstep(floorH.sub(0.9), floorH, q.y)).mul(0.45);

  // Дорогое считается только там, где его видно: отражение — в стекле и на мокрой стене, комната — за окном.
  // Всё, что нужно ветке, берётся копией до неё: узел, впервые собранный внутри ветки, снаружи пуст.
  const copy = <T extends F | V2 | V3>(x: T): T => (x as F).toVar() as unknown as T;
  const all = { R, p, up, tan, n0, s1, s3, seed, cellW, floorH, shop, ray, o, r1, r2, r3, id, w0, px, near, office, dim, cloth, clothC, glass, spread };
  const mirror = (Fn(() => {
    const out = vec3(0).toVar(), R = copy(all.R), p = copy(all.p), up = copy(all.up), tan = copy(all.tan), n0 = copy(all.n0), s1 = copy(all.s1), s3 = copy(all.s3), seed = copy(all.seed), roofs = copy(neighbours(n0)), shown = copy(glass.max(glazed).max(damp));
    const Rn = dot(R, n0).max(0.07), across = s3.mul(9).add(17).div(Rn), hx = p.x.add(dot(R, tan).mul(across)), hy = up.add(R.y.mul(across)), hw = fwidth(hx).add(fwidth(hy)).toVar();
    If(shown.greaterThan(0.003), () => {
      const lot = hx.div(34).add(s1.mul(50)), who = hash(floor(lot).add(seed).add(300)), sharp = smoothstep(1.5, 0.35, hw), hc = vec2(hx.div(3.2), hy.div(3.05)), hf = abs(fract(hc).sub(0.5));
      const pane2 = step(hf.x, 0.24).mul(step(hf.y, 0.27)).mul(sharp).add(sharp.oneMinus().mul(0.26)), lit2 = step(hash(floor(hc.x).add(floor(hc.y).mul(61)).add(400)), litShare).mul(pane2).mul(U.night);
      const wob = texture(noise, vec2(hx.div(19), hy.div(17))).level(float(1)).r as unknown as F, tall2 = roofs.mul(who.mul(0.35).add(0.75));
      const soft2 = hw.max(0.12), crown = smoothstep(0.45, -0.45, hy.sub(wob.mul(13).sub(1.2)).div(soft2.add(0.5))).mul(0.85), hid = max(smoothstep(soft2.negate(), soft2, tall2.sub(hy)), crown);
      const far2 = mix(mix(vec3(0.4, 0.35, 0.27), vec3(0.34, 0.33, 0.32), step(0.45, who)), vec3(0.33, 0.21, 0.15), step(0.8, who)).mul(mix(float(1), float(0.34), pane2));
      const street = U.key.mul(0.2).add(U.sky.mul(0.5)).mul(mix(far2, vec3(0.15, 0.19, 0.09).mul(wob.mul(1.2).add(0.4)), crown)).add(vec3(1, 0.7, 0.4).mul(lit2.mul(crown.oneMinus()).mul(0.35)));
      out.assign(mix(horizon(R, max(R.y, 0.0005).asin()), street, max(hid, smoothstep(0.02, -0.06, R.y))));
    });
    return out;
  })() as unknown as V3).toVar() as unknown as V3;
  const seen = (Fn(() => {
    const out = vec3(0).toVar(), cellW = copy(all.cellW), floorH = copy(all.floorH), shop = copy(all.shop), ray = copy(all.ray), o = copy(all.o), r1 = copy(all.r1), r2 = copy(all.r2), r3 = copy(all.r3), seed = copy(all.seed), id = copy(all.id), w0 = copy(all.w0), px = copy(all.px), near = copy(all.near), office = copy(all.office), dim = copy(all.dim), cloth = copy(all.cloth), clothC = copy(all.clothC), spread = copy(all.spread), shown = copy(all.glass);
    If(shown.greaterThan(0.003), () => {
      // Комната за стеклом: луч доходит до стены, пола или потолка.
      const room = vec3(cellW, floorH.sub(0.2), mix(float(4.2), float(7), shop)), dir = ray.add(vec3(1e-4, 1e-4, 0));
      const tx = step(0, dir.x).mul(room.x).sub(o.x.clamp(0.02, cellW.sub(0.02))).div(dir.x), ty = step(0, dir.y).mul(room.y).sub(o.y.clamp(0.02, room.y.sub(0.02))).div(dir.y), tz = room.z.div(dir.z), t = min(min(tx, ty), tz);
      const hit = vec3(o, 0).add(dir.mul(t)), flat = step(ty, t.add(1e-3)), back = step(tz, t.add(1e-3)), ceiling = flat.mul(step(0, dir.y)), below = flat.mul(ceiling.oneMinus());
      const paper = mix(mix(vec3(0.62, 0.52, 0.38), vec3(0.45, 0.5, 0.42), step(0.5, r1)), vec3(0.66, 0.62, 0.56), step(0.75, r1));
      let inC: V3 = mix(mix(paper, vec3(0.75), ceiling), vec3(0.2, 0.125, 0.07), below);
      inC = inC.mul(step(hit.y, r2.mul(1.4).add(0.5)).mul(back).mul(0.65).mul(shop.oneMinus()).oneMinus());
      // Магазин: стеллажи с товаром, кафе или пустой зал; вид решается на три окна подряд.
      const trade = hash(seed.add(floor(id.x.div(3)).mul(53)).add(4021)), along = mix(hit.z, hit.x, back), shelfY = hit.y.div(0.41), itemX = along.mul(mix(float(4.6), float(8), r1)), fineShop = smoothstep(0.11, 0.035, px.x.mul(t.div(6).add(0.6)));
      const goods = floor(itemX).add(floor(shelfY).mul(37)).add(floor(hit.z.mul(back.oneMinus()).mul(3)).mul(0)).add(w0), g1 = hash(goods), g2 = hash(goods.add(911)), g3 = hash(goods.add(5023)), stock = step(fract(shelfY), g1.mul(0.42).add(0.46)).mul(step(0.07, fract(itemX))).mul(step(0.05, fract(shelfY)));
      const label = mix(vec3(0.52, 0.47, 0.4), vec3(g2, g3, hash(goods.add(77))).mul(0.9).add(0.05), 0.5).mul(g3.mul(0.5).add(0.5)), rack = mix(vec3(0.3, 0.27, 0.23), mix(vec3(0.055, 0.05, 0.045), label, stock), fineShop);
      const racks = shop.mul(flat.oneMinus()).mul(step(hit.y, 2.05)).mul(step(trade, 0.55)), tables = shop.mul(step(0.55, trade)).mul(flat.oneMinus()).mul(step(hit.y, 0.95)).mul(0.7);
      inC = mix(inC, mix(vec3(0.5, 0.49, 0.46), vec3(0.33, 0.3, 0.26), step(0.5, fract(hit.x.mul(0.8)).sub(0.5).mul(fract(hit.z.mul(0.8)).sub(0.5)).sign())), shop.mul(below).mul(0.8));
      inC = mix(inC, rack, racks).mul(tables.oneMinus());
      const lampD = hit.sub(vec3(cellW.mul(0.5), room.y, room.z.mul(0.45))), fall = float(1.7).div(dot(lampD, lampD).add(1.3));
      const share = mix(litShare, litShare.mul(0.55), dim);
      const lit = max(step(mix(r2, hash(id.y.add(seed).add(floor(id.x.div(5)).mul(77))), office.mul(near)), share).mul(near).add(share.mul(near.oneMinus()).mul(spread.mul(spread).mul(3))), shop.mul(step(0.12, hash(seed.add(floor(id.x.div(3)))))).mul(smoothstep(0.02, 0.2, litShare))).mul(smoothstep(0.02, 0.3, U.night.max(litShare.mul(0.4))));
      const lampC = mix(mix(vec3(1, 0.62, 0.3), vec3(1, 0.8, 0.55), step(0.4, r3)), vec3(0.86, 0.95, 1), max(step(0.8, r3), office.max(shop).mul(step(0.35, r3)))).mul(mix(r1.mul(0.55).add(0.4), 1.5, shop));
      const inLight = U.sky.mul(exp(hit.z.mul(mix(float(-0.5), float(-0.22), shop))).mul(mix(float(0.16), float(0.34), shop))).add(lampC.mul(lit).mul(fall).mul(1.35));
      out.assign(mix(inC.mul(inLight), clothC.mul(lampC).mul(lit).mul(0.42), cloth));
    });
    return out;
  })() as unknown as V3).toVar() as unknown as V3;
  const glassGlow = mix(seen.mul(0.82), mirror.mul(tone), Fr).mul(spread.sub(0.5).mul(1.1).add(1)).mul(glass);

  const reveal = vec3(0.5, 0.49, 0.46).mul(tex).div(0.42).mul(mix(mix(float(0.42), float(1), step(rel.y, 0)), float(0.72), sideways));
  let col: V3 = mix(c, mix(paint.mul(0.9), reveal, 0.6), jamb);
  col = mix(col, frameC.mul(0.95), frame); col = mix(col, leaf, steel); col = mix(col, clothC.mul(cloth).mul(0.5).add(0.006), glass); col = col.mul(recess.oneMinus());
  col = mix(col, railC, rail).mul(shadeB.oneMinus());
  col = snowed(col, snowOn(noise, n0.y, deck.add(slope).mul(0.94)));
  mat.colorNode = col;
  const clear = glass.mul(rail.oneMinus());
  const relief = bend(n0, tan, up3, k, wall.mul(0.9).add(0.35)), ribs = normalize(relief.add(tan.mul(wave.mul(0).add(slope.mul(sheet.oneMinus()).mul(sin(run.mul(41).add(1.57))).mul(0.55).mul(smoothstep(0.09, 0.03, fwidth(run)))))));
  mat.normalNode = transformNormalToView(normalize(mix(mix(ribs, jambN, jamb.mul(near)), pane, clear.max(frame))));
  mat.roughnessNode = mix(mix(mix(float(0.92), float(0.62), slope.mul(sheet).max(step(abs(coat.sub(L.stone)), 0.5))), float(0.4), frame.max(steel)), float(0.06), clear).sub(puddle.mul(1.4));
  const open = openSky(mix(size.z, up, wall), n0.mul(wall)), hidden = clear.mul(cloth.mul(0.55).oneMinus());
  // У земли и под карнизом неба видно меньше.
  const nook = smoothstep(1.6, 0, up).mul(0.3).max(smoothstep(1.1, 0.1, topD).mul(0.3)).mul(wall);
  mat.aoNode = open.mul(nook.oneMinus()).mul(mix(k.w, 1, 0.5)).mul(hidden.oneMinus()).mul(jamb.mul(0.45).oneMinus()).mul(balcony.mul(near).mul(smoothstep(floorH.sub(1.2), floorH, q.y)).mul(0.4).oneMinus());
  const low = smoothstep(13, 2.5, up).mul(wall).mul(0.46).add(0.04);
  mat.emissiveNode = glassGlow.mul(rail.oneMinus()).add(mirror.mul(0.32).mul(glazed).mul(glass.oneMinus())).add(bounce(col, open).mul(clear.mul(0.6).oneMinus())).add(lampLight(col, low)).add(cityGlow(col, clear.oneMinus().mul(open)))
    .add(mirror.mul(damp).mul(Fr.mul(0.3)).mul(max(glass, frame).oneMinus())).add(wetShine(noise, vec3(0, 1, 0) as unknown as V3, U.wet, pool).mul(deck));
  mat.farSunNode = farSun(mix(size.z, up, wall), n0.mul(wall));
  return mat;
}

export function blockGeometry(b: BlockMesh): THREE.BufferGeometry {
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(b.position, 3));
  g.setAttribute('nk', new THREE.BufferAttribute(b.normal, 4, true));
  g.setAttribute('uv', new THREE.BufferAttribute(b.uv, 2, true));
  g.setAttribute('win', new THREE.BufferAttribute(b.win, 4, true));
  g.setAttribute('mat', new THREE.BufferAttribute(b.mat, 4, true));
  g.setAttribute('tint', new THREE.BufferAttribute(b.tint, 4, true));
  g.setAttribute('size', new THREE.BufferAttribute(b.size, 4, true));
  g.setIndex(new THREE.BufferAttribute(b.index, 1));
  g.computeBoundingSphere();
  return g;
}
