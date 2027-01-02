import type { Ride } from './ui/garage';
import { gameLink, rivalOf, share } from './ui/share';
import { isTouch, Touch } from './ui/touch';
import type { Pose } from './world/types';
import { GameAudio } from './audio/audio';
import { STATIONS } from './audio/radio';
import { CONFIG, type CarId } from './config';
import { loadAssets, View } from './render/view';
import { emptyInput, type DriveInput } from './sim/car';
import { emptyFly, type FlyInput } from './sim/plane';
import { initPhysics } from './sim/physics';
import { Simulation, type Mode } from './sim/simulation';
import { emptyWalk, type WalkInput } from './sim/walker';
import { Feel } from './ui/feel';
import { Hud, type Stats } from './ui/hud';
import { Input, type Action } from './ui/input';
import { BigMap, type Spot } from './ui/bigMap';
import { Minimap } from './ui/minimap';
import { tenge } from './sim/wallet';
import { starsFor, type Outcome, type Trial } from './sim/trials';
import { CityCalls } from './ui/cityCalls';
import { type Stagehand, Story } from './ui/story';
import { emptyDeal, Panels, type Deal } from './ui/panels';
import { ShopUi } from './ui/shop';
import { BenchView, Probe, browserName, report, verdict, type Result, type Scene } from './ui/bench';
import { probePower } from './ui/machine';
import { nameOf, Online } from './ui/online';
import { inClaude } from './ui/wire';
import { cleanName, type Friend } from './sim/friends';
import { AutoQuality, Pace, recallTier, rememberTier } from './ui/autoQuality';
import type { StartScreen } from './ui/start';
import { clearSave, loadBest, loadQuests, loadSave, restore, snapshot, writeBest, writeQuests, writeSave, type Save } from './ui/save';
import { loadSettings, saveSettings } from './ui/settings';
import { NavHud } from './ui/navHud';
import { WalletHud } from './ui/walletHud';
import { ComboHud } from './ui/comboHud';
import { loadCity, loadRegion } from './world/loader';
import { FOLDERS } from './world/folders';
import { Records } from './ui/records';
import type { Place } from './sim/guide';
import { PhotoMode } from './ui/photo';
import { TasksUi } from './ui/tasks';
import { progress } from './world/progress';
import { createTestground } from './world/testground';

const STEP = CONFIG.sim.step, R = CONFIG.render;
/** 83,46 с → «1:23,5». */
const clock = (t: number): string => `${Math.floor(t / 60)}:${String(Math.floor(t % 60)).padStart(2, '0')}`;
const MEDALS = ['Золото', 'Серебро', 'Бронза', 'Финиш'] as const;
/** Номер дня по местному времени: задания меняются в полночь. */
const today = (): number => Math.floor(Date.now() / 864e5 - new Date().getTimezoneOffset() / 1440);
const lap = (t: number, digits = 2): string => `${Math.floor(t / 60)}:${(t % 60).toFixed(digits).padStart(digits + 3, '0').replace('.', ',')}`;

export class Game {
  readonly sim: Simulation;
  readonly view: View;
  private readonly input: Input;
  private readonly hud: Hud;
  private readonly audio = new GameAudio();
  private readonly settings = loadSettings();
  private readonly stats: Stats;
  private paused = false;
  private last = 0;
  private acc = 0;
  private moved = 0;
  // Окно измерений FPS.
  private frames = 0;
  private windowStart = 0;
  private worst = 0;
  private simTime = 0;
  private inDitch = 0;
  private streetTimer = 0;
  private wasMode: Mode;
  /** Подсказки в полёте: что уже говорили в этот раз. */
  private readonly told = new Set<string>();
  private readonly wallet: WalletHud | null = null;
  private readonly nav: NavHud | null = null;
  private readonly combo: ComboHud | null = null;
  private readonly map: Minimap | null = null;
  private readonly panels: Panels;
  private readonly story: Story | null = null;
  private readonly city: CityCalls | null = null;
  private readonly shop: ShopUi | null = null;
  /** Карточка дела рядом: заезд, штраф, салон, облёт. */
  private readonly deal: Deal = emptyDeal();
  private bestSaved = 0;
  private savedVersion = 0;
  /** До какого времени висит сообщение о задании. */
  private toldUntil = 0;
  private saveTimer = 0;

  /** breathe: дать браузеру показать, что изменилось на экране. */
  static async create(host: HTMLElement, breathe: () => Promise<void>): Promise<Game> {
    // ?map=testground: испытательная площадка первого этапа.
    const testground = new URLSearchParams(location.search).get('map') === 'testground';
    const base = new URL('.', document.baseURI).href;
    const query = new URLSearchParams(location.search), save = testground || (query.has('test') && !query.has('save')) ? null : loadSave();
    const [model, assets] = await Promise.all([testground ? createTestground() : loadCity(`${base}${FOLDERS.data}/`, save), loadAssets(base), initPhysics()]);
    progress.stage('Выпускаем машины и прохожих', 0.35);
    await breathe();
    const sim = new Simulation(model);
    if (save) restore(sim, save); else if (!query.has('test')) sim.career?.begin();
    const best = save || !query.has('test') ? loadBest() : null;
    if (best && sim.race) sim.race.recall(best.best, best.medal);
    if (save || !query.has('test')) loadQuests(sim);
    sim.quests?.sync(); sim.quests?.begin(today());
    // Первые секунды: герой стоит у своей машины.
    sim.stepOut();
    progress.stage('Готовим свет и тени', 0.45);
    await breathe();
    return new Game(host, sim, await View.create(host, sim, assets), save);
  }

  private readonly was: Save | null;
  /** Видеокарта перестала отвечать: игру пора запускать заново. */
  onLost: () => void = () => {};

  private constructor(host: HTMLElement, sim: Simulation, view: View, was: Save | null) {
    this.sim = sim;
    this.view = view;
    this.was = was;
    view.onLost = () => { this.save(); this.stopped = true; this.audio.paused = true; this.audio.update(sim, 0, 0); this.onLost(); };
    this.input = new Input(host);
    this.input.onAction = (a) => this.action(a);
    this.input.onGesture = () => this.audio.unlock();
    const feel = new Feel((cue, rate) => { this.audio.menu(cue, rate); if (this.intro && cue !== 'hover') this.audio.theme(true); }, () => this.settings.clicks === 'on');
    if (isTouch()) { this.touch = new Touch(this.input, (a) => this.action(a)); }
    document.getElementById('menu-share')!.addEventListener('click', () => { void this.invite(0); });
    this.hud = new Hud(this.settings, {
      change: () => this.applySettings(),
      restart: () => this.restart(false),
      wipe: () => this.restart(true),
      plane: () => this.toPlane(),
      heli: () => this.toHeli(),
      car: (id) => this.swap(id), now: () => sim.career?.current ?? 'cab',
      places: sim.guide?.places ?? [],
      go: (i) => this.go(i),
      bench: () => { void this.bench(); },
      close: () => { this.paused = false; if (this.intro || this.probe) return; this.audio.paused = false; this.audio.unlock(); this.input.grab(); },
    });
    this.online = new Online(sim, view, this.settings, (t, ms) => this.hud.say(t, ms), (f) => { this.hud.toggleMenu(); void this.visitFriend(f); }, (course) => this.challenge(course), (f) => { this.hud.toggleMenu(); void this.boardFriend(f); });
    // Сценарии проверки и вкладки, изображающие друзей, ничего не запоминают.
    const query = new URLSearchParams(location.search), keep = (!query.has('test') || query.has('save')) && query.get('online') !== 'tabs';
    this.records = new Records(sim, this.settings, keep); this.online.records = this.records;
    new TasksUi(sim, (course) => this.solo(course), (t) => { void this.attempt(t); }, (p) => this.lead(p));
    document.getElementById('to-photo')!.addEventListener('click', () => { if (this.intro) return; (document.getElementById('menu') as HTMLDialogElement).close(); this.photo(); });
    this.panels = new Panels((k) => this.action(k === 0 ? 'yes' : k === 1 ? 'more' : 'no'));
    const hand: Stagehand = { say: (t, ms) => this.hud.say(t, ms), cheer: (w, k) => this.audio.cheer(w, k), tied: () => this.tied(), move: (p) => this.move(p), fly: () => this.toHeli() };
    if (sim.missions) this.story = new Story(sim, sim.missions, this.panels, hand);
    if (sim.calls) this.city = new CityCalls(sim, sim.calls, hand);
    if (sim.career) this.shop = new ShopUi(sim.career, sim.wallet, () => { sim.wallet.saved++; }, () => { this.paused = this.audio.paused = false; this.audio.unlock(); this.input.grab(); });
    if (this.shop) this.shop.heard = (cue) => feel.play(cue);
    this.stats = { backend: view.backend, fps: 0, frameMs: 0, worstMs: 0, simMs: 0, calls: 0, triangles: 0, scale: 1, tiles: 0, tier: 0 };
    this.wasMode = this.input.mode = sim.mode;
    this.hud.mode(sim.mode);
    const { model } = sim, canvas = document.getElementById('map') as HTMLCanvasElement;
    if (sim.career && model.kind === 'city') {
      this.wallet = new WalletHud(sim.wallet, sim.driver); this.nav = new NavHud(sim.rally, sim.guide, sim.trials); this.nav.mission = sim.missions?.guide ?? null; this.nav.call = sim.calls?.guide ?? null;
      if (sim.stunts) this.combo = new ComboHud(sim.stunts, (what, k) => this.audio.cheer(what, k));
      this.map = new Minimap(canvas, sim, model); this.view.panel.map = canvas;
      canvas.hidden = false; canvas.addEventListener('click', () => { if (!this.paused && !this.intro) this.chart(); });
      this.savedVersion = sim.wallet.saved;
    }
    // Вкладку закрывают без предупреждения: сохраняемся, как только она уходит с экрана.
    addEventListener('pagehide', () => this.save());
    // Каждый запуск без торможения поднимает качество на ступень, пока оно не вернётся к обычному.
    rememberTier(this.auto.tier);
    this.applySettings();
    addEventListener('resize', () => view.resize());
    document.addEventListener('visibilitychange', () => { this.last = 0; if (!document.hidden) { this.audio.paused = this.paused || this.intro || this.probe !== null; return; } this.save(); this.audio.paused = true; this.audio.update(this.sim, 0, 0); });
  }

