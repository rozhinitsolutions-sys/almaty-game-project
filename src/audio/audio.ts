import { CONFIG } from '../config';
import { CAR, HORN } from '../sim/friends';
import type { Simulation } from '../sim/simulation';
import { FOLDERS } from '../world/folders';
import { clamp, smoothstep } from '../world/math';
import { renderCue, type Cue } from './cues';
import { Radio, Records } from './radio';
import { ENGINE_STEPS, loopWeights, renderCrash, renderEcho, renderEngine, renderRoll, renderSqueal, type EngineVoice } from './synth';

/** С этого номера голоса принадлежат друзьям. */
const PALS = 1000;
const A = CONFIG.audio;

/** Чужая машина рядом: шорох шин и мотор, громче и правее или левее по положению. */
interface Voice { id: number; road: GainNode; tone: BiquadFilterNode; motor: GainNode; src: AudioBufferSourceNode; pan: StereoPannerNode; near: number }

/** Звук целиком процедурный. Браузер разрешает его только после действия игрока. */
export class GameAudio {
  private ctx: AudioContext | null = null;
  /** Выход браузера. Появляется с первым нажатием в меню, а звуки улицы (`ctx`) строятся только с началом игры. */
  private live: AudioContext | null = null;
  private readonly cues = new Map<Cue, AudioBuffer>();
  private master!: GainNode;
  private engineFilter!: BiquadFilterNode;
  private readonly loops: { src: AudioBufferSourceNode | null; gain: GainNode; rpm: number; load: boolean; index: number }[] = [];
  private readonly weights = new Float32Array(ENGINE_STEPS.length);
  private skid!: GainNode;
  private skidTone!: BiquadFilterNode; private skidLoop!: AudioBufferSourceNode;
  private roll!: GainNode; private rollLoop!: AudioBufferSourceNode;
  /** Всё уличное; стёкла салона; отзвук домов и тоннеля. */
  private street!: GainNode; private glass!: BiquadFilterNode; private echo!: GainNode; private vault!: GainNode;
  /** Камера в салоне. Кладёт игра. */
  cabin = false;
  private under = false; private probe = 0;
  /** Мотор, который сейчас звучит, и какие петли ещё готовятся. */
  private voice: EngineVoice | null = null; private red = 0; private todo = 0; private frame = 0;
  private readonly motors = new Map<string, AudioBuffer>();
  private readonly crashes: AudioBuffer[] = [];
  private tapes: Records | null = null; private song: { src: AudioBufferSourceNode; gain: GainNode } | null = null; private singing = false;
  private gravel!: GainNode;
  private wind!: GainNode;
  private noise!: AudioBuffer;
  private hum!: GainNode;
  private crickets!: GainNode;
  private rain!: GainNode;
  private rainTone!: BiquadFilterNode;
  private prop!: { out: GainNode; tone: BiquadFilterNode; saw: OscillatorNode; low: OscillatorNode; chop: OscillatorNode };
  private horn!: GainNode;
  private klaxon!: GainNode; private hiss = 0;
  private rush!: GainNode;
  private rushTone!: BiquadFilterNode;
  /** События полёта: касание полосы, удар, рывок купола. Игра кладёт силу, звук забирает. */
  squeak = 0;
  crash = 0;
  jerk = 0;
  /** Удар корпуса вертолёта. */
  bang = 0;
  private readonly voices: Voice[] = [];
  private readonly near = new Float32Array(A.voices);
  private readonly who = new Int32Array(A.voices);
  private load = 0;
  private stepped = 0;
  private bird = 2;
  private wasOnFoot = true;
  private lastImpact = -1;
  volume = 1;
  /** Радио: громкость 0..1 и станция, 0 выключено. */
  radio = 0.6;
  station = 0;
  private tuner: Radio | null = null;
  private siren!: { osc: OscillatorNode; gain: GainNode; pan: StereoPannerNode };
  paused = false;

  private hold(ctx: BaseAudioContext, data: Float32Array<ArrayBuffer>): AudioBuffer { const b = ctx.createBuffer(1, data.length, ctx.sampleRate); b.copyToChannel(data, 0); return b; }
  private records(ctx: AudioContext): Records { return (this.tapes ??= new Records(ctx, `${new URL('.', document.baseURI).href}${FOLDERS.data}`)); }

