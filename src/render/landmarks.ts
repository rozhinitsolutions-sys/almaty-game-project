import * as THREE from 'three/webgpu';
import { snowed, snowOn } from './seasons';
import { dot, vec4, abs, attribute, float, floor, modelWorldMatrix, fract, frontFacing, fwidth, hash, length, max, mix, normalize, positionLocal, positionWorld, smoothstep, step, texture, transformNormalToView, uniform, varying, vec2, vec3, min, sin } from 'three/tsl';
import type { City } from '../world/city';
import type { CabinPose, Cableway } from '../world/cableway';
import type { CableRide } from '../sim/cable';
import type { Fairground } from '../sim/fairground';
import { litShare } from './facade';
import { ParkView } from './parkView';
import { FINISH, Modeller, type Sign } from '../world/modeller';
import { around, bounce, fresnel, lampLight, openSky, U, type F, type V3 } from './light';
import { STATIC_LAYER } from './sun';

interface Shown { x: number; z: number; far: number; mesh: THREE.Object3D }
const geometry = (m: Modeller): THREE.BufferGeometry => {
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(m.pos, 3)); g.setAttribute('nk', new THREE.BufferAttribute(Int8Array.from(m.nor), 4, true));
  g.setAttribute('paint', new THREE.BufferAttribute(Uint8Array.from(m.paint), 4, true)); g.setAttribute('tile', new THREE.Float32BufferAttribute(m.uv, 2)); g.setIndex(m.idx);
  return g;
};

/** Узнаваемые здания, канат и кабинки. */
export class LandmarksView {
  readonly group = new THREE.Group();
  /** Место кабинок на круге, м. Ставит игра. */
  readonly move = uniform(0);
  private readonly shown: Shown[] = [];
  private readonly cabins: THREE.InstancedMesh[];
  private readonly city: City;
  private readonly pose: CabinPose = { x: 0, y: 0, z: 0, yaw: 0, tilt: 0, up: true };
  private readonly m = new THREE.Matrix4();

  /** Парк на Кок-Тобе: то, что движется. */
  readonly park: ParkView | null = null;

  constructor(city: City, noise: THREE.Texture, fair: Fairground | null = null) {
    this.city = city;
    const { list, ways } = city.landmarks!, mat = material(noise);
    const made = new Map<string, THREE.Material>();
    for (const l of list) {
      const mesh = new THREE.Mesh(geometry(l.model), mat);
      mesh.position.set(l.model.x, l.base, l.model.z); mesh.castShadow = mesh.receiveShadow = true; mesh.layers.enable(STATIC_LAYER);
      this.add(mesh, l.far);
      for (const s of l.model.signs) this.add(board(s, l.base, made), 600);
    }
    if (fair) { this.park = new ParkView(fair, geometry, mat); this.group.add(this.park.group); }
    const box = geometry(cabin());
    this.cabins = ways.map((w) => { const m = new THREE.InstancedMesh(box, mat, Math.floor(w.loop / 74)); Object.assign(m, { castShadow: true, receiveShadow: true, frustumCulled: false }); this.group.add(m); return m; });
  }
  get count(): number { return this.cabins.reduce((s, c) => s + c.count, 0); }
  private add(mesh: THREE.Mesh, far: number): void { mesh.updateMatrixWorld(); mesh.matrixAutoUpdate = false; this.group.add(mesh); this.shown.push({ x: mesh.position.x, z: mesh.position.z, far, mesh }); }

  update(c: THREE.Vector3, rides: readonly CableRide[]): void {
    for (const s of this.shown) s.mesh.visible = Math.hypot(s.x - c.x, s.z - c.z) < s.far;
    const { ways } = this.city.landmarks!, { pose: p, m } = this;
    for (let w = 0; w < ways.length; w++) this.ride(ways[w]!, this.cabins[w]!, rides[w]!.at, c, p, m);
  }
  private ride(way: Cableway, cabins: THREE.InstancedMesh, at: number, c: THREE.Vector3, p: CabinPose, m: THREE.Matrix4): void {
    // Ближайшая точка линии: за два километра кабинки уже не разглядеть.
    const { low } = way.spec, s = Math.min(way.length, Math.max(0, (c.x - low.x) * way.dx + (c.z - low.z) * way.dz));
    cabins.visible = Math.hypot(low.x + way.dx * s - c.x, low.z + way.dz * s - c.z) < 2200;
    if (!cabins.visible) return;
    for (let i = 0; i < cabins.count; i++) { way.cabin(at + (i * way.loop) / cabins.count, p); m.makeRotationY(p.yaw).setPosition(p.x, p.y, p.z); cabins.setMatrixAt(i, m); }
    cabins.instanceMatrix.needsUpdate = true;
  }
  dispose(): void { this.group.traverse((o) => { if (o instanceof THREE.Mesh) { o.geometry.dispose(); const t = (o.material as THREE.MeshBasicMaterial).map; t?.dispose(); (o.material as THREE.Material).dispose(); } }); }
}