  private readonly online: Online;
  private readonly records: Records;
  /** Почему сейчас нельзя уехать отсюда. Пусто — можно. */
  private tied(): string {
    const { race, police, theft, rally, missions } = this.sim;
    return missions?.on ? 'Сначала закончите миссию: это можно сделать в меню' : race?.on || rally?.on ? 'Сначала закончите заезд' : police?.chasing ? 'Сначала разберитесь с патрулём' : theft?.hot ? 'Сначала верните свою машину: R пешком' : '';
  }
  /** Догрузить место и поставить туда машину с игроком. */
  private async move(pose: Pose): Promise<boolean> {
    const { model } = this.sim;
    if (model.kind !== 'city' || this.setting) return false;
    this.setting = true;
    try { await Promise.all([model.ensure(pose.x, pose.z, 420), model.ensureBlocks(pose.x, pose.z, 500)]); } catch (e) { console.warn('Место догрузится на ходу', e); }
    this.setting = false;
    if (this.stopped) return false;
    this.restart(false, pose);
    return true;
  }
  /** Позвать друзей на гонку. */
  private challenge(course: number): void {
    const why = this.tied(), rally = this.sim.rally;
    if (why) { this.hud.say(why, 3500); return; }
    if (!rally?.invite(course)) this.hud.say('Гонка не получилась: в городе пока никого из друзей', 3500);
  }
  /** Заезд на время в одиночку. */
  private solo(course: number): void {
    const why = this.tied();
    if (why) { this.hud.say(why, 3500); return; }
    if (!this.sim.rally?.solo(course)) this.hud.say('Этот заезд сейчас не получится', 3500);
  }
  /** Навигатор ведёт к испытанию, а не к месту из меню. */
  private toTrial = false;
  private trialVersion = 0;
  /** До какого времени висит карточка итога. */
  private resultUntil = 0;
  /** Вести к ближайшему испытанию, где взяты не все звёзды. */
  private suggest(except = -1): void {
    const { sim, hud } = this, { x, z } = sim.car.pos, t = sim.trials?.next(x, z, except), first = except < 0 ? sim.missions?.next : null;
    // Сюжет важнее: сначала показываем дорогу к миссии, если она недалеко.
    if (first && sim.career && Math.hypot(first.start.x - x, first.start.z - z) < 2500 && sim.lead({ id: 'story', title: `Миссия «${first.plan.title}»`, x: first.start.x, z: first.start.z })) { hud.say(`${sim.onFoot ? 'Садитесь в машину (E). ' : ''}Миссия «${first.plan.title}»: жёлтый круг на дороге`, 7000); return; }
    if (!t || !sim.career || sim.model.kind !== 'city' || !sim.model.inside(x, z)) return;
    const { title, about } = CONFIG.trials.kinds[t.kind];
    this.toTrial = true;
    if (sim.lead({ id: t.id, title: t.title, x: t.gate.x, z: t.gate.z, yaw: t.gate.yaw })) hud.say(`${sim.onFoot ? 'Садитесь в машину (E). ' : ''}${title} рядом: ${about}`, 7000); else this.toTrial = false;
  }
  /** Встать перед воротами испытания и сразу ехать. */
  private async attempt(t: Trial): Promise<void> {
    const { sim, hud, view } = this, trials = sim.trials!, why = this.tied(), pose: Pose = { x: 0, y: 0, z: 0, yaw: 0 };
    if (why) { hud.say(why, 3500); return; }
    if (this.setting || sim.mode === 'ride') return;
    sim.guide?.stop(); trials.stop(''); trials.line(t, pose);
    // Рядом город уже загружен: переезд мгновенный.
    if (!sim.inCar || Math.hypot(pose.x - sim.car.pos.x, pose.z - sim.car.pos.z) > 450) { hud.say('Едем к воротам', 2000); if (!await this.move(pose)) return; if (sim.onFoot) { sim.onFoot = false; sim.walker.leave(); } } else sim.car.teleport(pose);
    sim.stunts?.reset();
    sim.traffic?.clear(pose.x, pose.z, 26); sim.parkedCars?.clear(pose.x, pose.z, 7); sim.people?.clear(pose.x, pose.z, 4);
    const v = CONFIG.trials.roll;
    sim.car.body.setLinvel({ x: Math.sin(pose.yaw) * v, y: 0, z: Math.cos(pose.yaw) * v }, true);
    this.resultUntil = 0; view.snap();
  }
  /** Ворота: началась зона, пришёл итог или попытка сорвалась. */
  private contest(): void {
    const { sim, hud } = this, { trials } = sim;
    if (!trials || trials.version === this.trialVersion) return;
    this.trialVersion = trials.version;
    document.body.classList.toggle('zone', trials.active !== null);
    if (trials.broken) { hud.say(trials.broken, 2600); trials.broken = ''; }
    if (trials.active) { this.resultUntil = 0; this.toTrial = false; sim.guide?.stop(); this.audio.cheer('gate'); return; }
    const r = trials.result;
    if (!r) return;
    trials.result = null; this.done = r; this.resultUntil = performance.now() + 9000; this.toTrial = false; if (sim.guide) { sim.guide.stop(); sim.guide.arrived = ''; }
    this.audio.cheer(r.stars ? 'star' : 'gate', Math.max(1, r.stars));
  }
  private done: Outcome | null = null;
  /** Карточка итога: звёзды, сколько не хватило до следующей, ещё раз одним нажатием. */
  private outcome(say: (kind: string, title: string, text: string, price: string, a: string, b?: string, c?: string) => Deal): Deal | null {
    const r = this.done;
    if (!r || performance.now() > this.resultUntil || !this.sim.inCar || this.sim.trials!.active) return null;
    const { trial: t, value, stars, before, money } = r, { unit } = CONFIG.trials.kinds[t.kind], n = (v: number): string => v.toLocaleString('ru-RU');
    const next = stars < 3 ? `До ${['первой', 'второй', 'третьей'][stars]} звезды не хватило ${t.kind === 'radar' ? `${n(t.goals[stars]! - value)} ${unit}` : `${unit}: ${n(t.goals[stars]! - value)}`}` : 'Все три звезды ваши';
    return say('trial', `${'★'.repeat(stars)}${'☆'.repeat(3 - stars)} ${t.kind === 'pass' ? `${unit}: ${n(value)}` : `${n(value)} ${unit}`}`, `${t.title}\n${next}${before ? `\n${value > before ? `Новый рекорд, было ${n(before)}` : `Ваш рекорд ${n(before)}`}` : ''}`, money ? `+${tenge(money)}` : '', 'Ещё раз', 'Следующее', 'Закрыть');
  }
  private after(a: 'yes' | 'more' | 'no'): void {
    const t = this.done!.trial;
    this.resultUntil = 0;
    if (a === 'yes') void this.attempt(t); else if (a === 'more') this.suggest(t.i);
  }
  /** Гонке пора поставить машину на решётку. */
  private async line(): Promise<void> {
    const rally = this.sim.rally!, pose: Pose = { x: 0, y: 0, z: 0, yaw: 0 };
    rally.travel = false; rally.grid(pose); rally.moving = true;
    this.hud.say('Едем на старт', 2500);
    const version = rally.version;
    const ok = await this.move(pose);
    if (rally.version !== version) return;
    if (!ok) { rally.moving = false; rally.stop('Не получилось встать на старт'); return; }
    this.sim.traffic?.clear(pose.x, pose.z, 5000);
    rally.arrive();
  }
  /** Встать на дорогу рядом с другом. */
  private async visitFriend(f: Friend): Promise<void> {
    const { hud } = this, { model } = this.sim;
    if (model.kind !== 'city' || !f.on || this.setting) return;
    const why = this.tied();
    if (why) { hud.say(why, 3500); return; }
    const pose: Pose = { ...model.spawn }, yaw = f.car.yaw;
    // Позади друга, чтобы не встать прямо на него.
    model.nearestRoadPose(f.at.x - Math.sin(yaw) * 11, f.at.z - Math.cos(yaw) * 11, yaw, pose);
    hud.say('Едем к другу', 2500);
    await this.move(pose);
  }
  /** Сесть к другу из меню: где бы он ни ехал. */
  private async boardFriend(f: Friend): Promise<void> {
    const { sim, hud } = this, { model } = sim;
    if (model.kind !== 'city' || !f.on || this.setting) return;
    const why = this.tied();
    if (why) { hud.say(why, 3500); return; }
    hud.say('Садимся к другу', 2500);
    this.setting = true;
    try { await Promise.all([model.ensure(f.at.x, f.at.z, 420), model.ensureBlocks(f.at.x, f.at.z, 500)]); } catch (e) { console.warn('Место догрузится на ходу', e); }
    this.setting = false;
    if (this.stopped) return;
    const { craft, mode } = sim;
    if (craft || mode === 'fall' || mode === 'cabin') sim.restart(sim.car.pos.y > -100 ? { x: sim.car.pos.x, y: sim.car.pos.y, z: sim.car.pos.z, yaw: sim.car.yaw } : undefined, true);
    if (sim.ride(f)) this.look(); else hud.say('Сесть не получилось: мест нет или друг вышел из машины', 3500);
  }
  private readonly touch: Touch | null = null;
  /** Время друга из ссылки-вызова, с. */
  readonly rival = rivalOf(location.search);
  /** Поделиться игрой или вызвать на заезд. */
  private async invite(time: number): Promise<void> {
    if (!time && inClaude()) { document.getElementById('menu-shared')!.textContent = 'Нажмите Share над игрой, впишите почту друга и выберите роль Commenter'; return; }
    const r = await share(time ? `Проехал серпантин Медеу за ${lap(time)}. Обгонишь?` : 'Алматы в 3D прямо в браузере: трюки на машине, испытания, горы, полёты.', gameLink(time));
    const text = r === 'copied' ? 'Ссылка скопирована: вставьте её в сообщение' : r === 'failed' ? 'Не получилось скопировать. Возьмите ссылку из строки адреса' : '';
    document.getElementById('menu-shared')!.textContent = text;
    if (text) this.hud.say(text, 4500);
  }