  /** Музыка экрана старта. Начинается с первым нажатием: раньше браузер не разрешает. */
  theme(on: boolean): void {
    if (on === this.singing) return;
    if (!on) { this.singing = false; const s = this.song; this.song = null; if (s && this.live) { s.gain.gain.setTargetAtTime(0, this.live.currentTime, 0.5); s.src.stop(this.live.currentTime + 2.5); } return; }
    if (this.volume <= 0 || this.radio <= 0) return;
    const ctx = this.wake();
    if (!ctx) return;
    this.singing = true;
    this.records(ctx).get(CONFIG.radio.theme).then((b) => {
      if (!this.singing || this.song) return;
      const src = ctx.createBufferSource(), gain = ctx.createGain(); src.buffer = b; src.loop = true; gain.gain.value = 0; gain.gain.setTargetAtTime(CONFIG.radio.themeLevel * this.volume * this.radio, ctx.currentTime, 0.8);
      src.connect(gain).connect(ctx.destination); src.start(); this.song = { src, gain };
    }, () => { this.singing = false; });
  }

  /** Петли мотора под машину игрока: по одной за кадр, чтобы смена машины не дёргала картинку. */
  private tuneEngine(ctx: AudioContext, voice: EngineVoice, red: number): void {
    if (voice !== this.voice || red !== this.red) { this.voice = voice; this.red = red; this.todo = this.loops.length; }
    if (!this.todo || (this.frame++ % 3)) return;
    const l = this.loops[--this.todo]!, name = `${voice.electric ? 'e' : ''}${voice.cylinders}/${voice.pipe}/${red}/${this.todo}`; l.rpm = ENGINE_STEPS[l.index]! * red;
    let b = this.motors.get(name); if (!b) this.motors.set(name, (b = this.hold(ctx, renderEngine(voice, l.rpm, l.load ? 1 : 0, ctx.sampleRate))));
    const src = ctx.createBufferSource(); src.buffer = b; src.loop = true; src.connect(l.gain); src.start();
    l.src?.stop(); l.src = src;
  }

  private wake(): AudioContext | null {
    if (!this.live) try { this.live = new AudioContext(); } catch { return null; }
    if (this.live.state === 'suspended') void this.live.resume();
    return this.live;
  }

  /** Звук меню. Идёт мимо общей громкости улицы, поэтому слышен и на паузе. Наведение не будит звук: браузер ждёт нажатия. */
  menu(cue: Cue, rate = 1): void {
    if (this.volume <= 0 || (cue === 'hover' && this.live?.state !== 'running')) return;
    const ctx = this.wake();
    if (!ctx) return;
    let buffer = this.cues.get(cue);
    if (!buffer) { const data = renderCue(cue, ctx.sampleRate); buffer = ctx.createBuffer(1, data.length, ctx.sampleRate); buffer.copyToChannel(data, 0); this.cues.set(cue, buffer); }
    const src = ctx.createBufferSource(), g = ctx.createGain();
    // Повторы чуть разной высоты: одинаковые звуки подряд режут слух.
    src.buffer = buffer; src.playbackRate.value = rate * (cue === 'hover' || cue === 'pick' ? 0.97 + Math.random() * 0.06 : 1);
    g.gain.value = A.menu * this.volume;
    src.connect(g).connect(ctx.destination); src.start();
    src.onended = () => { g.disconnect(); };
  }

