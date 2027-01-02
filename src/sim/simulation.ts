import { CONFIG } from '../config';
import { KERB } from '../world/format';
import { STREET_CELL, type  City } from '../world/city';
import type { Pose, TestgroundModel } from '../world/types';
import { Car, emptyInput, type DriveInput } from './car';
import { Clock } from './clock';
import { Chute, type DiveInput } from './chute';
import { Heli } from './heli';
import { Calls } from './calls';
import { Missions } from './missions';
import { Parked } from './parked';
import { People } from './people';
import { Felled } from './felled';
import { CAMERA_RAY, createPhysics, RAPIER, THINGS, WHEEL_RAY, type PhysicsWorld } from './physics';
import { emptyFly, Plane, type FlyInput } from './plane';
import { Surroundings } from './surroundings';
import { Track } from '../world/track';
import { VIEW, viewFloor } from '../world/landmarks';
import { CableRide } from './cable';
import { Stunts } from './stunts';
import { Fairground } from './fairground';
import { Career } from './career';
import { CAR, type Friend, Friends, type Puppet, seatsOf } from './friends';
import { Guide, type Place } from './guide';
import { Police } from './police';
import { Tour } from './tour';
import { Apples } from './apples';
import { Airlift } from './airlift';
import { Race } from './race';
import { Rally } from './rally';
import { Quests } from './quests';
import type { Season } from './season';
import { Weather } from './weather';
import { Router } from '../world/route';
import { Wallet } from './wallet';
import { Driver } from './driver';
import { Trials } from './trials';
import { Traffic, type Viewer } from './traffic';
import { gapTo, Theft } from './theft';
import { TrafficBodies } from './trafficBodies';
import { clamp, wrapAngle } from '../world/math';
import type { CycleKind } from './cycle';
import { emptyWalk, Walker, type WalkInput } from './walker';

/** Что вышло из нажатия E: у машины, у самолёта и в воздухе. */
export type DoorResult = 'steal' | 'own' | 'in' | 'out' | 'far' | 'braking' | 'blocked' | 'busy' | 'board' | 'climbOut' | 'rolling' | 'low' | 'jump' | 'chute' | 'queue' | 'hurry' | 'soar' | 'ride' | 'ask' | 'cycle' | 'off';
/** Чем сейчас управляет игрок. fall: свободное падение и полёт под куполом. */
export type Mode = 'car' | 'foot' | 'plane' | 'heli' | 'fall' | 'cabin' | 'ride';

/** Всё, что происходит с фиксированным шагом. Не знает ни о рендере, ни о браузере. */
export class Simulation {
  readonly model: TestgroundModel | City;
  readonly physics: PhysicsWorld;
  /** Сбитые машиной столбы, урны и стойки. */
  readonly felled: Felled;
  readonly car: Car;
  readonly walker: Walker;
  readonly clock = new Clock();
  readonly traffic: Traffic | null = null;
  /** Друзья по сети в этом же городе. */
  readonly friends: Friends;
  readonly people: People | null = null;
  readonly bodies: TrafficBodies | null = null;
  readonly parkedCars: Parked | null = null;
  readonly wallet = new Wallet();
  readonly driver = new Driver(this.wallet);
  /** Радары и зоны на улицах города. */
  readonly trials: Trials | null = null;
  /** Серпантин Медеу с таймером и призраком. */
  readonly race: Race | null = null;
  /** Гонка с друзьями по улицам. */
  readonly rally: Rally | null = null;
  readonly quests: Quests | null = null;
  /** Сюжетные миссии. */
  readonly missions: Missions | null = null;
  readonly calls: Calls | null = null;
  /** Машины, краска и лицензия игрока. */
  readonly career: Career | null = null;
  /** Штрафы и патруль. */
  readonly police: Police | null = null;
  /** Угон чужих машин. */
  readonly theft: Theft | null = null;
  /** Доля машин и прохожих на улицах: настройка графики. */
  density = 1;
  /** Навигатор до выбранного в меню места. */
  readonly guide: Guide | null = null;
  readonly tour: Tour | null = null;
  /** Рейсы вертолёта на крыши. */
  readonly airlift: Airlift | null = null;
  /** Золотые яблоки по городу. */
  readonly apples: Apples | null = null;
  /** Канатка на Кок-Тобе. */
  /** Канатка, у которой сейчас герой. */
  cable: CableRide | null = null;
  readonly cables: readonly CableRide[] = [];
  /** Парк на Кок-Тобе: горки и колесо обозрения. */
  readonly fair: Fairground | null = null;
  /** Серия трюков и закись азота. */
  stunts: Stunts | null = null;
  /** Игрок держит гудок. */
  horn = false;
  /** Фары: 0 сами по темноте, 1 дальний, 2 выключены. */
  beam: 0 | 1 | 2 = 0;
  /** Чем герой едет в режиме cabin: место, курс, прошлое место. */
  get seat(): { pose: { x: number; y: number; z: number; yaw: number }; prev: { x: number; y: number; z: number } } { return this.fair?.on ? this.fair : this.cable!; }
  mode: Mode = 'car';
  /** Режим ride: в чьей машине едем и на каком месте. */
  host: Friend | null = null;
  pew = 0;
  /** Высадили без нашей просьбы: друг вышел, ушёл или место занято. Интерфейс читает и сбрасывает. */
  dropped = false;
  /** Самолёт и парашют есть там, где есть земля всего города. */
  readonly plane: Plane | null = null;
  readonly chute: Chute | null = null;
  readonly air: Surroundings | null = null;
  /** Игрок идёт пешком. */
  get onFoot(): boolean { return this.mode === 'foot'; }
  set onFoot(v: boolean) { this.mode = v ? 'foot' : 'car'; }
  get inCar(): boolean { return this.mode === 'car'; }
  /** В самолёте никого, а он ещё летит. */
  ghost = false;
  private ghostTime = 0;
  /** Самолёт сам разворачивается от края карты. */
  turningBack = false;
  /** Откуда смотрит камера. Заполняет игра. */
  readonly eye: Viewer = { x: 0, z: 0, dx: 0, dz: 1 };
  /** По 7 чисел на предмет: позиция и кватернион, прошлый и текущий шаг. */
  readonly propPrev: Float32Array;
  readonly propCurr: Float32Array;
  private readonly pose: Pose = { x: 0, y: 0, z: 0, yaw: 0 };
  private readonly v = { x: 0, y: 0, z: 0 };
  private readonly q = { x: 0, y: 0, z: 0, w: 1 };
  private readonly parked: DriveInput = { ...emptyInput(), handbrake: true };
  private readonly still: WalkInput = emptyWalk();
  /** Ждём, пока машина остановится, чтобы выйти. */
  private leaving = 0;
  private carAsleep = false;

