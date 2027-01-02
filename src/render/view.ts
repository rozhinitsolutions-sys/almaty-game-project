import * as THREE from 'three/webgpu';
import { fog, max, positionWorld } from 'three/tsl';
import { CONFIG } from '../config';
import { REAR } from './mirrors';
import { Surround } from './surround';
import type { Simulation } from '../sim/simulation';
import type { PeopleMeta } from '../world/bones';
import { clamp } from '../world/math';
import { inflate } from '../world/format';
import { drawCarMaps } from './cars';
import { FOLDERS } from '../world/folders';
import { grab } from '../world/progress';
import { unpackModels, type PackedMesh } from '../world/models';
import { CityView } from './city';
import type { Panel } from './cockpit';
import { Helm } from './helm';
import { CarView } from './carView';
import { CAR_SHAPES } from './cars';
import { nearestKind } from '../sim/theft';
import { anyPaint, RareView } from './showcar';
import { ChaseCamera } from './chaseCamera';
import { ChuteView } from './chuteView';
import { FriendsView } from './friendsView';
import { Fall, Rain, setSeason } from './seasons';
import type { Season } from '../sim/season';
import { RaceView, RallyView } from './raceView';
import { CrowdView } from './crowdView';
import { SkidMarks, Smoke } from './effects';
import { litShare } from './facade';
import { Glows } from './glow';
import { createGround, createMarkings, createNoiseMap } from './ground';
import { airTo, U, type V3 } from './light';
import { createMountains } from './mountains';
import { createStatics, PropsView } from './objects';
import { Occlusion } from './occlusion';
import { AirliftView } from './airliftView';
import { HeliView } from './heliView';
import { PlaneView } from './planeView';
import { Post } from './post';
import { DecksView } from './decks';
import { RiversView } from './riversView';
import { LandmarksView } from './landmarks';
import { RegionView } from './regionView';
import { createRenderer, type Backend } from './renderer';
import { SignalsView } from './signals';
import { PlatesView } from './platesView';
import { createSky, Daylight } from './sky';
import { CallView } from './callView';
import { FreeCamera } from './freeCamera';
import { MissionView } from './missionView';
import { ApplesView } from './applesView';
import { TrialsView } from './trialsView';
import { StreetLight } from './streetLight';
import { STATIC_LAYER, SunShadow } from './sun';
import { Surfaces } from './surfaces';
import { Grass } from './grass';
import { TrafficView } from './trafficView';
import { Trees } from './trees';

export type Quality = 'auto' | 'high' | 'medium' | 'low';
const R = CONFIG.render, TIERS = R.tiers;

/** Всё, что картинке нужно загрузить до первого кадра. */
export interface Assets { cars: Map<string, PackedMesh>; people: { meta: PeopleMeta; meshes: Map<string, PackedMesh> }; surfaces: Surfaces }
const load = async (url: string): Promise<ArrayBuffer> => inflate(await grab(url));
export async function loadAssets(base: string): Promise<Assets> {
  const [cars, people, surfaces] = await Promise.all([load(`${base}${FOLDERS.data}/cars.bin`), load(`${base}${FOLDERS.data}/people.bin`), Surfaces.load(`${base}${FOLDERS.textures}/`), drawCarMaps()]);
  return { cars: unpackModels(cars).meshes, people: unpackModels<PeopleMeta>(people), surfaces };
}

const windowsAt = (h: number): number => {
  const w = R.windows;
  for (let i = 1; i < w.length; i++) if (h <= w[i]![0]!) { const [a, x] = w[i - 1]!, [b, y] = w[i]!; return x! + ((y! - x!) * (h - a!)) / (b! - a!); }
  return 0;
};

/** Вся картинка: сцена, свет, эффекты, камера. */
export class View {
  /** Видеокарта перестала отвечать. */
  onLost: () => void = () => {};
  readonly renderer: THREE.WebGPURenderer;
  readonly backend: Backend;
  readonly scene = new THREE.Scene();
  readonly chase: ChaseCamera;
  readonly car: CarView;
  readonly crowd: CrowdView;
  private readonly patrol: CarView | null = null;
  /** Своя машина, оставленная ради угнанной. */
  private readonly left: CarView | null = null;
  private stolen = -1;
  private readonly race: RaceView | null = null;
  private readonly rally: RallyView | null = null;
  private painted = -1;
  /** Краска машины под игроком: её же видят друзья. */
  paint = 0x66140f;
  private readonly friends: FriendsView;
  private readonly fall = new Fall();
  private readonly rain = new Rain();
  private year: Season = 'summer';
  readonly plane: PlaneView | null = null;
  readonly heli: HeliView | null = null;
  private readonly airlift: AirliftView | null = null;
  private readonly floor = (x: number, z: number): number => Math.max(this.sim.air!.ground(x, z), this.sim.air!.roof(x, z));
  private readonly chute: ChuteView | null = null;
  readonly smoke = new Smoke();
  readonly skids = new SkidMarks();
  readonly post: Post;
  readonly daylight: Daylight;
  private readonly props: PropsView;
  private readonly city: CityView | null = null;
  private readonly occlusion: Occlusion | null = null;
  private readonly traffic: TrafficView | null = null;
  private readonly signals: SignalsView | null = null;
  private readonly trees: Trees | null = null;
  private readonly grass: Grass | null = null;
  private readonly street: StreetLight | null = null;
  private readonly trials: TrialsView | null = null;
  private readonly missions: MissionView | null = null;
  private readonly apples: ApplesView | null = null;
  private readonly calls: CallView | null = null;
  /** Машина соперника из миссии. */
  private readonly rival: CarView | null = null;
  private rivalled = -1;
  private readonly glows = new Glows();
  private readonly shadow: SunShadow;
  private readonly sky: THREE.Mesh;
  private readonly region: RegionView | null = null;
  private readonly rivers: RiversView | null = null;
  private readonly landmarks: LandmarksView | null = null;
  private regionReady = false;
  private readonly sim: Simulation;
  private readonly focus = new THREE.Vector3();
  private readonly haze: number;
  private adapted = 1;
  private solid = -1;
  private treeX = 1e9;
  private treeY = 1e9;
  private treeZ = 1e9;
  private lampX = 1e9;
  private lampsOut = 0;
  private readonly plates: PlatesView | null = null;
  private lampZ = 1e9;
  // Снимок неба для отражений и рассеянного света.
  private readonly env: THREE.PMREMGenerator;
  private readonly envScene = new THREE.Scene();
  private envTarget: THREE.RenderTarget | null = null;
  private envVersion = -1;