  /** Вызывать из обработчика клавиши или клика. */
  unlock(): void {
    if (this.ctx) { if (this.ctx.state === 'suspended' && !this.paused) void this.ctx.resume(); return; }
    const ctx = this.wake();
    if (!ctx) return;
    this.ctx = ctx;
    this.master = ctx.createGain();
    this.master.gain.value = 0;
    const comp = ctx.createDynamicsCompressor();
    this.master.connect(comp).connect(ctx.destination);
    // Улица: в салоне стёкла срезают верх, снаружи дома отвечают эхом, в тоннеле — долгим гулом.
    this.street = ctx.createGain(); this.glass = ctx.createBiquadFilter(); this.glass.type = 'lowpass'; this.glass.Q.value = 0.4; this.glass.frequency.value = 18000;
    this.street.connect(this.glass).connect(this.master);
    const echo = (seconds: number, first: number) => {
      const room = ctx.createConvolver(), g = ctx.createGain(), ir = ctx.createBuffer(2, Math.round(seconds * 1.2 * ctx.sampleRate), ctx.sampleRate);
      for (let k = 0; k < 2; k++) ir.copyToChannel(renderEcho(seconds, first, k, ctx.sampleRate), k);
      room.normalize = false; room.buffer = ir; g.gain.value = 0; this.glass.connect(g).connect(room).connect(this.master);
      return g;
    };
    this.echo = echo(0.9, 0.03); this.vault = echo(2.1, 0.012);

    this.tuner = new Radio(ctx, this.master, this.records(ctx));
    const osc = ctx.createOscillator(), soft = ctx.createBiquadFilter(), wail = ctx.createGain(), pan = ctx.createStereoPanner();
    osc.type = 'sawtooth'; soft.type = 'lowpass'; soft.frequency.value = 2100; wail.gain.value = 0;
    osc.connect(soft).connect(wail).connect(pan).connect(this.street); osc.start();
    this.siren = { osc, gain: wail, pan };

    this.engineFilter = ctx.createBiquadFilter();
    this.engineFilter.type = 'lowpass';
    this.engineFilter.Q.value = 0.6;
    this.engineFilter.connect(this.street);
    for (let index = 0; index < ENGINE_STEPS.length; index++) for (const load of [false, true]) {
      const gain = ctx.createGain(); gain.gain.value = 0; gain.connect(this.engineFilter);
      this.loops.push({ src: null, gain, rpm: 1000, load, index });
    }

    this.noise = ctx.createBuffer(1, ctx.sampleRate * 2, ctx.sampleRate);
    const d = this.noise.getChannelData(0);
    for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
    const noiseLoop = () => {
      const s = ctx.createBufferSource();
      s.buffer = this.noise;
      s.loop = true;
      s.start(0, Math.random());
      return s;
    };
    const band = (type: BiquadFilterType, f: number, q: number) => {
      const b = ctx.createBiquadFilter();
      b.type = type; b.frequency.value = f; b.Q.value = q;
      return b;
    };
    const gain = (v: number, to: AudioNode) => {
      const g = ctx.createGain();
      g.gain.value = v;
      g.connect(to);
      return g;
    };
    const loop = (data: Float32Array<ArrayBuffer>) => { const q = ctx.createBufferSource(); q.buffer = this.hold(ctx, data); q.loop = true; q.start(0, Math.random()); return q; };
    this.skid = gain(0, this.street); this.skidLoop = loop(renderSqueal(ctx.sampleRate)); this.skidTone = band('lowpass', 2600, 0.5);
    this.skidLoop.connect(this.skidTone).connect(this.skid);
    this.roll = gain(0, this.street); this.rollLoop = loop(renderRoll(ctx.sampleRate)); this.rollLoop.connect(this.roll);
    this.gravel = gain(0, this.street);
    noiseLoop().connect(band('lowpass', 420, 0.7)).connect(this.gravel);
    this.wind = gain(0, this.street);
    noiseLoop().connect(band('bandpass', 480, 0.4)).connect(this.wind);
    this.hum = gain(0, this.street);
    noiseLoop().connect(band('lowpass', 210, 0.4)).connect(this.hum);
    noiseLoop().connect(band('bandpass', 900, 0.3)).connect(gain(0.1, this.hum));
    // Сверчки: высокий тон, прерываемый двумя медленными волнами.
    this.rain = gain(0, this.street); this.rainTone = band('lowpass', 5200, 0.3);
    noiseLoop().connect(band('highpass', 900, 0.3)).connect(this.rainTone).connect(this.rain);
    this.crickets = gain(0, this.street);
    const chirp = gain(0, this.crickets), tone = ctx.createOscillator(), beat = ctx.createOscillator(), depth = ctx.createGain();
    depth.gain.value = 0.5; depth.connect(chirp.gain);
    tone.frequency.value = 4300; beat.type = 'square'; beat.frequency.value = 13; tone.connect(chirp); beat.connect(depth); tone.start(); beat.start();
    // Винт: низкий рокот лопастей, над ним рваный шум воздуха с той же частотой.
    const out = gain(0, this.street), low = ctx.createOscillator(), saw = ctx.createOscillator(), chop = ctx.createOscillator(), propTone = band('lowpass', 600, 0.5), air = gain(0.35, out), beatDepth = ctx.createGain();
    saw.type = 'sawtooth'; low.type = 'square'; chop.type = 'sawtooth'; beatDepth.gain.value = 0.3;
    saw.connect(gain(0.3, propTone)); low.connect(gain(0.16, propTone)); propTone.connect(out);
    noiseLoop().connect(band('bandpass', 520, 0.5)).connect(air); chop.connect(beatDepth).connect(air.gain);
    for (const o of [saw, low, chop]) o.start();
    this.prop = { out, tone: propTone, saw, low, chop };
    this.horn = gain(0, this.street);
    this.rubber = gain(0, this.street); this.rubberTone = band('bandpass', 600, 0.6); noiseLoop().connect(this.rubberTone).connect(this.rubber);
    this.whine = gain(0, this.street); this.whineTone = ctx.createOscillator(); this.whineTone.type = 'triangle'; this.whineTone.connect(this.whine); this.whineTone.start();
    this.klaxon = gain(0, this.street);
    for (const f of [392, 494]) { const o = ctx.createOscillator(); o.type = 'sawtooth'; o.frequency.value = f; o.connect(band('lowpass', 2300, 0.7)).connect(this.klaxon); o.start(); }
    const reed = ctx.createOscillator(); reed.type = 'sawtooth'; reed.frequency.value = 640; reed.connect(band('bandpass', 1300, 1.2)).connect(this.horn); reed.start();
    this.rush = gain(0, this.street); this.rushTone = band('bandpass', 420, 0.35);
    noiseLoop().connect(this.rushTone).connect(this.rush); noiseLoop().connect(band('lowpass', 160, 0.5)).connect(gain(0.7, this.rush));
    const other = this.hold(ctx, renderEngine(CONFIG.cars.cab.look.voice, 1900, 0.6, ctx.sampleRate));
    for (let k = 0; k < 6; k++) this.crashes.push(this.hold(ctx, renderCrash([0.15, 0.25, 0.5, 0.6, 0.9, 1][k]!, k, ctx.sampleRate)));
    for (let i = 0; i < A.voices; i++) {
      const pan = ctx.createStereoPanner(); pan.connect(this.street);
      const road = gain(0, pan), motor = gain(0, pan), tone = band('bandpass', 700, 0.5), src = ctx.createBufferSource();
      noiseLoop().connect(tone).connect(road);
      src.buffer = other; src.loop = true; src.connect(band('lowpass', 520, 0.5)).connect(motor); src.start(0, Math.random() * 0.5);
      this.voices.push({ id: -1, road, tone, motor, src, pan, near: 0 });
    }
    void ctx.resume();
  }