  constructor(model: TestgroundModel | City, seed = 1) {
    this.model = model;
    this.physics = createPhysics(model);
    const start = model.kind === 'city' ? model.start : model.spawn;
    this.physics.stream(start.x, start.z);
    // Первый шаг строит структуры для лучей подвески.
    this.physics.world.step();
    this.car = new Car(this.physics, start, CONFIG.cars.oldSedan);
    this.walker = new Walker(this.physics);
    this.felled = new Felled(this.physics, this.car);
    this.friends = new Friends(this.physics);
    if (model.kind === 'city' && model.files.land) {
      this.air = new Surroundings(model);
      this.plane = new Plane(this.air); this.chute = new Chute(this.air);
      this.parkPlane();
      this.heli = new Heli({ ground: (x, z) => this.air!.ground(x, z), roof: (x, z) => this.air!.roof(x, z), tree: (x, z) => this.air!.tree(x, z), floor: (x, z, y) => this.floorAt(x, z, y) });
      this.heliBody = this.hollow();
      this.parkHeli();
      this.cables = model.landmarks!.ways.map((w) => new CableRide(w)); this.cable = this.cables[0]!; const { park } = model.landmarks!; this.fair = new Fairground(park.track, park.wheel); this.view = viewFloor((x, z) => model.heightAt(x, z));
      this.race = new Race(new Track(model.files.land.gorge), this.car);
    }
    if (model.kind === 'city') { this.parkedCars = new Parked(this.physics, model); this.parkedCars.clear(start.x, start.z, 5); }
    if (model.kind === 'city' && model.net) {
      const height = (x: number, z: number, y?: number) => model.heightAt(x, z, y);
      this.traffic = new Traffic(model.net, height, seed);
      this.traffic.levels = model.decks;
      this.traffic.guests = this.friends.obstacles;
      this.people = new People(model.net, this.traffic, height, KERB, seed + 7);
      this.bodies = new TrafficBodies(this.physics, this.traffic);
      this.eye.x = start.x; this.eye.z = start.z;
      this.eye.dx = Math.sin(start.yaw); this.eye.dz = Math.cos(start.yaw);
      this.sense();
      this.traffic.fill(this.eye, 22);
      this.people.fill(this.eye);
      const { wallet } = this, router = new Router(model.files.index.graph, model.streets, STREET_CELL);
      this.career = new Career(wallet, this.car); this.stunts = new Stunts(this.car, wallet, this.traffic.cars, router);
      this.trials = new Trials(model, router, this.car, this.stunts, wallet, this.driver);
      this.driver.gift = () => this.career!.gift();
      this.rally = new Rally(this.friends, router, this.car, (x, z, yaw) => model.roadAt(x, z, yaw));
      this.quests = new Quests(this.car, wallet, this.rally, this.stunts, this.trials, this.driver);
      this.apples = new Apples((x, z, roof) => Math.max(roof ? this.air!.deck(x, z) : -Infinity, model.inside(x, z) ? model.topAt(x, z) : model.heightAt(x, z)), wallet, this.driver);
      this.career.golden = () => this.apples!.done;
      this.guide = new Guide(router, this.car, this.race?.start ?? start);
      this.police = new Police(model, this.physics, router, this.traffic, this.people, this.bodies, this.parkedCars!, this.car, wallet, seed);
      this.theft = new Theft(this.physics, this.car, this.traffic, this.parkedCars!, this.people, this.career, this.police);
      this.missions = new Missions(model, this.physics, router, this.traffic, this.parkedCars!, this.car, this.stunts, wallet, this.driver, this.police, this.theft, this.friends);
      this.calls = new Calls(model, router, this.car, this.friends, wallet, this.driver);
      if (this.plane) this.tour = new Tour(model.files.land!.info.airfield.start);
      if (this.air) this.airlift = new Airlift(this.air, router, seed);
    }
    this.propPrev = new Float32Array(model.props.length * 7);
    this.propCurr = new Float32Array(model.props.length * 7);
    this.readProps();
    this.propPrev.set(this.propCurr);
  }

  private readonly held: DriveInput = emptyInput();
  /** На старте гонки машина стоит, что бы ни нажимал игрок. */
  private steered(input: DriveInput): DriveInput {
    const { race, rally, missions } = this;
    if (race?.phase !== 'count' && !rally?.held && !missions?.held) return input;
    Object.assign(this.held, input);
    if (missions?.held) missions.hold(this.held); else if (rally?.held) rally.hold(this.held); else race!.hold(this.held);
    return this.held;
  }

  /** Стоим и ждём: земля под ногами ещё грузится. */
  waiting = false;
  /** Игрока вернули с края карты. Интерфейс читает и сбрасывает. */
  leftMap = false;
  /** Машину или героя достали из озера: игра говорит об этом. */
  soaked = false;
  private sunk = 0;
  private readonly ray = new RAPIER.Ray({ x: 0, y: 0, z: 0 }, { x: 0, y: 0, z: 1 });

  /** Где сейчас игрок. */
  get player(): { x: number; y: number; z: number } { return this.mode === 'car' ? this.car.pos : this.mode === 'foot' ? this.walker.pos : this.mode === 'plane' ? this.plane!.pos : this.mode === 'heli' ? this.heli!.pos : this.mode === 'cabin' ? this.seat.pose : this.mode === 'ride' ? this.host!.car.pos : this.chute!.pos; }
  /** Высота над землёй: на земле ноль. */
  get height(): number { return this.mode === 'plane' ? this.plane!.height : this.mode === 'heli' ? this.heli!.height : this.mode === 'fall' ? this.chute!.height : 0; }
  /** Самолёт или вертолёт, которым сейчас управляет игрок. */
  get craft(): Plane | Heli | null { return this.mode === 'plane' ? this.plane : this.mode === 'heli' ? this.heli : null; }
  /** Живёт ли улица под игроком: в полёте машин и людей внизу не видно. */
  private lively = true;

