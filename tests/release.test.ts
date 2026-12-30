import { existsSync, readFileSync, statSync } from 'node:fs';
import { beforeEach, describe, expect, it } from 'vitest';
import { CONFIG } from '../src/config';
import { Probe, browserName, report, verdict } from '../src/ui/bench';
import { powerOf } from '../src/ui/machine';
import { AutoQuality } from '../src/ui/autoQuality';
import { loadSettings } from '../src/ui/settings';
import { credits } from '../vite.config';

const R = CONFIG.render, LAST = R.tiers.length - 1;
/** Прожить sec секунд, пока кадры идут с частотой fps(ступень). */
const live = (a: AutoQuality, sec: number, fps: (tier: number) => number, floor = 50): void => { for (let i = 0; i < sec * 2; i++) a.sample(fps(a.tier), floor); };

describe('качество «Авто»', () => {
  it('на быстрой машине ничего не трогает', () => {
    const a = new AutoQuality(1, LAST);
    live(a, 60, () => 60);
    expect(a.tier).toBe(1);
  });
  it('снижается, пока кадров не хватит, и останавливается', () => {
    const a = new AutoQuality(1, LAST);
    live(a, 60, (t) => [30, 38, 47, 56, 60, 60][t]!);
    expect(a.tier).toBe(3);
  });
  it('возвращает качество, если снижение не помогает: 30 кадров держит режим экономии', () => {
    const a = new AutoQuality(1, LAST);
    live(a, 60, () => 30);
    expect(a.tier).toBe(1); expect(a.done).toBe(true);
  });
  it('одиночная заминка не считается', () => {
    const a = new AutoQuality(1, LAST);
    for (let i = 0; i < 200; i++) a.sample(i % 4 === 0 ? 60 : 20, 50);
    expect(a.tier).toBe(1);
  });
  it('на очень слабой машине не сдаётся, пока не дойдёт до низа, и делает это быстро', () => {
    const a = new AutoQuality(1, LAST);
    live(a, 8, (t) => (t < 4 ? 9 : 18));
    expect(a.tier).toBe(LAST); live(a, 10, () => 18); expect(a.beaten).toBe(true);
  });
  it('узнаёт слабую видеокарту по названию', () => {
    for (const g of ['ANGLE (Google, Vulkan 1.3.0 (SwiftShader Device (Subzero)))', 'ANGLE (Microsoft, Microsoft Basic Render Driver Direct3D11)', 'llvmpipe (LLVM 15)']) expect(powerOf(g, 8), g).toBe('soft');
    for (const g of ['ANGLE (Intel, Intel(R) UHD Graphics 620 (0x5917) Direct3D11)', 'ANGLE (Intel, Intel(R) HD Graphics 4000 Direct3D11)', 'ANGLE (NVIDIA, NVIDIA GeForce GT 730 Direct3D11)', 'ANGLE (AMD, AMD Radeon R5 Graphics Direct3D11)', 'Mali-G57']) expect(powerOf(g, 8), g).toBe('weak');
    for (const g of ['Apple GPU', 'ANGLE (Apple, ANGLE Metal Renderer: Apple M2)', 'ANGLE (NVIDIA, NVIDIA GeForce RTX 3060 Direct3D11)', 'ANGLE (NVIDIA, NVIDIA GeForce GTX 1650 Direct3D11)', 'ANGLE (AMD, AMD Radeon RX 580 Direct3D11)', '']) expect(powerOf(g, 8), g).toBe('usual');
  });
  it('доходит до последней ступени на слабой машине', () => {
    const a = new AutoQuality(1, LAST);
    live(a, 60, (t) => 10 + t * 5);
    expect(a.tier).toBe(LAST);
  });
});

