import { CONFIG } from '../config';
import { gripIn, type Season } from './season';

/** 'flow' — погода меняется сама, остальное постоянно. */
export type WeatherMode = 'flow' | 'clear' | 'rain';
const W = CONFIG.weather, near = (v: number, want: number, dt: number, up: number, down: number): number => (want > v ? Math.min(want, v + dt / up) : Math.max(want, v - dt / down));

/** Дождь и мокрая дорога. Тучи сходятся за секунды, а асфальт сохнет минутами. Зимой вместо дождя идёт снег. */
export class Weather {
  mode: WeatherMode = 'clear';
  season: Season = 'summer';
  /** Сколько льёт и насколько мокро, 0..1. */
  rain = 0;
  wet = 0;
  private time = 0;
  /** Дождь у того, чья погода общая с друзьями. null — своя. */
  shared: number | null = null;

  update(dt: number): void {
    this.time += dt;
    const want = this.season === 'winter' ? 0 : this.mode === 'rain' ? 1 : this.mode === 'clear' ? 0 : this.shower();
    this.rain = near(this.rain, want, dt, W.gather, W.part);
    this.wet = near(this.wet, this.rain > 0.15 ? 1 : 0, dt, W.soak, this.season === 'winter' ? 1 : W.dry);
  }
  /** Дождь идёт в свою долю времени; начало игры всегда сухое. */
  private shower(): number {
    if (this.shared !== null) return this.shared > 0.5 ? 1 : 0;
    const t = (this.time / W.cycle) % 1;
    return t > 1 - W.share[this.season] ? 1 : 0;
  }
  /** Сразу сухо или сразу мокро, без ожидания. */
  settle(): void { this.wet = this.rain = this.mode === 'rain' && this.season !== 'winter' ? 1 : 0; }
  get grip(): number { return gripIn(this.season) * (1 - W.slip * this.wet); }
  get pace(): number { return CONFIG.season.pace[this.season] * (1 - W.slow * this.rain); }
}