  static async create(host: HTMLElement, sim: Simulation, assets: Assets): Promise<View> {
    let view: View | null = null;
    const { renderer, backend } = await createRenderer(host, () => view?.onLost());
    view = new View(renderer, backend, sim, assets);
    await view.occlusion?.ready;
    view.first();
    return view;
  }

  private constructor(renderer: THREE.WebGPURenderer, backend: Backend, sim: Simulation, assets: Assets) {
    this.renderer = renderer;
    this.backend = backend;
    this.sim = sim;
    this.zero = CONFIG.city.altitude;
    const { scene } = this, { model } = sim, noise = (this.noise = createNoiseMap()), city = model.kind === 'city' ? model : null;
    this.free = new FreeCamera((ax, ay, az, bx, by, bz) => sim.clearFraction(ax, ay, az, bx, by, bz), (x, z) => model.heightAt(x, z));
    this.chase = new ChaseCamera(model, (ax, ay, az, bx, by, bz) => sim.clearFraction(ax, ay, az, bx, by, bz));
    this.post = new Post(TIERS[R.autoTier]!);
    this.daylight = new Daylight(sim.clock);
    this.haze = city ? CONFIG.city.fogDensity : R.fogDensity;

    this.sky = createSky(noise);
    const air = airTo(noise, positionWorld as unknown as V3);
    scene.fogNode = fog(air.color, air.amount);
    scene.add(this.sky, createMountains(noise, city?.files.land ?? null));

    const floor = new THREE.MeshBasicNodeMaterial({ fog: false });
    floor.colorNode = U.key.mul(max(U.keyDir.y, 0)).add(U.sky.mul(0.9)).mul(0.17);
    this.envScene.add(createSky(noise, true), new THREE.Mesh(new THREE.CircleGeometry(7000, 32).rotateX(-Math.PI / 2).translate(0, -30, 0), floor));
    this.env = new THREE.PMREMGenerator(renderer);

    if (city) {
      this.occlusion = new Occlusion(city);
      this.city = new CityView(city, assets.surfaces!, noise);
      this.street = new StreetLight(city);
      this.trees = new Trees(city, assets.surfaces!, renderer);
      this.grass = new Grass(city, assets.surfaces!, noise);
      scene.add(this.city.group, this.street.far, this.trees.group, this.grass.mesh);
      if (city.deckParts.length) scene.add(new DecksView(city, assets.surfaces!, noise).group);
      if (city.riverParts.length || city.lakes.list.length) { this.rivers = new RiversView(city, assets.surfaces!, noise); scene.add(this.rivers.group); }
      if (city.files.land) { this.region = new RegionView(city, assets.surfaces!, noise); scene.add(this.region.group); }
      if (city.landmarks) { this.landmarks = new LandmarksView(city, noise, this.sim.fair); scene.add(this.landmarks.group); }
      if (city.net && sim.traffic) {
        this.traffic = new TrafficView(sim.traffic, sim.parkedCars, assets.cars, noise);
        this.signals = new SignalsView(city, city.net);
        this.plates = new PlatesView(city, noise);
        scene.add(this.traffic.group, this.signals.group, this.plates.group);
      }
    } else if (model.kind === 'testground') {
      const outer = new THREE.Mesh(new THREE.RingGeometry(300, 3400, 48, 1).rotateX(-Math.PI / 2).translate(0, 4, 0), new THREE.MeshStandardMaterial({ color: 0x8c8450, roughness: 1 })), statics = createStatics(model);
      statics.traverse((o) => o.layers.enable(STATIC_LAYER));
      scene.add(outer, createGround(model), createMarkings(model), statics);
    }

    const { light } = this.daylight;
    light.castShadow = true;
    this.shadow = new SunShadow(light, city !== null);
    (light.shadow as unknown as { shadowNode: THREE.Node }).shadowNode = this.shadow;
    scene.add(light, light.target);

    this.props = new PropsView(sim);
    this.car = new CarView(sim.car, assets.cars, noise, false, true);
    this.crowd = new CrowdView(sim, assets.people, noise, assets.surfaces.people, U.night);
    this.crowd.park = this.landmarks?.park ?? null;
    this.crowd.glows = this.glows;
    scene.add(this.crowd.cycles.group, this.props.group, this.car.group, this.crowd.humans.group, this.crowd.umbrellas.mesh, this.crowd.feet, this.skids.mesh, this.smoke.mesh, this.glows.mesh, this.fall.mesh, this.rain.mesh);
    if (sim.plane && sim.chute) {
      this.plane = new PlaneView(sim.plane, noise); this.chute = new ChuteView(sim.chute, noise);
      scene.add(this.plane.group, this.chute.group, this.chute.pack);
      this.heli = new HeliView(sim.heli!, city!, noise); scene.add(this.heli.group, this.heli.ground);
      if (sim.airlift) { this.airlift = new AirliftView(sim.airlift, noise); scene.add(this.airlift.group); }
    }
    if (sim.theft) { this.left = new CarView(sim.theft.spare, assets.cars, noise); this.left.group.visible = false; scene.add(this.left.group); }
    if (sim.police) { this.patrol = new CarView(sim.police.car, assets.cars, noise, true); this.patrol.group.visible = false; scene.add(this.patrol.group); }
    if (sim.rally) { this.rally = new RallyView(sim.rally); scene.add(this.rally.group); }
    if (sim.race) { this.race = new RaceView(sim.race, assets.cars); scene.add(this.race.group); }
    if (sim.trials) { this.trials = new TrialsView(sim.trials); scene.add(this.trials.group); }
    if (sim.calls) { this.calls = new CallView(sim.calls, noise); scene.add(this.calls.group); }
    if (sim.apples) { this.apples = new ApplesView(sim.apples, noise); scene.add(this.apples.mesh); }
    if (sim.missions) { this.missions = new MissionView(sim.missions); this.rival = new CarView(sim.missions.rival.car, assets.cars, noise); this.rival.group.visible = false; scene.add(this.missions.group, this.rival.group); }
    this.friends = new FriendsView(sim.friends, assets.cars, noise, this.crowd, { plane: this.plane, heli: this.heli, chute: this.chute }, (g) => renderer.compileAsync(g, this.chase.camera, scene));
    scene.add(this.friends.group);
    this.use(R.autoTier, true, true);
    this.unseen.push(this.grass?.mesh, this.fall.mesh, this.rain.mesh);
    this.blind.push(...this.unseen, this.car.group, this.crowd.humans.group, this.crowd.umbrellas.mesh, this.crowd.feet, this.smoke.mesh, this.glows.mesh);
    this.resize();
  }