  /** Весь остальной город. Обещание нужно сценариям проверки. */
  region: Promise<void> = Promise.resolve();

  /** Экран старта поверх живого города. */
  private intro = false;
  /** Готовим выбранное место старта. */
  private setting = false;
  private stopped = false;
  async welcome(screen: StartScreen, breathe: () => Promise<void>): Promise<void> {
    const { sim, view, hud } = this;
    this.screen = screen;
    if (this.power === 'soft') screen.slow();
    this.intro = this.audio.paused = view.scenic = true;
    document.body.classList.add('intro');
    hud.before(true);
    progress.stage('Готовим материалы', 0.55);
    await breathe();
    // Первый кадр самый долгий: видеокарта готовит все материалы. Меню появляется, когда он уже на экране.
    view.update(1, 0);
    await view.warm((share) => progress.stage('Готовим материалы', 0.55 + share * 0.38));
    progress.stage('Рисуем первый кадр', 0.95);
    await breathe();
    view.update(1, 0); view.render();
    await breathe();
    progress.stage('Готово', 1);
    this.start();
    await breathe();
    this.loadTime = performance.now() / 1000;
    const closer = () => { view.showing = true; };
    screen.ready(this.was, { name: this.settings.name, hero: this.settings.hero, wear: this.settings.wear, car: sim.career?.current ?? 'cab' }, {
      name: (text) => { this.settings.name = cleanName(text); saveSettings(this.settings); hud.reflect(this.settings); },
      hero: (id) => { this.settings.hero = id; saveSettings(this.settings); hud.reflect(this.settings); this.applySettings(); closer(); },
      wear: () => { saveSettings(this.settings); hud.reflect(this.settings); this.applySettings(); closer(); },
      car: (id) => { sim.career?.take(id); closer(); },
      play: (place, ride) => { void this.begin(screen, false, place, ride); },
      fresh: (place, ride) => { void this.begin(screen, true, place, ride); },
      settings: () => { this.paused = hud.toggleMenu(); },
      help: () => hud.showHelp(),
    });
  }
  private screen: StartScreen | null = null;
  /** Секунды от открытия страницы до меню. */
  private loadTime = 0;

  /** Замер скорости: сам ездит по местам из CONFIG.bench. Потом игра открывается заново, поэтому сохранение не меняется. */
  private probe: Probe | null = null;
  private pace = 0;
  private async bench(): Promise<void> {
    const { sim, view, hud } = this, { model } = sim, B = CONFIG.bench;
    if (this.probe || model.kind !== 'city') return;
    if (sim.race?.on || sim.rally?.on) { hud.say('Сначала закончите заезд', 3200); return; }
    this.save(); this.frozen = true;
    const probe = (this.probe = new Probe()), panel = new BenchView(() => location.reload()), results: Result[] = [], wait = (s: number): Promise<void> => new Promise((done) => { setTimeout(done, s * 1000); });
    let hidden = document.hidden;
    document.addEventListener('visibilitychange', () => { hidden = true; });
    if (this.intro) { this.intro = false; document.body.classList.remove('intro'); view.descend(true); this.screen?.hide(); }
    document.body.classList.add('bench');
    this.input.release(); this.paused = false; this.audio.paused = true;
    sim.lawless = true; sim.police?.reset(); sim.clock.mode = 'flow';
    sim.weather.mode = 'clear'; sim.setSeason('summer'); sim.weather.settle(); view.season('summer'); view.daylight.air = 'clear'; view.chase.mode = 'near';
    if (sim.plane) sim.plane.mode = 'arcade';
    try {
      for (const [i, scene] of (B.scenes as readonly Scene[]).entries()) {
        panel.note(`Замер ${i + 1} из ${B.scenes.length}: ${scene.title}. Не переключайте вкладку, Esc прервёт`);
        await this.visit(scene);
        for (let t = 0; t < B.settle || (view.busy && t < 8); t += 0.25) await wait(0.25);
        probe.begin();
        await wait(B.run);
        results.push(probe.end(scene, this.stats.calls));
      }
    } catch (e) { console.error(e); }
    this.paused = true;
    const memory = (performance as unknown as { memory?: { usedJSHeapSize: number } }).memory;
    panel.show(verdict(results), report(results, { browser: browserName(navigator.userAgent), backend: view.backend, width: innerWidth, height: innerHeight, dpr: devicePixelRatio, load: this.loadTime, stages: progress.spent(this.loadTime), memory: memory ? memory.usedJSHeapSize / 1e6 : 0, hidden }));
  }
  /** Ставит машину или самолёт на место замера. */
  private async visit(s: Scene): Promise<void> {
    const { sim, view } = this, { model } = sim, [x, z, yaw] = s.at, sn = Math.sin(yaw), cs = Math.cos(yaw);
    this.paused = true;
    if (model.kind === 'city') await model.ensure(x, z, 420);
    sim.clock.hours = s.hour; sim.clock.update(0); view.daylight.update(0, true);
    view.use(s.tier, true, true); sim.density = R.tiers[s.tier]!.crowd; this.stats.tier = s.tier;
    this.restart(false);
    this.pace = s.speed;
    if (s.fly && sim.plane) {
      await this.region;
      if (sim.toSky(x, z, yaw, s.fly - model.heightAt(x, z), s.speed)) this.aboard();
    } else {
      sim.car.teleport({ x, y: model.kind === 'city' ? model.roadAt(x, z, yaw) : model.heightAt(x, z), z, yaw });
      if (sim.onFoot) { sim.onFoot = false; sim.walker.leave(); }
      const { eye } = sim; eye.x = x; eye.z = z; eye.dx = sn; eye.dz = cs;
      sim.traffic?.fill(eye, 14); sim.people?.fill(eye); sim.traffic?.clear(x, z, 7); sim.people?.clear(x, z, 3);
      sim.car.body.setLinvel({ x: sn * s.speed, y: 0, z: cs * s.speed }, true);
    }
    this.wasMode = this.input.mode = sim.mode;
    view.snap();
    this.paused = false; this.last = 0;
  }

  /** place — откуда начать; пусто — там, где остановились. */
  private async begin(screen: StartScreen, fresh: boolean, place: string, ride: Ride): Promise<void> {
    if (!this.intro || this.setting) return;
    const { sim } = this, spot = CONFIG.start.places.find((p) => p.id === place), { model } = sim;
    let moved = false;
    // Сброс возвращает обычную машину, а выбрали, может быть, другую.
    const chosen = sim.career?.current;
    if (fresh) this.restart(true);
    if (spot && model.kind === 'city' && (spot.at || !fresh)) {
      this.setting = true; screen.wait(spot.title);
      const pose: Pose = { ...model.spawn };
      if (spot.at) model.nearestRoadPose(spot.at[0], spot.at[1], spot.at[2], pose);
      try { await Promise.all([model.ensure(pose.x, pose.z, 420), model.ensureBlocks(pose.x, pose.z, 500)]); } catch (e) { console.warn('Место старта догрузится на ходу', e); }
      this.setting = false; moved = true;
      if (this.stopped) return;
      this.restart(false, pose);
    }
    const { sky } = CONFIG.start, [sx, sz, course] = sky.at;
    if (ride !== 'car') {
      // Аэропорт и дальний город догружаются уже после появления меню.
      this.setting = true; screen.wait(ride === 'plane' ? 'Самолёт' : 'Вертолёт');
      await this.region;
      if (place === 'sky' && model.kind === 'city') await Promise.all([model.ensure(sx, sz, 420), model.ensureBlocks(sx, sz, 700)]).catch((e: unknown) => console.warn('Город под самолётом догрузится на ходу', e));
      this.setting = false;
      if (this.stopped) return;
    }
    this.intro = this.paused = this.audio.paused = false; this.audio.theme(false);
    document.body.classList.remove('intro');
    this.hud.before(false);
    this.applySettings();
    if (chosen) sim.career!.take(chosen);
    this.view.descend(fresh || moved || matchMedia('(prefers-reduced-motion: reduce)').matches);
    this.hud.mode(this.sim.mode); this.moved = 0;
    if (ride !== 'car') {
      const up = ride === 'heli' ? sim.toHeli() : place === 'sky' ? sim.toSky(sx, sz, course, sky.above, sky.speed) : sim.toPlane();
      if (up) { this.aboard(); if (place === 'sky') this.hud.say(document.body.classList.contains('touch') ? 'Вы в небе над Алматы' : 'Вы в небе над Алматы. Стрелки: крен и нос, W: газ, E: прыжок с парашютом', 7000); }
      else this.hud.say('Аэропорт не загрузился, поэтому начинаем с машины', 6000);
    }
    screen.hide();
    this.audio.unlock(); this.input.grab();
    if (ride === 'car') this.suggest();
  }