  step(input: DriveInput, walk: WalkInput = this.still, fly: FlyInput = this.idle): void {
    const dt = CONFIG.sim.step;
    const { car, walker, traffic, people, bodies, mode } = this;
    const p = this.player, aloft = mode === 'plane' || mode === 'heli' || mode === 'fall', high = this.height;
    const street = high < (mode === 'fall' ? CONFIG.region.street : CONFIG.plane.street);
    if (this.model.kind === 'city') {
      // Парашютист долетит до земли через считаные секунды: подробная карта готовится заранее.
      if (street || (mode === 'fall' && high < CONFIG.chute.prepare)) this.model.update(p.x, p.z, dt); else this.model.nextBlock(p.x, p.z);
      if (!aloft || high < 90) this.physics.stream(p.x, p.z);
      const vel = this.onFoot ? walker.vel : car.vel;
      this.waiting = !aloft && mode !== 'cabin' && mode !== 'ride' && !this.physics.solid(p.x + vel.x * 0.1, p.z + vel.z * 0.1);
      if (this.waiting) return;
    }
    this.clock.update(dt);
    this.parkFar();
    this.eye.x = p.x; this.eye.z = p.z;
    if (street) this.parkedCars?.before(dt, this.eye);
    if (traffic && people && bodies) {
      this.parkedCars!.report(traffic.wrecks); this.theft?.report();
      const night = this.clock.night;
      const k = this.density, race = this.rally?.on ?? false;
      traffic.target = race ? 0 : Math.round(k * (this.missions?.crowd ?? 1) * (CONFIG.traffic.day + (CONFIG.traffic.night - CONFIG.traffic.day) * night));
      people.target = Math.round(k * (race ? CONFIG.rally.people : 1) * (CONFIG.people.day + (CONFIG.people.night - CONFIG.people.day) * night));
      this.sense();
      if (street) {
        if (!this.lively) { traffic.fill(this.eye, 0); people.fill(this.eye); }
        traffic.update(dt, this.eye);
        people.update(dt, this.eye, traffic.obstacles[0]!, traffic.obstacles[2]!);
        bodies.before(dt, this.eye);
      }
      this.lively = street;
    }
    if (this.leaving > 0) {
      this.leaving -= dt;
      this.parked.brake = car.reversing ? 0 : 1; this.parked.throttle = car.reversing ? 1 : 0;
      this.parked.handbrake = car.speed < 3;
      car.update(this.parked, dt);
      if (car.speed < 1) { this.leaving = 0; this.stepOut(); }
    } else {
      this.parked.brake = this.parked.throttle = 0; this.parked.handbrake = true;
      if (!this.carAsleep) car.update(this.inCar && !((this.theft?.starting ?? 0) > 0) ? this.steered(input) : this.parked, dt);
    }
    if (this.stunts) this.stunts.step(input.boost ?? false, this.theft?.hot ? 0 : this.career!.tune[this.career!.current].nitro, this.inCar && this.leaving <= 0, !(this.race?.on ?? false) && !(this.rally?.on ?? false));
    this.horn = (input.horn ?? false) && this.inCar;
    if (this.horn && street) people?.hear(car.pos.x, car.pos.z, Math.sin(car.yaw), Math.cos(car.yaw));
    if (mode === 'foot') this.stroll(walk, dt);
    else if (mode === 'plane') this.pilot(fly, dt);
    else if (mode === 'heli') this.hover(fly, dt);
    else if (mode === 'fall') this.parachute(walk, dt);
    this.rideCable(); this.rideFair(walk.z);
    if (this.ghost) this.adrift(dt);
    this.ground(mode === 'heli', dt);
    this.patrol(p);
    this.theft?.before(p.x, p.z); this.missions?.before(p.x, p.z);
    this.weather.update(dt); this.road();
    this.friends.step(p.x, p.z, car.pos);
    if (mode === 'ride') this.rideAlong();
    this.felled.before(dt);
    if (this.felled.list.length) this.felled.tidy(p.x, p.z);
    this.physics.world.step();
    if (!this.carAsleep) car.afterStep();
    this.police?.after(); this.theft?.after();
    if (street) { bodies?.after(dt); this.parkedCars?.after(); }
    this.missions?.after(this);
    this.calls?.step(this, (this.missions?.on ?? false) || (this.rally?.on ?? false) || (this.race?.on ?? false));
    this.race?.step(this.inCar && this.leaving <= 0, !(this.police?.chasing ?? false));
    this.rally?.step(this.inCar && this.leaving <= 0);
    this.trials?.step(this.inCar && this.leaving <= 0 && !(this.race?.on ?? false) && !(this.rally?.on ?? false) && !(this.missions?.on ?? false));
    this.errands();
    // Идём или едем: смотрим, что за место рядом. С воздуха город не открывается.
    this.quests?.step(this.inCar && this.leaving <= 0 && !this.rally?.held, this.inCar || this.onFoot || mode === 'ride', this.clock.night, p.x, p.z);
    if (mode === 'foot' || mode === 'car' || mode === 'heli') this.apples?.step(p.x, p.y, p.z, !this.onFoot || this.walker.mount !== 0);
    this.propPrev.set(this.propCurr);
    this.readProps();
    if (aloft || mode === 'cabin' || mode === 'ride') return;
    if (this.outside(p.x, p.z)) { this.leftMap = true; this.recover(); }
    else if (p.y < this.model.heightAt(p.x, p.z, p.y) - 6) this.recover();
    else this.wade(p, dt);
  }

  // ── Гонка, штрафы, задания ──
  /** Время года: сцепление, скорость потока, у патруля то же, что у нас. */
  season: Season = 'summer';
  setSeason(s: Season): void {
    this.season = this.weather.season = s;
    this.road();
  }
  readonly weather = new Weather();
  /** Скользкость и скорость потока зависят от времени года и дождя. */
  private road(): void {
    const { grip, pace } = this.weather;
    this.car.hold = grip;
    if (this.police) this.police.car.hold = grip;
    if (this.traffic) this.traffic.pace = pace;
  }
  /** Без штрафов: так выбрано в меню. */
  lawless = false;
  /** Угнанная машина, заезд или погоня: сейчас не до новых дел. */
  get busy(): boolean { return this.theft?.hot != null || (this.race?.on ?? false) || (this.race?.ready ?? false) || (this.rally?.on ?? false) || (this.missions?.on ?? false) || (this.police?.chasing ?? false); }
  private patrol(p: { x: number; z: number }): void {
    const { police, car, walker, race, model } = this;
    if (!police) return;
    const aloft = this.craft !== null || this.mode === 'fall' || this.mode === 'cabin' || this.mode === 'ride';
    police.step(this.inCar && !this.lawless && (this.missions?.lawful ?? true) && !(race?.on ?? false) && !(this.rally?.on ?? false) && (model as City).inside(p.x, p.z), p.x, p.z, this.inCar ? car.speed : Math.hypot(walker.vel.x, walker.vel.z), aloft, this.eye);
  }
  private errands(): void {
    const { guide, wallet, tour, plane, race } = this;
    guide?.step(this.inCar);
    if (tour && plane) { tour.step(plane, this.mode === 'plane'); if (tour.result?.pay) { wallet.earn(tour.result.pay); tour.result = { pay: 0 }; this.tourPaid = true; } }
    if (this.airlift && this.heli) {
      const { pos } = this.heli, p = this.player, sum = this.airlift.step(this.heli, this.mode === 'heli', Math.hypot(pos.x - p.x, pos.z - p.z), CONFIG.sim.step);
      if (sum > 0) wallet.earn(sum);
    }
    const { rally } = this;
    if (rally && !rally.paid && rally.prize) { rally.paid = true; wallet.earn(rally.prize); if (rally.alone && rally.medal < 3) this.driver.add(CONFIG.driver.medal[rally.medal]!); }
    if (race?.result && !race.result.paid) { race.result.paid = true; wallet.earn(race.result.prize); if (race.result.medal < 3) this.driver.add(CONFIG.driver.medal[race.result.medal]!); }
    const prize = this.stunts?.prize ?? null;
    if (prize && prize !== this.counted) this.driver.add(prize.total / CONFIG.stunts.xp);
    this.counted = prize;
    if (this.police?.event === 'lost' && !this.slipped) this.driver.add(CONFIG.driver.escape);
    this.slipped = this.police?.event === 'lost';
  }
  private counted: unknown = null;
  private slipped = false;
  /** За что только что заплатили. Интерфейс читает и сбрасывает. */
  tourPaid = false;
  /** Можно ли сейчас торговаться в автосалоне. */
  atShop(): boolean {
    const { career, car, walker } = this;
    if (!career || this.theft?.hot || this.police?.chasing) return false;
    return this.inCar ? car.speed < 1.2 && career.near(car.pos.x, car.pos.z) : this.onFoot && career.near(walker.pos.x, walker.pos.z) && career.near(car.pos.x, car.pos.z);
  }
  /** Вести к месту из меню. */
  lead(place: Place): boolean { return this.guide?.lead(place) ?? false; }