  /** Что показывают приборы в салоне. Улицу, радио и карту кладёт игра. */
  readonly panel: Panel = { kmh: 0, rpm: 0, red: 6500, gear: 'N', steer: 0, beam: 0, hand: false, hours: 12, radio: '', street: '', km: 48210, map: null };
  /** Руль и руки на нём. */
  private readonly helm = new Helm();
  private fill(dt: number): void {
    const { panel: p, sim } = this, { car } = sim, k = 1 - Math.exp(-14 * dt), v = Math.abs(car.vx);
    p.kmh += (v * 3.6 - p.kmh) * k; p.rpm += (car.drivetrain.rpm - p.rpm) * k; p.red = car.spec.engine.redlineRpm; p.km += (v * dt) / 1000;
    p.gear = car.reversing ? 'R' : car.speed < 0.5 && car.throttle < 0.05 ? 'N' : car.spec.engine.electric ? 'D' : String(car.drivetrain.gear + 1);
    p.steer = this.helm.turn; p.hand = car.handbrake; p.hours = sim.clock.hours; p.beam = sim.beam === 1 ? 2 : sim.beam === 2 ? 0 : U.night.value > 0.25 ? 1 : 0;
  }
  private hosted: CarView | null = null;
  private readonly noise: THREE.Texture;
  private rare: RareView | null = null;
  /** Подробный спорткар приходит после старта: первой загрузке он не мешает. */
  async showcar(base: string): Promise<void> {
    const parked = this.sim.parkedCars;
    if (!parked || this.rare) return;
    const { meshes } = unpackModels(await load(`${base}${FOLDERS.data}/sport.bin`)), rare = new RareView(parked, meshes, this.noise), groups = [rare.group, this.car.upgrade(meshes), ...(this.left ? [this.left.upgrade(meshes)] : [])];
    for (const g of groups) { g.traverse((o) => { if (o instanceof THREE.InstancedMesh) { o.count = 1; o.visible = true; } }); await this.renderer.compileAsync(g, this.chase.camera, this.scene).catch(() => undefined); }
    rare.update(1, this.chase.camera.position); this.scene.add(rare.group);
    this.friends.lend(meshes);
    this.rare = rare; parked.showRare();
  }

  /** Всё, что видно сразу, готовится до того, как уберётся заставка. */
  private first(): void {
    this.city?.takeAll();
    this.step();
    this.step();
    this.snap();
    this.update(1, 0);
    this.update(1, 0);
  }