  start(): void {
    // Подробный спорткар догружается уже после старта.
    void this.view.showcar(import.meta.env.BASE_URL).catch((e: unknown) => console.warn('Спорткар не загрузился, вместо него простой:', e));
    requestAnimationFrame(this.frame);
    const { model } = this.sim;
    if (model.kind === 'city') this.region = loadRegion(`${new URL('.', document.baseURI).href}${FOLDERS.data}/`, model).catch((e) => console.warn('Дальний город не загрузился', e));
  }

  private readonly frame = (now: number): void => {
    if (this.stopped) return;
    requestAnimationFrame(this.frame);
    if (this.last === 0) { this.last = this.windowStart = now; this.frames = 0; }
    const elapsed = now - this.last;
    if (!this.beat.due(now, this.settings.quality === 'auto' && this.auto.even ? 30 : this.settings.fpsLimit) && !this.probe) return;
    this.last = now;
    const began = performance.now();
    const dt = Math.min(elapsed / 1000, 0.1);
    this.input.poll(dt);
    this.sim.clock.boost = this.input.hurry ? 40 : 1;
    if (this.probe) { if (!this.paused) { const d = this.nobody.drive; d.throttle = this.sim.car.speed < this.pace ? 0.7 : 0; this.advance(dt, d, this.nobody.walk, this.nobody.fly); } }
    else if (this.intro) { if (!this.paused) this.idle(dt); } else if (!this.paused) this.advance(dt, this.input.drive, this.input.walk, this.input.fly);
    if (!this.probe) this.online.frame(now, !this.intro);
    this.audio.cabin = this.view.chase.mode === 'cab' || this.sim.mode === 'ride';
    this.audio.update(this.sim, this.view.chase.heading, dt);
    if (this.camera?.open) this.camera.frame(dt);
    this.view.render();
    this.camera?.after();
    this.probe?.add(elapsed, performance.now() - began);
    this.measure(now, elapsed);
  };

  private readonly nobody = { drive: emptyInput(), walk: emptyWalk(), fly: emptyFly() };
  /** За экраном старта город живёт, а герой ждёт у машины. */
  private idle(dt: number): void {
    const { sim, view, nobody } = this;
    this.input.lookX = this.input.lookY = 0;
    this.acc = Math.min(this.acc + dt, STEP * CONFIG.sim.maxStepsPerFrame);
    for (; this.acc >= STEP; this.acc -= STEP) { sim.step(nobody.drive, nobody.walk, nobody.fly); view.fixedStep(STEP); }
    view.update(this.acc / STEP, dt);
  }

  private advance(dt: number, drive: DriveInput, walk: WalkInput, fly: FlyInput): void {
    const { sim, view } = this;
    view.chase.orbit(this.input.lookX, this.input.lookY);
    this.input.lookX = this.input.lookY = 0;
    const heading = (walk.yaw = view.chase.heading);
    sim.eye.dx = Math.sin(heading); sim.eye.dz = Math.cos(heading); sim.eye.back = this.view.glancing;
    this.acc = Math.min(this.acc + dt, STEP * CONFIG.sim.maxStepsPerFrame);
    const t0 = performance.now();
    while (this.acc >= STEP) {
      sim.step(drive, walk, fly);
      view.fixedStep(STEP);
      this.acc -= STEP;
    }
    this.simTime += performance.now() - t0;
    if (sim.car.impact > 1.5 && sim.inCar) view.chase.kick(sim.car.impact / 14);
    if (sim.walker.impact > 0) { view.chase.kick(0.3); sim.walker.impact = 0; }
    const cycling = sim.onFoot && sim.walker.mount > 0;
    if (sim.mode !== this.wasMode || cycling !== this.input.riding) {
      this.wasMode = this.input.mode = sim.mode; this.input.riding = cycling;
      view.chase.handover(sim.mode, sim.player.y);
      this.hud.hush();
      this.hud.mode(sim.mode, cycling);
      this.moved = 0;
    }
    view.update(this.acc / STEP, dt);
    document.body.classList.toggle('cockpit', (sim.craft !== null && view.chase.inCockpit) || (sim.inCar && view.chase.mode === 'cab'));
    if (sim.mode === 'plane') this.hud.flight(sim.plane!); else if (sim.mode === 'heli') this.hud.hover(sim.heli!); else if (sim.mode === 'fall') this.hud.falling(sim.chute!); else if (sim.mode === 'ride') this.hud.ride(sim.host!.car.speed); else if (cycling) this.hud.ride(Math.abs(sim.walker.cycle.v)); else this.hud.update(sim.car);
    this.hud.offer(this.offer());
    this.lapse = dt; this.errands();
    const { stunts, career } = sim, gas = sim.inCar && !sim.theft?.hot && (career?.tune[career.current].nitro ?? 0) > 0;
    if (stunts) {
      this.hud.nitro(gas ? stunts.gas : -1, stunts.burning);
      this.combo?.update(dt, sim.inCar);
      if (stunts.on && stunts.total > 200 && sim.driver.level === 1) this.once('series', 'Серия: рискуйте дальше, и множитель растёт. Удар всё сожжёт', 5000);
    }
    this.touch?.show(sim.mode, gas, cycling);
    this.hud.showTime(sim.clock.text);
    this.nav?.update(sim.inCar);
    if (this.wallet?.update(dt) && !this.done?.money) this.audio.cheer('coins');
    this.map?.update(view.chase.heading, dt);
    view.panel.radio = this.settings.radio ? STATIONS[this.settings.dial - 1] ?? '' : '';
    // Сразу после оплаты и раз в полминуты.
    if (sim.career && (this.saveTimer += dt, sim.wallet.saved !== this.savedVersion || this.saveTimer > 30)) this.save();
    this.notices(dt);
    if (this.moved < 6) {
      // Стоящему подсказки тоже не нужны вечно.
      this.moved += dt * 0.25;
      // В полёте клавиш больше: подсказки висят дольше.
      if ((sim.onFoot ? sim.walker.speed : sim.inCar ? sim.car.speed : sim.craft ? sim.craft.speed : sim.mode === 'ride' ? 0 : 9) > (sim.onFoot ? 0.5 : 4)) this.moved += sim.craft ? dt * 0.17 : dt;
      if (this.moved >= 6) this.hud.hideHints();
    }
  }

  /** Что сейчас сделает E. */
  private offer(): string {
    const { sim } = this;
    if (sim.mode === 'plane') { const p = sim.plane!; return p.onGround || p.crashed ? (p.speed < 2.5 ? 'выйти' : '') : p.height > CONFIG.chute.least + 30 && this.flown < 40 ? 'прыгнуть с парашютом' : ''; }
    if (sim.mode === 'heli') { const h = sim.heli!; return h.onGround || h.crashed ? (h.speed < 2.5 ? 'выйти' : '') : h.height > CONFIG.chute.least + 30 && this.flown < 40 ? 'прыгнуть с парашютом' : ''; }
    if (sim.mode === 'fall') return sim.chute!.opening ? '' : 'раскрыть парашют';
    if (sim.mode === 'cabin' && sim.fair?.on) return sim.fair.on === 'coaster' && !sim.fair.climbing ? '' : sim.fair.fast ? 'ехать спокойно' : 'ехать быстрее';
    if (sim.mode === 'cabin') return sim.cable!.fast ? 'ехать спокойно' : 'ехать быстрее';
    if (sim.mode === 'ride') return sim.host!.car.speed > CONFIG.online.board ? 'попросить остановиться' : 'выйти';
    if (!sim.onFoot || sim.walker.down > 0) return '';
    if (sim.walker.mount) return sim.walker.speed < 1.2 ? (sim.walker.mount === 1 ? 'слезть с велосипеда' : 'сойти с самоката') : '';
    const pal = sim.pal();
    if (pal) return `сесть к другу: ${nameOf(pal)}`;
    if (sim.atEdge()) return 'прыгнуть с крылом';
    if (sim.cable && sim.carDistance() > CONFIG.walker.reach) { const k = sim.cable.station(sim.walker.pos); if (k >= 0) return sim.cable.waiting ? 'не ждать кабинку' : k ? 'сесть в кабинку вниз' : 'сесть в кабинку на Кок-Тобе'; }
    const fun = sim.carDistance() > CONFIG.walker.reach ? sim.fair?.near(sim.walker.pos) : '';
    if (fun) return sim.fair!.waiting ? 'не ждать кабинку' : fun === 'coaster' ? 'прокатиться на горках' : 'сесть на колесо обозрения';
    if (sim.heliDistance() < CONFIG.walker.reach && sim.heliDistance() < sim.carDistance()) return 'сесть в вертолёт';
    if (sim.carDistance() < CONFIG.walker.reach && sim.carDistance() <= sim.planeDistance()) return 'сесть в машину';
    const what = sim.planeDistance() < CONFIG.walker.reach ? '' : sim.reachable();
    if (what) return what === 'steal' ? (sim.theft!.near.car ? 'угнать машину' : 'вскрыть и угнать') : what === 'own' ? 'сесть в свою машину' : 'сесть в машину';
    if (sim.planeDistance() < CONFIG.walker.reach) return 'сесть в самолёт';
    const rack = sim.cycleNear();
    return rack === 1 ? 'взять велосипед' : rack === 2 ? 'взять самокат' : '';
  }