  // ── Канатка и смотровая ──
  /** Высота пола смотровой. */
  private view = 0;
  private rideCable(): void {
    const { walker, cables } = this;
    if (this.cable && this.cable.from < 0) for (const c of cables) if (c.far(walker.pos) < this.cable.far(walker.pos)) this.cable = c;
    const { cable } = this;
    if (!cable) return;
    for (const c of cables) if (c !== cable) c.step();
    const k = cable.from, queued = cable.waiting;
    if (queued && (!this.onFoot || cable.station(walker.pos) !== k)) cable.cancel();
    const there = cable.step();
    if (queued && cable.from >= 0 && !cable.waiting) { this.mode = 'cabin'; walker.leave(); }
    if (there) this.alight(1 - k);
  }
  /** Выйти на платформу станции. */
  private alight(k: number): void {
    const { cable, walker, pose } = this;
    cable!.platform(k, pose);
    this.physics.stream(pose.x, pose.z); this.physics.world.step();
    cable!.cancel(); this.mode = 'foot'; this.arrived = k;
    walker.place(pose.x, pose.y + 0.05, pose.z, pose.yaw);
  }
  /** Горки и колесо. push: вперёд отпускает тормоз, назад тормозит. */
  private rideFair(push: number): void {
    const { fair, walker, pose } = this;
    if (!fair) return;
    if (fair.waiting && (!this.onFoot || fair.near(walker.pos) !== 'wheel')) fair.waiting = false;
    const queued = fair.waiting, over = fair.step(this.mode === 'cabin' ? push : 0);
    if (queued && fair.on) { this.mode = 'cabin'; walker.leave(); }
    if (!over || !fair.on) return;
    const what = fair.on;
    fair.exit(what, pose); fair.cancel(); fair.done = what;
    this.physics.stream(pose.x, pose.z); this.physics.world.step();
    this.mode = 'foot'; walker.place(pose.x, pose.y + 0.05, pose.z, pose.yaw);
  }
  /** Приехали на станцию: 1 верхняя, 0 нижняя. Интерфейс читает и ставит −1. */
  arrived = -1;
  /** Герой стоит на помосте для прыжка. */
  atEdge(): boolean {
    if (!this.cable || !this.onFoot) return false;
    const { pos } = this.walker, s = Math.sin(VIEW.jump), c = Math.cos(VIEW.jump), dx = pos.x - VIEW.x, dz = pos.z - VIEW.z, v = dx * s + dz * c;
    return v > VIEW.r - 1 && v < VIEW.r + VIEW.reach + 1 && Math.abs(dx * c - dz * s) < 2.4 && Math.abs(pos.y - this.view) < 1.5;
  }
  private leap(): DoorResult {
    const s = Math.sin(VIEW.jump), c = Math.cos(VIEW.jump), d = VIEW.r + VIEW.reach + 1;
    this.mode = 'fall'; this.walker.leave();
    this.chute!.soar(VIEW.x + s * d, this.view + 0.6, VIEW.z + c * d, VIEW.jump);
    return 'soar';
  }

  // ── Полёт ──
  private readonly idle: FlyInput = emptyFly();
  private readonly helm: FlyInput = emptyFly();
  private readonly dive: DiveInput = { x: 0, z: 0, yaw: 0 };

  private parkPlane(): void {
    const { plane, model } = this;
    if (!plane || model.kind !== 'city') return;
    const s = model.files.land!.info.airfield.start;
    plane.place(s.x, s.z, s.yaw);
    this.ghost = false;
  }

  private pilot(fly: FlyInput, dt: number): void {
    const plane = this.plane!, { helm } = this, home = this.edge(plane);
    if (this.turningBack && !plane.onGround && !plane.crashed) {
      const mode = plane.mode;
      helm.lever = fly.lever; helm.pitch = Math.max(0.15, fly.pitch); helm.roll = clamp(home * 1.6, -1, 1); helm.yaw = 0; helm.stop = false;
      plane.mode = 'arcade'; plane.step(helm, dt); plane.mode = mode;
    } else plane.step(fly, dt);
  }
  /** У края карты машина сама ложится на обратный курс: дальше только нарисованные горы. Возвращает, насколько надо повернуть. */
  private edge(craft: Plane | Heli): number {
    const { info } = (this.model as City).files.land!, { pos } = craft;
    const cx = (info.x0 + info.x1) / 2, cz = (info.z0 + info.z1) / 2, edge = Math.min(pos.x - info.x0, info.x1 - pos.x, pos.z - info.z0, info.z1 - pos.z), home = wrapAngle(Math.atan2(cx - pos.x, cz - pos.z) - craft.yaw);
    if (edge < 700) this.turningBack = true; else if (edge > 1100 || Math.abs(home) < 0.5) this.turningBack = false;
    return home;
  }

  private parachute(walk: WalkInput, dt: number): void {
    const chute = this.chute!, { dive, walker, model } = this;
    dive.x = walk.x; dive.z = walk.z; dive.yaw = walk.yaw;
    chute.step(dive, dt);
    if (!chute.landed) return;
    const { x, z } = chute.pos, fast = chute.landed, vx = chute.vel.x, vz = chute.vel.z;
    this.mode = 'foot';
    this.physics.stream(x, z);
    walker.place(x, model.heightAt(x, z) + KERB + 0.05, z, chute.yaw);
    walker.vel.x = vx * 0.5; walker.vel.z = vz * 0.5;
    if (fast > CONFIG.chute.hard) walker.tumble(chute.yaw, fast);
    // Своя машина уже ждёт на ближайшей дороге.
    this.touchdown = true;
    if (!this.outside(x, z) && this.carDistance() > 70) this.recover();
  }
  /** Парашютист только что приземлился. Интерфейс читает и сбрасывает. */
  touchdown = false;

  /** Покинутый самолёт летит сам, пока не упадёт или не скроется, а потом снова стоит на полосе. */
  private adrift(dt: number): void {
    const plane = this.plane!, p = this.player, d = Math.hypot(plane.pos.x - p.x, plane.pos.z - p.z), { land } = (this.model as City).files;
    plane.drift(dt);
    this.ghostTime += dt;
    if (d > 6000 || !land!.inside(plane.pos.x, plane.pos.z, 300) || (this.ghostTime > 45 && (d > 1500 || plane.crashed || plane.speed < 1))) this.parkPlane();
  }

  /** Пересесть в самолёт на полосе. Город внизу уже в памяти, поэтому ждать нечего. */
  toPlane(): boolean {
    if (!this.plane) return false;
    this.leaving = 0; this.cable?.cancel(); this.fair?.cancel(); this.race?.stop(); this.guide?.stop();
    if (this.onFoot) this.walker.leave();
    this.parkPlane();
    this.mode = 'plane';
    return true;
  }

