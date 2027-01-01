import { CONFIG } from '../config';

const R = CONFIG.radio;
export const STATIONS = R.stations.map((s) => s.name);

/** Записи: файл читается, когда понадобился, в памяти остаются две последние. */
export class Records {
  private readonly held = new Map<string, Promise<AudioBuffer>>();
  private readonly ctx: BaseAudioContext;
  private readonly base: string;
  constructor(ctx: BaseAudioContext, base: string) { this.ctx = ctx; this.base = base; }
  get(name: string): Promise<AudioBuffer> {
    let p = this.held.get(name);
    if (p) this.held.delete(name);
    else p = fetch(`${this.base}/track-${name}.bin`).then((r) => { if (!r.ok) throw new Error(`${r.status} ${name}`); return r.arrayBuffer(); }).then((b) => this.ctx.decodeAudioData(b));
    this.held.set(name, p);
    if (this.held.size > 2) this.held.delete(this.held.keys().next().value!);
    p.catch(() => { if (this.held.get(name) === p) this.held.delete(name); });
    return p;
  }
}

/** Что сейчас в эфире станции: песня и секунда от её начала. Станции идут сами по себе, даже когда их не слушают. */
export function onAir(station: number, time: number): { name: string; at: number } {
  const { tracks } = R.stations[station]!, all = tracks.reduce((s, [, n]) => s + n, 0);
  let t = ((time % all) + all) % all;
  for (const [name, n] of tracks) { if (t < n) return { name, at: t }; t -= n; }
  return { name: tracks[0]![0], at: 0 };
}

/** Радио в машине. */
export class Radio {
  private readonly ctx: AudioContext;
  private readonly out: GainNode;
  private readonly tone: BiquadFilterNode;
  private readonly records: Records;
  private readonly offset = Math.random() * 1000;
  private station = 0;
  private turn = 0;
  private wait = 0;
  private src: AudioBufferSourceNode | null = null;

  constructor(ctx: AudioContext, to: AudioNode, records: Records) {
    this.ctx = ctx; this.records = records;
    this.out = ctx.createGain(); this.out.gain.value = 0;
    this.tone = ctx.createBiquadFilter(); this.tone.type = 'lowpass'; this.tone.frequency.value = 16000;
    this.out.connect(this.tone).connect(to);
  }

  /** station: 0 выключено. inside: слушаем в салоне, снаружи верхов меньше. */
  update(station: number, level: number, inside: boolean): void {
    const now = this.ctx.currentTime, on = station > 0 && level > 0.001;
    this.out.gain.setTargetAtTime(on ? level : 0, now, on ? 0.2 : 0.06);
    this.tone.frequency.setTargetAtTime(inside ? 16000 : 9000, now, 0.2);
    const want = on ? station : 0;
    if (want !== this.station) { this.station = want; this.turn++; this.stop(now + 0.25); this.wait = now + 0.12; }
    if (want && !this.src && now >= this.wait) this.tune(want, this.turn);
  }
  private stop(at: number): void { const s = this.src; this.src = null; if (s) { s.onended = null; s.stop(at); } }
  private tune(station: number, turn: number): void {
    const { ctx } = this, { name } = onAir(station - 1, ctx.currentTime + this.offset);
    this.wait = Infinity;
    this.records.get(name).then((b) => {
      if (turn !== this.turn) return;
      const s = ctx.createBufferSource(), air = onAir(station - 1, ctx.currentTime + this.offset), at = air.name === name ? air.at : 0;
      s.buffer = b; s.connect(this.out); s.start(0, Math.min(at, Math.max(0, b.duration - 1))); this.src = s;
      // Песня кончилась: следующая по эфиру.
      s.onended = () => { if (this.src === s) { this.src = null; this.wait = 0; } s.disconnect(); };
      // Не слышно из-за сети: пробуем позже.
    }, () => { if (turn === this.turn) this.wait = ctx.currentTime + 20; });
  }
}