  update(sim: Simulation, heading: number, dt: number): void {
    const { ctx } = this, { car } = sim, inside = sim.inCar;
    if (!ctx) { car.impact = this.squeak = this.crash = this.jerk = this.bang = 0; if (sim.race) sim.race.chime = ''; if (sim.rally) sim.rally.chime = ''; return; }
    const now = ctx.currentTime;
    const set = (p: AudioParam, v: number, tau = 0.03) => p.setTargetAtTime(v, now, tau);
    set(this.master.gain, this.paused ? 0 : A.master * this.volume, 0.08);

    this.tuneEngine(ctx, car.spec.look.voice, car.spec.engine.redlineRpm);
    set(this.glass.frequency, this.cabin ? A.cabin : 18000, 0.08);
    // Над головой дорога или свод: звук не уходит.
    if (now > this.probe) { this.probe = now + 0.25; const { player, model } = sim; this.under = model.kind === 'city' && model.heightAt(player.x, player.z) - player.y > 3.2; }
    const open = Math.max(0, 1 - sim.height / 60); set(this.echo.gain, this.under ? 0 : A.street * open * (this.cabin ? 0.4 : 1), 0.3); set(this.vault.gain, this.under ? A.tunnel * (this.cabin ? 0.5 : 1) : 0, 0.3);
    const rpm = car.drivetrain.rpm;
    const k = car.drivetrain.rpm / car.spec.engine.redlineRpm;
    const throttle = car.drivetrain.shifting ? 0 : car.throttle;
    this.load += (throttle - this.load) * Math.min(1, dt * 14);
    loopWeights(k, this.weights);
    for (let i = 0; i < this.loops.length; i++) {
      const l = this.loops[i]!;
      const mix = l.load ? this.load : 1 - this.load;
      set(l.gain.gain, this.weights[l.index]! * Math.sqrt(mix) * A.engine * (inside ? 1 : 0) * (0.5 + 0.5 * k) * (l.load ? 1 : 0.62), inside ? 0.025 : 0.12);
      if (l.src) set(l.src.playbackRate, clamp(rpm / l.rpm, 0.5, 2), 0.02);
    }
    set(this.engineFilter.frequency, 700 + this.load * 2300 + k * 3200);

    let slip = 0;
    let grass = 0;
    for (let i = 0; i < 4; i++) {
      const w = car.wheels[i]!;
      if (!w.grounded) continue;
      if (w.loose) grass += 0.25; else slip = Math.max(slip, w.slip);
    }
    const squeal = smoothstep(1.6, 7, slip);
    set(this.skid.gain, squeal * A.skid, 0.04);
    set(this.skidLoop.playbackRate, 0.86 + squeal * 0.24, 0.06); set(this.skidTone.frequency, 1500 + squeal * 2600, 0.05);
    set(this.gravel.gain, grass * smoothstep(1, 22, car.speed) * 0.9, 0.06);
    const v = clamp(car.speed / 50, 0, 1);
    set(this.wind.gain, v * v * A.wind, 0.1);
    set(this.roll.gain, inside && car.grounded ? Math.min(1, car.speed / 32) * (1 - grass) * A.roll * (1 + sim.weather.wet * 0.5) : 0, 0.08); set(this.rollLoop.playbackRate, 0.7 + Math.min(1, car.speed / 45) * 0.75, 0.1);

    if (car.impact > 1 && now - this.lastImpact > 0.12) {
      this.lastImpact = now;
      this.thud(clamp(car.impact / 9, 0.08, 1));
    }
    car.impact = 0;
    if (sim.felled.clang > 0.05) { this.thud(sim.felled.clang * 0.7); sim.felled.clang = 0; }
    this.sky(ctx, sim);
    this.tuner!.update(this.paused || !(inside || sim.mode === 'ride') ? 0 : this.station, this.radio * A.radio, this.cabin);
    this.chase(ctx, sim, heading);
    const race = sim.rally?.chime ? sim.rally : sim.race;
    if (race?.chime) {
      const c = race.chime;
      race.chime = '';
      if (c === 'end') [523, 659, 784, 1047].forEach((f, i) => this.tone(ctx, f, now + i * 0.11, 0.35)); else this.tone(ctx, c === 'go' ? 988 : 494, now, c === 'go' ? 0.6 : 0.18);
    }
    this.city(ctx, sim, heading, dt);
  }