  /**
   * Один кадр со всем, что пока спрятано: самолёт, дым, ближние машины, снег. Видеокарта готовит их материалы
   * сейчас, за заставкой, а не рывком посреди езды.
   */
  async warm(onProgress: (share: number) => void): Promise<void> {
    const hidden: THREE.Object3D[] = [], culled: THREE.Object3D[] = [], empty: THREE.InstancedMesh[] = [];
    this.scene.traverse((o) => {
      // Сетки без вершин ещё ждут своих данных: готовить в них нечего.
      if ((o as THREE.Mesh).isMesh && !(o as THREE.Mesh).geometry.getAttribute('position')) return;
      if (!o.visible) { hidden.push(o); o.visible = true; }
      if (o.frustumCulled) { culled.push(o); o.frustumCulled = false; }
      // Без единого места в буфере WebGPU отвергает весь проход.
      if (o instanceof THREE.InstancedMesh && o.count === 0 && o.instanceMatrix.count > 0) { empty.push(o); o.count = 1; }
    });
    this.shadow.refresh();
    // Сначала все программы собираются одновременно, а потом кадр рисуется уже готовыми.
    try {
      this.surroundings();
      this.renderer.setRenderTarget(this.post.sized(this.renderer));
      await this.renderer.compileAsync(this.scene, this.chase.camera, null, (e: ProgressEvent) => onProgress(e.loaded / Math.max(1, e.total)));
    } catch (e) { console.warn('Материалы готовятся по одному:', e); } finally { this.renderer.setRenderTarget(null); }
    this.render();
    this.rear(true); this.reflections(true);
    for (const o of hidden) o.visible = false;
    for (const o of culled) o.frustumCulled = true;
    for (const o of empty) o.count = 0;
    this.shadow.refresh();
  }

  /** Камера сразу встаёт на место, без перелёта. */
  snap(): void {
    const { sim, chase } = this;
    if (sim.onFoot) chase.snapWalk(sim.walker); else if (sim.craft) chase.snapPlane(sim.craft); else if (sim.inCar) chase.snap(sim.car); else if (sim.mode === 'ride') chase.snap(sim.host!.car);
  }
  /** За меню старта: камера висит над городом и медленно поворачивается к горам. */
  scenic = false;
  private swing = 0;
  private perch = 0;
  private readonly aimed = new THREE.Vector3();
  /** Экран старта показывает героя и машину вблизи: игрок их выбирает. */
  showing = false;
  private readonly stand = new THREE.Vector3();
  private readonly gaze = new THREE.Vector3();
  private portrait(dt: number): void {
    const P = CONFIG.start.portrait, { sim, focus, stand, gaze } = this, { camera } = this.chase, c = this.car.position;
    // Камера смотрит через героя на его машину. Из нескольких углов берём первый, где ничего не заслоняет.
    const out = Math.atan2(focus.x - c.x, focus.z - c.z);
    let a = out + P.angles[0]!;
    for (const q of P.angles) { const x = focus.x + Math.sin(out + q) * P.back, z = focus.z + Math.cos(out + q) * P.back; if (sim.clearFraction(focus.x, focus.y + 1.4, focus.z, x, focus.y + P.up, z) >= 1) { a = out + q; break; } }
    const s = Math.sin(a), k = Math.cos(a), y = Math.max(focus.y, sim.model.heightAt(focus.x + s * P.back, focus.z + k * P.back, focus.y + 1));
    stand.set(focus.x + s * P.back, y + P.up, focus.z + k * P.back);
    // Меню слева, поэтому герой и машина стоят в правой половине кадра.
    gaze.set(focus.x - s * 2 - k * P.aside, focus.y + P.aim, focus.z - k * 2 + s * P.aside);
    const w = this.perch < 0 ? 1 - Math.exp(-dt * 3) : 1;
    this.perch = -1;
    camera.position.lerp(stand, w); this.aimed.lerp(gaze, w);
    camera.up.set(0, 1, 0); camera.lookAt(this.aimed); camera.updateMatrixWorld();
    sim.walker.yaw = a;
  }
  private pan(dt: number): void {
    const S = CONFIG.start, { sim, focus, aimed } = this, { camera } = this.chase;
    this.swing += dt * S.pace;
    const a = Math.sin(this.swing * Math.PI) * S.sway, x = focus.x - Math.sin(a) * S.back, z = focus.z - Math.cos(a) * S.back;
    aimed.set(focus.x + Math.sin(a) * S.ahead, focus.y + S.aim, focus.z + Math.cos(a) * S.ahead);
    // Поднимаемся, пока между камерой и улицей не останется стен.
    let want = S.heights[S.heights.length - 1]!;
    for (const h of S.heights) if (sim.clearFraction(x, focus.y + h, z, focus.x, focus.y + 9, focus.z) >= 1) { want = h; break; }
    this.perch = this.perch ? this.perch + (want - this.perch) * (1 - Math.exp(-dt * 0.8)) : want;
    camera.position.set(x, focus.y + this.perch, z); camera.up.set(0, 1, 0); camera.lookAt(aimed); camera.updateMatrixWorld();
  }
  /** Камера спускается с высоты к герою. */
  descend(still: boolean): void {
    this.scenic = this.showing = false;
    if (still) this.snap(); else this.chase.dive(this.aimed, this.sim.player.y);
  }
  /** Дома вокруг ещё достраиваются или считается открытость неба. */
  get busy(): boolean { return this.occlusion?.busy === true; }
  /** Высота центра города над морем: для высотомера. */
  private readonly zero: number;