  /** Самолёт сразу в полёте: место, курс, высота над землёй и скорость. */
  toSky(x: number, z: number, yaw: number, above: number, speed: number): boolean {
    if (!this.toPlane()) return false;
    const p = this.plane!;
    Object.assign(p, { onGround: false, throttle: 0.8, rpm: 0.8, gearDown: false, gear: 0, flaps: 0, flapsAt: 0 });
    Object.assign(p.pos, { x, y: this.model.heightAt(x, z) + above, z }); Object.assign(p.prev, p.pos);
    Object.assign(p.rot, { x: 0, y: Math.sin(yaw / 2), z: 0, w: Math.cos(yaw / 2) });
    Object.assign(p.vel, { x: Math.sin(yaw) * speed, y: 0, z: Math.cos(yaw) * speed });
    return true;
  }

  /** От героя до двери самолёта. */
  planeDistance(): number { const { plane, walker } = this; return plane && !this.ghost ? Math.max(0, Math.hypot(plane.pos.x - walker.pos.x, plane.pos.z - walker.pos.z) - 1.5) : Infinity; }

  private leavePlane(): DoorResult {
    const plane = this.plane!, { chute, walker, model } = this, { pos, vel, left } = plane;
    const x = pos.x + left.x * 1.7, y = pos.y - 0.4 + left.y * 1.7, z = pos.z + left.z * 1.7;
    if (plane.onGround || plane.crashed) {
      if (plane.speed > 2.5) return 'rolling';
      this.mode = 'foot';
      this.physics.stream(x, z);
      this.physics.world.step();
      walker.place(x, model.heightAt(x, z) + KERB, z, plane.yaw);
      return 'climbOut';
    }
    if (plane.height < CONFIG.chute.least) return 'low';
    this.mode = 'fall';
    chute!.start(x, y, z, vel.x + left.x * 2.5, vel.y, vel.z + left.z * 2.5, plane.yaw);
    this.ghost = true; this.ghostTime = 0;
    return 'jump';
  }

  // ── Вертолёт ──
  heli: Heli | null = null;
  /** Стоящий вертолёт нельзя пройти насквозь. */
  private heliBody: RAPIER.RigidBody | null = null;
  private hollow(): RAPIER.RigidBody {
    const { world } = this.physics, body = world.createRigidBody(RAPIER.RigidBodyDesc.kinematicPositionBased());
    for (const [hx, hy, hz, y, z] of [[0.8, 1.15, 1.9, -0.2, 0.4], [0.25, 0.3, 2.5, 0.5, -4]] as const) world.createCollider(RAPIER.ColliderDesc.cuboid(hx, hy, hz).setTranslation(0, y, z).setCollisionGroups(THINGS).setFriction(0.2), body);
    body.setEnabled(false);
    return body;
  }

  private parkHeli(): void {
    const { heli, model } = this, { pad } = CONFIG.heli;
    if (!heli || model.kind !== 'city') return;
    heli.place(pad.x, pad.z, pad.yaw);
    this.heliTime = 0;
  }
  private heliTime = 0;

  /** Земля или плоская крыша под точкой на высоте y. */
  private floorAt(x: number, z: number, y: number): number {
    const model = this.model as City, h = model.heightAt(x, z, y), g = y - h < 5 ? this.groundAt(x, z, y) : h + KERB, deck = y > h + 1 ? this.air!.deck(x, z) : -Infinity;
    return y > deck - 0.9 && deck > g ? deck : g;
  }

  private hover(fly: FlyInput, dt: number): void {
    const heli = this.heli!, { helm } = this, home = this.edge(heli);
    heli.running = !heli.crashed;
    if (this.turningBack && !heli.onGround && !heli.crashed) {
      helm.lever = Math.max(0, fly.lever); helm.pitch = Math.abs(home) < 1 ? -0.8 : 0; helm.roll = 0; helm.yaw = clamp(home * 1.6, -1, 1); helm.stop = false;
      heli.step(helm, dt);
    } else heli.step(fly, dt);
  }

  /** Вертолёт на земле: винт останавливается, поток и прохожие его обходят. */
  private ground(mine: boolean, dt: number): void {
    const { heli, heliBody: body, traffic, people, car } = this;
    if (!heli || !body) return;
    const { pos } = heli, p = this.player, d = mine ? 0 : Math.hypot(pos.x - p.x, pos.z - p.z);
    if (!mine) {
      if (!heli.onGround || heli.rpm > 0 || heli.crashed) heli.drift(dt);
      // Брошенные обломки убираются, новая машина ждёт на площадке.
      if (heli.crashed && ((this.heliTime += dt) > 40 || d > 500)) this.parkHeli();
    }
    const low = d < 300 && heli.gap < 3, solid = low && !mine && heli.onGround;
    if (body.isEnabled() !== solid) {
      body.setEnabled(solid);
      if (solid) { body.setTranslation(pos, false); body.setRotation(heli.rot, false); }
    }
    const o = traffic?.obstacles[traffic.obstacles.length - 1];
    if (o) { o.on = low && heli.height < 3; o.x = pos.x; o.z = pos.z; o.yaw = heli.yaw; o.hx = 1.2; o.hz = 3.2; o.vx = heli.vel.x; o.vz = heli.vel.z; }
    if (low && heli.height < 3) people?.makeRoom(pos.x, pos.z, 2.8);
    // Крыши машин под полозьями.
    heli.prop = -Infinity;
    if (!mine || heli.height > 6) return;
    const under = (x: number, z: number, y: number, tall: number): void => { if (Math.abs(x - pos.x) < 2.4 && Math.abs(z - pos.z) < 2.4 && pos.y - CONFIG.heli.skid > y + tall - 0.7) heli.prop = Math.max(heli.prop, y + tall); };
    under(car.pos.x, car.pos.z, this.model.heightAt(car.pos.x, car.pos.z, car.pos.y), car.spec.roof);
    if (traffic) for (const c of traffic.cars) if (c.on) under(c.x, c.z, c.y, CONFIG.traffic.kinds[c.kind]!.height);
  }

  /** Пересесть в вертолёт на площадке. */
  toHeli(): boolean {
    if (!this.heli) return false;
    this.leaving = 0; this.cable?.cancel(); this.fair?.cancel(); this.race?.stop(); this.guide?.stop();
    if (this.onFoot) this.walker.leave();
    this.parkHeli();
    this.mode = 'heli'; this.heli.running = true;
    return true;
  }
  /** От героя до борта вертолёта. На крышу с земли не дотянуться. */
  heliDistance(): number { const { heli, walker } = this; return heli && heli.onGround && Math.abs(heli.pos.y - CONFIG.heli.skid - walker.pos.y) < 2.5 ? Math.max(0, Math.hypot(heli.pos.x - walker.pos.x, heli.pos.z - walker.pos.z) - 1.7) : Infinity; }