  /** Что предлагают клавиши 1, 2, 3 прямо сейчас. */
  private business(): Deal | null {
    const { sim, deal: d } = this, { police, race, career, tour } = sim, R = CONFIG.race;
    const say = (kind: string, title: string, text: string, price: string, a: string, b = '', c = ''): Deal => { d.kind = kind; d.title = title; d.text = text; d.price = price; d.keys = [a, b, c]; return d; };
    const fix = this.mend(say), broken = sim.car.dents[0]! > CONFIG.damage.smoke[1]!;
    if (fix && broken) return fix;
    const tale = this.story?.deal(say);
    if (tale !== undefined && (tale?.kind !== 'mission' || sim.missions!.phase !== 'idle')) return tale;
    const party = this.party(say);
    if (party !== undefined) return party;
    if (police?.phase !== 'stop' && race?.phase !== 'done') { const call = this.city?.deal(say); if (call !== undefined) return call; }
    if (police?.phase === 'stop') { const poor = sim.wallet.money < police.fine; return say('police', 'Патруль', poor ? 'Денег не хватает: возьмут, сколько есть. Уедете — штраф вырастет.' : 'Заплатите, и вы свободны. Уедете — штраф вырастет.', tenge(police.fine), poor ? 'Отдать, что есть' : 'Заплатить'); }
    if (race?.phase === 'done' && race.result) {
      const r = race.result, medal = MEDALS[r.medal]!;
      return say('result', `${medal}: ${lap(r.time)}`, `${r.record ? (r.before ? `Новый рекорд, быстрее на ${(r.before - r.time).toFixed(1).replace('.', ',')} с` : 'Первый результат записан') : `Лучший ваш круг ${lap(race.best!.time)}`}\nЗанос: ${r.drift.toLocaleString('ru-RU')} очков`, r.prize ? `+${tenge(r.prize)}` : '', r.record || r.time <= this.rival ? 'Бросить вызов другу' : 'Поделиться');
    }
    if (race?.on) return null;
    if (tale) return say(tale.kind, tale.title, tale.text, tale.price, ...tale.keys);
    const trial = this.outcome(say);
    if (trial) return trial;
    if (race?.ready) {
      const next = race.medal > 0 ? R.medals[race.medal - 1]! : 0, goal = next ? `${['Золото', 'Серебро', 'Бронза'][race.medal - 1]}: быстрее ${lap(next)}` : 'Золото уже ваше. Побейте свой рекорд';
      return say('race', 'Серпантин Медеу', `${goal}${race.best ? `\nВаш лучший круг: ${lap(race.best.time)}, его повторит призрак` : ''}\nЗанос приносит очки, R возвращает на дорогу за ${R.reset} с${this.rival ? `\nВызов друга: обгоните ${lap(this.rival)}` : ''}`, next ? `Приз ${tenge(R.prize[race.medal - 1]!)}` : '', 'Старт');
    }
    if (fix) return fix;
    if (sim.atShop()) return say('shop', 'Автосалон «Алатау»', 'Машины, покраска, лётная лицензия', '', 'Зайти');
    if (sim.mode === 'plane' && career?.licence && tour && !tour.on && sim.plane!.onGround && !sim.plane!.crashed && sim.plane!.speed < 2) return say('tour', 'Облёт города', `${CONFIG.tour.points.map((p) => p[0]).join(', ')}, потом посадка. За мягкую доплатят ${tenge(CONFIG.tour.bonus)}`, tenge(CONFIG.tour.pay), 'Взять');
    const cargo = sim.airlift;
    if (sim.mode === 'heli' && cargo?.phase === 'offer') {
      const { goods, to, metres, pay, bonus, limit } = cargo.haul!;
      return say('airlift', `Рейс: ${goods.title.toLowerCase()}`, `${goods.text}\n${to.title}, ${to.tall} м над землёй, лететь ${(metres / 1000).toFixed(1).replace('.', ',')} км. Срок ${clock(limit)}, за мягкую посадку +${tenge(bonus)}`, tenge(pay), 'Беру', 'Другой');
    }
    return null;
  }
  /** При какой битости игрок отказался от ремонта: снова предложим, когда станет хуже. */
  private waived = 0;
  /** Машина побита и стоит: мастер приедет на место. В салоне то же вдвое дешевле. */
  private mend(say: (kind: string, title: string, text: string, price: string, a: string, b?: string, c?: string) => Deal): Deal | null {
    const { sim } = this, { career } = sim, D = CONFIG.damage;
    if (!career || sim.theft?.hot || !sim.inCar || sim.car.speed > 1 || sim.race?.on || sim.rally?.on || sim.police?.phase === 'stop') return null;
    const w = career.wear; if (w < this.waived) this.waived = 0;
    if (w < D.ask || w < this.waived + 0.12 * Math.sign(this.waived) || sim.atShop()) return null;
    const front = sim.car.dents[0]!, what = front > D.smoke[1]! ? 'Мотор еле тянет, дым чёрный' : front > D.smoke[0]! ? 'Мотор дымит и теряет силу' : 'Кузов помят, машину тянет в сторону';
    return say('repair', 'Вызвать мастера', `${what}. В автосалоне починят вдвое дешевле`, tenge(career.bill()), 'Починить', '', 'Потом');
  }
  private readonly closed = new Set<number>();
  /** Карточка гонки с друзьями. undefined — гонки нет, null — карточка сейчас не нужна. */
  private party(say: (kind: string, title: string, text: string, price: string, a: string, b?: string, c?: string) => Deal): Deal | null | undefined {
    const { rally } = this.sim;
    if (!rally) return undefined;
    const head = `${rally.title}, ${(rally.length / 1000).toFixed(1).replace('.', ',')} км`;
    if (rally.alone && rally.on) return rally.phase === 'run' || rally.phase === 'count' ? null : say('rally', head, `Золото: быстрее ${lap(rally.par(0))}\nУлицы на время заезда пустые`, '', '', '', 'Отменить');
    if (rally.phase === 'ask' || rally.phase === 'grid') {
      if (!rally.host) return say('rally', head, rally.phase === 'ask' ? 'Едем на старт' : 'Вы на решётке. Старт даёт тот, кто позвал', '', '', '', 'Выйти');
      return say('rally', head, `${rally.answers().map((a) => `${nameOf(a.friend)}: ${a.say}`).join('\n')}\nКогда все готовы, старт сам`, '', rally.phase === 'grid' && rally.ready ? 'Старт' : '', '', 'Отменить');
    }
    if (rally.on) return null;
    const caller = rally.call;
    if (caller) { const c = CONFIG.rally.courses[caller.state.race!.course]!; return say('invite', `${nameOf(caller)} зовёт на гонку`, `${c.title}: ${c.about}\nУлицы на время гонки пустые`, '', 'Еду', '', 'Не сейчас'); }
    if (rally.phase === 'done' && !this.closed.has(rally.version)) {
      if (rally.alone) {
        const { finish, medal, before, record } = rally, next = medal > 0 && finish ? `\n${MEDALS[medal - 1]}: быстрее ${lap(rally.par(medal - 1))}` : '';
        return say('rally', finish ? `${MEDALS[medal]}: ${lap(finish)}` : 'Не доехали', `${rally.title}${record && before ? `\nНовый рекорд, быстрее на ${(before - finish).toFixed(1).replace('.', ',')} с` : before ? `\nВаш рекорд ${lap(before)}` : ''}${this.records.verdict(rally.course, rally.version)}${next}`, rally.prize ? `+${tenge(rally.prize)}` : '', 'Ещё раз', '', 'Закрыть');
      }
      const rows = rally.table(), place = rally.finish ? rows.findIndex((r) => r.me) + 1 : 0;
      const text = rows.map((r, i) => `${i + 1}. ${r.me ? 'Вы' : r.name || `Игрок ${r.slot + 1}`}: ${r.time ? lap(r.time) : r.out ? 'не доехал' : `ещё едет, ${(r.done / 1000).toFixed(1).replace('.', ',')} км`}`).join('\n');
      return say('rally', place === 1 ? 'Победа!' : place ? `${place} место` : 'Не доехали', text, rally.prize ? `+${tenge(rally.prize)}` : '', 'Ещё гонка', '', 'Закрыть');
    }
    return undefined;
  }
  private answer(kind: string, a: 'yes' | 'more' | 'no'): void {
    const { rally } = this.sim;
    if (!rally || a === 'more') return;
    if (rally.on) { if (a === 'no') rally.stop(rally.host ? 'Гонка отменена' : 'Вы вышли из гонки'); else rally.start(); return; }
    if (kind === 'invite') {
      const f = rally.call;
      if (!f) return;
      if (a === 'no') { rally.refuse(f); return; }
      const why = this.tied();
      if (why) this.hud.say(why, 3500); else if (!rally.join(f)) this.hud.say('К этой гонке присоединиться не получилось', 3500);
      return;
    }
    this.closed.add(rally.version);
    if (a === 'yes') { if (rally.alone) this.solo(rally.course); else this.online.races(); }
  }
  /** true: клавиша относилась к карточке дела. */
  private decide(a: 'yes' | 'more' | 'no'): boolean {
    const { sim } = this, d = this.business();
    if (d?.kind !== 'repair' && this.story && (sim.missions!.phase !== 'idle' || d?.kind === 'mission' || d?.kind === 'invite-mission')) return this.story.decide(d?.kind ?? '', a);
    if (sim.rally?.on || d?.kind === 'rally' || d?.kind === 'invite') { this.answer(d?.kind ?? '', a); return true; }
    if (sim.race?.on) { if (a === 'no') sim.race.stop('Заезд закончен'); return true; }
    if (sim.airlift?.on && sim.mode === 'heli') { if (a === 'no') sim.airlift.stop('Рейс отменён'); return true; }
    if (!d) return false;
    if (d.kind === 'repair') { if (a === 'no') this.waived = sim.career!.wear; else if (a === 'yes') { sim.career!.repair(); sim.wallet.saved++; this.hud.say('Машина как новая', 2500); } return true; }
    if (d.kind === 'call') { this.city!.decide(a); return true; }
    if (d.kind === 'trial') { this.after(a); return true; }
    if (d.kind === 'airlift' && a === 'more') { sim.airlift!.another(); return true; }
    if (d.kind === 'result') { if (a === 'yes' || a === 'more') void this.invite(sim.race!.result!.time); return true; }
    if (a !== 'yes') return true;
    if (d.kind === 'police') { sim.police!.pay(); sim.wallet.saved++; }
    else if (d.kind === 'race') { if (sim.race!.begin()) this.look(); }
    else if (d.kind === 'shop') { this.paused = this.audio.paused = true; this.input.release(); this.shop!.open(); }
    else if (d.kind === 'tour') { sim.tour!.begin(); this.hud.say('Взлетайте. Куда лететь, видно сверху и на карте', 5000); }
    else if (d.kind === 'airlift' && sim.airlift!.accept()) this.hud.say('Груз на борту. Крыша отмечена на карте и столбом света. 3: отказаться', 6000);
    return true;
  }
  /** Сменить машину из меню: новая встаёт на место прежней. */
  private swap(id: CarId): void {
    const { sim, hud } = this, { career, theft, race, police } = sim;
    if (!career || id === career.current) return;
    const why = theft?.hot ? 'Сначала верните свою машину: R пешком' : race?.on || sim.rally?.on ? 'Сначала закончите заезд' : police?.chasing ? 'Сначала разберитесь с патрулём' : sim.inCar && sim.car.speed > 3 ? 'Сначала остановитесь' : '';
    if (why) { hud.say(why, 3500); return; }
    career.take(id); sim.wallet.saved++; sim.trials?.stop('');
    hud.say(`Теперь у вас «${CONFIG.cars[id].name}»`, 3000);
  }
  private go(i: number): void {
    const p = this.sim.guide?.places[i];
    if (!p) return;
    this.lead(p);
  }
  private lead(p: Place): void {
    const { sim, hud } = this; this.toTrial = false;
    if (sim.lead(p)) hud.say(sim.onFoot ? `${p.title}: садитесь в машину, дорога на карте` : `${p.title}: дорога на карте`, 4000); else hud.say('Отсюда на машине не проехать', 3200);
  }