/** Кабинка на восемь человек: пол, окна кругом, крыша, подвес. */
function cabin(): Modeller {
  const m = new Modeller(0, 0), red = [0.68, 0.14, 0.1] as const, dark = [0.14, 0.15, 0.17] as const;
  m.box(0, 0, 1.72, 2.1, 0, 0.12, dark, FINISH.plain, 1, 1, dark, false); m.box(0, 0, 1.8, 2.2, 0.1, 0.85, red, FINISH.steel, 1, 1, null, false);
  for (const u of [-0.86, 0.86]) for (const v of [-1.06, 1.06]) m.box(u, v, 0.09, 0.09, 0.85, 2.05, dark, FINISH.steel, 1, 1, null, false);
  for (const s of [-1, 1]) m.box(s * 0.62, 0, 0.44, 1.8, 0.12, 0.5, dark, FINISH.plain, 1, 1, dark, false);
  m.box(0, 0, 1.86, 2.26, 2.05, 2.2, red, FINISH.steel, 1, 1, red, false);
  m.beam([0, 2.2, 0], [0, 3.45, 0], 0.1, [0.6, 0.62, 0.64]); m.beam([0, 3.45, -0.45], [0, 3.45, 0.45], 0.16, dark);
  return m;
}

/** Надпись на доме или над входом: рисуется на холсте один раз. */
function board(s: Sign, base: number, made: Map<string, THREE.Material>): THREE.Mesh {
  // Одинаковые вывески рисуются один раз.
  const key = `${s.text}|${s.w}|${s.h}|${s.ink}|${s.back}`, mat = made.get(key) ?? paper(s);
  made.set(key, mat);
  const mesh = new THREE.Mesh(new THREE.PlaneGeometry(s.w, s.h), mat);
  mesh.position.set(s.x, base + s.y, s.z); mesh.rotation.y = s.yaw; mesh.castShadow = true;
  return mesh;
}
function paper(s: Sign): THREE.Material {
  const k = Math.min(64, 1024 / s.w), canvas = document.createElement('canvas');
  canvas.width = Math.round(s.w * k); canvas.height = Math.round(s.h * k);
  const g = canvas.getContext('2d')!;
  if (s.back) { g.fillStyle = s.back; g.fillRect(0, 0, canvas.width, canvas.height); }
  g.fillStyle = s.ink; g.textAlign = 'center'; g.textBaseline = 'middle';
  let size = canvas.height * (s.back ? 0.72 : 1);
  g.font = `800 ${size}px "Avenir Next", "Segoe UI", Arial, sans-serif`;
  size *= Math.min(1, (canvas.width * 0.94) / g.measureText(s.text).width);
  g.font = `800 ${size}px "Avenir Next", "Segoe UI", Arial, sans-serif`; g.fillText(s.text, canvas.width / 2, canvas.height * 0.54);
  const map = new THREE.CanvasTexture(canvas);
  map.colorSpace = THREE.SRGBColorSpace; map.anisotropy = 4;
  const mat = new THREE.MeshStandardNodeMaterial({ map, roughness: 0.6, metalness: 0, alphaTest: 0.4, side: s.back ? THREE.DoubleSide : THREE.FrontSide }), t = texture(map);
  // Сзади у щита просто крашеный лист, а не буквы наизнанку.
  if (s.back) { const plain = new THREE.Color(s.back), face = frontFacing.select(t.rgb, vec3(plain.r, plain.g, plain.b)); mat.colorNode = face; }
  mat.emissiveNode = (s.back ? mat.colorNode as typeof t.rgb : t.rgb).mul(U.night.mul(0.55).add(0.02));
  return mat;
}