  private leaveHeli(): DoorResult {
    const heli = this.heli!, { chute, walker } = this, { pos, vel, left } = heli;
    if (heli.onGround || heli.crashed) {
      if (heli.speed > 2.5) return 'rolling';
      this.physics.stream(pos.x, pos.z);
      this.physics.world.step();
      // Лётчик сидит справа. Если там край крыши или стена, выходит через другую дверь.
      const base = pos.y - (heli.crashed ? 0.95 : CONFIG.heli.skid);
      for (const [side, along] of [[-1.65, 0.6], [1.65, 0.6], [-1.65, -1], [1.65, -1], [0, 3.4]] as const) {
        const x = pos.x + left.x * side + heli.fwd.x * along, z = pos.z + left.z * side + heli.fwd.z * along, y = this.floorAt(x, z, base + 0.5);
        if (Math.abs(y - base) > 1.2 || !walker.fits(x, y, z, this.heliBody!)) continue;
        this.mode = 'foot';
        walker.place(x, y + 0.03, z, heli.yaw + (side < 0 ? -0.6 : 0.6));
        return 'climbOut';
      }
      return 'blocked';
    }
    if (heli.height < CONFIG.chute.least) return 'low';
    this.mode = 'fall';
    chute!.start(pos.x - left.x * 1.7, pos.y - 0.6, pos.z - left.z * 1.7, vel.x - left.x * 2.5, Math.min(0, vel.y) - 2, vel.z - left.z * 2.5, heli.yaw);
    this.heliTime = 0;
    return 'jump';
  }

  private outside(x: number, z: number): boolean {
    const { model } = this, b = model.bounds;
    // Пешком можно ходить и за подробной картой: туда долетают на самолёте.
    if (this.onFoot && model.kind === 'city' && model.files.land && model.files.land.inside(x, z, 300)) return false;
    if (model.kind === 'city') return !model.roams(x, z);
    return x < b.x0 || x > b.x1 || z < b.z0 || z > b.z1;
  }

  private stroll(walk: WalkInput, dt: number): void {
    const { walker, car, traffic, people } = this;
    if (walker.mount) this.terrain();
    walker.update(walk, dt);
    if (walker.spilled) { walker.spilled = false; this.lay(walker.cycle.kind, true); }
    people?.makeRoom(walker.pos.x, walker.pos.z, 0.55);
    if (!traffic) return;
    for (const c of traffic.cars) if (c.on && Math.abs(c.x - walker.pos.x) < 5 && Math.abs(c.z - walker.pos.z) < 5) walker.bump(c.x, c.z, c.yaw, c.wide, c.half, Math.sin(c.yaw) * c.v, Math.cos(c.yaw) * c.v);
    if (car.speed > 1) walker.bump(car.pos.x, car.pos.z, car.yaw, car.spec.halfSize.x, car.spec.halfSize.z, car.vel.x, car.vel.z);
  }

  // ── Велосипед и самокат ──
  /** Где герой оставил своё: kind 0 — нигде. lying — брошено на бок. */
  readonly cycle = { kind: 0 as 0 | CycleKind, x: 0, y: 0, z: 0, yaw: 0, lying: false };
  private look = 0;
  /** Подъём и трава под колёсами: пять раз в секунду хватает. */
  private terrain(): void {
    if (this.look-- > 0) return;
    this.look = 11;
    const { walker: w } = this, s = Math.sin(w.yaw) * 1.2, c = Math.cos(w.yaw) * 1.2, { x, y, z } = w.pos, rise = (this.groundAt(x + s, z + c, y + 0.5) - this.groundAt(x - s, z - c, y + 0.5)) / 2.4;
    w.slope = Math.max(-0.45, Math.min(0.45, rise));
    const { ray } = this; ray.origin.x = x; ray.origin.y = y + 0.6; ray.origin.z = z; ray.dir.x = ray.dir.z = 0; ray.dir.y = -1;
    const hit = this.physics.world.castRay(ray, 1.5, false, undefined, WHEEL_RAY), kind = hit ? this.physics.surfaceOf(hit.collider, x, z) : 'asphalt';
    w.loose = kind !== 'asphalt' && kind !== 'paving';
  }
  private lay(kind: CycleKind, lying: boolean): void { const { cycle: c, walker: { pos, yaw } } = this; c.kind = kind; c.x = pos.x; c.y = pos.y; c.z = pos.z; c.yaw = yaw; c.lying = lying; }
  /** Что на двух колёсах можно взять рядом: своё оставленное или со стойки проката. 0 — ничего. */
  cycleNear(): 0 | CycleKind {
    if (!this.onFoot || this.walker.mount) return 0;
    const { pos } = this.walker, { cycle: c } = this, R = CONFIG.cycle.reach;
    if (c.kind && Math.hypot(c.x - pos.x, c.z - pos.z) < R && Math.abs(c.y - pos.y) < 2) return c.kind;
    return this.model.kind === 'city' ? (this.model as City).rental(pos.x, pos.z, R + 0.8) : 0;
  }
  /** Сесть. Прежний, оставленный где-то, возвращается в прокат. */
  mount(kind: CycleKind): boolean {
    const { walker: w, cycle: c } = this;
    if (!this.onFoot || w.down > 0) return false;
    if (w.mount) { w.ride(kind); return true; }
    // Своё поднимаем там, где оно стоит, если туда можно встать.
    if (c.kind === kind && Math.hypot(c.x - w.pos.x, c.z - w.pos.z) < CONFIG.cycle.reach) w.yaw = c.yaw;
    c.kind = 0; this.look = 0; w.ride(kind);
    return true;
  }
  /** Слезть: едет дольше секунды — сначала тормозит сам герой, поэтому с ходу не спрыгивают. */
  dismount(): boolean {
    const { walker: w } = this, { pos, yaw } = w, kind = w.mount;
    if (!kind || Math.abs(w.cycle.v) > 4) return false;
    this.lay(kind, false);
    for (const side of [0.6, -0.6]) {
      const x = pos.x + Math.cos(yaw) * side, z = pos.z - Math.sin(yaw) * side, y = this.groundAt(x, z, pos.y + 0.5);
      if (Math.abs(y - pos.y) < 0.6 && w.fits(x, y, z, this.car.body)) { w.place(x, y + 0.03, z, yaw); return true; }
    }
    w.mount = 0; w.vel.x = w.vel.z = 0;
    return true;
  }

  /** Поток и прохожие узнают, где игрок и его машина. */
  private sense(): void {
    const { car, walker, traffic } = this;
    if (!traffic) return;
    const a = traffic.obstacles[0]!, b = traffic.obstacles[1]!;
    a.on = true; a.x = car.pos.x; a.y = car.pos.y; a.z = car.pos.z; a.yaw = car.yaw; a.hx = car.spec.halfSize.x; a.hz = car.spec.halfSize.z;
    a.vx = this.carAsleep ? 0 : car.vel.x; a.vz = this.carAsleep ? 0 : car.vel.z;
    b.on = this.onFoot; b.x = walker.pos.x; b.y = walker.pos.y; b.z = walker.pos.z; b.vx = walker.vel.x; b.vz = walker.vel.z; b.hz = walker.down > 0 || walker.mount ? 0.9 : 0.3; b.yaw = walker.yaw;
  }