  /** Заезд, испытание, штрафы, облёт, навигатор. */
  private errands(): void {
    const { sim, hud, panels } = this, { race, police, tour, guide } = sim;
    if (!sim.career) return;
    this.contest(); this.story?.update(this.lapse); this.city?.update(this.lapse, Date.now() / 1000);
    panels.show(this.business());
    const { rally, quests, driver, trials } = sim;
    if (driver.news.length && performance.now() > this.toldUntil) { hud.say(driver.news.shift()!, 5000); this.audio.cheer('level'); this.toldUntil = performance.now() + 5000; }
    if (quests?.news.length && performance.now() > this.toldUntil) { hud.say(quests.news.shift()!, 4200); this.toldUntil = performance.now() + 4200; }
    const apple = sim.apples?.news;
    if (apple?.length && (apple[0]!.big || performance.now() > this.toldUntil)) { const n = apple.shift()!; hud.say(n.text, 4200); if (n.big) this.audio.cheer(sim.apples!.done ? 'level' : 'star'); this.toldUntil = performance.now() + (n.big ? 2600 : 4200); }
    if (rally) {
      document.body.classList.toggle('rally', rally.on || (this.story?.timing ?? false));
      if (rally.travel) void this.line();
      if (rally.broken) { hud.say(rally.broken, 3500); rally.broken = ''; }
    }
    if (this.story?.timing) { /* часы занимает миссия */ } else if (rally && (rally.phase === 'count' || rally.phase === 'run')) {
      if (rally.phase === 'count') panels.clock(Number.isFinite(rally.count) ? String(Math.ceil(rally.count)) : '…', '', false, 'Приготовьтесь', 0);
      else if (rally.alone) { const goal = this.records.target(rally.course, rally.version), k = rally.time <= rally.par(0) ? 0 : rally.time <= rally.par(1) ? 1 : rally.time <= rally.par(2) ? 2 : 3; panels.clock(lap(rally.time, 1), k < 3 ? `${MEDALS[k]} до ${lap(rally.par(k))}` : 'без медали', k > 0, `ещё ${(Math.max(0, rally.length - rally.done) / 1000).toFixed(1).replace('.', ',')} км${goal ? `, ${goal}` : ''}`, rally.done / rally.length); }
      else { const { rival, gap } = rally, m = Math.abs(gap); panels.clock(lap(rally.time, 1), `${rally.place} из ${rally.field}`, rally.place > 1, rival ? (gap > 1e4 ? `${nameOf(rival)} уже на финише` : `${nameOf(rival)} ${gap > 0 ? 'впереди' : 'позади'}, ${Math.round(m / 5) * 5} м`) : '', rally.done / rally.length); }
    } else if (trials?.active) {
      const t = trials.active, v = Math.floor(trials.score), k = starsFor(t, v), { title } = CONFIG.trials.kinds[t.kind];
      panels.clock(`${v.toLocaleString('ru-RU')}`, k < 3 ? `${'★'.repeat(k + 1)} за ${t.goals[k]!.toLocaleString('ru-RU')}` : '★★★', false, `${title}: ещё ${Math.round(trials.route.left / 10) * 10} м`, trials.route.done / Math.max(1, trials.route.total));
    } else if (race) {
      if (race.phase === 'count') panels.clock(String(Math.ceil(race.count)), '', false, 'Приготовьтесь', 0);
      else if (race.phase === 'run') panels.clock(lap(race.time, 1), race.ghost.on && race.done > 25 ? `${race.gap < 0 ? '−' : '+'}${Math.abs(race.gap).toFixed(1).replace('.', ',')}` : '', race.gap > 0, race.chain > 30 ? `Занос +${Math.round(race.chain)}` : race.drift ? `${race.drift.toLocaleString('ru-RU')} очков` : '', Math.min(1, race.done / race.length));
      else panels.clock('', '', false, '', 0);
      if (race.broken) { hud.say(race.broken, 3500); race.broken = ''; }
      if (race.best && race.best.time !== this.bestSaved) { if (this.bestSaved && !this.frozen) writeBest(race.best, race.medal); this.bestSaved = race.best.time; }
    }
    const { theft } = sim;
    if (theft?.event) {
      const e = theft.event;
      theft.event = '';
      if (e === 'jacked') hud.say(`${this.sim.car.spec.name} теперь у вас. Водитель звонит в полицию`, 4500);
      else if (e === 'wired') hud.say('Сигнализация! Прохожие всё видели', 4000);
      else if (e === 'quiet') hud.say('Завелась. Кажется, никто не видел', 4000);
      else if (e === 'back') hud.say('Снова в своей машине', 2500);
      else hud.say('Угнанную вернули хозяину. Вашу машину подогнали', 5000);
    }
    if (police) {
      panels.penalty(police.fine, police.chasing);
      const e = police.event, F = CONFIG.police;
      police.event = '';
      if (e === 'crash') hud.say(`Авария: +${tenge(sim.police!.added)} к штрафу`, 2600);
      else if (e === 'person') hud.say(`Сбили человека: +${tenge(F.person)} к штрафу`, 3200);
      else if (e === 'kerb') this.once('kerb', 'Езда по тротуару: штраф растёт', 3200);
      else if (e === 'theft') this.once('theft', `Угон: +${tenge(police.added)} к штрафу. Пешком R возвращает вашу машину`, 5500);
      else if (e === 'called') hud.say('За вами патруль. Остановитесь и заплатите или оторвитесь', 5000);
      else if (e === 'fled') hud.say(`Бегство от патруля: +${tenge(F.flee)}`, 3000);
      else if (e === 'paid') { hud.say('Штраф оплачен, всё чисто', 3000); this.told.delete('kerb'); }
      else if (e === 'lost') { hud.say('Оторвались! Штраф забыт', 4000); this.told.delete('kerb'); }
    }
    if (guide?.arrived) { if (!this.toTrial) hud.say(`Приехали: ${guide.arrived}`, 3500); guide.arrived = ''; }
    const lift = sim.airlift;
    if (lift) {
      if (lift.broken) { hud.say(lift.broken, 4000); lift.broken = ''; }
      if (lift.result) { const r = lift.result; lift.result = null; hud.say(`${r.late ? 'Опоздали, но груз на месте' : 'Груз на месте'}: +${tenge(r.pay)}${r.soft ? ', посадка мягкая' : ''}`, 5000); }
    }
    if (tour) {
      hud.goal(this.story?.goal ? this.story.goal : this.city?.goal ? this.city.goal : lift?.on ? this.haulage() : tour.on && sim.mode === 'plane' ? `${tour.title}, ${(Math.hypot(tour.x - sim.player.x, tour.z - sim.player.z) / 1000).toFixed(1).replace('.', ',')} км` : '');
      if (tour.passed) { hud.say(`${tour.passed}: есть`, 2600); tour.passed = ''; }
      if (tour.broken) { hud.say('Облёт прерван', 3000); tour.broken = false; }
      if (sim.tourPaid) { sim.tourPaid = false; hud.say('Облёт закончен, деньги в кошельке', 5000); }
    }
  }

  /** Сколько секунд длился кадр. */
  private lapse = 0;
  /** Строка рейса: куда, сколько осталось лететь и времени. */
  private haulage(): string {
    const { airlift, player: p } = this.sim, { to } = airlift!.haul!, far = Math.hypot(to.x - p.x, to.z - p.z), left = airlift!.left;
    if (airlift!.unload > 0) return 'Разгружаем';
    return `${to.title}, ${far < 1000 ? `${Math.round(far / 10) * 10} м` : `${(far / 1000).toFixed(1).replace('.', ',')} км`}, ${left > 0 ? clock(left) : 'опаздываете'}`;
  }

