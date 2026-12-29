import { expect, it } from 'vitest';
import { ENGINE_LOOP_RPM, loopWeights, renderEngineLoop } from '../src/audio/synth';

it.each([...ENGINE_LOOP_RPM])('петля мотора %i об/мин: без щелчка на стыке и перегруза', (rpm) => {
  for (const load of [0, 1]) {
    const b = renderEngineLoop(rpm, load, 48000);
    let peak = 0, sum = 0, maxStep = 0;
    for (let i = 0; i < b.length; i++) {
      peak = Math.max(peak, Math.abs(b[i]!));
      sum += b[i]! ** 2;
      if (i) maxStep = Math.max(maxStep, Math.abs(b[i]! - b[i - 1]!));
    }
    expect(peak).toBeLessThanOrEqual(0.81);
    expect(Math.sqrt(sum / b.length)).toBeGreaterThan(0.1);
    expect(Math.abs(b[0]! - b[b.length - 1]!)).toBeLessThanOrEqual(maxStep);
  }
});
it('переход между петлями держит постоянную мощность', () => {
  const w = new Float32Array(ENGINE_LOOP_RPM.length);
  for (let r = 700; r < 6500; r += 50) {
    loopWeights(r, w);
    expect(w.reduce((a, v) => a + v * v, 0)).toBeCloseTo(1, 4);
  }
});