describe('настройки', () => {
  const box = new Map<string, string>();
  beforeEach(() => { box.clear(); Object.assign(globalThis, { localStorage: { getItem: (k: string) => box.get(k) ?? null, setItem: (k: string, v: string) => box.set(k, v) } }); });
  it('старые настройки без графики читаются, а испорченные заменяются обычными', () => {
    box.set('almaty.settings.v1', JSON.stringify({ quality: 'low', season: 'winter', volume: 0.3 }));
    expect(loadSettings()).toMatchObject({ quality: 'low', season: 'winter', volume: 0.3, shadows: 'full', grass: 'on', crowd: 'full' });
    box.set('almaty.settings.v1', JSON.stringify({ quality: 'ultra', shadows: 1, crowd: 'constructor', grass: null, fpsLimit: 'x' }));
    expect(loadSettings()).toMatchObject({ quality: 'auto', shadows: 'full', crowd: 'full', grass: 'on', fpsLimit: 60 });
    box.set('almaty.settings.v1', '{');
    expect(loadSettings().quality).toBe('auto');
  });
  it('каждая кнопка меню меняет существующую настройку на допустимое значение', () => {
    const page = readFileSync('index.html', 'utf8'), names = new Set<string>();
    for (const [, name, value] of page.matchAll(/type="radio" name="(\w+)" value="(\w+)"/g)) {
      names.add(name!);
      box.set('almaty.settings.v1', JSON.stringify({ [name!]: name === 'fpsLimit' ? Number(value) : value }));
      expect(String((loadSettings() as unknown as Record<string, unknown>)[name!]), name).toBe(value);
    }
    expect(names.size).toBe(14);
  });
});

describe('сайт', () => {
  it('размеры файлов в полосе загрузки верны, до старта меньше 25 МБ', () => {
    let sum = 0;
    for (const [name, mb] of Object.entries(CONFIG.load.files)) {
      const path = [`public/data/${name}`, `public/textures/${name}`].find((p) => existsSync(p));
      expect(path, name).toBeDefined();
      const real = statSync(path!).size / 1e6;
      expect(Math.abs(real - mb), `${name}: ${real.toFixed(2)} МБ`).toBeLessThan(0.02 + mb * 0.05);
      sum += real;
    }
    // Ещё около трёх мегабайт: скрипт в сжатом виде и ближние кварталы. Итог, не больше 25, проверяет tools/release.mjs.
    expect(sum).toBeLessThan(22);
  });
  it('источники переносятся в игру целиком и безопасно', () => {
    const html = credits(readFileSync('CREDITS.md', 'utf8'));
    for (const t of ['OpenStreetMap contributors', 'ODbL', 'Copernicus', 'MakeHuman', 'Poly Haven', 'ambientCG', 'Three.js', 'Rapier']) expect(html).toContain(t);
    expect(credits('| <b>x</b> | y | z |')).toContain('&lt;b&gt;');
  });
});

describe('замер скорости', () => {
  const run = (gaps: number[], tier: number = R.autoTier) => { const p = new Probe(); p.begin(); for (const g of gaps) p.add(g, 4); return p.end({ title: 'Место', tier }, 150); };
  it('считает среднее, худшие кадры и рывки', () => {
    const r = run([...Array<number>(198).fill(16), 100, 100]);
    expect(r.fps).toBeCloseTo(1000 / 16.84, 1); expect(r.low).toBeCloseTo(10, 1); expect(r.hitches).toBe(2); expect(r.work).toBeCloseTo(4, 3);
  });
  it('без кадров не ломается, лишние кадры не пишет', () => {
    expect(run([]).fps).toBe(0);
    expect(run(Array<number>(CONFIG.bench.most + 50).fill(10)).fps).toBeCloseTo(100, 1);
  });
  it('вывод смотрит только на обычное качество', () => {
    expect(verdict([run([16]), run([90], 0)])).toContain('плавно');
    expect(verdict([run([16]), run([50])])).toContain('20 FPS');
    const text = report([run([16])], { browser: 'Safari 26, macOS', backend: 'WebGPU', width: 1440, height: 900, dpr: 2, load: 8.44, stages: 'файлы до 2,1', memory: 0, hidden: false });
    expect(text).toContain('Загрузка до меню: 8,4 с'); expect(text).toContain('Этапы, с: файлы до 2,1'); expect(text).not.toContain('неточный');
  });
  it('узнаёт браузеры', () => {
    const mac = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/';
    expect(browserName(`${mac}537.36 (KHTML, like Gecko) Chrome/143.0.0.0 Safari/537.36`)).toBe('Chrome 143, macOS');
    expect(browserName(`${mac}605.1.15 (KHTML, like Gecko) Version/26.1 Safari/605.1.15`)).toBe('Safari 26.1, macOS');
  });
});