  /** Далеко от игрока земли в физике нет: оставленная машина замирает и не проваливается. */
  private parkFar(): void {
    const { car } = this;
    const p = this.player, d = this.inCar ? 0 : Math.hypot(car.pos.x - p.x, car.pos.z - p.z);
    if (!this.carAsleep && d > 105) { this.carAsleep = true; car.body.setEnabled(false); }
    else if (this.carAsleep && d < 90 && this.physics.solid(car.pos.x, car.pos.z)) { this.carAsleep = false; car.body.setEnabled(true); }
  }

  /** E: сесть или выйти. */
  door(): DoorResult {
    const { car, walker } = this;
    if (this.waiting) return 'busy';
    if (this.mode === 'plane') return this.leavePlane();
    if (this.mode === 'heli') return this.leaveHeli();
    if (this.mode === 'fall') { if (this.chute!.opening) return 'busy'; this.chute!.pull(); return 'chute'; }
    if (this.mode === 'cabin' && this.fair?.on) { this.fair.hurry(); return 'hurry'; }
    if (this.mode === 'cabin') { this.cable!.fast = !this.cable!.fast; return 'hurry'; }
    if (this.mode === 'ride') { if (this.host!.car.speed > CONFIG.online.board) return 'ask'; return this.alongside(false) ? 'out' : 'blocked'; }
    if (this.onFoot) {
      if (walker.down > 0) return 'busy';
      if (walker.mount) return this.dismount() ? 'off' : 'blocked';
      const pal = this.pal();
      if (pal && this.ride(pal)) return 'ride';
      if (this.atEdge()) return this.leap();
      const k = this.cable && this.carDistance() > CONFIG.walker.reach ? this.cable.station(walker.pos) : -1;
      if (k >= 0) { if (this.cable!.waiting) { this.cable!.cancel(); return 'busy'; } this.cable!.call(k); return 'queue'; }
      const fun = this.carDistance() > CONFIG.walker.reach ? this.fair?.near(walker.pos) : '';
      if (fun) { const fair = this.fair!; if (fair.waiting) { fair.waiting = false; return 'busy'; } fair.board(fun); if (fun === 'coaster') { this.mode = 'cabin'; walker.leave(); return 'board'; } return 'queue'; }
      if (this.heliDistance() < CONFIG.walker.reach && this.heliDistance() < this.carDistance()) {
        if (this.heli!.crashed) this.parkHeli();
        this.mode = 'heli'; this.heli!.running = true; walker.leave();
        return 'board';
      }
      if (this.planeDistance() < CONFIG.walker.reach && this.planeDistance() < this.carDistance()) {
        if (this.plane!.crashed) this.parkPlane();
        this.mode = 'plane'; walker.leave();
        return 'board';
      }
      const what = this.reachable();
      if (what === 'own') { this.theft!.back(); this.onFoot = false; walker.leave(); return 'own'; }
      if (what === 'steal') {
        this.race?.stop();
        if (this.carAsleep) { this.carAsleep = false; car.body.setEnabled(true); }
        this.theft!.take(!this.lawless && (this.model as City).inside(walker.pos.x, walker.pos.z));
        this.onFoot = false; walker.leave();
        return 'steal';
      }
      if (what === '') { const kind = this.cycleNear(); return kind && this.mount(kind) ? 'cycle' : 'far'; }
      this.onFoot = false;
      walker.leave();
      return 'in';
    }
    if (car.speed > 1) { this.leaving = this.leaving > 0 ? 0 : 6; return this.leaving > 0 ? 'braking' : 'busy'; }
    return this.stepOut() ? 'out' : 'blocked';
  }

  /** Друг, к которому можно сесть прямо сейчас: его машина рядом, почти стоит и ближе нашей. */
  pal(): Friend | null {
    const { walker, friends } = this;
    let best = Math.min(CONFIG.walker.reach, this.carDistance()), found: Friend | null = null;
    for (const f of friends.list) {
      if (!f.on || f.away || f.mode !== CAR || f.car.speed > CONFIG.online.board) continue;
      const { pos, yaw, spec } = f.car, d = gapTo(walker.pos, pos.x, pos.z, yaw, spec.halfSize.x, spec.halfSize.z);
      if (d < best && Math.abs(pos.y - walker.pos.y) < 2.5 && friends.room(f) >= 0) { best = d; found = f; }
    }
    return found;
  }
  /** Сесть к другу. false: друг не за рулём или мест нет. */
  ride(f: Friend): boolean {
    const { friends, walker } = this, seat = f.on && !f.away && f.mode === CAR ? friends.room(f) : -1;
    if (seat < 0) return false;
    this.race?.stop(); this.leaving = 0;
    if (this.onFoot) walker.leave();
    this.host = f; this.pew = seat; this.mode = 'ride';
    return true;
  }
  /** Шаг пассажира: друг вышел или пропал — выходим и мы. */
  private rideAlong(): void {
    const { friends, traffic } = this, f = this.host!, { pos, speed } = f.car;
    // Двое сели на одно место: уступает тот, кто вошёл в игру позже.
    const clash = f.on && friends.list.some((q) => q.on && q.riding && q.state.host === f.state.j && q.state.seat === this.pew && q.state.j < friends.me);
    if (clash) this.pew = friends.room(f);
    if (!f.on || f.away || f.mode !== CAR || this.pew < 0 || this.pew >= seatsOf(f.car.spec)) { this.dropped = true; this.alongside(true); return; }
    // Поток у каждого свой: чужая для друга машина не должна проехать сквозь него.
    if (speed > 3) traffic?.clear(pos.x, pos.z, CONFIG.online.way);
  }
  /** Выйти у машины друга. sure: выйти обязательно, даже если рядом стены. */
  private alongside(sure: boolean): boolean {
    const f = this.host!, { car, body } = f, { walker, model, pose } = this;
    let done = this.stepOut(car, body, this.pew === 2 ? 1 : -1);
    if (!done && sure) { model.nearestRoadPose(car.pos.x, car.pos.z, car.yaw, pose); this.mode = 'foot'; walker.place(pose.x, pose.y + 0.05, pose.z, pose.yaw); done = true; }
    if (done) this.host = null;
    return done;
  }

  /** К какой машине герой сейчас дотянется: car — та, на которой ездил, own — своя, steal — чужая. */
  reachable(): '' | 'car' | 'own' | 'steal' {
    const { theft, walker } = this, reach = CONFIG.walker.reach, mine = this.carDistance(), home = theft?.spareGap(walker.pos) ?? Infinity;
    if (Math.min(mine, home) < reach) return home < mine ? 'own' : 'car';
    return theft && theft.look(walker.pos) < reach ? 'steal' : '';
  }

  /** От героя до борта машины, на которой он ездит. */
  carDistance(): number {
    const { car, walker } = this;
    return gapTo(walker.pos, car.pos.x, car.pos.z, car.yaw, car.spec.halfSize.x, car.spec.halfSize.z);
  }