  private once(key: string, text: string, ms = 3200): void { if (this.told.has(key)) return; this.told.add(key); this.hud.say(text, ms); }
  /** Первый полёт: коротко говорим, что делать дальше. */
  private coach(): void {
    const { sim } = this, p = sim.plane!, c = sim.chute!;
    if (sim.mode === 'plane') {
      if (p.crashed) { this.once('crash', 'R поставит новый самолёт на полосу', 5000); return; }
      this.told.delete('crash');
      const v = p.speed * 3.6, up = this.settings.pitch === 'stick' ? '↓' : '↑';
      if (p.onGround && p.throttle < 0.3 && v < 10) this.once('gas', 'Держите W до полного газа', 5000);
      if (p.onGround && v > 100 && p.throttle > 0.5) this.once('lift', `Отрывайтесь: держите ${up}`, 4000);
      if (!p.onGround && p.height > 70 && p.gearDown) this.once('gear', 'Уберите шасси (G) и закрылки (F)', 5000);
      if (!p.onGround && Math.hypot(p.pos.x, p.pos.z) < 2500 && p.height > 250) this.once('jump', 'Внизу центр города. E: прыгнуть с парашютом', 6000);
      if (sim.turningBack) this.once('edge', 'Дальше только горы: самолёт разворачивается', 4000); else this.told.delete('edge');
    } else if (sim.mode === 'heli') this.hovering();
    else if (sim.mode === 'fall') {
      if (!c.opening && c.height < 420) this.once('pull', 'Пора: E раскроет парашют', 4000);
      if (c.opening && c.height < 25) this.once('flare', 'Держите S: сядете мягче', 3000);
    }
    if (sim.touchdown) {
      sim.touchdown = false;
      this.told.delete('pull'); this.told.delete('flare');
      const { x, z } = sim.walker.pos;
      this.hud.say(sim.model.kind === 'city' && sim.model.inside(x, z) ? 'Вы на земле. Машина ждёт рядом, она отмечена на карте' : 'Вы на земле. R вернёт в центр, к машине', 5000);
    }
    if (p.touch > 0) {
      if (p.touch > 3 && !p.crashed) this.view.chase.kick(p.touch / 14);
      if (sim.mode === 'plane' && p.touch > 0.5 && !p.crashed && this.flown > 6) this.hud.say(p.touch < 1.5 ? 'Мягкая посадка' : p.touch < 3.2 ? 'Посадка' : 'Жёсткая посадка');
      if (p.onGround) this.flown = 0;
      this.audio.squeak = p.crashed ? 0 : p.touch; this.audio.crash = p.crashed ? p.touch : 0; p.touch = 0;
    }
    if (!p.onGround && sim.mode === 'plane') this.flown += STEP;
    if (c.jerk > 0) { this.view.chase.kick(0.35); this.audio.jerk = c.jerk; c.jerk = 0; }
  }
  /** Вертолёт: первые шаги, посадка и удары. */
  private hovering(): void {
    const { sim } = this, h = sim.heli!;
    if (h.crashed) this.once('wreck', 'R поставит новый вертолёт на площадку', 5000);
    else {
      this.told.delete('wreck');
      if (h.onGround && h.rpm < 0.5) this.once('rotor', 'Держите W: винт раскрутится, и вертолёт взлетит', 5000);
      if (h.height > 14) this.once('arrows', 'Стрелки: лететь, A и D: повернуться. Отпустите всё, и вертолёт зависнет', 7000);
      if (h.height > 30 && this.flown > 22) this.once('roofs', 'Садиться можно и на плоские крыши', 5000);
      if (sim.turningBack) this.once('edge', 'Дальше только горы: вертолёт разворачивается', 4000); else this.told.delete('edge');
    }
    if (h.hit > 0) { this.view.chase.kick(0.1 + h.hit / 18); this.audio.bang = h.hit; if (!h.crashed) this.once('blade', 'Осторожно: винт задевает стены и деревья', 3500); h.hit = 0; }
    if (h.touch > 0) {
      if (h.touch > 2.5) this.view.chase.kick(h.touch / 14);
      if (h.crashed) this.audio.crash = h.touch; else { this.audio.bang = h.touch * 0.5; if (this.flown > 6) this.hud.say(h.touch < 1.6 ? 'Мягкая посадка' : h.touch < 3.5 ? 'Посадка' : 'Жёсткая посадка'); }
      this.flown = 0; h.touch = 0;
    }
    if (h.onGround) this.flown = 0; else this.flown += STEP;
  }
  /** Сколько секунд прошло с отрыва: по ним отличаем посадку от прыжка по неровностям. */
  private flown = 0;

  private toPlane(): void { if (this.sim.toPlane()) this.aboard(); }
  private toHeli(): void { if (this.sim.toHeli()) this.aboard(); }
  private aboard(): void {
    this.told.clear(); this.flown = 0;
    this.wasMode = this.input.mode = this.sim.mode;
    this.hud.mode(this.sim.mode);
    this.moved = 0;
    this.view.snap();
  }

  private save(): void {
    const { wallet, career } = this.sim;
    if (!career || this.frozen || this.intro) return;
    this.savedVersion = wallet.saved; this.saveTimer = 0;
    const s = snapshot(this.sim);
    if (s) writeSave(s);
    writeQuests(this.sim); this.records.tick(); this.sim.quests?.begin(today());
  }

  /** Улица, край карты, колесо в арыке. */
  private notices(dt: number): void {
    const { sim } = this;
    if (sim.plane) this.coach();
    const { fair } = sim;
    if (fair?.on === 'coaster' && fair.time < 1) this.once('sled', 'W: отпустить тормоз, S: притормозить, V: вид глазами', 6000);
    if (fair?.done) { this.hud.say(fair.done === 'coaster' ? `Круг за ${clock(fair.time)}, разогнались до ${Math.round(fair.top * 3.6)} км/ч` : 'Круг на колесе закончен', 5000); fair.done = ''; }
    if (sim.arrived >= 0) { this.hud.say(sim.arrived ? (sim.cable!.way.spec.name === 'Кок-Тобе' ? 'Кок-Тобе. Смотровая внизу по лестнице, с помоста можно прыгнуть' : sim.cable!.way.spec.name) : 'Нижняя станция. R подгонит машину', 6000); sim.arrived = -1; }
    if (sim.dropped) { sim.dropped = false; this.hud.say('Приехали: дальше пешком. R подгонит вашу машину', 5000); }
    if (sim.soaked) { sim.soaked = false; this.look(); this.hud.say('Здесь глубоко. Вас вернули на дорогу'); }
    if (sim.leftMap) { sim.leftMap = false; this.look(); this.hud.say('Дальше города пока нет'); }
    if (sim.model.kind !== 'city') return;
    this.inDitch = sim.inCar && sim.car.wheelsInDitch > 0 && sim.car.speed < 1.5 ? this.inDitch + dt : Math.min(0, this.inDitch + dt);
    if (this.inDitch > 1.5) { this.inDitch = -8; this.hud.say('Колесо в арыке. R вернёт на дорогу'); }
    if ((this.streetTimer -= dt) > 0) return;
    this.streetTimer = 0.5;
    this.view.panel.street = sim.model.streetAt(sim.player.x, sim.player.z);
    this.hud.showStreet(sim.waiting ? 'Загружаем улицу…' : sim.height > 160 ? '' : sim.model.streetAt(sim.player.x, sim.player.z));
  }

  /** Камера сразу встаёт на место, без перелёта. */
  private look(): void { this.view.snap(); }

  private door(): void {
    const { sim, hud } = this, r = sim.door();
    if (r === 'far') hud.say('Машина далеко. R подгонит вашу к вам');
    else if (r === 'cycle') this.saddled();
    else if (r === 'blocked' && sim.walker.mount) hud.say('Сначала остановитесь: S тормозит');
    else if (r === 'blocked') hud.say('Дверь не открыть: рядом стена');
    else if (r === 'braking') hud.say('Тормозим, чтобы выйти');
    else if (r === 'rolling') hud.say('Сначала остановитесь: держите пробел');
    else if (r === 'queue') hud.say('Кабинка подходит');
    else if (r === 'ask') this.online.halt();
    else if (r === 'soar') hud.say('A и D: поворот, W: быстрее, S: тормоз. Город прямо под вами', 6000);
    else if (r === 'low') hud.say('Слишком низко: купол не успеет раскрыться');
  }

  private action(a: Action): void {
    if (a === 'stats') { this.hud.toggleStats(); return; }
    if (this.stopped) return;
    if (this.probe) { if (a === 'menu') location.reload(); return; }
    if (this.intro) { if (a === 'menu') this.paused = this.hud.toggleMenu(); return; }
    if (this.camera?.open) { if (a === 'menu') this.camera.back(); else if (a === 'photo') this.camera.snap(); return; }
    if (this.atlas?.open) { if (a === 'menu' || a === 'map') this.atlas.hide(); return; }
    if (a === 'menu') { this.paused = this.audio.paused = this.hud.toggleMenu(); if (this.paused) this.input.release(); return; }
    if (this.paused) return;
    if ((a === 'yes' || a === 'more' || a === 'no') && this.decide(a)) return;
    if (a === 'talk') { this.online.open(); return; }
    if (a === 'cycle') this.remount();
    else if (a === 'door') this.door();
    else if (a === 'recover') { this.recovered(); }
    else if (a === 'map') this.chart();
    else if (a === 'photo') this.photo();
    else if (a === 'gear') this.gear();
    else if (a === 'flaps') this.flaps();
    else if (a === 'radio') this.tune();
    else if (a === 'lights') { if (this.sim.inCar) { const b = (this.sim.beam = ((this.sim.beam + 1) % 3) as 0 | 1 | 2); this.hud.say(['Фары включаются сами', 'Дальний свет', 'Фары выключены'][b]!, 1800); } }
    else if (a === 'camera') this.view.chase.next(this.sim.inCar);
    else if (a === 'mute') {
      this.settings.volume = this.settings.volume > 0 ? 0 : 1;
      this.applySettings();
      this.hud.say(this.settings.volume > 0 ? 'Звук включён' : 'Звук выключен');
    }
  }

