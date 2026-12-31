import type { CONFIG } from '../config';
import { cleanName } from '../sim/friends';
import { cleanWear, type HeroId } from '../world/wardrobe';
import type { Quality } from '../render/view';
import type { Daylight } from '../render/sky';
import type { Clock } from '../sim/clock';
import type { Season } from '../sim/season';
import type { WeatherMode } from '../sim/weather';
import type { FlyMode } from '../sim/plane';

export type CrowdSize = keyof typeof CONFIG.render.crowds;
export interface Settings { /** Звуки и отклик меню. */ clicks: 'on' | 'off'; /** Имя для друзей. */ name: string; hero: HeroId; /** Во что одет каждый герой: номер из src/world/wardrobe.ts. */ wear: Record<HeroId, number>; fpsLimit: 30 | 60; quality: Quality; shadows: 'full' | 'simple'; grass: 'on' | 'off'; crowd: CrowdSize; volume: number; time: Clock['mode']; orders: 'on' | 'off'; flight: FlyMode; pitch: 'stick' | 'plain'; air: Daylight['air']; season: Season; weather: WeatherMode; law: 'on' | 'off'; /** Громкость радио в машине. */ radio: number; station: number }
const KEY = 'almaty.settings.v1';
const DEFAULTS: Settings = { name: '', hero: 'man', wear: { man: 0, woman: 0 }, fpsLimit: 60, quality: 'auto', shadows: 'full', grass: 'on', crowd: 'full', volume: 1, clicks: 'on', time: 'flow', orders: 'on', flight: 'arcade', pitch: 'stick', air: 'flow', season: 'summer', weather: 'flow', law: 'on', radio: 0.6, station: 0 };

export function loadSettings(): Settings {
  try {
    const raw = JSON.parse(localStorage.getItem(KEY) ?? '{}') as Partial<Settings>;
    return {
      name: cleanName(raw.name),
      hero: raw.hero === 'woman' ? 'woman' : 'man',
      wear: { man: cleanWear('man', raw.wear?.man), woman: cleanWear('woman', raw.wear?.woman) },
      fpsLimit: raw.fpsLimit === 30 ? 30 : 60,
      quality: raw.quality === 'high' || raw.quality === 'medium' || raw.quality === 'low' ? raw.quality : 'auto',
      shadows: raw.shadows === 'simple' ? 'simple' : 'full',
      grass: raw.grass === 'off' ? 'off' : 'on',
      crowd: raw.crowd === 'half' || raw.crowd === 'few' ? raw.crowd : 'full',
      volume: typeof raw.volume === 'number' ? Math.min(1, Math.max(0, raw.volume)) : 1,
      clicks: raw.clicks === 'off' ? 'off' : 'on',
      orders: raw.orders === 'off' ? 'off' : 'on',
      flight: raw.flight === 'simulator' ? 'simulator' : 'arcade',
      pitch: raw.pitch === 'plain' ? 'plain' : 'stick',
      air: raw.air === 'clear' || raw.air === 'smog' ? raw.air : 'flow',
      season: raw.season === 'autumn' || raw.season === 'winter' || raw.season === 'spring' ? raw.season : 'summer',
      weather: raw.weather === 'clear' || raw.weather === 'rain' ? raw.weather : 'flow',
      law: raw.law === 'off' ? 'off' : 'on',
      radio: typeof raw.radio === 'number' ? Math.min(1, Math.max(0, raw.radio)) : 0.6,
      station: raw.station === 1 || raw.station === 2 || raw.station === 3 ? raw.station : 0,
      time: raw.time === 'day' || raw.time === 'night' ? raw.time : 'flow',
    };
  } catch {
    return { ...DEFAULTS, wear: { ...DEFAULTS.wear } };
  }
}

export function saveSettings(s: Settings): void {
  try { localStorage.setItem(KEY, JSON.stringify(s)); } catch { /* хранилище недоступно: играем без сохранения */ }
}