  /** Встаёт у водительской двери, а если там стена — с другой стороны. */
  stepOut(car: Car | Puppet = this.car, body: RAPIER.RigidBody | null = this.car.body, first = 1): boolean {
    const { walker, model } = this;
    const s = Math.sin(car.yaw), c = Math.cos(car.yaw), side = (car.spec.halfSize.x + CONFIG.walker.radius + 0.22) * first, end = car.spec.halfSize.z + CONFIG.walker.radius + 0.25;
    for (const [along, left] of [[-0.15, side], [-0.15, -side], [-1.1, side], [-1.1, -side], [-end, 0], [end, 0]] as const) {
      const x = car.pos.x + s * along + c * left, z = car.pos.z + c * along - s * left;
      const y = model.heightAt(x, z, car.pos.y) + KERB + 0.03;
      if (!walker.fits(x, y, z, body ?? this.car.body)) continue;
      this.onFoot = true;
      walker.place(x, y, z, car.yaw);
      return true;
    }
    return false;
  }

  /** R: вернуть машину на дорогу. Пешком — подогнать её к игроку. */
  recover(): void {
    const { car, walker } = this;
    if (this.mode === 'plane') { this.parkPlane(); return; }
    if (this.mode === 'heli') { this.parkHeli(); this.heli!.running = true; return; }
    if (this.mode === 'fall' || this.mode === 'cabin' || this.mode === 'ride') return;
    this.leaving = 0;
    // Пешком всегда зовут свою машину.
    if (this.onFoot) this.theft?.recall();
    const p = this.player, away = this.onFoot && this.model.kind === 'city' && !this.model.inside(p.x, p.z);
    if (this.onFoot || !this.rally?.back(this.pose)) this.model.nearestRoadPose(p.x, p.z, this.onFoot ? walker.yaw : car.yaw, this.pose);
    this.traffic?.clear(this.pose.x, this.pose.z, 7);
    this.parkedCars?.clear(this.pose.x, this.pose.z, 7);
    this.people?.clear(this.pose.x, this.pose.z, 2.5);
    if (this.carAsleep) { this.carAsleep = false; car.body.setEnabled(true); }
    car.teleport(this.pose);
    this.race?.penalty();
    if (away || (this.onFoot && this.outside(p.x, p.z))) { this.stream(car.pos); this.stepOut(); }
  }

  private stream(p: { x: number; z: number }): void { this.physics.stream(p.x, p.z); }

  /** Начать заново: машина и герой на исходном месте или там, где выбрал игрок. */
  restart(at: Pose = this.model.spawn, seated = false): void {
    const { car, walker } = this;
    this.leaving = 0; this.cable?.cancel(); this.fair?.cancel(); this.race?.stop(); this.guide?.stop(); this.police?.reset(); this.tour?.stop(); this.airlift?.stop();
    if (this.rally && !this.rally.moving) this.rally.stop();
    if (this.missions && !this.missions.moving) this.missions.quit('');
    if (this.onFoot) walker.leave();
    this.mode = 'car'; this.host = null;
    this.parkPlane(); this.parkHeli(); this.theft?.reset(); this.stunts?.reset(); this.trials?.stop('');
    if (this.carAsleep) { this.carAsleep = false; car.body.setEnabled(true); }
    // Далеко от прежнего места: потоку и прохожим нужно появиться заново, а не подъезжать издалека.
    if (Math.hypot(at.x - this.eye.x, at.z - this.eye.z) > 120) this.lively = false;
    this.traffic?.clear(at.x, at.z, 7);
    this.parkedCars?.clear(at.x, at.z, 7);
    this.people?.clear(at.x, at.z, 2.5);
    car.teleport(at);
    if (!seated) this.stepOut();
  }

  /** Озеро: на мелководье вязко, на глубине машина глохнет и через пару секунд возвращается на дорогу. */
  private wade(p: { x: number; y: number; z: number }, dt: number): void {
    if (this.model.kind !== 'city') return;
    const y = this.model.lakes.surface(p.x, p.z), deep = y === y ? y - p.y : 0;
    if (!this.onFoot) { const drag = deep > 0.15 ? Math.min(3, deep * 2.2) : 0; if (drag !== this.drag) { this.drag = drag; this.car.body.setLinearDamping(drag); } }
    this.sunk = deep > (this.onFoot ? 0.6 : 0.75) ? this.sunk + dt : 0;
    if (this.sunk < (this.onFoot ? 1.2 : 2.2)) return;
    this.sunk = 0; this.soaked = true;
    if (this.drag) { this.drag = 0; this.car.body.setLinearDamping(0); }
    this.recover();
  }
  private drag = 0;

  /** Высота земли под ногами вместе с бордюром. Там, где земля ещё не построена, берётся рельеф. */
  private groundAt(x: number, z: number, y?: number): number {
    const { ray } = this, h = this.model.heightAt(x, z, y);
    ray.origin.x = x; ray.origin.y = h + 1; ray.origin.z = z;
    ray.dir.x = ray.dir.z = 0; ray.dir.y = -1;
    const hit = this.physics.world.castRay(ray, 2.2, false, undefined, WHEEL_RAY);
    // Через арык перешагивают: дно не считается.
    return hit ? Math.max(h, h + 1 - hit.timeOfImpact) : h + KERB;
  }

  /** Доля отрезка от точки до точки, свободная от стен. Нужна камере. */
  clearFraction(ax: number, ay: number, az: number, bx: number, by: number, bz: number): number {
    const { ray } = this;
    ray.origin.x = ax; ray.origin.y = ay; ray.origin.z = az;
    ray.dir.x = bx - ax; ray.dir.y = by - ay; ray.dir.z = bz - az;
    const hit = this.physics.world.castRay(ray, 1, false, RAPIER.QueryFilterFlags.EXCLUDE_DYNAMIC, CAMERA_RAY);
    return hit ? hit.timeOfImpact : 1;
  }

  resetProps(): void {
    this.model.props.forEach((p, i) => {
      const b = this.physics.props[i]!;
      b.setTranslation({ x: p.x, y: p.y + (p.kind === 'cone' ? 0.33 : 0.45), z: p.z }, false);
      b.setRotation({ x: 0, y: Math.sin(p.yaw / 2), z: 0, w: Math.cos(p.yaw / 2) }, false);
      b.setLinvel({ x: 0, y: 0, z: 0 }, false);
      b.setAngvel({ x: 0, y: 0, z: 0 }, false);
      b.sleep();
    });
    this.readProps();
    this.propPrev.set(this.propCurr);
  }

  private readProps(): void {
    const { v, q } = this;
    for (let i = 0; i < this.physics.props.length; i++) {
      const b = this.physics.props[i]!;
      b.translation(v);
      b.rotation(q);
      const o = i * 7;
      this.propCurr[o] = v.x; this.propCurr[o + 1] = v.y; this.propCurr[o + 2] = v.z;
      this.propCurr[o + 3] = q.x; this.propCurr[o + 4] = q.y; this.propCurr[o + 5] = q.z; this.propCurr[o + 6] = q.w;
    }
  }
}
