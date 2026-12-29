import { hz, BASE, MUSIC, SAMPLE_RATE, sample, type Ins, type Note } from './music';

export const STATIONS = MUSIC.map((s) => s.name);
const AHEAD = 0.3;

/** Радио в машине: берёт ноты такт за тактом и ставит их в очередь чуть вперёд. */
export class Radio {
  private readonly ctx: AudioContext;
  private readonly out: GainNode;
  private readonly wet: GainNode;
  private readonly sounds = new Map<Ins, AudioBuffer>();
  private station = 0;
  private bars = [0, 0, 0];
  private next = 0;
  private playing: AudioBufferSourceNode[] = [];

  constructor(ctx: AudioContext, to: AudioNode) {
    this.ctx = ctx;
    this.out = ctx.createGain(); this.out.gain.value = 0;
    // Динамики старой машины: без самого низа и самого верха, немного отражений салона.
    const low = ctx.createBiquadFilter(), high = ctx.createBiquadFilter(), room = ctx.createConvolver(), ir = ctx.createBuffer(2, Math.floor(ctx.sampleRate * 1.1), ctx.sampleRate);
    low.type = 'highpass'; low.frequency.value = 62; high.type = 'lowpass'; high.frequency.value = 10500;
    for (let c = 0; c < 2; c++) { const d = ir.getChannelData(c); for (let i = 0; i < d.length; i++) d[i] = (Math.random() * 2 - 1) * Math.exp((-i / d.length) * 6.5); }
    room.buffer = ir;
    this.wet = ctx.createGain(); this.wet.gain.value = 0.16;
    this.out.connect(low).connect(high).connect(to); high.connect(room).connect(this.wet).connect(to);
    // Слушаем с разного места: песни не начинаются каждый раз с начала.
    this.bars = MUSIC.map(() => Math.floor(Math.random() * 6) * 8 + 8);
  }

  private sound(ins: Ins): AudioBuffer {
    let b = this.sounds.get(ins);
    if (!b) { const d = sample(ins); b = this.ctx.createBuffer(1, d.length, SAMPLE_RATE); b.copyToChannel(d, 0); this.sounds.set(ins, b); }
    return b;
  }
  private play(n: Note, at: number, beat: number): void {
    const { ctx } = this, src = ctx.createBufferSource(), g = ctx.createGain(), end = at + n.len * beat;
    src.buffer = this.sound(n.ins); src.playbackRate.value = hz(n.p) / hz(BASE[n.ins]);
    g.gain.setValueAtTime(n.v, at); g.gain.setValueAtTime(n.v, end); g.gain.setTargetAtTime(0, end, 0.05);
    src.connect(g).connect(this.out); src.start(at); src.stop(end + 0.35);
    this.playing.push(src);
    src.onended = () => { const i = this.playing.indexOf(src); if (i >= 0) this.playing.splice(i, 1); g.disconnect(); };
  }

  /** Звуки готовятся по одному за кадр: разом это заметная пауза. */
  private readonly todo = Object.keys(BASE) as Ins[];

  /** station: 0 выключено. */
  update(station: number, level: number): void {
    const { ctx } = this, now = ctx.currentTime, on = station > 0 && level > 0.001;
    this.out.gain.setTargetAtTime(on ? level : 0, now, 0.12);
    if (!on || station !== this.station) {
      for (const s of this.playing) try { s.stop(now + 0.25); } catch { /* уже закончилась */ }
      this.station = on ? station : 0; this.next = now + 0.3;
      if (!on) return;
    }
    if (this.todo.length) { this.sound(this.todo.pop()!); this.next = now + 0.1; return; }
    const s = MUSIC[station - 1]!, beat = 60 / s.bpm;
    // Вкладка спала: пропущенные такты не догоняем.
    if (this.next < now - 0.1) this.next = now + 0.05;
    while (this.next < now + AHEAD) { for (const n of s.bar(this.bars[station - 1]!++)) this.play(n, this.next + n.t * beat, beat); this.next += s.beats * beat; }
  }
}