  private tone(ctx: AudioContext, f: number, at: number, len: number): void {
    const o = ctx.createOscillator(), g = ctx.createGain();
    o.type = 'triangle'; o.frequency.value = f;
    g.gain.setValueAtTime(0, at); g.gain.linearRampToValueAtTime(A.chime, at + 0.008); g.gain.setTargetAtTime(0, at + len * 0.5, len * 0.22);
    o.connect(g).connect(this.master); o.start(at); o.stop(at + len + 0.6);
  }

  /** Сирена патруля: вой издалека, рядом с остановленным молчит. */
  private chase(ctx: AudioContext, sim: Simulation, heading: number): void {
    const { police, player } = sim, now = ctx.currentTime, on = police?.phase === 'chase', { osc, gain, pan } = this.siren;
    const d = police?.distance ?? 1e9, dx = (police?.pos.x ?? 0) - player.x, dz = (police?.pos.z ?? 0) - player.z;
    gain.gain.setTargetAtTime(on ? A.siren * (30 / (30 + d)) * smoothstep(320, 120, d) : 0, now, 0.15);
    if (!on) return;
    // Вблизи сирена сбивается на частый вой.
    const fast = d < 45, k = 0.5 - 0.5 * Math.cos(now * (fast ? 13 : 2.4));
    osc.frequency.setTargetAtTime(560 + k * 760, now, 0.02);
    pan.pan.setTargetAtTime(clamp((dz * Math.sin(heading) - dx * Math.cos(heading)) / (d + 8), -0.85, 0.85), now, 0.1);
  }

  /** Самолёт, свист ветра и купол. */
  private sky(ctx: AudioContext, sim: Simulation): void {
    const { plane, chute, heli, player, mode } = sim, now = ctx.currentTime, set = (p: AudioParam, v: number, tau: number) => p.setTargetAtTime(v, now, tau);
    if (!plane || !chute || !heli) return;
    const mine = mode === 'plane', d = mine ? 0 : Math.hypot(plane.pos.x - player.x, plane.pos.y - player.y, plane.pos.z - player.z), rpm = plane.rpm;
    // Улетающий самолёт слышно издалека, стоящий на перроне молчит.
    const loud = plane.crashed || (!mine && !sim.ghost) ? 0 : (0.3 + rpm * 0.7) * (mine ? 1 : 26 / (26 + d)), blades = 12 + rpm * 78;
    // Вертолёт рядом перекрывает самолёт: три лопасти хлопают около восемнадцати раз в секунду.
    const own = mode === 'heli', away = own ? 0 : Math.hypot(heli.pos.x - player.x, heli.pos.y - player.y, heli.pos.z - player.z), chop = heli.crashed || heli.rpm < 0.03 || away > 900 || mine ? 0 : heli.rpm;
    if (chop > 0) {
      const beat = 3 + chop * 15.5, load = 0.55 + heli.throttle * 0.6;
      set(this.prop.out.gain, chop * load * A.rotor * (own ? 1 : 24 / (24 + away)), 0.06); set(this.prop.tone.frequency, 160 + chop * (260 + heli.throttle * 380), 0.08);
      set(this.prop.saw.frequency, beat, 0.05); set(this.prop.low.frequency, beat * 2, 0.05); set(this.prop.chop.frequency, beat, 0.05);
    } else {
      set(this.prop.out.gain, loud * A.prop, 0.06); set(this.prop.tone.frequency, 220 + rpm * 900, 0.08);
      set(this.prop.saw.frequency, blades, 0.05); set(this.prop.low.frequency, blades / 2, 0.05); set(this.prop.chop.frequency, blades, 0.05);
    }
    set(this.horn.gain, mine && plane.stall > 0.35 && !plane.crashed ? A.stallHorn : 0, 0.03);
    const v = mine ? plane.speed : own ? heli.speed : mode === 'fall' ? chute.speed * (1 - chute.open * 0.35) * 1.5 : 0, k = clamp(v / 95, 0, 1);
    set(this.rush.gain, k * k * A.rush * (mine || own ? 0.5 : 1), 0.12); set(this.rushTone.frequency, 260 + k * 700, 0.15);
    if (this.squeak > 0.5) { this.skid.gain.setValueAtTime(clamp(this.squeak / 5, 0.15, 0.7) * A.skid, now); this.tick(ctx, clamp(this.squeak / 6, 0.15, 0.8), 180, 0.2); }
    if (this.crash > 0) { this.thud(1); this.tick(ctx, 0.9, 2600, 0.5); }
    if (this.bang > 0) this.thud(clamp(this.bang / 8, 0.15, 0.9));
    if (this.jerk > 0) { this.tick(ctx, A.canopy, 900, 0.35); this.tick(ctx, A.canopy * 0.8, 260, 0.6); }
    this.squeak = this.crash = this.jerk = this.bang = 0;
  }