  private camera: PhotoMode | null = null;
  /** Режим фото: всё замирает, камера отходит от героя. */
  private photo(): void {
    const { sim, view } = this;
    if (sim.mode === 'cabin' || sim.mode === 'ride' || sim.rally?.on) { this.hud.say('Здесь фото не снять: сначала доедьте', 2500); return; }
    this.camera ??= new PhotoMode(sim, view, this.input, view.renderer.domElement, () => this.audio.menu('pick', 1.7), () => { this.paused = this.audio.paused = false; this.audio.unlock(); this.input.grab(); });
    this.paused = this.audio.paused = true; this.input.release(); this.hud.hush(); this.camera.show();
  }

  private atlas: BigMap | null = null;
  /** Большая карта: игра стоит, пока она открыта. */
  private chart(): void {
    const { sim } = this, { model } = sim;
    if (model.kind !== 'city' || !sim.guide) return;
    this.atlas ??= new BigMap(sim, model, {
      lead: (p) => { this.toTrial = false; this.hud.say(sim.lead({ id: 'map', title: p.title, x: p.x, z: p.z }) ? (sim.onFoot ? 'Садитесь в машину: дорога на карте' : 'Дорога на карте') : 'Туда на машине не проехать', 3500); },
      ride: (p) => { void this.summon(p); },
      closed: () => { this.paused = this.audio.paused = false; this.audio.unlock(); this.input.grab(); },
    });
    this.paused = this.audio.paused = true; this.input.release(); this.atlas.show();
  }
  /** Вызвать машину: занавес, место догружается, игрок уже там. */
  private async summon(p: Spot): Promise<void> {
    const { sim, hud } = this, { model } = sim;
    if (model.kind !== 'city' || this.setting) return;
    const why = this.tied(); if (why) { hud.say(why, 3500); return; }
    if (sim.craft && !sim.craft.onGround) { hud.say('Сначала посадите машину: в воздухе её не бросить', 3500); return; }
    const pose: Pose = { ...model.spawn }; model.nearestRoadPose(p.x, p.z, sim.car.yaw, pose);
    if (Math.hypot(pose.x - p.x, pose.z - p.z) > CONFIG.atlas.reach) { hud.say('Там нет дороги: выберите место ближе к улице', 3500); return; }
    const curtain = document.getElementById('curtain')!; curtain.classList.add('on'); await new Promise((r) => setTimeout(r, 300));
    const ok = await this.move(pose); curtain.classList.remove('on'); hud.say(ok ? `Вы на месте: ${p.title}` : 'Не получилось, попробуйте ещё раз', 3000);
  }

  /** Последнее, на чём ездили: B достаёт его же. */
  private lastCycle: 1 | 2 = 1;
  private remount(): void {
    const { sim } = this, { walker: w } = sim;
    if (!sim.onFoot) { if (sim.inCar) this.hud.say('Сначала выйдите из машины: E'); return; }
    if (sim.model.kind !== 'city' || w.down > 0) return;
    if (w.mount && Math.abs(w.cycle.v) > 1.5) { this.hud.say('Остановитесь, чтобы пересесть'); return; }
    if (sim.mount(w.mount ? (w.mount === 1 ? 2 : 1) : this.lastCycle)) this.saddled();
  }
  private saddled(): void {
    const kind = this.sim.walker.mount;
    if (kind) { this.lastCycle = kind; this.hud.say(kind === 1 ? 'Велосипед' : 'Электросамокат: не быстрее 25 км/ч', 2200); }
  }

  private tune(): void {
    if (!this.sim.inCar) return;
    this.settings.dial = (this.settings.dial + 1) % (STATIONS.length + 1);
    saveSettings(this.settings);
    this.audio.station = this.settings.dial;
    this.hud.station(this.settings.dial ? `♪ ${STATIONS[this.settings.dial - 1]!}` : 'Радио выключено');
  }

  private recovered(): void {
    const { sim } = this, far = sim.onFoot && sim.model.kind === 'city' && !sim.model.inside(sim.player.x, sim.player.z);
    if (sim.mode === 'fall' || sim.mode === 'ride') return;
    sim.recover();
    if (sim.onFoot && !far) this.hud.say('Машина ждёт на ближайшей дороге'); else this.look();
  }
  private gear(): void {
    const { plane: p, mode } = this.sim;
    if (mode !== 'plane' || !p || p.crashed) return;
    if (p.onGround) { this.hud.say('Шасси убирают в воздухе'); return; }
    p.gearDown = !p.gearDown;
  }
  private flaps(): void { const { plane: p, mode } = this.sim; if (mode === 'plane' && p) p.flaps = (p.flaps + 1) % 3; }

  /** wipe: стереть и заработок. */
  private restart(wipe: boolean, at?: Pose): void {
    const { sim, view } = this;
    sim.resetProps();
    sim.restart(at, at !== undefined);
    if (wipe) { clearSave(); sim.clock.hours = CONFIG.clock.start; sim.career?.reset(); if (sim.race) { sim.race.best = null; sim.race.medal = 3; } sim.rally?.records.fill(null); this.bestSaved = 0; sim.wallet.money = 0; sim.driver.recall(0); sim.trials?.recall({}); sim.missions?.recall({}); sim.quests?.reset(); sim.apples?.reset(); this.wallet?.settle(); }
    view.skids.clear();
    view.smoke.clear();
    this.wasMode = this.input.mode = sim.mode;
    this.hud.mode(sim.mode);
    this.look();
  }

  private applySettings(): void {
    this.tune3d(true);
    this.view.crowd.become(this.settings.hero, this.settings.wear[this.settings.hero]);
    this.audio.volume = this.settings.volume;
    this.audio.radio = this.settings.radio; this.audio.station = this.settings.dial;
    this.sim.clock.mode = this.settings.time;
    this.sim.setSeason(this.settings.season); this.sim.lawless = this.settings.law === 'off'; this.view.season(this.settings.season); document.body.dataset.season = this.settings.season;
    this.sim.weather.mode = this.settings.weather;
    if (this.sim.lawless) this.sim.police?.reset();
    this.view.daylight.air = this.settings.air;
    this.input.stick = this.settings.pitch === 'stick';
    this.hud.pitchHint(this.input.stick);
    if (this.sim.plane) this.sim.plane.mode = this.sim.heli!.mode = this.settings.flight;
  }

  private readonly power = probePower();
  private readonly first = this.power === 'soft' ? R.softTier : isTouch() ? R.tiers.length - 2 : this.power === 'weak' ? R.weakTier : R.autoTier;
  /** Лучшая ступень, до которой «Авто» поднимается само, если сил хватает. */
  private readonly best = this.power === 'soft' ? R.softTier : isTouch() ? R.lowTier : this.power === 'weak' ? R.mediumTier : R.autoTier;
  private auto = this.judge(recallTier(this.first, R.tiers.length - 1));
  private judge(tier: number): AutoQuality { return new AutoQuality(tier, R.tiers.length - 1, this.best, R.lowTier); }
  private readonly beat = new Pace();
  private warned = false;
  private chosen = '';
  /** Качество, тени, трава и число машин. fresh: игрок сам поменял настройки. */
  private tune3d(fresh: boolean): void {
    const s = this.settings;
    if (fresh && this.chosen && this.chosen !== s.quality) this.auto = this.judge(this.first);
    this.chosen = s.quality;
    const tier = s.quality === 'high' ? 0 : s.quality === 'medium' ? R.mediumTier : s.quality === 'low' ? R.lowTier : this.auto.tier;
    this.view.use(tier, s.shadows === 'full', s.grass === 'on');
    this.sim.density = Math.min(R.tiers[tier]!.crowd, R.crowds[s.crowd]);
    this.stats.tier = tier;
  }

  private measure(now: number, elapsed: number): void {
    this.frames++;
    this.worst = Math.max(this.worst, elapsed);
    const span = now - this.windowStart;
    if (span < 500) return;
    const s = this.stats;
    s.fps = (this.frames * 1000) / span;
    s.frameMs = span / this.frames;
    s.worstMs = this.worst;
    s.simMs = this.simTime / this.frames;
    const info = this.view.renderer.info.render;
    s.calls = info.drawCalls;
    s.triangles = info.triangles;
    s.tiles = this.view.tiles;
    s.scale = this.view.resolutionScale;
    if (this.hud.statsVisible) this.hud.showStats(s);
    // Две секунды подряд ниже порога: немного снижаем качество. Во время загрузки за меню не судим.
    s.even = this.settings.quality === 'auto' && this.auto.even;
    const floor = Math.min(CONFIG.render.lowFps, this.settings.fpsLimit * 0.83);
    if (this.settings.quality === 'auto' && !this.paused && !this.intro && !this.probe && this.auto.sample(s.fps, floor)) { this.tune3d(false); rememberTier(this.auto.tier); }
    if (!this.warned && this.auto.beaten && s.fps < 20 && !this.intro) { this.warned = true; this.hud.say('Компьютер не успевает. Закройте другие вкладки, в меню уменьшите число машин', 7000); }
    this.frames = this.simTime = this.worst = 0;
    this.windowStart = now;
  }

  /** Сценарии проверки не трогают сохранение игрока. */
  frozen = new URLSearchParams(location.search).has('test') && !new URLSearchParams(location.search).has('save');

  /** Для сценариев (?test): прожить seconds с заданным вводом и нарисовать кадр. */
  play(seconds: number, drive: Partial<DriveInput & WalkInput & FlyInput> = {}, draw = true): void {
    this.paused = true;
    const input: DriveInput = { throttle: 0, brake: 0, steer: 0, handbrake: false, ...drive }, walk: WalkInput = { ...emptyWalk(), ...drive }, fly: FlyInput = { ...emptyFly(), ...drive };
    for (let t = 0; t < seconds; t += STEP) this.advance(STEP, input, walk, fly);
    if (draw) this.view.render();
  }

  resume(): void { this.paused = false; this.last = 0; }
}