  /** Точка мира на экране, px. false — за спиной или за краем. */
  onScreen(x: number, y: number, z: number, out: { x: number; y: number }): boolean {
    const p = this.pin.set(x, y, z).project(this.chase.camera);
    out.x = (p.x + 1) / 2 * innerWidth; out.y = (1 - p.y) / 2 * innerHeight;
    return p.z < 1 && Math.abs(p.x) < 1 && Math.abs(p.y) < 1;
  }
  private readonly pin = new THREE.Vector3();

  /** Свободная камера режима фото. */
  readonly free: FreeCamera;
  private ratio = 0;
  /** Один кадр крупнее обычного для снимка: холст нужно прочитать сразу. Потом settle(). */
  still(width: number): HTMLCanvasElement {
    const r = this.renderer, most = Math.min(3, Math.max(r.getPixelRatio(), width / innerWidth));
    this.ratio = r.getPixelRatio(); if (most > this.ratio) { r.setPixelRatio(most); this.render(); }
    return r.domElement;
  }
  settle(): void { if (this.renderer.getPixelRatio() !== this.ratio) { this.renderer.setPixelRatio(this.ratio); this.render(); } }

  resize(): void {
    const w = Math.max(1, innerWidth), h = Math.max(1, innerHeight);
    this.renderer.setSize(w, h);
    this.chase.camera.aspect = w / h;
    this.chase.camera.updateProjectionMatrix();
  }

  /** Ступень качества и то, что игрок выключил сам: дальняя тень и живая трава. */
  use(tier: number, far: boolean, grass: boolean): void {
    const t = TIERS[tier]!, ratio = Math.min(devicePixelRatio, t.ratio);
    if (this.renderer.getPixelRatio() !== ratio) this.renderer.setPixelRatio(ratio);
    this.post.set(t);
    this.shadow.wide = far && t.far; this.shadow.calm = t.calm;
    this.lush = grass && t.grass; this.mirrors = t.mirrors; this.probe = t.probe;
    if (this.grass && !this.lush) this.grass.mesh.visible = false;
  }
  private lush = true;
  /** Зеркала рисуются раз в столько кадров, 0 — не рисуются. */
  private mirrors = 1;
  /** Живые отражения: грань раз в столько кадров. */
  private probe = 0;
  private readonly surround = new Surround();
  private readonly blind: (THREE.Object3D | undefined)[] = [];
  private readonly centre = new THREE.Vector3();
  private readonly unseen: (THREE.Object3D | undefined)[] = [];
  /** Вид назад для зеркал салона, если камера внутри. */
  get glancing(): boolean { return this.mirrors > 0 && (this.car.cabin !== null || this.hosted !== null); }
  /** Улица вокруг игрока для отражений. С высоты и в кадр с зеркалами не рисуется. */
  private reflections(force = false): void {
    const { focus } = this, high = U.aloft.value > 0.3;
    this.shadow.still = true;
    this.surround.update(this.renderer, this.scene, this.centre.set(focus.x, focus.y + CONFIG.render.surround.height, focus.z), this.blind, high && !force ? 0 : this.probe);
    this.shadow.still = false;
  }
  private rear(force = false): boolean {
    const own = this.hosted ?? this.car, cabin = own?.cabin;
    if (!cabin) { REAR.fresh(); if (!force) return false; }
    const eye = this.chase.camera.position, on = this.mirrors > 0 || force;
    cabin?.look(eye, on);
    if (!on) return false;
    this.shadow.still = true;
    const drawn = REAR.render(this.renderer, this.scene, own.group, cabin?.group ?? this.car.group, cabin?.stern ?? -1.5, this.unseen, Math.max(1, this.mirrors));
    this.shadow.still = false;
    return drawn;
  }

  get tiles(): number { return this.city?.tileCount ?? 0; }
  get resolutionScale(): number { return this.renderer.getPixelRatio(); }

