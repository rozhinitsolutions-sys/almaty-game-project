import { existsSync, statSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { onAir, STATIONS } from '../src/audio/radio';
import { ENGINE_STEPS, loopWeights, renderCrash, renderEcho, renderEngine, renderRoll, renderSqueal } from '../src/audio/synth';
import { CONFIG } from '../src/config';

const RATE = 48000;
const study = (b: Float32Array) => { let peak = 0, sum = 0, step = 0; for (let i = 0; i < b.length; i++) { if (!Number.isFinite(b[i]!)) throw new Error('не число'); peak = Math.max(peak, Math.abs(b[i]!)); sum += b[i]! ** 2; if (i) step = Math.max(step, Math.abs(b[i]! - b[i - 1]!)); } return { peak, rms: Math.sqrt(sum / b.length), step, seam: Math.abs(b[0]! - b[b.length - 1]!) }; };

describe('звуки машины', () => {
  it('мотор: петли без щелчка и перегруза, у каждой машины свой голос', () => {
    const t = performance.now(), sound = new Set<string>(); let n = 0;
    for (const spec of Object.values(CONFIG.cars)) for (const k of ENGINE_STEPS) for (const load of [0, 1]) {
      const b = renderEngine(spec.look.voice, k * spec.engine.redlineRpm, load, RATE), s = study(b); n++;
      expect(s.peak).toBeLessThanOrEqual(0.81); expect(s.rms, `${spec.name} ${k} ${load}`).toBeGreaterThan(0.1); expect(s.seam).toBeLessThanOrEqual(s.step);
      if (k === 0.42 && load) sound.add(b.slice(0, 50).join());
    }
    console.log('петля мотора готовится', ((performance.now() - t) / n).toFixed(1), 'мс');
    expect(sound.size).toBe(Object.keys(CONFIG.cars).length);
  });
  it('переход между петлями держит постоянную мощность', () => {
    const w = new Float32Array(ENGINE_STEPS.length);
    for (let k = 0.1; k < 1.1; k += 0.01) { loopWeights(k, w); expect(w.reduce((a, v) => a + v * v, 0)).toBeCloseTo(1, 4); }
  });
  it('визг и качение не щёлкают на стыке, удары затихают, сильный длиннее слабого', () => {
    for (const b of [renderSqueal(RATE), renderRoll(RATE)]) { const s = study(b); expect(s.peak).toBeLessThanOrEqual(0.81); expect(s.rms).toBeGreaterThan(0.1); expect(s.seam).toBeLessThanOrEqual(s.step); }
    const soft = renderCrash(0.15, 0, RATE), hard = renderCrash(1, 5, RATE);
    expect(hard.length).toBeGreaterThan(soft.length * 1.8);
    for (const b of [soft, hard]) { expect(study(b).peak).toBeLessThanOrEqual(0.91); expect(Math.abs(b[b.length - 1]!)).toBeLessThan(0.01); }
    expect(study(renderEcho(0.9, 0.03, 0, RATE)).rms).toBeGreaterThan(0);
  });
});

describe('радио', () => {
  it('эфир идёт по кругу, каждая запись на месте', () => {
    for (let s = 0; s < STATIONS.length; s++) {
      const { tracks } = CONFIG.radio.stations[s]!, heard = new Set<string>();
      for (let t = 0; t < 400; t += 7) { const a = onAir(s, t), long = tracks.find(([n]) => n === a.name)![1]; heard.add(a.name); expect(a.at).toBeGreaterThanOrEqual(0); expect(a.at).toBeLessThan(long); }
      expect(heard.size).toBe(tracks.length);
      for (const [n, long] of tracks) { const f = `public/data/track-${n}.bin`; expect(existsSync(f), f).toBe(true); expect(Math.abs(statSync(f).size / (112000 / 8) - long), f).toBeLessThan(3); }
    }
    expect(existsSync(`public/data/track-${CONFIG.radio.theme}.bin`)).toBe(true);
  });
});