function material(noise: THREE.Texture): THREE.MeshStandardNodeMaterial {
  const mat = new THREE.MeshStandardNodeMaterial({ metalness: 0, side: THREE.DoubleSide });
  const nk4 = attribute<'vec4'>('nk', 'vec4'), flood = varying(nk4.w) as unknown as F, nk = varying((modelWorldMatrix.mul(vec4(nk4.xyz, 0)) as unknown as ReturnType<typeof vec4>).xyz) as unknown as V3, paint = attribute<'vec4'>('paint', 'vec4'), base = varying(paint.rgb.mul(paint.rgb)) as unknown as V3, kind = varying(paint.w.mul(255)).add(0.5).floor(), t = varying(attribute<'vec2'>('tile', 'vec2'));
  const is = (...k: number[]): F => k.reduce<F>((a, q) => a.add(step(q - 0.5, kind).mul(step(kind, q + 0.5))), float(0) as F), n0 = normalize(nk) as unknown as V3, p = positionWorld, view = normalize(U.eye.sub(p)) as unknown as V3;
  const n = n0.mul(step(0, n0.dot(view)).mul(2).sub(1)) as unknown as V3;
  const cell = floor(t), q = fract(t), px = fwidth(t).max(1e-4), sharp = smoothstep(0.75, 0.3, max(px.x, px.y));
  const band = (x: F, a: number, b: number, e: F): F => smoothstep(float(a).sub(e), float(a).add(e), x).mul(smoothstep(float(b).add(e), float(b).sub(e), x));
  const seed = hash(cell.x.add(40).add(cell.y.mul(57)).add(floor(n0.x.mul(3).add(5)).mul(911)));
  // Потёки и пятна: ровных стен не бывает.
  const grime = texture(noise, vec2(p.x.add(p.z), p.y.mul(0.4)).div(13)).r.mul(0.24).add(0.88);
  // Окно с рамой: прямое, во всю клетку и арочное.
  const flat = band(q.x, 0.18, 0.82, px.x).mul(band(q.y, 0.24, 0.84, px.y)), sheet = band(q.x, 0.04, 0.96, px.x).mul(band(q.y, 0.06, 0.96, px.y));
  const ax = q.x.sub(0.5), ay = q.y, vault = (r: number): F => { const box = band(ax, -r, r, px.x).mul(band(ay, 0.2 - (r - 0.22) * 0.6, 0.6, px.y)), cap = smoothstep(px.x, px.x.negate(), length(vec2(ax, ay.sub(0.6).mul(0.62))).sub(r)).mul(step(0.6, ay)); return max(box, cap); };
  const pane = mix(mix(flat, sheet, is(FINISH.glass, FINISH.shop)), vault(0.2), is(FINISH.arches)), hasPane = is(FINISH.windows, FINISH.glass, FINISH.arches, FINISH.shop), shop = is(FINISH.shop);
  const share = mix(mix(float(0.41), float(0.84), is(FINISH.glass, FINISH.shop)), float(0.2), is(FINISH.arches)), glass = mix(share, pane, sharp).mul(hasPane);
  const trim = is(FINISH.arches).mul(vault(0.29)).mul(sharp), sill = is(FINISH.windows).mul(band(q.y, 0.02, 0.1, px.y)).mul(sharp);
  let c: V3 = base.mul(mix(grime, float(1), is(FINISH.gold, FINISH.ice)));
  c = mix(c, vec3(0.82, 0.81, 0.77), trim); c = c.mul(sill.mul(0.3).oneMinus());
  // Чешуя куполов: ромбы четырёх цветов.
  const s1 = floor(t.x.add(t.y.mul(1.35))), s2 = floor(t.x.sub(t.y.mul(1.35))), tone = s1.add(s2.mul(3)).add(400).mod(4), dome = mix(mix(vec3(0.02, 0.14, 0.24), vec3(0.6, 0.56, 0.42), step(0.5, tone)), mix(vec3(0.03, 0.22, 0.12), vec3(0.62, 0.36, 0.05), step(2.5, tone)), step(1.5, tone));
  c = mix(c, mix(vec3(0.2, 0.28, 0.2), dome, smoothstep(0.9, 0.3, px.x)), is(FINISH.scales));
  // Лёд: синеватый, исчерчен коньками, дорожки красным и синим.
  const run = length(vec2(t.x, max(abs(t.y).sub(55.5), 0))), mark = (r: number, w = 0.08): F => { const e = fwidth(run).max(0.01); return smoothstep(e, 0, abs(run.sub(r)).sub(w)); };
  const cuts = texture(noise, t.div(vec2(0.9, 7))).r.mul(0.5).add(texture(noise, vec2(t.y, t.x).div(vec2(1.3, 5))).g.mul(0.5)), ice = mix(vec3(0.6, 0.72, 0.78), vec3(0.82, 0.88, 0.9), cuts);
  c = mix(c, mix(mix(ice, vec3(0.6, 0.06, 0.05), mark(32.4).add(mark(24.6)).clamp(0, 1).mul(0.8)), vec3(0.05, 0.14, 0.5), mark(28.5).mul(0.8)), is(FINISH.ice));
  c = c.mul(is(FINISH.seats).mul(band(q.x, 0.08, 0.92, px.x).mul(0.62).add(0.38).sub(1)).mul(sharp).add(1));
  c = c.mul(is(FINISH.steps).mul(step(0.62, q.y).mul(-0.45)).mul(smoothstep(0.7, 0.3, px.y)).add(1));
  // Кассеты: швы между листами и чуть разный тон каждого.
  const panel = is(FINISH.panels), joint = max(smoothstep(float(0.02).add(px.x), 0.012, min(q.x, q.x.oneMinus())), smoothstep(float(0.03).add(px.y), 0.018, min(q.y, q.y.oneMinus()))).mul(sharp);
  c = c.mul(panel.mul(seed.mul(0.1).sub(0.05).sub(joint.mul(0.26))).add(1));
  // Газон стадиона: полосы от косилки. Экран: медленные цветные волны из светящихся точек.
  const lawn = is(FINISH.lawn), screen = is(FINISH.screen);
  c = c.mul(lawn.mul(step(0.5, fract(t.y.div(11))).mul(0.24).sub(0.12)).add(1));
  const wave = sin(t.x.mul(5).add(U.time.mul(0.5))).mul(sin(t.y.mul(4).sub(U.time.mul(0.33)))).mul(0.5).add(0.5), wash = sin(t.x.add(t.y).mul(7).sub(U.time.mul(0.8))).mul(0.5).add(0.5);
  const show = mix(mix(vec3(0.02, 0.1, 0.5), vec3(0.9, 0.16, 0.3), wave), vec3(1, 0.7, 0.12), wash.mul(wave)) as unknown as V3;
  c = mix(c, vec3(0.02, 0.02, 0.025), screen);
  const dark = mix(vec3(0.022, 0.028, 0.034), mix(vec3(0.2, 0.16, 0.12), vec3(0.09, 0.1, 0.12), fract(seed.mul(7))).mul(smoothstep(0.95, 0.15, q.y).mul(0.7).add(0.4)), shop) as unknown as V3;
  // Стекло башен: каждое полотно стоит чуть под своим углом и слегка выгнуто, поэтому отражение дробится. Издалека случайность переходит к группам стёкол.
  const tower = is(FINISH.glass), level = max(px.x, px.y).mul(5).max(1).log2(), l0 = floor(level), bunch = (l: F): F => { const k = l.exp2().add(0.01).floor(); return hash(floor(cell.x.div(k)).add(400).add(floor(cell.y.div(k)).mul(57)).add(floor(n0.x.mul(3).add(5)).mul(911)).add(l.mul(1777))); };
  const own = mix(mix(bunch(l0), bunch(l0.add(1)), fract(level)), seed, sharp).toVar() as unknown as F, along = normalize(vec3(n.z, 0, n.x.negate()).add(vec3(1e-4, 0, 0))) as unknown as V3;
  const bow = q.sub(0.5).mul(0.02).mul(sharp), np = normalize(n.add(along.mul(own.sub(0.5).mul(0.026).add(bow.x)).mul(tower)).add(vec3(0, 1, 0).mul(fract(own.mul(13)).sub(0.5).mul(0.02).add(bow.y)).mul(tower))) as unknown as V3;
  // За стеклом тёмный офис, на части окон опущены шторы, между этажами закрашенная полоса.
  const hue = base.div(dot(base, vec3(0.3, 0.6, 0.1)).max(0.05)) as unknown as V3, strip = tower.mul(mix(float(0.24), smoothstep(px.y.negate(), px.y, float(0.24).sub(q.y)), sharp)), drop = fract(own.mul(7.7)).mul(0.6).add(0.3);
  const blind = tower.mul(step(0.62, fract(own.mul(31)))).mul(mix(float(0.5), smoothstep(px.y.negate(), px.y, q.y.sub(drop)), sharp));
  const body = mix(mix(hue.mul(own.mul(0.03).add(0.022)), vec3(0.3, 0.29, 0.27), blind.mul(0.6)), hue.mul(0.075), strip) as unknown as V3;
  c = mix(c, mix(dark, body, tower), glass);
  c = snowed(c, snowOn(noise, n.y as unknown as F, is(FINISH.ice).add(is(FINISH.gold)).clamp(0, 1).oneMinus().mul(0.92)));
  mat.colorNode = c;
  const gold = is(FINISH.gold), steel = is(FINISH.steel, FINISH.scales), icy = is(FINISH.ice);
  mat.metalnessNode = gold.mul(0.9).add(steel.mul(0.15));
  mat.roughnessNode = mix(mix(mix(mix(float(0.88), float(0.24), gold), float(0.5), steel), float(0.12), icy), float(0.08), glass);
  mat.normalNode = transformNormalToView(n);
  const open = openSky(float(0), n), gaze = view.negate(), bent = gaze.sub(np.mul(np.dot(gaze).mul(2))) as unknown as V3;
  // Покрытие отражает заметно и подкрашивает отражение, но полным зеркалом стекло не становится даже под острым углом.
  const edge = fresnel(np, view, 0), coat = mix(mix(vec3(1), hue, 0.28).mul(own.mul(0.5).add(0.75)), vec3(1), tower.oneMinus()), mirror = around(noise, normalize(bent) as unknown as V3).mul(mix(edge.mul(0.95).add(0.05), edge.mul(0.36).add(0.22), tower)).mul(coat).mul(glass.mul(0.9));
  // Вечером горят окна: в башнях и гостинице — вразнобой.
  // За большими стёклами зал: наверху светильники, к полу темнее, секции разной яркости.
  const room = smoothstep(0.05, 1, q.y).mul(0.17).add(smoothstep(0.03, 0.01, abs(q.y.sub(0.86))).mul(smoothstep(0.38, 0.3, abs(q.x.sub(0.5)))).mul(0.5)).add(0.05).mul(fract(seed.mul(29)).mul(0.75).add(0.4));
  // В башнях свет гаснет к ночи, как у всех домов: горят куски этажей, одни ярче, другие за шторами.
  const wing = hash(floor(cell.x.div(5)).add(700).add(cell.y.mul(83)).add(floor(n0.x.mul(3).add(5)).mul(911))), busy = litShare.mul(mix(float(1.35), float(0.3), step(0.45, wing))).min(0.92), dimmed = fract(seed.mul(41)).mul(0.9).add(0.25).mul(blind.mul(0.55).oneMinus()).mul(strip.oneMinus());
  const lit = mix(step(seed, mix(float(0.42), float(1), shop)), step(seed, busy).mul(dimmed), tower).mul(max(U.night, shop.mul(0.07))), warm = mix(vec3(1, 0.62, 0.28), vec3(0.8, 0.86, 1), step(0.8, fract(seed.mul(17))));
  mat.aoNode = open; mat.emissiveNode = bounce(c, open).add(lampLight(c)).add(mirror).add(show.mul(screen).mul(U.night.mul(0.5).add(0.55))).add(warm.mul(lit).mul(glass).mul(mix(float(0.5), room, is(FINISH.glass, FINISH.shop)))).add(gold.mul(U.night).mul(vec3(0.5, 0.3, 0.08)).mul(0.5)).add(base.mul(is(FINISH.steel, FINISH.arches, FINISH.scales)).mul(U.night).mul(0.05))
    // Прожекторы снизу: у земли ярче, к верху слабее, горизонтальные крыши остаются тёмными.
    .add(c.mul(vec3(1, 0.77, 0.48)).mul(flood).mul(U.night).mul(positionLocal.y.div(-20).exp().mul(0.3).add(0.1)).mul(n.y.mul(0.7).clamp(0, 1).oneMinus()).mul(glass.oneMinus()));
  return mat;
}