  /** Вызывается на каждый шаг симуляции. */
  fixedStep(dt: number): void {
    this.smoke.emit(this.sim.car, dt);
    this.fumes(dt);
    this.skids.emit(this.sim.car);
    this.step();
  }
  private soot = 0;
  private fume = 0;
  private dust = 0;
  private gust = 0;
  /** Дым над разбитым самолётом и дымок из-под колёс в миг касания полосы. */
  private fumes(dt: number): void {
    const { plane, heli, car } = this.sim, [from, black] = CONFIG.damage.smoke, torn = car.dents[0]!;
    // Разбитый мотор дымит из-под капота, сильнее всего на стоянке.
    if (torn > from! && !this.sim.craft && (this.fume += dt * (3 + (torn - from!) * 16)) > 1) { this.fume = 0; const a = car.spec.halfSize.z * 0.62; this.smoke.puff(car.pos.x + car.fwd.x * a, car.pos.y + 0.3, car.pos.z + car.fwd.z * a, car.vel.x * 0.4, car.vel.z * 0.4, torn > black!); }
    if (!plane || !heli) return;
    if (heli.crashed && (this.soot += dt * 14) > 1) { this.soot = 0; this.smoke.puff(heli.pos.x, heli.pos.y + 0.8, heli.pos.z, 0.6, 0.4, true); }
    // Поток от винта гонит пыль кругом по земле.
    const wash = heli.rpm > 0.7 && !heli.crashed ? Math.max(0, 1 - heli.gap / 9) : 0;
    if (wash > 0 && (this.dust += dt * wash * 26) > 1) {
      this.dust = 0; this.gust = (this.gust + 2.4) % (Math.PI * 2);
      const s = Math.sin(this.gust), c = Math.cos(this.gust);
      this.smoke.puff(heli.pos.x + s * 4.4, heli.pos.y - CONFIG.heli.skid - heli.gap + 0.15, heli.pos.z + c * 4.4, s * 6, c * 6, false);
    }
    if (plane.touch > 0.6 && plane.onGround && plane.speed > 15 && !plane.crashed) for (const k of [1, -1]) for (let i = 0; i < 4; i++) this.smoke.puff(plane.pos.x + plane.left.x * k * 1.3, plane.pos.y - 1.2, plane.pos.z + plane.left.z * k * 1.3, plane.vel.x * 0.2, plane.vel.z * 0.2, false);
    if (plane.crashed && (this.soot += dt * 14) > 1) { this.soot = 0; this.smoke.puff(plane.pos.x + plane.fwd.x * 1.6, plane.pos.y + 0.5, plane.pos.z + plane.fwd.z * 1.6, 0.8, 0.3, true); }
  }
  /** Время года: снег, листва, вода в арыках, смог. */
  season(s: Season): void {
    if (s === this.year) return;
    this.year = s; this.daylight.season = s;
    setSeason(s); this.fall.set(s); this.trees?.season();
  }
  private scout = 0;
  private readonly eye = new THREE.Vector3();
  private readonly spin = new THREE.Quaternion();
  private step(): void { this.traffic?.step(); this.crowd.step(); }

