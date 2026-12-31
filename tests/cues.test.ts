import { describe, expect, it } from 'vitest';
import { CUES, renderCue } from '../src/audio/cues';
import { CONFIG } from '../src/config';

const RATE = 48000;
describe('звуки меню', () => {
  it.each([...CUES])('%s: без щелчка, перегруза и лишней длины', (cue) => {
    const b = renderCue(cue, RATE);
    let peak = 0, step = 0, mean = 0;
    for (let i = 0; i < b.length; i++) { expect(Number.isFinite(b[i]!)).toBe(true); peak = Math.max(peak, Math.abs(b[i]!)); mean += b[i]! / b.length; if (i) step = Math.max(step, Math.abs(b[i]! - b[i - 1]!)); }
    expect(peak).toBeCloseTo(CONFIG.audio.cues[cue], 4);
    expect(Math.abs(b[0]!)).toBeLessThan(peak * 0.02); expect(Math.abs(b[b.length - 1]!)).toBeLessThan(peak * 0.02);
    expect(step).toBeLessThan(peak * 0.35); expect(Math.abs(mean)).toBeLessThan(peak * 0.05);
    expect(b.length / RATE).toBeLessThan(1.2);
  });
  it('струна звучит на своей высоте', () => {
    const b = renderCue('pick', RATE), power = (f: number) => { let s = 0, c = 0; for (let i = 0; i < b.length; i++) { s += b[i]! * Math.sin(2 * Math.PI * f * i / RATE); c += b[i]! * Math.cos(2 * Math.PI * f * i / RATE); } return Math.hypot(s, c); };
    expect(power(392)).toBeGreaterThan(Math.max(power(340), power(450)) * 1.5);
  });
  it('наведение много тише выбора, а выбор тише главной кнопки', () => {
    const c = CONFIG.audio.cues; expect(c.hover * 3).toBeLessThan(c.pick); expect(c.pick).toBeLessThan(c.go);
  });
});