  /** Игровые события: монеты, звезда, новый уровень, трюк (чем выше множитель, тем выше нота), сгоревшая серия, ворота. */
  cheer(what: 'coins' | 'star' | 'level' | 'trick' | 'burn' | 'gate', k = 1): void {
    const { ctx } = this, p = A.chime;
    if (!ctx || this.paused) return;
    if (what === 'trick') { const f = 392 * 2 ** ([0, 2, 4, 7, 9, 12, 14, 16, 19, 21][Math.min(9, k - 1)]! / 12); this.note(ctx, 0, f, 0.1, p * 0.55); this.note(ctx, 0.05, f * 1.5, 0.16, p * 0.4); return; }
    if (what === 'star') { for (let i = 0; i < k; i++) this.note(ctx, i * 0.17, [784, 988, 1319][i]!, 0.34, p); return; }
    if (what === 'level') { for (const [i, f] of [523, 659, 784, 1047].entries()) this.note(ctx, i * 0.09, f, 0.4, p); return; }
    if (what === 'burn') { this.note(ctx, 0, 330, 0.16, p * 0.8); this.note(ctx, 0.12, 233, 0.34, p * 0.8); return; }
    if (what === 'gate') { this.note(ctx, 0, 880, 0.12, p * 0.8); this.note(ctx, 0.07, 1175, 0.22, p * 0.8); return; }
    // Монеты: короткие высокие ноты вразнобой и ясный конец.
    for (let i = 0; i < 5; i++) this.note(ctx, i * 0.055 + Math.random() * 0.02, 2100 + Math.random() * 1500, 0.09, p * 0.35);
    this.note(ctx, 0.3, 1047, 0.16, p); this.note(ctx, 0.42, 1319, 0.42, p);
  }
  private note(ctx: AudioContext, after: number, tone: number, long: number, power: number): void {
    const t = ctx.currentTime + after, g = ctx.createGain();
    g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(power, t + 0.008); g.gain.exponentialRampToValueAtTime(0.0006, t + long);
    g.connect(this.master);
    for (const [k, share] of [[1, 1], [2.01, 0.28]] as const) { const o = ctx.createOscillator(), q = ctx.createGain(); o.type = 'sine'; o.frequency.value = tone * k; q.gain.value = share; o.connect(q).connect(g); o.start(t); o.stop(t + long + 0.02); }
  }