  update(alpha: number, dt: number): void {
    // В дождь фары включают и днём.
    const { sim, chase, glows, daylight, focus } = this, { clock } = sim, night = Math.max(clock.night, sim.weather.rain * 0.32), camera = chase.camera;
    daylight.height = camera.position.y; daylight.rain = sim.weather.rain; U.wet.value = sim.weather.wet;
    daylight.update(dt);
    litShare.value = windowsAt(clock.hours);
    glows.begin();
    this.street?.begin(night);
    this.car.update(alpha, dt, sim.inCar ? (sim.beam === 1 ? 2 : sim.beam === 2 ? 0 : night > 0.25 ? 1 : 0) : 0, !sim.inCar, glows, this.street);
    const { police, career } = sim;
    const { theft } = sim;
    if (career && (career.version !== this.painted || (theft?.version ?? -1) !== this.stolen)) {
      this.painted = career.version; this.stolen = theft?.version ?? -1;
      this.paint = theft?.hot ? anyPaint(theft.hot.colour, theft.hot.kind) : career.color; this.car.color(this.paint); this.left?.color(career.color);
    }
    if (theft && this.left) {
      this.car.hazard = theft.alarm > 0;
      this.left.group.visible = theft.left;
      if (theft.left) this.left.update(alpha, dt, 0, true, glows, null);
      // Кузов чужой машины собирается заранее, пока герой к ней подходит: сел и поехал без рывка.
      if (sim.onFoot && (this.scout -= dt) < 0) {
        this.scout = 0.4;
        const kind = nearestKind(sim.traffic!, sim.parkedCars!, sim.walker.pos, 9), group = kind < 0 ? null : this.car.prepare(CAR_SHAPES[kind]!.id);
        if (group) void this.renderer.compileAsync(group, camera, this.scene).catch(() => undefined);
      }
    }
    if (this.patrol) {
      const on = police!.solid;
      this.patrol.group.visible = on;
      if (on) { this.patrol.update(alpha, dt, night > 0.25 ? 1 : 0, false, glows, null); this.patrol.blink(police!.chasing, dt, glows); }
    }
    if (this.rival) {
      const { rival } = sim.missions!;
      if (this.rivalled !== rival.version) { this.rivalled = rival.version; this.rival.color(rival.paint); const fresh = this.rival.prepare(rival.car.spec.look.shape); if (fresh) void this.renderer.compileAsync(fresh, camera, this.scene).catch(() => undefined); }
      this.rival.group.visible = rival.solid;
      if (rival.solid) this.rival.update(alpha, dt, night > 0.25 ? 1 : 0, false, glows, null);
      this.missions!.update(dt, sim.eye.x, sim.eye.z);
    }
    this.calls?.update(sim.eye.x, sim.eye.z);
    this.rare?.update(alpha, camera.position);
    this.rally?.update();
    this.race?.update(alpha, sim.car.spec.look.shape);
    this.car.hero = this.crowd.driving = sim.inCar && this.chase.mode !== 'hood';
    const cab = (this.crowd.inside = sim.inCar && this.chase.mode === 'cab' && !this.scenic && !this.free.on);
    this.helm.update((sim.host?.car ?? sim.car).steerAngle, dt);
    if (cab) this.fill(dt);
    this.car.indoors(cab ? this.panel : null, night, dt);
    this.crowd.behind = this.glancing; if (this.traffic) this.traffic.behind = this.glancing;
    if (this.car.hero) { this.crowd.steer = clamp(this.helm.turn / 3, -1, 1); this.car.driverSeat(this.crowd.wheel, this.crowd.sitting); if (cab) { this.car.grips(this.crowd.grip, this.helm); this.car.eyes(this.eye); } }
    this.car.door(!sim.inCar, dt);
    this.trials?.update(sim.eye.x, sim.eye.z);
    this.props.update(alpha);
    if (this.plane) {
      const cockpit = sim.mode === 'plane' && chase.inCockpit;
      this.plane.update(alpha, dt, night, cockpit, this.zero, glows);
      this.plane.seat(this.crowd.cabin); this.crowd.hideHero = cockpit;
    }
    if (this.heli) {
      const cockpit = sim.mode === 'heli' && chase.inCockpit;
      this.heli.update(alpha, dt, night, cockpit, this.zero, glows, camera.position, sim.mode === 'heli', this.floor, sim.airlift?.on ? sim.airlift.haul!.to : null);
      this.airlift?.update(dt, night, camera.position, glows);
      if (sim.mode === 'heli') { this.heli.seat(this.crowd.cabin); this.crowd.hideHero = cockpit; }
    }
    this.apples?.update(dt, camera.position, glows);
    this.friends.update(alpha, dt, night, camera.position, glows, this.street, this.car, sim.friends.me, sim.friends);
    const lift = sim.mode === 'ride' ? this.friends.carOf(sim.host!) : null;
    this.crowd.riding = lift !== null && !chase.inside;
    // Пассажиру друга виден такой же подробный салон.
    const host = lift && chase.inside ? lift : null;
    if (this.hosted && this.hosted !== host) this.hosted.indoors(null, night, dt);
    if ((this.hosted = host)) {
      const { car } = sim.host!, p = this.panel, k = 1 - Math.exp(-8 * dt); p.kmh += (Math.abs(car.vx) * 3.6 - p.kmh) * k; p.red = car.spec.engine.redlineRpm; p.rpm = 900 + ((p.kmh % 45) / 45) * p.red * 0.55; p.gear = car.reversing ? 'R' : p.kmh < 2 ? 'N' : String(Math.min(5, 1 + Math.floor(p.kmh / 45)));
      p.steer = this.helm.turn; p.hand = car.handbrake; p.hours = clock.hours; p.beam = night > 0.25 ? 1 : 0; host!.indoors(p, night, dt);
    }
    if (lift) { const m = this.crowd.cabin, up = this.crowd.sitting - 0.1; lift.pew(sim.pew, m, this.crowd.sitting); this.eye.set(m[3]! + m[1]! * up + m[2]! * -0.08, m[7]! + m[5]! * up + m[6]! * -0.08, m[11]! + m[9]! * up + m[10]! * -0.08); }
    if (sim.stunts?.burning) this.car.flames(glows, dt);
    this.landmarks?.park?.update(camera.position, alpha, night, glows);
    if (sim.mode === 'cabin') this.crowd.hideHero = sim.fair?.on === 'coaster' && this.chase.inside;
    this.crowd.update(alpha, dt, camera);
    this.chute?.update(sim.mode === 'fall', this.crowd.hero, this.crowd.back, dt);
    if (this.scenic) { focus.copy(this.crowd.hero); if (this.showing) this.portrait(dt); else this.pan(dt); }
    else if (sim.onFoot) { focus.copy(this.crowd.hero); if (sim.walker.mount) chase.cycle(sim.walker, focus, dt); else chase.walk(sim.walker, focus, dt); }
    else if (sim.mode === 'plane') { focus.copy(this.plane!.position); chase.fly(sim.plane!, focus, this.plane!.quaternion, dt); }
    else if (sim.mode === 'heli') { focus.copy(this.heli!.position); chase.fly(sim.heli!, focus, this.heli!.quaternion, dt, CONFIG.camera.heli); }
    else if (sim.mode === 'cabin') { focus.copy(this.crowd.hero); const { fair } = sim; if (fair?.on === 'coaster') chase.coast(focus, this.landmarks!.park!.quat, fair.pose.yaw, fair.v, dt); else chase.ride(focus, dt); }
    else if (sim.mode === 'fall') { focus.copy(this.crowd.hero); chase.sky(sim.chute!, focus, dt); }
    else if (sim.mode === 'ride') { const { pos, prevPos, rot } = sim.host!.car; if (lift) focus.copy(lift.position); else focus.set(prevPos.x + (pos.x - prevPos.x) * alpha, prevPos.y + (pos.y - prevPos.y) * alpha, prevPos.z + (pos.z - prevPos.z) * alpha); chase.update(sim.host!.car, focus, lift ? lift.quaternion : this.spin.set(rot.x, rot.y, rot.z, rot.w), dt, lift && chase.inside ? this.eye : null); }
    else { focus.copy(this.car.position); chase.update(sim.car, focus, this.car.quaternion, dt, cab ? this.eye : null); }
    if (this.free.on) this.free.aim(camera);
    this.traffic?.update(alpha, camera, night, glows, this.street!);
    const c = camera.position;
    this.signals?.knock(sim.felled); this.plates?.update(focus.x, focus.z, sim.felled);
    this.signals?.update(sim.traffic!.time, c.x, c.z, night, glows);
    this.street?.glow(glows, c.x, c.z, night);
    glows.end();
    this.fall.update(clock.hours, U.aloft.value); this.rain.update(sim.weather.rain, U.aloft.value);
    this.smoke.update(dt, camera);
    // С высоты мелочей на фасадах не видно, и пересчитывать их на скорости незачем.
    const low = sim.height < CONFIG.region.street;
    this.city?.update(focus.x, focus.z, low, sim.felled);
    if (low && this.street && (Math.hypot(focus.x - this.lampX, focus.z - this.lampZ) > 24 || this.lampsOut !== sim.felled.version)) { this.lampsOut = sim.felled.version; this.lampX = focus.x; this.lampZ = focus.z; this.street.refresh(focus.x, focus.z, sim.felled); }
    const solid = (this.city?.solid ?? 0) + (this.region?.version ?? 0);
    if (solid !== this.solid) { this.solid = solid; this.shadow.refresh(); }
    this.occlusion?.update(daylight.dir);
    U.hazeBase.value = sim.model.heightAt(focus.x, focus.z);
    this.follow(c);
    // Ближняя тень стоит впереди игрока: за спиной она не нужна.
    const e = camera.matrixWorld.elements, ahead = 16;
    this.shadow.aim(focus.x - e[8]! * ahead, focus.y, focus.z - e[10]! * ahead, daylight.dir);
    // Глаз привыкает к тени под кронами и во дворах, на солнце снова щурится.
    const open = this.occlusion?.openAt(focus.x, focus.z) ?? 1, want = (1 + (R.adapt - 1) * (1 - open) * (1 - night)) * (1 - U.aloft.value * (0.12 + 0.3 * night));
    this.adapted += (want - this.adapted) * (dt ? 1 - Math.exp(-dt * 1.6) : 1);
    this.post.exposure.value = daylight.exposure * this.adapted;
  }

  /** Всё, что зависит от места камеры: небо, горы, подробность деревьев. */
  private follow(c: THREE.Vector3, budget = 1): void {
    U.eye.value.copy(c);
    this.sky.position.copy(c);
    const { model } = this.sim, high = c.y - model.heightAt(c.x, c.z), aloft = clamp((high - 25) / 110, 0, 1);
    U.aloft.value = aloft;
    // Над городом воздух прозрачнее, чем у земли.
    U.haze.value = this.haze * (1 - 0.45 * aloft);
    // Дальняя тень: с улицы вокруг игрока, с высоты на земле впереди.
    const e = this.chase.camera.matrixWorld.elements, flat = Math.hypot(e[8]!, e[10]!) || 1, ahead = 16 + Math.min(1100, high * 1.1) * aloft, sx = c.x - (e[8]! / flat) * ahead, sz = c.z - (e[10]! / flat) * ahead;
    this.shadow.aimFar(sx, model.heightAt(sx, sz), sz, high);
    // Весь город пришёл уже во время игры.
    this.rivers?.update(c);
    if (this.region) {
      if (!this.regionReady && model.kind === 'city' && model.region) { this.regionReady = true; this.region.add(model.region, this.trees!); }
      this.region.update(c, aloft, budget);
    }
    this.landmarks?.update(c, this.sim.cables);
    if (!this.trees) return;
    const lawn = this.lush && high < 60;
    this.grass!.mesh.visible = lawn;
    if (lawn) this.grass!.update(c.x, c.z);
    this.trees.update(c);
    if (Math.hypot(c.x - this.treeX, c.y - this.treeY, c.z - this.treeZ) > CONFIG.city.refresh) { this.treeX = c.x; this.treeY = c.y; this.treeZ = c.z; this.trees.refresh(c.x, c.z, c.y); }
  }
  /** Кадр с любой точки, а не из-за спины игрока. */
  lookFrom(at: THREE.Vector3Like, to: THREE.Vector3Like, fov = 58): void {
    const { camera } = this.chase, { x, y, z } = to;
    camera.position.set(at.x, at.y, at.z); camera.fov = fov; camera.updateProjectionMatrix(); camera.lookAt(x, y, z); camera.updateMatrixWorld();
    this.daylight.height = at.y;
    this.follow(camera.position, 999);
  }

  /** Отражение неба: меняется вместе со светом. */
  private surroundings(): void {
    const { scene, daylight } = this;
    if (this.envVersion !== daylight.version) {
      this.envVersion = daylight.version;
      this.envTarget = this.env.fromScene(this.envScene, 0, 1, 9000, { size: 128, ...(this.envTarget ? { renderTarget: this.envTarget as never } : {}) }) as unknown as THREE.RenderTarget;
      scene.environment = this.envTarget.texture;
    }
  }

  render(): void {
    this.surroundings();
    if (!this.rear()) this.reflections();
    this.post.render(this.renderer, this.scene, this.chase.camera);
  }
}