  /** Всё, что звучит вокруг игрока. */
  private city(ctx: AudioContext, sim: Simulation, heading: number, dt: number): void {
    const now = ctx.currentTime, { player, traffic, walker, clock } = sim, inside = sim.inCar || sim.mode === 'ride', high = Math.max(0, 1 - sim.height / 130), cabin = (inside ? 0.45 : sim.craft ? 0.25 : 1) * high;
    const set = (p: AudioParam, v: number, tau: number) => p.setTargetAtTime(v, now, tau);
    // Пять ближайших машин.
    const { near, who, voices } = this, rx = -Math.cos(heading), rz = Math.sin(heading);
    near.fill(A.hear); who.fill(-1);
    let busy = 0;
    if (traffic) for (const c of traffic.cars) {
      if (!c.on) continue;
      const d = Math.hypot(c.x - player.x, c.z - player.z);
      if (d < 180) busy += c.v / (30 + d);
      if (c.horn <= 0) { if (c.id === this.lastHorn) this.lastHorn = -1; } else if (d < 90 && c.id !== this.lastHorn) { this.lastHorn = c.id; this.beep(ctx, 0.3 + (c.id % 3) * 0.12, (A.horn * cabin * 12) / (12 + d), c.id); }
      if (d >= near[near.length - 1]!) continue;
      let k = near.length - 1;
      for (; k > 0 && near[k - 1]! > d; k--) { near[k] = near[k - 1]!; who[k] = who[k - 1]!; }
      near[k] = d; who[k] = c.id;
    }
    // Машины друзей звучат теми же голосами: их номера идут после потока.
    for (const f of sim.friends.list) {
      const { pos, speed } = f.car, d = f.on ? Math.hypot(pos.x - player.x, pos.z - player.z) : Infinity, honk = f.on && f.mode === CAR && (f.state.flags & HORN) !== 0;
      if (honk && d < 160 && now > this.friendHorn[f.slot]!) { this.friendHorn[f.slot] = now + 0.3; this.beep(ctx, 0.3, (A.horn * cabin * 12) / (12 + d), f.slot); }
      if (d >= near[near.length - 1]! || (f.mode !== CAR && speed < 0.5)) continue;
      let k = near.length - 1;
      for (; k > 0 && near[k - 1]! > d; k--) { near[k] = near[k - 1]!; who[k] = who[k - 1]!; }
      near[k] = d; who[k] = PALS + f.slot;
    }
    // Голос остаётся за своей машиной, пока она среди ближайших.
    for (const v of voices) if (v.id >= 0 && !who.includes(v.id)) v.id = -1;
    for (let k = 0; k < who.length; k++) {
      const id = who[k]!;
      if (id < 0 || voices.some((v) => v.id === id)) continue;
      const v = voices.find((q) => q.id < 0 && q.near < 0.02);
      if (v) v.id = id;
    }
    for (const v of voices) {
      let loud = 0;
      const pal = v.id >= PALS ? sim.friends.list[v.id - PALS]!.car : null, c = pal ? null : v.id >= 0 ? traffic?.cars[v.id] : null;
      if (pal || c) {
        const dx = (pal ? pal.pos.x : c!.x) - player.x, dz = (pal ? pal.pos.z : c!.z) - player.z, go = pal ? pal.speed : c!.v, d = Math.hypot(dx, dz), fade = Math.max(0, 1 - d / A.hear);
        loud = (fade * fade * 9) / (5 + d);
        set(v.pan.pan, clamp((dx * rx + dz * rz) / (d + 4), -0.85, 0.85), 0.06);
        set(v.road.gain, loud * smoothstep(1, 16, go) * A.pass * cabin, 0.08); set(v.tone.frequency, 420 + go * 38, 0.1);
        set(v.motor.gain, loud * 0.55 * A.pass * cabin, 0.1); set(v.src.playbackRate, 0.75 + (go % 9) * 0.07, 0.15);
      } else { set(v.road.gain, 0, 0.1); set(v.motor.gain, 0, 0.1); }
      v.near += (loud - v.near) * Math.min(1, dt * 8);
    }
    set(this.klaxon.gain, sim.horn && !this.paused ? A.horn * 0.55 : 0, 0.015);
    // Закись шипит короткими порциями.
    if (sim.stunts?.burning && !this.paused && now > this.hiss) { this.hiss = now + 0.07; this.tick(ctx, 0.16, 5200, 0.16); }
    set(this.hum.gain, A.hum * cabin * (0.35 + Math.min(1, busy * 0.35)), 0.5);
    // Под крышей машины дождь глухо барабанит, на улице шумит.
    set(this.rain.gain, sim.weather.rain * A.rain * (inside ? 0.8 : 1), 0.4); set(this.rainTone.frequency, inside ? 1500 : 5200, 0.2);
    set(this.crickets.gain, sim.model.kind === 'city' ? clock.night * A.crickets * cabin * (Math.sin(now * 0.7) > -0.3 ? 1 : 0.15) : 0, 0.3);

    // Сигнализация вскрытой машины: два тона по очереди.
    const wail = sim.theft?.alarm ?? 0;
    if (wail > 0 && !this.paused && now > this.wailAt) { this.wailAt = now + 0.46; this.beep(ctx, 0.2, A.horn * 0.5 * Math.min(1, wail / 2), Math.floor(now / 0.46) % 2 ? 4 : 1); }
    const crash = Math.max(sim.bodies?.crash ?? 0, sim.parkedCars?.crash ?? 0);
    if (crash > 1 && now - this.lastImpact > 0.12) { this.lastImpact = now; this.thud(clamp(crash / 11, 0.06, 0.8)); }
    if (sim.bodies) sim.bodies.crash = 0;
    if (sim.parkedCars) sim.parkedCars.crash = 0;
    if (sim.onFoot !== this.wasOnFoot) { this.wasOnFoot = sim.onFoot; if (sim.mode !== 'fall') this.tick(ctx, 0.5, 240, 0.12); }
    // Колёса: шорох шин, стрекот втулки накатом или гул мотора, звонок.
    const two = sim.onFoot ? walker.mount : 0, cv = two && !this.paused ? Math.abs(walker.cycle.v) : 0;
    set(this.rubber.gain, walker.grounded ? Math.min(1, cv / 9) * A.rubber : 0, 0.08); set(this.rubberTone.frequency, 500 + cv * 90, 0.1);
    set(this.whine.gain, two === 2 ? Math.min(1, cv / 3) * (0.35 + walker.cycle.effort * 0.65) * A.whine : 0, 0.06); set(this.whineTone.frequency, 150 + cv * 92, 0.05);
    const pawl = Math.floor(walker.cycle.rolled / 0.085);
    if (two === 1 && pawl !== this.pawl && walker.cycle.effort < 0.15 && cv > 0.8 && now > this.pawlAt) { this.pawlAt = now + 0.018; this.tick(ctx, A.pawl, 3600, 0.012); }
    this.pawl = pawl;
    if (two && walker.ring && !this.rung) for (const t of [0, 0.13]) { this.note(ctx, t, 2093, 0.9, A.bell); this.note(ctx, t, 5274, 0.5, A.bell * 0.35); }
    this.rung = walker.ring;
    const s = Math.floor(walker.gait / Math.PI);
    if (sim.onFoot && !walker.mount && s !== this.stepped && walker.grounded && walker.speed > 0.4) this.tick(ctx, A.step * (0.45 + Math.min(1, walker.speed / 5)), 900 + Math.random() * 500, 0.06);
    this.stepped = s;
    if ((this.bird -= dt) < 0 && sim.model.kind === 'city') {
      this.bird = 0.6 + Math.random() * 5;
      if (clock.night < 0.3 && !this.paused) this.sing(ctx, A.birds * cabin * (0.3 + Math.random() * 0.7));
    }
  }
  private pawl = 0; private pawlAt = 0; private rung = false;
  private rubber!: GainNode; private rubberTone!: BiquadFilterNode; private whine!: GainNode; private whineTone!: OscillatorNode;
  private lastHorn = -1;
  private readonly friendHorn = new Float64Array(CONFIG.online.most);
  private wailAt = 0;

  private beep(ctx: AudioContext, long: number, power: number, id: number): void {
    const now = ctx.currentTime, g = ctx.createGain(), base = 390 + (id % 5) * 24;
    g.gain.setValueAtTime(0, now); g.gain.linearRampToValueAtTime(power, now + 0.015); g.gain.setValueAtTime(power, now + long); g.gain.linearRampToValueAtTime(0, now + long + 0.05);
    const f = ctx.createBiquadFilter(); f.type = 'lowpass'; f.frequency.value = 2200;
    g.connect(f).connect(this.street);
    for (const k of [1, 1.26]) { const o = ctx.createOscillator(); o.type = 'sawtooth'; o.frequency.value = base * k; o.connect(g); o.start(now); o.stop(now + long + 0.06); }
  }
  /** Короткий глухой щелчок: шаг, дверь. */
  private tick(ctx: AudioContext, power: number, tone: number, long: number): void {
    const now = ctx.currentTime, s = ctx.createBufferSource(), f = ctx.createBiquadFilter(), g = ctx.createGain();
    s.buffer = this.noise; f.type = 'lowpass'; f.frequency.value = tone;
    g.gain.setValueAtTime(0, now); g.gain.linearRampToValueAtTime(power, now + 0.004); g.gain.exponentialRampToValueAtTime(0.0008, now + long);
    s.connect(f).connect(g).connect(this.street); s.start(now, Math.random()); s.stop(now + long + 0.02);
  }
  private sing(ctx: AudioContext, power: number): void {
    const start = ctx.currentTime, base = 2600 + Math.random() * 1700, n = 2 + Math.floor(Math.random() * 4), pan = ctx.createStereoPanner();
    pan.pan.value = Math.random() * 1.6 - 0.8; pan.connect(this.street);
    for (let i = 0; i < n; i++) {
      const o = ctx.createOscillator(), g = ctx.createGain(), t = start + i * 0.13;
      o.frequency.setValueAtTime(base * (1 + Math.random() * 0.15), t); o.frequency.exponentialRampToValueAtTime(base * (0.8 + Math.random() * 0.5), t + 0.08);
      g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(power, t + 0.015); g.gain.exponentialRampToValueAtTime(0.0004, t + 0.1);
      o.connect(g).connect(pan); o.start(t); o.stop(t + 0.11);
    }
  }

  /** Удар: запись по силе, каждый раз чуть другой высоты. */
  private thud(power: number): void {
    const ctx = this.ctx!, src = ctx.createBufferSource(), g = ctx.createGain(), step = power < 0.3 ? 0 : power < 0.65 ? 1 : 2;
    src.buffer = this.crashes[step * 2 + (Math.random() < 0.5 ? 0 : 1)]!; src.playbackRate.value = 0.88 + Math.random() * 0.24;
    g.gain.value = A.impact * (0.25 + 0.75 * power);
    src.connect(g).connect(this.street); src.start(); src.onended = () => { g.disconnect(); };
  }
}
